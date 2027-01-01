import { useRef, useState } from 'react';
import { useAppStore } from '../store';
import { useSingleRun } from './useSingleRun';
import { needsReload, type ChangeEffect, type RecurringBill, type RuleFailure, type RuleResult } from '../lib/recurringBills';
import { getUUID } from '../lib/utils';

/**
 * Editar, encerrar ou apagar uma conta fixa em dois passos: prévia do banco e confirmação.
 * Cada prévia abre uma operação nova; repetir a confirmação sem resposta usa o mesmo id.
 */
export const useRuleOperation = (rule: RecurringBill, onDone: () => void) => {
  const { addNotification, refreshData } = useAppStore();
  const [effect, setEffect] = useState<ChangeEffect | null>(null);
  const [error, setError] = useState('');
  const [isBusy, run, isRunningNow] = useSingleRun();
  const requestId = useRef('');

  const reloadAll = async (message: string) => {
    addNotification(message, 'error');
    await refreshData(true);
    onDone();
  };
  const fail = async (failure: RuleFailure) => {
    if (needsReload(failure.kind)) return reloadAll(failure.message);
    // O mês virou: a prévia antiga não vale mais.
    if (failure.kind === 'past_month') setEffect(null);
    setError(failure.message);
  };

  const preview = (request: () => Promise<RuleResult<ChangeEffect>>) => run(async () => {
    setError('');
    const res = await request();
    if (res.ok === false) return fail(res);
    if (res.data.version !== null && res.data.version !== rule.version) {
      return reloadAll('Esta conta fixa mudou em outra aba ou aparelho. Nada foi salvo: confira os dados atualizados.');
    }
    requestId.current = getUUID();
    setEffect(res.data);
  });

  const confirm = <T extends ChangeEffect>(request: (id: string) => Promise<RuleResult<T>>, success: string | ((result: T) => string), type: (result: T) => 'success' | 'info' = () => 'success') => run(async () => {
    setError('');
    const res = await request(requestId.current);
    if (res.ok === false) return fail(res);
    addNotification(typeof success === 'string' ? success : success(res.data), type(res.data));
    await refreshData(true);
    onDone();
  });

  const back = () => { if (!isRunningNow()) { setEffect(null); setError(''); } };
  const close = () => { if (!isRunningNow()) onDone(); };

  return { effect, error, setError, isBusy, preview, confirm, back, close };
};
