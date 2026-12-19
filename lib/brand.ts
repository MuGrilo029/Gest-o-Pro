/** Iniciais (até 2 letras) do nome da loja, usadas no logotipo do app mobile. */
export const getBrandInitials = (name: string | null | undefined, fallback = 'Gestão Pro'): string => {
  const base = (name || '').trim() || fallback;
  return base
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map(word => Array.from(word)[0])
    .join('')
    .toUpperCase();
};

// ---------------------------------------------------------------------------
// Cor da marca por loja
// ---------------------------------------------------------------------------
// A escala `wine`/`primary` do Tailwind lê as variáveis CSS --brand-50..950
// (padrão em index.css). Cada loja pode definir uma cor principal; aqui ela é
// convertida em toda a escala. Sem cor (ou cor inválida) vale a paleta padrão.

export const BRAND_SHADES = [50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950] as const;

/**
 * Cor padrão do sistema para lojas sem cor própria (sem linha `brand` em store_modules).
 * É o indigo-700 da paleta em index.css, então lojas sem cor continuam com a mesma aparência.
 */
export const DEFAULT_BRAND_COLOR = '#4f46e5';

/** Aceita #rgb ou #rrggbb; devolve #rrggbb minúsculo ou null. */
export const normalizeHex = (value: string | null | undefined): string | null => {
  const v = (value || '').trim().toLowerCase();
  const m3 = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/.exec(v);
  if (m3) return `#${m3[1]}${m3[1]}${m3[2]}${m3[2]}${m3[3]}${m3[3]}`;
  return /^#[0-9a-f]{6}$/.test(v) ? v : null;
};

const toRgb = (hex: string): [number, number, number] => {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};

const mix = (from: [number, number, number], to: [number, number, number], t: number): [number, number, number] =>
  [0, 1, 2].map(i => Math.round(from[i] + (to[i] - from[i]) * t)) as [number, number, number];

const luminance = (rgb: number[]): number => {
  const [r, g, b] = rgb.map(v => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};

const contrast = (a: number[], b: number[]): number => {
  const [x, y] = [luminance(a), luminance(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
};

/** Escurece a cor só o necessário para o texto branco ter o contraste pedido; cor já escura não muda. */
const darkEnough = (rgb: [number, number, number], ratio: number): [number, number, number] => {
  const white = [255, 255, 255];
  for (let t = 0; t < 1; t += 0.02) {
    const c = mix(rgb, [0, 0, 0], t);
    if (contrast(c, white) >= ratio) return c;
  }
  return [0, 0, 0];
};

/** A cor escolhida vira o tom 700 (botões/realces); claros misturam com branco, escuros com preto.
 * 800 a 950 são fundo de menu e botão com texto branco: numa cor clara eles escurecem mais, até dar leitura. */
export const buildBrandPalette = (hex: string): Record<number, string> | null => {
  const clean = normalizeHex(hex);
  if (!clean) return null;
  const base = toRgb(clean);
  const white: [number, number, number] = [255, 255, 255];
  const black: [number, number, number] = [0, 0, 0];
  const steps: Record<number, [number, number, number]> = {
    50: mix(base, white, 0.95),
    100: mix(base, white, 0.9),
    200: mix(base, white, 0.8),
    300: mix(base, white, 0.65),
    400: mix(base, white, 0.45),
    500: mix(base, white, 0.25),
    600: mix(base, white, 0.1),
    700: base,
    800: darkEnough(mix(base, black, 0.15), 5.5),
    900: darkEnough(mix(base, black, 0.4), 8),
    950: darkEnough(mix(base, black, 0.65), 12),
  };
  const out: Record<number, string> = {};
  for (const s of BRAND_SHADES) out[s] = steps[s].join(' ');
  return out;
};

/** Texto escuro padrão (slate-800), usado quando a cor da loja é clara demais para virar texto. */
export const DARK_TEXT = '30 41 59';

/** Cor da marca para texto em fundo claro: a própria cor quando dá leitura (4,5:1 até no tom 100); senão, o texto escuro padrão. */
export const brandInk = (hex: string): string | null => {
  const clean = normalizeHex(hex);
  const palette = buildBrandPalette(hex);
  if (!clean || !palette) return null;
  const legivel = contrast(toRgb(clean), palette[100].split(' ').map(Number)) >= 4.5;
  return legivel ? toRgb(clean).join(' ') : DARK_TEXT;
};

/** Cor da marca para fundo com texto branco (selos e filtros ativos): a própria cor ou escurecida o necessário. */
export const brandSolid = (hex: string): string | null => {
  const clean = normalizeHex(hex);
  return clean && darkEnough(toRgb(clean), 4.5).join(' ');
};

/** Aplica a cor da loja na página; null/inválida volta ao padrão. */
export const applyBrandColor = (hex: string | null | undefined): void => {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  const palette = hex ? buildBrandPalette(hex) : null;
  for (const s of BRAND_SHADES) {
    if (palette) root.style.setProperty(`--brand-${s}`, palette[s]);
    else root.style.removeProperty(`--brand-${s}`);
  }
  const ink = hex ? brandInk(hex) : null;
  if (ink) root.style.setProperty('--brand-ink', ink);
  else root.style.removeProperty('--brand-ink');
  const solid = hex ? brandSolid(hex) : null;
  if (solid) root.style.setProperty('--brand-solid', solid);
  else root.style.removeProperty('--brand-solid');
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta && palette) meta.setAttribute('content', `rgb(${palette[900]})`.replace(/ /g, ','));
};
