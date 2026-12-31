import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestDb, type TestDb } from './harness';

// Decisão 71: papel ENTREGADOR, acesso só à tela de entregas da própria loja (migração 083).
describe('papel entregador (083)', () => {
  let t: TestDb;
  let owner: string;
  let entr: string;
  let outro: string;
  let lojaA: string;
  let lojaB: string;
  let dA: string;
  let dB: string;

  // Timeout explícito de 60s: o setup do PGlite + edge double estoura o padrão de 10s quando o vitest roda a suíte completa.
  beforeAll(async () => {
    t = await createTestDb();
    owner = await t.createUser('dono@teste.local');
    entr = await t.createUser('entregador@teste.local');
    outro = await t.createUser('outro@teste.local');
    lojaA = await t.createStore('Loja A', owner, { plan: 'avancado' });
    lojaB = await t.createStore('Loja B', outro, { plan: 'avancado' });

    // Entregador entra só na loja A.
    await t.sql(`INSERT INTO public.store_members (store_id, user_id, role) VALUES ($1, $2, 'ENTREGADOR')`, [lojaA, entr]);
    await t.sql(`UPDATE public.profiles SET active_store_id = $1 WHERE id = $2`, [lojaA, entr]);

    // Dados da loja A (o que o entregador NÃO pode ler) e entregas (o que pode).
    await t.sql(`INSERT INTO public.customers (store_id, name) VALUES ($1, 'Cliente A')`, [lojaA]);
    await t.sql(`INSERT INTO public.sales (store_id, customer_name, total) VALUES ($1, 'Cliente A', 500)`, [lojaA]);
    await t.sql(`INSERT INTO public.store_modules (store_id, module_key, enabled) SELECT $1, 'sales', true`, [lojaA]);
    const [a] = await t.sql<{ id: string }>(
      `INSERT INTO public.deliveries (store_id, customer_name, address, status) VALUES ($1, 'Cliente A', 'Rua 1', 'PENDING') RETURNING id`, [lojaA]);
    const [b] = await t.sql<{ id: string }>(
      `INSERT INTO public.deliveries (store_id, customer_name, address, status) VALUES ($1, 'Cliente B', 'Rua 2', 'PENDING') RETURNING id`, [lojaB]);
    dA = a.id;
    dB = b.id;
  }, 60_000);

  afterAll(async () => { await t.close(); });

  it('aceita o papel ENTREGADOR e recusa papel fora da lista', async () => {
    const msg = await t.sql(`INSERT INTO public.store_members (store_id, user_id, role) VALUES ($1, $2, 'FOO')`, [lojaB, entr])
      .then(() => 'passou', (e: any) => String(e.message));
    expect(msg).not.toBe('passou');
  });

  it('lê as entregas da própria loja e nenhuma de outra loja', async () => {
    const rows = await t.as<{ id: string }>(entr, `SELECT id FROM public.deliveries ORDER BY id`);
    expect(rows.map(r => r.id)).toEqual([dA]);
  });

  it('não lê vendas, clientes nem configuração de outros módulos da loja', async () => {
    expect((await t.as(entr, `SELECT id FROM public.sales`)).length).toBe(0);
    expect((await t.as(entr, `SELECT id FROM public.customers`)).length).toBe(0);
    expect((await t.as(entr, `SELECT id FROM public.transactions`)).length).toBe(0);
    expect((await t.as(entr, `SELECT id FROM public.products`)).length).toBe(0);
    expect((await t.as(entr, `SELECT id FROM public.production_orders`)).length).toBe(0);
  });

  it('lê o próprio papel em store_members, mas não a equipe da loja', async () => {
    const rows = await t.as<{ user_id: string }>(entr, `SELECT user_id FROM public.store_members WHERE store_id = $1`, [lojaA]);
    expect(rows.map(r => r.user_id)).toEqual([entr]);
  });

  it('políticas que ainda usam is_store_member: só as conhecidas (para revisar se mudar)', async () => {
    const rows = await t.sql<{ tablename: string; policyname: string }>(
      `SELECT tablename, policyname FROM pg_policies
       WHERE schemaname = 'public' AND (qual LIKE '%is_store_member%' OR with_check LIKE '%is_store_member%')
       ORDER BY tablename`);
    // store_modules_read: liberada ao entregador (leitura). stores_read: recusada ao entregador (decisão pendente).
    expect(rows).toEqual([
      { tablename: 'store_modules', policyname: 'store_modules_read' },
      { tablename: 'stores', policyname: 'stores_read' },
    ]);
  });

  it('lê os módulos da loja (a casca do app precisa)', async () => {
    expect((await t.as(entr, `SELECT module_key FROM public.store_modules WHERE store_id = $1`, [lojaA])).length).toBeGreaterThan(0);
  });

  it('atualiza o status para IN_ROUTE e DELIVERED', async () => {
    const [r1] = await t.as<{ status: string }>(entr, `UPDATE public.deliveries SET status = 'IN_ROUTE' WHERE id = $1 RETURNING status`, [dA]);
    expect(r1.status).toBe('IN_ROUTE');
    const [r2] = await t.as<{ status: string }>(entr, `UPDATE public.deliveries SET status = 'DELIVERED' WHERE id = $1 RETURNING status`, [dA]);
    expect(r2.status).toBe('DELIVERED');
  });

  it('não marca como CANCELED nem outro status', async () => {
    const msg = await t.fails(entr, `UPDATE public.deliveries SET status = 'CANCELED' WHERE id = $1`, [dA]);
    expect(msg).toMatch(/em rota ou entregue/);
  });

  it('não altera cliente, endereço ou outro campo da entrega', async () => {
    const msg = await t.fails(entr, `UPDATE public.deliveries SET customer_name = 'Outro', status = 'DELIVERED' WHERE id = $1`, [dA]);
    expect(msg).toMatch(/somente|só pode alterar o status/);
    const msg2 = await t.fails(entr, `UPDATE public.deliveries SET address = 'Rua X' WHERE id = $1`, [dA]);
    expect(msg2).toMatch(/só pode alterar o status/);
  });

  it('não cria nem apaga entrega', async () => {
    const msg = await t.fails(entr, `INSERT INTO public.deliveries (store_id, customer_name, status) VALUES ($1, 'Novo', 'PENDING')`, [lojaA]);
    expect(msg).toMatch(/row-level security|violates/i);
    const del = await t.as(entr, `DELETE FROM public.deliveries WHERE id = $1 RETURNING id`, [dA]);
    expect(del.length).toBe(0);
    const still = await t.sql(`SELECT count(*)::int c FROM public.deliveries WHERE id = $1`, [dA]);
    expect(still[0].c).toBe(1);
  });

  it('não altera nem cria cliente, venda ou produto', async () => {
    const upd = await t.as(entr, `UPDATE public.customers SET name = 'Hackeado' WHERE store_id = $1 RETURNING id`, [lojaA]);
    expect(upd.length).toBe(0);
    const [c] = await t.sql<{ name: string }>(`SELECT name FROM public.customers WHERE store_id = $1`, [lojaA]);
    expect(c.name).toBe('Cliente A');
    expect(await t.fails(entr, `INSERT INTO public.customers (store_id, name) VALUES ($1, 'X')`, [lojaA])).toMatch(/row-level security|violates/i);
    const updSale = await t.as(entr, `UPDATE public.sales SET total = 1 WHERE store_id = $1 RETURNING id`, [lojaA]);
    expect(updSale.length).toBe(0);
    const sale = await t.sql<{ total: string }>(`SELECT total FROM public.sales WHERE store_id = $1`, [lojaA]);
    expect(Number(sale[0].total)).toBe(500);
  });

  it('não passa pelas RPCs de membro/gerente da loja', async () => {
    const [m] = await t.as<{ v: boolean }>(entr, `SELECT public.is_store_member($1) AS v`, [lojaA]);
    expect(m.v).toBe(false);
    const [g] = await t.as<{ v: boolean }>(entr, `SELECT public.is_store_manager($1) AS v`, [lojaA]);
    expect(g.v).toBe(false);
  });

  it('não lê nem altera entregas de outra loja', async () => {
    expect((await t.as(entr, `SELECT id FROM public.deliveries WHERE store_id = $1`, [lojaB])).length).toBe(0);
    const upd = await t.as(entr, `UPDATE public.deliveries SET status = 'DELIVERED' WHERE id = $1 RETURNING id`, [dB]);
    expect(upd.length).toBe(0);
  });

  it('regressão: o dono continua editando entrega (campos e status, inclusive CANCELED)', async () => {
    const [r] = await t.as<{ customer_name: string; status: string }>(owner,
      `UPDATE public.deliveries SET customer_name = 'Cliente A2', status = 'CANCELED' WHERE id = $1 RETURNING customer_name, status`, [dA]);
    expect(r).toEqual({ customer_name: 'Cliente A2', status: 'CANCELED' });
    expect((await t.as(owner, `SELECT id FROM public.sales`)).length).toBe(1);
    const [m] = await t.as<{ v: boolean }>(owner, `SELECT public.is_store_member($1) AS v`, [lojaA]);
    expect(m.v).toBe(true);
  });
});
