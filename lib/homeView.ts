import { AppView } from '../types';
import { MODULES, StoreRole } from './modules';

/**
 * Tela inicial e última tela aberta.
 *
 * A última tela salva só vale para a mesma pessoa na mesma loja (`owner`) e só se ela ainda estiver liberada.
 * Fora isso, o sistema abre na tela inicial do papel. A checagem de acesso é sempre a do canAccessView
 * (permissão do usuário e módulo da loja): aqui não há regra de permissão nova.
 */

/** Tela preferida de cada papel ao entrar. */
const PREFERRED_VIEW: Record<StoreRole, AppView> = {
  OWNER: 'DASHBOARD',
  MANAGER: 'DASHBOARD',
  SELLER: 'SALES',
  ENTREGADOR: 'DELIVERIES',
};

/** Tela preferida do papel; sem ela, a primeira liberada na ordem do menu; null = nenhuma liberada. */
export const homeViewFor = (role: StoreRole | null, canAccess: (view: AppView) => boolean): AppView | null => {
  if (!role) return null;
  const preferred = PREFERRED_VIEW[role];
  if (canAccess(preferred)) return preferred;
  return MODULES.flatMap(m => m.views).find(v => canAccess(v.view))?.view ?? null;
};

export interface ViewChoice {
  /** Usuário e loja em que a tela foi aberta. */
  owner: string | null | undefined;
  view: AppView;
  /** Veio do navegador (recarregou a página): só vale se ainda estiver liberada. */
  restored?: boolean;
}

export const resolveCurrentView = (
  choice: ViewChoice | null,
  owner: string | null | undefined,
  homeView: AppView | null | undefined,
  canAccess: (view: AppView) => boolean,
): AppView => {
  if (choice && choice.owner === owner && (!choice.restored || canAccess(choice.view))) return choice.view;
  return homeView ?? 'DASHBOARD';
};

const VIEW_KEY = 'COM_STILLO_CURRENT_VIEW';
const OWNER_KEY = 'COM_STILLO_CURRENT_VIEW_OWNER';

type ViewStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

/** Tela salva sem dono (versão antiga do sistema) é ignorada: não dá para saber de quem era. */
export const readSavedView = (storage: ViewStorage): ViewChoice | null => {
  const view = storage.getItem(VIEW_KEY);
  const owner = storage.getItem(OWNER_KEY);
  return view && owner ? { owner, view: view as AppView, restored: true } : null;
};

export const saveView = (storage: ViewStorage, owner: string | null | undefined, view: AppView): void => {
  storage.setItem(VIEW_KEY, view);
  if (owner) storage.setItem(OWNER_KEY, owner);
  else storage.removeItem(OWNER_KEY);
};

export const clearSavedView = (storage: ViewStorage): void => {
  storage.removeItem(VIEW_KEY);
  storage.removeItem(OWNER_KEY);
};
