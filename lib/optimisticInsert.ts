import { PostgrestError } from '@supabase/supabase-js';

/**
 * Executa o insert de um item já exibido na tela. Se o servidor recusar ou a chamada lançar exceção
 * (ex.: queda de rede), desfaz o item local e devolve o erro em vez de propagar a exceção.
 */
export const insertOrRollback = async (
  insert: () => PromiseLike<{ error: PostgrestError | null }>,
  rollback: () => void
): Promise<{ error: PostgrestError | null }> => {
  let error: PostgrestError | null;
  try {
    ({ error } = await insert());
  } catch (err) {
    error = new PostgrestError({
      message: err instanceof Error ? err.message : String(err),
      details: '',
      hint: '',
      code: '',
    });
  }
  if (error) rollback();
  return { error };
};
