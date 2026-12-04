import React, { useMemo, useState } from 'react';
import { BarChart3 } from 'lucide-react';
import { useAppStore } from '../../store';
import { formatCurrency, isInRange } from '../../lib/utils';

type Period = 'TODAY' | 'WEEK' | 'MONTH' | 'YEAR';

const PERIODS: { value: Period; label: string }[] = [
  { value: 'TODAY', label: 'Hoje' },
  { value: 'WEEK', label: 'Semana' },
  { value: 'MONTH', label: 'Mês' },
  { value: 'YEAR', label: 'Ano' },
];

/**
 * Resumo de Relatórios no celular. As contas são as mesmas do Dashboard mobile:
 * faturamento = vendas não canceladas no período; recebido e pago = lançamentos PAID do período.
 * Os demais relatórios (DRE, estoque, boletos, previsões) ficam na versão desktop.
 */
export const MobileReports: React.FC = () => {
  const { sales, transactions } = useAppStore();
  const [period, setPeriod] = useState<Period>('MONTH');

  const summary = useMemo(() => {
    const today = new Date();
    const opts = { selectedMonth: today.getMonth(), selectedYear: today.getFullYear() };
    const activeSales = (sales || []).filter(s => s.status !== 'CANCELLED' && isInRange(s.date, period, opts));
    const revenue = activeSales.reduce((acc, s) => acc + (Number(s.total) || 0), 0);
    const count = activeSales.length;
    const trans = (transactions || []).filter(t => t.status === 'PAID' && isInRange(t.date, period, opts));
    const received = trans.filter(t => t.type === 'INCOME').reduce((acc, t) => acc + (Number(t.amount) || 0), 0);
    const paid = trans.filter(t => t.type === 'EXPENSE').reduce((acc, t) => acc + (Number(t.amount) || 0), 0);

    const byProduct = new Map<string, { name: string; qty: number; revenue: number }>();
    for (const s of activeSales) {
      for (const it of s.items || []) {
        const key = it.productId || it.productName;
        const cur = byProduct.get(key) || { name: it.productName, qty: 0, revenue: 0 };
        cur.qty += Number(it.quantity) || 0;
        cur.revenue += (Number(it.quantity) || 0) * (Number(it.unitPrice) || 0);
        byProduct.set(key, cur);
      }
    }
    const top = [...byProduct.values()].sort((a, b) => b.qty - a.qty).slice(0, 5);
    return { revenue, count, received, paid, top, hasSales: count > 0 };
  }, [sales, transactions, period]);

  const kpis = [
    { label: 'Faturamento', value: summary.hasSales ? formatCurrency(summary.revenue) : 'Sem vendas' },
    { label: 'Vendas', value: String(summary.count) },
    { label: 'Ticket médio', value: summary.hasSales ? formatCurrency(summary.revenue / summary.count) : '—' },
    { label: 'Recebido', value: formatCurrency(summary.received) },
    { label: 'Pago', value: formatCurrency(summary.paid) },
  ];

  return (
    <div className="space-y-4" data-testid="mobile-reports">
      <div className="flex items-center gap-2">
        <BarChart3 size={18} className="text-rose-400" />
        <h2 className="text-lg font-bold text-white">Relatórios</h2>
      </div>

      <div className="grid grid-cols-4 gap-2" role="group" aria-label="Período">
        {PERIODS.map(p => (
          <button
            key={p.value}
            type="button"
            aria-pressed={period === p.value}
            onClick={() => setPeriod(p.value)}
            className={`min-h-[44px] rounded-xl border text-xs font-bold ${period === p.value ? 'bg-rose-600 border-rose-500 text-white' : 'bg-[#111827]/80 border-white/10 text-slate-300'}`}
          >
            {p.label}
          </button>
        ))}
      </div>

      <div className="grid grid-cols-2 gap-2">
        {kpis.map((k, i) => (
          <div key={k.label} className={`rounded-2xl bg-[#111827]/80 border border-white/10 p-3.5 ${i === 0 ? 'col-span-2' : ''}`}>
            <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400">{k.label}</p>
            <p className="mt-1 text-lg font-black text-white tabular-nums break-words">{k.value}</p>
          </div>
        ))}
      </div>

      <section className="space-y-2" aria-label="Produtos mais vendidos">
        <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400">Mais vendidos</p>
        {summary.top.length === 0 ? (
          <p className="text-sm text-slate-400 rounded-2xl bg-[#111827]/80 border border-white/10 p-4">Nenhuma venda no período.</p>
        ) : (
          <ul className="rounded-2xl bg-[#111827]/80 border border-white/10 divide-y divide-white/5 overflow-hidden">
            {summary.top.map((p, idx) => (
              <li key={`${p.name}-${idx}`} className="px-4 py-3 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-white truncate">{idx + 1}. {p.name}</p>
                  <p className="text-xs text-slate-400 tabular-nums">{p.qty} un.</p>
                </div>
                <p className="text-sm font-bold text-slate-200 tabular-nums shrink-0">{formatCurrency(p.revenue)}</p>
              </li>
            ))}
          </ul>
        )}
      </section>

      <p className="text-[11px] text-slate-500">
        DRE, estoque, boletos e previsões continuam na versão desktop.
      </p>
    </div>
  );
};
