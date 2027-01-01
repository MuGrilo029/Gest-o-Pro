import { afterEach, describe, expect, it, vi } from 'vitest';
import { initialMobileMode, isComputer, isTablet } from '../lib/viewMode';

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
});

const WINDOWS = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/140.0 Safari/537.36';
const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/18.0 Safari/605.1.15';
const IPAD = 'Mozilla/5.0 (iPad; CPU OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148';
const ANDROID = 'Mozilla/5.0 (Linux; Android 14; SM-X710) AppleWebKit/537.36 Chrome/140.0 Safari/537.36';
const LINUX = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/140.0 Safari/537.36';
const CHROMEOS = 'Mozilla/5.0 (X11; CrOS x86_64 14541.0.0) AppleWebKit/537.36 Chrome/140.0 Safari/537.36';

const aparelhos: [string, string, number, boolean][] = [
  ['iPad', IPAD, 5, true],
  ['iPadOS que se diz Macintosh', MAC, 5, true],
  ['tablet Android', ANDROID, 5, true],
  ['tablet Android em "site para computador"', LINUX, 5, true],
  ['notebook Windows com toque', WINDOWS, 10, false],
  ['Windows sem toque', WINDOWS, 0, false],
  ['Mac', MAC, 0, false],
  ['Linux sem toque', LINUX, 0, false],
  ['Chromebook com toque', CHROMEOS, 10, false],
];

describe('computador x tablet', () => {
  afterEach(() => vi.unstubAllGlobals());

  it.each(aparelhos)('%s com mouse', (_nome, userAgent, maxTouchPoints, tablet) => {
    vi.stubGlobal('window', { matchMedia: () => ({ matches: true }) });
    vi.stubGlobal('navigator', { userAgent, maxTouchPoints });
    expect(isTablet(userAgent, maxTouchPoints)).toBe(tablet);
    expect(isComputer()).toBe(!tablet);
    // tablet respeita o "mobile" gravado; computador ignora
    expect(initialMobileMode('mobile', 1180, isComputer())).toBe(tablet);
  });

  it('janela estreita ou ponteiro de toque não é computador', () => {
    vi.stubGlobal('window', { matchMedia: () => ({ matches: false }) });
    vi.stubGlobal('navigator', { userAgent: WINDOWS, maxTouchPoints: 0 });
    expect(isComputer()).toBe(false);
  });
});
