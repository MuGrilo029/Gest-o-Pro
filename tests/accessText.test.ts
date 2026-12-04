import { describe, expect, it } from 'vitest';
import { blockedAccessText, formatCutoffDate } from '../lib/accessText';

describe('texto do acesso bloqueado (sem a palavra suspenso)', () => {
  it('com data de corte, diz o prazo com a data', () => {
    const cutoff = new Date(2026, 11, 15); // 15/12/2026 local
    expect(blockedAccessText(cutoff)).toBe('O acesso desta loja será cortado em 15/12/2026. Fale com o suporte para regularizar.');
  });

  it('sem data de corte, não usa a palavra suspenso', () => {
    expect(blockedAccessText(null)).toBe('O acesso desta loja está bloqueado no momento. Fale com o suporte para regularizar.');
  });

  it('nenhum dos textos contém "suspenso"', () => {
    expect(blockedAccessText(new Date(2026, 0, 1))).not.toMatch(/suspens/i);
    expect(blockedAccessText(null)).not.toMatch(/suspens/i);
  });

  it('data com dia e mês de um dígito sai com zero à esquerda', () => {
    expect(formatCutoffDate(new Date(2027, 0, 5))).toBe('05/01/2027');
  });
});
