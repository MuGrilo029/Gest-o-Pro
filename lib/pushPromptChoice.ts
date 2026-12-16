/**
 * Escolha da pessoa sobre o aviso "Receber notificações no dispositivo?".
 * - "agora-nao": clicou em "Agora não" ou fechou o aviso. Não volta nesse navegador nem em outros aparelhos.
 * - "ativado": ativou as notificações. O aviso também não volta.
 * Fica guardada no navegador (por pessoa) e no perfil (user_metadata), para valer em outros aparelhos.
 * Para ativar de novo depois, a pessoa usa o botão de Configurações (não depende desta escolha).
 */
export type PushPromptChoice = 'agora-nao' | 'ativado';

export const PUSH_PROMPT_META_KEY = 'push_prompt_resposta';

const storageKey = (userId: string) => `gp_push_prompt_resposta:${userId}`;

const isChoice = (v: unknown): v is PushPromptChoice => v === 'agora-nao' || v === 'ativado';

/** true se a pessoa já respondeu o aviso (no navegador ou no perfil). */
export const isPushPromptAnswered = (userId: string, metaValue: unknown): boolean => {
  if (isChoice(metaValue)) return true;
  try {
    return isChoice(localStorage.getItem(storageKey(userId)));
  } catch {
    return false;
  }
};

export const savePushPromptChoiceLocal = (userId: string, choice: PushPromptChoice): void => {
  try {
    localStorage.setItem(storageKey(userId), choice);
  } catch {
    // Navegador sem armazenamento: o aviso pode voltar, mas nada quebra.
  }
};

/** Apaga a escolha guardada no navegador. */
export const clearPushPromptChoiceLocal = (userId: string): void => {
  try {
    localStorage.removeItem(storageKey(userId));
  } catch {
    // ignora
  }
};
