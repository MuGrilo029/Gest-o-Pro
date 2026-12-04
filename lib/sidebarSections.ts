/**
 * Seções da barra lateral: abertas por padrão. Guardamos só as que o usuário fechou,
 * por usuário, para que a preferência sobreviva ao recarregar a página.
 */

const KEY_PREFIX = 'gestaoPro.sidebar.fechadas:';

export const sidebarClosedKey = (userId: string) => `${KEY_PREFIX}${userId}`;

type ReadableStorage = Pick<Storage, 'getItem'>;
type WritableStorage = Pick<Storage, 'setItem'>;

/** Lê as seções fechadas do usuário. Sem usuário, storage ou dado válido, devolve []. */
export function readClosedSections(storage: ReadableStorage | null | undefined, userId: string | null | undefined): string[] {
  if (!storage || !userId) return [];
  try {
    const raw = storage.getItem(sidebarClosedKey(userId));
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item): item is string => typeof item === 'string');
  } catch {
    return [];
  }
}

/** Grava as seções fechadas do usuário. Falha de storage (cheio ou bloqueado) é ignorada. */
export function writeClosedSections(storage: WritableStorage | null | undefined, userId: string | null | undefined, closed: string[]): void {
  if (!storage || !userId) return;
  try {
    storage.setItem(sidebarClosedKey(userId), JSON.stringify([...new Set(closed)]));
  } catch {
    // Sem persistência: a seção volta a abrir no próximo carregamento.
  }
}

/** Abre a seção se estiver fechada, fecha se estiver aberta. Não muta o array recebido. */
export function toggleClosed(closed: string[], section: string): string[] {
  return closed.includes(section) ? closed.filter(s => s !== section) : [...closed, section];
}
