import { beforeAll, afterAll, describe, expect, it } from 'vitest';
import { createTestDb, type TestDb } from './harness';
import { loadManageUsers } from '../doubles/edgeHarness';

// Decisão 75: dono e gerente redefinem a senha de vendedor e de entregador. Vendedor e entregador não redefinem a de outro.
describe('set_password: senha de entregador (decisão 75)', () => {
  let t: TestDb;
  let fn: Awaited<ReturnType<typeof loadManageUsers>>;
  let boss: string;
  let gerente: string;
  let vendedor: string;
  let vendedor2: string;
  let entregador: string;
  let entregador2: string;
  let dono2: string;
  let store: string;

  // Timeout explícito de 60s: o setup do PGlite + edge double estoura o padrão de 10s quando o vitest roda a suíte completa.
  beforeAll(async () => {
    t = await createTestDb();
    fn = await loadManageUsers(t);
    boss = await t.createUser('dono.senha@teste.local');
    store = await t.createStore('Senhas', boss, { plan: 'avancado' });
    gerente = await t.createUser('gerente.senha@teste.local');
    vendedor = await t.createUser('vendedor.senha@teste.local');
    vendedor2 = await t.createUser('vendedor2.senha@teste.local');
    entregador = await t.createUser('entregador.senha@teste.local');
    entregador2 = await t.createUser('entregador2.senha@teste.local');
    dono2 = await t.createUser('dono2.senha@teste.local');
    await t.addMember(store, gerente, 'MANAGER');
    await t.addMember(store, vendedor, 'SELLER');
    await t.addMember(store, vendedor2, 'SELLER');
    await t.sql(`INSERT INTO public.store_members (store_id, user_id, role) VALUES ($1, $2, 'ENTREGADOR')`, [store, entregador]);
    await t.sql(`INSERT INTO public.store_members (store_id, user_id, role) VALUES ($1, $2, 'ENTREGADOR')`, [store, entregador2]);
  }, 60_000);

  afterAll(async () => { await t.close(); });

  const redefine = (who: string, userId: string) =>
    fn.call(who, { action: 'set_password', store_id: store, user_id: userId, password: 'NovaSenha123' });

  it('dono redefine a senha de entregador', async () => {
    const before = fn.calls.updateUser;
    const res = await redefine(boss, entregador);
    expect(res.status).toBe(200);
    expect(res.body.ok).toBe(true);
    expect(fn.calls.updateUser).toBe(before + 1);
  });

  it('gerente redefine a senha de entregador', async () => {
    const before = fn.calls.updateUser;
    const res = await redefine(gerente, entregador);
    expect(res.status).toBe(200);
    expect(fn.calls.updateUser).toBe(before + 1);
  });

  it('vendedor não redefine a senha de entregador nem de outro vendedor', async () => {
    const before = fn.calls.updateUser;
    expect((await redefine(vendedor, entregador)).status).toBe(403);
    expect((await redefine(vendedor, vendedor2)).status).toBe(403);
    expect(fn.calls.updateUser).toBe(before);
  });

  it('entregador não redefine a senha de outro entregador, de vendedor nem de dono', async () => {
    const before = fn.calls.updateUser;
    expect((await redefine(entregador, entregador2)).status).toBe(403);
    expect((await redefine(entregador, vendedor)).status).toBe(403);
    expect((await redefine(entregador, boss)).status).toBe(403);
    expect(fn.calls.updateUser).toBe(before);
  });

  it('gerente continua sem redefinir a senha de dono', async () => {
    const before = fn.calls.updateUser;
    const res = await redefine(gerente, boss);
    expect(res.status).toBe(403);
    expect(res.body.error).toBe('Dono e gerente só trocam a senha de vendedores e entregadores.');
    expect(fn.calls.updateUser).toBe(before);
  });

  it('regressão: dono redefine a senha de vendedor', async () => {
    const before = fn.calls.updateUser;
    const res = await redefine(boss, vendedor2);
    expect(res.status).toBe(200);
    expect(fn.calls.updateUser).toBe(before + 1);
  });

  it('pessoa de outra loja ou sem vínculo não é alcançada', async () => {
    const res = await fn.call(boss, { action: 'set_password', store_id: store, user_id: dono2, password: 'NovaSenha123' });
    expect(res.status).toBe(404);
  });
});
