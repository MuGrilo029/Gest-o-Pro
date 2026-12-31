import { describe, expect, it, vi } from 'vitest';
import React from 'react';
import { renderToString } from 'react-dom/server';

const gate = vi.hoisted(() => ({ enabled: true }));

vi.mock('../contexts/StoreContext', () => ({
  useStore: () => ({ activeStore: { id: 'store-1' }, isModuleEnabled: () => gate.enabled }),
}));

vi.mock('../lib/supabase', () => ({
  supabase: { storage: { from: () => ({ createSignedUrl: async () => ({ data: { signedUrl: '' }, error: null }) }) } },
}));

vi.mock('../store', () => ({
  useAppStore: () => ({
    productionOrders: [],
    deliveries: [],
    customers: [],
    addProductionOrder: async () => {},
    updateProductionOrderStatus: async () => {},
    updateDeliveryStatus: async () => {},
    addNotification: () => {},
    navigateTo: () => {},
  }),
}));

import { parseChecklistItemsInput, isAnswerFilled } from '../components/CustomProductionConfigurator';
import { CustomProductionBoard } from '../components/CustomProductionBoard';

describe('checklist sem itens duplicados', () => {
  it('aceita itens distintos e ignora espaços e vírgulas sobrando', () => {
    expect(parseChecklistItemsInput('Sim, Não, , Talvez ')).toEqual({ items: ['Sim', 'Não', 'Talvez'], hasDuplicate: false });
  });

  it('rejeita itens repetidos, inclusive com diferença de maiúsculas', () => {
    expect(parseChecklistItemsInput('Sim, Não, sim').hasDuplicate).toBe(true);
    expect(parseChecklistItemsInput('Gaveta, Gaveta').hasDuplicate).toBe(true);
  });

  it('resposta com itens duplicados salvos no modelo não conta itens em dobro', () => {
    const field = { id: 'f-ck', label: 'Acessórios', type: 'checklist' as const, required: true, checklistItems: ['Trilho', 'Trilho'] };
    expect(isAnswerFilled(field, ['Trilho'])).toBe(true);
    expect(isAnswerFilled(field, [])).toBe(false);
  });
});

describe('botão "Nova produção" no quadro sob medida', () => {
  it('módulo desligado: o botão não é renderizado', () => {
    gate.enabled = false;
    const html = renderToString(React.createElement(CustomProductionBoard, { mode: 'CUSTOM', onModeChange: () => {} }));
    expect(html).not.toContain('Nova produção');
    expect(html).not.toContain('Sob medida</button>');
  });

  it('módulo ligado: o botão aparece', () => {
    gate.enabled = true;
    const html = renderToString(React.createElement(CustomProductionBoard, { mode: 'CUSTOM', onModeChange: () => {} }));
    expect(html).toContain('Nova produção');
  });
});
