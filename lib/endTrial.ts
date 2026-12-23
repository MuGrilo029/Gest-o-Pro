import { CUSTOM_PLAN_CODE, CUSTOM_PLAN_NAME } from './plans';
import { formatReais } from './customPlan';

/**
 * "Encerrar teste e contratar" (pedido do dono de 09/12): só o admin da plataforma, no painel Assinaturas.
 * Os dias de teste restantes somem e a assinatura começa no mesmo dia (RPC admin_end_trial).
 * Desde o pedido de 17/12 o único plano vendável é o Personalizado: mensal, com valor digitado pelo admin.
 * Aqui ficam as regras da tela; o servidor confere tudo de novo.
 */

export type EndTrialPlan = typeof CUSTOM_PLAN_CODE;
/** Vocabulário de subscriptions.billing_cycle (migração 009): 'yearly', não 'annual'. Personalizado é só mensal. */
export type EndTrialCycle = 'monthly' | 'yearly';

export const END_TRIAL_PLAN: EndTrialPlan = CUSTOM_PLAN_CODE;

export const cycleLabel = (c: EndTrialCycle) => (c === 'yearly' ? 'Anual' : 'Mensal');

/** Ciclos aceitos: o Personalizado é só mensal (migração 085). */
export const cyclesFor = (_plan: EndTrialPlan): EndTrialCycle[] => ['monthly'];

export const endTrialPlanName = (_plan: EndTrialPlan) => CUSTOM_PLAN_NAME;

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
 * Valor cobrado em centavos (mensal, Personalizado). null quando o valor ainda não foi digitado
 * ou é inválido: sem valor não há contratação.
 */
export const endTrialPriceCents = (_plan: EndTrialPlan, _cycle: EndTrialCycle, customMonthlyCents?: number | null): number | null => {
  if (customMonthlyCents === null || customMonthlyCents === undefined || !Number.isInteger(customMonthlyCents) || customMonthlyCents < 0) return null;
  return customMonthlyCents;
};

/** "R$ 99,00/mês". */
export const endTrialPriceText = (cents: number, _cycle: EndTrialCycle = 'monthly') => `${formatReais(cents)}/mês`;
