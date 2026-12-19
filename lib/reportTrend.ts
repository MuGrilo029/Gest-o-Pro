import { isDirectCost, matchCategory } from './reportRules';
import { bucketStart } from './salesSeries';
import { parseISO } from './utils';

/**
 * Dados do gráfico "Vendas, despesas e lucro" dos Relatórios (computador e celular).
 * Puro: sem store e sem React. São as mesmas regras do antigo gráfico "Performance Mensal", sem mudança de cálculo:
 * - Vendas: total das vendas COMPLETED, pela data da venda.
 * - Custos: custo atual dos produtos vendidos + despesas PAID de custo direto, pela data do lançamento.
 * - Despesas: demais despesas PAID, pela data do lançamento.
 * - Lucro: vendas - custos - despesas.
 */

export type TrendPeriod = '7D' | '30D' | '90D' | 'YEAR';

export const TREND_PERIODS: { value: TrendPeriod; label: string }[] = [
  { value: '7D', label: '7 dias' },
  { value: '30D', label: '30 dias' },
  { value: '90D', label: '90 dias' },
  { value: 'YEAR', label: 'Ano' },
];

export type TrendSeries = 'vendas' | 'custos' | 'despesas' | 'lucro';

export type TrendValues = Record<TrendSeries, number>;

export interface TrendBucket extends TrendValues {
  /** Primeiro dia da faixa em AAAA-MM-DD (local). */
  key: string;
  /** Rótulo curto do eixo. */
  label: string;
  /** Rótulo completo, para a caixa de valores e a tabela. */
  title: string;
}

interface TrendInput {
  sales: { date: string; total: unknown; status: string; items?: { productId?: string | null; quantity?: unknown }[] | null }[];
  transactions: { date: string; amount: unknown; status: string; type: string; category?: string }[];
  products: { id: string; cost?: unknown }[];
  categories: any[];
  categoryGroups: any[];
}

const DAYS: Record<Exclude<TrendPeriod, 'YEAR'>, number> = { '7D': 7, '30D': 30, '90D': 90 };

const num = (v: unknown) => Number(v) || 0;
const pad = (n: number) => String(n).padStart(2, '0');
const keyOf = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const dayMonth = (d: Date) => `${pad(d.getDate())}/${pad(d.getMonth() + 1)}`;
const addDays = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);

/** Primeiro e último dia do período. "7 dias" = hoje e os 6 dias anteriores; ano = janeiro a dezembro. */
export const trendRange = (period: TrendPeriod, year: number, today = new Date()): { start: Date; end: Date } => {
  if (period === 'YEAR') return { start: new Date(year, 0, 1), end: new Date(year, 11, 31) };
  const end = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  return { start: addDays(end, 1 - DAYS[period]), end };
};

/** Faixas do período: por dia (7 e 30 dias), por semana de segunda a domingo (90 dias) ou por mês (ano). */
export const buildTrend = (
  { sales, transactions, products, categories, categoryGroups }: TrendInput,
  period: TrendPeriod,
  year: number,
  today = new Date(),
): TrendBucket[] => {
  const { start, end } = trendRange(period, year, today);
  const unit = period === 'YEAR' ? 'MONTH' : period === '90D' ? 'WEEK' : 'DAY';

  const buckets = new Map<string, TrendBucket>();
  for (let d = start; d <= end; d = addDays(d, 1)) {
    const key = keyOf(bucketStart(d, unit));
    if (buckets.has(key)) continue;
    // A primeira e a última semana podem vir cortadas pelo período: o rótulo mostra só os dias que entraram.
    const sunday = addDays(bucketStart(d, 'WEEK'), 6);
    const last = sunday < end ? sunday : end;
    buckets.set(key, {
      key,
      label: unit === 'MONTH' ? d.toLocaleString('pt-BR', { month: 'short' }) : dayMonth(d),
      title: unit === 'MONTH' ? `${d.toLocaleString('pt-BR', { month: 'short' })} / ${d.getFullYear()}`
        : unit === 'WEEK' && last > d ? `${dayMonth(d)} a ${dayMonth(last)}`
        : d.toLocaleDateString('pt-BR', { weekday: 'short', day: '2-digit', month: '2-digit' }),
      vendas: 0, custos: 0, despesas: 0, lucro: 0,
    });
  }

  const find = (date: string) => {
    if (!date) return undefined;
    const p = parseISO(date);
    const d = new Date(p.getFullYear(), p.getMonth(), p.getDate());
    return d >= start && d <= end ? buckets.get(keyOf(bucketStart(d, unit))) : undefined;
  };

  const costs = new Map((products || []).map((p) => [p.id, num(p.cost)]));
  for (const s of sales || []) {
    const b = s.status === 'COMPLETED' ? find(s.date) : undefined;
    if (!b) continue;
    b.vendas += num(s.total);
    for (const i of s.items || []) b.custos += num(i.quantity) * ((i.productId && costs.get(i.productId)) || 0);
  }

  const direct = new Map<string, boolean>();
  const isDirect = (name: string) => {
    let r = direct.get(name);
    if (r === undefined) {
      const category = matchCategory(name, categories || []);
      r = isDirectCost(category, name, (categoryGroups || []).find((g) => g.id === category?.groupId)?.name);
      direct.set(name, r);
    }
    return r;
  };
  for (const t of transactions || []) {
    const b = t.type === 'EXPENSE' && t.status === 'PAID' ? find(t.date) : undefined;
    if (b) b[isDirect(t.category || '') ? 'custos' : 'despesas'] += num(t.amount);
  }

  const out = [...buckets.values()];
  for (const b of out) b.lucro = b.vendas - b.custos - b.despesas;
  return out;
};

/** Soma de todas as faixas: é o total que aparece nos botões do gráfico. */
export const trendTotals = (buckets: TrendBucket[]): TrendValues =>
  buckets.reduce((a, b) => ({
    vendas: a.vendas + b.vendas, custos: a.custos + b.custos, despesas: a.despesas + b.despesas, lucro: a.lucro + b.lucro,
  }), { vendas: 0, custos: 0, despesas: 0, lucro: 0 });

/** Visão acumulada: cada faixa soma as anteriores. */
export const accumulateTrend = (buckets: TrendBucket[]): TrendBucket[] => {
  const acc: TrendValues = { vendas: 0, custos: 0, despesas: 0, lucro: 0 };
  return buckets.map((b) => {
    for (const k of Object.keys(acc) as TrendSeries[]) acc[k] += b[k];
    return { ...b, ...acc };
  });
};
