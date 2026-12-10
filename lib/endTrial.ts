import { ANNUAL_MONTHS_CHARGED, CUSTOM_PLAN_CODE, CUSTOM_PLAN_NAME, PlanCode, getPlan, isPlanCode } from './plans';
import { formatReais } from './customPlan';

/**
 * "Encerrar teste e contratar" (pedido do dono de 09/12): só o admin da plataforma, no painel Assinaturas.
 * Os dias de teste restantes somem e a assinatura paga começa no mesmo dia (RPC admin_end_trial).
 * Aqui ficam as regras da tela; o servidor confere tudo de novo.
 */

export type EndTrialPlan = PlanCode | typeof CUSTOM_PLAN_CODE;
/** Vocabulário de subscriptions.billing_cycle (migração 009): 'yearly', não 'annual'. */
export type EndTrialCycle = 'monthly' | 'yearly';

export const END_TRIAL_CYCLES: { id: EndTrialCycle; label: string }[] = [
  { id: 'monthly', label: 'Mensal' },
  { id: 'yearly', label: 'Anual' },
];

export const cycleLabel = (c: EndTrialCycle) => (c === 'yearly' ? 'Anual' : 'Mensal');

/** Ciclos aceitos pelo plano: o Personalizado é só mensal (migração 085). */
export const cyclesFor = (plan: EndTrialPlan): EndTrialCycle[] => (plan === CUSTOM_PLAN_CODE ? ['monthly'] : ['monthly', 'yearly']);

export const endTrialPlanName = (plan: EndTrialPlan) => (plan === CUSTOM_PLAN_CODE ? CUSTOM_PLAN_NAME : getPlan(plan).name);

/** Linha mínima da lista para decidir se a ação aparece. */
export interface EndTrialStoreLike {
  status: string;
  /** stores.status gravado (sem considerar o prazo). Ausente: usa `status`. */
  storedStatus?: string | null;
  deletionPending: boolean;
}

/**
 * Loja em teste, vigente ou vencido: o status gravado continua 'trial' (o vencido só muda o status efetivo).
 * Paga, suspensa, encerrada pelo admin ('expired' gravado) ou com exclusão pendente: não.
 */
export const canEndTrial = (s: EndTrialStoreLike): boolean =>
  !s.deletionPending && (s.storedStatus ?? s.status) === 'trial';

/**
 * Valor cobrado em centavos. Mensal: o preço do plano (ou o valor do Personalizado).
 * Anual (só planos padrão): 10 mensalidades por 12 meses. null quando o valor do Personalizado não é válido
 * ou quando o Personalizado vem com anual.
 */
export const endTrialPriceCents = (plan: EndTrialPlan, cycle: EndTrialCycle, customMonthlyCents?: number | null): number | null => {
  let monthly: number;
  if (plan === CUSTOM_PLAN_CODE) {
    if (customMonthlyCents === null || customMonthlyCents === undefined || !Number.isInteger(customMonthlyCents) || customMonthlyCents < 0) return null;
    monthly = customMonthlyCents;
  } else if (isPlanCode(plan)) {
    if (cycle === 'yearly') return getPlan(plan).annualPriceCents;
    monthly = getPlan(plan).priceCents;
  } else {
    return null;
  }
  // Personalizado é só mensal: o servidor recusa o anual.
  return cycle === 'yearly' ? null : monthly;
};

/** "R$ 99,00/mês" ou "R$ 990,00/ano (10 meses, vale 12)". */
export const endTrialPriceText = (cents: number, cycle: EndTrialCycle) =>
  cycle === 'yearly' ? `${formatReais(cents)}/ano (${ANNUAL_MONTHS_CHARGED} mensalidades, vale 12 meses)` : `${formatReais(cents)}/mês`;
