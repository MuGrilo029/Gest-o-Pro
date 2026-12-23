/**
 * Quantos registros o app carrega de cada tabela (os mais recentes primeiro).
 * Quando a loja passa desse número, os mais antigos ficam de fora das somas: os Relatórios avisam.
 */
export const LOAD_LIMITS = {
  transactions: 2000,
  sales: 1000,
  stockMovements: 1000,
} as const;

/** Nomes das listas que bateram no limite de carga (vazio = tudo carregado). */
export const reachedLoadLimits = (counts: { transactions: number; sales: number; stockMovements: number }): string[] => {
  const out: string[] = [];
  if (counts.sales >= LOAD_LIMITS.sales) out.push(`vendas (últimas ${LOAD_LIMITS.sales})`);
  if (counts.transactions >= LOAD_LIMITS.transactions) out.push(`lançamentos financeiros (últimos ${LOAD_LIMITS.transactions})`);
  if (counts.stockMovements >= LOAD_LIMITS.stockMovements) out.push(`movimentos de estoque (últimos ${LOAD_LIMITS.stockMovements})`);
  return out;
};
