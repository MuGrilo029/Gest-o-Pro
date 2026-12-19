import React from 'react';
import { formatCurrency } from '../../lib/utils';
import { GRANULARITY_LABELS, SeriesBucket, SeriesGranularity } from '../../lib/salesSeries';

interface SalesPeriodChartProps {
  buckets: SeriesBucket[];
  granularity: SeriesGranularity;
  onGranularityChange: (g: SeriesGranularity) => void;
  /** Desktop: tabela. Celular: cards (sem tabela com rolagem horizontal). */
  variant: 'desktop' | 'mobile';
}

const ORDER: SeriesGranularity[] = ['DAY', 'WEEK', 'MONTH'];

/**
 * Gráfico de vendas por período com troca Dia / Semana / Mês e os números ao lado.
 * O total da tabela é a soma das faixas do gráfico, que é a soma das vendas concluídas.
 */
export const SalesPeriodChart: React.FC<SalesPeriodChartProps> = ({ buckets, granularity, onGranularityChange, variant }) => {
  const isMobile = variant === 'mobile';
  const barAreaHeight = isMobile ? 'h-44' : 'h-72';
  const maxTotal = Math.max(0, ...buckets.map((b) => b.total));
  const totalSum = buckets.reduce((a, b) => a + b.total, 0);
  const countSum = buckets.reduce((a, b) => a + b.count, 0);
  const withSales = buckets.filter((b) => b.count > 0);
  // Quantos rótulos mostrar no eixo, para caber sem sobrepor.
  const labelEvery = Math.max(1, Math.ceil(buckets.length / (isMobile ? 6 : 12)));

  const periodWord = granularity === 'DAY' ? 'dia' : granularity === 'WEEK' ? 'semana' : 'mês';

  return (
    <section aria-label="Vendas por período" className={`rounded-2xl border border-rose-500/30 ${isMobile ? 'bg-[#111827]/80' : 'bg-[#111827]'} p-4 space-y-4 shadow-lg shadow-rose-950/20`} data-testid="sales-period-chart">
      <div className="flex flex-col gap-3">
        <div role="group" aria-label="Agrupar vendas por" className="grid grid-cols-3 gap-1 rounded-xl bg-[#0B0F19] p-1">
          {ORDER.map((g) => (
            <button
              key={g}
              type="button"
              aria-pressed={granularity === g}
              onClick={() => onGranularityChange(g)}
              className={`min-h-[44px] rounded-lg text-xs font-bold transition-colors ${
                granularity === g ? 'bg-rose-600 text-white' : 'text-slate-300 hover:bg-white/5'
              }`}
            >
              {GRANULARITY_LABELS[g]}
            </button>
          ))}
        </div>
      </div>

      {buckets.length === 0 ? (
        <p className="text-sm text-slate-400 py-6 text-center">Nenhuma venda concluída no período.</p>
      ) : (
        <>
          <div
            role="img"
            aria-label={`Vendas por ${periodWord}: ${buckets.length} intervalos, total ${formatCurrency(totalSum)} em ${countSum} venda(s)`}
            className={`flex items-end gap-[2px] ${barAreaHeight} border-b border-white/10`}
          >
            {buckets.map((b) => {
              const pct = maxTotal > 0 ? (b.total / maxTotal) * 100 : 0;
              return (
                <div key={b.key} className="flex-1 min-w-[3px] h-full flex flex-col justify-end items-stretch" title={`${b.label}: R$ ${formatCurrency(b.total)} (${b.count} venda(s))`}>
                  <div
                    className={`w-full rounded-t ${b.count > 0 ? 'bg-gradient-to-t from-rose-700 to-rose-400' : 'bg-slate-700/60'}`}
                    style={{ height: b.count > 0 ? `${Math.max(pct, 3)}%` : '2px' }}
                  />
                </div>
              );
            })}
          </div>
          <div className="flex gap-[2px]" aria-hidden="true">
            {buckets.map((b, i) => (
              <span key={b.key} className="flex-1 min-w-[3px] text-center text-[10px] text-slate-400 whitespace-nowrap overflow-visible">
                {i % labelEvery === 0 ? b.label : ''}
              </span>
            ))}
          </div>

          {isMobile ? (
            <ul className="space-y-2" aria-label="Valores por período">
              {withSales.map((b) => (
                <li key={b.key} className="flex items-center justify-between gap-3 rounded-xl bg-[#0B0F19]/60 px-3 py-2.5">
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-white">{b.label}</p>
                    <p className="text-xs text-slate-400 tabular-nums">{b.count} venda(s)</p>
                  </div>
                  <p className="text-sm font-bold text-slate-100 tabular-nums shrink-0">R$ {formatCurrency(b.total)}</p>
                </li>
              ))}
              <li className="flex items-center justify-between gap-3 rounded-xl border border-rose-500/30 px-3 py-2.5" data-testid="sales-series-total">
                <p className="text-sm font-bold text-white">Total do gráfico</p>
                <div className="text-right">
                  <p className="text-sm font-black text-white tabular-nums">R$ {formatCurrency(totalSum)}</p>
                  <p className="text-xs text-slate-400 tabular-nums">{countSum} venda(s)</p>
                </div>
              </li>
            </ul>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm text-left" aria-label="Valores por período">
                <thead className="text-[11px] uppercase tracking-wider text-slate-400 border-b border-white/10">
                  <tr>
                    <th scope="col" className="py-2 font-bold">Período</th>
                    <th scope="col" className="py-2 font-bold text-right">Vendas</th>
                    <th scope="col" className="py-2 font-bold text-right">Faturamento</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/5">
                  {withSales.map((b) => (
                    <tr key={b.key}>
                      <td className="py-2 text-slate-100">{b.label}</td>
                      <td className="py-2 text-right tabular-nums text-slate-300">{b.count}</td>
                      <td className="py-2 text-right tabular-nums text-slate-100">R$ {formatCurrency(b.total)}</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot className="border-t border-white/20 font-bold text-white" data-testid="sales-series-total">
                  <tr>
                    <td className="py-2">Total do gráfico</td>
                    <td className="py-2 text-right tabular-nums">{countSum}</td>
                    <td className="py-2 text-right tabular-nums">R$ {formatCurrency(totalSum)}</td>
                  </tr>
                </tfoot>
              </table>
            </div>
          )}
        </>
      )}
    </section>
  );
};
