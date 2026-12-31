import { describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

vi.mock('../contexts/StoreContext', () => ({
  useStore: () => ({ activeStore: { id: 'store-1' }, isModuleEnabled: () => true }),
}));

import {
  ConfigModel,
  buildModelAnswerSections,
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
    expect(sections[0].categories[0].checklist).toEqual([{ label: 'Medidas confirmadas', checked: true }]);
    expect(sections[0].categories[0].subcategories[0].fields).toEqual([
      { id: 'f-measure', label: 'Largura do braço', value: '15 cm' },
    ]);
    expect(sections[0].categories[0].subcategories[0].checklist).toEqual([
      { label: 'Braço aprovado', checked: false },
    ]);
  });

  it('mantém guardas de módulo, admin, saving e reset de loja nos componentes', () => {
    const root = path.resolve(__dirname, '..');
    const settings = fs.readFileSync(path.join(root, 'pages/Settings.tsx'), 'utf8');
    const board = fs.readFileSync(path.join(root, 'components/CustomProductionBoard.tsx'), 'utf8');
    const configurator = fs.readFileSync(path.join(root, 'components/CustomProductionConfigurator.tsx'), 'utf8');

    expect(settings).toContain("ADMIN_HIDDEN_TABS = ['GENERAL', 'CATEGORIES', 'CUSTOM_PRODUCTION'");
    expect(settings).toContain("isModuleEnabled('custom_production')");
    expect(board).toContain('saving={saving}');
    expect(board).toContain("key={activeStore?.id || 'no-store'}");
    expect(configurator).toContain('disabled={!canSubmit || saving}');
    expect(configurator).toContain("field.type === 'checklist'");
  });
});
