// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

const state = vi.hoisted(() => ({
  role: 'OWNER', orders: [] as any[], deliveries: [] as any[], sales: [] as any[],
  setOrder: vi.fn(), setDelivery: vi.fn(), notify: vi.fn(),
}));

vi.mock('../contexts/StoreContext', () => ({
  useStore: () => ({ activeStore: { id: 'loja-1' }, role: state.role, isPlatformAdmin: false, isModuleEnabled: () => true }),
}));
vi.mock('../lib/supabase', () => ({ supabase: {} }));
vi.mock('../store', () => ({
  useAppStore: () => ({
    productionOrders: state.orders, deliveries: state.deliveries, sales: state.sales, transactions: [], customers: [],
    companySettings: { name: 'Loja' }, addNotification: state.notify,
    updateProductionOrderStatus: state.setOrder, updateDeliveryStatus: state.setDelivery,
  }),
}));

import { Production } from '../pages/Production';
import { Deliveries } from '../pages/Deliveries';
import { MobileProduction } from '../components/mobile/MobileProduction';
import { MobileDeliveries } from '../components/mobile/MobileDeliveries';
import { DialogHost } from '../components/UI';

const agora = new Date().toISOString();
const os = (over = {}) => ({
  id: 'os-1', customerName: 'Bia', itemName: 'Mesa da Bia', specs: 'Mesa', quantity: 1, status: 'IN_PROGRESS', date: agora,
  totalValue: 1000, downPayment: 400, ...over,
});
const entrega = (over = {}) => ({
  id: 'en-1', customerName: 'Bia', address: 'Rua A', date: agora.slice(0, 10), status: 'IN_ROUTE', productionOrderId: 'os-1', ...over,
});
const abrir = (tela: React.FC) => render(React.createElement(React.Fragment, null, React.createElement(tela), React.createElement(DialogHost)));
const clicar = (name: string | RegExp) => fireEvent.click(screen.getAllByRole('button', { name })[0]);

beforeEach(() => {
  state.role = 'OWNER';
  state.orders = [os()];
  state.deliveries = [entrega()];
  state.sales = [];
  for (const fn of [state.setOrder, state.setDelivery, state.notify]) fn.mockReset();
  state.setOrder.mockResolvedValue(true);
});
afterEach(cleanup);

describe('concluir OS manual com saldo', () => {
  const concluir = {
    card: () => { abrir(Production); clicar(/^Concluir/); clicar('Sim'); },
    detalhe: () => { abrir(Production); fireEvent.click(screen.getByText('Mesa da Bia')); clicar(/^Concluir Pedido/); clicar('Sim'); },
    celular: () => { abrir(MobileProduction); clicar(/Concluir OS/); },
  };

  it.each(Object.entries(concluir))('%s: conclui e avisa o saldo', async (_nome, acao) => {
    acao();
    expect(state.setOrder).toHaveBeenCalledWith('os-1', 'COMPLETED');
    await waitFor(() => expect(state.notify).toHaveBeenCalledWith(expect.stringContaining('saldo em aberto de R$ 600,00'), 'info'));
  });

  it.each(Object.entries(concluir))('%s: se a OS não foi salva, não avisa que concluiu', async (_nome, acao) => {
    state.setOrder.mockResolvedValue(false);
    acao();
    expect(state.setOrder).toHaveBeenCalledWith('os-1', 'COMPLETED');
    await new Promise(r => setTimeout(r, 0));
    expect(state.notify).not.toHaveBeenCalled();
  });

  it.each([['quitada', { downPayment: 1000 }], ['com venda vinculada', { saleId: 'v-1' }], ['sem valores', { totalValue: undefined, downPayment: undefined }]])(
    'OS %s conclui sem aviso', async (_nome, over) => {
      state.orders = [os(over)];
      concluir.card();
      expect(state.setOrder).toHaveBeenCalledWith('os-1', 'COMPLETED');
      await new Promise(r => setTimeout(r, 0));
      expect(state.notify).not.toHaveBeenCalled();
    });
});

describe.each([['computador', Deliveries], ['celular', MobileDeliveries]] as [string, React.FC][])('entregar OS manual com saldo (%s)', (_nome, tela) => {
  const entregar = () => clicar('Entregue');

  it('avisa o saldo e entrega ao confirmar', async () => {
    abrir(tela);
    entregar();
    expect((await screen.findByRole('alertdialog')).textContent).toContain('R$ 600,00');
    expect(state.setDelivery).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar' }));
    await waitFor(() => expect(state.setDelivery).toHaveBeenCalledWith('en-1', 'DELIVERED'));
  });

  it('OS quitada entrega direto, sem aviso', async () => {
    state.orders = [os({ downPayment: 1000 })];
    abrir(tela);
    entregar();
    await waitFor(() => expect(state.setDelivery).toHaveBeenCalledWith('en-1', 'DELIVERED'));
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });

  it('com venda vinculada vale o saldo da venda, não o da OS', async () => {
    state.orders = [os({ saleId: 'v-1' })];
    state.deliveries = [entrega({ saleId: 'v-1' })];
    state.sales = [{ id: 'v-1', total: 250 }];
    abrir(tela);
    entregar();
    expect((await screen.findByRole('alertdialog')).textContent).toContain('R$ 250,00');
  });
});

it('entregador não vê o saldo da OS manual, nem no selo nem ao confirmar a entrega', async () => {
  state.role = 'ENTREGADOR';
  abrir(MobileDeliveries);
  expect(screen.getByText('Bia')).toBeTruthy();
  expect(screen.queryByText(/Saldo em aberto/)).toBeNull();
  clicar('Entregue');
  await waitFor(() => expect(state.setDelivery).toHaveBeenCalledWith('en-1', 'DELIVERED'));
  expect(screen.queryByRole('alertdialog')).toBeNull();
  expect(document.body.textContent).not.toMatch(/saldo|600,00/i);
});
