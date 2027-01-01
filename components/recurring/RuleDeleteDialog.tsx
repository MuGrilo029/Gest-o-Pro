import React, { useEffect } from 'react';
import { endRecurringBill, previewRuleEnd, type ChangeEffect, type RecurringBill } from '../../lib/recurringBills';
import { endMonthToDeleteFuture, todayInBrazil, yearOf } from '../../lib/recurringDates';
import { useRuleOperation } from '../../hooks/useRuleOperation';
import { EffectSummary } from './EffectSummary';
import { Notice, Sheet, theme } from './parts';

const entries = (n: number) => (n === 1 ? '1 lançamento' : `${n} lançamentos`);

const resultMessage = ({ replayed, removed, kept }: ChangeEffect): string => {
  if (replayed) return 'Lançamentos futuros apagados. A conta fixa foi encerrada e não gera novos.';
  const deleted = removed ? `${entries(removed)} ${removed === 1 ? 'apagado' : 'apagados'}.` : 'Nenhum lançamento foi apagado.';
  const stayed = kept.length ? ` ${entries(kept.length)} ${kept.length === 1 ? 'ficou' : 'ficaram'}.` : '';
  return `${deleted}${stayed} A conta fixa foi encerrada e não gera novos.`;
};

/** Apagar de uma vez os lançamentos futuros e não alterados de uma conta fixa, encerrando a repetição. */
export const RuleDeleteDialog: React.FC<{ rule: RecurringBill; mobile?: boolean; onDone: () => void }> = ({ rule, mobile, onDone }) => {
  const t = theme(mobile);
  const today = todayInBrazil();
  const endMonth = endMonthToDeleteFuture(rule.startMonth, today);
  const op = useRuleOperation(rule, onDone);
  const load = () => op.preview(() => previewRuleEnd(rule, endMonth));
  useEffect(() => { load(); }, []);

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!op.effect) return void load();
    op.confirm(id => endRecurringBill(rule, endMonth, id), resultMessage);
  };

  const removed = op.effect?.removed ?? 0;
  return (
    <Sheet title="Apagar lançamentos da conta fixa" mobile={mobile} onClose={op.close}>
      <form onSubmit={submit} className="space-y-4">
        <p className={`font-semibold break-words ${t.strong}`}>{rule.description}</p>
        <p className={`text-sm ${t.muted}`}>Apaga de uma vez os lançamentos futuros que não foram alterados. Pagos, vencidos, que vencem hoje e alterados ficam, assim como os de meses anteriores.</p>
        {op.effect && <EffectSummary effect={op.effect} action="END" nextYear={yearOf(today) + 1} mobile={mobile} />}
        {op.effect && <Notice kind="warn" mobile={mobile}><p>A conta fixa é encerrada e não gera novos lançamentos. Não dá para desfazer: para voltar, cadastre de novo.</p></Notice>}
        {!op.effect && !op.error && <p role="status" className={`text-sm ${t.muted}`}>Conferindo os lançamentos...</p>}
        {op.error && <Notice kind="error" mobile={mobile}><p>{op.error}</p></Notice>}
        <div className="flex flex-wrap justify-end gap-2">
          <button type="button" onClick={op.close} disabled={op.isBusy} className={`${t.button} ${t.secondary}`}>Voltar</button>
          <button type="submit" disabled={op.isBusy} className={`${t.button} ${op.effect ? t.danger : t.primary}`}>
            {op.isBusy ? 'Aguarde...' : !op.effect ? 'Tentar de novo' : removed ? `Apagar ${entries(removed)}` : 'Encerrar conta fixa'}
          </button>
        </div>
      </form>
    </Sheet>
  );
};
