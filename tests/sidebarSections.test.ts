import { describe, it, expect } from 'vitest';
import { readClosedSections, writeClosedSections, toggleClosed, sidebarClosedKey } from '../lib/sidebarSections';

const memoryStorage = (initial: Record<string, string> = {}) => {
  const data = { ...initial };
  return {
    data,
    getItem: (k: string) => (k in data ? data[k] : null),
    setItem: (k: string, v: string) => { data[k] = v; },
  };
};

describe('seções da barra lateral', () => {
  it('sem nada gravado, nenhuma seção está fechada (todas abertas)', () => {
    expect(readClosedSections(memoryStorage(), 'u1')).toEqual([]);
  });

  it('lê as seções fechadas do usuário certo', () => {
    const s = memoryStorage({ [sidebarClosedKey('u1')]: JSON.stringify(['financeiro']) });
    expect(readClosedSections(s, 'u1')).toEqual(['financeiro']);
    expect(readClosedSections(s, 'u2')).toEqual([]);
  });

  it('dado corrompido ou de outro formato volta para []', () => {
    expect(readClosedSections(memoryStorage({ [sidebarClosedKey('u1')]: '{não é json' }), 'u1')).toEqual([]);
    expect(readClosedSections(memoryStorage({ [sidebarClosedKey('u1')]: '{"a":1}' }), 'u1')).toEqual([]);
    expect(readClosedSections(memoryStorage({ [sidebarClosedKey('u1')]: '["geral", 3, null]' }), 'u1')).toEqual(['geral']);
  });

  it('sem usuário ou sem storage, não lê nem grava', () => {
    expect(readClosedSections(memoryStorage({ [sidebarClosedKey('u1')]: '["geral"]' }), null)).toEqual([]);
    expect(readClosedSections(null, 'u1')).toEqual([]);
    const s = memoryStorage();
    writeClosedSections(s, undefined, ['geral']);
    writeClosedSections(null, 'u1', ['geral']);
    expect(Object.keys(s.data)).toEqual([]);
  });

  it('grava por usuário, sem duplicar', () => {
    const s = memoryStorage();
    writeClosedSections(s, 'u1', ['financeiro', 'financeiro', 'sistema']);
    expect(JSON.parse(s.data[sidebarClosedKey('u1')])).toEqual(['financeiro', 'sistema']);
    expect(s.data[sidebarClosedKey('u2')]).toBeUndefined();
  });

  it('falha de storage é ignorada', () => {
    const cheio = { setItem: () => { throw new Error('QuotaExceeded'); } };
    expect(() => writeClosedSections(cheio, 'u1', ['geral'])).not.toThrow();
  });

  it('toggleClosed abre o que está fechado e fecha o que está aberto, sem mutar o original', () => {
    const original = ['financeiro'];
    expect(toggleClosed(original, 'comercial')).toEqual(['financeiro', 'comercial']);
    expect(toggleClosed(original, 'financeiro')).toEqual([]);
    expect(original).toEqual(['financeiro']);
  });

  it('fechar, recarregar (reler) e reabrir se comportam como esperado', () => {
    const s = memoryStorage();
    let closed = toggleClosed(readClosedSections(s, 'u1'), 'financeiro');
    writeClosedSections(s, 'u1', closed);
    expect(readClosedSections(s, 'u1')).toEqual(['financeiro']);
    closed = toggleClosed(readClosedSections(s, 'u1'), 'financeiro');
    writeClosedSections(s, 'u1', closed);
    expect(readClosedSections(s, 'u1')).toEqual([]);
  });
});
