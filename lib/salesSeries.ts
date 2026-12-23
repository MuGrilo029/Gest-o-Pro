import { parseISO } from './utils';

/**
 * Série de vendas por período (dia, semana ou mês) e KPIs do relatório de vendas.
 * Puro: sem store e sem React. Desktop (pages/Reports.tsx) e celular (components/mobile/MobileReports.tsx)
 * usam estas mesmas funções, então o gráfico, a tabela e os KPIs saem do mesmo cálculo.
 * Só entram vendas com status COMPLETED. O filtro de período fica com quem chama (isInRange).
 */

export type SeriesGranularity = 'DAY' | 'WEEK' | 'MONTH';

export const GRANULARITY_LABELS: Record<SeriesGranularity, string> = {
  DAY: 'Dia',
  WEEK: 'Semana',
  MONTH: 'Mês',
};

export interface SeriesSale {
  date: string;
  total: number | string | null | undefined;
  status: string;
}

export interface SeriesBucket {
  /** Início do intervalo em AAAA-MM-DD (local). */
  key: string;
  label: string;
  count: number;
  total: number;
}

export interface SalesKpis {
  total: number;
  count: number;
  averageTicket: number;
}

const pad = (n: number) => String(n).padStart(2, '0');

const toNumber = (v: unknown) => Number(v) || 0;

/** Só vendas concluídas contam em faturamento, quantidade e ticket. */
const completedOnly = <T extends SeriesSale>(sales: T[]): T[] =>
  (sales || []).filter((s) => s && s.status === 'COMPLETED');

/** Início do intervalo que contém a data: dia, segunda-feira da semana ou dia 1 do mês. */
export const bucketStart = (d: Date, g: SeriesGranularity): Date => {
  const x = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  if (g === 'MONTH') return new Date(x.getFullYear(), x.getMonth(), 1);
  if (g === 'WEEK') {
    const fromMonday = (x.getDay() + 6) % 7;
    x.setDate(x.getDate() - fromMonday);
  }
  return x;
};

const keyOf = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

const nextStart = (d: Date, g: SeriesGranularity): Date => {
  if (g === 'MONTH') return new Date(d.getFullYear(), d.getMonth() + 1, 1);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + (g === 'WEEK' ? 7 : 1));
};

const labelOf = (d: Date, g: SeriesGranularity): string => {
  if (g === 'MONTH') return d.toLocaleDateString('pt-BR', { month: 'short', year: '2-digit' });
  const day = d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' });
  return g === 'WEEK' ? `Sem ${day}` : day;
};

/** Limite de segurança: evita laço infinito com datas inválidas ou intervalos enormes. */
const MAX_BUCKETS = 2000;

/**
 * Série contínua do primeiro ao último dia com venda, com zeros nos intervalos sem venda.
 * A soma dos `total` das faixas é igual à soma das vendas concluídas recebidas.
 */
export const buildSalesSeries = (sales: SeriesSale[], g: SeriesGranularity): SeriesBucket[] => {
  const points = completedOnly(sales)
    .filter((s) => s.date)
    .map((s) => ({ d: parseISO(s.date), amount: toNumber(s.total) }))
    .filter((p) => !Number.isNaN(p.d.getTime()));
  if (points.length === 0) return [];

  const agg = new Map<string, { count: number; total: number }>();
  let first = bucketStart(points[0].d, g);
  let last = first;
  for (const p of points) {
    const start = bucketStart(p.d, g);
    if (start < first) first = start;
    if (start > last) last = start;
    const k = keyOf(start);
    const cur = agg.get(k) || { count: 0, total: 0 };
    cur.count += 1;
    cur.total += p.amount;
    agg.set(k, cur);
  }

  const buckets: SeriesBucket[] = [];
  for (let c = new Date(first); c <= last && buckets.length < MAX_BUCKETS; c = nextStart(c, g)) {
    const k = keyOf(c);
    const cur = agg.get(k);
    buckets.push({ key: k, label: labelOf(c, g), count: cur?.count ?? 0, total: cur?.total ?? 0 });
  }
  return buckets;
};

/** Faturamento, quantidade e ticket médio das vendas concluídas. Ticket = faturamento / quantidade. */
export const computeSalesKpis = (sales: SeriesSale[]): SalesKpis => {
  const done = completedOnly(sales);
  const total = done.reduce((acc, s) => acc + toNumber(s.total), 0);
  const count = done.length;
  return { total, count, averageTicket: count > 0 ? total / count : 0 };
};
