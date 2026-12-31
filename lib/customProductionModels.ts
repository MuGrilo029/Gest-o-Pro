import type { SupabaseClient } from '@supabase/supabase-js';

export type CustomProductionFieldType = 'text' | 'number' | 'measure' | 'selection' | 'checklist';

export interface CustomProductionField {
  id: string;
  label: string;
  type: CustomProductionFieldType;
  required?: boolean;
  unit?: string;
  options?: string[];
  checklistItems?: string[];
  placeholder?: string;
  multiline?: boolean;
  min?: string;
  max?: string;
}

export interface CustomProductionSubcategory {
  id: string;
  name: string;
  fields: CustomProductionField[];
  checklist: string[];
}

export interface CustomProductionCategory {
  id: string;
  name: string;
  fields: CustomProductionField[];
  checklist: string[];
  subcategories?: CustomProductionSubcategory[];
}

export interface CustomProductionBlock {
  id: string;
  name: string;
  /** Campos direto no bloco, sem categoria (ex.: bloco "Medida" com um campo numérico). Ausente em modelos antigos. */
  fields?: CustomProductionField[];
  /** Pode ser lista vazia: bloco só com campos diretos. */
  categories: CustomProductionCategory[];
}

export interface CustomProductionModel {
  id: string;
  name: string;
  description: string;
  version: number;
  status: 'RASCUNHO' | 'PUBLICADO';
  blocks: CustomProductionBlock[];
}

/** Tabela no banco (migração 095). Uma linha por modelo; a chave é (store_id, id). */
export const CUSTOM_PRODUCTION_MODELS_TABLE = 'custom_production_models';

/** Linha da tabela. Descrição e blocos ficam em `content` (jsonb). */
export interface CustomProductionModelRow {
  id: string;
  store_id: string;
  name: string;
  status: CustomProductionModel['status'];
  version: number;
  content: { description: string; blocks: CustomProductionBlock[] };
}

/** Parte do cliente Supabase usada aqui. Permite testar sem rede. */
export type CustomProductionDb = Pick<SupabaseClient, 'from'>;

export type SaveCustomProductionResult = { ok: true } | { ok: false; error: string };

/** Converte o modelo da tela na linha do banco da loja. */
export const toModelRow = (storeId: string, model: CustomProductionModel): CustomProductionModelRow & { updated_at: string } => ({
  id: model.id,
  store_id: storeId,
  name: model.name,
  status: model.status,
  version: model.version,
  content: { description: model.description, blocks: model.blocks },
  updated_at: new Date().toISOString(),
});

/** Converte a linha do banco no modelo da tela. Conteúdo ausente vira descrição vazia e sem blocos. */
export const fromModelRow = (row: CustomProductionModelRow): CustomProductionModel => ({
  id: row.id,
  name: row.name,
  description: row.content?.description ?? '',
  version: row.version,
  status: row.status,
  blocks: Array.isArray(row.content?.blocks) ? row.content.blocks : [],
});

/**
 * Lê os modelos da loja no banco, em ordem de criação.
 * Sem storeId devolve lista vazia e não consulta nada. Erro do banco é lançado.
 * Não há modelo padrão: a loja cria os próprios modelos em Configurações.
 */
export const loadCustomProductionModels = async (db: CustomProductionDb, storeId?: string): Promise<CustomProductionModel[]> => {
  if (!storeId) return [];
  const { data, error } = await db
    .from(CUSTOM_PRODUCTION_MODELS_TABLE)
    .select('id, store_id, name, status, version, content')
    .eq('store_id', storeId)
    .order('created_at', { ascending: true });
  if (error) throw new Error(error.message);
  return ((data ?? []) as CustomProductionModelRow[]).map(fromModelRow);
};

/**
 * Grava (insere ou atualiza) os modelos enviados. Nunca apaga: modelo que não está na lista continua no banco,
 * porque pode ter sido criado em outra aba ou aparelho depois que esta tela carregou.
 * Para apagar, use `deleteCustomProductionModels` com os ids excluídos explicitamente.
 * Quem pode gravar é decidido pelo banco (RLS da 095: dono e gerente, com custom_production ligado).
 * Se o banco não gravar todas as linhas (vendedor, por exemplo), devolve erro em vez de fingir sucesso.
 */
export const saveCustomProductionModels = async (
  db: CustomProductionDb,
  storeId: string | undefined,
  models: CustomProductionModel[],
): Promise<SaveCustomProductionResult> => {
  if (!storeId) return { ok: false, error: 'Loja não identificada.' };
  if (models.length === 0) return { ok: true };

  const rows = models.map(model => toModelRow(storeId, model));
  const { data, error } = await db
    .from(CUSTOM_PRODUCTION_MODELS_TABLE)
    .upsert(rows, { onConflict: 'store_id,id' })
    .select('id');
  if (error) return { ok: false, error: error.message };
  if (((data ?? []) as unknown[]).length !== rows.length) {
    return { ok: false, error: 'Alguns modelos não foram gravados. Só o dono ou o gerente pode alterar os modelos.' };
  }
  return { ok: true };
};

/** Apaga da loja somente os modelos com estes ids (excluídos explicitamente na tela). Lista vazia não apaga nada. */
export const deleteCustomProductionModels = async (
  db: CustomProductionDb,
  storeId: string | undefined,
  ids: string[],
): Promise<SaveCustomProductionResult> => {
  if (!storeId) return { ok: false, error: 'Loja não identificada.' };
  if (ids.length === 0) return { ok: true };

  // Conta o que existe antes: id já apagado em outra aba não é erro. Sob RLS, delete negado não dá erro, só 0 linhas.
  const { data: found, error: readError } = await db
    .from(CUSTOM_PRODUCTION_MODELS_TABLE)
    .select('id')
    .eq('store_id', storeId)
    .in('id', ids);
  if (readError) return { ok: false, error: readError.message };
  const existing = (found ?? []) as unknown[];
  if (existing.length === 0) return { ok: true };

  const { data, error } = await db
    .from(CUSTOM_PRODUCTION_MODELS_TABLE)
    .delete()
    .eq('store_id', storeId)
    .in('id', ids)
    .select('id');
  if (error) return { ok: false, error: error.message };
  if (((data ?? []) as unknown[]).length !== existing.length) {
    return { ok: false, error: 'Não foi possível excluir o modelo. Só o dono ou o gerente pode alterar os modelos.' };
  }
  return { ok: true };
};

export const newCustomProductionId = (prefix: string) => `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

/**
 * Aplica uma edição a um modelo, com a regra de versão:
 * - modelo PUBLICADO: vira RASCUNHO e a versão sobe 1 (a produção antiga continua ligada à versão que usou);
 * - modelo RASCUNHO: continua RASCUNHO e a versão não muda.
 * `mutate` recebe uma cópia e só mexe no conteúdo (blocos, categorias, campos, checklists, ordem).
 * Status e versão que o `mutate` devolver são ignorados: quem decide é esta função.
 */
export const applyModelEdit = <T extends CustomProductionModel>(model: T, mutate: (draft: T) => T): T => {
  const draft = mutate(JSON.parse(JSON.stringify(model)) as T);
  if (model.status === 'PUBLICADO') {
    return { ...draft, status: 'RASCUNHO', version: model.version + 1 };
  }
  return { ...draft, status: model.status, version: model.version };
};

/** Todos os campos de um bloco: campos diretos, de categorias e de subcategorias. */
export const collectBlockFields = (block: CustomProductionBlock): CustomProductionField[] => [
  ...(block.fields ?? []),
  ...block.categories.flatMap(category => [
    ...category.fields,
    ...(category.subcategories ?? []).flatMap(sub => sub.fields),
  ]),
];

/** Motivos pelos quais o modelo não pode ser publicado. Lista vazia = pode publicar. */
export const publishProblems = (model: CustomProductionModel): string[] => {
  const hasField = model.blocks.some(block => collectBlockFields(block).length > 0);
  return hasField ? [] : ['Inclua pelo menos um bloco com um campo (direto no bloco ou em uma categoria) antes de publicar.'];
};

/** Publica o modelo se a validação passar. Não altera o modelo original. */
export const publishModel = <T extends CustomProductionModel>(
  model: T,
): { ok: true; model: T } | { ok: false; problems: string[] } => {
  const problems = publishProblems(model);
  if (problems.length) return { ok: false, problems };
  return { ok: true, model: { ...model, status: 'PUBLICADO' } };
};

/** Move o item de `from` para `to`. Devolve sempre uma cópia; índice fora da faixa não altera a ordem. */
export const moveItem = <T>(items: T[], from: number, to: number): T[] => {
  const next = [...items];
  if (from === to || from < 0 || to < 0 || from >= next.length || to >= next.length) return next;
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item);
  return next;
};
