// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

const state = vi.hoisted(() => ({ custom: true, addSale: vi.fn(), load: vi.fn() }));

vi.mock('../contexts/StoreContext', () => ({
  useStore: () => ({
    activeStore: { id: 'loja-1' }, role: 'owner', isPlatformAdmin: false, sellerDiscountLimit: 100,
    isModuleEnabled: (m: string) => (m === 'custom_production' ? state.custom : true),
  }),
}));
vi.mock('../lib/supabase', () => ({ supabase: {} }));
vi.mock('../hooks/useHideBoleto', () => ({ useHideBoleto: () => false }));
vi.mock('../lib/customProductionModels', async importOriginal => ({
  ...(await importOriginal<typeof import('../lib/customProductionModels')>()),
  loadCustomProductionModels: state.load,
}));
// Referências estáveis: os efeitos da tela dependem destas listas.
const store = vi.hoisted(() => ({
  products: [], customers: [], categories: [], sales: [], cardFees: [], companySettings: { name: 'Loja' },
  currentView: 'SALES', editingSaleId: null, pendingSale: null,
  setEditingSaleId: () => {}, setPendingSale: () => {}, addCustomer: () => {}, updateSale: () => {},
  linkQuoteToSale: () => {}, addNotification: () => {}, navigateTo: () => {},
}));
vi.mock('../store', () => ({ useAppStore: () => ({ ...store, addSale: state.addSale }) }));

import { Sales } from '../pages/Sales';

const modelo = (over = {}) => ({
  id: 'm1', name: 'Mesa', description: '', version: 2, status: 'PUBLICADO',
  blocks: [{ id: 'b1', name: 'Briefing', categories: [{ id: 'c1', name: 'Medidas', checklist: [], fields: [{ id: 'f1', label: 'Acabamento', type: 'text' }] }] }],
  ...over,
});
const botao = (name: string | RegExp) => screen.getByRole('button', { name });
const preencher = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const abrirAvulso = () => {
  render(React.createElement(Sales));
  fireEvent.click(botao('Adicionar item avulso'));
};
const finalizar = async () => {
  fireEvent.click(botao('Adicionar ao Carrinho'));
  fireEvent.click(botao(/^continuar$/i));
  // O avulso não é da categoria Serviços: a configuração não é pedida de novo.
  expect(screen.queryByText('Configuração de Serviço')).toBeNull();
  fireEvent.click(botao(/revis/i));
  fireEvent.click(botao(/finalizar|confirmar/i));
  await waitFor(() => expect(state.addSale).toHaveBeenCalledTimes(1));
  return state.addSale.mock.calls[0][0].items[0];
};

beforeEach(() => {
  state.custom = true;
  state.addSale.mockReset().mockResolvedValue(true);
  state.load.mockReset().mockResolvedValue([modelo(), modelo({ id: 'm2', name: 'Rascunho X', status: 'RASCUNHO' })]);
});
afterEach(cleanup);

describe('item avulso com modelo da loja', () => {
  it('módulo ligado: só modelos publicados, e o item vai na venda com o snapshot', async () => {
    abrirAvulso();
    fireEvent.click(botao('Escolher modelo'));
    fireEvent.click(await screen.findByRole('button', { name: /^Mesa/ }));
    expect(screen.queryByText('Rascunho X')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Terceirizado' })).toBeNull();
    fireEvent.click(botao('Confirmar Configuração'));

    expect((screen.getByLabelText('Descrição do Item / Serviço *') as HTMLInputElement).value).toBe('Mesa');
    expect(screen.getByText('Mesa v2')).toBeTruthy();
    preencher('Valor Unitário (R$) *', '500');

    const item = await finalizar();
    expect(item).toMatchObject({ productName: 'Mesa', unitPrice: 500, serviceType: 'INTERNAL' });
    expect(item.productId).toBeUndefined();
    expect(JSON.parse(item.serviceSpecs)).toMatchObject({
      custom: true, modelId: 'm1', modelName: 'Mesa', modelVersion: 2, modelSnapshot: { id: 'm1', version: 2 },
    });
  });

  it('módulo ligado: o modelo é opcional e pode ser removido', async () => {
    abrirAvulso();
    fireEvent.click(botao('Escolher modelo'));
    fireEvent.click(await screen.findByRole('button', { name: /^Mesa/ }));
    fireEvent.click(botao('Confirmar Configuração'));
    fireEvent.click(botao('Remover modelo'));
    preencher('Valor Unitário (R$) *', '50');
    const item = await finalizar();
    expect(item.serviceType).toBeUndefined();
    expect(item.serviceSpecs).toBeUndefined();
  });

  it.each(['Cancelar', 'Fechar'])('%s descarta o modelo: o próximo avulso não gera OS', async sair => {
    abrirAvulso();
    fireEvent.click(botao('Escolher modelo'));
    fireEvent.click(await screen.findByRole('button', { name: /^Mesa/ }));
    fireEvent.click(botao('Confirmar Configuração'));
    expect(screen.getByText('Mesa v2')).toBeTruthy();
    fireEvent.click(botao(sair));

    fireEvent.click(botao('Adicionar item avulso'));
    expect(screen.queryByText('Mesa v2')).toBeNull();
    expect((screen.getByLabelText('Descrição do Item / Serviço *') as HTMLInputElement).value).toBe('');
    preencher('Descrição do Item / Serviço *', 'Pé de mesa');
    preencher('Valor Unitário (R$) *', '50');
    const item = await finalizar();
    expect(item.serviceType).toBeUndefined();
    expect(item.serviceSpecs).toBeUndefined();
  });

  it('módulo desligado: a opção não aparece e o avulso segue simples, sem id de produto', async () => {
    state.custom = false;
    abrirAvulso();
    expect(screen.queryByText(/Modelo da loja/)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Escolher modelo' })).toBeNull();
    expect(state.load).not.toHaveBeenCalled();
    preencher('Descrição do Item / Serviço *', 'Pé de mesa');
    preencher('Valor Unitário (R$) *', '50');
    const item = await finalizar();
    expect(item).toMatchObject({ productName: 'Pé de mesa', unitPrice: 50 });
    expect(item.productId).toBeUndefined();
    expect(item.serviceType).toBeUndefined();
    expect(item.serviceSpecs).toBeUndefined();
  });
});
