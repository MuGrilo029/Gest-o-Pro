// @vitest-environment jsdom
// Venda com entrada e sem a situação do restante: vai como PENDING. Sem ela o create_sale grava o cabeçalho
// PAID e o lançamento "Restante" PENDING, e o edit_sale trava os valores (LOCKED).
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import React from 'react';
import { act, cleanup, render, waitFor } from '@testing-library/react';

const state = vi.hoisted(() => ({ rpc: [] as [string, any][], complete: null as any }));

vi.mock('../lib/supabase', () => {
  const query = () => {
    const q: any = { then: (ok: any, ko: any) => Promise.resolve({ data: [], error: null }).then(ok, ko) };
    for (const m of ['select', 'eq', 'order', 'limit', 'neq', 'or', 'in', 'is', 'ilike', 'gte', 'lte', 'range', 'not']) q[m] = () => q;
    q.single = q.maybeSingle = () => Promise.resolve({ data: null, error: null });
    return q;
  };
  const channel: any = { on: () => channel, subscribe: () => channel };
  return { supabase: {
    from: query, channel: () => channel, removeChannel: () => {},
    rpc: async (name: string, args: any) => { state.rpc.push([name, args]); return { data: {}, error: null }; },
  } };
});
const loja = { id: 'loja-1' };
vi.mock('../contexts/StoreContext', () => ({
  useStore: () => ({
    activeStore: loja, status: 'ready', role: 'OWNER', isManager: true, isPlatformAdmin: false, sellerDiscountLimit: 10,
    isModuleEnabled: () => true, canAccessView: () => true,
  }),
}));
vi.mock('../contexts/AuthContext', () => ({ useAuth: () => ({ user: { id: 'u1', email: 'dono@teste.local' }, signOut: () => {} }) }));
vi.mock('../hooks/useHideBoleto', () => ({ useHideBoleto: () => false }));
vi.mock('../hooks/useRealtimeSales', () => ({ useRealtimeSales: () => {} }));
vi.mock('../components/mobile/MobileLayout', () => ({ MobileLayout: ({ children }: any) => children }));
vi.mock('../components/mobile/MobileSalesPDV', () => ({
  MobileSalesPDV: ({ onCompleteSale }: any) => { state.complete = onCompleteSale; return null; },
}));

import { AppProvider, useAppStore } from '../store';
import { MobileApp } from '../components/mobile/MobileApp';

let store: ReturnType<typeof useAppStore>;
const Tela = () => { store = useAppStore(); return React.createElement(MobileApp, { initialTab: 'POS' }); };

const comEntrada = { paymentType: 'PARTIAL', downPayment: 80, remainingAmount: 120 };
const venda = (over: object) => ({
  id: '11111111-1111-4111-8111-111111111111', customerName: 'Bia', deliveryType: 'PICKUP', date: '2027-01-01', total: 200, discount: 0,
  paymentMethod: 'PIX', status: 'COMPLETED', ...over,
});
const pelaStore = (over: object) => store.addSale({
  ...venda(over), items: [{ productName: 'Cadeira', quantity: 2, unitPrice: 100, category: 'Geral' }],
} as any);
const peloCelular = (over: object) => state.complete({
  ...venda(over), items: [{ id: 'c1', productId: '', name: 'Cadeira', quantity: 2, unitPrice: 100, category: 'Geral' }],
});
const enviada = () => state.rpc.filter(c => c[0] === 'create_sale').map(c => c[1].p_sale);

beforeEach(async () => {
  state.rpc = [];
  state.complete = null;
  vi.spyOn(console, 'log').mockImplementation(() => {});
  render(React.createElement(AppProvider, null, React.createElement(Tela)));
  await waitFor(() => { expect(store.isInitialized).toBe(true); expect(state.complete).toBeTruthy(); });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

it.each([['store', pelaStore], ['celular', peloCelular]])('%s: entrada sem a situação do restante vai como PENDING', async (_, salvar) => {
  await act(async () => { await salvar(comEntrada); });
  expect(enviada()).toMatchObject([{ payment_type: 'PARTIAL', remaining_amount: 120, remaining_status: 'PENDING' }]);
});

it.each([['store', pelaStore], ['celular', peloCelular]])('%s: a situação escolhida na tela não muda', async (_, salvar) => {
  await act(async () => { await salvar({ ...comEntrada, remainingStatus: 'PAID' }); });
  await act(async () => { await salvar({ ...comEntrada, remainingStatus: 'PENDING' }); });
  expect(enviada().map(s => s.remaining_status)).toEqual(['PAID', 'PENDING']);
});

it.each([['store', pelaStore], ['celular', peloCelular]])('%s: venda à vista nunca vai com restante pendente', async (_, salvar) => {
  await act(async () => { await salvar({ paymentType: 'FULL' }); });
  expect(enviada()).toHaveLength(1);
  expect(enviada()[0]).toMatchObject({ payment_type: 'FULL', remaining_amount: 0 });
  expect(enviada()[0].remaining_status).not.toBe('PENDING');
});
