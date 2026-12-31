import type { Transaction } from '../types';
import { formatISO } from './utils';

/** Intervalo fixo entre um boleto e a sua cópia (pedido do dono). */
export const BOLETO_INTERVAL_DAYS = 30;

/** Soma dias de calendário. Usa só a parte YYYY-MM-DD e conta em UTC, então fuso e horário não mudam o dia. */
export const addDaysISO = (iso: string, days: number): string => {
  const [year, month, day] = iso.slice(0, 10).split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, day + days)).toISOString().slice(0, 10);
};

/** Boleto a pagar: a baixa dele grava a data do clique em dueDate. */
export const isPayableBoleto = (t: Pick<Transaction, 'hasBoleto' | 'type'>): boolean => !!t.hasBoleto && t.type === 'EXPENSE';

/** Tira o "(2/5)" que a série põe no fim da descrição. Só sai se for o número desta parcela. */
const withoutInstallmentSuffix = ({ description, currentInstallment, installmentsTotal }: Transaction): string => {
  const suffix = ` (${currentInstallment}/${installmentsTotal})`;
  return (installmentsTotal ?? 0) > 1 && description.endsWith(suffix) ? description.slice(0, -suffix.length) : description;
};

/**
 * Rascunho da cópia, para abrir o formulário preenchido (nada é gravado aqui).
 * Em boleto pago, dueDate é a data do pagamento: os 30 dias contam a partir dela.
 */
export const duplicateBoletoDraft = (t: Transaction): Partial<Transaction> => {
  // saleId fica de fora: a cópia não pertence à venda do original.
  const { id: _id, saleId: _saleId, currentInstallment, ...copy } = t;
  const today = formatISO(new Date());
  return {
    ...copy,
    description: withoutInstallmentSuffix(t),
    // Só a cópia de uma parcela leva o número dela: é o que faz addTransaction não gerar a série de novo.
    ...((t.installmentsTotal ?? 0) > 1 ? { currentInstallment: currentInstallment ?? 1 } : {}),
    status: 'PENDING',
    date: today,
    dueDate: addDaysISO(t.dueDate || today, BOLETO_INTERVAL_DAYS),
  };
};
