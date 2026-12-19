import { describe, it, expect } from 'vitest';
import { buildSalesSeries, computeSalesKpis, bucketStart, SeriesSale } from '../lib/salesSeries';

// Datas locais ao meio-dia: não dependem do fuso do ambiente de teste.
const at = (y: number, m: number, d: number, h = 12) => new Date(y, m - 1, d, h).toISOString();

const sale = (date: string, total: number, status = 'COMPLETED'): SeriesSale => ({ date, total, status });

describe('KPIs de vendas', () => {
  it('soma só vendas concluídas: faturamento, quantidade e ticket médio', () => {
    const sales = [
      sale(at(2026, 3, 2), 100),
      sale(at(2026, 3, 3), 300),
      sale(at(2026, 3, 4), 999, 'CANCELLED'),
      sale(at(2026, 3, 5), 50, 'PENDING'),
    ];
    expect(computeSalesKpis(sales)).toEqual({ total: 400, count: 2, averageTicket: 200 });
  });

  it('sem vendas: zeros e ticket 0 (sem divisão por zero)', () => {
    expect(computeSalesKpis([])).toEqual({ total: 0, count: 0, averageTicket: 0 });
    expect(computeSalesKpis([sale(at(2026, 3, 2), 10, 'CANCELLED')])).toEqual({ total: 0, count: 0, averageTicket: 0 });
  });

  it('aceita total em texto vindo do banco', () => {
    expect(computeSalesKpis([{ date: at(2026, 3, 2), total: '150.5', status: 'COMPLETED' }]).total).toBeCloseTo(150.5);
  });
});

describe('série por período', () => {
  const sales = [
    sale(at(2026, 3, 2), 100),
    sale(at(2026, 3, 2, 18), 50),
    sale(at(2026, 3, 4), 200),
    sale(at(2026, 3, 9), 25),
    sale(at(2026, 3, 9), 999, 'CANCELLED'),
  ];

  it('diário: um intervalo por dia entre a primeira e a última venda, com zeros nos dias sem venda', () => {
    const s = buildSalesSeries(sales, 'DAY');
    expect(s.map((b) => b.key)).toEqual([
      '2026-03-02', '2026-03-03', '2026-03-04', '2026-03-05', '2026-03-06', '2026-03-07', '2026-03-08', '2026-03-09',
    ]);
    expect(s[0]).toMatchObject({ count: 2, total: 150 });
    expect(s[1]).toMatchObject({ count: 0, total: 0 });
    expect(s[7]).toMatchObject({ count: 1, total: 25 });
  });

  it('semanal: intervalos começam na segunda-feira', () => {
    // 2026-03-02 é segunda-feira; 2026-03-09 é a semana seguinte.
    const s = buildSalesSeries(sales, 'WEEK');
    expect(s.map((b) => b.key)).toEqual(['2026-03-02', '2026-03-09']);
    expect(s[0]).toMatchObject({ count: 3, total: 350 });
    expect(s[1]).toMatchObject({ count: 1, total: 25 });
  });

  it('mensal: agrupa por mês e atravessa a virada do ano sem pular meses', () => {
    const s = buildSalesSeries([sale(at(2025, 11, 20), 10), sale(at(2026, 2, 1), 30)], 'MONTH');
    expect(s.map((b) => b.key)).toEqual(['2025-11-01', '2025-12-01', '2026-01-01', '2026-02-01']);
    expect(s.map((b) => b.total)).toEqual([10, 0, 0, 30]);
  });

  it('a soma das faixas é igual à soma dos registros concluídos (nos três níveis)', () => {
    const recordsTotal = sales.filter((s) => s.status === 'COMPLETED').reduce((a, s) => a + Number(s.total), 0);
    const kpis = computeSalesKpis(sales);
    for (const g of ['DAY', 'WEEK', 'MONTH'] as const) {
      const series = buildSalesSeries(sales, g);
      const seriesTotal = series.reduce((a, b) => a + b.total, 0);
      const seriesCount = series.reduce((a, b) => a + b.count, 0);
      expect(seriesTotal).toBeCloseTo(recordsTotal, 2);
      expect(seriesTotal).toBeCloseTo(kpis.total, 2);
      expect(seriesCount).toBe(kpis.count);
    }
  });

  it('sem vendas concluídas: série vazia', () => {
    expect(buildSalesSeries([sale(at(2026, 3, 2), 10, 'CANCELLED')], 'DAY')).toEqual([]);
    expect(buildSalesSeries([], 'MONTH')).toEqual([]);
  });

  it('ignora datas inválidas sem quebrar o cálculo', () => {
    const s = buildSalesSeries([sale('não é data', 10), sale(at(2026, 3, 2), 5)], 'DAY');
    expect(s).toHaveLength(1);
    expect(s[0].total).toBe(5);
  });
});

describe('bucketStart', () => {
  it('segunda-feira de uma quarta-feira é a segunda anterior', () => {
    // 2026-03-04 é quarta-feira.
    expect(bucketStart(new Date(2026, 2, 4, 15), 'WEEK')).toEqual(new Date(2026, 2, 2));
  });
  it('domingo pertence à semana que começou na segunda anterior', () => {
    // 2026-03-08 é domingo.
    expect(bucketStart(new Date(2026, 2, 8, 9), 'WEEK')).toEqual(new Date(2026, 2, 2));
  });
});
