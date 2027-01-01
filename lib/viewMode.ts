/**
 * Modo mobile x modo desktop.
 *
 * Computador = tela larga com mouse/touchpad que não é tablet (inclui notebook Windows com tela de
 * toque). Nele não existe botão "Modo Mobile" e uma escolha 'mobile' gravada antes é ignorada (a
 * pessoa não fica presa). Celular, tablet (mesmo com mouse) e janela estreita seguem como sempre:
 * a escolha gravada vale e, sem escolha, menos de 768px abre no mobile.
 */
export const DESKTOP_QUERY = '(min-width: 768px) and (pointer: fine)';

export const isTablet = (userAgent: string, maxTouchPoints: number): boolean => {
  if (/iPad|Android/i.test(userAgent)) return true;
  // iPadOS se apresenta como Macintosh, e o tablet Android em "site para computador" como Linux.
  return maxTouchPoints > 1 && /Macintosh|X11; Linux/.test(userAgent);
};

/** Única regra de "é computador": decide o modo inicial e se o botão aparece. */
export const isComputer = (): boolean =>
  !!window.matchMedia?.(DESKTOP_QUERY).matches && !isTablet(navigator.userAgent, navigator.maxTouchPoints);

/** Avisa quando a janela cruza os 768px ou o ponteiro muda (para useSyncExternalStore). */
export const subscribeComputer = (onChange: () => void): (() => void) => {
  const query = window.matchMedia?.(DESKTOP_QUERY);
  query?.addEventListener?.('change', onChange);
  return () => query?.removeEventListener?.('change', onChange);
};

export const initialMobileMode = (saved: string | null, width: number, computer: boolean): boolean => {
  if (saved === 'desktop' || computer) return false;
  if (saved === 'mobile') return true;
  return width < 768;
};
