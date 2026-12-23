import { describe, expect, it } from 'vitest';
import { breakEvenPoint, cashReserveDays, monthlyAverage, monthsWithMovement, purchaseNeed45, stagnantProducts, topExpenseGrowth } from '../lib/reportCalc';
import { growthPct, inBounds, periodBounds, previousBounds, yearAgoBounds } from '../lib/reportPeriod';
import { reachedLoadLimits, LOAD_LIMITS } from '../lib/loadLimits';
import { isInRange } from '../lib/utils';

const today = new Date(2026, 11, 23, 15);
const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

describe('período do filtro (A1, A2)', () => {
  it('personalizado inclui o primeiro dia inteiro', () => {
    const opts = { customStart: '2026-12-01', customEnd: '2026-12-10' };
    expect(isInRange(new Date(2026, 11, 1, 1, 0).toISOString(), 'CUSTOM', opts)).toBe(true);
    expect(isInRange('2026-12-01', 'CUSTOM', opts)).toBe(true);
    expect(isInRange(new Date(2026, 10, 30, 23, 0).toISOString(), 'CUSTOM', opts)).toBe(false);
  });
  it('semana tem 7 dias contando hoje', () => {
    const now = new Date();
    const six = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 6, 1);
    const seven = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 7, 23);
    expect(isInRange(six.toISOString(), 'WEEK')).toBe(true);
    expect(isInRange(seven.toISOString(), 'WEEK')).toBe(false);
  });
  it('limites e comparações', () => {
    const w = periodBounds('WEEK', {}, today)!;
    expect(ymd(w.start)).toBe('2026-12-17');
    const m = periodBounds('MONTH', { selectedMonth: 0, selectedYear: 2026 }, today)!;
    expect(ymd(previousBounds('MONTH', m).start)).toBe('2025-12-01');
    expect(ymd(previousBounds('MONTH', m).end)).toBe('2025-12-31');
    expect(ymd(yearAgoBounds('MONTH', m).start)).toBe('2025-01-01');
    expect(periodBounds('CUSTOM', { customStart: '2026-12-01' }, today)).toBeNull();
    expect(inBounds('2026-01-31', m)).toBe(true);
    expect(inBounds('2026-02-01', m)).toBe(false);
  });
  it('variação sem base é null (A6) e 600 para 1.000 é +66,7% (A4)', () => {
    expect(growthPct(100, 0)).toBeNull();
    expect(growthPct(1000, 600)).toBeCloseTo(66.67, 1);
    expect(growthPct(200, 100)).toBe(100);
  });
});

describe('indicadores do financeiro', () => {
  it('ponto de equilíbrio da loja de exemplo: 1.200 fixas, margem 43,5% = 2.760 (A3)', () => {
    const r = breakEvenPoint({ fixed: 1200, variable: 0, revenue: 4600, cogs: 2600 });
    expect(r.value).toBeCloseTo(2760, 0);
  });
  it('sem vendas ou sem margem não há ponto de equilíbrio', () => {
    expect(breakEvenPoint({ fixed: 100, variable: 0, revenue: 0, cogs: 0 }).value).toBeNull();
    expect(breakEvenPoint({ fixed: 100, variable: 50, revenue: 100, cogs: 60 }).value).toBeNull();
  });
  it('média mensal divide pelos meses com movimento (B6)', () => {
    expect(monthsWithMovement(['2026-12-01', '2026-12-20', '2026-11-03'])).toBe(2);
    expect(monthlyAverage([{ date: '2026-12-05', amount: 900 }], today)).toBe(900);
    expect(monthlyAverage([{ date: '2026-12-05', amount: 900 }, { date: '2026-11-05', amount: 300 }], today)).toBe(600);
    expect(monthlyAverage([{ date: '2026-01-05', amount: 900 }], today)).toBe(0);
  });
  it('dias de caixa nunca negativos', () => {
    expect(cashReserveDays(-500, 3000)).toBe(0);
    expect(cashReserveDays(1000, 3000)).toBe(10);
    expect(cashReserveDays(1000, 0)).toBe(0);
  });
  it('maior crescimento mostra reais e %, ou categoria nova', () => {
    expect(topExpenseGrowth([{ category: 'Frete', amount: 1000 }], [{ category: 'Frete', amount: 600 }])).toEqual({ cat: 'Frete', growth: 400, pct: expect.closeTo(66.67, 1) });
    expect(topExpenseGrowth([{ category: 'Novo', amount: 50 }], [])).toEqual({ cat: 'Novo', growth: 50, pct: null });
    expect(topExpenseGrowth([{ category: 'Frete', amount: 10 }], [{ category: 'Frete', amount: 20 }])).toBeNull();
  });
});

describe('estoque', () => {
  it('previsão de 45 dias pelo ritmo de 60: 10 vendidas = 8 (A12)', () => {
    expect(purchaseNeed45(10)).toBe(8);
    expect(purchaseNeed45(0)).toBe(0);
  });
  it('baixo giro pela última venda, depois entrada, senão "sem data" (B10, A24)', () => {
    const products = [
      { id: 'a', quantity: 2, entryDate: '2026-01-01' },
      { id: 'b', quantity: 2, entryDate: '2026-01-01' },
      { id: 'c', quantity: 2 },
      { id: 'd', quantity: 0, entryDate: '2026-01-01' },
    ];
    const sales = [
      { date: '2026-12-01', status: 'COMPLETED', items: [{ productId: 'b' }] },
      { date: '2026-08-01', status: 'COMPLETED', items: [{ productId: 'a' }] },
      { date: '2026-12-10', status: 'CANCELLED', items: [{ productId: 'a' }] },
    ];
    const r = stagnantProducts(products, sales, today);
    expect(r.map((p) => p.id)).toEqual(['a', 'c']);
    expect(r[0]).toMatchObject({ since: '2026-08-01', sinceKind: 'venda', daysStopped: 144 });
    expect(r[1]).toMatchObject({ since: null, sinceKind: 'sem data', daysStopped: null });
  });
});

describe('limite de carga (A27)', () => {
  it('avisa só as listas que bateram no limite', () => {
    expect(reachedLoadLimits({ transactions: 10, sales: 10, stockMovements: 10 })).toEqual([]);
    expect(reachedLoadLimits({ transactions: LOAD_LIMITS.transactions, sales: 10, stockMovements: 10 })).toHaveLength(1);
  });
});
