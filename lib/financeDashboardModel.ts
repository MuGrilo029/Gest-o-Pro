import { DashboardPlanKey, OverdueBucket } from './financeDashboard';

/**
 * Modelo do dashboard financeiro (puro, sem Supabase): tipos, conversão da RPC e exemplo. Enquanto a RPC (078, do Backend) não existe, a tela pode usar
 * um conjunto de exemplo, marcado como "dado de exemplo". Em produção o exemplo nunca aparece.
 */

export interface FinanceDashboardData {
  source: 'rpc' | 'sample';
  paidByPlan: Record<DashboardPlanKey, number>;
  mrrCentsByPlan: Record<DashboardPlanKey, number>;
  /** Recebido por mês (AAAA-MM), em centavos. */
  receivedByMonth: { month: string; cents: number }[];
  overdue: Record<OverdueBucket, number>;
  /** Pagantes com prazo vencido (soma das faixas). */
  overdueTotal: number;
  suspended: number;
  trialsActive: number;
  trialsEndingIn7Days: number;
}

export type FinanceDashboardResult =
  | { kind: 'data'; data: FinanceDashboardData }
  | { kind: 'unavailable'; reason: 'rpc-missing' };

/** Exemplo só fora de produção e só com a flag ligada. Função pura para o teste. */
export const sampleDataAllowed = (env: { PROD: boolean; flag: string | undefined }): boolean =>
  !env.PROD && env.flag === 'true';

const SAMPLE_NOTE = 'dado de exemplo';

/** Conjunto de exemplo. Os valores são inventados e não representam nenhuma loja real. */
export const sampleFinanceData = (): FinanceDashboardData => ({
  source: 'sample',
  paidByPlan: { inicio: 4, crescimento: 6, avancado: 2, customizado: 1 },
  mrrCentsByPlan: { inicio: 4 * 4990, crescimento: 6 * 9990, avancado: 2 * 19990, customizado: 15000 },
  receivedByMonth: [
    { month: '2026-10', cents: 0 },
    { month: '2026-11', cents: 45000 },
    { month: '2026-12', cents: 0 },
  ],
  overdue: { '1-7': 1, '8-30': 0, '30+': 0 },
  overdueTotal: 1,
  suspended: 0,
  trialsActive: 2,
  trialsEndingIn7Days: 1,
});

export const SAMPLE_LABEL = SAMPLE_NOTE;

const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

/** Converte a resposta da RPC para o formato da tela. Contrato provisório até o Backend enviar o JSON final. */
export const parseFinanceDashboard = (raw: any): FinanceDashboardData => {
  const planKeys: DashboardPlanKey[] = ['inicio', 'crescimento', 'avancado', 'customizado'];
  const paidByPlan = Object.fromEntries(planKeys.map(k => [k, num(raw?.paid_by_plan?.[k])])) as Record<DashboardPlanKey, number>;
  const mrrCentsByPlan = Object.fromEntries(planKeys.map(k => [k, num(raw?.mrr_cents_by_plan?.[k])])) as Record<DashboardPlanKey, number>;
  const receivedByMonth = Array.isArray(raw?.received_by_month)
    ? raw.received_by_month.map((r: any) => ({ month: String(r.month), cents: num(r.cents) }))
    : [];
  const overdue = {
    '1-7': num(raw?.overdue?.['1-7']),
    '8-30': num(raw?.overdue?.['8-30']),
    '30+': num(raw?.overdue?.['30+']),
  } as Record<OverdueBucket, number>;
  return {
    source: 'rpc',
    paidByPlan,
    mrrCentsByPlan,
    receivedByMonth,
    overdue,
    overdueTotal: overdue['1-7'] + overdue['8-30'] + overdue['30+'],
    suspended: num(raw?.suspended),
    trialsActive: num(raw?.trials_active),
    trialsEndingIn7Days: num(raw?.trials_ending_7d),
  };
};

