import { describe, expect, it, vi } from 'vitest';

vi.mock('../contexts/StoreContext', () => ({ useStore: () => ({}) }));
vi.mock('../lib/supabase', () => ({ supabase: {} }));

import { buildCustomSpecs, printableSpecs } from '../components/CustomProductionBoard';
import { ConfigModel } from '../components/CustomProductionConfigurator';

const modelo: ConfigModel = {
  id: 'm1', name: 'Poltrona', description: '', version: 3, status: 'PUBLICADO',
  blocks: [{
    id: 'b1', name: 'Estrutura',
    fields: [{ id: 'tecido', label: 'Tecido', type: 'text', required: false }, { id: 'pe', label: 'Pé', type: 'text', required: false }],
    categories: [{
      id: 'tipo', name: 'Tipo', checklist: ['Soft', 'Selada', 'Firme'],
      fields: [{ id: 'larg', label: 'Largura', type: 'measure', unit: 'cm', required: false }],
      subcategories: [{ id: 'braco', name: 'Braço', fields: [], checklist: ['Reto', 'Curvo'] }],
    }],
  }],
};
const obs = (specs: object) => printableSpecs(JSON.stringify(specs));

describe('Obs do item no orçamento impresso', () => {
  it('lista só as opções marcadas e os campos preenchidos', () => {
    const answers = { tecido: 'Linho', pe: '  ', larg: '80', 'tipo:check:0': true, 'tipo:check:1': false, 'tipo:check:2': true, 'braco:check:1': true };
    expect(obs({ ...buildCustomSpecs(modelo, answers), visualReference: 'https://x/y.png', observations: 'Entregar até sexta' })).toBe(
      'Tecido: Linho\nTipo: Soft, Firme\nTipo / Braço: Curvo\nMedidas: Largura: 80 cm\nObservações: Entregar até sexta',
    );
  });

  it('nada marcado nem preenchido: sem texto', () => {
    expect(obs(buildCustomSpecs(modelo, { 'tipo:check:0': false, tecido: '' }))).toBe('');
    expect(obs({ foam: [], arm: { types: [], berola: { has: false } }, modules: [], observations: '' })).toBe('');
    expect(printableSpecs('  ')).toBe('');
    expect(printableSpecs(undefined)).toBe('');
  });

  it.each(['Marcenaria parceira, 80 cm', '80', '{medida a confirmar}', '[urgente]', 'Linha 1\nLinha 2'])('texto livre "%s" fica como está', texto =>
    expect(printableSpecs(texto)).toBe(texto));

  it('orçamento antigo sem snapshot usa o resumo gravado, sem os itens desmarcados', () => {
    expect(obs({
      custom: true, modelId: 'm-removido', modelName: 'Mesa antiga', modelVersion: 2, answers: { 'f-ref': 'Freijó' },
      description: 'Modelo: Mesa antiga (v2)\nTipo - Checklist: ✓ Soft, ○ Selada', measures: 'Largura: 80 cm', material: 'Freijó', observations: 'Entregar até sexta',
    })).toBe('Modelo: Mesa antiga (v2)\nTipo: Soft\nMedidas: Largura: 80 cm\nMaterial: Freijó\nObservações: Entregar até sexta');
    expect(obs({ custom: true, modelName: 'Mesa antiga', modelVersion: 2 })).toBe('Modelo: Mesa antiga v2');
  });

  it('ficha antiga de estofado mostra só o que foi preenchido', () => {
    expect(obs({
      model: 'Retrátil', foam: ['Soft'], arm: { types: ['Reto'], berola: { has: true, size: '5' } }, seatConfig: { types: [], ponto: true },
      backrestConfig: { types: [], berola: { has: false } }, modules: ['1', '2'], seatsCount: [], observations: 'Pé preto',
    })).toBe('Modelo: Retrátil\nEspuma: Soft\nBraço: Reto, Berola: 5cm\nAssento: Com ponto\nMódulos: 1 + 2\nObservações: Pé preto');
  });
});
