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

/** Prefixo das chaves de localStorage dos modelos. Usado também na limpeza de sessão (cacheSecurity). */
export const CUSTOM_PRODUCTION_STORAGE_PREFIX = 'gestao-pro:custom-production-models:';

/** Chave do localStorage de uma loja. Sem storeId não existe chave: não há leitura nem gravação. */
export const customProductionStorageKey = (storeId: string) => `${CUSTOM_PRODUCTION_STORAGE_PREFIX}${storeId}`;

/**
 * Lê os modelos da loja. Sem storeId, ou sem nada gravado, devolve lista vazia.
 * Não há modelo padrão: a loja precisa criar os próprios modelos em Configurações.
 */
export const loadCustomProductionModels = (storeId?: string): CustomProductionModel[] => {
  if (!storeId || typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(customProductionStorageKey(storeId));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
};

/** Grava os modelos da loja. Devolve false (e não grava) quando não há storeId. */
export const saveCustomProductionModels = (storeId: string | undefined, models: CustomProductionModel[]): boolean => {
  if (!storeId || typeof window === 'undefined') return false;
  window.localStorage.setItem(customProductionStorageKey(storeId), JSON.stringify(models));
  return true;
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

/** Motivos pelos quais o modelo não pode ser publicado. Lista vazia = pode publicar. */
export const publishProblems = (model: CustomProductionModel): string[] => {
  const hasFieldStructure = model.blocks.some(block =>
    block.categories.some(category =>
      category.fields.length > 0 || (category.subcategories || []).some(sub => sub.fields.length > 0),
    ),
  );
  return hasFieldStructure ? [] : ['Inclua pelo menos um bloco com uma categoria e um campo antes de publicar.'];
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
