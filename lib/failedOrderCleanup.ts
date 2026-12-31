import type { SupabaseClient } from '@supabase/supabase-js';

export type FailedOrderStatus = 'missing' | 'exists' | 'unknown';

/**
 * Confere por id se a OS chegou ao servidor. Um erro no insert não prova que ela não foi gravada:
 * a resposta pode ter se perdido depois do commit.
 */
export const checkOrderStatus = async (client: SupabaseClient, orderId: string): Promise<FailedOrderStatus> => {
  try {
    const { data, error } = await client.from('production_orders').select('id').eq('id', orderId).maybeSingle();
    if (error) return 'unknown';
    return data ? 'exists' : 'missing';
  } catch {
    return 'unknown';
  }
};

const removeAttachments = async (client: SupabaseClient, bucket: string, paths: string[]): Promise<boolean> => {
  try {
    const { data, error } = await client.storage.from(bucket).remove(paths);
    if (error) throw error;
    // Sem permissão de excluir, o Storage responde sem erro e com a lista vazia.
    return (data?.length ?? 0) === paths.length;
  } catch (err) {
    console.error('Erro ao remover anexos órfãos:', err);
    return false;
  }
};

/**
 * Trata a falha ao criar uma OS com anexos. Só apaga os anexos quando a OS comprovadamente não existe.
 * `submittedOrderId` é null quando a falha veio antes do envio da OS (ex.: no upload).
 */
export const handleFailedOrder = async (
  client: SupabaseClient,
  bucket: string,
  submittedOrderId: string | null,
  attachments: string[]
): Promise<{ status: FailedOrderStatus; message: string }> => {
  const status = submittedOrderId ? await checkOrderStatus(client, submittedOrderId) : 'missing';
  if (status === 'exists') {
    return { status, message: 'A conexão falhou, mas a ordem foi registrada. Não é preciso criar de novo.' };
  }
  if (status === 'unknown') {
    const kept = attachments.length > 0 ? ' Os anexos enviados foram mantidos.' : '';
    return {
      status,
      message: `Não foi possível confirmar se a ordem foi registrada.${kept} Atualize a lista e confira antes de tentar de novo.`,
    };
  }
  const base = 'Erro ao criar a ordem. Tente novamente.';
  if (attachments.length === 0) return { status, message: base };
  const removed = await removeAttachments(client, bucket, attachments);
  return {
    status,
    message: removed
      ? `${base} Os anexos enviados foram removidos.`
      : `${base} Atenção: os anexos já enviados podem ter ficado órfãos no armazenamento.`,
  };
};
