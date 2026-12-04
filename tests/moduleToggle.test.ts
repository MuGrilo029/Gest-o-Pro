import { describe, expect, it } from 'vitest';
import { effectiveEnabled, toggleAction } from '../lib/moduleToggle';

describe('estado efetivo do módulo (override manda, senão plano)', () => {
  it('sem override, vale o plano', () => {
    expect(effectiveEnabled({ core: false, override: null, planEnabled: true })).toBe(true);
    expect(effectiveEnabled({ core: false, override: null, planEnabled: false })).toBe(false);
  });

  it('override grant liga mesmo fora do plano; revoke desliga mesmo no plano', () => {
    expect(effectiveEnabled({ core: false, override: 'grant', planEnabled: false })).toBe(true);
    expect(effectiveEnabled({ core: false, override: 'revoke', planEnabled: true })).toBe(false);
  });

  it('essencial está sempre ligado, mesmo com override revoke', () => {
    expect(effectiveEnabled({ core: true, override: 'revoke', planEnabled: false })).toBe(true);
  });

  it('sem o plano informado, sem override, fica desligado', () => {
    expect(effectiveEnabled({ core: false, override: null })).toBe(false);
  });
});

describe('o que gravar ao trocar o toggle', () => {
  it('desligar módulo que o plano tem grava override enabled=false', () => {
    expect(toggleAction({ core: false, override: null, planEnabled: true }, false))
      .toEqual({ kind: 'set', enabled: false });
  });

  it('religar módulo igual ao plano remove o override', () => {
    expect(toggleAction({ core: false, override: 'revoke', planEnabled: true }, true))
      .toEqual({ kind: 'clear' });
  });

  it('ligar módulo que o plano não tem grava enabled=true', () => {
    expect(toggleAction({ core: false, override: null, planEnabled: false }, true))
      .toEqual({ kind: 'set', enabled: true });
  });

  it('desligar módulo que o plano não tem remove o override (volta ao plano)', () => {
    expect(toggleAction({ core: false, override: 'grant', planEnabled: false }, false))
      .toEqual({ kind: 'clear' });
  });

  it('sem o plano informado, sempre grava o override', () => {
    expect(toggleAction({ core: false, override: null }, true)).toEqual({ kind: 'set', enabled: true });
    expect(toggleAction({ core: false, override: null }, false)).toEqual({ kind: 'set', enabled: false });
  });
});
