import { describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

vi.mock('../contexts/StoreContext', () => ({
  useStore: () => ({ activeStore: { id: 'store-1' }, isModuleEnabled: () => true }),
}));

vi.mock('../lib/supabase', () => ({
  supabase: {
    storage: {
      from: () => ({
        upload: async () => ({ error: null }),
        remove: async () => ({ error: null }),
        createSignedUrl: async () => ({ data: { signedUrl: '' }, error: null }),
      }),
    },
  },
}));

vi.mock('../store', () => ({
  useAppStore: () => ({}),
}));

import {
  ConfigModel,
  buildModelAnswerSections,
  buildModelSnapshot,
  collectRequiredFields,
  formatModelAnswersSummary,
  isAnswerFilled,
} from '../components/CustomProductionConfigurator';
import {
  buildCustomSpecs,
  parseCustomSpecs,
  resolveFallbackDescription,
  resolveOrderDetailModel,
  shouldShowModelAnswers,
} from '../components/CustomProductionBoard';
import {
  applyModelEdit,
  publishModel,
  publishProblems,
} from '../lib/customProductionModels';

const sampleModel: ConfigModel = {
  id: 'm1',
  name: 'Sofá sob medida',
  description: 'Modelo completo com subcategorias',
  version: 2,
  status: 'PUBLICADO',
  blocks: [
    {
      id: 'b1',
      name: 'Briefing',
      categories: [
        {
          id: 'c1',
          name: 'Dimensões',
          fields: [
            { id: 'f-text', label: 'Referência', type: 'text', required: true },
            { id: 'f-num', label: 'Módulos', type: 'number', required: false },
          ],
          checklist: ['Medidas confirmadas'],
          subcategories: [
            {
              id: 's1',
              name: 'Braço',
              fields: [
                { id: 'f-measure', label: 'Largura do braço', type: 'measure', unit: 'cm', required: true },
                { id: 'f-select', label: 'Estilo', type: 'selection', options: ['Reto', 'Pastel'], required: true },
                { id: 'f-check', label: 'Conferência', type: 'checklist', checklistItems: ['Espuma OK', 'Estrutura OK'], required: true },
              ],
              checklist: ['Braço aprovado'],
            },
          ],
        },
      ],
    },
  ],
};

describe('Configurador de Produção sob medida', () => {
  it('coleta campos obrigatórios de categorias e subcategorias', () => {
    const required = collectRequiredFields(sampleModel);
    expect(required.map(f => f.id)).toEqual(['f-text', 'f-measure', 'f-select', 'f-check']);
  });

  it('valida preenchimento dos 5 tipos de campo (texto, número, medida, seleção e checklist)', () => {
    const [fText, fMeasure, fSelect, fCheck] = collectRequiredFields(sampleModel);
    const fNum = sampleModel.blocks[0].categories[0].fields[1];

    expect(isAnswerFilled(fText, '')).toBe(false);
    expect(isAnswerFilled(fText, '   ')).toBe(false);
    expect(isAnswerFilled(fText, true)).toBe(false);
    expect(isAnswerFilled(fText, ['Sofá L'])).toBe(false);
    expect(isAnswerFilled(fText, 'Sofá L')).toBe(true);

    expect(isAnswerFilled(fNum, '')).toBe(false);
    expect(isAnswerFilled(fNum, true)).toBe(false);
    expect(isAnswerFilled(fNum, '3')).toBe(true);

    expect(isAnswerFilled(fMeasure, '')).toBe(false);
    expect(isAnswerFilled(fMeasure, true)).toBe(false);
    expect(isAnswerFilled(fMeasure, '240')).toBe(true);

    expect(isAnswerFilled(fSelect, '')).toBe(false);
    expect(isAnswerFilled(fSelect, true)).toBe(false);
    expect(isAnswerFilled(fSelect, 'Reto')).toBe(true);

    expect(isAnswerFilled(fCheck, [])).toBe(false);
    expect(isAnswerFilled(fCheck, ['Espuma OK'])).toBe(false);
    expect(isAnswerFilled(fCheck, ['Outro 1', 'Outro 2'])).toBe(false);
    expect(isAnswerFilled(fCheck, ['Espuma OK', 'Espuma OK'])).toBe(false);
    expect(isAnswerFilled(fCheck, ['Espuma OK', 'Estrutura OK'])).toBe(true);
  });

  it('gera resumo com medidas e respostas de subcategorias a partir das definições do modelo', () => {
    const customModel: ConfigModel = {
      ...sampleModel,
      blocks: [
        ...sampleModel.blocks,
        {
          id: 'b2',
          name: 'Acabamento',
          categories: [
            {
              id: 'c2',
              name: 'Revestimento',
              fields: [
                { id: 'campo-aleatorio-1', label: 'Tecido principal', type: 'text', required: false },
              ],
              checklist: [],
            },
          ],
        },
      ],
    };
    const summary = formatModelAnswersSummary(customModel, {
      'f-text': 'Sala',
      'f-num': '3',
      'f-measure': '15',
      'f-select': 'Reto',
      'f-check': ['Espuma OK', 'Estrutura OK'],
      'campo-aleatorio-1': 'Linho cru',
    });
    expect(summary.measures).toContain('Largura do braço: 15 cm');
    expect(summary.material).toBe('Linho cru');
    expect(summary.description).toContain('Modelo: Sofá sob medida (v2)');
    expect(summary.description).toContain('Braço - Estilo: Reto');
  });

  it('agrupa respostas e checklists por bloco, categoria e subcategoria para detalhes da OS', () => {
    const sections = buildModelAnswerSections(sampleModel, {
      'f-text': 'Sala',
      'f-measure': '15',
      'c1:check:0': true,
      's1:check:0': false,
    });
    expect(sections).toHaveLength(1);
    expect(sections[0].name).toBe('Briefing');
    expect(sections[0].categories[0].fields).toEqual([{ id: 'f-text', label: 'Referência', value: 'Sala' }]);
    expect(sections[0].categories[0].checklist).toEqual(['Medidas confirmadas']);
    expect(sections[0].categories[0].subcategories[0].fields).toEqual([
      { id: 'f-measure', label: 'Largura do braço', value: '15 cm' },
    ]);
    expect(sections[0].categories[0].subcategories[0].checklist).toEqual([]);
  });

  it('impede publicação de bloco + categoria + checklist sem campos e incrementa versão ao editar publicado', () => {
    const onlyChecklist: ConfigModel = {
      id: 'm-check',
      name: 'Só checklist',
      description: '',
      version: 1,
      status: 'RASCUNHO',
      blocks: [
        {
          id: 'b1',
          name: 'Bloco 1',
          categories: [{ id: 'c1', name: 'Cat 1', fields: [], checklist: ['Conferido'] }],
        },
      ],
    };

    expect(publishProblems(onlyChecklist).length).toBeGreaterThan(0);
    expect(publishModel(onlyChecklist).ok).toBe(false);

    const edited = applyModelEdit(sampleModel, draft => {
      draft.blocks[0].categories[0].fields[0].label = 'Referência atualizada';
      return draft;
    });
    expect(edited.status).toBe('RASCUNHO');
    expect(edited.version).toBe(3);

    const published = publishModel(edited);
    expect(published.ok).toBe(true);
    if (published.ok) {
      expect(published.model.status).toBe('PUBLICADO');
      expect(published.model.version).toBe(3);
    }
  });

  it('grava snapshot no specs e preserva rótulos, unidades e checklists mesmo se o modelo for editado ou excluído', () => {
    const answers = {
      'f-text': 'Sala',
      'f-measure': '15',
      'c1:check:0': true,
      's1:check:0': false,
    };

    const specs = buildCustomSpecs(sampleModel, answers);
    const parsed = parseCustomSpecs(JSON.stringify(specs));

    expect(parsed?.modelId).toBe('m1');
    expect(parsed?.modelName).toBe('Sofá sob medida');
    expect(parsed?.modelVersion).toBe(2);
    expect(parsed?.modelSnapshot).toBeDefined();
    expect(parsed?.description?.split('\n')).toContain('Dimensões: Medidas confirmadas');
    expect(parsed?.description).not.toMatch(/[✓○]|Checklist|Braço aprovado/);
    // O que não foi marcado some só do texto: snapshot e respostas continuam inteiros
    expect(parsed?.modelSnapshot?.blocks[0].categories[0].subcategories?.[0].checklist).toEqual(['Braço aprovado']);
    expect(parsed?.answers).toEqual(answers);

    const editedModel: ConfigModel = {
      ...sampleModel,
      version: 3,
      blocks: [
        {
          id: 'b1',
          name: 'Briefing alterado',
          categories: [
            {
              id: 'c1',
              name: 'Dimensões alteradas',
              fields: [{ id: 'f-text', label: 'Código novo', type: 'text', required: true }],
              checklist: ['Checklist alterado'],
              subcategories: [
                {
                  id: 's1',
                  name: 'Braço alterado',
                  fields: [{ id: 'f-measure', label: 'Medida nova', type: 'measure', unit: 'mm', required: true }],
                  checklist: ['Subchecklist alterado'],
                },
              ],
            },
          ],
        },
      ],
    };

    // Mesmo com o modelo editado ou excluído (lista vazia), o detalhe usa o snapshot gravado na OS
    const detailFromEdited = resolveOrderDetailModel(parsed, [editedModel]);
    const detailFromDeleted = resolveOrderDetailModel(parsed, []);
    expect(detailFromEdited).toEqual(buildModelSnapshot(sampleModel, answers));
    expect(detailFromDeleted).toEqual(detailFromEdited);

    const sections = buildModelAnswerSections(detailFromDeleted, parsed?.answers);
    expect(sections[0].categories[0].fields).toEqual([{ id: 'f-text', label: 'Referência', value: 'Sala' }]);
    expect(sections[0].categories[0].checklist).toEqual(['Medidas confirmadas']);
    expect(sections[0].categories[0].subcategories[0].fields).toEqual([
      { id: 'f-measure', label: 'Largura do braço', value: '15 cm' },
    ]);
    expect(sections[0].categories[0].subcategories[0].checklist).toEqual([]);

    const fallback = resolveFallbackDescription(parsed);
    expect(parsed?.measures).toContain('Largura do braço: 15 cm');
    expect(fallback).toContain('Modelo: Sofá sob medida (v2)');
    expect(fallback).toContain('Referência: Sala');
    expect(fallback.split('\n')).toContain('Dimensões: Medidas confirmadas');
    expect(fallback).not.toMatch(/[✓○]|Checklist|Braço aprovado/);
  });

  it('snapshot sem respostas não mostra seções vazias e cai na descrição gravada', () => {
    // Modelo só com campos: sem respostas, o snapshot não tem categorias nem blocos
    const fieldsOnly: ConfigModel = {
      ...sampleModel,
      blocks: [
        {
          id: 'b1',
          name: 'Briefing',
          categories: [{ id: 'c1', name: 'Dados', fields: [{ id: 'f-text', label: 'Referência', type: 'text', required: false }], checklist: [] }],
        },
      ],
    };
    const emptySpec = buildCustomSpecs(fieldsOnly, {});
    const parsed = parseCustomSpecs(JSON.stringify(emptySpec));
    expect(parsed?.modelSnapshot?.blocks).toEqual([]);
    expect(shouldShowModelAnswers(parsed?.modelSnapshot, parsed?.answers)).toBe(false);
    expect(resolveFallbackDescription(parsed)).toBe(emptySpec.description);
    expect(emptySpec.description).toContain('Modelo: Sofá sob medida (v2)');

    const filled = buildCustomSpecs(fieldsOnly, { 'f-text': 'Sala' });
    const filledParsed = parseCustomSpecs(JSON.stringify(filled));
    expect(shouldShowModelAnswers(filledParsed?.modelSnapshot, filledParsed?.answers)).toBe(true);
  });

  it('OS sem snapshot não usa o modelo vivo quando a versão mudou e cai na descrição gravada', () => {
    const legacySpec = {
      custom: true as const,
      description: 'Modelo: Sofá sob medida (v2)\nReferência: Sala',
      measures: '',
      material: '',
      modelId: 'm1',
      modelName: 'Sofá sob medida',
      modelVersion: 2,
      answers: { 'f-text': 'Sala' },
    };

    // Mesma versão: o modelo vivo ainda descreve a OS
    expect(resolveOrderDetailModel(legacySpec, [sampleModel])).toBe(sampleModel);

    // Modelo editado depois (v3): não reinterpreta as respostas antigas com a estrutura nova
    const editedLive = { ...sampleModel, version: 3 };
    expect(resolveOrderDetailModel(legacySpec, [editedLive])).toBeUndefined();
    expect(resolveFallbackDescription(legacySpec)).toBe('Modelo: Sofá sob medida (v2)\nReferência: Sala');
  });
});
