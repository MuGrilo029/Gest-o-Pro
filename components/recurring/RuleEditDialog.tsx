import React, { useMemo, useState } from 'react';
import { previewRuleChange, updateRecurringBill, type RecurringBill, type RuleFields } from '../../lib/recurringBills';
import { addMonths, dueDateInMonth, longMonthLabel, monthLabel, monthOf, monthsBetween, nextJanuary, todayInBrazil, yearOf } from '../../lib/recurringDates';
import { useRuleOperation } from '../../hooks/useRuleOperation';
import { EffectSummary } from './EffectSummary';
import { Field, Notice, Sheet, theme } from './parts';

export interface OpenBill { transactionId: string; month: string }

/** Primeiro mês da mudança: a conta aberta, ou do mês atual até janeiro que vem, sem passar do fim da regra. */
export const changeMonthOptions = (rule: RecurringBill, bill: OpenBill | undefined, today: string): string[] => {
  const january = nextJanuary(today);
  const inPeriod = (m: string) => m >= rule.startMonth && (!rule.endMonth || m <= rule.endMonth);
  if (bill) {
    // Em dezembro, também dá para deixar esta como está e mudar só o ano que vem.
    const offerJanuary = monthOf(today) === addMonths(january, -1) && bill.month < january && inPeriod(january);
    return offerJanuary ? [bill.month, january] : [bill.month];
  }
  const current = monthOf(today);
  if (rule.startMonth > january) return [rule.startMonth];
  return monthsBetween(rule.startMonth > current ? rule.startMonth : current, january).filter(inPeriod);
};

/** Editar "esta e as próximas". `initial` traz o que já foi digitado no formulário da conta. */
export const RuleEditDialog: React.FC<{
  rule: RecurringBill;
  bill?: OpenBill;
  initial?: Partial<RuleFields>;
  categories: string[];
  allowBoleto: boolean;
  mobile?: boolean;
  onDone: () => void;
}> = ({ rule, bill, initial, categories, allowBoleto, mobile, onDone }) => {
  const t = theme(mobile);
  const today = todayInBrazil();
  const [form, setForm] = useState({
    description: initial?.description ?? rule.description,
    category: initial?.category ?? rule.category,
    amount: String(initial?.amount ?? rule.amount),
    dueDay: String(initial?.dueDay ?? rule.dueDay),
    hasBoleto: initial?.hasBoleto ?? rule.hasBoleto,
  });
  const months = useMemo(() => changeMonthOptions(rule, bill, today), [rule, bill, today]);
  const [picked, setPicked] = useState(months[0]);
  const fromMonth = months.includes(picked) ? picked : months[0];
  const op = useRuleOperation(rule, onDone);
  const fields: RuleFields = { ...form, description: form.description.trim(), amount: Number(form.amount), dueDay: Number(form.dueDay) };
  const change = { rule, fields, fromMonth, transactionId: bill && bill.month === fromMonth ? bill.transactionId : null };
  const names = [...new Set([form.category, rule.category, ...categories])].filter(Boolean);

  const problem = !fields.description ? 'Informe a descrição.'
    : fields.description.length > 200 ? 'A descrição pode ter até 200 letras.'
      : !(fields.amount > 0) || fields.amount > 9_999_999.99 ? 'Informe um valor de R$ 0,01 a R$ 9.999.999,99.'
        : !Number.isInteger(fields.dueDay) || fields.dueDay < 1 || fields.dueDay > 31 ? 'Informe o dia do vencimento, de 1 a 31.' : '';
  const keepsDate = fields.dueDay !== rule.dueDay && dueDateInMonth(monthOf(today), fields.dueDay) < today
    && !!op.effect?.updated && (op.effect.effectiveMonth ?? fromMonth) <= monthOf(today);

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (op.effect) return void op.confirm(id => updateRecurringBill(change, id), 'Conta fixa atualizada.');
    if (problem) return op.setError(problem);
    op.preview(() => previewRuleChange(change));
  };

  return (
    <Sheet title={bill ? 'Mudar esta e as próximas' : 'Editar conta fixa'} mobile={mobile} onClose={op.close}>
      <form onSubmit={submit} className="space-y-4">
        {!op.effect && (
          <div className={`grid gap-3 ${mobile ? 'grid-cols-1' : 'grid-cols-1 sm:grid-cols-2'}`}>
            <Field label="Descrição *" mobile={mobile}>
              <input type="text" value={form.description} onChange={e => setForm({ ...form, description: e.target.value })} className={t.input} />
            </Field>
            <Field label="Valor (R$) *" mobile={mobile}>
              <input type="number" step="0.01" min="0.01" value={form.amount} onChange={e => setForm({ ...form, amount: e.target.value })} className={t.input} />
            </Field>
            <Field label="Categoria / Fornecedor" mobile={mobile}>
              <select value={form.category} onChange={e => setForm({ ...form, category: e.target.value })} className={t.input}>
                {names.map(n => <option key={n} value={n}>{n}</option>)}
              </select>
            </Field>
            <Field label="Dia do vencimento" mobile={mobile}>
              <input type="number" inputMode="numeric" min={1} max={31} step={1} value={form.dueDay} onChange={e => setForm({ ...form, dueDay: e.target.value })} className={t.input} />
            </Field>
            <Field label="Mudar a partir de" mobile={mobile}>
              <select value={fromMonth} onChange={e => setPicked(e.target.value)} className={t.input}>
                {months.map(m => <option key={m} value={m}>{`${longMonthLabel(m)}${bill?.month === m ? ' (conta aberta)' : ''}`}</option>)}
              </select>
            </Field>
            {(allowBoleto || rule.hasBoleto) && (
              <label className={`flex items-center gap-2 min-h-[44px] text-sm ${t.strong}`}>
                <input type="checkbox" checked={form.hasBoleto} onChange={e => setForm({ ...form, hasBoleto: e.target.checked })} className="w-5 h-5" />
                É boleto
              </label>
            )}
          </div>
        )}
        {op.effect && <EffectSummary effect={op.effect} action="UPDATE" nextYear={yearOf(today) + 1} keepsDate={keepsDate} mobile={mobile} />}
        {!op.effect && rule.startMonth > monthOf(today) && <p className={`text-sm ${t.muted}`}>{`Começa em ${monthLabel(rule.startMonth)}. Para mudar o início, cancele e cadastre de novo.`}</p>}
        {op.error && <Notice kind="error" mobile={mobile}><p>{op.error}</p></Notice>}
        <div className="flex flex-wrap justify-end gap-2">
          <button type="button" onClick={op.effect ? op.back : op.close} disabled={op.isBusy} className={`${t.button} ${t.secondary}`}>{op.effect ? 'Voltar' : 'Cancelar'}</button>
          <button type="submit" disabled={op.isBusy} className={`${t.button} ${t.primary}`}>
            {op.isBusy ? 'Aguarde...' : op.effect ? 'Confirmar mudança' : 'Ver o que muda'}
          </button>
        </div>
      </form>
    </Sheet>
  );
};
