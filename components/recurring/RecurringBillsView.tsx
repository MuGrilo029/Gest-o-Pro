import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, CalendarCheck, Loader2, Pencil, Plus, RefreshCw } from 'lucide-react';
import { useAppStore } from '../../store';
import { useSingleRun } from '../../hooks/useSingleRun';
import {
  createRecurringBillMonth, generateMissingBills, loadRecurringYear, monthCell, rulesInYear,
  type BillMonth, type MonthCell, type RecurringBill, type YearData,
} from '../../lib/recurringBills';
import { longMonthLabel, monthLabel, monthName, monthOf, monthsOfYear, ruleState, todayInBrazil, yearOf } from '../../lib/recurringDates';
import { formatCurrency, formatDisplayDate } from '../../lib/utils';
import { confirmDialog } from '../UI';
import { Notice, money, theme } from './parts';
import { RuleEditDialog } from './RuleEditDialog';
import { RuleEndDialog } from './RuleEndDialog';
import { RuleDeleteDialog } from './RuleDeleteDialog';

/** Situação escrita, além da cor. */
const cellText = (cell: MonthCell, today: string): string => {
  switch (cell.situation) {
    case 'paid': return 'Pago';
    case 'upcoming': return 'A vencer';
    case 'late': return 'Atrasado';
    case 'altered': return cell.overdue ? 'Alterado, atrasado' : 'Valor alterado';
    case 'deleted': return 'Excluída';
    case 'not_generated': return yearOf(cell.month) > yearOf(today) ? 'Em janeiro' : 'Não gerada';
    default: return 'Fora do período';
  }
};

const cellColor = (cell: MonthCell, mobile?: boolean): string => {
  const tone = cell.overdue ? 'late' : cell.situation;
  if (mobile) {
    return ({ paid: 'bg-emerald-500/15 text-emerald-200', upcoming: 'bg-amber-500/15 text-amber-200', late: 'bg-rose-500/15 text-rose-200', altered: 'bg-sky-500/15 text-sky-200' } as Record<string, string>)[tone]
      ?? 'bg-white/5 text-slate-300';
  }
  return ({
    paid: 'bg-emerald-50 text-emerald-800 dark:bg-emerald-900/30 dark:text-emerald-200',
    upcoming: 'bg-amber-50 text-amber-900 dark:bg-amber-900/30 dark:text-amber-100',
    late: 'bg-red-50 text-red-800 dark:bg-red-900/30 dark:text-red-200',
    altered: 'bg-blue-50 text-blue-800 dark:bg-blue-900/30 dark:text-blue-200',
  } as Record<string, string>)[tone] ?? 'bg-slate-50 text-slate-600 dark:bg-slate-900/40 dark:text-slate-300';
};

const Cell: React.FC<{ cell: MonthCell; today: string; mobile?: boolean; busy: boolean; onCreate: () => void }> = ({ cell, today, mobile, busy, onCreate }) => (
  <div
    className={`h-full rounded-md px-1 py-1.5 text-center ${mobile ? 'min-h-[72px]' : 'min-h-[48px]'} ${cellColor(cell, mobile)}`}
    title={cell.dueDate && cell.amount !== null ? `Vencimento ${formatDisplayDate(cell.dueDate)}` : undefined}
  >
    {mobile && <p className="text-xs font-bold">{monthName(cell.month).slice(0, 3)}</p>}
    {cell.amount !== null && <p className="text-[11px] font-bold tabular-nums whitespace-nowrap">{formatCurrency(cell.amount)}{cell.maybePartial ? '*' : ''}</p>}
    <p className="text-[11px] leading-tight">{cellText(cell, today)}</p>
    {cell.canCreate && (
      <button
        type="button" onClick={onCreate} disabled={busy} aria-label={`Criar conta de ${longMonthLabel(cell.month)}`}
        className={`text-[11px] font-bold underline disabled:opacity-50 ${mobile ? 'min-h-[44px] min-w-[44px]' : 'min-h-[24px] min-w-[24px]'}`}
      >
        Criar
      </button>
    )}
  </div>
);

/** Contas fixas da loja no ano: uma linha por regra (cartões no celular), com os 12 meses. */
export const RecurringBillsView: React.FC<{ categories: string[]; allowBoleto: boolean; mobile?: boolean; onBack: () => void; onNew: () => void }> = ({ categories, allowBoleto, mobile, onBack, onNew }) => {
  const { addNotification, refreshData } = useAppStore();
  const t = theme(mobile);
  const today = todayInBrazil();
  const [year, setYear] = useState(yearOf(today));
  const [data, setData] = useState<YearData | null>(null);
  const [error, setError] = useState('');
  const [warning, setWarning] = useState('');
  const [isLoading, setIsLoading] = useState(true);
  const [dialog, setDialog] = useState<{ kind: 'edit' | 'end' | 'cancel' | 'delete'; rule: RecurringBill } | null>(null);
  const [isCreating, runCreate] = useSingleRun();
  const request = useRef(0);
  const shownYear = useRef(year);
  shownYear.current = year;

  const load = useCallback(async (which: number) => {
    const id = ++request.current;
    setIsLoading(true);
    const res = await loadRecurringYear(which);
    if (id !== request.current) return; // outro ano foi escolhido no caminho
    setIsLoading(false);
    if (res.ok === false) { setError(res.message); setData(null); return; }
    setError('');
    setData(res.data);
  }, []);

  useEffect(() => { load(year); return () => { request.current++; }; }, [year, load]);

  // Ao abrir, cria o que faltar deste ano. A lista aparece sem esperar por isso.
  useEffect(() => {
    let current = true;
    generateMissingBills().then(async res => {
      if (!current) return;
      if (res.ok === false) return setWarning('Não foi possível conferir se falta criar alguma conta deste ano. Os dados abaixo são os já gravados.');
      if (res.data.failed) setWarning('Algumas contas não puderam ser criadas agora. O sistema tenta de novo amanhã.');
      if (!res.data.created) return;
      await refreshData(true);
      if (current) load(shownYear.current);
    });
    return () => { current = false; };
  }, []);

  const rows = useMemo(() => {
    if (!data) return [];
    const links = new Map<string, BillMonth>(data.months.map(m => [`${m.ruleId}|${m.month}`, m]));
    return rulesInYear(data, year, today).map(rule => ({
      rule,
      state: ruleState(rule, today),
      cells: monthsOfYear(year).map(month => {
        const link = links.get(`${rule.id}|${month}`);
        return monthCell(rule, month, link, link?.transactionId ? data.bills.get(link.transactionId) : undefined, today);
      }),
    }));
  }, [data, year, today]);

  const active = data?.rules.filter(r => ruleState(r, today) === 'active') ?? [];
  const hasPartial = rows.some(r => r.cells.some(c => c.maybePartial));

  const createMonth = (rule: RecurringBill, cell: MonthCell) => runCreate(async () => {
    const ok = await confirmDialog(
      `Criar a conta de ${longMonthLabel(cell.month)}? Ela nasce com o valor atual da conta fixa (${money(rule.amount)}) e vencimento em ${formatDisplayDate(cell.dueDate!)}.`,
      { title: 'Criar conta deste mês', confirmLabel: 'Criar conta', danger: false },
    );
    if (!ok) return;
    const res = await createRecurringBillMonth(rule.id, cell.month);
    if (res.ok === false) addNotification(res.message, 'error');
    else addNotification(res.data.created ? `Conta de ${longMonthLabel(cell.month)} criada.` : 'Esta conta já tinha sido criada ou excluída. A lista foi atualizada.', res.data.created ? 'success' : 'info');
    await Promise.all([load(year), refreshData(true)]);
  });

  const stateText = (row: typeof rows[number]) => {
    const { rule, state } = row;
    if (state === 'cancelled') return 'Cancelada';
    if (state === 'ended') return `Encerrada em ${monthLabel(rule.endMonth!)}`;
    const end = rule.endMonth ? `até ${monthLabel(rule.endMonth)}` : '';
    return state === 'not_started' ? `Começa em ${monthLabel(rule.startMonth)}${end ? `, ${end}` : ''}` : end ? `Vai ${end}` : '';
  };

  // Durante a recarga a lista é a anterior: abrir uma regra com a versão antiga acusaria mudança em outro aparelho.
  const actions = (row: typeof rows[number]) => (row.state === 'active' || row.state === 'not_started') && (
    <div className={`flex flex-wrap gap-2`}>
      <button type="button" disabled={isLoading} onClick={() => setDialog({ kind: 'edit', rule: row.rule })} aria-label={`Editar ${row.rule.description}`} className={`${mobile ? `${t.button} ${t.secondary} flex-1` : 'text-xs font-semibold underline min-h-[24px] inline-flex items-center gap-1 text-wine-800 dark:text-wine-200'}`}>
        <Pencil size={12} aria-hidden="true" /> Editar
      </button>
      <button type="button" disabled={isLoading} onClick={() => setDialog({ kind: 'end', rule: row.rule })} aria-label={`Encerrar ou mudar o fim de ${row.rule.description}`} className={`${mobile ? `${t.button} ${t.secondary} flex-1` : 'text-xs font-semibold underline min-h-[24px] text-wine-800 dark:text-wine-200'}`}>
        {row.rule.endMonth ? 'Mudar fim' : 'Encerrar'}
      </button>
      {row.state === 'not_started' && (
        <button type="button" disabled={isLoading} onClick={() => setDialog({ kind: 'cancel', rule: row.rule })} aria-label={`Cancelar ${row.rule.description}`} className={`${mobile ? `${t.button} ${t.danger} flex-1` : 'text-xs font-semibold underline min-h-[24px] text-red-700 dark:text-red-300'}`}>
          Cancelar
        </button>
      )}
      {row.state === 'active' && (
        <button type="button" disabled={isLoading} onClick={() => setDialog({ kind: 'delete', rule: row.rule })} aria-label={`Apagar lançamentos de ${row.rule.description}`} className={`${mobile ? `${t.button} ${t.danger} w-full` : 'text-xs font-semibold underline min-h-[24px] text-red-700 dark:text-red-300'}`}>
          Apagar lançamentos
        </button>
      )}
    </div>
  );

  const years = [yearOf(today) - 1, yearOf(today), yearOf(today) + 1];
  return (
    <div className="space-y-4" data-testid="recurring-view">
      <div className={`flex flex-wrap items-center justify-between gap-3 ${mobile ? '' : 'bg-white dark:bg-slate-800 p-4 rounded-2xl border border-wine-100 dark:border-slate-700 shadow-sm'}`}>
        <div className="flex items-center gap-3 min-w-0">
          <button type="button" onClick={onBack} aria-label="Voltar" className={`${t.button} ${t.secondary} !px-3`}><ArrowLeft size={18} /></button>
          <div className="min-w-0">
            <h2 className={`font-bold flex items-center gap-2 ${mobile ? 'text-lg' : 'text-2xl'} ${t.strong}`}><CalendarCheck size={20} aria-hidden="true" /> Contas fixas</h2>
            <p className={`text-xs ${t.muted}`}>{data ? `${active.length} ${active.length === 1 ? 'ativa' : 'ativas'}, ${money(active.reduce((s, r) => s + r.amount, 0))} por mês` : 'Contas que se repetem todo mês'}</p>
          </div>
        </div>
        <div className={`flex items-center gap-2 ${mobile ? 'w-full' : ''}`}>
          <select aria-label="Ano" value={year} onChange={e => setYear(Number(e.target.value))} className={`${t.input} !w-auto`}>
            {years.map(y => <option key={y} value={y}>{y}</option>)}
          </select>
          <button type="button" onClick={onNew} className={`${t.button} ${t.primary} ${mobile ? 'flex-1' : ''}`}><Plus size={16} aria-hidden="true" /> Nova conta fixa</button>
        </div>
      </div>

      {warning && <Notice kind="warn" mobile={mobile}><p>{warning}</p></Notice>}
      {error && (
        <Notice kind="error" mobile={mobile}>
          <p>Não foi possível carregar as contas fixas.</p>
          <button type="button" onClick={() => load(year)} className={`${t.button} ${t.secondary}`}><RefreshCw size={14} aria-hidden="true" /> Tentar de novo</button>
        </Notice>
      )}
      {year > yearOf(today) && !error && <Notice kind="info" mobile={mobile}><p>{`As contas de ${year} serão criadas em janeiro.`}</p></Notice>}

      {isLoading && !data && <p role="status" className={`flex items-center gap-2 p-6 text-sm ${t.muted}`}><Loader2 size={16} className="animate-spin" aria-hidden="true" /> Carregando contas fixas...</p>}
      {data && rows.length === 0 && (
        <div className={`p-8 text-center text-sm ${t.box} ${t.muted}`}>
          {data.rules.length ? `Nenhuma conta fixa em ${year}.` : 'Nenhuma conta fixa cadastrada. Cadastre aluguel, internet e outras contas que se repetem todo mês.'}
        </div>
      )}

      {rows.length > 0 && !mobile && (
        <div className={`overflow-x-auto bg-white dark:bg-slate-800 rounded-2xl border border-wine-100 dark:border-slate-700 shadow-sm ${isLoading ? 'opacity-60' : ''}`} aria-busy={isLoading}>
          <table className="w-full min-w-[1040px] text-sm border-separate border-spacing-1">
            <caption className="sr-only">{`Contas fixas de ${year}, mês a mês`}</caption>
            <thead>
              <tr className="text-xs text-wine-ink dark:text-wine-200">
                <th scope="col" className="sticky left-0 z-10 bg-white dark:bg-slate-800 text-left p-2 min-w-[190px]">Conta fixa</th>
                {monthsOfYear(year).map(m => <th key={m} scope="col" className={`p-1 font-semibold ${m === monthOf(today) ? 'underline' : ''}`}><abbr title={longMonthLabel(m)} className="no-underline">{monthName(m).slice(0, 3)}</abbr></th>)}
              </tr>
            </thead>
            <tbody>
              {rows.map(row => (
                <tr key={row.rule.id} data-testid="recurring-rule">
                  <th scope="row" className="sticky left-0 z-10 bg-white dark:bg-slate-800 text-left p-2 font-normal align-top max-w-[230px]">
                    <p className={`font-semibold break-words ${t.strong}`}>{row.rule.description}</p>
                    <p className={`text-xs ${t.muted}`}>{`${money(row.rule.amount)}, dia ${row.rule.dueDay}${row.rule.hasBoleto ? ', boleto' : ''}`}</p>
                    {stateText(row) && <p className={`text-xs font-semibold ${t.muted}`}>{stateText(row)}</p>}
                    {actions(row)}
                  </th>
                  {row.cells.map(cell => (
                    <td key={cell.month} className="align-top h-px p-0"><Cell cell={cell} today={today} busy={isCreating} onCreate={() => createMonth(row.rule, cell)} /></td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {rows.length > 0 && mobile && (
        <ul className={`space-y-3 ${isLoading ? 'opacity-60' : ''}`} aria-busy={isLoading}>
          {rows.map(row => (
            <li key={row.rule.id} data-testid="recurring-rule" className="p-4 rounded-2xl bg-[#182234] border border-white/10 space-y-3">
              <div>
                <p className="font-bold text-white break-words">{row.rule.description}</p>
                <p className="text-xs text-slate-300">{`${money(row.rule.amount)}, dia ${row.rule.dueDay}, ${row.rule.category}${row.rule.hasBoleto ? ', boleto' : ''}`}</p>
                {stateText(row) && <p className="text-xs font-semibold text-slate-300">{stateText(row)}</p>}
              </div>
              <div className="grid grid-cols-3 gap-1.5">
                {row.cells.map(cell => <Cell key={cell.month} cell={cell} today={today} mobile busy={isCreating} onCreate={() => createMonth(row.rule, cell)} />)}
              </div>
              {actions(row)}
            </li>
          ))}
        </ul>
      )}
      {hasPartial && <p className={`text-xs ${t.muted}`}>* Paga por valor diferente do previsto. Pode haver outra parte paga em Lançamentos.</p>}

      {dialog?.kind === 'edit' && <RuleEditDialog rule={dialog.rule} categories={categories} allowBoleto={allowBoleto} mobile={mobile} onDone={() => { setDialog(null); load(year); }} />}
      {(dialog?.kind === 'end' || dialog?.kind === 'cancel') && <RuleEndDialog rule={dialog.rule} cancel={dialog.kind === 'cancel'} mobile={mobile} onDone={() => { setDialog(null); load(year); }} />}
      {dialog?.kind === 'delete' && <RuleDeleteDialog rule={dialog.rule} mobile={mobile} onDone={() => { setDialog(null); load(year); }} />}
    </div>
  );
};
