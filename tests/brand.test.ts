import { describe, it, expect } from 'vitest';
import { normalizeHex, buildBrandPalette, brandInk, brandSolid, DARK_TEXT, DEFAULT_BRAND_COLOR } from '../lib/brand';

describe('cor da marca', () => {
  it('normaliza hex válido e recusa inválido', () => {
    expect(normalizeHex('#ABC')).toBe('#aabbcc');
    expect(normalizeHex(' #1a2b3c ')).toBe('#1a2b3c');
    expect(normalizeHex('azul')).toBeNull();
    expect(normalizeHex('#12345')).toBeNull();
    expect(normalizeHex(null)).toBeNull();
  });

  it('gera a escala completa com 700 igual à cor escolhida', () => {
    const p = buildBrandPalette('#0a6cff')!;
    expect(Object.keys(p)).toHaveLength(11);
    expect(p[700]).toBe('10 108 255');
    const lum = (s: string) => s.split(' ').map(Number).reduce((a, b) => a + b, 0);
    expect(lum(p[50])).toBeGreaterThan(lum(p[500]));
    expect(lum(p[500])).toBeGreaterThan(lum(p[900]));
    expect(lum(p[900])).toBeGreaterThan(lum(p[950]));
  });

  it('texto da marca: mantém a cor quando já dá leitura e volta ao escuro padrão quando é clara', () => {
    const lum = (s: string) => {
      const [r, g, b] = s.split(' ').map(v => { const c = Number(v) / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    expect(brandInk(DEFAULT_BRAND_COLOR)).toBe('79 70 229');
    expect(brandInk('#7f1d1d')).toBe('127 29 29');
    expect(brandInk('#fde047')).toBe(DARK_TEXT);
    const razao = (a: string, b: string) => (Math.max(lum(a), lum(b)) + 0.05) / (Math.min(lum(a), lum(b)) + 0.05);
    for (const cor of ['#fde047', '#f59e0b', '#22c55e', '#38bdf8', '#f9a8d4', '#ffffff', '#4f46e5', '#0a6cff', '#000000']) {
      const p = buildBrandPalette(cor)!;
      for (const fundo of [p[50], p[100], '255 255 255']) expect(razao(fundo, brandInk(cor)!), cor).toBeGreaterThanOrEqual(4.5);
      expect(razao('255 255 255', brandSolid(cor)!), cor).toBeGreaterThanOrEqual(4.45);
      for (const tom of [800, 900, 950]) expect(razao('255 255 255', p[tom]), `${cor} ${tom}`).toBeGreaterThanOrEqual(5.4);
    }
    // Cor que já é escura não muda de tom.
    expect(buildBrandPalette(DEFAULT_BRAND_COLOR)![900]).toBe('47 42 137');
  });

  it('devolve null para cor inválida', () => {
    expect(brandInk('xyz')).toBeNull();
    expect(buildBrandPalette('xyz')).toBeNull();
  });

  it('cor padrão do sistema é válida e igual ao indigo-700 do index.css', () => {
    expect(normalizeHex(DEFAULT_BRAND_COLOR)).toBe(DEFAULT_BRAND_COLOR);
    expect(buildBrandPalette(DEFAULT_BRAND_COLOR)![700]).toBe('79 70 229');
  });
});
