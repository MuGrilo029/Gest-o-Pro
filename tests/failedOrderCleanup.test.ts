import { beforeEach, describe, expect, it, vi } from 'vitest';
import { handleFailedOrder } from '../lib/failedOrderCleanup';

const PATHS = ['store-1/a.pdf', 'store-1/b.png'];
const lookup = vi.fn();
const eq = vi.fn(() => ({ maybeSingle: lookup }));
const remove = vi.fn();
const client = {
  from: () => ({ select: () => ({ eq }) }),
  storage: { from: () => ({ remove }) },
} as any;
const run = (orderId: string | null, paths = PATHS) => handleFailedOrder(client, 'producao-anexos', orderId, paths);

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, 'error').mockImplementation(() => {});
  remove.mockResolvedValue({ data: PATHS.map(name => ({ name })), error: null });
});

describe('falha ao criar OS com anexos', () => {
  it('OS existe no servidor: não apaga e avisa que foi registrada', async () => {
    lookup.mockResolvedValue({ data: { id: 'os-1' }, error: null });
    const r = await run('os-1');
    expect(eq).toHaveBeenCalledWith('id', 'os-1');
    expect(r.status).toBe('exists');
    expect(r.message).toContain('foi registrada');
    expect(remove).not.toHaveBeenCalled();
  });

  it('consulta devolve erro: não apaga e avisa', async () => {
    lookup.mockResolvedValue({ data: null, error: { message: 'timeout' } });
    const r = await run('os-1');
    expect(r.status).toBe('unknown');
    expect(r.message).toContain('Não foi possível confirmar');
    expect(r.message).toContain('mantidos');
    expect(remove).not.toHaveBeenCalled();
  });

  it('consulta lança exceção: não apaga', async () => {
    lookup.mockRejectedValue(new TypeError('Failed to fetch'));
    expect((await run('os-1')).status).toBe('unknown');
    expect(remove).not.toHaveBeenCalled();
  });

  it('OS confirmada como inexistente: apaga os anexos', async () => {
    lookup.mockResolvedValue({ data: null, error: null });
    const r = await run('os-1');
    expect(remove).toHaveBeenCalledWith(PATHS);
    expect(r.message).toContain('foram removidos');
  });

  it('falha antes de enviar a OS: apaga sem consultar', async () => {
    await run(null);
    expect(lookup).not.toHaveBeenCalled();
    expect(remove).toHaveBeenCalledWith(PATHS);
  });

  it.each([
    ['sem permissão (lista vazia)', () => remove.mockResolvedValue({ data: [], error: null })],
    ['erro devolvido', () => remove.mockResolvedValue({ data: null, error: { message: 'x' } })],
    ['exceção', () => remove.mockRejectedValue(new Error('rede'))],
  ])('remoção não concluída, %s: avisa sobre órfãos', async (_nome, arrange) => {
    lookup.mockResolvedValue({ data: null, error: null });
    arrange();
    expect((await run('os-1')).message).toContain('órfãos');
  });

  it('sem anexos: não chama o Storage', async () => {
    lookup.mockResolvedValue({ data: null, error: null });
    await run('os-1', []);
    expect(remove).not.toHaveBeenCalled();
  });
});
