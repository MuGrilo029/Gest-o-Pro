import { describe, expect, it } from 'vitest';
import { creditIndicators, isInCalendarMonth, paymentMethodLabel, salesRevenue, productTurnover } from '../lib/salesIndicators';
import { computeSalesKpis } from '../lib/salesSeries';

const local = (y: number, m: number, d: number, h = 0, min = 0, s = 0) => new Date(y, m, d, h, min, s).toISOString();

const massa = [
  { date: local(2026, 0, 10, 10), total: 100, status: 'COMPLETED', paymentMethod: 'Dinheiro' },
  { date: local(2026, 0, 10, 10), total: 300, status: 'COMPLETED', paymentMethod: 'Cartão de Crédito' },
  { date: local(2026, 0, 10, 10), total: 999, status: 'CANCELLED', paymentMethod: 'Cartão de Crédito' },
  { date: local(2026, 0, 10, 10), total: 50, status: 'PENDING', paymentMethod: 'Dinheiro' },
];

describe('a) receita de alertas e comparativos', () => {
  it('soma só as concluídas: 400, e não 1.449', () => {
    expect(salesRevenue(massa)).toBe(400);
  });
  it('é igual ao KPI "Total vendido"', () => {
    expect(salesRevenue(massa)).toBe(computeSalesKpis(massa).total);
  });
  it('sem vendas é zero', () => {
    expect(salesRevenue([])).toBe(0);
  });
});

describe('b) dependência de crédito', () => {
  it('usa a base de concluídas: 300 de 400 = 75%; crédito sem parcelas não conta como parcelado', () => {
    expect(creditIndicators(massa)).toEqual({ total: 400, credit: 300, installment: 0, dependency: 75 });
  });
  it('considera cartão ou parcelado também no pagamento do restante', () => {
    const r = creditIndicators([
      { date: '2026-01-10', total: 200, status: 'COMPLETED', paymentMethod: 'Pix', paymentType: 'PARTIAL', downPayment: 0, remainingAmount: 200, remainingPaymentMethod: 'Cartão Crédito', cardInstallments: 3 },
      { date: '2026-01-10', total: 200, status: 'COMPLETED', paymentMethod: 'Pix' },
    ]);
    expect(r.dependency).toBe(50);
    expect(r.installment).toBe(200);
  });
  it('parcelada é de 2x em diante; débito não é crédito', () => {
    const r = creditIndicators([
      { date: '2026-01-10', total: 100, status: 'COMPLETED', paymentMethod: 'Cartão Crédito', cardInstallments: 1 },
      { date: '2026-01-10', total: 100, status: 'COMPLETED', paymentMethod: 'CREDIT_CARD', cardInstallments: 2 },
      { date: '2026-01-10', total: 100, status: 'COMPLETED', paymentMethod: 'Cartão Débito' },
      { date: '2026-01-10', total: 100, status: 'COMPLETED', paymentMethod: 'DEBIT_CARD' },
    ]);
    expect(r).toEqual({ total: 400, credit: 200, installment: 100, dependency: 50 });
  });
  it('só canceladas: zero, sem divisão por zero', () => {
    expect(creditIndicators([massa[2]])).toEqual({ total: 0, credit: 0, installment: 0, dependency: 0 });
  });
});

describe('nome da forma de pagamento', () => {
  it('junta os códigos do celular e os nomes do computador', () => {
    expect(paymentMethodLabel('CREDIT_CARD')).toBe('Cartão Crédito');
    expect(paymentMethodLabel('Cartão Crédito')).toBe('Cartão Crédito');
    expect(paymentMethodLabel('DEBIT_CARD')).toBe('Cartão Débito');
    expect(paymentMethodLabel('CASH')).toBe('Dinheiro');
    expect(paymentMethodLabel('PIX')).toBe('PIX');
    expect(paymentMethodLabel('')).toBe('Outros');
  });
});

describe('c) mês do gráfico mensal', () => {
  it('inclui o último dia inteiro', () => {
    expect(isInCalendarMonth(local(2026, 0, 31, 0, 0, 0), 2026, 0)).toBe(true);
    expect(isInCalendarMonth(local(2026, 0, 31, 10, 30), 2026, 0)).toBe(true);
    expect(isInCalendarMonth(local(2026, 0, 31, 23, 59, 59), 2026, 0)).toBe(true);
    expect(isInCalendarMonth(local(2026, 11, 31, 18), 2026, 11)).toBe(true);
    expect(isInCalendarMonth(local(2028, 1, 29, 18), 2028, 1)).toBe(true);
  });
  it('a virada pertence só ao mês seguinte', () => {
    expect(isInCalendarMonth(local(2026, 1, 1, 0, 0, 0), 2026, 0)).toBe(false);
    expect(isInCalendarMonth(local(2026, 1, 1, 0, 0, 0), 2026, 1)).toBe(true);
  });
  it('data sem hora fica no próprio mês, no primeiro e no último dia', () => {
    expect(isInCalendarMonth('2026-02-01', 2026, 1)).toBe(true);
    expect(isInCalendarMonth('2026-02-01', 2026, 0)).toBe(false);
    expect(isInCalendarMonth('2026-01-31', 2026, 0)).toBe(true);
  });
  it('cada dia do ano cai em exatamente um mês', () => {
    for (let d = new Date(2026, 0, 1, 15); d.getFullYear() === 2026; d.setDate(d.getDate() + 1)) {
      const hits = Array.from({ length: 12 }, (_, m) => isInCalendarMonth(d.toISOString(), 2026, m)).filter(Boolean);
      expect(hits).toHaveLength(1);
    }
  });
});

describe('giro de produtos', () => {
  const since = new Date(2026, 0, 1);
  const sale = (status: string, quantity: number, date = '2026-01-10T12:00:00Z') => ({ date, status, items: [{ productId: 'p1', quantity }] });
  it('soma só as concluídas dentro do período', () => {
    expect(productTurnover([
      sale('COMPLETED', 3), sale('COMPLETED', 2), sale('CANCELLED', 100), sale('PENDING', 50),
      sale('COMPLETED', 7, '2025-12-01T12:00:00Z'),
    ], since)).toEqual({ p1: 5 });
  });
  it('tolera venda sem itens e item sem produto', () => {
    expect(productTurnover([
      { date: '2026-01-10T12:00:00Z', status: 'COMPLETED' },
      { date: '2026-01-10T12:00:00Z', status: 'COMPLETED', items: [{ quantity: 2 }] },
    ], since)).toEqual({});
    expect(productTurnover(undefined, since)).toEqual({});
  });
});
