import React, { useMemo, useState } from 'react';
import {
  Bar, CartesianGrid, ComposedChart, Line, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from 'recharts';
import { useAppStore } from '../../store';
import { formatCurrency } from '../../lib/utils';
import {
  accumulateTrend, buildTrend, TREND_PERIODS, TrendBucket, TrendPeriod, TrendSeries, trendTotals,
} from '../../lib/reportTrend';

const SERIES: { id: TrendSeries; label: string }[] = [
  { id: 'vendas', label: 'Vendas' },
  { id: 'custos', label: 'Custos' },
  { id: 'despesas', label: 'Despesas' },
  { id: 'lucro', label: 'Lucro das vendas' },
];

// Vendas usa a cor da loja (tom já ajustado para dar leitura no fundo claro). As demais são fixas, para o
// sentido não mudar com a marca. Lucro é linha com pontos: dá para distinguir sem depender da cor.
const LIGHT = '[--serie-vendas:rgb(var(--brand-solid))] [--serie-custos:#64748b] [--serie-despesas:#c2410c] [--serie-lucro:#047857] [--grade:#e2e8f0] [--eixo:#475569]';
const DARK = '[--serie-vendas:rgb(var(--brand-400))] [--serie-custos:#94a3b8] [--serie-despesas:#fb923c] [--serie-lucro:#34d399] [--grade:#334155] [--eixo:#cbd5e1]';
const DARK_AUTO = 'dark:[--serie-vendas:rgb(var(--brand-400))] dark:[--serie-custos:#94a3b8] dark:[--serie-despesas:#fb923c] dark:[--serie-lucro:#34d399] dark:[--grade:#334155] dark:[--eixo:#cbd5e1]';

const colorOf = (id: TrendSeries) => `var(--serie-${id})`;
const money = (v: number) => `${v < 0 ? '-' : ''}R$ ${formatCurrency(Math.abs(v))}`;
const axisMoney = (v: number) => {
  const a = Math.abs(v);
  if (a >= 1e6) return `${(v / 1e6).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} mi`;
  if (a >= 1000) return `${(v / 1000).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} mil`;
  return v.toLocaleString('pt-BR', { maximumFractionDigits: 0 });
};

interface TrendChartProps {
  variant: 'desktop' | 'mobile';
  /** Ano mostrado quando o período é "Ano". */
  year: number;
}

/** Vendas, custos, despesas e lucro: troca de período, liga e desliga cada série, valores ao passar o mouse ou tocar. */
export const TrendChart: React.FC<TrendChartProps> = ({ variant, year }) => {
  const { sales, transactions, products, categories, categoryGroups } = useAppStore();
  const isMobile = variant === 'mobile';
  const [period, setPeriod] = useState<TrendPeriod>('30D');
  const [active, setActive] = useState<TrendSeries[]>(['vendas', 'despesas', 'lucro']);
  const [accumulated, setAccumulated] = useState(false);

  const base = useMemo(
    () => buildTrend({ sales, transactions, products, categories, categoryGroups }, period, year),
    [sales, transactions, products, categories, categoryGroups, period, year],
  );
  const totals = useMemo(() => trendTotals(base), [base]);
  const data = useMemo(() => (accumulated ? accumulateTrend(base) : base), [base, accumulated]);
  const isEmpty = base.every((b) => !b.vendas && !b.custos && !b.despesas);

  const visible = SERIES.filter((s) => active.includes(s.id));
  // Sempre fica pelo menos uma série ligada.
  const toggle = (id: TrendSeries) => setActive((cur) =>
    !cur.includes(id) ? [...cur, id] : cur.length > 1 ? cur.filter((x) => x !== id) : cur);

  const periodText = period === 'YEAR' ? `ano de ${year}` : `últimos ${parseInt(period, 10)} dias`;
  const unitText = period === 'YEAR' ? 'por mês' : period === '90D' ? 'por semana' : 'por dia';

  const muted = isMobile ? 'text-slate-300' : 'text-slate-600 dark:text-slate-300';
  const strong = isMobile ? 'text-white' : 'text-slate-900 dark:text-white';
  const line = isMobile ? 'border-white/10' : 'border-slate-200 dark:border-slate-600';
  const focus = 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-wine-500';
  const chip = (on: boolean) => `min-h-[44px] whitespace-nowrap rounded-lg px-1 text-sm sm:px-3 font-bold transition-colors ${focus} ${on ? 'bg-wine-solid text-white'
    : isMobile ? 'text-slate-200 hover:bg-white/5' : 'text-slate-700 dark:text-slate-200 hover:bg-white dark:hover:bg-slate-600'}`;

  const renderTooltip = ({ active: show, payload }: any) => {
    const b: TrendBucket | undefined = show ? payload?.[0]?.payload : undefined;
    if (!b) return null;
    return (
      <div data-testid="trend-tooltip" className={`rounded-xl border p-3 shadow-xl ${line} ${isMobile ? 'bg-slate-900' : 'bg-white dark:bg-slate-900'}`}>
        <p className={`mb-2 text-xs font-bold ${strong}`}>{accumulated ? `Até ${b.title.split(' a ').pop()}` : b.title}</p>
        {visible.map((s) => (
          <p key={s.id} className={`flex items-center justify-between gap-6 text-xs leading-6 ${muted}`}>
            <span className="flex items-center gap-2">
              <span aria-hidden="true" className="h-2.5 w-2.5 rounded-sm" style={{ backgroundColor: colorOf(s.id) }} />{s.label}
            </span>
            <span className={`font-bold tabular-nums ${strong}`}>{money(b[s.id])}</span>
          </p>
        ))}
      </div>
    );
  };

  return (
    <section
      aria-label="Vendas, custos e lucro das vendas"
      data-testid="trend-chart"
      className={`rounded-2xl border ${isMobile ? `p-3 bg-[#111827]/80 ${DARK}` : `p-6 bg-white dark:bg-slate-800 shadow-sm ${LIGHT} ${DARK_AUTO}`} ${line}`}
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className={`text-lg font-black ${strong}`}>Vendas, custos e lucro das vendas</h3>
          <p className={`text-xs ${muted}`}>{periodText}, {unitText}{accumulated ? ', somando ao longo do período' : ''}</p>
        </div>
        <div role="group" aria-label="Período do gráfico" className={`grid grid-cols-4 gap-1 rounded-xl p-1 ${isMobile ? 'w-full bg-[#0B0F19]' : 'bg-slate-100 dark:bg-slate-700'}`}>
          {TREND_PERIODS.map((p) => (
            <button key={p.value} type="button" aria-pressed={period === p.value} onClick={() => setPeriod(p.value)} className={chip(period === p.value)}>
              {p.label}
            </button>
          ))}
        </div>
      </div>

      {/* Os botões das séries também mostram o total, então a conta do lucro fica sempre à vista. */}
      <div role="group" aria-label="Mostrar no gráfico" className="mt-4 grid grid-cols-2 gap-2 lg:grid-cols-4">
        {SERIES.map((s) => {
          const on = active.includes(s.id);
          return (
            <button key={s.id} type="button" aria-pressed={on} onClick={() => toggle(s.id)} data-testid={`trend-${s.id}`}
              className={`min-h-[44px] min-w-0 rounded-xl border-2 p-3 text-left transition-colors ${focus} ${on ? (isMobile ? 'bg-white/5' : 'bg-slate-50 dark:bg-slate-700') : `border-dashed ${line}`}`}
              style={on ? { borderColor: colorOf(s.id) } : undefined}>
              <span className={`flex items-center gap-2 text-xs font-bold ${muted}`}>
                <span aria-hidden="true" className="h-3 w-3 shrink-0 rounded-sm border-2" style={{ borderColor: colorOf(s.id), backgroundColor: on ? colorOf(s.id) : 'transparent' }} />
                {s.label}
              </span>
              <span className={`mt-1 block break-words font-black tabular-nums ${isMobile ? 'text-sm' : 'text-lg'} ${strong}`}>{money(totals[s.id])}</span>
            </button>
          );
        })}
      </div>

      {isEmpty ? (
        <p className={`py-16 text-center text-sm ${muted}`}>Nenhuma venda concluída ou despesa paga neste período.</p>
      ) : (
        <div className={`mt-4 ${isMobile ? 'h-64' : 'h-80'}`} role="group"
          aria-label={`Gráfico ${unitText}, ${periodText}: ${visible.map((s) => `${s.label} ${money(totals[s.id])}`).join('; ')}`}>
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart data={data} margin={{ top: 8, right: 8, left: 0, bottom: 0 }} barGap={1} barCategoryGap="20%">
              <CartesianGrid vertical={false} stroke="var(--grade)" />
              <XAxis dataKey="label" axisLine={false} tickLine={false} minTickGap={isMobile ? 16 : 10} tick={{ fontSize: 11, fill: 'var(--eixo)' }} />
              <YAxis axisLine={false} tickLine={false} width={isMobile ? 54 : 58} tick={{ fontSize: 11, fill: 'var(--eixo)' }} tickFormatter={axisMoney} />
              <ReferenceLine y={0} stroke="var(--eixo)" />
              <Tooltip content={renderTooltip} cursor={{ fill: 'var(--grade)', fillOpacity: 0.5, stroke: 'var(--eixo)', strokeOpacity: 0.4 }} />
              {visible.filter((s) => s.id !== 'lucro').map((s) => (
                <Bar key={s.id} dataKey={s.id} name={s.label} fill={colorOf(s.id)} radius={[3, 3, 0, 0]} maxBarSize={28} isAnimationActive={false} />
              ))}
              {active.includes('lucro') && (
                <Line type="linear" dataKey="lucro" name="Lucro" stroke="var(--serie-lucro)" strokeWidth={2.5} isAnimationActive={false}
                  dot={base.length <= 14 ? { r: 3, fill: 'var(--serie-lucro)' } : false} activeDot={{ r: 5 }} />
              )}
            </ComposedChart>
          </ResponsiveContainer>
        </div>
      )}

      <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
        <p className={`text-xs ${muted}`}>Lucro das vendas = vendas concluídas menos o custo dos produtos vendidos, a taxa de cartão e as despesas operacionais pagas (pelo vencimento). Compras de matéria-prima e revenda não entram: viram custo quando o produto é vendido.</p>
        <button type="button" aria-pressed={accumulated} onClick={() => setAccumulated(!accumulated)}
          className={`min-h-[44px] rounded-lg border px-3 text-xs font-bold ${focus} ${accumulated ? 'border-transparent bg-wine-solid text-white' : `${line} ${muted}`}`}>
          Acumulado
        </button>
      </div>

      <details className="mt-2">
        <summary className={`flex min-h-[44px] cursor-pointer items-center text-xs font-bold ${muted} ${focus}`}>Ver os números em tabela</summary>
        <div className="max-h-80 overflow-auto">
          <table className={`w-full text-right text-xs tabular-nums ${muted}`} data-testid="trend-table">
            <thead>
              <tr className={`border-b ${line}`}>
                <th scope="col" className="py-2 pr-2 text-left">Período</th>
                {SERIES.map((s) => <th key={s.id} scope="col" className="px-1 py-2">{s.label}</th>)}
              </tr>
            </thead>
            <tbody>
              {base.map((b) => (
                <tr key={b.key} className={`border-b ${line}`}>
                  <th scope="row" className="whitespace-nowrap py-2 pr-2 text-left font-medium">{b.title}</th>
                  {SERIES.map((s) => <td key={s.id} className="px-1 py-2">{formatCurrency(b[s.id])}</td>)}
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className={`font-bold ${strong}`}>
                <th scope="row" className="py-2 pr-2 text-left">Total</th>
                {SERIES.map((s) => <td key={s.id} className="px-1 py-2">{formatCurrency(totals[s.id])}</td>)}
              </tr>
            </tfoot>
          </table>
        </div>
      </details>
    </section>
  );
};
