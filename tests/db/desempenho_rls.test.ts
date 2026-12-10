// 086: avisos de desempenho (auth_rls_initplan, multiple_permissive_policies, FKs sem índice) sem mudar o acesso.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestDb, type TestDb } from './harness';

let t: TestDb;
let admin: string, ownerA: string, managerA: string, sellerA: string, seller2A: string, ownerB: string;
let storeA: string, storeB: string;

beforeAll(async () => {
  t = await createTestDb();
  admin = await t.createUser('admin@teste.local', { platformAdmin: true });
  ownerA = await t.createUser('dono.a@teste.local');
  managerA = await t.createUser('gerente.a@teste.local');
  sellerA = await t.createUser('vendedor.a@teste.local');
  seller2A = await t.createUser('vendedor2.a@teste.local');
  ownerB = await t.createUser('dono.b@teste.local');
  storeA = await t.createStore('Loja A', ownerA, { plan: 'avancado' });
  storeB = await t.createStore('Loja B', ownerB, { plan: 'avancado' });
  await t.addMember(storeA, managerA, 'MANAGER');
  await t.addMember(storeA, sellerA, 'SELLER');
  await t.addMember(storeA, seller2A, 'SELLER');
  await t.sql(`INSERT INTO public.sales (store_id, customer_name, total, created_by) VALUES
                 ($1, 'Venda do vendedor 1', 100, $2), ($1, 'Venda do vendedor 2', 200, $3), ($4, 'Venda loja B', 300, $5)`,
    [storeA, sellerA, seller2A, storeB, ownerB]);
}, 120_000);

afterAll(async () => { await t?.close(); });

describe('estrutura (avisos do Supabase)', () => {
  it('nenhuma policy chama auth.uid() fora de (select auth.uid())', async () => {
    const rows = await t.sql<{ t: string; p: string }>(`
      SELECT tablename t, policyname p FROM pg_policies
       WHERE schemaname = 'public'
         AND (regexp_replace(coalesce(qual, '') || ' ' || coalesce(with_check, ''), 'SELECT auth\\.uid\\(\\) AS uid', '', 'g') ~ 'auth\\.uid\\(\\)')`);
    expect(rows).toEqual([]);
  });

  it('nenhuma tabela tem duas policies permissivas para o mesmo papel e ação', async () => {
    const rows = await t.sql(`
      WITH p AS (
        SELECT tablename, policyname, r AS role,
               unnest(CASE cmd WHEN 'ALL' THEN ARRAY['SELECT','INSERT','UPDATE','DELETE'] ELSE ARRAY[cmd] END) AS acao
          FROM pg_policies, unnest(roles) r
         WHERE schemaname = 'public' AND permissive = 'PERMISSIVE')
      SELECT tablename, role, acao, array_agg(policyname ORDER BY policyname) pols
        FROM p GROUP BY 1, 2, 3 HAVING count(*) > 1`);
    expect(rows).toEqual([]);
  });

  it('toda chave estrangeira do public tem índice começando pela coluna (menos card_fees e simulations)', async () => {
    const rows = await t.sql<{ fk: string }>(`
      SELECT c.conrelid::regclass::text || '.' || a.attname AS fk
        FROM pg_constraint c
        JOIN pg_namespace n ON n.oid = c.connamespace AND n.nspname = 'public'
        JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
       WHERE c.contype = 'f'
         AND NOT EXISTS (SELECT 1 FROM pg_index i WHERE i.indrelid = c.conrelid AND i.indkey[0] = c.conkey[1])
       ORDER BY 1`);
    // Estas duas já têm índice no banco real (o aviso não aparece lá); o repositório não tem o índice.
    expect(rows.map(r => r.fk).sort()).toEqual(['card_fees.store_id', 'simulations.store_id']);
  });

  it('as policies FOR ALL divididas viraram uma por ação, com os mesmos papéis', async () => {
    const rows = await t.sql<{ tablename: string; policyname: string; cmd: string; roles: string[] }>(`
      SELECT tablename, policyname, cmd, roles::text[] roles FROM pg_policies
       WHERE schemaname = 'public' AND policyname ~ '_(write|manage)(_|$)' ORDER BY 1, 2`);
    const old = rows.filter(r => /_(write|manage)$/.test(r.policyname));
    expect(old).toEqual([]);
    expect(rows).toHaveLength(22); // 21 da 086 + transaction_payments_manage_insert (087, B05)
    for (const r of rows) expect(r.roles).toEqual(['authenticated']);
  });
});

describe('o acesso não mudou', () => {
  it('vendedor só vê e altera as próprias vendas; gerente e dono veem todas da loja', async () => {
    expect((await t.as(sellerA, `SELECT customer_name FROM sales`)).map(r => r.customer_name)).toEqual(['Venda do vendedor 1']);
    const up = await t.as(sellerA, `UPDATE sales SET total = 1 WHERE customer_name = 'Venda do vendedor 2' RETURNING id`);
    expect(up).toHaveLength(0);
    expect(await t.as(managerA, `SELECT id FROM sales`)).toHaveLength(2);
    expect(await t.as(ownerA, `SELECT id FROM sales`)).toHaveLength(2);
    expect(await t.as(ownerB, `SELECT customer_name FROM sales`)).toEqual([{ customer_name: 'Venda loja B' }]);
  });

  it('vendedor vê só a própria linha em store_members; gerente vê a equipe; perfis só de quem divide loja', async () => {
    expect(await t.as(sellerA, `SELECT user_id FROM store_members`)).toEqual([{ user_id: sellerA }]);
    expect(await t.as(managerA, `SELECT user_id FROM store_members`)).toHaveLength(4);
    const perfis = (await t.as(ownerA, `SELECT id FROM profiles`)).map(r => r.id);
    expect(perfis).toContain(sellerA);
    expect(perfis).not.toContain(ownerB);
  });

  it('company_settings: todos leem a própria loja, só gerente/dono grava', async () => {
    expect(await t.as(sellerA, `SELECT name FROM company_settings`)).toEqual([{ name: 'Loja A' }]);
    expect(await t.as(sellerA, `UPDATE company_settings SET name = 'x' RETURNING store_id`)).toHaveLength(0);
    expect(await t.as(managerA, `UPDATE company_settings SET name = 'Loja A' RETURNING store_id`)).toHaveLength(1);
    expect(await t.as(managerA, `DELETE FROM company_settings WHERE store_id = $1 RETURNING store_id`, [storeB])).toHaveLength(0);
  });

  it('store_modules: membro lê a própria loja, admin lê todas, só admin grava', async () => {
    const [{ n: total }] = await t.sql(`SELECT count(*)::int n FROM store_modules`);
    const [{ n: daA }] = await t.sql(`SELECT count(*)::int n FROM store_modules WHERE store_id = $1`, [storeA]);
    expect(await t.as(sellerA, `SELECT 1 FROM store_modules`)).toHaveLength(daA);
    expect(await t.as(admin, `SELECT 1 FROM store_modules`)).toHaveLength(total);
    expect(await t.fails(ownerA, `INSERT INTO store_modules (store_id, module_key, enabled) VALUES ($1, 'brand', true)`, [storeA]))
      .toMatch(/row-level security/);
    expect(await t.as(ownerA, `UPDATE store_modules SET enabled = enabled RETURNING 1`)).toHaveLength(0);
    expect((await t.as(admin, `UPDATE store_modules SET enabled = enabled WHERE store_id = $1 RETURNING 1`, [storeA])).length).toBe(daA);
  });

  it('plans: só logado lê (B13), só admin grava', async () => {
    expect(await t.fails(null, `SELECT key FROM plans`)).toMatch(/permission denied/);
    expect((await t.as(ownerA, `SELECT key FROM plans`)).length).toBeGreaterThan(0);
    expect(await t.as(ownerA, `UPDATE plans SET name = name RETURNING key`)).toHaveLength(0);
    expect((await t.as(admin, `UPDATE plans SET name = name RETURNING key`)).length).toBeGreaterThan(0);
  });

  it('transactions: só gerente/dono lê e grava; vendedor não vê; outra loja nunca', async () => {
    await t.as(managerA, `INSERT INTO transactions (store_id, description, amount, type, date) VALUES ($1, 'Aluguel', 100, 'EXPENSE', current_date)`, [storeA]);
    expect(await t.fails(sellerA, `INSERT INTO transactions (store_id, description, amount, type, date) VALUES ($1, 'X', 1, 'EXPENSE', current_date)`, [storeA]))
      .toMatch(/row-level security/);
    expect(await t.as(sellerA, `SELECT id FROM transactions`)).toHaveLength(0);
    expect(await t.as(managerA, `SELECT id FROM transactions`)).toHaveLength(1);
    expect(await t.as(ownerB, `SELECT id FROM transactions`)).toHaveLength(0);
    expect(await t.as(managerA, `DELETE FROM transactions RETURNING id`)).toHaveLength(1);
  });

  it('simulations: vendedor cria, mas só gerente/dono lê', async () => {
    await t.as(sellerA, `INSERT INTO simulations (store_id, due_date, group_id) VALUES ($1, current_date, gen_random_uuid())`, [storeA]);
    expect(await t.as(sellerA, `SELECT id FROM simulations`)).toHaveLength(0);
    expect(await t.as(ownerA, `SELECT id FROM simulations`)).toHaveLength(1);
  });
});
