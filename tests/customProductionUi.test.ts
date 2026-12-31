import { describe, expect, it, vi } from 'vitest';

vi.mock('../contexts/StoreContext', () => ({
  useStore: () => ({ activeStore: { id: 'store-1' }, isModuleEnabled: () => true }),
}));

import {
  ConfigModel,
  collectRequiredFields,
  formatModelAnswersSummary,
  isAnswerFilled,
} from '../components/CustomProductionConfigurator';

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

    expect(isAnswerFilled(fText, '')).toBe(false);
    expect(isAnswerFilled(fText, 'Sofá L')).toBe(true);

    expect(isAnswerFilled(fMeasure, '')).toBe(false);
    expect(isAnswerFilled(fMeasure, '240')).toBe(true);

    expect(isAnswerFilled(fSelect, '')).toBe(false);
    expect(isAnswerFilled(fSelect, 'Reto')).toBe(true);

    expect(isAnswerFilled(fCheck, [])).toBe(false);
    expect(isAnswerFilled(fCheck, ['Espuma OK'])).toBe(false);
    expect(isAnswerFilled(fCheck, ['Espuma OK', 'Estrutura OK'])).toBe(true);
  });

  it('gera resumo com medidas e respostas de subcategorias', () => {
    const summary = formatModelAnswersSummary(sampleModel, {
      'f-text': 'Sala',
      'f-num': '3',
      'f-measure': '15',
      'f-select': 'Reto',
      'f-check': ['Espuma OK', 'Estrutura OK'],
    });
    expect(summary.measures).toContain('Largura do braço: 15 cm');
    expect(summary.description).toContain('Modelo: Sofá sob medida (v2)');
    expect(summary.description).toContain('Braço - Estilo: Reto');
  });
});
