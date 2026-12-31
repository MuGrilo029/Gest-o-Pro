import { useMemo, useRef, useState } from 'react';
import { useAppStore } from '../store';
import { useRecurringAvailable } from './useRecurringAvailable';
import { createRecurringBill, findSimilarBill } from '../lib/recurringBills';
import { buildInstallments } from '../lib/installments';
import { addMonths, monthLabel, monthOf, previewNewRule, todayInBrazil } from '../lib/recurringDates';
import { getUUID } from '../lib/utils';
import type { Transaction } from '../types';

export type RepeatMode = 'ONCE' | 'RECURRING' | 'INSTALLMENTS';

export const INSTALLMENTS_MAX = 120;
const AMOUNT_MAX = 9_999_999.99;

interface Draft { description?: string; category?: string; amount?: number; dueDate?: string; date?: string }

/**
 * Cadastro de conta a pagar: só uma vez, conta fixa ou parcelada.
 * `draftId` nasce com o formulário e vale para todas as tentativas: clique duplo ou resposta perdida não criam em dobro.
 */
export const useBillRepeat = (draft: Draft, hasBoleto: boolean) => {
  const { transactions, addNotification, refreshData } = useAppStore();
  const canRecur = useRecurringAvailable();
  const today = todayInBrazil();
  const draftId = useRef(getUUID());
  const [mode, setModeState] = useState<RepeatMode>('ONCE');
  const [installments, setInstallments] = useState('');
  const [dueDay, setDueDay] = useState('');
  const [startMonth, setStartMonth] = useState(monthOf(today));
  const [endMonth, setEndMonth] = useState('');
  const [error, setError] = useState('');

  const pickMode = (next: RepeatMode) => {
    setError('');
    setModeState(next);
    if (next !== 'RECURRING') return;
    // Aproveita o vencimento já digitado. Mês passado não é permitido: fica no atual.
    const due = draft.dueDate || today;
    if (!dueDay) setDueDay(String(Number(due.slice(8, 10))));
    if (monthOf(due) > startMonth && monthOf(due) <= addMonths(monthOf(today), 12)) setStartMonth(monthOf(due));
  };

  /** Chamar ao abrir o formulário. */
  const reset = (next: RepeatMode = 'ONCE') => {
    draftId.current = getUUID();
    setModeState(next);
    setInstallments('');
    setDueDay(next === 'RECURRING' ? String(Number(today.slice(8, 10))) : '');
    setStartMonth(monthOf(today));
    setEndMonth('');
    setError('');
  };

  const amount = Number(draft.amount) || 0;
  const day = Number(dueDay);
  const validDay = Number.isInteger(day) && day >= 1 && day <= 31;
  const count = Number(installments);
  const validCount = Number.isInteger(count) && count >= 2 && count <= INSTALLMENTS_MAX;

  const rulePreview = useMemo(
    () => (mode === 'RECURRING' && validDay ? previewNewRule({ amount, dueDay: day, startMonth, endMonth: endMonth || null }, today) : null),
    [mode, validDay, amount, day, startMonth, endMonth, today],
  );
  const installmentDates = useMemo(
    () => (mode === 'INSTALLMENTS' && validCount && draft.dueDate
      ? buildInstallments({ id: draftId.current, date: draft.dueDate, dueDate: draft.dueDate, installmentsTotal: count, description: '', amount } as Transaction, today).map(t => t.dueDate)
      : []),
    [mode, validCount, count, draft.dueDate, amount, today],
  );
  const firstMonth = mode === 'RECURRING' ? startMonth : monthOf(draft.dueDate || today);
  const similar = useMemo(
    // A própria tentativa anterior sem resposta não é "parecida".
    () => findSimilarBill(transactions.filter(t => t.id !== draftId.current), { description: draft.description || '', category: draft.category || '', amount }, firstMonth),
    [transactions, draft.description, draft.category, amount, firstMonth],
  );

  const pickStart = (month: string) => {
    setStartMonth(month);
    if (endMonth && endMonth < month) setEndMonth('');
    setError('');
  };

  /** O que falta para salvar neste modo; '' quando está tudo certo. */
  const problem = (): string => {
    if (mode === 'INSTALLMENTS' && !validCount) return `Informe o número de parcelas, de 2 a ${INSTALLMENTS_MAX}.`;
    if (mode !== 'RECURRING') return '';
    if (!draft.description?.trim() || !(amount > 0)) return 'Informe descrição e valor maior que zero.';
    if (draft.description.trim().length > 200) return 'A descrição pode ter até 200 letras.';
    if (amount > AMOUNT_MAX) return 'O valor máximo é R$ 9.999.999,99.';
    return validDay ? '' : 'Informe o dia do vencimento, de 1 a 31.';
  };

  /** Grava a conta fixa. true = o formulário pode fechar. */
  const saveRule = async (): Promise<boolean> => {
    setError('');
    // O dia pode ter virado com o formulário aberto.
    const current = monthOf(todayInBrazil());
    if (startMonth < current) {
      pickStart(current);
      setError(`O mês virou enquanto a tela estava aberta. A conta agora começa em ${monthLabel(current)}: confira e salve de novo.`);
      return false;
    }
    const res = await createRecurringBill({
      id: draftId.current, description: draft.description!.trim(), category: draft.category || 'Geral', amount, dueDay: day,
      hasBoleto, startMonth, endMonth: endMonth || null,
    });
    if (res.ok === false) {
      if (res.kind === 'past_month') pickStart(monthOf(todayInBrazil()));
      if (res.kind === 'repeated_id') {
        addNotification(res.message, 'error');
        await refreshData(true);
        return true;
      }
      setError(res.message);
      return false;
    }
    const { created, replayed } = res.data;
    addNotification(
      replayed ? 'Conta fixa salva.'
        : created ? `Conta fixa salva: ${created === 1 ? '1 conta criada' : `${created} contas criadas`}.`
          : 'Conta fixa salva. As contas serão criadas em janeiro.',
      'success',
    );
    await refreshData(true);
    return true;
  };

  return {
    canRecur, today, mode, pickMode, reset, draftId, installments, setInstallments, count, dueDay, setDueDay, startMonth, pickStart,
    endMonth, setEndMonth, amount, rulePreview, installmentDates, similar, error, setError, problem, saveRule,
    /** Campos que o lançamento comum leva neste modo. */
    fields: (): Partial<Transaction> => (mode === 'INSTALLMENTS'
      ? { accountType: 'FIXED', installmentsTotal: count, currentInstallment: undefined, status: 'PENDING' }
      : { accountType: 'VARIABLE', installmentsTotal: undefined }),
  };
};

export type BillRepeat = ReturnType<typeof useBillRepeat>;
