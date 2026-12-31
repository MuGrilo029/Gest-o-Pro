import React, { useMemo, useState } from 'react';
import { endRecurringBill, previewRuleEnd, type RecurringBill } from '../../lib/recurringBills';
import { addMonths, longMonthLabel, monthOf, todayInBrazil, yearOf } from '../../lib/recurringDates';
import { useRuleOperation } from '../../hooks/useRuleOperation';
import { EffectSummary } from './EffectSummary';
import { endMonthOptions } from './RepeatFields';
import { Field, Notice, Sheet, theme } from './parts';

const NO_END = 'none';

/** Encerrar, antecipar ou adiar o fim, e cancelar a que ainda não começou. */
export const RuleEndDialog: React.FC<{ rule: RecurringBill; cancel?: boolean; mobile?: boolean; onDone: () => void }> = ({ rule, cancel, mobile, onDone }) => {
  const t = theme(mobile);
  const current = monthOf(todayInBrazil());
  const beforeStart = addMonths(rule.startMonth, -1);
  const months = useMemo(() => {
    // O mês anterior também serve de fim: nada mais a pagar a partir deste mês.
    const first = addMonths(current, -1) > rule.startMonth ? addMonths(current, -1) : rule.startMonth;
    const list = endMonthOptions(first);
    return rule.endMonth && !list.includes(rule.endMonth) ? [...list, rule.endMonth].sort() : list;
  }, [rule, current]);
  const [value, setValue] = useState(cancel ? beforeStart : rule.endMonth ?? (rule.startMonth > current ? rule.startMonth : current));
  const endMonth = value === NO_END ? null : value;
  const op = useRuleOperation(rule, onDone);
  const cancelling = value === beforeStart;

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (op.effect) {
      return void op.confirm(id => endRecurringBill(rule, endMonth, id), cancelling ? 'Conta fixa cancelada.' : endMonth ? `Último mês da conta fixa: ${longMonthLabel(endMonth)}.` : 'Conta fixa sem fim definido.');
    }
    if (endMonth === rule.endMonth) return op.setError('Escolha um último mês diferente do atual.');
    op.preview(() => previewRuleEnd(rule, endMonth));
  };

  const finishes = cancelling || (endMonth !== null && endMonth < current);
  return (
    <Sheet title={cancel ? 'Cancelar conta fixa' : 'Encerrar ou mudar o fim'} mobile={mobile} onClose={op.close}>
      <form onSubmit={submit} className="space-y-4">
        <p className={`font-semibold break-words ${t.strong}`}>{rule.description}</p>
        {!op.effect && !cancel && (
          <Field label="Último mês com conta" mobile={mobile}>
            <select value={value} onChange={e => { setValue(e.target.value); op.setError(''); }} className={t.input}>
              {(!rule.endMonth || rule.endMonth >= current) && <option value={NO_END}>Sem fim definido</option>}
              {months.map(m => <option key={m} value={m}>{longMonthLabel(m)}</option>)}
            </select>
          </Field>
        )}
        {!op.effect && <p className={`text-sm ${t.muted}`}>Contas pagas, vencidas, que vencem hoje ou alteradas não são apagadas.</p>}
        {op.effect && <EffectSummary effect={op.effect} action="END" nextYear={yearOf(current) + 1} mobile={mobile} />}
        {finishes && <Notice kind="warn" mobile={mobile}><p>{`Depois de ${cancelling ? 'cancelada' : 'encerrada'}, ela não volta: seria preciso cadastrar de novo.`}</p></Notice>}
        {op.error && <Notice kind="error" mobile={mobile}><p>{op.error}</p></Notice>}
        <div className="flex flex-wrap justify-end gap-2">
          <button type="button" onClick={op.effect ? op.back : op.close} disabled={op.isBusy} className={`${t.button} ${t.secondary}`}>Voltar</button>
          <button type="submit" disabled={op.isBusy} className={`${t.button} ${op.effect && op.effect.removed ? t.danger : t.primary}`}>
            {op.isBusy ? 'Aguarde...' : !op.effect ? 'Ver o que muda' : cancelling ? 'Cancelar conta fixa' : 'Confirmar'}
          </button>
        </div>
      </form>
    </Sheet>
  );
};
