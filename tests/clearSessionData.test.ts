import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { clearSessionData, PENDING_TRIAL_KEY_NAME } from '../lib/cacheSecurity';

const makeStorage = (entries: Record<string, string>) => {
  const map = new Map<string, string>(Object.entries(entries));
  return {
    get length() { return map.size; },
    key: (i: number) => Array.from(map.keys())[i] ?? null,
    getItem: (k: string) => (map.has(k) ? map.get(k)! : null),
    setItem: (k: string, v: string) => { map.set(k, v); },
    removeItem: (k: string) => { map.delete(k); },
    has: (k: string) => map.has(k),
    keys: () => Array.from(map.keys()),
  };
};

describe('clearSessionData', () => {
  let local: ReturnType<typeof makeStorage>;
  let session: ReturnType<typeof makeStorage>;

  beforeEach(() => {
    local = makeStorage({
      [PENDING_TRIAL_KEY_NAME]: 'Loja antiga',
      'gestao-pro-v2': '{"mantido":true}',
      'preferencia-tema': 'escuro',
    });
    session = makeStorage({ GESTAO_PRO_IMPERSONATED_STORE: 'loja-1', outra: 'x' });
    (globalThis as any).localStorage = local;
    (globalThis as any).sessionStorage = session;
  });

  afterEach(() => {
    delete (globalThis as any).localStorage;
    delete (globalThis as any).sessionStorage;
  });

  it('não apaga a configuração da loja (modelos de produção ficam no banco)', () => {
    local.setItem('gestao-pro:custom-production-models:loja-1', '[]');
    clearSessionData();
    expect(local.has('gestao-pro:custom-production-models:loja-1')).toBe(true);
  });

  it('mantém as outras chaves do localStorage', () => {
    clearSessionData();
    expect(local.has('gestao-pro-v2')).toBe(true);
    expect(local.has('preferencia-tema')).toBe(true);
  });

  it('também remove a chave pendente do teste e a loja impersonada', () => {
    clearSessionData();
    expect(local.has(PENDING_TRIAL_KEY_NAME)).toBe(false);
    expect(session.has('GESTAO_PRO_IMPERSONATED_STORE')).toBe(false);
    expect(session.has('outra')).toBe(true);
  });

  it('não lança erro quando o storage não existe ou falha', () => {
    delete (globalThis as any).localStorage;
    expect(() => clearSessionData()).not.toThrow();
  });
});
