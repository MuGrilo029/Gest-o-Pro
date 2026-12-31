import { beforeAll, afterAll, describe, expect, it } from 'vitest';
import { createTestDb, type TestDb } from './harness';
import { loadManageUsers } from '../doubles/edgeHarness';

// Decisão 74: dono e gerente criam entregador pela equipe; vendedor e entregador não criam ninguém.
describe('equipe: criação de entregador (manage-users, decisão 74)', () => {
  let t: TestDb;
  let fn: Awaited<ReturnType<typeof loadManageUsers>>;
  let admin: string;
  let boss: string;
  let gerente: string;
  let vendedor: string;
  let entregador: string;
  let store: string;

  // Timeout explícito de 60s: o setup do PGlite + edge double estoura o padrão de 10s quando o vitest roda a suíte completa.
  beforeAll(async () => {
    t = await createTestDb();
    fn = await loadManageUsers(t);
    admin = await t.createUser('admin@teste.local', { platformAdmin: true });
    boss = await t.createUser('dono.equipe@teste.local');
    store = await t.createStore('Equipe', boss, { plan: 'avancado' });
    gerente = await t.createUser('gerente.equipe@teste.local');
    vendedor = await t.createUser('vendedor.equipe@teste.local');
    entregador = await t.createUser('entregador.equipe@teste.local');
    await t.addMember(store, gerente, 'MANAGER');
    await t.addMember(store, vendedor, 'SELLER');
    await t.sql(`INSERT INTO public.store_members (store_id, user_id, role) VALUES ($1, $2, 'ENTREGADOR')`, [store, entregador]);
  }, 60_000);

  afterAll(async () => { await t.close(); });

  const roleOf = async (email: string) =>
    (await t.sql<{ role: string; permissions: string[] }>(
      `SELECT sm.role, sm.permissions FROM public.store_members sm JOIN auth.users u ON u.id = sm.user_id
       WHERE sm.store_id = $1 AND u.email = $2`, [store, email]))[0];

  it('dono cria entregador: vínculo ENTREGADOR, sem permissões de vendedor', async () => {
    const res = await fn.call(boss, { action: 'create_member', store_id: store, email: 'ent.dono@teste.local', name: 'E1', role: 'ENTREGADOR', permissions: ['SALES'] });
    expect(res.status).toBe(200);
    expect(res.body.ok).toBe(true);
    expect(await roleOf('ent.dono@teste.local')).toEqual({ role: 'ENTREGADOR', permissions: [] });
  });

  it('gerente cria entregador', async () => {
    const res = await fn.call(gerente, { action: 'create_member', store_id: store, email: 'ent.gerente@teste.local', name: 'E2', role: 'ENTREGADOR' });
    expect(res.status).toBe(200);
    expect(await roleOf('ent.gerente@teste.local')).toMatchObject({ role: 'ENTREGADOR' });
  });

  it('vendedor não cria entregador', async () => {
    const res = await fn.call(vendedor, { action: 'create_member', store_id: store, email: 'ent.vendedor@teste.local', name: 'E3', role: 'ENTREGADOR' });
    expect(res.status).toBe(403);
    expect(await roleOf('ent.vendedor@teste.local')).toBeUndefined();
  });

  it('entregador não cria entregador (nem vendedor)', async () => {
    for (const role of ['ENTREGADOR', 'SELLER']) {
      const res = await fn.call(entregador, { action: 'create_member', store_id: store, email: `ent.por.${role}@teste.local`, name: 'E4', role });
      expect(res.status, role).toBe(403);
      expect(await roleOf(`ent.por.${role}@teste.local`), role).toBeUndefined();
    }
  });

  it('gerente continua sem criar dono ou gerente', async () => {
    for (const role of ['OWNER', 'MANAGER']) {
      const res = await fn.call(gerente, { action: 'create_member', store_id: store, email: `x.${role}@teste.local`, name: 'X', role });
      expect(res.status, role).toBe(403);
      expect(res.body.error, role).toBe('Dono e gerente só podem criar vendedores e entregadores.');
    }
  });

  it('dono cria vendedor (regressão) e papel inválido é recusado', async () => {
    const seller = await fn.call(boss, { action: 'create_member', store_id: store, email: 'vend.regressao@teste.local', name: 'V', role: 'SELLER' });
    expect(seller.status).toBe(200);
    expect(await roleOf('vend.regressao@teste.local')).toMatchObject({ role: 'SELLER' });
    const bad = await fn.call(boss, { action: 'create_member', store_id: store, email: 'papel.ruim@teste.local', name: 'B', role: 'FOO' });
    expect(bad.status).toBe(400);
    expect(bad.body.error).toBe('Papel inválido.');
  });

  it('administrador cria entregador', async () => {
    const res = await fn.call(admin, { action: 'create_member', store_id: store, email: 'ent.admin@teste.local', name: 'E5', role: 'ENTREGADOR' });
    expect(res.status).toBe(200);
    expect(await roleOf('ent.admin@teste.local')).toMatchObject({ role: 'ENTREGADOR' });
  });

  it('dono só atualiza um entregador já da loja com o mesmo papel; não troca papel de vendedor para entregador', async () => {
    const same = await fn.call(boss, { action: 'create_member', store_id: store, email: 'ent.dono@teste.local', name: 'E1', role: 'ENTREGADOR' });
    expect(same.status).toBe(200);
    expect(await roleOf('ent.dono@teste.local')).toMatchObject({ role: 'ENTREGADOR' });
    const escalate = await fn.call(boss, { action: 'create_member', store_id: store, email: 'vendedor.equipe@teste.local', name: 'V', role: 'ENTREGADOR' });
    expect(escalate.status).toBe(409);
    expect(await roleOf('vendedor.equipe@teste.local')).toMatchObject({ role: 'SELLER' });
  });
});
