import { describe, expect, it } from 'vitest';
import { boletoStatus, inBoletoPeriod, periodShowing } from '../lib/boletoPeriod';

const hoje = '2026-03-10';
const b = (status: 'PENDING' | 'PAID' | 'LATE', dueDate: string) => ({ status, dueDate });

describe('boletoStatus', () => {
  it('em aberto com vencimento passado é vencido; hoje ainda não', () => {
    expect(boletoStatus('PENDING', '2026-03-09', hoje)).toBe('LATE');
    expect(boletoStatus('PENDING', '2026-03-10', hoje)).toBe('PENDING');
    expect(boletoStatus('PAID', '2026-03-09', hoje)).toBe('PAID');
  });
});

describe('inBoletoPeriod', () => {
  it('"Este mês" vai do primeiro ao último dia e só deste ano', () => {
    expect(inBoletoPeriod(b('PAID', '2026-03-01'), 'MONTH', hoje)).toBe(true);
    expect(inBoletoPeriod(b('PENDING', '2026-03-31'), 'MONTH', hoje)).toBe(true);
    expect(inBoletoPeriod(b('PENDING', '2026-04-01'), 'MONTH', hoje)).toBe(false);
    expect(inBoletoPeriod(b('PAID', '2026-02-28'), 'MONTH', hoje)).toBe(false);
    expect(inBoletoPeriod(b('PAID', '2025-03-10'), 'MONTH', hoje)).toBe(false);
  });

  it('vencido aparece em qualquer período, mesmo antes de os dados recarregarem', () => {
    expect(inBoletoPeriod(b('LATE', '2025-01-10'), 'MONTH', hoje)).toBe(true);
    expect(inBoletoPeriod(b('PENDING', '2026-02-28'), 'MONTH', hoje)).toBe(true);
  });
});

describe('periodShowing', () => {
  it('amplia só o necessário', () => {
    expect(periodShowing(b('PENDING', '2026-03-20'), 'MONTH', hoje)).toBe('MONTH');
    expect(periodShowing(b('PENDING', '2026-04-20'), 'MONTH', hoje)).toBe('YEAR');
    expect(periodShowing(b('PENDING', '2027-01-20'), 'MONTH', hoje)).toBe('ALL');
    expect(periodShowing(b('PENDING', '2027-01-20'), 'YEAR', hoje)).toBe('ALL');
    expect(periodShowing(b('PENDING', '2026-03-20'), 'ALL', hoje)).toBe('ALL');
  });
});
