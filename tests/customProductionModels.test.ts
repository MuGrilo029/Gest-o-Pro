import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import {
  CustomProductionModel,
  applyModelEdit,
  customProductionStorageKey,
  loadCustomProductionModels,
  moveItem,
  publishModel,
  publishProblems,
  saveCustomProductionModels,
} from '../lib/customProductionModels';

const published = (): CustomProductionModel => ({
  id: 'm1',
  name: 'Sofá sob medida',
  description: '',
  version: 3,
  status: 'PUBLICADO',
  blocks: [
    {
      id: 'b1',
      name: 'Medidas',
      categories: [
        {
          id: 'c1',
          name: 'Ambiente',
          fields: [{ id: 'f1', label: 'Largura', type: 'measure', unit: 'cm' }],
          checklist: ['Medidas conferidas'],
        },
      ],
    },
  ],
});

const draft = (): CustomProductionModel => ({ ...published(), status: 'RASCUNHO', version: 1 });

const emptyStructure = (): CustomProductionModel => ({ ...draft(), blocks: [] });

describe('applyModelEdit (versão e rascunho)', () => {
  it('ao editar campo de modelo publicado: vira RASCUNHO e sobe a versão', () => {
    const next = applyModelEdit(published(), (m) => {
      m.blocks[0].categories[0].fields[0].label = 'Largura útil';
      return m;
    });
    expect(next.status).toBe('RASCUNHO');
    expect(next.version).toBe(4);
    expect(next.blocks[0].categories[0].fields[0].label).toBe('Largura útil');
  });

  it('não altera o modelo original (cópia)', () => {
    const original = published();
    applyModelEdit(original, (m) => {
      m.blocks.push({ id: 'b2', name: 'Novo', categories: [] });
      return m;
    });
    expect(original.blocks).toHaveLength(1);
    expect(original.status).toBe('PUBLICADO');
    expect(original.version).toBe(3);
  });

  it.each([
    ['bloco', (m: CustomProductionModel) => { m.blocks.push({ id: 'b2', name: 'Novo', categories: [] }); return m; }],
    ['categoria', (m: CustomProductionModel) => { m.blocks[0].categories.push({ id: 'c2', name: 'X', fields: [], checklist: [] }); return m; }],
    ['subcategoria', (m: CustomProductionModel) => {
      m.blocks[0].categories[0].subcategories = [{ id: 's1', name: 'Braço', fields: [], checklist: [] }];
      return m;
    }],
    ['checklist', (m: CustomProductionModel) => { m.blocks[0].categories[0].checklist.push('Novo item'); return m; }],
    ['mover', (m: CustomProductionModel) => { m.blocks[0].categories[0].checklist.reverse(); return m; }],
  ])('edição de %s em publicado também vira RASCUNHO com versão +1', (_, mutate) => {
    const next = applyModelEdit(published(), mutate);
    expect(next.status).toBe('RASCUNHO');
    expect(next.version).toBe(4);
  });

  it('edição em RASCUNHO mantém status e versão', () => {
    const next = applyModelEdit(draft(), (m) => {
      m.name = 'Outro nome';
      return m;
    });
    expect(next.status).toBe('RASCUNHO');
    expect(next.version).toBe(1);
    expect(next.name).toBe('Outro nome');
  });

  it('ignora status e versão devolvidos pelo mutate', () => {
    const next = applyModelEdit(published(), (m) => ({ ...m, status: 'PUBLICADO', version: 99 }));
    expect(next.status).toBe('RASCUNHO');
    expect(next.version).toBe(4);
  });
});

describe('publicação', () => {
  it('exige pelo menos um bloco com categoria e campo', () => {
    expect(publishProblems(emptyStructure())).not.toHaveLength(0);
    expect(publishProblems(published())).toEqual([]);
  });

  it('bloco com categoria sem nenhum campo não publica', () => {
    const model = emptyStructure();
    model.blocks = [{ id: 'b1', name: 'Vazio', categories: [{ id: 'c1', name: 'Cat', fields: [], checklist: ['x'] }] }];
    expect(publishProblems(model)).not.toHaveLength(0);
    const result = publishModel(model);
    expect(result.ok).toBe(false);
  });

  it('campo só dentro de subcategoria conta como campo', () => {
    const model = emptyStructure();
    model.blocks = [{
      id: 'b1',
      name: 'Bloco',
      categories: [{
        id: 'c1',
        name: 'Cat',
        fields: [],
        checklist: [],
        subcategories: [{ id: 's1', name: 'Sub', fields: [{ id: 'f1', label: 'Cor', type: 'text' }], checklist: [] }],
      }],
    }];
    expect(publishProblems(model)).toEqual([]);
  });

  it('publicar com estrutura válida marca PUBLICADO sem mudar a versão nem o original', () => {
    const model = draft();
    const result = publishModel(model);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.model.status).toBe('PUBLICADO');
      expect(result.model.version).toBe(1);
    }
    expect(model.status).toBe('RASCUNHO');
  });

  it('ciclo: publicado → edita (rascunho, v+1) → publica (publicado na nova versão)', () => {
    const edited = applyModelEdit(published(), (m) => m);
    const result = publishModel(edited);
    expect(result.ok && result.model.status).toBe('PUBLICADO');
    expect(result.ok && result.model.version).toBe(4);
  });

  it('publicar modelo já PUBLICADO sem mudanças não sobe a versão', () => {
    const model = published();
    const result = publishModel(model);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.model.status).toBe('PUBLICADO');
      expect(result.model.version).toBe(3);
    }
  });
});

describe('moveItem', () => {
  it('move item para frente e para trás sem alterar o array original', () => {
    const list = ['a', 'b', 'c'];
    expect(moveItem(list, 0, 2)).toEqual(['b', 'c', 'a']);
    expect(moveItem(list, 2, 0)).toEqual(['c', 'a', 'b']);
    expect(list).toEqual(['a', 'b', 'c']);
  });

  it('índice fora da faixa ou igual devolve a mesma ordem', () => {
    expect(moveItem(['a', 'b'], 0, 0)).toEqual(['a', 'b']);
    expect(moveItem(['a', 'b'], -1, 1)).toEqual(['a', 'b']);
    expect(moveItem(['a', 'b'], 0, 5)).toEqual(['a', 'b']);
  });
});

describe('armazenamento por loja', () => {
  const storage = new Map<string, string>();

  beforeEach(() => {
    storage.clear();
    (globalThis as any).window = {
      localStorage: {
        getItem: (k: string) => (storage.has(k) ? storage.get(k)! : null),
        setItem: (k: string, v: string) => { storage.set(k, v); },
        removeItem: (k: string) => { storage.delete(k); },
      },
    };
  });

  afterEach(() => {
    delete (globalThis as any).window;
  });

  it('chave é sempre por loja, sem fallback "demo"', () => {
    expect(customProductionStorageKey('loja-1')).toBe('gestao-pro:custom-production-models:loja-1');
    expect(customProductionStorageKey('loja-1')).not.toContain('demo');
  });

  it('sem storeId não lê nem grava nada', () => {
    expect(saveCustomProductionModels(undefined, [published()])).toBe(false);
    expect(saveCustomProductionModels('', [published()])).toBe(false);
    expect(storage.size).toBe(0);
    expect(loadCustomProductionModels(undefined)).toEqual([]);
  });

  it('sem nada gravado devolve lista vazia (sem modelo padrão)', () => {
    expect(loadCustomProductionModels('loja-1')).toEqual([]);
  });

  it('grava e lê apenas da própria loja', () => {
    expect(saveCustomProductionModels('loja-1', [published()])).toBe(true);
    expect(loadCustomProductionModels('loja-1')).toEqual([published()]);
    expect(loadCustomProductionModels('loja-2')).toEqual([]);
  });

  it('JSON corrompido devolve lista vazia', () => {
    storage.set(customProductionStorageKey('loja-1'), '{não é json');
    expect(loadCustomProductionModels('loja-1')).toEqual([]);
  });
});
