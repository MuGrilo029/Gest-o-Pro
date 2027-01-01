/**
 * Modo mobile x modo desktop.
 *
 * Computador = tela larga com mouse/touchpad. Nele não existe botão "Modo Mobile" e uma escolha
 * 'mobile' gravada antes é ignorada (a pessoa não fica presa). Celular, tablet e janela estreita
 * seguem como sempre: a escolha gravada vale e, sem escolha, menos de 768px abre no mobile.
 */
export const DESKTOP_QUERY = '(min-width: 768px) and (pointer: fine)';

export const initialMobileMode = (saved: string | null, width: number, isDesktop: boolean): boolean => {
  if (saved === 'desktop' || isDesktop) return false;
  if (saved === 'mobile') return true;
  return width < 768;
};
