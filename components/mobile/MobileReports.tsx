import React, { Suspense, useMemo, useState } from 'react';
import { BarChart3 } from 'lucide-react';
import { useAppStore } from '../../store';
import { formatCurrency, formatDisplayDate, isInRange } from '../../lib/utils';
import { isAfterThisMonth } from '../../lib/recurringDates';
import { stagnantProducts } from '../../lib/reportCalc';
import { isDirectCost, matchCategory } from '../../lib/reportRules';
import { buildSalesSeries, computeSalesKpis, SeriesGranularity } from '../../lib/salesSeries';
import { SalesPeriodChart } from '../reports/SalesPeriodChart';
import { ScreenErrorBoundary } from '../ScreenStatus';
import { lazyScreen } from '../../lib/lazyScreen';

// A biblioteca de gráficos é pesada: no celular ela só baixa quando esta tela abre, sem segurar os números.
const TrendChart = lazyScreen(() => import('../reports/TrendChart'), 'TrendChart');

type Period = 'TODAY' | 'WEEK' | 'MONTH' | 'YEAR';
type Tab = 'FINANCIAL' | 'SALES' | 'STOCK' | 'EXPENSES' | 'CUSTOMERS' | 'BOLETOS';

const PERIODS: { value: Period; label: string }[] = [
  { value: 'TODAY', label: 'Hoje' },
  { value: 'WEEK', label: 'Semana' },
  { value: 'MONTH', label: 'Mês' },
  { value: 'YEAR', label: 'Ano' },
];

const TABS: { value: Tab; label: string }[] = [
  { value: 'FINANCIAL', label: 'DRE' },
  { value: 'SALES', label: 'Vendas' },
  { value: 'STOCK', label: 'Estoque' },
  { value: 'EXPENSES', label: 'Despesas' },
  { value: 'CUSTOMERS', label: 'Clientes' },
  { value: 'BOLETOS', label: 'Boletos' },
];


const Kpi: React.FC<{ label: string; value: string; wide?: boolean }> = ({ label, value, wide }) => (
  <div className={`rounded-2xl bg-[#111827]/80 border border-white/10 p-3.5 ${wide ? 'col-span-2' : ''}`}>
    <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400">{label}</p>
    <p className="mt-1 text-lg font-black text-white tabular-nums break-words">{value}</p>
  </div>
);

const Empty: React.FC<{ text: string }> = ({ text }) => (
  <p className="text-sm text-slate-400 rounded-2xl bg-[#111827]/80 border border-white/10 p-4">{text}</p>
);

/**
 * Relatórios no celular, com as mesmas regras do desktop (pages/Reports.tsx):
 * - Resultado de caixa (DRE): lançamentos PAID pela data de vencimento; custo direto x despesa operacional (lib/reportRules).
 * - Vendas e Clientes: vendas COMPLETED do período.
 * - Estoque: valor (qtd x custo), estoque baixo (qtd <= mínimo) e baixo giro (com saldo e sem venda há mais de 90 dias).
 * - Despesas: despesas pagas do período por grupo, sem custos diretos (como o desktop).
 * - Boletos: boletos a vencer no período e todos os atrasados. As simulações ficam no desktop.
 */
export const MobileReports: React.FC = () => {
  const { sales, transactions, products, categories, categoryGroups } = useAppStore();
  const [period, setPeriod] = useState<Period>('MONTH');
  const [tab, setTab] = useState<Tab>('FINANCIAL');
  const [salesGran, setSalesGran] = useState<SeriesGranularity>('DAY');

  // Vendas do período (mesmo filtro dos KPIs): gráfico, tabela e total usam esta lista.
  const salesSeries = useMemo(() => {
    const today = new Date();
    const opts = { selectedMonth: today.getMonth(), selectedYear: today.getFullYear() };
    const periodSales = (sales || []).filter(s => isInRange(s.date, period, opts));
    return { kpis: computeSalesKpis(periodSales), buckets: buildSalesSeries(periodSales, salesGran) };
  }, [sales, period, salesGran]);

  const data = useMemo(() => {
    const today = new Date();
    const opts = { selectedMonth: today.getMonth(), selectedYear: today.getFullYear() };
    const inPeriod = (d: string) => isInRange(d, period, opts);
    const cats = categories || [];
    const groups = categoryGroups || [];

    // DRE
    const periodTrans = (transactions || []).filter(t => inPeriod(t.dueDate) && t.status === 'PAID');
    const revenue = periodTrans.filter(t => t.type === 'INCOME').reduce((a, t) => a + (Number(t.amount) || 0), 0);
    const expenses = periodTrans.filter(t => t.type === 'EXPENSE');
    const costOf = (t: any) => {
      const cat = matchCategory(t.category || '', cats);
      const grp = groups.find(g => g.id === cat?.groupId);
      return { cat, groupName: grp?.name };
    };
    let directCosts = 0;
    let opex = 0;
    for (const t of expenses) {
      const { cat, groupName } = costOf(t);
      const amount = Number(t.amount) || 0;
      if (isDirectCost(cat, t.category || '', groupName)) directCosts += amount; else opex += amount;
    }
    const grossProfit = revenue - directCosts;
    const netProfit = grossProfit - opex;

    // Vendas e clientes (vendas concluídas do período)
    const periodSales = (sales || []).filter(s => s.status === 'COMPLETED' && inPeriod(s.date));
    const salesRevenue = periodSales.reduce((a, s) => a + (Number(s.total) || 0), 0);
    const byCustomer = new Map<string, { name: string; revenue: number; count: number }>();
    for (const s of periodSales) {
      // Mesmo cliente = mesmo telefone; sem telefone, mesmo nome (sem acento, caixa ou espaços extras).
      const name = (s.customerName || '').trim() || 'Cliente Final';
      const phone = (s.customerPhone || '').replace(/\D/g, '');
      const key = phone.length >= 8 ? `tel:${phone}` : `nome:${name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').toLowerCase()}`;
      const cur = byCustomer.get(key) || { name, revenue: 0, count: 0 };
      cur.revenue += Number(s.total) || 0;
      cur.count += 1;
      byCustomer.set(key, cur);
    }
    const customers = [...byCustomer.values()].sort((a, b) => b.revenue - a.revenue);
    const discountFactor = (s: { total?: number; items?: { unitPrice?: number; quantity?: number }[] }) => {
      const gross = (s.items || []).reduce((a, i) => a + (Number(i.unitPrice) || 0) * (Number(i.quantity) || 0), 0);
      return gross > 0 ? (Number(s.total) || 0) / gross : 1;
    };
    const topProducts = (() => {
      const m = new Map<string, { name: string; qty: number; revenue: number }>();
      for (const s of periodSales) for (const it of s.items || []) {
        const key = it.productId || it.productName;
        const cur = m.get(key) || { name: it.productName, qty: 0, revenue: 0 };
        cur.qty += Number(it.quantity) || 0;
        // Receita com o desconto da venda repartido entre os itens (como no computador).
        cur.revenue += (Number(it.quantity) || 0) * (Number(it.unitPrice) || 0) * discountFactor(s);
        m.set(key, cur);
      }
      return [...m.values()].sort((a, b) => b.revenue - a.revenue).slice(0, 5);
    })();

    // Estoque
    const prods = products || [];
    const stockValue = prods.reduce((a, p) => a + (Number(p.quantity) || 0) * (Number(p.cost) || 0), 0);
    const lowStock = prods.filter(p => (Number(p.minStock) || 0) > 0 && (Number(p.quantity) || 0) <= (Number(p.minStock) || 0));
    const stagnant = stagnantProducts(prods, sales || [], today);

    // Despesas por grupo (sem custos diretos, como no desktop)
    const allExpenses = (transactions || []).filter(t => t.type === 'EXPENSE' && inPeriod(t.dueDate));
    // As contas fixas do ano já ficam gravadas: as de depois deste mês não entram no total.
    const isFuture = (t: { status: string; dueDate: string }) => t.status !== 'PAID' && isAfterThisMonth(t.dueDate);
    const expFuture = allExpenses.filter(isFuture).reduce((a, t) => a + (Number(t.amount) || 0), 0);
    const expenseTrans = allExpenses.filter(t => !isFuture(t));
    const expTotal = expenseTrans.reduce((a, t) => a + (Number(t.amount) || 0), 0);
    const expPaid = expenseTrans.filter(t => t.status === 'PAID').reduce((a, t) => a + (Number(t.amount) || 0), 0);
    const expPending = expenseTrans.filter(t => t.status === 'PENDING' || t.status === 'LATE').reduce((a, t) => a + (Number(t.amount) || 0), 0);
    const byGroup = new Map<string, number>();
    for (const t of expenseTrans) {
      if (t.status !== 'PAID') continue;
      const { cat, groupName } = costOf(t);
      if (isDirectCost(cat, t.category || '', groupName)) continue;
      const name = groupName || 'Sem grupo';
      byGroup.set(name, (byGroup.get(name) || 0) + (Number(t.amount) || 0));
    }
    const groupRows = [...byGroup.entries()].sort((a, b) => b[1] - a[1]);

    // Boletos a vencer no período, e todos os atrasados (reais)
    const boletos = (transactions || [])
      .filter(t => t.type === 'EXPENSE' && t.hasBoleto === true && (t.status === 'LATE' || (t.status === 'PENDING' && inPeriod(t.dueDate))))
      .sort((a, b) => (a.dueDate || '').localeCompare(b.dueDate || ''));
    const boletosTotal = boletos.reduce((a, t) => a + (Number(t.amount) || 0), 0);

    return {
      revenue, directCosts, grossProfit, opex, netProfit,
      salesRevenue, salesCount: periodSales.length, topProducts, customers, hasSales: periodSales.length > 0,
      stockValue, lowStock, stagnant,
      expTotal, expPaid, expPending, expFuture, groupRows,
      boletos, boletosTotal,
    };
  }, [sales, transactions, products, categories, categoryGroups, period]);

  return (
    <div className="space-y-4" data-testid="mobile-reports">
      <div className="flex items-center gap-2">
        <BarChart3 size={18} className="text-rose-400" />
        <h2 className="text-lg font-bold text-white">Relatórios</h2>
      </div>

      <div className="grid grid-cols-4 gap-2" role="group" aria-label="Período">
        {PERIODS.map(p => (
          <button key={p.value} type="button" aria-pressed={period === p.value} onClick={() => setPeriod(p.value)}
            className={`min-h-[44px] rounded-xl border text-xs font-bold ${period === p.value ? 'bg-rose-600 border-rose-500 text-white' : 'bg-[#111827]/80 border-white/10 text-slate-300'}`}>
            {p.label}
          </button>
        ))}
      </div>

      <div className="flex flex-wrap gap-2 pb-1" role="tablist" aria-label="Relatório">
        {TABS.map(t => (
          <button key={t.value} type="button" role="tab" aria-selected={tab === t.value} onClick={() => setTab(t.value)}
            className={`min-h-[44px] shrink-0 px-4 rounded-full border text-xs font-bold ${tab === t.value ? 'bg-rose-600 border-rose-500 text-white' : 'bg-[#111827]/80 border-white/10 text-slate-300'}`}>
            {t.label}
          </button>
        ))}
      </div>

      {tab === 'FINANCIAL' && (
        <div className="space-y-3">
        <p className="text-xs text-slate-400">Resultado de caixa: tudo o que entrou menos tudo o que saiu pago, pela data de vencimento. O lucro das vendas está no gráfico abaixo.</p>
        <div className="grid grid-cols-2 gap-2" role="group" aria-label="DRE">
          <Kpi label="(+) Entradas pagas" value={formatCurrency(data.revenue)} wide />
          <Kpi label="(-) Compras e custos diretos pagos" value={formatCurrency(data.directCosts)} />
          <Kpi label="(=) Resultado após custos diretos" value={formatCurrency(data.grossProfit)} />
          <Kpi label="(-) Despesas operacionais" value={formatCurrency(data.opex)} />
          <Kpi label="(=) Resultado de caixa" value={formatCurrency(data.netProfit)} wide />
        </div>
        <ScreenErrorBoundary dark screenKey="trend">
          <Suspense fallback={<Empty text="Carregando o gráfico..." />}>
            <TrendChart variant="mobile" year={new Date().getFullYear()} />
          </Suspense>
        </ScreenErrorBoundary>
        </div>
      )}

      {tab === 'SALES' && (
        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-2" role="group" aria-label="Resumo de vendas">
            <Kpi label="Total vendido" value={salesSeries.kpis.count > 0 ? formatCurrency(salesSeries.kpis.total) : 'Sem vendas'} wide />
            <Kpi label="Quantidade de vendas" value={String(salesSeries.kpis.count)} />
            <Kpi label="Ticket médio" value={salesSeries.kpis.count > 0 ? formatCurrency(salesSeries.kpis.averageTicket) : '—'} />
          </div>
          <SalesPeriodChart
            variant="mobile"
            buckets={salesSeries.buckets}
            granularity={salesGran}
            onGranularityChange={setSalesGran}
          />
          <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400">Mais vendidos</p>
          {data.topProducts.length === 0 ? <Empty text="Nenhuma venda no período." /> : (
            <ul className="rounded-2xl bg-[#111827]/80 border border-white/10 divide-y divide-white/5 overflow-hidden">
              {data.topProducts.map((p, i) => (
                <li key={`${p.name}-${i}`} className="px-4 py-3 flex items-center justify-between gap-3">
                  <div className="min-w-0"><p className="text-sm font-semibold text-white truncate">{i + 1}. {p.name}</p><p className="text-xs text-slate-400 tabular-nums">{p.qty} un.</p></div>
                  <p className="text-sm font-bold text-slate-200 tabular-nums shrink-0">{formatCurrency(p.revenue)}</p>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {tab === 'STOCK' && (
        <div className="space-y-3">
          <Kpi label="Valor em estoque (qtd x custo)" value={formatCurrency(data.stockValue)} />
          <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400">Estoque baixo</p>
          {data.lowStock.length === 0 ? <Empty text="Nenhum item em estoque baixo." /> : (
            <ul className="rounded-2xl bg-[#111827]/80 border border-white/10 divide-y divide-white/5 overflow-hidden">
              {data.lowStock.map((p, i) => (
                <li key={`${p.id}-${i}`} className="px-4 py-3">
                  <p className="text-sm font-semibold text-white truncate">{p.name}</p>
                  <p className="text-xs text-slate-400 tabular-nums">Atual {p.quantity} · mínimo {p.minStock}</p>
                </li>
              ))}
            </ul>
          )}
          <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400">Baixo giro (sem venda há mais de 90 dias)</p>
          {data.stagnant.length === 0 ? <Empty text="Nenhum item parado." /> : (
            <ul className="rounded-2xl bg-[#111827]/80 border border-white/10 divide-y divide-white/5 overflow-hidden">
              {data.stagnant.map((p, i) => (
                <li key={`${p.id}-${i}`} className="px-4 py-3">
                  <p className="text-sm font-semibold text-white truncate">{p.name}</p>
                  <p className="text-xs text-slate-400 tabular-nums">{p.quantity} {p.unit || 'un'}. · {p.since ? `${p.sinceKind === 'venda' ? 'última venda' : 'entrada'} ${formatDisplayDate(p.since)}` : 'sem data'}</p>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {tab === 'EXPENSES' && (
        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-2">
            <Kpi label="Total de despesas" value={formatCurrency(data.expTotal)} wide />
            <Kpi label="Pago" value={formatCurrency(data.expPaid)} />
            <Kpi label="Pendente" value={formatCurrency(data.expPending)} />
            {data.expFuture > 0 && <Kpi label="Vence depois deste mês (fora do total)" value={formatCurrency(data.expFuture)} wide />}
          </div>
          <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400">Pagas por grupo (sem custos diretos)</p>
          {data.groupRows.length === 0 ? <Empty text="Nenhuma despesa no período." /> : (
            <ul className="rounded-2xl bg-[#111827]/80 border border-white/10 divide-y divide-white/5 overflow-hidden">
              {data.groupRows.map(([name, value]) => (
                <li key={name} className="px-4 py-3 flex items-center justify-between gap-3">
                  <p className="text-sm font-semibold text-white truncate">{name}</p>
                  <p className="text-sm font-bold text-slate-200 tabular-nums shrink-0">{formatCurrency(value)}</p>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {tab === 'CUSTOMERS' && (
        <div className="space-y-3">
          <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400">Concentração de vendas (top 5)</p>
          {data.customers.length === 0 ? <Empty text="Nenhuma venda no período." /> : (
            <ul className="rounded-2xl bg-[#111827]/80 border border-white/10 divide-y divide-white/5 overflow-hidden">
              {data.customers.slice(0, 5).map((c, i) => (
                <li key={`${c.name}-${i}`} className="px-4 py-3 flex items-center justify-between gap-3">
                  <div className="min-w-0"><p className="text-sm font-semibold text-white truncate">{i + 1}. {c.name}</p><p className="text-xs text-slate-400 tabular-nums">{c.count} venda(s) · ticket {formatCurrency(c.revenue / c.count)}</p></div>
                  <p className="text-sm font-bold text-slate-200 tabular-nums shrink-0">{formatCurrency(c.revenue)}</p>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {tab === 'BOLETOS' && (
        <div className="space-y-3">
          <Kpi label="Boletos do período e todos os atrasados" value={formatCurrency(data.boletosTotal)} />
          {data.boletos.length === 0 ? <Empty text="Nenhum boleto pendente no período." /> : (
            <ul className="rounded-2xl bg-[#111827]/80 border border-white/10 divide-y divide-white/5 overflow-hidden">
              {data.boletos.map(t => (
                <li key={t.id} className="px-4 py-3 flex items-center justify-between gap-3">
                  <div className="min-w-0"><p className="text-sm font-semibold text-white truncate">{t.description}</p><p className="text-xs text-slate-400">Vence {formatDisplayDate(t.dueDate)} · {t.status === 'LATE' ? 'Atrasado' : 'Pendente'}</p></div>
                  <p className="text-sm font-bold text-slate-200 tabular-nums shrink-0">{formatCurrency(Number(t.amount) || 0)}</p>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
};
