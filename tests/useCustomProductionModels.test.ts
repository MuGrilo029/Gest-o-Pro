import { beforeEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({
  del: vi.fn(),
  save: vi.fn(),
}));

vi.mock('../lib/supabase', () => ({ supabase: {} }));
vi.mock('../lib/customProductionModels', async importOriginal => ({
  ...(await importOriginal<typeof import('../lib/customProductionModels')>()),
  deleteCustomProductionModels: (_db: unknown, storeId: string, ids: string[]) => api.del(storeId, ids),
  saveCustomProductionModels: (_db: unknown, storeId: string, models: unknown) => api.save(storeId, models),
}));

import { saveStoreModels } from '../lib/useCustomProductionModels';

const modelo = (id: string) => ({
  id, name: id, description: '', version: 1, status: 'RASCUNHO' as const, blocks: [],
});

const adiado = <T,>() => {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>(r => { resolve = r; });
  return { promise, resolve };
};

beforeEach(() => {
  api.del.mockReset().mockResolvedValue({ ok: true });
  api.save.mockReset().mockResolvedValue({ ok: true });
});

describe('saveStoreModels: reuso de resultado', () => {
  it('exclusão pedida com a mesma lista já gravada é executada, não devolve ok sem apagar', async () => {
    const lista = [modelo('m1')];
    await saveStoreModels('loja-reuso-1', lista);
    expect(api.del).toHaveBeenCalledTimes(1);

    const result = await saveStoreModels('loja-reuso-1', lista, ['m2']);

    expect(result).toEqual({ ok: true });
    expect(api.del).toHaveBeenCalledTimes(2);
    expect(api.del).toHaveBeenLastCalledWith('loja-reuso-1', ['m2']);
  });

  it('exclusão que falha na segunda vez com a mesma lista devolve o erro, não o ok anterior', async () => {
    const lista = [modelo('m1')];
    await saveStoreModels('loja-reuso-2', lista);
    api.del.mockResolvedValueOnce({ ok: false, error: 'falha de rede' });

    const result = await saveStoreModels('loja-reuso-2', lista, ['m2']);

    expect(result).toEqual({ ok: false, error: 'falha de rede' });
    expect(api.del).toHaveBeenLastCalledWith('loja-reuso-2', ['m2']);
  });

  it('pedidos enfileirados com a mesma lista e sem exclusão nova gravam uma vez só', async () => {
    const lista = [modelo('m1')];
    const primeiraExclusao = adiado<{ ok: true }>();
    api.del.mockReturnValueOnce(primeiraExclusao.promise);

    const primeiro = saveStoreModels('loja-reuso-3', lista);
    const segundo = saveStoreModels('loja-reuso-3', lista);
    primeiraExclusao.resolve({ ok: true });

    const [r1, r2] = await Promise.all([primeiro, segundo]);
    expect(r1).toEqual({ ok: true });
    expect(r2).toEqual({ ok: true });
    expect(api.save).toHaveBeenCalledTimes(1);
  });
});
