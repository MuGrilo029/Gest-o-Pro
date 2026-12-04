import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestDb, type TestDb } from './harness';

/**
 * 082: Financeiro é módulo essencial (core). Não desliga por override, por admin nem por plano.
 * Lojas:
 *  A inicio            C crescimento (tem override 'revoke' legado de financial, criado antes do core)
 *  V Personalizado (só boletos liberado)           S sem assinatura
 * Boletos: can_access_boletos exige financial E boletos (e gerente/dono da loja).
 */
describe('financeiro essencial (082)', () => {
  let t: TestDb;
  let admin: string;
  let ownerC: string;
  const s: Record<string, string> = {};

  const acessoBoletos = async () => (await t.as<{ ok: boolean }>(ownerC, 'SELECT can_access_boletos() AS ok'))[0].ok;
  const finEnabled = async (id: string) =>
    (await t.as<{ ok: boolean }>(admin, 'SELECT store_module_enabled($1, $2) AS ok', [id, 'financial']))[0].ok;
  const cacheFin = async (id: string) =>
    (await t.sql<{ enabled: boolean }>(`SELECT enabled FROM store_modules WHERE store_id = $1 AND module_key = 'financial'`, [id]))[0]?.enabled;

  beforeAll(async () => {
    t = await createTestDb();
    admin = await t.createUser('admin-fin@teste.local', { platformAdmin: true });
    ownerC = await t.createUser('dono-c-fin@teste.local');
    s.A = await t.createStore('A inicio', await t.createUser('dono-a-fin@teste.local'), { plan: 'inicio' });
    s.C = await t.createStore('C crescimento', ownerC, { plan: 'crescimento' });
    s.V = await t.createStore('V personalizado', await t.createUser('dono-v-fin@teste.local'), { plan: 'crescimento' });
    await t.as(admin, 'SELECT admin_set_custom_plan($1, $2, $3, $4::text[])', [s.V, 150000, 2, ['boletos']]);
    s.S = await t.createStore('S sem assinatura', await t.createUser('dono-s-fin@teste.local'));

    // Override 'revoke' legado de financial em C, criado enquanto financial ainda não era core.
    await t.sql(`UPDATE module_catalog SET core = false WHERE key = 'financial'`);
    await t.sql(`INSERT INTO store_module_overrides (store_id, module_key, action, reason) VALUES ($1, 'financial', 'revoke', 'legado')`, [s.C]);
    await t.sql(`UPDATE module_catalog SET core = true WHERE key = 'financial'`);
    await t.sql(`SELECT public.apply_store_modules($1)`, [s.C]);
  }, 300_000);

  afterAll(async () => { await t?.close(); });

  it('financial é core no catálogo; plan_modules de financial fica ligado em todos os planos', async () => {
    const [m] = await t.sql<{ core: boolean }>(`SELECT core FROM module_catalog WHERE key = 'financial'`);
    expect(m.core).toBe(true);
    const desligados = await t.sql(`SELECT plan_key FROM plan_modules WHERE module_key = 'financial' AND enabled = false`);
    expect(desligados).toHaveLength(0);
    const planos = await t.sql<{ n: number }>(`SELECT count(*)::int AS n FROM plans`);
    const comFin = await t.sql<{ n: number }>(`SELECT count(*)::int AS n FROM plan_modules WHERE module_key = 'financial' AND enabled = true`);
    expect(comFin[0].n).toBe(planos[0].n);
  });

  it('cache store_modules: financial ligado em todas as lojas não excluídas (inclusive sem assinatura)', async () => {
    // Mesmo laço da 082: recalcula o cache das lojas existentes antes de conferir.
    await t.sql(`SELECT public.apply_store_modules(id) FROM stores WHERE deleted_at IS NULL`);
    for (const id of [s.A, s.C, s.V, s.S]) expect(await cacheFin(id)).toBe(true);
  });

  it('override revoke legado é ignorado: financial segue ligado em C (leitura, cache e tela do admin)', async () => {
    expect(await finEnabled(s.C)).toBe(true);
    const [b] = await t.sql<{ ok: boolean }>(`SELECT public._store_module_on($1, 'financial') AS ok`, [s.C]);
    expect(b.ok).toBe(true);
    const [row] = await t.as<{ m: any[] }>(admin, 'SELECT admin_store_modules($1) AS m', [s.C]);
    const fin = row.m.find((x: any) => x.module_key === 'financial');
    expect(fin.enabled).toBe(true);
    expect(fin.override).toBeNull();
    // O override legado continua no histórico (não foi apagado).
    const [o] = await t.sql<{ n: number }>(`SELECT count(*)::int AS n FROM store_module_overrides WHERE store_id = $1 AND module_key = 'financial' AND action = 'revoke'`, [s.C]);
    expect(o.n).toBe(1);
  });

  it('admin não desliga financial: revoke e grant pela RPC de override são recusados (MODULO_CORE)', async () => {
    const m1 = await t.fails(admin, 'SELECT admin_set_module_override($1, $2, $3)', [s.C, 'financial', false]);
    expect(m1).toMatch(/MODULO_CORE/);
    const m2 = await t.fails(admin, 'SELECT admin_set_module_override($1, $2, $3)', [s.C, 'financial', true]);
    expect(m2).toMatch(/MODULO_CORE/);
    expect(await finEnabled(s.C)).toBe(true);
  });

  it('gatilho do banco (048) recusa qualquer override de financial, mesmo sem RPC', async () => {
    await expect(t.sql(`INSERT INTO store_module_overrides (store_id, module_key, action, reason) VALUES ($1, 'financial', 'revoke', 'direto')`, [s.A]))
      .rejects.toThrow(/MODULO_CORE/);
  });

  it('plano não desliga financial: a trava de plan_modules (048) recusa desligar, e a loja segue com financial', async () => {
    await expect(t.sql(`UPDATE plan_modules SET enabled = false WHERE plan_key = 'crescimento' AND module_key = 'financial'`))
      .rejects.toThrow(/MODULO_CORE/);
    expect(await cacheFin(s.C)).toBe(true);
    expect(await finEnabled(s.C)).toBe(true);
  });

  it('Personalizado: financial ligado mesmo sem liberação por override', async () => {
    expect(await finEnabled(s.V)).toBe(true);
    expect(await cacheFin(s.V)).toBe(true);
  });

  it('Personalizado: a lista não aceita financial (essencial) e boletos sozinho é aceito (dependência vale por ser essencial)', async () => {
    const e = await t.fails(admin, 'SELECT admin_set_custom_plan($1, $2, $3, $4::text[])', [s.V, 150000, 2, ['financial']]);
    expect(e).toMatch(/essencial/i);
    const r = await t.as<{ r: any }>(admin, 'SELECT admin_set_custom_plan($1, $2, $3, $4::text[]) AS r', [s.V, 150000, 2, ['boletos']]);
    expect(r[0].r.modules).toEqual(['boletos']);
  });

  it('loja sem plano: financial segue ligado', async () => {
    expect(await finEnabled(s.S)).toBe(true);
  });

  it('só o admin de plataforma mexe em override (não-admin recusado)', async () => {
    const e = await t.fails(ownerC, 'SELECT admin_set_module_override($1, $2, $3)', [s.C, 'boletos', true]);
    expect(e).toMatch(/administrador|permission|plataforma/i);
  });

  it('boletos depende de financial e de boletos: com boletos liberado e financial ligado, o acesso abre', async () => {
    await t.as(admin, 'SELECT admin_set_module_override($1, $2, $3)', [s.C, 'boletos', true]);
    expect(await acessoBoletos()).toBe(true);
    await t.as(admin, 'SELECT admin_set_module_override($1, $2, $3)', [s.C, 'boletos', false]);
    expect(await acessoBoletos()).toBe(false);
  });

  it('boletos sem financial não fica ligado (financial desligado só em simulação de teste)', async () => {
    await t.as(admin, 'SELECT admin_set_module_override($1, $2, $3)', [s.C, 'boletos', true]);
    expect(await acessoBoletos()).toBe(true);
    // Simulação: financial deixa de ser core nesta base de teste e C recebe um revoke novo.
    // O revoke legado ativo sai antes (índice de um override ativo por loja e módulo).
    await t.sql(`UPDATE module_catalog SET core = false WHERE key = 'financial'`);
    await t.sql(`UPDATE store_module_overrides SET revoked_at = now() WHERE store_id = $1 AND module_key = 'financial' AND revoked_at IS NULL`, [s.C]);
    await t.sql(`INSERT INTO store_module_overrides (store_id, module_key, action, reason) VALUES ($1, 'financial', 'revoke', 'simulado')`, [s.C]);
    await t.sql(`SELECT public.apply_store_modules($1)`, [s.C]);
    expect(await acessoBoletos()).toBe(false);
    // Volta o estado real: financial essencial de novo. O revoke simulado fica ignorado.
    await t.sql(`UPDATE module_catalog SET core = true WHERE key = 'financial'`);
    await t.sql(`SELECT public.apply_store_modules($1)`, [s.C]);
    expect(await finEnabled(s.C)).toBe(true);
    expect(await acessoBoletos()).toBe(true);
  });
});
