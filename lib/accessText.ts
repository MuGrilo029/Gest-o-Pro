/**
 * Texto da tela de acesso bloqueado (pages/AccessExpired.tsx) para o caso de acesso suspenso/cortado.
 * Sem a palavra "suspenso": o lojista em carência não está suspenso pelo admin; ele tem um prazo até o corte.
 */

/** Data de corte em pt-BR (dd/mm/aaaa), a partir da data local. */
export const formatCutoffDate = (d: Date): string => {
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  return `${dd}/${mm}/${d.getFullYear()}`;
};

/** Texto do bloqueio. Com data de corte, diz o prazo; sem data, diz só o que fazer. */
export const blockedAccessText = (cutoff: Date | null): string =>
  cutoff
    ? `O acesso desta loja será cortado em ${formatCutoffDate(cutoff)}. Fale com o suporte para regularizar.`
    : 'O acesso desta loja está bloqueado no momento. Fale com o suporte para regularizar.';
