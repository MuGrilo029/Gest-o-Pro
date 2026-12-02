import { passwordProblem } from './utils';

/** Regra da troca de senha do próprio usuário (sem dependência do Supabase, testável sem ambiente). */

/** Mensagem do primeiro problema da nova senha, ou null quando pode ser enviada. */
export const ownPasswordProblem = (next: string, confirm: string): string | null => {
  if (!next) return 'Digite a nova senha.';
  const rule = passwordProblem(next);
  if (rule) return rule;
  if (next !== confirm) return 'As senhas não conferem.';
  return null;
};
