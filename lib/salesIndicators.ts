import { isInRange } from './utils';
import { computeSalesKpis, SeriesSale } from './salesSeries';

/**
 * Indicadores estratégicos do relatório financeiro que dependem de vendas.
 * Puro: sem store e sem React. A base é a mesma do KPI "Total vendido": só vendas COMPLETED.
 */

export interface IndicatorSale extends SeriesSale {
  paymentMethod?: string | null;
  remainingPaymentMethod?: string | null;
}

/** Receita de vendas: soma só as concluídas, igual ao KPI "Total vendido". */
export const salesRevenue = (sales: SeriesSale[]): number => computeSalesKpis(sales).total;

const isCreditMethod = (method?: string | null) => {
  const m = (method || '').toLowerCase();
  return m.includes('cartão') || m.includes('cartao') || m.includes('parcelado');
};

/** Parte das vendas concluídas em cartão ou parcelado, e quanto isso representa do total (em %). */
export const creditIndicators = (sales: IndicatorSale[]) => {
  const total = salesRevenue(sales);
  const installment = salesRevenue(
    (sales || []).filter((s) => isCreditMethod(s.paymentMethod) || isCreditMethod(s.remainingPaymentMethod)),
  );
  return { total, installment, dependency: total > 0 ? (installment / total) * 100 : 0 };
};

/**
 * A data cai no mês (0 a 11) do ano? Compara o dia do calendário, então o último dia entra inteiro
 * e datas sem hora (AAAA-MM-DD) não escorregam para o mês anterior por causa do fuso.
 */
export const isInCalendarMonth = (date: string, year: number, month: number): boolean =>
  isInRange(date, 'MONTH', { selectedYear: year, selectedMonth: month });
