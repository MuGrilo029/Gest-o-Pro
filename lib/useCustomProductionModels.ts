import { useCallback, useEffect, useState } from 'react';
import { supabase } from './supabase';
import {
  CustomProductionModel,
  SaveCustomProductionResult,
  deleteCustomProductionModels,
  loadCustomProductionModels,
  saveCustomProductionModels,
} from './customProductionModels';

const errorText = (error: unknown) => (error instanceof Error && error.message) || 'Erro desconhecido.';

// Cada gravação envia a lista da tela. Uma por vez: fora de ordem, a lista antiga venceria a nova.
let saveQueue: Promise<unknown> = Promise.resolve();
const latestByStore = new Map<string, CustomProductionModel[]>();
// Exclusões pedidas pela tela e ainda não gravadas. Só saem daqui depois que o banco confirma a exclusão.
const pendingDeletesByStore = new Map<string, Set<string>>();
// Sobe a cada pedido com exclusão. Resultado antigo só vale se nenhuma exclusão nova foi pedida depois dele.
const deleteVersionByStore = new Map<string, number>();
let lastSave: { storeId: string; list: CustomProductionModel[]; version: number; result: SaveCustomProductionResult } | null = null;

/**
 * Grava em fila: exclui os ids pedidos explicitamente e faz upsert da lista. Nunca apaga o que não foi excluído.
 * Pedidos que esperavam na fila gravam só a lista mais recente e recebem o mesmo resultado.
 */
export const saveStoreModels = (
  storeId: string,
  models: CustomProductionModel[],
  deletedIds: string[] = [],
): Promise<SaveCustomProductionResult> => {
  latestByStore.set(storeId, models);
  const pending = pendingDeletesByStore.get(storeId) ?? new Set<string>();
  deletedIds.forEach(id => pending.add(id));
  pendingDeletesByStore.set(storeId, pending);
  if (deletedIds.length > 0) deleteVersionByStore.set(storeId, (deleteVersionByStore.get(storeId) ?? 0) + 1);
  const run = saveQueue.then(async () => {
    const list = latestByStore.get(storeId) as CustomProductionModel[];
    const version = deleteVersionByStore.get(storeId) ?? 0;
    if (lastSave?.storeId === storeId && lastSave.list === list && lastSave.version === version) return lastSave.result;
    let result: SaveCustomProductionResult;
    try {
      // Id que voltou à lista não é mais exclusão.
      const keep = new Set(list.map(model => model.id));
      const toDelete = [...pending].filter(id => !keep.has(id));
      result = await deleteCustomProductionModels(supabase, storeId, toDelete);
      if (result.ok) {
        toDelete.forEach(id => pending.delete(id));
        result = await saveCustomProductionModels(supabase, storeId, list);
      }
    } catch (error) {
      result = { ok: false, error: errorText(error) };
    }
    lastSave = { storeId, list, version, result };
    return result;
  });
  saveQueue = run;
  return run;
};

/** Lê depois das gravações pendentes, para não trazer uma lista anterior a elas. */
export const fetchStoreModels = async (storeId: string): Promise<CustomProductionModel[]> => {
  await saveQueue;
  return loadCustomProductionModels(supabase, storeId);
};

const NO_MODELS: CustomProductionModel[] = [];

/** Modelos da loja para telas de leitura. Sem storeId não consulta nada. */
export const useCustomProductionModels = (storeId?: string) => {
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{ key: string; models: CustomProductionModel[]; error: string | null } | null>(null);
  const key = storeId ? `${storeId}:${attempt}` : null;

  useEffect(() => {
    if (!storeId || !key) return;
    let cancelled = false;
    fetchStoreModels(storeId).then(
      models => { if (!cancelled) setResult({ key, models, error: null }); },
      error => { if (!cancelled) setResult({ key, models: NO_MODELS, error: errorText(error) }); },
    );
    return () => { cancelled = true; };
  }, [storeId, key]);

  // Resultado de outra loja ou de outra tentativa não vale para a atual.
  const current = key && result?.key === key ? result : null;
  const reload = useCallback(() => setAttempt(n => n + 1), []);
  return { models: current?.models ?? NO_MODELS, loading: !!key && !current, error: current?.error ?? null, reload };
};
