// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';

const state = vi.hoisted(() => ({ orders: [] as any[] }));

vi.mock('../contexts/StoreContext', () => ({
  useStore: () => ({ activeStore: { id: 'loja-1' }, role: 'owner', isPlatformAdmin: false, isModuleEnabled: () => true }),
}));
vi.mock('../lib/supabase', () => ({ supabase: {} }));
vi.mock('../lib/customProductionModels', async importOriginal => ({
  ...(await importOriginal<typeof import('../lib/customProductionModels')>()),
  loadCustomProductionModels: async () => [],
}));
vi.mock('../store', () => ({
  useAppStore: () => ({
    productionOrders: state.orders, deliveries: [], customers: [], companySettings: { name: 'Loja' },
    addProductionOrder: vi.fn(), addNotification: vi.fn(), addCustomer: vi.fn(), refreshData: vi.fn(),
    updateProductionOrderStatus: vi.fn(), deleteProductionOrder: vi.fn(),
  }),
}));

import { Production } from '../pages/Production';
import { MobileProduction } from '../components/mobile/MobileProduction';
import { ServiceConfigForm } from '../components/ServiceConfigForm';
import { ConfigModel, ModelAnswersDetails, cleanLegacyChecklistText } from '../components/CustomProductionConfigurator';
import { buildCustomSpecs } from '../components/CustomProductionBoard';

const modelo: ConfigModel = {
  id: 'm1', name: 'Almofada', description: '', version: 1, status: 'PUBLICADO',
  blocks: [
    {
      id: 'b1', name: 'Espuma',
      categories: [
        { id: 'tipo', name: 'Tipo', fields: [], checklist: ['Soft', 'Selada'] },
        { id: 'esp', name: 'Espessura', fields: [], checklist: ['Fina', 'Média', 'Grossa'] },
      ],
    },
    {
      id: 'b2', name: 'Estrutura',
      categories: [
        { id: 'dim', name: 'Dimensões', fields: [], checklist: [], subcategories: [{ id: 'braco', name: 'Braço', fields: [], checklist: ['Aprovado', 'Refazer'] }] },
      ],
    },
  ],
};

const novaOS = (answers: Record<string, boolean>) => buildCustomSpecs(modelo, answers);
const abrirOS = (specs: object) => {
  state.orders = [{
    id: 'aaaa-1', customerName: 'Ana', itemName: 'Almofada da Ana', quantity: 1, status: 'PENDING',
    date: new Date().toISOString(), specs: JSON.stringify(specs),
  }];
};

const telas: [string, () => HTMLElement][] = [
  ['computador', () => {
    const { container } = render(React.createElement(Production));
    fireEvent.click(screen.getByText('Almofada da Ana'));
    return container;
  }],
  ['celular', () => {
    render(React.createElement(MobileProduction));
    fireEvent.click(screen.getByText('Almofada da Ana'));
    return screen.getByRole('dialog');
  }],
  ['impressão', () => {
    const { container } = render(React.createElement(Production));
    fireEvent.click(screen.getByTitle('Imprimir OS'));
    return container.querySelector('.specs-table') as HTMLElement;
  }],
];

const vezes = (texto: string, trecho: string) => texto.split(trecho).length - 1;

beforeEach(() => { vi.spyOn(window, 'print').mockImplementation(() => {}); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe.each(telas)('checklist da OS sob medida: %s', (tela, abrir) => {
  const texto = () => {
    const t = abrir().textContent || '';
    expect(t).not.toMatch(/[✓○]|Checklist/);
    return t;
  };

  it('uma opção marcada: "Tipo: Soft", com o nome uma vez só', () => {
    abrirOS(novaOS({ 'tipo:check:0': true, 'esp:check:2': true }));
    const t = texto();
    expect(t).toContain('Tipo: Soft');
    expect(t).toContain('Espessura: Grossa');
    expect(vezes(t, 'Tipo')).toBe(1);
    expect(t).not.toMatch(/Selada|Fina|Média/);
  });

  it('várias marcadas: separadas por vírgula', () => {
    abrirOS(novaOS({ 'tipo:check:0': true, 'tipo:check:1': true }));
    expect(texto()).toContain('Tipo: Soft, Selada');
  });

  it('nenhuma marcada: a linha e os títulos vazios somem', () => {
    abrirOS(novaOS({ 'tipo:check:0': true, 'esp:check:0': false }));
    expect(texto()).not.toMatch(/Espessura|Estrutura|Dimensões|Braço/);
    cleanup();
    abrirOS(novaOS({}));
    expect(texto()).not.toMatch(/Tipo|Soft|Espessura|Estrutura|Dimensões|Braço/);
  });

  it('subcategoria: mantém o caminho', () => {
    abrirOS(novaOS({ 'braco:check:0': true }));
    const t = texto();
    // Na tela a categoria é o título acima da subcategoria; na impressão o caminho vai na própria linha.
    expect(t).toContain(tela === 'impressão' ? 'Dimensões / Braço: Aprovado' : 'DimensõesBraço: Aprovado');
    expect(t).not.toContain('Refazer');
  });

  it('OS antiga sem snapshot: limpa a descrição gravada', () => {
    abrirOS({
      custom: true, modelName: 'Almofada', modelVersion: 1,
      description: 'Modelo: Almofada (v1)\nCor: Azul\nTipo - Checklist: ✓ Soft, ○ Selada\nEspessura - Checklist: ○ Fina, ○ Média\nDimensões / Braço - Checklist: ✓ Aprovado, ✓ Refazer',
    });
    expect(texto()).toContain('Modelo: Almofada (v1)\nCor: Azul\nTipo: Soft\nDimensões / Braço: Aprovado, Refazer');
  });
});

describe('título com checklist marcado e campos', () => {
  it('o nome mantém o visual de título, diferente do rótulo dos campos', () => {
    const cor = { id: 'cor', label: 'Cor', type: 'text' as const, required: false };
    const lado = { id: 'lado', label: 'Lado', type: 'text' as const, required: false };
    const misto: ConfigModel = {
      ...modelo,
      blocks: [{
        id: 'b1', name: 'Espuma',
        categories: [
          { id: 'tipo', name: 'Tipo', fields: [cor], checklist: ['Soft', 'Selada'], subcategories: [{ id: 'braco', name: 'Braço', fields: [lado], checklist: ['Aprovado'] }] },
          { id: 'acab', name: 'Acabamento', fields: [{ ...cor, id: 'linha', label: 'Linha' }], checklist: ['Conferido'], subcategories: [{ id: 'pe', name: 'Pé', fields: [{ ...lado, id: 'altura', label: 'Altura' }], checklist: ['Conferido'] }] },
        ],
      }],
    };
    const { container } = render(React.createElement(ModelAnswersDetails, {
      model: misto,
      answers: { cor: 'Azul', lado: 'Direito', linha: 'Branca', altura: 'Baixo', 'tipo:check:0': true, 'braco:check:0': true },
    }));
    expect(container.textContent).toContain('Tipo: SoftCor: AzulBraço: AprovadoLado: Direito');
    // Mesmo visual da categoria e da subcategoria sem nada marcado
    expect(screen.getByText('Tipo:').className).toBe(screen.getByText('Acabamento').className);
    expect(screen.getByText('Braço:').className).toBe(screen.getByText('Pé').className);
    expect(screen.getByText('Tipo:').className).toContain('font-bold');
    expect(screen.getByText('Tipo:').className).not.toBe(screen.getByText('Cor:').className);
  });
});

describe('texto antigo do checklist', () => {
  it('mantém vírgula dentro do nome do item e não mexe em outras linhas', () => {
    expect(cleanLegacyChecklistText('Tipo - Checklist: ✓ Macia, lavável, ○ Dura')).toBe('Tipo: Macia, lavável');
    expect(cleanLegacyChecklistText('Obs: sem Checklist: ok\n\nCor: Azul')).toBe('Obs: sem Checklist: ok\n\nCor: Azul');
  });

  it('formulário de serviço mostra os dados do modelo anterior já limpos', () => {
    const { container } = render(React.createElement(ServiceConfigForm, {
      item: { id: 'p1', name: 'Almofada' } as any,
      initialSpecs: JSON.stringify({ custom: true, description: 'Tipo - Checklist: ✓ Soft, ○ Selada' }),
      onConfirm: () => {},
    }));
    expect(container.textContent).toContain('Descrição: Tipo: Soft');
    expect(container.textContent).not.toMatch(/[✓○]|Selada/);
  });

  it('formulário de serviço não mostra "Descrição:" quando nada estava marcado', () => {
    const { container } = render(React.createElement(ServiceConfigForm, {
      item: { id: 'p1', name: 'Almofada' } as any,
      initialSpecs: JSON.stringify({ custom: true, description: 'Tipo - Checklist: ○ Soft, ○ Selada', measures: '2 x 3 m' }),
      onConfirm: () => {},
    }));
    expect(container.textContent).toContain('Medidas: 2 x 3 m');
    expect(container.textContent).not.toContain('Descrição:');
  });
});
