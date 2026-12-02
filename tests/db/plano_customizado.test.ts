import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestDb, type TestDb } from './harness';

/**
 * Plano Personalizado (migração 074, decisões do dono de 2/12).
 * Cobre: entrada e ajuste só pelo admin, valor zero aceito, limite 1 a 6, dependências, cobrança manual,
 * trial recusado, troca pelo fluxo comum recusada nos dois sentidos, saída que apaga ajustes e limite por loja.
 */
describe('plano Personalizado (074)', () => {
  let t: TestDb;
  let admin: string;
  let owner: string;
  let s1: string;
  let s2: string;
  let s3: string;
  let store: string;
  let owner2: string;
  let trialStore: string;

  const planOf = async (id: string) =>
    (await t.sql<{ plan: string; lim: number | null }>('SELECT plan, custom_seller_limit AS lim FROM stores WHERE id = $1', [id]))[0];
  const enabledModules = async (id: string) =>
    (await t.sql<{ module_key: string }>('SELECT module_key FROM store_modules WHERE store_id = $1 AND enabled ORDER BY module_key', [id]))
      .map(r => r.module_key);
  const activeOverrides = async (id: string) =>
    (await t.sql<{ module_key: string }>('SELECT module_key FROM store_module_overrides WHERE store_id = $1 AND revoked_at IS NULL ORDER BY module_key', [id]))
      .map(r => r.module_key);

  beforeAll(async () => {
    t = await createTestDb();
    admin = await t.createUser('admin-custom@teste.local', { platformAdmin: true });
    owner = await t.createUser('dono-custom@teste.local');
    store = await t.createStore('Loja Personalizada', owner, { plan: 'crescimento' });
    s1 = await t.createUser('vend1-custom@teste.local');
    s2 = await t.createUser('vend2-custom@teste.local');
    s3 = await t.createUser('vend3-custom@teste.local');
    await t.addMember(store, s1, 'SELLER');
    await t.addMember(store, s2, 'SELLER');
    owner2 = await t.createUser('dono-trial@teste.local');
    trialStore = await t.createStore('Loja em Teste', owner2, { plan: 'crescimento', status: 'trial' });
  }, 180_000);

  afterAll(async () => { await t?.close(); });

  it('o plano customizado existe, é vendável só pelo admin e só o core vem no plano base', async () => {
    const [row] = await t.sql<any>("SELECT key, active, max_sellers FROM plans WHERE key = 'customizado'");
    expect(row).toEqual({ key: 'customizado', active: true, max_sellers: null });
    const base = await t.sql<{ module_key: string }>("SELECT module_key FROM plan_modules WHERE plan_key = 'customizado' AND enabled ORDER BY module_key");
    expect(base.map(r => r.module_key)).toEqual(['customers', 'dashboard', 'inventory', 'sales', 'settings']);
  });

  it('o fluxo comum não entra no Personalizado', async () => {
    const msg = await t.fails(admin, 'SELECT admin_request_plan_change($1, $2)', [store, 'customizado']);
    expect(msg).toMatch(/Plano inválido/);
    expect((await planOf(store)).plan).toBe('crescimento');
  });

  it('só o admin da plataforma define o Personalizado (o dono é recusado)', async () => {
    const msg = await t.fails(owner, 'SELECT admin_set_custom_plan($1, $2, $3, $4::text[])', [store, 19900, 3, ['financial']]);
    expect(msg).toMatch(/Apenas o administrador/);
    expect((await planOf(store)).plan).toBe('crescimento');
  });

  it('valida valor, limite de vendedores, módulo essencial, módulo inexistente e dependências', async () => {
    const call = (cents: number, limit: number, mods: string[]) =>
      t.fails(admin, 'SELECT admin_set_custom_plan($1, $2, $3, $4::text[])', [store, cents, limit, mods]);
    expect(await call(-1, 3, ['financial'])).toMatch(/Valor mensal inválido/);
    expect(await call(100000001, 3, ['financial'])).toMatch(/Valor mensal inválido/);
    expect(await call(1000, 0, ['financial'])).toMatch(/Limite de vendedores inválido/);
    expect(await call(1000, 7, ['financial'])).toMatch(/Limite de vendedores inválido/);
    expect(await call(1000, 3, ['sales'])).toMatch(/essencial/);
    expect(await call(1000, 3, ['xpto'])).toMatch(/inválido/);
    expect(await call(1000, 3, ['boletos'])).toMatch(/DEPENDENCIA/);
    expect(await call(1000, 3, ['custom_production'])).toMatch(/DEPENDENCIA/);
    expect((await planOf(store)).plan).toBe('crescimento');
  });

  it('cobrança fora do Asaas é obrigatória', async () => {
    await t.sql("UPDATE stores SET billing_mode = 'gateway' WHERE id = $1", [store]);
    const msg = await t.fails(admin, 'SELECT admin_set_custom_plan($1, $2, $3, $4::text[])', [store, 1000, 3, ['financial']]);
    expect(msg).toMatch(/contrato manual/);
    await t.sql("UPDATE stores SET billing_mode = 'manual_contract' WHERE id = $1", [store]);
  });

  it('limite menor que os vendedores atuais é recusado', async () => {
    const msg = await t.fails(admin, 'SELECT admin_set_custom_plan($1, $2, $3, $4::text[])', [store, 1000, 1, ['financial']]);
    expect(msg).toMatch(/LIMITE_VENDEDORES/);
    expect((await planOf(store)).plan).toBe('crescimento');
  });

  it('entra no Personalizado com valor zero: módulos escolhidos, limite e assinatura da loja', async () => {
    const res = await t.as<any>(admin, 'SELECT admin_set_custom_plan($1, $2, $3, $4::text[]) AS r', [store, 0, 3, ['financial', 'boletos', 'brand']]);
    expect(res[0].r).toMatchObject({ plan: 'customizado', monthly_cents: 0, seller_limit: 3 });
    expect(await planOf(store)).toEqual({ plan: 'customizado', lim: 3 });

    const [sub] = await t.sql<any>('SELECT plan_id, price_cents, status FROM subscriptions WHERE store_id = $1', [store]);
    expect(sub).toEqual({ plan_id: 'customizado', price_cents: 0, status: 'active' });

    expect(await enabledModules(store)).toEqual(['boletos', 'brand', 'customers', 'dashboard', 'financial', 'inventory', 'sales', 'settings']);
    expect(await activeOverrides(store)).toEqual(['boletos', 'brand', 'financial']);
    expect((await t.sql<{ n: number }>("SELECT count(*)::int AS n FROM admin_audit_logs WHERE store_id = $1 AND action = 'custom_plan_set'", [store]))[0].n).toBe(1);
  });

  it('ajuste pelo admin troca módulos e limite e revoga os ajustes anteriores', async () => {
    await t.as(admin, 'SELECT admin_set_custom_plan($1, $2, $3, $4::text[])', [store, 19990, 2, ['financial', 'production', 'custom_production', 'boletos']]);
    expect(await planOf(store)).toEqual({ plan: 'customizado', lim: 2 });
    const [sub] = await t.sql<any>('SELECT price_cents FROM subscriptions WHERE store_id = $1', [store]);
    expect(sub.price_cents).toBe(19990);
    expect(await enabledModules(store)).toEqual(['boletos', 'custom_production', 'customers', 'dashboard', 'financial', 'inventory', 'production', 'sales', 'settings']);
    expect(await activeOverrides(store)).toEqual(['boletos', 'custom_production', 'financial', 'production']);
  });

  it('limite de vendedores vale na inclusão: 3º vendedor com limite 2 é recusado', async () => {
    const msg = await t.fails('service', 'INSERT INTO store_members (store_id, user_id, role) VALUES ($1, $2, $3)', [store, s3, 'SELLER']);
    expect(msg).toMatch(/LIMITE_VENDEDORES/);
  });

  it('o fluxo comum não tira a loja do Personalizado', async () => {
    const msg = await t.fails(admin, 'SELECT admin_request_plan_change($1, $2)', [store, 'inicio']);
    expect(msg).toMatch(/PERSONALIZADO/);
    expect((await planOf(store)).plan).toBe('customizado');
  });

  it('saída pelo admin: sem vendedores extras, limite e ajustes apagados, plano e preço padrão restaurados', async () => {
    // Duas vendedoras: Início (1) não cabe, então a saída é recusada.
    const msg = await t.fails(admin, 'SELECT admin_clear_custom_plan($1, $2)', [store, 'inicio']);
    expect(msg).toMatch(/LIMITE_VENDEDORES/);

    await t.as(admin, 'SELECT admin_clear_custom_plan($1, $2)', [store, 'crescimento']);
    expect(await planOf(store)).toEqual({ plan: 'crescimento', lim: null });
    const [sub] = await t.sql<any>('SELECT plan_id, price_cents FROM subscriptions WHERE store_id = $1', [store]);
    expect(sub).toEqual({ plan_id: 'crescimento', price_cents: 9900 });
    expect(await activeOverrides(store)).toEqual([]);
    expect(await enabledModules(store)).toEqual(['boletos', 'customers', 'dashboard', 'financial', 'inventory', 'orders', 'sales', 'settings', 'suppliers']);
  });

  it('sair só vale a partir do Personalizado', async () => {
    const msg = await t.fails(admin, 'SELECT admin_clear_custom_plan($1, $2)', [store, 'avancado']);
    expect(msg).toMatch(/não está no plano Personalizado/);
  });

  it('o teste não aceita o Personalizado (admin e escolha de plano do teste)', async () => {
    const msg = await t.fails(admin, 'SELECT admin_set_custom_plan($1, $2, $3, $4::text[])', [trialStore, 1000, 3, ['financial']]);
    expect(msg).toMatch(/TESTE/);
    const msg2 = await t.fails(owner2, 'SELECT choose_trial_plan($1)', ['customizado']);
    expect(msg2).toMatch(/inválido|Plano/i);
  });

  it('o banco recusa plano personalizado sem limite de vendedores', async () => {
    let msg = '';
    try { await t.sql("UPDATE stores SET plan = 'customizado', custom_seller_limit = NULL WHERE id = $1", [store]); } catch (e: any) { msg = String(e.message); }
    expect(msg).toMatch(/stores_customizado_tem_limite/);
  });
});
