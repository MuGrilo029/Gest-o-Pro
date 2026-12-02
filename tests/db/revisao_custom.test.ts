import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestDb, type TestDb } from './harness';

/**
 * Revisão de segurança do plano Personalizado (074), feita por Segurança em 2/12.
 * Cobre: papéis que não são admin (dono, gerente, vendedor, anônimo) nas três RPCs;
 * valor mensal invisível para a equipe; módulo inválido/nulo/inativo; reativação de assinatura suspensa.
 */
describe('revisão Personalizado (074): autorização e leitura', () => {
  let t: TestDb;
  let admin: string;
  let owner: string;
  let manager: string;
  let seller: string;
  let store: string;
  let suspendedStore: string;

  const RPC_SET = 'SELECT admin_set_custom_plan($1, $2, $3, $4::text[])';
  const RPC_CLEAR = 'SELECT admin_clear_custom_plan($1, $2)';
  const RPC_REQUEST = 'SELECT admin_request_plan_change($1, $2)';
  const NAO_ADMIN = /Apenas o administrador|permission denied/;

  beforeAll(async () => {
    t = await createTestDb();
    admin = await t.createUser('admin-rev@teste.local', { platformAdmin: true });
    owner = await t.createUser('dono-rev@teste.local');
    store = await t.createStore('Loja Revisão', owner, { plan: 'crescimento' });
    manager = await t.createUser('gerente-rev@teste.local');
    await t.addMember(store, manager, 'MANAGER');
    seller = await t.createUser('vend-rev@teste.local');
    await t.addMember(store, seller, 'SELLER');

    const owner2 = await t.createUser('dono-susp@teste.local');
    suspendedStore = await t.createStore('Loja Suspensa', owner2, { plan: 'crescimento' });
    await t.sql(`UPDATE public.subscriptions SET status = 'suspended' WHERE store_id = $1`, [suspendedStore]);
  }, 180_000);

  afterAll(async () => { await t?.close(); });

  it('dono, gerente, vendedor e anônimo não executam nenhuma das três RPCs', async () => {
    const quem: Array<[string, string | null]> = [['dono', owner], ['gerente', manager], ['vendedor', seller], ['anônimo', null]];
    for (const [nome, uid] of quem) {
      const set = await t.fails(uid, RPC_SET, [store, 19900, 3, ['financial']]);
      expect(set, `set_custom_plan como ${nome}`).toMatch(NAO_ADMIN);
      const clear = await t.fails(uid, RPC_CLEAR, [store, 'inicio']);
      expect(clear, `clear_custom_plan como ${nome}`).toMatch(NAO_ADMIN);
      const req = await t.fails(uid, RPC_REQUEST, [store, 'inicio']);
      expect(req, `request_plan_change como ${nome}`).toMatch(NAO_ADMIN);
    }
    const [sub] = await t.sql<{ plan_id: string }>('SELECT plan_id FROM subscriptions WHERE store_id = $1', [store]);
    expect(sub.plan_id).toBe('crescimento');
  });

  it('valor mensal (subscriptions.price_cents) não aparece para dono, gerente nem vendedor', async () => {
    await t.sql(`UPDATE public.subscriptions SET price_cents = 19900 WHERE store_id = $1`, [store]);
    for (const uid of [owner, manager, seller]) {
      const rows = await t.as<{ price_cents: number }>(uid, 'SELECT price_cents FROM subscriptions WHERE store_id = $1', [store]);
      expect(rows).toEqual([]);
    }
    const adm = await t.as<{ price_cents: number }>(admin, 'SELECT price_cents FROM subscriptions WHERE store_id = $1', [store]);
    expect(adm.length).toBe(1);
  });

  it('módulo nulo, inexistente, essencial ou inativo é recusado na lista do Personalizado', async () => {
    const nulo = await t.fails(admin, RPC_SET, [store, 19900, 3, [null]]);
    expect(nulo).toMatch(/inválido|essencial/);

    await t.sql(`UPDATE public.module_catalog SET active = false WHERE key = 'orders'`);
    const inativo = await t.fails(admin, RPC_SET, [store, 19900, 3, ['orders']]);
    expect(inativo).toMatch(/inválido|essencial/);
    await t.sql(`UPDATE public.module_catalog SET active = true WHERE key = 'orders'`);

    const essencial = await t.fails(admin, RPC_SET, [store, 19900, 3, ['sales']]);
    expect(essencial).toMatch(/inválido|essencial/);
  });

  it('assinatura suspensa não é reativada por ajuste do Personalizado (o admin decide a cobrança antes)', async () => {
    await t.as(admin, RPC_SET, [suspendedStore, 19900, 3, ['financial']]);
    const [sub] = await t.sql<{ status: string; plan_id: string }>(
      'SELECT status, plan_id FROM subscriptions WHERE store_id = $1', [suspendedStore]);
    expect(sub.plan_id).toBe('customizado');
    expect(sub.status).toBe('suspended');
  });
});
