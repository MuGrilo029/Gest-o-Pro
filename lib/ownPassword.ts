import { supabase } from './supabase';

/**
 * Troca da senha do próprio usuário (decisão do dono de 2/12: a provisória 12345678 é trocada depois,
 * nas configurações; não é obrigatória no primeiro acesso).
 */
export { ownPasswordProblem } from './ownPasswordRules';

/** Grava a nova senha da sessão atual. Lança erro com a mensagem do Supabase quando recusada. */
export const changeOwnPassword = async (next: string): Promise<void> => {
  const { error } = await supabase.auth.updateUser({ password: next });
  if (error) throw new Error(error.message || 'Não foi possível trocar a senha. Nada foi alterado.');
};
