import { describe, expect, it, vi } from 'vitest';

vi.mock('../lib/supabase', () => ({ supabase: {} }));
import { canEndTrial, cyclesFor, endTrialPriceCents, endTrialPriceText } from '../lib/endTrial';
import { mapStoreRow } from '../lib/adminApi';

describe('encerrar teste: quem pode', () => {
  it('teste vigente e teste vencido podem; paga, suspensa, encerrada e excluída não', () => {
    expect(canEndTrial({ status: 'trial', storedStatus: 'trial', deletionPending: false })).toBe(true);
    expect(canEndTrial({ status: 'expired', storedStatus: 'trial', deletionPending: false })).toBe(true);
    expect(canEndTrial({ status: 'active', storedStatus: 'active', deletionPending: false })).toBe(false);
    expect(canEndTrial({ status: 'suspended', storedStatus: 'suspended', deletionPending: false })).toBe(false);
    expect(canEndTrial({ status: 'expired', storedStatus: 'expired', deletionPending: false })).toBe(false);
    expect(canEndTrial({ status: 'trial', storedStatus: 'trial', deletionPending: true })).toBe(false);
  });

  it('lê o status gravado da lista do servidor (vencido fica trial gravado)', () => {
    const row = mapStoreRow({ id: 'x', name: 'L', status: 'trial', effective_status: 'expired' });
    expect(row.status).toBe('expired');
    expect(canEndTrial(row)).toBe(true);
  });
});

describe('encerrar teste: valor', () => {
  it('mensal usa o preço do plano; anual cobra 10 mensalidades', () => {
    expect(endTrialPriceCents('crescimento', 'monthly')).toBe(9900);
    expect(endTrialPriceCents('crescimento', 'yearly')).toBe(99000);
    expect(endTrialPriceCents('inicio', 'yearly')).toBe(49000);
    expect(endTrialPriceCents('avancado', 'yearly')).toBe(199000);
  });

  it('Personalizado usa o valor digitado, só no mensal; inválido ou anual dá null', () => {
    expect(endTrialPriceCents('customizado', 'monthly', 15000)).toBe(15000);
    expect(endTrialPriceCents('customizado', 'monthly', 0)).toBe(0);
    expect(endTrialPriceCents('customizado', 'yearly', 15000)).toBeNull();
    expect(cyclesFor('customizado')).toEqual(['monthly']);
    expect(cyclesFor('inicio')).toEqual(['monthly', 'yearly']);
    expect(endTrialPriceCents('customizado', 'monthly', null)).toBeNull();
    expect(endTrialPriceCents('customizado', 'monthly', -1)).toBeNull();
  });

  it('texto do valor', () => {
    expect(endTrialPriceText(9900, 'monthly')).toBe('R$ 99,00/mês');
    expect(endTrialPriceText(99000, 'yearly')).toBe('R$ 990,00/ano (10 mensalidades, vale 12 meses)');
  });
});

describe('encerrar teste: chamada da RPC', () => {
  it('plano padrão não manda valor, limite nem módulos; Personalizado manda e só no mensal', async () => {
    const rpc = vi.fn(async () => ({ data: { store_id: 's' }, error: null }));
    const { supabase } = await import('../lib/supabase');
    (supabase as any).rpc = rpc;
    const { endTrial } = await import('../lib/adminApi');

    await endTrial({ storeId: 's', plan: 'crescimento', cycle: 'yearly' });
    expect(rpc).toHaveBeenLastCalledWith('admin_end_trial', { p_store: 's', p_plan: 'crescimento', p_cycle: 'yearly' });

    await endTrial({ storeId: 's', plan: 'customizado', cycle: 'monthly', custom: { monthlyCents: 0, sellerLimit: 2, modules: [] } });
    expect(rpc).toHaveBeenLastCalledWith('admin_end_trial', {
      p_store: 's', p_plan: 'customizado', p_cycle: 'monthly', p_custom_monthly_cents: 0, p_custom_seller_limit: 2, p_custom_modules: [],
    });

    await expect(endTrial({ storeId: 's', plan: 'customizado', cycle: 'yearly', custom: { monthlyCents: 1, sellerLimit: 1, modules: [] } }))
      .rejects.toThrow('só mensal');
    expect(rpc).toHaveBeenCalledTimes(2);
  });
});
