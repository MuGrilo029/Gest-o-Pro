// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

const state = vi.hoisted(() => ({ custom: true, orders: [] as any[], addOrder: vi.fn(), upload: vi.fn(), notify: vi.fn() }));

vi.mock('../contexts/StoreContext', () => ({
  useStore: () => ({
    activeStore: { id: 'loja-1' }, role: 'owner', isPlatformAdmin: false,
    isModuleEnabled: (m: string) => (m === 'custom_production' ? state.custom : true),
  }),
}));
vi.mock('../lib/supabase', () => ({
  supabase: {
    storage: {
      from: () => ({
        upload: state.upload,
        createSignedUrl: async (ref: string) => ({ data: { signedUrl: `https://assinada/${ref}` }, error: null }),
      }),
    },
  },
}));
vi.mock('../lib/customProductionModels', async importOriginal => ({
  ...(await importOriginal<typeof import('../lib/customProductionModels')>()),
  loadCustomProductionModels: async () => [],
}));
vi.mock('../store', () => ({
  useAppStore: () => ({
    productionOrders: state.orders, deliveries: [], customers: [], companySettings: { name: 'Loja' },
    addProductionOrder: state.addOrder, addNotification: state.notify, addCustomer: vi.fn(), refreshData: vi.fn(),
    updateProductionOrderStatus: vi.fn(), deleteProductionOrder: vi.fn(),
  }),
}));

import { Production } from '../pages/Production';

const modelo = {
  id: 'm1', name: 'Mesa', description: '', version: 2, status: 'PUBLICADO',
  blocks: [{ id: 'b1', name: 'Briefing', categories: [{ id: 'c1', name: 'Medidas', checklist: [], fields: [{ id: 'f1', label: 'Acabamento', type: 'text' }] }] }],
};
const hoje = new Date().toISOString();
const padrao = { id: 'aaaa-1', customerName: 'Ana', itemName: 'Sofá padrão', specs: 'Trocar tecido', quantity: 1, status: 'PENDING', date: hoje };
const sobMedida = {
  id: 'bbbb-2', customerName: 'Bia', itemName: 'Mesa da Bia', quantity: 1, status: 'PENDING', date: hoje,
  deadline: '2099-01-10', totalValue: 1000, downPayment: 400, attachments: ['loja-1/foto.png'],
  specs: JSON.stringify({ custom: true, modelId: 'm1', modelName: 'Mesa', modelVersion: 2, modelSnapshot: modelo, answers: { f1: 'Fosco' }, observations: 'Cuidado na quina' }),
};

beforeEach(() => {
  state.custom = true;
  state.orders = [padrao, sobMedida];
  state.addOrder.mockReset().mockResolvedValue({ error: null });
  state.upload.mockReset().mockResolvedValue({ error: null });
  state.notify.mockReset();
});
afterEach(cleanup);

describe('Produção com um quadro só', () => {
  it.each([true, false])('não tem abas "OS padrão" x "Sob medida" (módulo ligado: %s)', enabled => {
    state.custom = enabled;
    render(React.createElement(Production));
    expect(screen.queryAllByRole('tab')).toHaveLength(0);
    expect(screen.queryByText('OS padrão')).toBeNull();
    expect(screen.queryByText('Sob medida')).toBeNull();
    for (const coluna of ['A Fazer', 'Em Produção', 'Concluídos']) expect(screen.getByRole('heading', { name: coluna })).toBeTruthy();
  });

  it('módulo ligado: OS sob medida e padrão ficam no mesmo quadro, sem JSON cru', () => {
    const { container } = render(React.createElement(Production));
    expect(screen.getByText('Sofá padrão')).toBeTruthy();
    expect(screen.getByText('Mesa da Bia')).toBeTruthy();
    expect(screen.getByText('Mesa v2')).toBeTruthy();
    expect(container.textContent).not.toContain('modelSnapshot');
  });

  it('módulo desligado: a OS sob medida continua escondida', () => {
    state.custom = false;
    render(React.createElement(Production));
    expect(screen.getByText('Sofá padrão')).toBeTruthy();
    expect(screen.queryByText('Mesa da Bia')).toBeNull();
  });

  it('a OS completa mostra modelo, respostas, valores, observações e anexo', async () => {
    const { container } = render(React.createElement(Production));
    fireEvent.click(screen.getByText('Mesa da Bia'));
    expect(screen.getByText('Mesa v2')).toBeTruthy();
    expect(container.textContent).toContain('Fosco');
    expect(container.textContent).toContain('Cuidado na quina');
    expect(container.textContent).toMatch(/Saldo:.*600/);
    expect(((await screen.findByRole('link', { name: 'Anexo 1' })) as HTMLAnchorElement).href).toBe('https://assinada/loja-1/foto.png');
    expect(container.textContent).not.toContain('modelSnapshot');
  });

  it('desligar o módulo fecha a OS sob medida aberta e volta ao quadro', () => {
    const { rerender } = render(React.createElement(Production));
    const aberta = () => screen.queryByRole('button', { name: /voltar para o quadro/i });
    fireEvent.click(screen.getByText('Mesa da Bia'));
    expect(aberta()).toBeTruthy();
    state.custom = false;
    rerender(React.createElement(Production));
    expect(aberta()).toBeNull();
    expect(screen.queryByText('Mesa da Bia')).toBeNull();
    fireEvent.click(screen.getByText('Sofá padrão'));
    expect(aberta()).toBeTruthy();
  });

  it('com a OS padrão aberta, desligar o módulo não fecha a tela', () => {
    const { rerender } = render(React.createElement(Production));
    fireEvent.click(screen.getByText('Sofá padrão'));
    state.custom = false;
    rerender(React.createElement(Production));
    expect(screen.getByRole('button', { name: /voltar para o quadro/i })).toBeTruthy();
  });
});

describe('Nova Produção', () => {
  const abrir = () => {
    render(React.createElement(Production));
    fireEvent.click(screen.getByRole('button', { name: /nova produção/i }));
    const dialog = within(screen.getByRole('dialog'));
    const campo = (label: string | RegExp, value: string) => fireEvent.change(dialog.getByLabelText(label), { target: { value } });
    campo('Cliente Selecionado *', 'Ana');
    campo('Item / Modelo *', 'Mesa');
    campo('Prazo de entrega *', '2099-01-10');
    return { dialog, campo };
  };

  it('módulo ligado: grava total, sinal e anexo', async () => {
    const { dialog, campo } = abrir();
    campo('Valor total (R$)', '1000');
    campo('Sinal recebido (R$)', '400');
    fireEvent.change(dialog.getByLabelText(/^Anexos/), { target: { files: [new File(['x'], 'foto.png', { type: 'image/png' })] } });
    fireEvent.click(dialog.getByRole('button', { name: 'Criar Ordem de Produção' }));
    await waitFor(() => expect(state.addOrder).toHaveBeenCalledTimes(1));
    const order = state.addOrder.mock.calls[0][0];
    expect(order).toMatchObject({ totalValue: 1000, downPayment: 400 });
    expect(order.attachments).toEqual([expect.stringMatching(/^loja-1\/.+-foto\.png$/)]);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('módulo desligado: sem campos de valor e anexo, e nada disso vai no envio', async () => {
    state.custom = false;
    const { dialog } = abrir();
    expect(dialog.queryByLabelText('Valor total (R$)')).toBeNull();
    expect(dialog.queryByLabelText(/^Anexos/)).toBeNull();
    fireEvent.click(dialog.getByRole('button', { name: 'Criar Ordem de Produção' }));
    await waitFor(() => expect(state.addOrder).toHaveBeenCalledTimes(1));
    const order = state.addOrder.mock.calls[0][0];
    for (const key of ['totalValue', 'downPayment', 'attachments']) expect(order).not.toHaveProperty(key);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });
});
