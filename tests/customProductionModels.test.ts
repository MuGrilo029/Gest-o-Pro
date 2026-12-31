import { describe, it, expect } from 'vitest';
import {
  CustomProductionBlock,
  CustomProductionDb,
  CustomProductionModel,
  applyModelEdit,
  collectBlockFields,
  deleteCustomProductionModels,
  fromModelRow,
  loadCustomProductionModels,
  moveItem,
  publishModel,
  publishProblems,
  saveCustomProductionModels,
  toModelRow,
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

  it('bloco sem categoria com campo direto publica (ex.: bloco Medida com um campo numérico)', () => {
    const model = emptyStructure();
    model.blocks = [{ id: 'b1', name: 'Medida', categories: [], fields: [{ id: 'f1', label: 'Altura', type: 'number', required: true }] }];
    expect(publishProblems(model)).toEqual([]);
    const result = publishModel(model);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.model.blocks[0].fields).toEqual([{ id: 'f1', label: 'Altura', type: 'number', required: true }]);
  });

  it('bloco sem categoria e sem nenhum campo não publica', () => {
    const model = emptyStructure();
    model.blocks = [{ id: 'b1', name: 'Medida', categories: [], fields: [] }];
    expect(publishProblems(model)).not.toHaveLength(0);
    expect(publishModel(model).ok).toBe(false);
  });

  it('campos obrigatórios do bloco e de categorias são todos coletados', () => {
    const block: CustomProductionBlock = {
      id: 'b1',
      name: 'Misto',
      fields: [{ id: 'fb', label: 'Peso', type: 'number', required: true }],
      categories: [{
        id: 'c1',
        name: 'Cat',
        fields: [{ id: 'fc', label: 'Cor', type: 'text', required: true }],
        checklist: [],
        subcategories: [{ id: 's1', name: 'Sub', fields: [{ id: 'fs', label: 'Tom', type: 'text' }], checklist: [] }],
      }],
    };
    expect(collectBlockFields(block).map(f => f.id)).toEqual(['fb', 'fc', 'fs']);
    expect(collectBlockFields({ id: 'b2', name: 'Antigo', categories: [] })).toEqual([]);
  });

  it('bloco com campos diretos sobrevive à ida e volta no banco (snapshot de linha)', () => {
    const model = emptyStructure();
    model.blocks = [{ id: 'b1', name: 'Medida', categories: [], fields: [{ id: 'f1', label: 'Altura', type: 'number', unit: 'cm' }] }];
    const published = publishModel({ ...model, status: 'PUBLICADO' });
    expect(published.ok).toBe(true);
    if (published.ok) expect(fromModelRow({ ...toModelRow('loja-1', published.model) })).toEqual(published.model);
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

describe('persistência no banco por loja (fake do cliente Supabase)', () => {
  type Row = Record<string, any>;

  /** Imita o cliente: filtros por igualdade e IN, delete, upsert e select. `writable: false` = RLS nega a escrita (vendedor). */
  const fakeDb = (opts: { rows?: Row[]; writable?: boolean; error?: string } = {}) => {
    const rows: Row[] = opts.rows ?? [];
    const calls: string[] = [];
    const db = {
      rows,
      calls,
      from: (table: string) => {
        calls.push(table);
        const filters: ((r: Row) => boolean)[] = [];
        let op: 'select' | 'delete' | 'upsert' = 'select';
        let payload: Row[] = [];
        const exec = () => {
          if (opts.error) return { data: null, error: { message: opts.error } };
          if (op === 'select') return { data: rows.filter(r => filters.every(f => f(r))), error: null };
          if (!opts.writable) return { data: [], error: null };
          if (op === 'delete') {
            const removed: Row[] = [];
            for (let i = rows.length - 1; i >= 0; i--) if (filters.every(f => f(rows[i]))) removed.push(...rows.splice(i, 1));
            return { data: removed.map(r => ({ id: r.id })), error: null };
          }
          for (const p of payload) {
            const i = rows.findIndex(r => r.store_id === p.store_id && r.id === p.id);
            if (i >= 0) rows[i] = p; else rows.push(p);
          }
          return { data: payload.map(p => ({ id: p.id })), error: null };
        };
        const builder: any = {
          select: () => builder,
          order: () => builder,
          eq: (col: string, val: unknown) => { filters.push(r => r[col] === val); return builder; },
          in: (col: string, vals: unknown[]) => { filters.push(r => vals.includes(r[col])); return builder; },
          delete: () => { op = 'delete'; return builder; },
          upsert: (input: Row[]) => { op = 'upsert'; payload = input; return builder; },
          then: (res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) => Promise.resolve(exec()).then(res, rej),
        };
        return builder;
      },
    };
    return db;
  };
  const asDb = (f: ReturnType<typeof fakeDb>) => f as unknown as CustomProductionDb;

  const linhaDe = (storeId: string, m: CustomProductionModel): Row => ({
    id: m.id, store_id: storeId, name: m.name, status: m.status, version: m.version,
    content: { description: m.description, blocks: m.blocks },
  });

  it('toModelRow e fromModelRow são o caminho de ida e volta do modelo', () => {
    const m = published();
    expect(fromModelRow({ ...toModelRow('loja-1', m) })).toEqual(m);
    expect(toModelRow('loja-1', m)).toMatchObject({ store_id: 'loja-1', content: { description: m.description, blocks: m.blocks } });
  });

  it('linha sem conteúdo vira descrição vazia e sem blocos', () => {
    const m = fromModelRow({ id: 'x', store_id: 'loja-1', name: 'X', status: 'RASCUNHO', version: 1, content: null as any });
    expect(m).toMatchObject({ description: '', blocks: [] });
  });

  it('sem storeId não consulta o banco e devolve lista vazia', async () => {
    const db = fakeDb({ rows: [linhaDe('loja-1', published())] });
    expect(await loadCustomProductionModels(asDb(db), undefined)).toEqual([]);
    expect(db.calls).toEqual([]);
  });

  it('sem nada gravado devolve lista vazia (sem modelo padrão)', async () => {
    expect(await loadCustomProductionModels(asDb(fakeDb()), 'loja-1')).toEqual([]);
  });

  it('lê apenas os modelos da própria loja', async () => {
    const db = fakeDb({ rows: [linhaDe('loja-1', published()), linhaDe('loja-2', { ...published(), id: 'outro' })] });
    expect(await loadCustomProductionModels(asDb(db), 'loja-1')).toEqual([published()]);
  });

  it('erro do banco na leitura é lançado, não vira lista vazia', async () => {
    await expect(loadCustomProductionModels(asDb(fakeDb({ error: 'permission denied' })), 'loja-1')).rejects.toThrow('permission denied');
  });

  it('grava os modelos da loja e lê de volta igual', async () => {
    const db = fakeDb({ writable: true });
    expect(await saveCustomProductionModels(asDb(db), 'loja-1', [published()])).toEqual({ ok: true });
    expect(db.rows).toHaveLength(1);
    expect(db.rows[0]).toMatchObject({ id: 'm1', store_id: 'loja-1', status: 'PUBLICADO', version: published().version });
    expect(await loadCustomProductionModels(asDb(db), 'loja-1')).toEqual([published()]);
  });

  it('gravar a lista não apaga modelo que não está nela (duas abas: a aba desatualizada não apaga o modelo da outra)', async () => {
    // Aba 1 carregou só m1. Aba 2 criou m-outra-aba e gravou. Aba 1 (lista antiga) edita m1 e grava.
    const db = fakeDb({ writable: true, rows: [linhaDe('loja-1', published())] });
    await saveCustomProductionModels(asDb(db), 'loja-1', [published(), { ...published(), id: 'm-outra-aba', name: 'Criado na aba 2' }]);
    const editadaNaAba1 = { ...published(), name: 'Editado na aba 1' };
    expect(await saveCustomProductionModels(asDb(db), 'loja-1', [editadaNaAba1])).toEqual({ ok: true });
    expect(db.rows.map(r => r.id).sort()).toEqual(['m-outra-aba', 'm1']);
    expect(db.rows.find(r => r.id === 'm1')?.name).toBe('Editado na aba 1');
    expect(await loadCustomProductionModels(asDb(db), 'loja-1')).toHaveLength(2);
  });

  it('exclusão remove só os ids pedidos, na loja certa', async () => {
    const outra = linhaDe('loja-2', { ...published(), id: 'velho' });
    const db = fakeDb({ writable: true, rows: [linhaDe('loja-1', published()), linhaDe('loja-1', { ...published(), id: 'velho' }), outra] });
    expect(await deleteCustomProductionModels(asDb(db), 'loja-1', ['velho'])).toEqual({ ok: true });
    expect(db.rows.map(r => `${r.store_id}/${r.id}`).sort()).toEqual(['loja-1/m1', 'loja-2/velho']);
  });

  it('exclusão sem ids não apaga nada, e sem loja devolve erro', async () => {
    const db = fakeDb({ writable: true, rows: [linhaDe('loja-1', published())] });
    expect(await deleteCustomProductionModels(asDb(db), 'loja-1', [])).toEqual({ ok: true });
    expect(await deleteCustomProductionModels(asDb(db), undefined, ['m1'])).toMatchObject({ ok: false });
    expect(db.rows).toHaveLength(1);
  });

  it('exclusão recusada pelo banco (vendedor) devolve erro e mantém o modelo', async () => {
    const db = fakeDb({ writable: false, rows: [linhaDe('loja-1', published())] });
    const r = await deleteCustomProductionModels(asDb(db), 'loja-1', ['m1']);
    expect(r).toEqual({ ok: false, error: expect.stringContaining('Só o dono ou o gerente') });
    expect(db.rows).toHaveLength(1);
  });

  it('id já apagado em outra aba não dá erro na exclusão', async () => {
    const db = fakeDb({ writable: true, rows: [] });
    expect(await deleteCustomProductionModels(asDb(db), 'loja-1', ['ja-apagado'])).toEqual({ ok: true });
  });

  it('sem storeId não grava e devolve erro', async () => {
    const db = fakeDb({ writable: true });
    const r = await saveCustomProductionModels(asDb(db), undefined, [published()]);
    expect(r.ok).toBe(false);
    expect(db.rows).toHaveLength(0);
  });

  it('vendedor (banco nega a escrita) recebe erro, não sucesso falso', async () => {
    const db = fakeDb({ writable: false });
    const r = await saveCustomProductionModels(asDb(db), 'loja-1', [published()]);
    expect(r).toEqual({ ok: false, error: expect.stringContaining('Só o dono ou o gerente') });
  });

  it('erro do banco na gravação é devolvido com a mensagem', async () => {
    const r = await saveCustomProductionModels(asDb(fakeDb({ writable: true, error: 'violação de check' })), 'loja-1', [published()]);
    expect(r).toEqual({ ok: false, error: 'violação de check' });
  });
});
