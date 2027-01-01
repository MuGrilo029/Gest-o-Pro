import { describe, expect, it } from 'vitest';
import { clearSavedView, homeViewFor, readSavedView, resolveCurrentView, saveView } from '../lib/homeView';
import { ModuleKey, StoreRole, canAccessViewFor, resolveModuleStates } from '../lib/modules';
import { AppView } from '../types';

const access = (role: StoreRole, permissions: AppView[] = [], modules: Partial<Record<ModuleKey, boolean>> = {}) =>
  (view: AppView) => canAccessViewFor(view, { role, isPlatformAdmin: false, moduleStates: resolveModuleStates(modules), permissions });
const home = (role: StoreRole, permissions?: AppView[], modules?: Partial<Record<ModuleKey, boolean>>) =>
  homeViewFor(role, access(role, permissions, modules));

describe('homeViewFor', () => {
  it('dono e gerente abrem no Dashboard', () => {
    expect(home('OWNER')).toBe('DASHBOARD');
    expect(home('MANAGER')).toBe('DASHBOARD');
  });

  it('vendedor abre no PDV, com ou sem o Dashboard liberado', () => {
    expect(home('SELLER')).toBe('SALES');
    expect(home('SELLER', ['DASHBOARD', 'SALES'])).toBe('SALES');
    expect(home('SELLER', ['CUSTOMERS', 'SALES'])).toBe('SALES');
  });

  it('vendedor sem PDV abre na primeira liberada, na ordem do menu', () => {
    expect(home('SELLER', ['CUSTOMERS', 'SALES_HISTORY'])).toBe('SALES_HISTORY');
    expect(home('SELLER', ['CUSTOMERS', 'QUOTES'])).toBe('QUOTES');
  });

  it('pula a tela permitida cujo módulo está desligado na loja', () => {
    expect(home('SELLER', ['QUOTES', 'CUSTOMERS'], { quotes: false })).toBe('CUSTOMERS');
  });

  it('entregador abre em Entregas; com o módulo desligado não tem tela', () => {
    expect(home('ENTREGADOR')).toBe('DELIVERIES');
    expect(home('ENTREGADOR', [], { deliveries: false })).toBeNull();
  });

  it('nenhuma tela liberada (ou papel ainda não carregado): null', () => {
    expect(home('SELLER', ['QUOTES'], { quotes: false })).toBeNull();
    expect(home('SELLER', ['REPORTS'])).toBeNull();
    expect(homeViewFor(null, () => true)).toBeNull();
  });
});

describe('resolveCurrentView', () => {
  const seller = access('SELLER', ['SALES', 'CUSTOMERS']);

  it('recarregar mantém a última tela da mesma pessoa, se ainda liberada', () => {
    expect(resolveCurrentView({ owner: 'u1:l1', view: 'CUSTOMERS', restored: true }, 'u1:l1', 'SALES', seller)).toBe('CUSTOMERS');
    expect(resolveCurrentView({ owner: 'u1:l1', view: 'DASHBOARD', restored: true }, 'u1:l1', 'SALES', seller)).toBe('SALES');
  });

  it('não herda a tela de outro usuário nem de outra loja', () => {
    expect(resolveCurrentView({ owner: 'u2:l1', view: 'CUSTOMERS', restored: true }, 'u1:l1', 'SALES', seller)).toBe('SALES');
    expect(resolveCurrentView({ owner: 'u1:l2', view: 'CUSTOMERS' }, 'u1:l1', 'SALES', seller)).toBe('SALES');
  });
});

describe('última tela salva', () => {
  const storage = () => {
    const map = new Map<string, string>();
    return {
      getItem: (k: string) => map.get(k) ?? null,
      setItem: (k: string, v: string) => { map.set(k, v); },
      removeItem: (k: string) => { map.delete(k); },
    };
  };

  it('guarda com o dono e apaga tudo na saída', () => {
    const s = storage();
    saveView(s, 'u1:l1', 'CUSTOMERS');
    expect(readSavedView(s)).toEqual({ owner: 'u1:l1', view: 'CUSTOMERS', restored: true });
    clearSavedView(s);
    expect(readSavedView(s)).toBeNull();
  });

  it('ignora a tela salva pela versão antiga, sem dono', () => {
    const s = storage();
    s.setItem('COM_STILLO_CURRENT_VIEW', 'REPORTS');
    expect(readSavedView(s)).toBeNull();
  });
});
