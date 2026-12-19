import { describe, it, expect, beforeEach } from 'vitest';
import {
  DEFAULT_BAR_TABS,
  DEFAULT_DASH_CARDS,
  MAX_BAR_SHORTCUTS,
  normalizeBarTabs,
  normalizeDashCards,
  normalizeMobilePrefs,
  loadMobilePrefs,
  saveMobilePrefs,
  mobilePrefsKey,
} from '../lib/mobilePrefs';

describe('normalizeBarTabs', () => {
  it('usa o padrão quando não há dado salvo', () => {
    expect(normalizeBarTabs(undefined)).toEqual(DEFAULT_BAR_TABS);
    expect(normalizeBarTabs('POS')).toEqual(DEFAULT_BAR_TABS);
    expect(normalizeBarTabs([])).toEqual(DEFAULT_BAR_TABS);
  });

  it('descarta abas desconhecidas e repetidas, mantendo a ordem escolhida', () => {
    expect(normalizeBarTabs(['CUSTOMERS', 'HACK', 'POS', 'CUSTOMERS', 42])).toEqual(['CUSTOMERS', 'POS']);
  });

  it('limita a 5 atalhos', () => {
    const raw = ['DASHBOARD', 'POS', 'CUSTOMERS', 'INVENTORY', 'SETTINGS', 'HISTORY', 'MORE'];
    const out = normalizeBarTabs(raw);
    expect(out).toHaveLength(MAX_BAR_SHORTCUTS);
    expect(out).toEqual(raw.slice(0, MAX_BAR_SHORTCUTS));
  });
});

describe('normalizeDashCards', () => {
  it('usa o padrão quando nada é válido', () => {
    expect(normalizeDashCards(null)).toEqual(DEFAULT_DASH_CARDS);
    expect(normalizeDashCards([{ id: 'nope', visible: true }])).toEqual(DEFAULT_DASH_CARDS);
  });

  it('respeita a ordem salva e põe cards novos no fim, ocultos', () => {
    const out = normalizeDashCards([
      { id: 'meta', visible: true },
      { id: 'lucro', visible: true },
    ]);
    expect(out.map((c) => c.id)).toEqual(['meta', 'lucro', 'faturamento', 'estoque', 'criticos', 'acoes']);
    expect(out.find((c) => c.id === 'faturamento')?.visible).toBe(false);
    expect(out.find((c) => c.id === 'meta')?.visible).toBe(true);
  });

  it('sempre mantém pelo menos um card visível', () => {
    const out = normalizeDashCards(DEFAULT_DASH_CARDS.map((c) => ({ ...c, visible: false })));
    expect(out.some((c) => c.visible)).toBe(true);
    expect(out).toHaveLength(DEFAULT_DASH_CARDS.length);
  });

  it('não repete cards', () => {
    const out = normalizeDashCards([
      { id: 'lucro', visible: true },
      { id: 'lucro', visible: false },
    ]);
    expect(out.filter((c) => c.id === 'lucro')).toHaveLength(1);
  });
});

describe('normalizeMobilePrefs', () => {
  it('aceita lixo sem quebrar', () => {
    expect(normalizeMobilePrefs('texto')).toEqual({ barTabs: DEFAULT_BAR_TABS, dashCards: DEFAULT_DASH_CARDS });
  });
});

describe('persistência por usuário', () => {
  const store = new Map<string, string>();

  beforeEach(() => {
    store.clear();
    (globalThis as unknown as { localStorage: Storage }).localStorage = {
      getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
      setItem: (k: string, v: string) => void store.set(k, String(v)),
      removeItem: (k: string) => void store.delete(k),
      clear: () => store.clear(),
      key: () => null,
      get length() {
        return store.size;
      },
    } as Storage;
  });

  it('usa chave própria de cada usuário', () => {
    expect(mobilePrefsKey('u1')).not.toBe(mobilePrefsKey('u2'));
  });

  it('salva e recarrega as preferências do mesmo usuário', () => {
    saveMobilePrefs('u1', {
      barTabs: ['CUSTOMERS', 'POS'],
      dashCards: DEFAULT_DASH_CARDS.map((c) => (c.id === 'estoque' ? { ...c, visible: false } : c)),
    });
    const loaded = loadMobilePrefs('u1');
    expect(loaded.barTabs).toEqual(['CUSTOMERS', 'POS']);
    expect(loaded.dashCards.find((c) => c.id === 'estoque')?.visible).toBe(false);
    expect(loadMobilePrefs('u2')).toEqual({ barTabs: DEFAULT_BAR_TABS, dashCards: DEFAULT_DASH_CARDS });
  });

  it('sem usuário não grava nada', () => {
    saveMobilePrefs(null, { barTabs: ['POS'], dashCards: DEFAULT_DASH_CARDS });
    expect(store.size).toBe(0);
  });

  it('JSON corrompido volta ao padrão', () => {
    store.set(mobilePrefsKey('u1'), '{quebrado');
    expect(loadMobilePrefs('u1')).toEqual({ barTabs: DEFAULT_BAR_TABS, dashCards: DEFAULT_DASH_CARDS });
  });
});
