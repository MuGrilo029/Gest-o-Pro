import { parseISO } from './utils';

/**
 * Primeiro e último dia (meia-noite local) do filtro de período dos Relatórios e os períodos de comparação.
 * Puro: sem store e sem React.
 */

export type ReportRange = 'TODAY' | 'WEEK' | 'MONTH' | 'YEAR' | 'CUSTOM';
export interface Bounds { start: Date; end: Date }
export interface RangeOptions { customStart?: string; customEnd?: string; selectedMonth?: number; selectedYear?: number }

const day = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
const addDays = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const DAY_MS = 86400000;

/** Período do filtro. Personalizado sem as duas datas: null (sem período fechado para comparar). */
export const periodBounds = (range: ReportRange, o: RangeOptions = {}, today = new Date()): Bounds | null => {
  const t = day(today);
  const year = o.selectedYear ?? t.getFullYear();
  const month = o.selectedMonth ?? t.getMonth();
  switch (range) {
    case 'TODAY': return { start: t, end: t };
    case 'WEEK': return { start: addDays(t, -6), end: t };
    case 'MONTH': return { start: new Date(year, month, 1), end: new Date(year, month + 1, 0) };
    case 'YEAR': return { start: new Date(year, 0, 1), end: new Date(year, 11, 31) };
    default:
      if (!o.customStart || !o.customEnd) return null;
      return { start: day(parseISO(o.customStart)), end: day(parseISO(o.customEnd)) };
  }
};

/** Período anterior de mesmo tamanho: mês anterior, ano anterior ou os N dias logo antes. */
export const previousBounds = (range: ReportRange, b: Bounds): Bounds => {
  if (range === 'MONTH') return { start: new Date(b.start.getFullYear(), b.start.getMonth() - 1, 1), end: new Date(b.start.getFullYear(), b.start.getMonth(), 0) };
  if (range === 'YEAR') return yearAgoBounds(range, b);
  const days = Math.round((b.end.getTime() - b.start.getTime()) / DAY_MS) + 1;
  return { start: addDays(b.start, -days), end: addDays(b.start, -1) };
};

/** Mesmas datas um ano antes (o mês inteiro, quando o filtro é por mês). */
export const yearAgoBounds = (range: ReportRange, b: Bounds): Bounds => {
  if (range === 'MONTH') return { start: new Date(b.start.getFullYear() - 1, b.start.getMonth(), 1), end: new Date(b.start.getFullYear() - 1, b.start.getMonth() + 1, 0) };
  return { start: new Date(b.start.getFullYear() - 1, b.start.getMonth(), b.start.getDate()), end: new Date(b.end.getFullYear() - 1, b.end.getMonth(), b.end.getDate()) };
};

/** A data (AAAA-MM-DD ou com hora) cai entre o primeiro e o último dia, inclusive? */
export const inBounds = (date: string | undefined | null, b: Bounds | null): boolean => {
  if (!date || !b) return false;
  const d = day(parseISO(date));
  return d >= b.start && d <= b.end;
};

/** Variação em %; sem base (anterior zero) devolve null para a tela dizer "sem base". */
export const growthPct = (current: number, previous: number): number | null =>
  previous > 0 ? ((current - previous) / previous) * 100 : null;
