// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

const state = vi.hoisted(() => ({ custom: true, orders: [] as any[], models: [] as any[] }));

vi.mock('../contexts/StoreContext', () => ({
  useStore: () => ({
    activeStore: { id: 'loja-1' }, role: 'OWNER', isPlatformAdmin: false,
    isModuleEnabled: (m: string) => (m === 'custom_production' ? state.custom : true),
  }),
}));
vi.mock('../lib/supabase', () => ({
  supabase: {
    storage: { from: () => ({ createSignedUrl: async (ref: string) => ({ data: { signedUrl: `https://assinada/${ref}` }, error: null }) }) },
  },
}));
vi.mock('../lib/customProductionModels', async importOriginal => ({
  ...(await importOriginal<typeof import('../lib/customProductionModels')>()),
  loadCustomProductionModels: async () => state.models,
}));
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
  state.models = [];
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

  it('OS de móvel mostra os mesmos campos do computador', () => {
    state.orders = [{
      ...padrao,
      specs: JSON.stringify({
        model: 'Sofá Roma', foam: ['Soft'], arm: { types: ['Reto'], berola: { has: true, size: '5' } },
        seatConfig: { types: ['Barcelona'], ponto: true, berola: { has: true, size: '3' } },
        backrestConfig: { types: ['Fixo'], ponto: true, berola: { has: false } },
        modules: ['1', '2'], observations: 'Entregar sem os pés',
      }),
    }];
    render(tela());
    fireEvent.click(screen.getByText('Sofá Roma'));
    const texto = screen.getByRole('dialog').textContent;
    for (const linha of [
      'Espuma: Soft', 'Braço: Reto, Berola: 5cm', 'Assento: Barcelona, Ponto, Berola: 3cm', 'Encosto: Fixo, Ponto',
      'Módulos: 1 + 2', 'Observações: Entregar sem os pés',
    ]) expect(texto).toContain(linha);
  });

  it.each([
    ['com o modelo na mesma versão, mostra as respostas', 2, 'Fosco'],
    ['com o modelo já alterado, mostra a descrição gravada', 3, 'Mesa antiga em carvalho'],
  ])('OS sob medida antiga sem snapshot: %s', async (_nome, version, esperado) => {
    state.models = [{ ...modelo, version }];
    const { modelSnapshot: _snapshot, ...antiga } = JSON.parse(sobMedida.specs);
    state.orders = [{ ...sobMedida, specs: JSON.stringify({ ...antiga, description: 'Mesa antiga em carvalho' }) }];
    render(tela());
    fireEvent.click(screen.getByText('Mesa da Bia'));
    const dialog = screen.getByRole('dialog');
    await waitFor(() => {
      expect(dialog.textContent).not.toMatch(/carregando/i);
      expect(dialog.textContent).toContain(esperado);
    });
    expect(dialog.textContent).toContain('Mesa v2');
    expect(dialog.textContent).not.toMatch(/"custom"|[{}]/);
  });

  describe('valores e anexos', () => {
    const extras = { deadline: '2099-01-10', totalValue: 1000, downPayment: 400, attachments: ['loja-1/foto.png'] };

    it.each([['sob medida', sobMedida], ['padrão', padrao]])('módulo ligado: OS %s mostra total, sinal, saldo e anexo', async (_nome, os) => {
      state.orders = [{ ...os, ...extras }];
      render(tela());
      fireEvent.click(screen.getByText(os.itemName));
      const dialog = screen.getByRole('dialog');
      expect(dialog.textContent).toMatch(/Total:.*1\.000,00.*Sinal:.*400,00.*Saldo:.*600,00/);
      expect(dialog.textContent?.match(/Prazo:/g)).toHaveLength(1);
      expect(((await within(dialog).findByRole('link', { name: 'Anexo 1' })) as HTMLAnchorElement).href).toBe('https://assinada/loja-1/foto.png');
    });

    it('módulo desligado: não mostra valores nem anexos, só o prazo', () => {
      state.custom = false;
      state.orders = [{ ...padrao, ...extras }];
      render(tela());
      fireEvent.click(screen.getByText('Sofá padrão'));
      const texto = screen.getByRole('dialog').textContent;
      expect(texto).not.toMatch(/Total:|Sinal:|Saldo:|Anexo/);
      expect(texto).toContain('Prazo: 2099-01-10');
    });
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
