import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';

const mocks = vi.hoisted(() => ({ invoke: vi.fn(), getSession: vi.fn() }));
vi.mock('../lib/supabase', () => ({
  supabase: { functions: { invoke: mocks.invoke }, auth: { getSession: mocks.getSession } },
}));

import { callManageUsers, TEST_HOST, usesTestProxy } from '../lib/teamApi';

const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });

describe('manage-users no endereço de teste', () => {
  beforeEach(() => {
    mocks.invoke.mockReset().mockResolvedValue({ data: { ok: true }, error: null });
    mocks.getSession.mockReset().mockResolvedValue({ data: { session: { access_token: 'tok' } } });
  });
  afterEach(() => vi.unstubAllGlobals());

  it('só o endereço fixo da branch teste usa a rota do próprio site', () => {
    expect(usesTestProxy(TEST_HOST)).toBe(true);
    for (const h of ['gest-o-pro-three.vercel.app', 'localhost', `x-${TEST_HOST}`, `${TEST_HOST}.evil.com`]) expect(usesTestProxy(h)).toBe(false);
  });

  it('no endereço publicado continua chamando o Supabase direto', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('window', { location: { hostname: 'gest-o-pro-three.vercel.app' } });
    vi.stubGlobal('fetch', fetchMock);
    await callManageUsers({ action: 'delete_store' });
    expect(mocks.invoke).toHaveBeenCalledWith('manage-users', { body: { action: 'delete_store' } });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('no teste manda a sessão e devolve a resposta ou o erro do servidor', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(reply(200, { ok: true, done: true })).mockResolvedValueOnce(reply(403, { error: 'Apenas o administrador da plataforma pode fazer isso.' }))
      .mockRejectedValueOnce(new TypeError('Failed to fetch'));
    vi.stubGlobal('window', { location: { hostname: TEST_HOST } });
    vi.stubGlobal('fetch', fetchMock);
    await expect(callManageUsers({ action: 'delete_store' })).resolves.toEqual({ ok: true, done: true });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('/api/manage-users');
    expect(init.headers.Authorization).toBe('Bearer tok');
    await expect(callManageUsers({ action: 'delete_store' })).rejects.toThrow('Apenas o administrador');
    await expect(callManageUsers({ action: 'delete_store' })).rejects.toThrow('Não foi possível falar com o servidor');
    expect(mocks.invoke).not.toHaveBeenCalled();
  });

  it('sem sessão não chama o servidor', async () => {
    const fetchMock = vi.fn();
    mocks.getSession.mockResolvedValue({ data: { session: null } });
    vi.stubGlobal('window', { location: { hostname: TEST_HOST } });
    vi.stubGlobal('fetch', fetchMock);
    await expect(callManageUsers({ action: 'delete_store' })).rejects.toThrow('Faça login novamente');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('o repasse na Vercel vale só para o endereço de teste', () => {
    const { rewrites } = JSON.parse(fs.readFileSync('vercel.json', 'utf8'));
    expect(rewrites).toHaveLength(1);
    expect(rewrites[0].source).toBe('/api/manage-users');
    expect(rewrites[0].has).toEqual([{ type: 'host', value: TEST_HOST }]);
  });
});
