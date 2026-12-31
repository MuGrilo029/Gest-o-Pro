import { describe, expect, it, vi } from 'vitest';
import React from 'react';
import { renderToString } from 'react-dom/server';

const storeState = vi.hoisted(() => ({
  publishedModels: [] as unknown[],
  detailed: true,
}));

vi.mock('../contexts/StoreContext', () => ({
  useStore: () => ({
    activeStore: { id: 'store-1' },
    isModuleEnabled: () => storeState.detailed,
  }),
}));

vi.mock('../lib/supabase', () => ({
  supabase: { storage: { from: () => ({}) } },
}));

vi.mock('../lib/customProductionModels', async importOriginal => {
  const actual = await importOriginal<typeof import('../lib/customProductionModels')>();
  return {
    ...actual,
    // Loja sem modelo publicado: o orçamento antigo só pode mostrar o snapshot gravado.
    loadCustomProductionModels: async () => storeState.publishedModels,
  };
});

import {
  ConfigModel,
  buildModelSnapshot,
  collectRequiredFields,
} from '../components/CustomProductionConfigurator';
import {
  ServiceConfigForm,
  draftFromSpecs,
  hasAnswerValues,
} from '../components/ServiceConfigForm';

const draftModel: ConfigModel = {
  id: 'm-draft',
  name: 'Mesa de jantar',
  description: '',
  version: 4,
  status: 'RASCUNHO',
  blocks: [
    {
      id: 'b1',
      name: 'Briefing',
      categories: [
        {
          id: 'c1',
          name: 'Dimensões',
          fields: [
            { id: 'f-ref', label: 'Referência', type: 'text', required: true },
            { id: 'f-style', label: 'Acabamento', type: 'selection', options: ['Verniz', 'Óleo'], required: false },
          ],
          checklist: [],
        },
      ],
    },
  ],
};

const savedAnswers = { 'f-ref': 'Carvalho europeu', 'f-style': 'Óleo' };

const reopenedQuoteSpecs = JSON.stringify({
  custom: true,
  modelId: 'm-draft',
  modelName: 'Mesa de jantar',
  modelVersion: 4,
  modelSnapshot: buildModelSnapshot(draftModel, savedAnswers),
  answers: savedAnswers,
  description: 'Modelo: Mesa de jantar (v4)',
});

const item = { id: 'svc-1', name: 'Mesa sob medida', category: 'Serviços', price: 0, stock: 0, cartQty: 1 } as never;

describe('ServiceConfigForm: orçamento reaberto com modelo em rascunho', () => {
  it('mostra o modelo salvo no snapshot em vez de "Escolha um modelo"', () => {
    storeState.detailed = true;
    storeState.publishedModels = [];
    const html = renderToString(
      React.createElement(ServiceConfigForm, { item, initialSpecs: reopenedQuoteSpecs, onConfirm: () => {} })
    );
    expect(html).toContain('Mesa de jantar');
    expect(html).toContain('Modelo selecionado');
    expect(html).not.toContain('Escolha um modelo da loja');
    // As respostas salvas voltam preenchidas
    expect(html).toContain('Carvalho europeu');
  });

  it('draftFromSpecs mantém o snapshot e as respostas do orçamento', () => {
    const draft = draftFromSpecs(reopenedQuoteSpecs, true);
    expect(draft.type).toBe('INTERNAL');
    expect(draft.selectedModelId).toBe('m-draft');
    expect(draft.snapshotModel?.name).toBe('Mesa de jantar');
    expect(draft.answers).toEqual(savedAnswers);
    expect(draft.legacyCustomSpecs).toBeNull();
  });

  it('snapshot preserva obrigatoriedade e opções para validar e reabrir o formulário', () => {
    const snapshot = buildModelSnapshot(draftModel, savedAnswers);
    const required = collectRequiredFields(snapshot);
    expect(required.map(f => f.id)).toEqual(['f-ref']);
    const selection = snapshot.blocks[0].categories[0].fields.find(f => f.id === 'f-style');
    expect(selection?.options).toEqual(['Verniz', 'Óleo']);
  });

  it('orçamento antigo sem snapshot mostra o resumo salvo quando o modelo não está publicado', () => {
    const legacy = JSON.stringify({
      custom: true,
      modelId: 'm-gone',
      modelName: 'Modelo antigo',
      description: 'Modelo: Modelo antigo (v1)',
      measures: 'Largura: 10 cm',
      answers: {},
    });
    const draft = draftFromSpecs(legacy, true);
    expect(draft.snapshotModel).toBeNull();
    expect(draft.legacyCustomSpecs?.modelName).toBe('Modelo antigo');
    expect(draft.legacyCustomSpecs?.measures).toBe('Largura: 10 cm');
  });
});

describe('ServiceConfigForm: próximo serviço não herda dados', () => {
  it('sem initialSpecs o rascunho volta vazio (modelo, respostas, observações e texto)', () => {
    const draft = draftFromSpecs(undefined, true);
    expect(draft).toEqual({
      type: 'INTERNAL',
      specs: '',
      selectedModelId: '',
      snapshotModel: null,
      answers: {},
      visualReference: '',
      observations: '',
      legacyCustomSpecs: null,
    });
    const outsourced = draftFromSpecs(undefined, false);
    expect(outsourced.type).toBe('OUTSOURCED');
    expect(outsourced.answers).toEqual({});
  });

  it('texto legado de terceirização vai para o campo de texto e não para o modelo', () => {
    const draft = draftFromSpecs('Vidro temperado 8mm', true);
    expect(draft.type).toBe('OUTSOURCED');
    expect(draft.specs).toBe('Vidro temperado 8mm');
    expect(draft.selectedModelId).toBe('');
  });
});

describe('troca de modelo', () => {
  it('detecta respostas preenchidas para pedir confirmação antes de limpar', () => {
    expect(hasAnswerValues({})).toBe(false);
    expect(hasAnswerValues({ 'f-ref': '' })).toBe(false);
    expect(hasAnswerValues({ 'f-ref': false, 'f-check': [] })).toBe(false);
    expect(hasAnswerValues({ 'f-ref': 'Carvalho' })).toBe(true);
    expect(hasAnswerValues({ 'c1:check:0': true })).toBe(true);
  });
});

const confirmButtonDisabled = (html: string) => {
  const idx = html.indexOf('Confirmar Configuração');
  expect(idx).toBeGreaterThan(-1);
  const start = html.lastIndexOf('<button', idx);
  return html.slice(start, idx).includes('disabled');
};

const legacyWithoutSnapshot = JSON.stringify({
  custom: true,
  modelId: 'm-gone',
  modelName: 'Mesa antiga',
  modelVersion: 2,
  description: 'Modelo: Mesa antiga (v2)',
  measures: 'Largura: 80 cm',
  answers: { 'f-ref': 'Freijó' },
  observations: 'Entregar até sexta',
});

describe('gate do módulo Produção sob medida', () => {
  it('módulo desligado: não mostra "Por produção" nem o seletor Interno/Terceirizado', () => {
    storeState.detailed = false;
    storeState.publishedModels = [];
    const html = renderToString(
      React.createElement(ServiceConfigForm, { item, initialSpecs: undefined, onConfirm: () => {} })
    );
    expect(html).not.toContain('Por produção');
    expect(html).not.toContain('Terceirizado');
    expect(html).not.toContain('Escolha um modelo da loja');
    expect(html).toContain('Observações (Opcional)');
  });

  it('módulo ligado: mostra "Por produção" e "Terceirizado"', () => {
    storeState.detailed = true;
    storeState.publishedModels = [];
    const html = renderToString(
      React.createElement(ServiceConfigForm, { item, initialSpecs: undefined, onConfirm: () => {} })
    );
    expect(html).toContain('Por produção');
    expect(html).toContain('Terceirizado');
  });

  it('módulo desligado: JSON legado (custom com modelId) aparece no textarea, sem perder dados', () => {
    storeState.detailed = false;
    storeState.publishedModels = [];
    const html = renderToString(
      React.createElement(ServiceConfigForm, { item, initialSpecs: reopenedQuoteSpecs, onConfirm: () => {} })
    );
    expect(html).toContain('m-draft');
    expect(html).toContain('Carvalho europeu');
  });

  it('módulo desligado: JSON legado sem modelId também aparece no textarea', () => {
    storeState.detailed = false;
    storeState.publishedModels = [];
    const html = renderToString(
      React.createElement(ServiceConfigForm, { item, initialSpecs: legacyWithoutSnapshot, onConfirm: () => {} })
    );
    expect(html).toContain('Mesa antiga');
    expect(html).toContain('Entregar até sexta');
  });

  it('módulo desligado: texto de terceirização simples continua no textarea', () => {
    storeState.detailed = false;
    storeState.publishedModels = [];
    const html = renderToString(
      React.createElement(ServiceConfigForm, { item, initialSpecs: 'Vidro temperado 8mm', onConfirm: () => {} })
    );
    expect(html).toContain('Vidro temperado 8mm');
  });
});

describe('orçamento legado com módulo ligado e sem modelo publicado', () => {
  it('pode ser reconfirmado sem alterações (botão não fica travado)', () => {
    storeState.detailed = true;
    storeState.publishedModels = [];
    const html = renderToString(
      React.createElement(ServiceConfigForm, { item, initialSpecs: legacyWithoutSnapshot, onConfirm: () => {} })
    );
    expect(html).toContain('Dados do modelo anterior');
    expect(html).toContain('Mesa antiga');
    expect(confirmButtonDisabled(html)).toBe(false);
  });

  it('sem JSON salvo e sem modelo, o botão continua travado', () => {
    storeState.detailed = true;
    storeState.publishedModels = [];
    const html = renderToString(
      React.createElement(ServiceConfigForm, { item, initialSpecs: undefined, onConfirm: () => {} })
    );
    expect(confirmButtonDisabled(html)).toBe(true);
  });

  it('legado custom sem modelId, com módulo ligado, mostra o resumo e pode ser reconfirmado', () => {
    storeState.detailed = true;
    storeState.publishedModels = [];
    const legacyNoModel = JSON.stringify({ custom: true, description: 'Painel sob medida', measures: '2 x 3 m' });
    const html = renderToString(
      React.createElement(ServiceConfigForm, { item, initialSpecs: legacyNoModel, onConfirm: () => {} })
    );
    expect(html).toContain('Painel sob medida');
    expect(confirmButtonDisabled(html)).toBe(false);
  });
});
