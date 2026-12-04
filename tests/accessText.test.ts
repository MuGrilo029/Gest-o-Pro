import { describe, expect, it } from 'vitest';
import { blockedAccessText, carenciaCutoffText, addCalendarDays, formatCivilDate, saoPauloDay, CARENCIA_DAYS } from '../lib/accessText';

// Vencimento (valid_until) em horário de São Paulo (UTC-3, sem horário de verão desde 2019).
const sp = (y: number, m: number, d: number, h = 12) => new Date(Date.UTC(y, m - 1, d, h + 3));

describe('carência: data de corte = valid_until + 5 dias (São Paulo)', () => {
  it('dia 0: vencimento em 10/12 corta em 15/12', () => {
    expect(carenciaCutoffText(sp(2026, 12, 10), 'manual_contract', true)).toBe('15/12/2026');
  });

  it('dia 5: vencimento em 27/12 corta em 01/01/2027 (vira o ano)', () => {
    expect(carenciaCutoffText(sp(2026, 12, 27), 'manual_contract', true)).toBe('01/01/2027');
  });

  it('dia 6: vencimento em 28/12 corta em 02/01/2027', () => {
    expect(carenciaCutoffText(sp(2026, 12, 28), 'manual_contract', true)).toBe('02/01/2027');
  });

  it('usa o dia de São Paulo: 02:00 UTC do dia 10 ainda é dia 9 em SP, corta em 14/12', () => {
    const utcInstant = new Date(Date.UTC(2026, 11, 10, 2, 0));
    expect(carenciaCutoffText(utcInstant, 'manual_contract', true)).toBe('14/12/2026');
  });

  it('a constante de carência é 5 dias', () => {
    expect(CARENCIA_DAYS).toBe(5);
  });

  it('loja que não é manual não mostra data de carência', () => {
    expect(carenciaCutoffText(sp(2026, 12, 10), 'gateway', true)).toBeNull();
  });

  it('sem o campo billing_mode do servidor, não mostra data', () => {
    expect(carenciaCutoffText(sp(2026, 12, 10), undefined, true)).toBeNull();
    expect(carenciaCutoffText(sp(2026, 12, 10), null, true)).toBeNull();
  });

  it('sem vencimento, não mostra data', () => {
    expect(carenciaCutoffText(null, 'manual_contract', true)).toBeNull();
  });

  it('loja não ativa não mostra data', () => {
    expect(carenciaCutoffText(sp(2026, 12, 10), 'manual_contract', false)).toBeNull();
  });
});

describe('texto do acesso bloqueado (sem a palavra suspenso)', () => {
  it('com data de corte, diz o prazo com a data', () => {
    expect(blockedAccessText('15/12/2026')).toBe('O acesso desta loja será cortado em 15/12/2026. Fale com o suporte para regularizar.');
  });

  it('sem data de corte, diz só o que fazer', () => {
    expect(blockedAccessText(null)).toBe('O acesso desta loja está bloqueado no momento. Fale com o suporte para regularizar.');
  });

  it('nenhum dos textos contém "suspenso"', () => {
    expect(blockedAccessText('15/12/2026')).not.toMatch(/suspens/i);
    expect(blockedAccessText(null)).not.toMatch(/suspens/i);
  });
});

describe('datas civis', () => {
  it('soma dias corridos e formata com zero à esquerda', () => {
    expect(formatCivilDate(addCalendarDays({ y: 2027, m: 1, d: 1 }, -1))).toBe('31/12/2026');
    expect(formatCivilDate({ y: 2027, m: 1, d: 5 })).toBe('05/01/2027');
  });

  it('dia civil de São Paulo de um instante', () => {
    expect(saoPauloDay(new Date(Date.UTC(2026, 11, 10, 2, 0)))).toEqual({ y: 2026, m: 12, d: 9 });
  });
});
