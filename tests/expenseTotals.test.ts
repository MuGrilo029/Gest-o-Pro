import { describe, expect, it } from 'vitest';
import { countsUntilToday, splitExpenses } from '../lib/expenseTotals';

const hoje = '2026-03-10';
const t = (status: string, dueDate: string, amount: number) => ({ status, dueDate, amount });

describe('splitExpenses', () => {
  it('separa só o que está em aberto e vence depois do mês atual', () => {
    const r = splitExpenses([t('LATE', '2026-02-10', 50), t('PAID', '2026-03-05', 100), t('PENDING', '2026-03-31', 200), t('PENDING', '2026-04-01', 400)], hoje);
    expect(r).toMatchObject({ total: 350, paid: 100, pending: 250, future: 400 });
    expect(r.counted).toHaveLength(3);
  });

  it('despesa paga com vencimento futuro continua no total', () => {
    expect(splitExpenses([t('PAID', '2026-05-20', 800)], hoje)).toMatchObject({ total: 800, paid: 800, pending: 0, future: 0 });
  });

  it('em dezembro, janeiro já é depois deste mês', () => {
    expect(splitExpenses([t('PENDING', '2026-12-31', 1), t('PENDING', '2027-01-01', 2)], '2026-12-10')).toMatchObject({ total: 1, future: 2 });
  });
});

describe('countsUntilToday', () => {
  it('conta o vencido, o de hoje e o pago adiantado, não o que ainda vai vencer', () => {
    expect(countsUntilToday('LATE', '2026-02-10', hoje)).toBe(true);
    expect(countsUntilToday('PENDING', '2026-03-10T12:00:00', hoje)).toBe(true);
    expect(countsUntilToday('PAID', '2026-05-20', hoje)).toBe(true);
    expect(countsUntilToday('PENDING', '2026-03-11', hoje)).toBe(false);
  });
});
