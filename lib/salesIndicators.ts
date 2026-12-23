import { isInRange } from './utils';
import { computeSalesKpis, SeriesSale } from './salesSeries';

/**
 * Indicadores estratégicos do relatório financeiro que dependem de vendas.
 * Puro: sem store e sem React. A base é a mesma do KPI "Total vendido": só vendas COMPLETED.
 */

export interface IndicatorSale extends SeriesSale {
  paymentMethod?: string | null;
  paymentType?: string | null;
  downPayment?: number | null;
  downPaymentMethod?: string | null;
  remainingAmount?: number | null;
  remainingPaymentMethod?: string | null;
  cardInstallments?: number | null;
}

/** Receita de vendas: soma só as concluídas, igual ao KPI "Total vendido". */
export const salesRevenue = (sales: SeriesSale[]): number => computeSalesKpis(sales).total;

/** O celular grava códigos (CREDIT_CARD) e o computador grava nomes (Cartão Crédito): os dois viram o mesmo nome. */
const METHOD_LABEL: Record<string, string> = {
  CREDIT_CARD: 'Cartão Crédito', DEBIT_CARD: 'Cartão Débito', CASH: 'Dinheiro', PIX: 'PIX', BOLETO: 'Boleto',
};
export const paymentMethodLabel = (method?: string | null): string => {
  const m = (method || '').trim();
  if (!m) return 'Outros';
  const code = METHOD_LABEL[m.toUpperCase()];
  if (code) return code;
  const low = m.toLowerCase();
  if (low.includes('débito') || low.includes('debito')) return 'Cartão Débito';
  if (low.includes('crédito') || low.includes('credito')) return 'Cartão Crédito';
  if (low === 'pix') return 'PIX';
  return m;
};

/** Cartão de crédito ou parcelado. Débito não é crédito. */
export const isCreditMethod = (method?: string | null) => {
  const label = paymentMethodLabel(method).toLowerCase();
  if (label.includes('débito')) return false;
  return label.includes('crédito') || label.includes('cartão') || label.includes('cartao') || label.includes('parcelado');
};

/**
 * Partes pagas de uma venda: integral = uma parte; parcial = entrada + restante, cada uma com a sua forma.
 * As parcelas do cartão gravadas na venda (cardInstallments) são do restante na venda parcial.
 */
export const paymentParts = (s: IndicatorSale): { method: string; amount: number; installments: number }[] => {
  const total = Number(s.total) || 0;
  const inst = Number(s.cardInstallments) || 0;
  if (s.paymentType !== 'PARTIAL') return [{ method: s.paymentMethod || '', amount: total, installments: inst }];
  const down = Math.min(total, Number(s.downPayment) || 0);
  const rest = Number(s.remainingAmount) || Math.max(0, total - down);
  return [
    { method: s.downPaymentMethod || s.paymentMethod || '', amount: down, installments: 0 },
    { method: s.remainingPaymentMethod || s.paymentMethod || '', amount: rest, installments: inst },
  ];
};

/** Parcelada = crédito em 2x ou mais (ou forma "Parcelado"). Crédito em 1x conta como à vista. */
const isInstallmentPart = (p: { method: string; installments: number }) =>
  isCreditMethod(p.method) && (p.installments >= 2 || paymentMethodLabel(p.method).toLowerCase().includes('parcelado'));

/**
 * Vendas concluídas: quanto foi no crédito (dependência de crédito, em %) e quanto foi parcelado (2x ou mais).
 * Conta só a parte paga no crédito: na venda parcial, entrada no PIX e restante no cartão, entra só o restante.
 */
export const creditIndicators = (sales: IndicatorSale[]) => {
  const done = (sales || []).filter((s) => s.status === 'COMPLETED');
  const total = salesRevenue(done);
  let credit = 0;
  let installment = 0;
  for (const s of done) {
    for (const p of paymentParts(s)) {
      if (isCreditMethod(p.method)) credit += p.amount;
      if (isInstallmentPart(p)) installment += p.amount;
    }
  }
  return { total, credit, installment, dependency: total > 0 ? (credit / total) * 100 : 0 };
};

/**
 * A data cai no mês (0 a 11) do ano? Compara o dia do calendário, então o último dia entra inteiro
 * e datas sem hora (AAAA-MM-DD) não escorregam para o mês anterior por causa do fuso.
 */
export const isInCalendarMonth = (date: string, year: number, month: number): boolean =>
  isInRange(date, 'MONTH', { selectedYear: year, selectedMonth: month });

interface TurnoverSale {
  date: string;
  status?: string | null;
  items?: { productId?: string | null; quantity?: number | null }[] | null;
}

/** Unidades vendidas por produto desde `since`. Só vendas concluídas: cancelada ou pendente não é giro. */
export const productTurnover = (sales: TurnoverSale[] | null | undefined, since: Date): Record<string, number> => {
  const turnover: Record<string, number> = {};
  for (const sale of sales || []) {
    if (sale.status !== 'COMPLETED' || !(new Date(sale.date) >= since)) continue;
    for (const item of sale.items || []) {
      if (item.productId) turnover[item.productId] = (turnover[item.productId] || 0) + (Number(item.quantity) || 0);
    }
  }
  return turnover;
};
