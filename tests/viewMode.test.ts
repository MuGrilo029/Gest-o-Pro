import { readFileSync } from 'fs';
import { describe, expect, it } from 'vitest';
import { DESKTOP_QUERY, initialMobileMode } from '../lib/viewMode';

describe('initialMobileMode', () => {
  it('computador: nunca abre no mobile, mesmo com "mobile" gravado', () => {
    expect(initialMobileMode('mobile', 1366, true)).toBe(false);
    expect(initialMobileMode(null, 1366, true)).toBe(false);
    expect(initialMobileMode('desktop', 1366, true)).toBe(false);
  });

  it('celular: abre no mobile, e respeita quem escolheu a versão desktop', () => {
    expect(initialMobileMode(null, 390, false)).toBe(true);
    expect(initialMobileMode('mobile', 390, false)).toBe(true);
    expect(initialMobileMode('desktop', 390, false)).toBe(false);
  });

  it('tela larga de toque (tablet, celular deitado): segue a escolha gravada', () => {
    expect(initialMobileMode('mobile', 844, false)).toBe(true);
    expect(initialMobileMode(null, 844, false)).toBe(false);
  });

  it('o botão "Modo Mobile" some pela mesma regra de computador', () => {
    const variant = `[@media${DESKTOP_QUERY.replace(/: /g, ':').replace(/ and /g, '_and_')}]:hidden`;
    expect(readFileSync('App.tsx', 'utf8')).toContain(variant);
  });
});
