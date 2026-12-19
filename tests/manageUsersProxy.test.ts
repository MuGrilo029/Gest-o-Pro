import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ invoke: vi.fn(), getSession: vi.fn() }));
vi.mock('../lib/supabase', () => ({
  supabase: { functions: { invoke: mocks.invoke }, auth: { getSession: mocks.getSession } },
}));

import { POST } from '../api/manage-users';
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

  it('a ponte só responde no endereço de teste e não repassa cookies', async () => {
    const fetchMock = vi.fn().mockResolvedValue(reply(403, { error: 'x' }));
    vi.stubGlobal('fetch', fetchMock);
    const call = (host: string, auth = true) => POST(new Request('https://x/api/manage-users', {
      method: 'POST', body: '{"action":"delete_store"}',
      headers: { host, cookie: '_vercel_jwt=segredo', apikey: 'anon', ...(auth ? { authorization: 'Bearer tok' } : {}) },
    }));
    expect((await call('gest-o-pro-three.vercel.app')).status).toBe(404);
    expect((await call(TEST_HOST, false)).status).toBe(401);
    expect(fetchMock).not.toHaveBeenCalled();
    expect((await call(TEST_HOST)).status).toBe(403);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('https://yfyckreoprwfwhjadfkl.supabase.co/functions/v1/manage-users');
    expect(init.headers).toEqual({ 'Content-Type': 'application/json', Authorization: 'Bearer tok', apikey: 'anon' });
    expect(init.body).toBe('{"action":"delete_store"}');
  });
});
