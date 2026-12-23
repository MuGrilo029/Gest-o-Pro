import { afterEach, describe, expect, it, vi } from 'vitest';
import { lazyScreen, preloadWhenIdle } from '../lib/lazyScreen';

const Tela = () => null;
const comNavegador = (connection?: any) => {
  vi.stubGlobal('navigator', { connection });
  vi.stubGlobal('window', { requestIdleCallback: (cb: () => void) => setTimeout(cb, 0) });
};
afterEach(() => vi.unstubAllGlobals());

describe('telas baixadas antes do clique', () => {
  it('baixa o arquivo uma vez só, mesmo pedindo várias vezes', async () => {
    const loader = vi.fn(async () => ({ Tela }));
    const screen = lazyScreen(loader, 'Tela');
    await Promise.all([screen.preload(), screen.preload()]);
    await screen.preload();
    expect(loader).toHaveBeenCalledTimes(1);
  });

  it('falha ao adiantar não vira erro para o usuário, e a próxima tentativa baixa de novo', async () => {
    const loader = vi.fn<() => Promise<{ Tela: typeof Tela }>>()
      .mockRejectedValueOnce(new Error('sem internet'))
      .mockResolvedValue({ Tela });
    const screen = lazyScreen(loader, 'Tela');
    await expect(screen.preload()).resolves.toBeUndefined();
    await screen.preload();
    expect(loader).toHaveBeenCalledTimes(2);
  });

  it('baixa uma de cada vez, na ordem, e para quando é cancelado', async () => {
    comNavegador();
    const order: string[] = [];
    let cancel = () => {};
    const make = (name: string) => lazyScreen(async () => { order.push(name); if (name === 'b') cancel(); return { Tela }; }, 'Tela');
    cancel = preloadWhenIdle([make('a'), make('b'), make('c')]);
    await vi.waitFor(() => expect(order).toEqual(['a', 'b']));
    await new Promise(r => setTimeout(r, 20));
    expect(order).toEqual(['a', 'b']);
  });

  it.each([{ saveData: true }, { effectiveType: '2g' }, { effectiveType: 'slow-2g' }])('não gasta dados com %o', async connection => {
    comNavegador(connection);
    const loader = vi.fn(async () => ({ Tela }));
    preloadWhenIdle([lazyScreen(loader, 'Tela')]);
    await new Promise(r => setTimeout(r, 20));
    expect(loader).not.toHaveBeenCalled();
  });
});
