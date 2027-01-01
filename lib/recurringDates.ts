import { formatISO } from './utils';

/**
 * Datas das contas fixas, sempre como texto AAAA-MM-DD e mês no dia 1, sem Date local:
 * o resultado é o mesmo em qualquer fuso e igual ao cálculo do banco.
 */

/** Até quantos meses à frente a conta fixa pode começar. */
export const START_MONTHS_AHEAD = 12;

const pad = (n: number) => String(n).padStart(2, '0');

/** Hoje em Brasília. Chamar de novo ao salvar: a tela pode ter virado a noite aberta. */
export const todayInBrazil = (now: Date = new Date()): string => formatISO(now);

export const monthOf = (date: string): string => `${date.slice(0, 7)}-01`;

export const yearOf = (date: string): number => Number(date.slice(0, 4));

export const addMonths = (month: string, count: number): string => {
  const index = yearOf(month) * 12 + Number(month.slice(5, 7)) - 1 + count;
  return `${String(Math.floor(index / 12)).padStart(4, '0')}-${pad((index % 12) + 1)}-01`;
};

const daysInMonth = (month: string): number => new Date(Date.UTC(yearOf(month), Number(month.slice(5, 7)), 0)).getUTCDate();

/** Vencimento do mês a partir do dia da regra: dia 31 vira 28 ou 29 em fevereiro e volta a 31 em março. */
export const dueDateInMonth = (month: string, dueDay: number): string => `${month.slice(0, 7)}-${pad(Math.min(dueDay, daysInMonth(month)))}`;

/** Mesma data `count` meses depois, sem escorregar para o mês seguinte. */
export const addMonthsToDate = (date: string, count: number): string => dueDateInMonth(addMonths(monthOf(date), count), Number(date.slice(8, 10)));

/**
 * Fim que apaga todos os lançamentos futuros: o mês anterior ao atual, ou o anterior ao início se a regra nem começou.
 * O banco remove só as contas intactas que vencem depois de hoje, e a regra para de gerar.
 */
export const endMonthToDeleteFuture = (startMonth: string, today: string): string => {
  const first = startMonth > monthOf(today) ? startMonth : monthOf(today);
  return addMonths(first, -1);
};

export const decemberOf = (date: string): string => `${date.slice(0, 4)}-12-01`;
export const nextJanuary = (date: string): string => `${yearOf(date) + 1}-01-01`;

export const monthsBetween = (from: string, to: string): string[] => {
  const out: string[] = [];
  for (let month = from; month <= to; month = addMonths(month, 1)) out.push(month);
  return out;
};

export const monthsOfYear = (year: number): string[] => monthsBetween(`${year}-01-01`, `${year}-12-01`);

/** "MM/AAAA" */
export const monthLabel = (month: string): string => `${month.slice(5, 7)}/${month.slice(0, 4)}`;

const MONTHS = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
export const monthName = (month: string): string => MONTHS[Number(month.slice(5, 7)) - 1];
/** "janeiro de 2027" */
export const longMonthLabel = (month: string): string => `${monthName(month)} de ${month.slice(0, 4)}`;

/** Meses em que uma conta fixa pode começar: do atual até 12 à frente. */
export const startMonthOptions = (today: string): string[] => monthsBetween(monthOf(today), addMonths(monthOf(today), START_MONTHS_AHEAD));

const later = (a: string, b: string) => (a > b ? a : b);
/** Conta futura: vence depois do mês atual. As contas fixas do ano inteiro já ficam gravadas em aberto. */
export const isAfterThisMonth = (dueDate: string | undefined, today = todayInBrazil()): boolean => !!dueDate && monthOf(dueDate) > monthOf(today);

/** Vence de hoje até daqui a `days` dias. */
export const dueWithinDays = (dueDate: string, days: number, today = todayInBrazil()): boolean => {
  const due = dueDate.slice(0, 10);
  const last = new Date(`${today}T00:00:00Z`);
  last.setUTCDate(last.getUTCDate() + days);
  return due >= today && due <= last.toISOString().slice(0, 10);
};

const earlier = (a: string, b: string) => (a < b ? a : b);

/** Meses que nascem agora: do início (ou do mês atual) até dezembro deste ano, ou até o fim da regra. */
export const monthsBornNow = (startMonth: string, endMonth: string | null | undefined, today: string): string[] => {
  const last = endMonth ? earlier(endMonth, decemberOf(today)) : decemberOf(today);
  return monthsBetween(later(startMonth, monthOf(today)), last);
};

export interface RulePreview {
  bills: { month: string; dueDate: string }[];
  total: number;
  /** A primeira conta já nasce vencida: o dia escolhido passou neste mês. */
  bornOverdue: boolean;
  /** Ano cujas contas só nascem em janeiro, ou null quando a regra termina antes. */
  januaryYear: number | null;
}

/** O que será criado ao salvar uma conta fixa nova. */
export const previewNewRule = (rule: { amount: number; dueDay: number; startMonth: string; endMonth?: string | null }, today: string): RulePreview => {
  const bills = monthsBornNow(rule.startMonth, rule.endMonth, today).map(month => ({ month, dueDate: dueDateInMonth(month, rule.dueDay) }));
  const firstLater = later(nextJanuary(today), rule.startMonth);
  return {
    bills,
    total: Math.round(bills.length * rule.amount * 100) / 100,
    bornOverdue: bills.length > 0 && bills[0].dueDate < today,
    januaryYear: !rule.endMonth || rule.endMonth >= firstLater ? yearOf(firstLater) : null,
  };
};

/** Ao adiar o fim: o que nasce agora e o que só nasce em janeiro. `januaryCount` null = sem fim definido. */
export const previewPostponedEnd = (rule: { startMonth: string; endMonth: string | null }, newEnd: string | null, today: string) => {
  if (!rule.endMonth || (newEnd && newEnd <= rule.endMonth)) return { now: [] as string[], januaryCount: 0 as number | null, januaryYear: yearOf(today) + 1 };
  const from = later(addMonths(rule.endMonth, 1), rule.startMonth);
  const firstLater = later(nextJanuary(today), from);
  return {
    now: monthsBornNow(from, newEnd, today),
    januaryCount: newEnd ? monthsBetween(firstLater, newEnd).length : null,
    januaryYear: yearOf(firstLater),
  };
};

export type RuleState = 'active' | 'not_started' | 'ended' | 'cancelled';

export const ruleState = (rule: { startMonth: string; endMonth: string | null }, today: string): RuleState => {
  if (rule.endMonth && rule.endMonth < rule.startMonth) return 'cancelled';
  if (rule.endMonth && rule.endMonth < monthOf(today)) return 'ended';
  return rule.startMonth > monthOf(today) ? 'not_started' : 'active';
};
