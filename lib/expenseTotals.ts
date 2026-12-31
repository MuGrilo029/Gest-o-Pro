import { isAfterThisMonth, todayInBrazil } from './recurringDates';

interface ExpenseLike { status: string; dueDate: string; amount: number }

const sum = (rows: ExpenseLike[]) => rows.reduce((acc, t) => acc + (Number(t.amount) || 0), 0);
const isOpen = (t: ExpenseLike) => t.status === 'PENDING' || t.status === 'LATE';

/**
 * Totais de despesas do período, iguais no Início, nos Relatórios e no celular.
 * As contas fixas do ano já ficam gravadas em aberto: as que vencem depois do mês atual vão em `future`, fora do total.
 * Despesa paga conta sempre, mesmo com vencimento lá na frente.
 */
export const splitExpenses = <T extends ExpenseLike>(expenses: T[], today: string = todayInBrazil()) => {
  const isFuture = (t: T) => t.status !== 'PAID' && isAfterThisMonth(t.dueDate, today);
  const counted = expenses.filter(t => !isFuture(t));
  return {
    counted,
    total: sum(counted),
    paid: sum(counted.filter(t => t.status === 'PAID')),
    pending: sum(counted.filter(isOpen)),
    future: sum(expenses.filter(isFuture)),
  };
};

/** Ponto de equilíbrio, alerta e crescimento: o que já venceu ou já foi pago, contra as vendas feitas até hoje. */
export const countsUntilToday = (status: string, dueDate: string, today: string = todayInBrazil()) =>
  status === 'PAID' || dueDate.slice(0, 10) <= today;
