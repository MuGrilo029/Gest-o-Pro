import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestDb, type TestDb } from './harness';

/**
 * Migração 094 (pendente): fim dos planos fixos. Sobe o banco SEM a 094, cria lojas nos planos antigos,
 * aplica a 094 e confere: conversão para o Personalizado (módulos e limite mantidos, valor "a definir"),
 * planos inativos, gatilhos que recusam plano fixo, flag some ao digitar valor e criação de loja (teste sem plano).
 */
const MIGRATION = new URL('../../database/migrations/pendentes/094_fim_planos_fixos.sql', import.meta.url);
const CORE = ['customers', 'dashboard', 'financial', 'inventory', 'sales', 'settings'];

describe('094: fim dos planos fixos', () => {
  let t: TestDb;
  let admin: string;
  let owner: string;
  let ownerAvancado: string;
  let lojaInicio: string;
  let lojaAvancado: string;
  let seller: string;
  let seller2: string;

  beforeAll(async () => {
    t = await createTestDb();
    admin = await t.createUser('admin-094@teste.local', { platformAdmin: true });
    owner = await t.createUser('dono-inicio-094@teste.local');
    ownerAvancado = await t.createUser('dono-avancado-094@teste.local');
    seller = await t.createUser('vend-094@teste.local');
    seller2 = await t.createUser('vend2-094@teste.local');
    lojaInicio = await t.createStore('Loja Início 094', owner, { plan: 'inicio' });
    lojaAvancado = await t.createStore('Loja Avançado 094', ownerAvancado, { plan: 'avancado' });
    await t.addMember(lojaInicio, seller, 'SELLER');
    await t.addMember(lojaAvancado, seller, 'SELLER');
    await t.addMember(lojaAvancado, seller2, 'SELLER');
    // Antes da 094 o Avançado tem módulos extras pelo plano; o teste confere que eles continuam ligados depois.
    await t.db.exec(readFileSync(MIGRATION, 'utf8'));
  }, 240_000);

  afterAll(async () => { await t?.close(); });

  const planOf = async (id: string) =>
    (await t.sql<{ plan: string; lim: number | null; billing: string }>(
      'SELECT plan, custom_seller_limit AS lim, billing_mode AS billing FROM stores WHERE id = $1', [id]))[0];
  const subOf = async (id: string) =>
    (await t.sql<{ plan_id: string; price_cents: number; price_pending: boolean; pending_plan: string | null }>(
      'SELECT plan_id, price_cents, price_pending, pending_plan FROM subscriptions WHERE store_id = $1', [id]))[0];
  const enabledModules = async (id: string) =>
    (await t.sql<{ module_key: string }>('SELECT module_key FROM store_modules WHERE store_id = $1 AND enabled ORDER BY module_key', [id]))
      .map(r => r.module_key);

  it('loja no Início vira Personalizado com limite 1, valor em branco e só o core', async () => {
    expect(await planOf(lojaInicio)).toEqual({ plan: 'customizado', lim: 1, billing: 'manual_contract' });
    expect(await subOf(lojaInicio)).toEqual({ plan_id: 'customizado', price_cents: 0, price_pending: true, pending_plan: null });
    expect(await enabledModules(lojaInicio)).toEqual(CORE);
  });

  it('loja no Avançado mantém os módulos e o limite de 6', async () => {
    expect(await planOf(lojaAvancado)).toEqual({ plan: 'customizado', lim: 6, billing: 'manual_contract' });
    expect(await subOf(lojaAvancado)).toMatchObject({ plan_id: 'customizado', price_pending: true });
    const mods = await enabledModules(lojaAvancado);
    for (const k of ['boletos', 'orders', 'suppliers', 'reports', 'production', 'quotes', 'deliveries']) expect(mods).toContain(k);
  });

  it('planos fixos ficam inativos e não são apagados', async () => {
    const rows = await t.sql<{ key: string; active: boolean }>("SELECT key, active FROM plans WHERE key IN ('inicio','crescimento','avancado') ORDER BY key");
    expect(rows).toEqual([
      { key: 'avancado', active: false }, { key: 'crescimento', active: false }, { key: 'inicio', active: false },
    ]);
  });

  it('gatilho recusa gravar plano fixo em assinatura e em loja', async () => {
    await expect(t.sql("UPDATE subscriptions SET plan_id = 'inicio' WHERE store_id = $1", [lojaInicio]))
      .rejects.toThrow(/PLANO_DESATIVADO/);
    await expect(t.sql("INSERT INTO stores (name, created_by, status, plan) VALUES ('X', $1, 'active', 'crescimento')", [owner]))
      .rejects.toThrow(/PLANO_DESATIVADO/);
    await expect(t.sql("UPDATE stores SET plan = 'avancado' WHERE id = $1", [lojaInicio]))
      .rejects.toThrow(/PLANO_DESATIVADO/);
  });

  it('digitar um valor tira a flag "a definir"; sem valor a cobrança fica em branco', async () => {
    expect((await subOf(lojaAvancado)).price_pending).toBe(true);
    await t.sql('UPDATE subscriptions SET price_cents = 15000 WHERE store_id = $1', [lojaAvancado]);
    expect(await subOf(lojaAvancado)).toMatchObject({ price_cents: 15000, price_pending: false });
  });

  it('admin cria loja em teste sem plano (sem assinatura)', async () => {
    const newOwner = await t.createUser('dono-teste-094@teste.local');
    const [r] = await t.as<{ store_id: string }>(admin, 'SELECT (admin_create_store_with_owner(gen_random_uuid(), $1, $2, NULL, $3, NULL)->>\'store_id\')::uuid AS store_id', [newOwner, 'Loja Teste 094', 'trial']);
    expect(await planOf(r.store_id)).toMatchObject({ plan: 'trial' });
    expect((await t.sql('SELECT 1 FROM subscriptions WHERE store_id = $1', [r.store_id])).length).toBe(0);
  });

  it('admin cria loja paga no Personalizado; paga sem plano e teste com plano são recusados', async () => {
    const newOwner = await t.createUser('dono-paga-094@teste.local');
    const [r] = await t.as<{ store_id: string }>(admin, 'SELECT (admin_create_store_with_owner(gen_random_uuid(), $1, $2, $3, $4, $5)->>\'store_id\')::uuid AS store_id', [newOwner, 'Loja Paga 094', 'customizado', 'paid', 30]);
    expect(await planOf(r.store_id)).toMatchObject({ plan: 'customizado', lim: 1 });

    const nxt = await t.createUser('dono-recusa-094@teste.local');
    expect(await t.fails(admin, 'SELECT admin_create_store_with_owner(gen_random_uuid(), $1, $2, NULL, $3, 30)', [nxt, 'Paga Sem Plano', 'paid']))
      .toMatch(/Loja paga entra no plano Personalizado/);
    expect(await t.fails(admin, 'SELECT admin_create_store_with_owner(gen_random_uuid(), $1, $2, $3, $4, NULL)', [nxt, 'Teste Com Plano', 'inicio', 'trial']))
      .toMatch(/Loja em teste não tem plano/);
  });
});

describe('094: conversão recusada quando o limite não cabe', () => {
  it('aborta e não altera nada se a loja tem mais vendedores que o limite do plano antigo', async () => {
    const t2 = await createTestDb();
    try {
      const dono = await t2.createUser('dono-limite-094@teste.local');
      // Monta com 2 vendedores no Avançado (limite 6) e só depois passa a loja para o Início (limite 1).
      const loja = await t2.createStore('Loja Cheia 094', dono, { plan: 'avancado' });
      for (let i = 0; i < 2; i++) {
        const v = await t2.createUser(`vend-cheia-${i}-094@teste.local`);
        await t2.addMember(loja, v, 'SELLER');
      }
      await t2.sql("UPDATE subscriptions SET plan_id = 'inicio' WHERE store_id = $1", [loja]);
      await t2.sql("UPDATE stores SET plan = 'inicio' WHERE id = $1", [loja]);
      const msg = await t2.db.exec(readFileSync(MIGRATION, 'utf8')).then(() => '', (e: any) => String(e.message));
      expect(msg).toMatch(/LIMITE_VENDEDORES/);
      await t2.db.exec('ROLLBACK').catch(() => undefined);
      const [row] = await t2.sql<{ plan: string }>('SELECT plan FROM stores WHERE id = $1', [loja]);
      expect(row.plan).toBe('inicio');
    } finally {
      await t2.close();
    }
  }, 240_000);
});
