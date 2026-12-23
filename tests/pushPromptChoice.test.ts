import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  isPushPromptAnswered,
  savePushPromptChoiceLocal,
  clearPushPromptChoiceLocal,
} from '../lib/pushPromptChoice';

function memoryStorage() {
  const data = new Map<string, string>();
  return {
    getItem: (k: string) => (data.has(k) ? data.get(k)! : null),
    setItem: (k: string, v: string) => void data.set(k, String(v)),
    removeItem: (k: string) => void data.delete(k),
  };
}

describe('pushPromptChoice', () => {
  beforeEach(() => vi.stubGlobal('localStorage', memoryStorage()));
  afterEach(() => vi.unstubAllGlobals());

  it('aviso não respondido aparece (sem escolha no navegador nem no perfil)', () => {
    expect(isPushPromptAnswered('u1', undefined)).toBe(false);
  });

  it('"Agora não" guardado no navegador esconde o aviso', () => {
    savePushPromptChoiceLocal('u1', 'agora-nao');
    expect(isPushPromptAnswered('u1', undefined)).toBe(true);
  });

  it('escolha é por pessoa: outra conta no mesmo navegador ainda vê o aviso', () => {
    savePushPromptChoiceLocal('u1', 'ativado');
    expect(isPushPromptAnswered('u2', undefined)).toBe(false);
  });

  it('escolha salva no perfil vale em outro aparelho', () => {
    expect(isPushPromptAnswered('u1', 'agora-nao')).toBe(true);
    expect(isPushPromptAnswered('u1', 'ativado')).toBe(true);
  });

  it('valor desconhecido no perfil não esconde o aviso', () => {
    expect(isPushPromptAnswered('u1', 'talvez')).toBe(false);
  });

  it('limpar a escolha faz o aviso voltar', () => {
    savePushPromptChoiceLocal('u1', 'agora-nao');
    clearPushPromptChoiceLocal('u1');
    expect(isPushPromptAnswered('u1', undefined)).toBe(false);
  });

  it('sem armazenamento disponível não quebra (aviso pode voltar)', () => {
    vi.stubGlobal('localStorage', {
      getItem: () => { throw new Error('bloqueado'); },
      setItem: () => { throw new Error('bloqueado'); },
      removeItem: () => { throw new Error('bloqueado'); },
    });
    expect(() => savePushPromptChoiceLocal('u1', 'agora-nao')).not.toThrow();
    expect(isPushPromptAnswered('u1', undefined)).toBe(false);
    expect(() => clearPushPromptChoiceLocal('u1')).not.toThrow();
  });
});
