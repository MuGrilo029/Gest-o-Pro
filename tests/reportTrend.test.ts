import { describe, it, expect } from 'vitest';
import { accumulateTrend, buildTrend, trendRange, trendTotals, TrendPeriod } from '../lib/reportTrend';
import { isDirectCost, matchCategory } from '../lib/reportRules';
import { isInCalendarMonth } from '../lib/salesIndicators';

const today = new Date(2026, 11, 19, 15);
const iso = (y: number, m: number, d: number, h = 12) => new Date(y, m - 1, d, h).toISOString();
const sale = (date: string, total: number, status = 'COMPLETED', items: any[] = []) => ({ date, total, status, items });
const tx = (date: string, amount: number, category = 'Aluguel', extra: any = {}) => ({ date, amount, category, type: 'EXPENSE', status: 'PAID', ...extra });

const categoryGroups = [{ id: 'g1', name: 'Produção' }];
const categories = [
  { id: 'c1', name: 'Aluguel', type: 'EXPENSE' },
  { id: 'c2', name: 'Tecidos', type: 'EXPENSE', groupId: 'g1' },
  { id: 'c3', name: 'Revenda', type: 'EXPENSE', isCmv: true },
];
const products = [{ id: 'p1', cost: 30 }, { id: 'p2', cost: 12.5 }];
const build = (sales: any[], transactions: any[], period: TrendPeriod = '30D', year = 2026) =>
  buildTrend({ sales, transactions, products, categories, categoryGroups }, period, year, today);

describe('período do gráfico', () => {
  it.each([['7D', 7], ['30D', 30], ['90D', 90]] as const)('%s tem exatamente %i dias, contando hoje', (period, days) => {
    const { start, end } = trendRange(period, 2026, today);
    expect(Math.round((end.getTime() - start.getTime()) / 86400000) + 1).toBe(days);
    expect(end.getDate()).toBe(19);
  });

  it('7 e 30 dias por dia, 90 dias por semana e ano com 12 meses, sem faixa faltando', () => {
    expect(build([], [], '7D')).toHaveLength(7);
    expect(build([], [], '30D')).toHaveLength(30);
    expect(build([], [], '90D').length).toBeGreaterThanOrEqual(13);
    expect(build([], [], 'YEAR')).toHaveLength(12);
  });

  it('o primeiro dia entra e o dia anterior fica de fora, em todos os períodos', () => {
    for (const period of ['7D', '30D', '90D'] as const) {
      const { start: s } = trendRange(period, 2026, today);
      const inside = iso(s.getFullYear(), s.getMonth() + 1, s.getDate(), 0);
      const before = iso(s.getFullYear(), s.getMonth() + 1, s.getDate() - 1, 23);
      expect(trendTotals(build([sale(inside, 10), sale(before, 99)], [], period)).vendas).toBe(10);
    }
  });

  it('rótulo da semana cortada mostra só os dias que entraram', () => {
    const b = build([], [], '90D');
    expect(b[0].title.startsWith('21/09')).toBe(true);
    expect(b[b.length - 1].title).toBe('14/12 a 19/12');
  });
});

describe('regras das séries', () => {
  it('lucro das vendas: custo dos produtos vendidos; compras diretas e de revenda ficam fora; só despesas pagas', () => {
    const b = trendTotals(build(
      [
        sale(iso(2026, 12, 10), 200, 'COMPLETED', [{ productId: 'p1', quantity: 2 }, { productId: null, quantity: 5 }]),
        sale(iso(2026, 12, 10), 999, 'CANCELLED', [{ productId: 'p1', quantity: 9 }]),
        sale(iso(2026, 12, 10), 50, 'PENDING'),
      ],
      [
        tx('2026-12-10', 40), tx('2026-12-11', 15, 'Tecidos'), tx('2026-12-11', 5, 'Revenda'),
        tx('2026-12-11', 500, 'Aluguel', { status: 'PENDING' }), tx('2026-12-11', 200, 'Vendas', { type: 'INCOME' }),
      ],
    ));
    expect(b).toEqual({ vendas: 200, custos: 60, despesas: 40, lucro: 100 });
  });

  it('taxa de cartão da venda entra no custo, sem contar de novo a despesa lançada com a venda', () => {
    const b = trendTotals(build(
      [{ ...sale(iso(2026, 12, 10), 100, 'COMPLETED', [{ productId: 'p1', quantity: 1 }]), cardFeeAmount: 4 }],
      [tx('2026-12-10', 4, 'Taxas e Impostos', { saleId: 's1' })],
    ));
    expect(b).toEqual({ vendas: 100, custos: 34, despesas: 0, lucro: 66 });
  });

  it('despesa entra pela data de vencimento', () => {
    const b = trendTotals(build([], [tx('2026-10-01', 70, 'Aluguel', { dueDate: '2026-12-05' })]));
    expect(b.despesas).toBe(70);
  });

  it('acumulado soma as faixas e termina no total do período', () => {
    const base = build([sale(iso(2026, 12, 1), 100), sale(iso(2026, 12, 15), 50)], [tx('2026-12-15', 30)]);
    const acc = accumulateTrend(base);
    expect(acc[acc.length - 1]).toMatchObject(trendTotals(base));
    expect(acc.find((x) => x.key === '2026-12-02')!.vendas).toBe(100);
  });
});

describe('conferência mês a mês com a regra do lucro das vendas', () => {
  // Conjunto fixo e variado; a conta de referência é escrita à parte.
  const sales = Array.from({ length: 400 }, (_, i) => sale(
    iso(2026, 1 + (i % 12), 1 + ((i * 7) % 28), (i * 5) % 24), 10 + ((i * 37) % 900) / 4, ['COMPLETED', 'COMPLETED', 'PENDING', 'CANCELLED'][i % 4],
    [{ productId: ['p1', 'p2', 'x'][i % 3], quantity: 1 + (i % 4) }],
  ));
  const transactions = Array.from({ length: 300 }, (_, i) => tx(
    `2026-${String(1 + ((i * 5) % 12)).padStart(2, '0')}-${String(1 + ((i * 11) % 28)).padStart(2, '0')}`, 5 + ((i * 53) % 700) / 4,
    ['Aluguel', 'Tecidos', 'Revenda', 'Frete de compra', ''][i % 5], { status: ['PAID', 'PENDING', 'LATE'][i % 3], type: i % 7 ? 'EXPENSE' : 'INCOME' },
  ));
  const sum = (l: any[], f: (x: any) => number) => l.reduce((a, x) => a + f(x), 0);

  it('os 12 meses batem em vendas, custos, despesas e lucro', () => {
    const months = build(sales, transactions, 'YEAR');
    months.forEach((b, m) => {
      const s = sales.filter((x) => x.status === 'COMPLETED' && isInCalendarMonth(x.date, 2026, m));
      const e = transactions.filter((x: any) => x.status === 'PAID' && x.type === 'EXPENSE' && isInCalendarMonth(x.dueDate || x.date, 2026, m));
      const direct = (x: any) => {
        const c = matchCategory(x.category, categories);
        return isDirectCost(c, x.category, categoryGroups.find((g) => g.id === c?.groupId)?.name);
      };
      const vendas = sum(s, (x) => x.total);
      // Regra do lucro das vendas: custo dos produtos vendidos; compras diretas não entram (viram custo na venda).
      const custos = sum(s, (x) => sum(x.items, (i) => i.quantity * (products.find((p) => p.id === i.productId)?.cost || 0)));
      const despesas = sum(e.filter((x) => !direct(x)), (x) => x.amount);
      expect(b.vendas).toBeCloseTo(vendas, 6);
      expect(b.custos).toBeCloseTo(custos, 6);
      expect(b.despesas).toBeCloseTo(despesas, 6);
      expect(b.lucro).toBeCloseTo(vendas - custos - despesas, 6);
    });
  });

  it('a soma das faixas é igual à soma da fonte no período, em 7, 30 e 90 dias', () => {
    const daily = Array.from({ length: 200 }, (_, i) => sale(iso(2026, 12, 19 - i, (i * 5) % 24), 10 + i * 1.25, i % 3 ? 'COMPLETED' : 'CANCELLED'));
    for (const period of ['7D', '30D', '90D'] as const) {
      const { start, end } = trendRange(period, 2026, today);
      const limit = new Date(end.getFullYear(), end.getMonth(), end.getDate() + 1);
      const fonte = sum(daily.filter((x) => x.status === 'COMPLETED' && new Date(x.date) >= start && new Date(x.date) < limit), (x) => x.total);
      expect(fonte).toBeGreaterThan(0);
      expect(trendTotals(build(daily, transactions, period)).vendas).toBeCloseTo(fonte, 6);
    }
  });
});
