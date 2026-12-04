/**
 * Texto da tela de acesso bloqueado (pages/AccessExpired.tsx). Sem a palavra "suspenso":
 * o lojista em carência tem um prazo até o corte; não é suspensão pelo admin.
 */

const SP_TZ = 'America/Sao_Paulo';

/** Data civil (ano, mês, dia) de um instante, no fuso de São Paulo. */
export const saoPauloDay = (instant: Date): { y: number; m: number; d: number } => {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: SP_TZ, year: 'numeric', month: '2-digit', day: '2-digit' })
    .formatToParts(instant);
  const get = (t: string) => Number(parts.find(p => p.type === t)?.value);
  return { y: get('year'), m: get('month'), d: get('day') };
};

/** Soma dias corridos a uma data civil (sem fuso: usa UTC só como calendário). */
export const addCalendarDays = (day: { y: number; m: number; d: number }, days: number): { y: number; m: number; d: number } => {
  const t = new Date(Date.UTC(day.y, day.m - 1, day.d + days));
  return { y: t.getUTCFullYear(), m: t.getUTCMonth() + 1, d: t.getUTCDate() };
};

/** Data civil em dd/mm/aaaa. */
export const formatCivilDate = (day: { y: number; m: number; d: number }): string =>
  `${String(day.d).padStart(2, '0')}/${String(day.m).padStart(2, '0')}/${day.y}`;

/** Dias de carência depois do vencimento (valid_until). */
export const CARENCIA_DAYS = 5;

/**
 * Data de corte da carência: valid_until + 5 dias (dias de São Paulo), só para loja manual ativa.
 * Loja que não é manual (ou sem o campo billing_mode) não tem data de carência: devolve null.
 */
export const carenciaCutoffText = (validUntil: Date | null, billingMode: string | null | undefined, active: boolean): string | null => {
  if (!validUntil || billingMode !== 'manual_contract' || !active) return null;
  return formatCivilDate(addCalendarDays(saoPauloDay(validUntil), CARENCIA_DAYS));
};

/** Texto do bloqueio. Com data de corte, diz o prazo; sem data, diz só o que fazer. */
export const blockedAccessText = (cutoffText: string | null): string =>
  cutoffText
    ? `O acesso desta loja será cortado em ${cutoffText}. Fale com o suporte para regularizar.`
    : 'O acesso desta loja está bloqueado no momento. Fale com o suporte para regularizar.';
