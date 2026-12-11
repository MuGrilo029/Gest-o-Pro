import { MODULES, ModuleKey } from './modules';
import { CUSTOM_MAX_CENTS, CUSTOM_SELLER_MAX, CUSTOM_SELLER_MIN } from './plans';

/**
 * Regras do plano Personalizado no front (espelha a RPC admin_set_custom_plan, migração 074).
 * O servidor confere de novo; aqui a tela só deixa montar um pedido válido.
 */

/** Módulos que aparecem na lista: os do catálogo do app, mais Cor da marca (catálogo 'brand', fora de lib/modules.ts). */
export type CustomModuleKey = ModuleKey | 'brand';

export interface CustomModuleOption {
  key: CustomModuleKey;
  name: string;
  /** Essencial: sempre ligado, não aparece como opcional. */
  core: boolean;
}

export const CUSTOM_MODULE_OPTIONS: CustomModuleOption[] = [
  ...MODULES.map(m => ({ key: m.key as CustomModuleKey, name: m.name, core: !!m.core })),
  { key: 'brand', name: 'Cor da marca', core: false },
];

/** Dependências: o módulo da esquerda exige os da direita. Marcar o filho marca o pai; desmarcar o pai desmarca o filho. */
export const CUSTOM_PARENTS: Partial<Record<CustomModuleKey, CustomModuleKey[]>> = {
  boletos: ['financial'],
  custom_production: ['production'],
};

const nameOf = (key: string) => CUSTOM_MODULE_OPTIONS.find(o => o.key === key)?.name ?? key;

/** Marca os pais de cada módulo marcado (pai automático, decisão do dono). */
export const withParents = (keys: string[]): string[] => {
  const out = new Set<string>(keys);
  let changed = true;
  while (changed) {
    changed = false;
    for (const k of [...out]) {
      for (const p of CUSTOM_PARENTS[k as CustomModuleKey] ?? []) {
        if (!out.has(p)) { out.add(p); changed = true; }
      }
    }
  }
  return [...out];
};

/** Desmarca `removed` e quem depende dele, direta ou indiretamente. */
export const withoutDependents = (keys: string[], removed: string): string[] => {
  const drop = new Set<string>([removed]);
  let changed = true;
  while (changed) {
    changed = false;
    for (const k of keys) {
      if (!drop.has(k) && (CUSTOM_PARENTS[k as CustomModuleKey] ?? []).some(p => drop.has(p))) {
        drop.add(k);
        changed = true;
      }
    }
  }
  return keys.filter(k => !drop.has(k));
};

/** Texto digitado (ex.: "199,90", "199.90", "0", "1.990,50") em centavos inteiros. null = inválido. */
export const parseReaisToCents = (text: string): number | null => {
  const s = text.trim().replace(/\s/g, '');
  if (!s) return null;
  const normalized = s.includes(',') ? s.replace(/\./g, '').replace(',', '.') : s;
  if (!/^\d+(\.\d{1,2})?$/.test(normalized)) return null;
  const cents = Math.round(Number(normalized) * 100);
  return Number.isSafeInteger(cents) ? cents : null;
};

/** Centavos em texto para a tela: 19990 -> "199,90". */
export const formatCentsInput = (cents: number): string => (cents / 100).toFixed(2).replace('.', ',');

/** Centavos em texto com real: 19990 -> "R$ 199,90". */
export const formatReais = (cents: number): string => `R$ ${formatCentsInput(cents)}`;

export interface CustomPlanInput {
  /** Valor mensal em centavos (null = não preenchido ou inválido). */
  monthlyCents: number | null;
  /** Limite de vendedores (null = não preenchido). */
  sellerLimit: number | null;
  /** Chaves escolhidas, sem os core. */
  modules: string[];
}

/** Mensagem do primeiro problema, ou null quando o pedido pode ser enviado. */
export const validateCustomPlan = (input: CustomPlanInput): string | null => {
  if (input.monthlyCents === null || input.monthlyCents < 0 || input.monthlyCents > CUSTOM_MAX_CENTS) {
    return 'Informe o valor mensal: zero ou mais, até R$ 1.000.000,00.';
  }
  const limit = input.sellerLimit;
  if (limit === null || !Number.isInteger(limit) || limit < CUSTOM_SELLER_MIN || limit > CUSTOM_SELLER_MAX) {
    return `Informe o limite de vendedores: de ${CUSTOM_SELLER_MIN} a ${CUSTOM_SELLER_MAX}.`;
  }
  const selected = new Set(input.modules);
  for (const [child, parents] of Object.entries(CUSTOM_PARENTS)) {
    if (selected.has(child) && (parents ?? []).some(p => !selected.has(p))) {
      return `${nameOf(child)} exige ${(parents ?? []).map(nameOf).join(', ')}.`;
    }
  }
  return null;
};

/** Valor do select de limite: vazio = ainda não escolhido (null). Nunca pré-seleciona um número. */
export const customLimitFromInput = (text: string): number | null => {
  const s = text.trim();
  if (s === '') return null;
  const n = Number(s);
  return Number.isInteger(n) ? n : null;
};

/** Aviso sob a opção Personalizado: só para loja em teste (trial). Loja paga não mostra aviso. null = sem aviso. */
export const customPlanTrialNotice = (isTrial: boolean): string | null =>
  isTrial ? 'Loja em teste não pode ter o plano Personalizado. Escolha um plano pago primeiro.' : null;

/**
 * Chaves enviadas ao servidor: os opcionais, mais o Financeiro (essencial) quando alguma dependência o exige
 * (ex.: Boletos exige Financeiro; o servidor confere a dependência na lista recebida).
 */
export const serverModuleKeys = (keys: string[]): string[] => {
  const opt = optionalModuleKeys(keys);
  const needsFinancial = opt.some(k => (CUSTOM_PARENTS[k as CustomModuleKey] ?? []).includes('financial'));
  return needsFinancial && !opt.includes('financial') ? [...opt, 'financial'] : opt;
};

/** Só as chaves que o servidor recebe (sem os core). */
export const optionalModuleKeys = (keys: string[]): string[] => {
  const core = new Set(CUSTOM_MODULE_OPTIONS.filter(o => o.core).map(o => o.key as string));
  return keys.filter(k => !core.has(k));
};

/** Texto do que muda ao salvar o Personalizado: o valor e o limite atuais contra os novos. */
export const describeCustomChange = (
  from: { monthlyCents: number | null; sellerLimit: number | null },
  to: { monthlyCents: number; sellerLimit: number },
): string => {
  const fromText = from.monthlyCents === null || from.sellerLimit === null
    ? 'sem valores salvos'
    : `${formatReais(from.monthlyCents)}/mês, até ${from.sellerLimit} vendedor(es)`;
  return `Hoje: ${fromText}. Novo: ${formatReais(to.monthlyCents)}/mês, até ${to.sellerLimit} vendedor(es).`;
};
