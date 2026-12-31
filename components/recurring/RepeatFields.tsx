import React from 'react';
import type { BillRepeat, RepeatMode } from '../../hooks/useBillRepeat';
import { INSTALLMENTS_MAX } from '../../hooks/useBillRepeat';
import { addMonths, longMonthLabel, monthOf, monthsBetween, startMonthOptions, yearOf } from '../../lib/recurringDates';
import { formatDisplayDate } from '../../lib/utils';
import { Field, Notice, money, theme } from './parts';

const MODES: { id: RepeatMode; label: string }[] = [
  { id: 'ONCE', label: 'Só uma vez' },
  { id: 'RECURRING', label: 'Conta fixa' },
  { id: 'INSTALLMENTS', label: 'Parcelada' },
];

/** Meses oferecidos como último mês: até o fim do segundo ano depois do início. */
export const endMonthOptions = (from: string): string[] => monthsBetween(from, `${yearOf(from) + 2}-12-01`);

const Dates: React.FC<{ dates: string[] }> = ({ dates }) => (
  dates.length > 3
    ? <details><summary className="cursor-pointer min-h-[24px]">{`De ${formatDisplayDate(dates[0])} a ${formatDisplayDate(dates[dates.length - 1])} (ver datas)`}</summary><p>{dates.map(formatDisplayDate).join(', ')}</p></details>
    : <p>{`Vencimento: ${dates.map(formatDisplayDate).join(', ')}`}</p>
);

/** Repetição da conta a pagar, com a prévia do que será criado. */
export const RepeatFields: React.FC<{ repeat: BillRepeat; mobile?: boolean; disabled?: boolean }> = ({ repeat, mobile, disabled }) => {
  const t = theme(mobile);
  const { mode, today, startMonth, rulePreview, installmentDates, similar, amount } = repeat;
  const nextMonth = addMonths(monthOf(today), 1);
  const labelId = React.useId();
  return (
    <fieldset disabled={disabled} className="space-y-3 min-w-0" data-testid="repeat-fields">
      <div role="radiogroup" aria-labelledby={labelId}>
        <p id={labelId} className={`${t.label} mb-1`}>Repetição</p>
        <div className="flex gap-2">
          {MODES.filter(m => m.id !== 'RECURRING' || repeat.canRecur).map(m => (
            <button
              key={m.id}
              type="button"
              role="radio"
              aria-checked={mode === m.id}
              onClick={() => repeat.pickMode(m.id)}
              className={`flex-1 min-h-[44px] px-2 rounded-lg border text-sm font-medium transition-colors ${mode === m.id ? t.on : t.off}`}
            >
              {m.label}
            </button>
          ))}
        </div>
      </div>

      {mode === 'INSTALLMENTS' && (
        <Field label="Número de parcelas" mobile={mobile}>
          <input
            type="number" inputMode="numeric" min={2} max={INSTALLMENTS_MAX} step={1} placeholder="Ex: 10"
            value={repeat.installments} onChange={e => { repeat.setInstallments(e.target.value); repeat.setError(''); }} className={t.input}
          />
        </Field>
      )}

      {mode === 'RECURRING' && (
        <div className={`grid gap-3 ${mobile ? 'grid-cols-1' : 'grid-cols-1 sm:grid-cols-3'}`}>
          <Field label="Dia do vencimento" mobile={mobile}>
            <input
              type="number" inputMode="numeric" min={1} max={31} step={1}
              value={repeat.dueDay} onChange={e => { repeat.setDueDay(e.target.value); repeat.setError(''); }} className={t.input}
            />
          </Field>
          <Field label="Começa em" mobile={mobile}>
            <select value={startMonth} onChange={e => repeat.pickStart(e.target.value)} className={t.input}>
              {startMonthOptions(today).map(m => <option key={m} value={m}>{longMonthLabel(m)}</option>)}
            </select>
          </Field>
          <Field label="Último mês (opcional)" mobile={mobile}>
            <select value={repeat.endMonth} onChange={e => { repeat.setEndMonth(e.target.value); repeat.setError(''); }} className={t.input}>
              <option value="">Sem fim definido</option>
              {endMonthOptions(startMonth).map(m => <option key={m} value={m}>{longMonthLabel(m)}</option>)}
            </select>
          </Field>
        </div>
      )}

      {rulePreview && (
        <Notice kind="info" mobile={mobile}>
          {rulePreview.bills.length > 0 && (
            <>
              <p className="font-semibold">{`${rulePreview.bills.length === 1 ? 'Será criada 1 conta' : `Serão criadas ${rulePreview.bills.length} contas`} agora${amount > 0 ? `, total de ${money(rulePreview.total)}` : ''}.`}</p>
              <Dates dates={rulePreview.bills.map(b => b.dueDate)} />
            </>
          )}
          {rulePreview.bills.length === 0 && <p className="font-semibold">Nenhuma conta será criada agora.</p>}
          {rulePreview.januaryYear && <p>{`As contas de ${rulePreview.januaryYear} serão criadas em janeiro.`}</p>}
        </Notice>
      )}
      {rulePreview?.bornOverdue && (
        <Notice kind="warn" mobile={mobile}>
          <p>{`O dia ${repeat.dueDay} já passou neste mês: a primeira conta nasce atrasada.`}</p>
          {(!repeat.endMonth || repeat.endMonth >= nextMonth) && (
            <button type="button" onClick={() => repeat.pickStart(nextMonth)} className="underline font-semibold min-h-[44px]">
              {`Começar em ${longMonthLabel(nextMonth)}`}
            </button>
          )}
        </Notice>
      )}

      {installmentDates.length > 0 && (
        <Notice kind="info" mobile={mobile}>
          <p className="font-semibold">{`${installmentDates.length} parcelas${amount > 0 ? ` de ${money(amount)}, total de ${money(Math.round(amount * installmentDates.length * 100) / 100)}` : ''}.`}</p>
          <Dates dates={installmentDates} />
          <p>Todas nascem em aberto.</p>
        </Notice>
      )}

      {similar && (
        <Notice kind="warn" mobile={mobile}>
          <p>{`Já existe uma conta parecida neste mês: ${similar.description}, ${money(similar.amount)}, vencimento em ${formatDisplayDate(similar.dueDate)}.`}</p>
        </Notice>
      )}
      {repeat.error && <Notice kind="error" mobile={mobile}><p>{repeat.error}</p></Notice>}
    </fieldset>
  );
};
