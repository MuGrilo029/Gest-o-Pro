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

describe('encerrar teste: valor (só Personalizado, mensal)', () => {
  it('o único plano é o Personalizado, e só no mensal', () => {
    expect(cyclesFor('customizado')).toEqual(['monthly']);
  });

  it('usa o valor digitado; em branco, zero negativo ou inválido dá null (nada cobrado)', () => {
    expect(endTrialPriceCents('customizado', 'monthly', 15000)).toBe(15000);
    expect(endTrialPriceCents('customizado', 'monthly', 0)).toBe(0);
    expect(endTrialPriceCents('customizado', 'monthly', null)).toBeNull();
    expect(endTrialPriceCents('customizado', 'monthly', undefined)).toBeNull();
    expect(endTrialPriceCents('customizado', 'monthly', -1)).toBeNull();
  });

  it('texto do valor', () => {
    expect(endTrialPriceText(9900, 'monthly')).toBe('R$ 99,00/mês');
  });
});

describe('encerrar teste: chamada da RPC', () => {
  it('Personalizado manda valor, limite e módulos; anual e plano fixo são recusados antes de chamar o banco', async () => {
    const rpc = vi.fn(async () => ({ data: { store_id: 's' }, error: null }));
    const { supabase } = await import('../lib/supabase');
    (supabase as any).rpc = rpc;
    const { endTrial } = await import('../lib/adminApi');

    await endTrial({ storeId: 's', plan: 'customizado', cycle: 'monthly', custom: { monthlyCents: 0, sellerLimit: 2, modules: [] } });
    expect(rpc).toHaveBeenLastCalledWith('admin_end_trial', {
      p_store: 's', p_plan: 'customizado', p_cycle: 'monthly', p_custom_monthly_cents: 0, p_custom_seller_limit: 2, p_custom_modules: [],
    });

    await expect(endTrial({ storeId: 's', plan: 'customizado', cycle: 'yearly', custom: { monthlyCents: 1, sellerLimit: 1, modules: [] } }))
      .rejects.toThrow('só mensal');
    await expect(endTrial({ storeId: 's', plan: 'customizado', cycle: 'monthly' } as any))
      .rejects.toThrow('Informe valor, limite e módulos');
    expect(rpc).toHaveBeenCalledTimes(1);
  });
});
