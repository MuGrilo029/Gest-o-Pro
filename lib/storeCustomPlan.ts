import { supabase } from './supabase';

/**
 * Valores salvos do plano Personalizado de uma loja: valor mensal (assinatura ativa do Personalizado)
 * e limite de vendedores (stores.custom_seller_limit, migração 074). Usado pela aba Plano e pela aba Equipe,
 * para as duas mostrarem o mesmo número. O admin lê as duas tabelas pelas políticas de admin da plataforma.
 */
export interface StoreCustomValues {
  /** null quando o valor ainda está "a definir" (pendente) ou não foi encontrado. */
  monthlyCents: number | null;
  /** true: o valor mensal ainda não foi definido pelo admin; nenhuma cobrança automática é gerada. */
  pending: boolean;
  sellerLimit: number | null;
}

export const fetchStoreCustomValues = async (storeId: string): Promise<StoreCustomValues> => {
  const [store, sub] = await Promise.all([
    supabase.from('stores').select('custom_seller_limit').eq('id', storeId).maybeSingle(),
    supabase.from('subscriptions').select('price_cents, price_pending')
      .eq('store_id', storeId).eq('plan_id', 'customizado').eq('status', 'active')
      .order('current_period_start', { ascending: false }).limit(1).maybeSingle(),
  ]);
  if (store.error) throw new Error('Não foi possível ler o limite de vendedores desta loja.');
  if (sub.error) throw new Error('Não foi possível ler o valor mensal desta loja.');
  const limit = (store.data as { custom_seller_limit?: unknown } | null)?.custom_seller_limit;
  const row = sub.data as { price_cents?: unknown; price_pending?: unknown } | null;
  const pending = row?.price_pending === true;
  const cents = row?.price_cents;
  return {
    sellerLimit: Number.isInteger(limit) ? (limit as number) : null,
    pending,
    monthlyCents: pending ? null : typeof cents === 'number' ? cents : cents != null && cents !== '' ? Number(cents) : null,
  };
};
