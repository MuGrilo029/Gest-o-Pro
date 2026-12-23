import type { MobileTab } from '../components/mobile/types';

/**
 * Preferências do app mobile, salvas por usuário neste navegador (localStorage).
 * Não mexem em dados da loja nem em permissões: só escolhem o que aparece e em que ordem.
 */

export const MAX_BAR_SHORTCUTS = 5;

export const BAR_TAB_CHOICES: { id: MobileTab; label: string }[] = [
  { id: 'DASHBOARD', label: 'Início' },
  { id: 'POS', label: 'PDV' },
  { id: 'CUSTOMERS', label: 'Clientes' },
  { id: 'INVENTORY', label: 'Estoque' },
  { id: 'SETTINGS', label: 'Configurações' },
  { id: 'HISTORY', label: 'Histórico' },
  { id: 'MORE', label: 'Mais' },
];

export const DEFAULT_BAR_TABS: MobileTab[] = ['DASHBOARD', 'POS', 'HISTORY', 'INVENTORY', 'MORE'];

export type DashCardId = 'lucro' | 'faturamento' | 'estoque' | 'criticos' | 'acoes' | 'meta';

export const DASH_CARD_CHOICES: { id: DashCardId; label: string }[] = [
  { id: 'lucro', label: 'Resultado de caixa' },
  { id: 'faturamento', label: 'Faturamento' },
  { id: 'estoque', label: 'Estoque Total' },
  { id: 'criticos', label: 'Itens Críticos' },
  { id: 'acoes', label: 'Ações Rápidas' },
  { id: 'meta', label: 'Meta Mensal de Vendas' },
];

export interface DashCardPref {
  id: DashCardId;
  visible: boolean;
}

export const DEFAULT_DASH_CARDS: DashCardPref[] = DASH_CARD_CHOICES.map((c) => ({ id: c.id, visible: true }));

export interface MobilePrefs {
  barTabs: MobileTab[];
  dashCards: DashCardPref[];
}

export const DEFAULT_MOBILE_PREFS: MobilePrefs = {
  barTabs: DEFAULT_BAR_TABS,
  dashCards: DEFAULT_DASH_CARDS,
};

const BAR_IDS = new Set<string>(BAR_TAB_CHOICES.map((c) => c.id));
const CARD_IDS = new Set<string>(DASH_CARD_CHOICES.map((c) => c.id));

/** Atalhos da barra: só abas conhecidas, sem repetir, no máximo 5. Vazio volta ao padrão. */
export const normalizeBarTabs = (raw: unknown): MobileTab[] => {
  if (!Array.isArray(raw)) return [...DEFAULT_BAR_TABS];
  const out: MobileTab[] = [];
  for (const item of raw) {
    if (typeof item !== 'string' || !BAR_IDS.has(item)) continue;
    if (out.includes(item as MobileTab)) continue;
    out.push(item as MobileTab);
    if (out.length === MAX_BAR_SHORTCUTS) break;
  }
  return out.length > 0 ? out : [...DEFAULT_BAR_TABS];
};

/**
 * Cards do dashboard na ordem salva. Cards desconhecidos são descartados; cards que faltam
 * entram no fim, ocultos (assim uma versão nova não aparece sem o usuário pedir).
 * Pelo menos um card fica visível.
 */
export const normalizeDashCards = (raw: unknown): DashCardPref[] => {
  const seen = new Set<string>();
  const out: DashCardPref[] = [];
  if (Array.isArray(raw)) {
    for (const item of raw) {
      if (!item || typeof item !== 'object') continue;
      const id = (item as { id?: unknown }).id;
      const visible = (item as { visible?: unknown }).visible;
      if (typeof id !== 'string' || !CARD_IDS.has(id) || seen.has(id)) continue;
      seen.add(id);
      out.push({ id: id as DashCardId, visible: visible !== false });
    }
  }
  if (out.length === 0) return DEFAULT_DASH_CARDS.map((c) => ({ ...c }));
  for (const c of DASH_CARD_CHOICES) {
    if (!seen.has(c.id)) out.push({ id: c.id, visible: false });
  }
  if (!out.some((c) => c.visible)) out[0] = { ...out[0], visible: true };
  return out;
};

export const normalizeMobilePrefs = (raw: unknown): MobilePrefs => {
  const obj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  return {
    barTabs: normalizeBarTabs(obj.barTabs),
    dashCards: normalizeDashCards(obj.dashCards),
  };
};

export const mobilePrefsKey = (userId: string) => `gp:mobile-prefs:${userId}`;

/** Sem usuário conhecido, devolve o padrão e não grava nada. */
export const loadMobilePrefs = (userId: string | null | undefined): MobilePrefs => {
  if (!userId || typeof localStorage === 'undefined') return normalizeMobilePrefs(null);
  try {
    const raw = localStorage.getItem(mobilePrefsKey(userId));
    return normalizeMobilePrefs(raw ? JSON.parse(raw) : null);
  } catch {
    return normalizeMobilePrefs(null);
  }
};

export const saveMobilePrefs = (userId: string | null | undefined, prefs: MobilePrefs): void => {
  if (!userId || typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(mobilePrefsKey(userId), JSON.stringify(normalizeMobilePrefs(prefs)));
  } catch {
    // armazenamento cheio ou bloqueado: a preferência vale só nesta sessão
  }
};
