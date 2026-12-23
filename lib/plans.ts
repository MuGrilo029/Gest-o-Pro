import { ModuleKey } from './modules';

/**
 * Plano vendido ao cliente: só o Personalizado (pedido do dono, branch teste).
 *
 * Os planos fixos Início, Crescimento e Avançado saíram da venda: não aparecem em nenhuma tela de escolha
 * nem podem ser gravados (migração 094, pendente). Eles ficam em LEGACY_PLANS só para ler o histórico
 * e para as regras de leitura que ainda dependem deles (ex.: o teste lê os limites do Avançado).
 *
 * Fonte de verdade dos módulos, limites e preços é o banco (`plans` e `plan_modules`, migração 048).
 * tests/plans.test.ts sobe o banco local (PGlite) e falha se os dois lados divergirem.
 */

/** Códigos dos planos fixos antigos. Somente leitura: nunca são oferecidos. */
export type PlanCode = 'inicio' | 'crescimento' | 'avancado';

/**
 * Plano Personalizado (migração 074, decisões do dono de 2/12): valor mensal e módulos por loja, definidos pelo admin.
 * É o único plano vendável. O valor pode ficar "a definir" (subscriptions.price_pending, migração 094).
 */
export const CUSTOM_PLAN_CODE = 'customizado' as const;
export const CUSTOM_PLAN_NAME = 'Personalizado';
export const CUSTOM_SELLER_MIN = 1;
export const CUSTOM_SELLER_MAX = 6;
/** Teto de segurança do valor mensal: R$ 1.000.000,00 (espelha a RPC admin_set_custom_plan). */
export const CUSTOM_MAX_CENTS = 100_000_000;

/** Chave especial: a cor da marca é do plano Avançado, mas não é um módulo de lib/modules.ts. */
export type PlanModuleKey = ModuleKey | 'brand';

export interface PlanDefinition {
  code: PlanCode;
  name: string;
  /** Preço mensal em centavos. */
  priceCents: number;
  /** Preço anual em centavos: 10× o mensal (espelha plans.annual_price_cents). */
  annualPriceCents: number;
  /** Limite de vendedores. null = ilimitado (nenhum plano usa hoje). */
  maxSellers: number | null;
  recommended?: boolean;
  /** Itens do plano em linguagem simples. */
  features: string[];
  /** Módulos ligados pelo plano (espelha plan_modules). */
  modules: PlanModuleKey[];
}

/** Core fixo em todos os planos (decisão 14): não desliga por plano nem por override. Financeiro é essencial (pedido do dono). */
export const CORE_MODULES: PlanModuleKey[] = ['dashboard', 'sales', 'inventory', 'customers', 'settings', 'financial'];
const BASE_MODULES: PlanModuleKey[] = CORE_MODULES;
/** Boletos, Fornecedores e Encomendas entram a partir do Crescimento. Relatórios, Produção e Orçamentos ficam no Avançado. */
const GROWTH_EXTRA: PlanModuleKey[] = ['boletos', 'suppliers', 'orders'];
const ADVANCED_EXTRA: PlanModuleKey[] = ['deliveries', 'push_notifications', 'custom_production', 'brand', 'reports', 'production', 'quotes'];

/** Planos fixos antigos (somente leitura, não vendáveis). Nenhuma tela de escolha usa esta lista. */
export const LEGACY_PLANS: PlanDefinition[] = [
  {
    code: 'inicio',
    name: 'Início',
    priceCents: 4900,
    annualPriceCents: 49000,
    maxSellers: 1,
    features: [
      'Dashboard',
      'Vendas / PDV, com dados do cliente',
      'Estoque',
      'Produtos',
      'Clientes',
      'Financeiro (contas a pagar e a receber)',
      'Configurações',
    ],
    modules: [...BASE_MODULES],
  },
  {
    code: 'crescimento',
    name: 'Crescimento',
    priceCents: 9900,
    annualPriceCents: 99000,
    maxSellers: 3,
    recommended: true,
    features: [
      'Tudo do Início',
      'Fornecedores',
      'Encomendas',
      'Boletos',
    ],
    modules: [...BASE_MODULES, ...GROWTH_EXTRA],
  },
  {
    code: 'avancado',
    name: 'Avançado',
    priceCents: 19900,
    annualPriceCents: 199000,
    maxSellers: 6,
    features: [
      'Tudo do Crescimento',
      'Relatórios',
      'Produção',
      'Orçamentos / Cotações',
      'Entregas',
      'Cor da marca',
      'Sob medida (seção separada dentro de Produção)',
    ],
    modules: [...BASE_MODULES, ...GROWTH_EXTRA, ...ADVANCED_EXTRA],
  },
];

export const getPlan = (code: PlanCode): PlanDefinition => LEGACY_PLANS.find(p => p.code === code)!;

export const isPlanCode = (code: string | null | undefined): code is PlanCode =>
  !!code && LEGACY_PLANS.some(p => p.code === code);

/** Nome que aparece para o plano gravado na loja. Lojas antigas mostram o nome do plano fixo (histórico). */
export const planDisplayName = (code: string | null | undefined): string => {
  if (!code) return 'Sem assinatura';
  if (code === CUSTOM_PLAN_CODE) return CUSTOM_PLAN_NAME;
  if (code === 'trial') return 'Teste';
  return isPlanCode(code) ? getPlan(code).name : 'Plano antigo';
};

/** Ordem dos planos fixos antigos (usada só para ler o histórico). */
export const planRank = (code: PlanCode): number => LEGACY_PLANS.findIndex(p => p.code === code);

/**
 * Plano usado para o limite de vendedores da loja.
 * Trial lê o Avançado (migração 046). Plano desconhecido/legado: null (o banco decide).
 */
export const planForLimits = (code: string | null | undefined): PlanDefinition | null => {
  if (code === 'trial') return getPlan('avancado');
  return isPlanCode(code) ? getPlan(code) : null;
};

/** Limite de vendedores do plano da loja; null = sem limite conhecido no front (o banco decide). */
export const sellerLimitFor = (code: string | null | undefined): number | null => planForLimits(code)?.maxSellers ?? null;

/**
 * Limite de vendedores da loja. No Personalizado o número vem da própria loja (stores.custom_seller_limit, migração 074),
 * não de um plano fixo. Sem valor válido, devolve null (a tela não mostra o contador).
 */
export const storeSellerLimit = (code: string | null | undefined, customLimit: number | null | undefined): number | null => {
  if (code !== CUSTOM_PLAN_CODE) return sellerLimitFor(code);
  return Number.isInteger(customLimit) && customLimit! >= CUSTOM_SELLER_MIN && customLimit! <= CUSTOM_SELLER_MAX
    ? customLimit!
    : null;
};

/** Vendedores que precisam sair para caber em `limit` (0 = cabe). */
export const sellersToRemoveFor = (limit: number | null, currentSellers: number): number =>
  limit === null ? 0 : Math.max(0, currentSellers - limit);

/** Formata centavos em reais: 4900 -> "R$ 49". */
export const formatPlanPrice = (cents: number): string => {
  const reais = cents / 100;
  return `R$ ${Number.isInteger(reais) ? reais : reais.toFixed(2).replace('.', ',')}`;
};

/** Texto do limite de vendedores para a tela. */
export const planSellersLabel = (plan: PlanDefinition): string =>
  plan.maxSellers === null
    ? 'Vendedores ilimitados'
    : plan.maxSellers === 1
      ? 'Até 1 vendedor'
      : `Até ${plan.maxSellers} vendedores`;
