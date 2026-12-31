import type { TransactionStatus } from '../types';
import { monthOf } from './recurringDates';

export type BoletoPeriod = 'MONTH' | 'YEAR' | 'ALL';

export const BOLETO_PERIODS: Record<BoletoPeriod, string> = {
  MONTH: 'Este mês',
  YEAR: 'Este ano',
  ALL: 'Todos os períodos',
};

/** O vencido só é marcado ao carregar os dados: com a tela aberta de um dia para o outro, vale a data. */
export const boletoStatus = (status: TransactionStatus, dueDate: string, today: string): TransactionStatus =>
  status === 'PENDING' && dueDate.slice(0, 10) < today ? 'LATE' : status;

/** Vencidos aparecem em qualquer período: continuam por pagar. */
export const inBoletoPeriod = (b: { status: TransactionStatus; dueDate: string }, period: BoletoPeriod, today: string) => {
  if (period === 'ALL' || boletoStatus(b.status, b.dueDate, today) === 'LATE') return true;
  return period === 'MONTH' ? monthOf(b.dueDate) === monthOf(today) : b.dueDate.slice(0, 4) === today.slice(0, 4);
};

/** O menor período, a partir do atual, que mostra o boleto. */
export const periodShowing = (b: { status: TransactionStatus; dueDate: string }, current: BoletoPeriod, today: string): BoletoPeriod => {
  if (inBoletoPeriod(b, current, today)) return current;
  return inBoletoPeriod(b, 'YEAR', today) ? 'YEAR' : 'ALL';
};
