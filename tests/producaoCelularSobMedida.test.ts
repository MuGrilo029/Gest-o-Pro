// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React from 'react';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';

const state = vi.hoisted(() => ({ custom: true, orders: [] as any[] }));

vi.mock('../contexts/StoreContext', () => ({
  useStore: () => ({
    activeStore: { id: 'loja-1' }, role: 'OWNER', isPlatformAdmin: false,
    isModuleEnabled: (m: string) => (m === 'custom_production' ? state.custom : true),
  }),
}));
vi.mock('../lib/supabase', () => ({ supabase: {} }));
vi.mock('../store', () => ({
  useAppStore: () => ({
    productionOrders: state.orders, addNotification: vi.fn(), addProductionOrder: vi.fn(),
    updateProductionOrderStatus: vi.fn(), deleteProductionOrder: vi.fn(),
  }),
}));

import { MobileProduction } from '../components/mobile/MobileProduction';

const modelo = {
  id: 'm1', name: 'Mesa', description: '', version: 2, status: 'PUBLICADO',
  blocks: [{ id: 'b1', name: 'Briefing', categories: [{ id: 'c1', name: 'Detalhes', checklist: [], fields: [{ id: 'f1', label: 'Acabamento', type: 'text' }] }] }],
};
const base = { quantity: 1, status: 'PENDING', date: new Date().toISOString() };
const padrao = { ...base, id: 'aaaa-1', customerName: 'Ana', itemName: 'Sofá padrão', specs: 'Trocar tecido' };
const sobMedida = {
  ...base, id: 'bbbb-2', customerName: 'Bia', itemName: 'Mesa da Bia',
  specs: JSON.stringify({
    custom: true, modelId: 'm1', modelName: 'Mesa', modelVersion: 2, modelSnapshot: modelo, answers: { f1: 'Fosco' },
    measures: '180 x 90 cm', observations: 'Cuidado na quina', visualReference: 'https://img/ref.png',
  }),
};
const tela = () => React.createElement(MobileProduction);

beforeEach(() => {
  state.custom = true;
  state.orders = [padrao, sobMedida];
});
afterEach(cleanup);

describe('Produção no celular com OS sob medida', () => {
  it('módulo ligado: lista as duas, com o modelo no cartão', () => {
    const { container } = render(tela());
    expect(screen.getByText('2 ordens')).toBeTruthy();
    expect(screen.getByText('Sofá padrão')).toBeTruthy();
    expect(screen.getByText('Modelo: Mesa v2')).toBeTruthy();
    expect(container.textContent).not.toContain('modelSnapshot');
  });

  it('módulo ligado: o detalhe mostra modelo, medidas, respostas e observações, sem JSON', () => {
    render(tela());
    fireEvent.click(screen.getByText('Mesa da Bia'));
    const dialog = screen.getByRole('dialog');
    for (const texto of ['Mesa v2', '180 x 90 cm', 'Acabamento', 'Fosco', 'Cuidado na quina']) expect(dialog.textContent).toContain(texto);
    expect((within(dialog).getByAltText('Referência visual') as HTMLImageElement).src).toBe('https://img/ref.png');
    expect(dialog.textContent).not.toMatch(/modelSnapshot|"custom"|[{}]/);
  });

  it('OS padrão continua mostrando o texto das especificações', () => {
    render(tela());
    fireEvent.click(screen.getByText('Sofá padrão'));
    expect(screen.getByRole('dialog').textContent).toContain('Trocar tecido');
  });

  it('OS de móvel com braço preenchido abre sem quebrar', () => {
    state.orders = [{ ...padrao, specs: JSON.stringify({ model: 'Sofá Roma', arm: { types: ['15cm', 'Reto'] } }) }];
    render(tela());
    fireEvent.click(screen.getByText('Sofá Roma'));
    expect(screen.getByRole('dialog').textContent).toContain('Braço: 15cm, Reto');
  });

  it('módulo desligado: a OS sob medida some da lista, do contador, do filtro e da busca', () => {
    state.custom = false;
    render(tela());
    expect(screen.getByText('1 ordem')).toBeTruthy();
    expect(screen.getByText('Sofá padrão')).toBeTruthy();
    expect(screen.queryByText('Mesa da Bia')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Pendentes' }));
    expect(screen.getByText('1 ordem')).toBeTruthy();
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'Bia' } });
    expect(screen.getByText('0 ordens')).toBeTruthy();
  });

  it('desligar o módulo com a OS sob medida aberta fecha o detalhe', () => {
    const { rerender } = render(tela());
    fireEvent.click(screen.getByText('Mesa da Bia'));
    expect(screen.getByRole('dialog')).toBeTruthy();
    state.custom = false;
    rerender(tela());
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});
