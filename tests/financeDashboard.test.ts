import { describe, expect, it } from 'vitest';
import {
  averageTicketCents, daysOverdue, delinquencyLabel, formatCentsBRL, formatIndicatorCents, hasAnyReceived,
  indicatorEmptyText, lastMonths, overdueBucket, payersByPlan, receivedByMonth,
} from '../lib/financeDashboard';
import { parseFinanceDashboard, sampleDataAllowed, sampleFinanceData } from '../lib/financeDashboardModel';

describe('faixas de atraso', () => {
  it('1 a 7, 8 a 30 e mais de 30 dias', () => {
    expect(overdueBucket(1)).toBe('1-7');
    expect(overdueBucket(7)).toBe('1-7');
    expect(overdueBucket(8)).toBe('8-30');
    expect(overdueBucket(30)).toBe('8-30');
    expect(overdueBucket(31)).toBe('30+');
  });

  it('no dia do vencimento ou antes não conta como atraso', () => {
    expect(overdueBucket(0)).toBeNull();
    expect(overdueBucket(-3)).toBeNull();
    expect(overdueBucket(Number.NaN)).toBeNull();
  });

  it('dias de atraso em dia inteiro (UTC), não por horas', () => {
    const venc = new Date('2026-11-20T23:00:00Z');
    expect(daysOverdue(venc, new Date('2026-11-21T01:00:00Z'))).toBe(1);
    expect(daysOverdue(venc, new Date('2026-12-02T10:00:00Z'))).toBe(12);
  });
});

describe('formatação e "sem dado"', () => {
  it('formata centavos em reais com milhar', () => {
    expect(formatCentsBRL(0)).toBe('R$ 0,00');
    expect(formatCentsBRL(4990)).toBe('R$ 49,90');
    expect(formatCentsBRL(123456789)).toBe('R$ 1.234.567,89');
  });

  it('sem pagantes, ticket e inadimplência mostram "—", nunca zero', () => {
    expect(averageTicketCents(0, 0)).toBeNull();
    expect(formatIndicatorCents(averageTicketCents(0, 0))).toBe('—');
    expect(delinquencyLabel(0, 0)).toBe('—');
  });

  it('com pagantes, ticket arredonda e inadimplência tem uma casa', () => {
    expect(averageTicketCents(10000, 3)).toBe(3333);
    expect(delinquencyLabel(1, 8)).toBe('12,5%');
  });

  it('MRR zero é dado real, não "sem dado"', () => {
    expect(indicatorEmptyText(0, 'Sem pagantes')).toBeNull();
    expect(indicatorEmptyText(null, 'Sem pagantes')).toBe('Sem pagantes');
  });
});

describe('recebido por mês', () => {
  it('soma por mês e preenche meses sem pagamento com zero', () => {
    const months = ['2026-10', '2026-11', '2026-12'];
    const series = receivedByMonth(
      [
        { paidAt: '2026-11-03T12:00:00Z', amountCents: 4990 },
        { paidAt: '2026-11-20T08:00:00Z', amountCents: 9990 },
        { paidAt: '2025-01-01T00:00:00Z', amountCents: 999 },
      ],
      months,
    );
    expect(series).toEqual([
      { month: '2026-10', cents: 0 },
      { month: '2026-11', cents: 14980 },
      { month: '2026-12', cents: 0 },
    ]);
    expect(hasAnyReceived(series)).toBe(true);
  });

  it('sem pagamento no período, não há dado', () => {
    expect(hasAnyReceived(receivedByMonth([], ['2026-12']))).toBe(false);
  });

  it('últimos meses em ordem crescente, atravessando o ano', () => {
    expect(lastMonths(new Date('2026-02-10T00:00:00Z'), 3)).toEqual(['2025-12', '2026-01', '2026-02']);
  });
});

describe('pagantes por plano', () => {
  it('conta só lojas ativas em planos conhecidos (teste, suspensa e legado não entram)', () => {
    expect(payersByPlan([
      { planCode: 'inicio', status: 'active' },
      { planCode: 'inicio', status: 'trial' },
      { planCode: 'crescimento', status: 'suspended' },
      { planCode: 'pro', status: 'active' },
      { planCode: 'customizado', status: 'active' },
    ])).toEqual({ inicio: 1, crescimento: 0, avancado: 0, customizado: 1 });
  });
});

describe('dado de exemplo nunca em produção', () => {
  it('só com flag ligada e fora de produção', () => {
    expect(sampleDataAllowed({ PROD: false, flag: 'true' })).toBe(true);
    expect(sampleDataAllowed({ PROD: true, flag: 'true' })).toBe(false);
    expect(sampleDataAllowed({ PROD: false, flag: undefined })).toBe(false);
    expect(sampleDataAllowed({ PROD: false, flag: 'false' })).toBe(false);
  });

  it('o exemplo vem marcado como exemplo na fonte', () => {
    expect(sampleFinanceData().source).toBe('sample');
  });
});

describe('conversão da resposta da RPC (contrato provisório)', () => {
  it('lê os campos e soma as faixas de atraso', () => {
    const d = parseFinanceDashboard({
      paid_by_plan: { inicio: 2, crescimento: 1 },
      mrr_cents_by_plan: { inicio: 9980, crescimento: 9990 },
      received_by_month: [{ month: '2026-11', cents: 4990 }],
      overdue: { '1-7': 1, '8-30': 2, '30+': 0 },
      suspended: 1,
      trials_active: 3,
      trials_ending_7d: 1,
    });
    expect(d.source).toBe('rpc');
    expect(d.paidByPlan.inicio).toBe(2);
    expect(d.paidByPlan.avancado).toBe(0);
    expect(d.overdueTotal).toBe(3);
    expect(d.receivedByMonth).toEqual([{ month: '2026-11', cents: 4990 }]);
  });

  it('campos ausentes ou inválidos viram zero, sem número inventado', () => {
    const d = parseFinanceDashboard({ paid_by_plan: { inicio: 'x' } });
    expect(d.paidByPlan.inicio).toBe(0);
    expect(d.receivedByMonth).toEqual([]);
    expect(d.overdueTotal).toBe(0);
  });
});
