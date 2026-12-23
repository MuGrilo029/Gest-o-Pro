import { useSyncExternalStore } from 'react';

/**
 * Avisos rápidos (canto da tela). Ficam fora do estado do sistema para que mostrar ou fechar
 * um aviso redesenhe só o aviso, e não a tela aberta inteira.
 */
export interface Toast {
  id: string;
  message: string;
  type: 'success' | 'error' | 'info';
}

/** Erro fica mais tempo: precisa dar para ler. */
export const TOAST_MS = { success: 3000, info: 3000, error: 6000 } as const;

let toasts: Toast[] = [];
let sequence = 0;
const listeners = new Set<() => void>();
const set = (next: Toast[]) => {
  toasts = next;
  listeners.forEach(l => l());
};

export const getToasts = () => toasts;

export const subscribeToasts = (listener: () => void) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};

export const removeToast = (id: string) => {
  if (toasts.some(t => t.id === id)) set(toasts.filter(t => t.id !== id));
};

const plain = (message: string) => message.trim().replace(/[.!]+$/, '');

export const addToast = (message: string, type: Toast['type']) => {
  sequence += 1;
  const id = `toast-${sequence}`;
  // O mesmo aviso repetido em seguida não empilha (nem quando só muda a pontuação do fim).
  set([...toasts.filter(t => plain(t.message) !== plain(message) || t.type !== type), { id, message, type }]);
  setTimeout(() => removeToast(id), TOAST_MS[type]);
};

export const useToasts = () => useSyncExternalStore(subscribeToasts, getToasts);
