import { parseISO } from './utils';

/**
 * Contas dos indicadores da aba Relatórios > Financeiro e Estoque. Puras: sem store e sem React.
 */

/**
 * Ponto de equilíbrio = despesas fixas ÷ margem de contribuição.
 * Margem de contribuição = (vendas − custo dos produtos vendidos − despesas variáveis) ÷ vendas.
 * Sem vendas ou com margem zero/negativa não há ponto de equilíbrio (null): a tela explica.
 */
export const breakEvenPoint = (p: { fixed: number; variable: number; revenue: number; cogs: number }) => {
  if (p.revenue <= 0) return { value: null as number | null, margin: null as number | null };
  const margin = (p.revenue - p.cogs - p.variable) / p.revenue;
  return { value: margin > 0 ? p.fixed / margin : null, margin };
};

/** Meses (AAAA-MM) diferentes entre as datas. */
export const monthsWithMovement = (dates: string[]): number =>
  new Set(dates.filter(Boolean).map((d) => {
    const x = parseISO(d);
    return `${x.getFullYear()}-${x.getMonth()}`;
  })).size;

/**
 * Média mensal dos valores dos últimos 90 dias até hoje, dividindo pelos meses que tiveram movimento (1 a 3).
 * Loja nova com 1 mês de uso não fica com a média dividida por 3.
 */
export const monthlyAverage = (items: { date: string; amount: number }[], today = new Date()): number => {
  const end = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  const start = new Date(end.getFullYear(), end.getMonth(), end.getDate() - 89);
  const inside = items.filter((i) => {
    if (!i.date) return false;
    const p = parseISO(i.date);
    const d = new Date(p.getFullYear(), p.getMonth(), p.getDate());
    return d >= start && d <= end;
  });
  const months = Math.min(3, monthsWithMovement(inside.map((i) => i.date)));
  if (!months) return 0;
  return inside.reduce((a, i) => a + (Number(i.amount) || 0), 0) / months;
};

/** Dias de caixa = saldo pago ÷ gasto médio por dia (média mensal ÷ 30). Saldo negativo mostra 0. */
export const cashReserveDays = (balance: number, avgMonthlyExpenses: number): number => {
  const daily = avgMonthlyExpenses / 30;
  if (daily <= 0) return 0;
  return Math.max(0, Math.floor(balance / daily));
};

/** Unidades para os próximos 45 dias pelo ritmo dos últimos 60: vendidas ÷ 60 × 45, arredondado para cima. */
export const purchaseNeed45 = (soldIn60Days: number): number => Math.ceil((soldIn60Days / 60) * 45);

/**
 * Categoria de despesa que mais cresceu em reais contra o período anterior.
 * Devolve o aumento em reais e em % (null quando a categoria não existia antes).
 */
export const topExpenseGrowth = (
  current: { category?: string; amount: number }[],
  previous: { category?: string; amount: number }[],
): { cat: string; growth: number; pct: number | null } | null => {
  const sum = (l: { category?: string; amount: number }[]) => l.reduce((acc: Record<string, number>, t) => {
    const c = t.category || 'Outros';
    acc[c] = (acc[c] || 0) + (Number(t.amount) || 0);
    return acc;
  }, {});
  const cur = sum(current);
  const prev = sum(previous);
  let best: { cat: string; growth: number; pct: number | null } | null = null;
  for (const [cat, value] of Object.entries(cur)) {
    const growth = value - (prev[cat] || 0);
    if (growth > 0 && (!best || growth > best.growth)) best = { cat, growth, pct: prev[cat] ? (growth / prev[cat]) * 100 : null };
  }
  return best;
};

/**
 * Produtos parados: em estoque e sem venda concluída há mais de `days` dias.
 * A referência é a última venda; sem venda, a data de entrada; sem as duas, entra como "sem data".
 */
export const stagnantProducts = <P extends { id: string; quantity?: unknown; entryDate?: string }>(
  products: P[],
  sales: { date: string; status?: string; items?: { productId?: string | null }[] | null }[],
  today = new Date(),
  days = 90,
): (P & { since: string | null; sinceKind: 'venda' | 'entrada' | 'sem data'; daysStopped: number | null })[] => {
  const t = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  const limit = new Date(t.getFullYear(), t.getMonth(), t.getDate() - days);
  const lastSale = new Map<string, string>();
  for (const s of sales || []) {
    if (s.status !== 'COMPLETED' || !s.date) continue;
    for (const i of s.items || []) {
      if (!i.productId) continue;
      const prev = lastSale.get(i.productId);
      if (!prev || parseISO(s.date) > parseISO(prev)) lastSale.set(i.productId, s.date);
    }
  }
  const out: (P & { since: string | null; sinceKind: 'venda' | 'entrada' | 'sem data'; daysStopped: number | null })[] = [];
  for (const p of products || []) {
    if (!((Number(p.quantity) || 0) > 0)) continue;
    const sold = lastSale.get(p.id);
    const since = sold || p.entryDate || null;
    const sinceKind = sold ? 'venda' : p.entryDate ? 'entrada' : 'sem data';
    if (!since) { out.push({ ...p, since, sinceKind, daysStopped: null }); continue; }
    const x = parseISO(since);
    const d = new Date(x.getFullYear(), x.getMonth(), x.getDate());
    if (d < limit) out.push({ ...p, since, sinceKind, daysStopped: Math.round((t.getTime() - d.getTime()) / 86400000) });
  }
  return out;
};
