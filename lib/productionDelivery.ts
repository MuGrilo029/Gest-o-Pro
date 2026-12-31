import { supabase } from './supabase';
import type { Delivery } from '../types';

type DbError = { code?: string; message: string };
type Result<T> = { data: T | null; error: DbError | null };

export const deliveryFromRow = (d: any): Delivery => ({
  id: d.id, customerName: d.customer_name, address: d.address, date: d.date, scheduledTime: d.scheduled_time, status: d.status, saleId: d.sale_id, productionOrderId: d.production_order_id, notes: d.notes, origin: d.origin
});

export const deliveryToRow = (d: Delivery) => ({
  id: d.id,
  customer_name: d.customerName,
  address: d.address,
  date: d.date,
  scheduled_time: d.scheduledTime,
  status: d.status,
  sale_id: d.saleId,
  production_order_id: d.productionOrderId,
  notes: d.notes,
  origin: d.origin
});

/** Queda de rede pode virar exceção: aqui tudo volta como { error }. */
const run = async (query: () => PromiseLike<{ data: any; error: DbError | null }>): Promise<Result<any[]>> => {
  try {
    const { data, error } = await query();
    return error ? { data: null, error } : { data: data || [], error: null };
  } catch (err) {
    return { data: null, error: { message: err instanceof Error ? err.message : String(err) } };
  }
};

/** O RLS bloqueia UPDATE sem devolver erro, só com zero linhas. Por isso confere a linha alterada. */
export const saveOrderStatus = async (orderId: string, status: string): Promise<DbError | null> => {
  const { data, error } = await run(() => supabase.from('production_orders').update({ status }).eq('id', orderId).select('id'));
  if (error) return error;
  return data.length ? null : { code: '42501', message: 'Nenhuma OS alterada' };
};

/** Etapa da OS no banco; null = a OS não existe mais. */
export const readOrderStatus = async (orderId: string): Promise<Result<{ status: string | null }>> => {
  const { data, error } = await run(() => supabase.from('production_orders').select('status').eq('id', orderId));
  return error ? { data: null, error } : { data: { status: data[0]?.status ?? null }, error: null };
};

const findDelivery = (orderId: string) =>
  run(() => supabase.from('deliveries').select('*').eq('production_order_id', orderId).limit(1));

/**
 * Garante uma entrega para a OS. Se o banco já tem uma (venda, outro aparelho), usa a existente.
 * A entrega criada aqui tem o mesmo id da OS: a chave primária recusa a segunda gravação simultânea.
 */
export const ensureOrderDelivery = async (delivery: Delivery & { productionOrderId: string }): Promise<Result<{ delivery: Delivery; created: boolean }>> => {
  const found = await findDelivery(delivery.productionOrderId);
  if (found.error) return { data: null, error: found.error };
  if (found.data.length) return { data: { delivery: deliveryFromRow(found.data[0]), created: false }, error: null };

  const { error } = await run(() => supabase.from('deliveries').insert(deliveryToRow(delivery)));
  if (!error) return { data: { delivery, created: true }, error: null };
  if (error.code === '23505') {
    const again = await findDelivery(delivery.productionOrderId);
    if (again.data?.length) return { data: { delivery: deliveryFromRow(again.data[0]), created: false }, error: null };
  }
  return { data: null, error };
};

/**
 * Apaga a entrega criada ao concluir a OS, só se ainda estiver PENDING. A entrega do create_sale tem outro id
 * e não é apagada: ela existe desde a venda, com a data combinada.
 * `left` = a entrega que continua no banco: já saiu de PENDING, ou o RLS impediu (só dono e gerente apagam, e
 * o bloqueio não devolve erro). null = o banco confirmou que ela não existe mais.
 */
export const removePendingOrderDelivery = async (orderId: string): Promise<Result<{ left: Delivery | null }>> => {
  const removed = await run(() => supabase.from('deliveries').delete().eq('id', orderId).eq('status', 'PENDING').select('id'));
  if (removed.error) return { data: null, error: removed.error };
  if (removed.data.length) return { data: { left: null }, error: null };
  const left = await run(() => supabase.from('deliveries').select('*').eq('id', orderId));
  if (left.error) return { data: null, error: left.error };
  return { data: { left: left.data.length ? deliveryFromRow(left.data[0]) : null }, error: null };
};
