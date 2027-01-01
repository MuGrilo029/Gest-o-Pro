import React, { useEffect } from 'react';
import { deleteRecurringBill, isOver, previewRuleDelete, type DeleteResult, type RecurringBill } from '../../lib/recurringBills';
import { todayInBrazil, yearOf } from '../../lib/recurringDates';
import { useRuleOperation } from '../../hooks/useRuleOperation';
import { EffectSummary } from './EffectSummary';
import { Notice, Sheet, theme } from './parts';

const entries = (n: number) => (n === 1 ? '1 lançamento' : `${n} lançamentos`);
const NOT_ACTIVE = 'a exclusão definitiva ainda não está ativada';

/** Sem contar os que ficaram: a exclusão conta todos os meses, e a prévia só os do mês atual em diante. */
const counts = ({ removed }: DeleteResult): string => (removed ? ` ${entries(removed)} ${removed === 1 ? 'apagado' : 'apagados'}.` : '');

export const deleteMessage = (result: DeleteResult): string => {
  switch (result.outcome) {
    case 'already_gone': return 'Esta conta fixa já não existe. A lista foi atualizada.';
    case 'already_over': return `Nada mudou: esta conta fixa já estava encerrada ou cancelada, e ${NOT_ACTIVE}.`;
    case 'only_cancelled': return `A conta fixa foi só cancelada, porque ${NOT_ACTIVE}.${counts(result)}`;
    default: return `Conta fixa apagada.${counts(result)}`;
  }
};

/**
 * Apagar a conta fixa com os lançamentos futuros intactos. Vale também para a encerrada ou cancelada.
 * Só tentando apagar se descobre se o banco tem a exclusão (migração 101): por isso a janela avisa os dois resultados antes de confirmar.
 */
export const RuleDeleteDialog: React.FC<{ rule: RecurringBill; mobile?: boolean; onDone: () => void }> = ({ rule, mobile, onDone }) => {
  const t = theme(mobile);
  const today = todayInBrazil();
  const op = useRuleOperation(rule, onDone);
  const load = () => op.preview(() => previewRuleDelete(rule, today));
  useEffect(() => { load(); }, []);

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!op.effect) return void load();
    op.confirm(id => deleteRecurringBill(rule, today, id), deleteMessage, r => (r.outcome === 'deleted' ? 'success' : 'info'));
  };

  return (
    <Sheet title="Apagar conta fixa" mobile={mobile} onClose={op.close}>
      <form onSubmit={submit} className="space-y-4">
        <p className={`font-semibold break-words ${t.strong}`}>{rule.description}</p>
        <div className={`text-sm space-y-2 ${t.muted}`}>
          <p><strong className={t.strong}>O que some:</strong> os lançamentos futuros ainda não pagos. A conta fixa não gera novos.</p>
          <p><strong className={t.strong}>O que fica:</strong> os lançamentos pagos, os vencidos, os que vencem hoje e os alterados ou pagos em parte. Eles continuam nas contas a pagar.</p>
        </div>
        {op.effect && <EffectSummary effect={op.effect} action="DELETE" nextYear={yearOf(today) + 1} mobile={mobile} />}
        {op.effect && (
          <Notice kind="warn" mobile={mobile}>
            <p>{`A conta fixa só sai da lista se a exclusão definitiva já estiver ativada. Se não estiver, ${isOver(rule, today) ? 'nada muda e ela continua na lista.' : 'ela é só cancelada e continua na lista, como encerrada ou cancelada.'}`}</p>
            <p>Não dá para desfazer: para voltar, cadastre de novo.</p>
          </Notice>
        )}
        {!op.effect && !op.error && <p role="status" className={`text-sm ${t.muted}`}>Conferindo os lançamentos...</p>}
        {op.error && <Notice kind="error" mobile={mobile}><p>{op.error}</p></Notice>}
        <div className="flex flex-wrap justify-end gap-2">
          <button type="button" onClick={op.close} disabled={op.isBusy} className={`${t.button} ${t.secondary}`}>Voltar</button>
          <button type="submit" disabled={op.isBusy} className={`${t.button} ${op.effect ? t.danger : t.primary}`}>
            {op.isBusy ? 'Aguarde...' : !op.effect ? 'Tentar de novo' : 'Apagar conta fixa'}
          </button>
        </div>
      </form>
    </Sheet>
  );
};
