import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestDb, type TestDb } from './harness';
import { loadManageUsers } from '../doubles/edgeHarness';

// 084: criar loja no plano Personalizado ('customizado') pelo admin, sem assinatura até o admin definir valor e módulos.
describe('criação de loja no Personalizado (084)', () => {
  let t: TestDb;
  let fn: Awaited<ReturnType<typeof loadManageUsers>>;
  let admin: string;
  let dono: string[] = [];

  const criar = (who: string, reqId: string, owner: string, plan: string, mode: string, days: number | null = 30) =>
    t.as<{ r: { store_id: string; already_created: boolean } }>(who,
      `SELECT public.admin_create_store_with_owner($1::uuid, $2::uuid, $3, $4, $5, $6::int) AS r`,
      [reqId, owner, `Loja ${plan} ${mode}`, plan, mode, days]);

  // Timeout explícito de 60s: o setup do PGlite + edge double estoura o padrão de 10s quando o vitest roda a suíte completa.
  beforeAll(async () => {
    t = await createTestDb();
    fn = await loadManageUsers(t);
    admin = await t.createUser('admin.personalizado@teste.local', { platformAdmin: true });
    for (let i = 0; i < 8; i++) dono.push(await t.createUser(`dono${i}.personalizado@teste.local`));
  }, 60_000);

  afterAll(async () => { await t.close(); });

  it('admin cria loja no Personalizado em modo pago: plano customizado, ativa, sem assinatura, só essenciais ligados', async () => {
    const [{ r }] = await criar(admin, '00000000-0000-4000-8000-000000000001', dono[0], 'customizado', 'paid', 30);
    expect(r.already_created).toBe(false);
    const [st] = await t.sql<any>(`SELECT plan, status, billing_mode, valid_until > now() + interval '29 days' AS prazo_ok,
                                          is_trial, custom_seller_limit FROM public.stores WHERE id = $1`, [r.store_id]);
    expect(st).toEqual({ plan: 'customizado', status: 'active', billing_mode: 'manual_contract', prazo_ok: true, is_trial: false, custom_seller_limit: 1 });
    expect((await t.sql(`SELECT 1 FROM public.subscriptions WHERE store_id = $1`, [r.store_id]))).toHaveLength(0);
    const [own] = await t.sql<{ role: string }>(`SELECT role FROM public.store_members WHERE store_id = $1 AND user_id = $2`, [r.store_id, dono[0]]);
    expect(own.role).toBe('OWNER');
    // Só essenciais ligados; nenhum módulo opcional até o admin definir.
    const ligados = await t.sql<{ module_key: string }>(
      `SELECT sm.module_key FROM public.store_modules sm JOIN public.module_catalog mc ON mc.key = sm.module_key
        WHERE sm.store_id = $1 AND sm.enabled AND NOT mc.core`, [r.store_id]);
    expect(ligados).toEqual([]);
  });

  it('recusa Personalizado em trial (o plano não tem teste)', async () => {
    const msg = await t.fails(admin, `SELECT public.admin_create_store_with_owner($1::uuid, $2::uuid, 'Loja T', 'customizado', 'trial', NULL)`,
      ['00000000-0000-4000-8000-000000000002', dono[1]]);
    expect(msg).toMatch(/só para loja paga/);
    expect(await t.sql(`SELECT 1 FROM public.store_members WHERE user_id = $1`, [dono[1]])).toHaveLength(0);
  });

  it('recusa código de plano inválido (inclusive o legado custom e vazio)', async () => {
    for (const [i, plan] of ['pro', 'custom', 'foo', null].entries()) {
      const msg = await t.fails(admin, `SELECT public.admin_create_store_with_owner($1::uuid, $2::uuid, 'Loja X', $3, 'paid', 30)`,
        [`00000000-0000-4000-8000-0000000001${i}0`, dono[2], plan]);
      expect(msg, String(plan)).toMatch(/Plano inválido/);
    }
    expect(await t.sql(`SELECT 1 FROM public.store_members WHERE user_id = $1`, [dono[2]])).toHaveLength(0);
  });

  it('mantém os três planos padrão (pagos e trial) com assinatura do plano escolhido', async () => {
    const casos: [string, string, string][] = [['inicio', 'paid', dono[3]], ['crescimento', 'paid', dono[4]], ['avancado', 'trial', dono[5]]];
    for (const [i, [plan, mode, owner]] of casos.entries()) {
      const [{ r }] = await criar(admin, `00000000-0000-4000-8000-0000000002${i}0`, owner, plan, mode, 30);
      const [sb] = await t.sql<{ plan_id: string; status: string }>(`SELECT plan_id, status FROM public.subscriptions WHERE store_id = $1`, [r.store_id]);
      expect(sb.plan_id).toBe(plan);
      expect(sb.status).toBe(mode === 'trial' ? 'trialing' : 'active');
    }
  });

  it('depois da criação, o admin define valor e módulos pela admin_set_custom_plan (074)', async () => {
    const [{ r }] = await criar(admin, '00000000-0000-4000-8000-000000000003', dono[6], 'customizado', 'paid', 30);
    await t.as(admin, `SELECT public.admin_set_custom_plan($1::uuid, 19990, 2, ARRAY['boletos'])`, [r.store_id]);
    const [sb] = await t.sql<{ plan_id: string; price_cents: number }>(`SELECT plan_id, price_cents FROM public.subscriptions WHERE store_id = $1`, [r.store_id]);
    expect(sb).toEqual({ plan_id: 'customizado', price_cents: 19990 });
    const [bol] = await t.sql<{ enabled: boolean }>(`SELECT enabled FROM public.store_modules WHERE store_id = $1 AND module_key = 'boletos'`, [r.store_id]);
    expect(bol.enabled).toBe(true);
  });

  it('pedido repetido não cria outra loja (idempotência, 067)', async () => {
    const reqId = '00000000-0000-4000-8000-000000000004';
    const [{ r: a }] = await criar(admin, reqId, dono[7], 'inicio', 'paid', 30);
    const [{ r: b }] = await criar(admin, reqId, dono[7], 'inicio', 'paid', 30);
    expect(b.store_id).toBe(a.store_id);
    expect(b.already_created).toBe(true);
  });

  it('a Edge Function recusa Personalizado em trial antes de chamar o banco', async () => {
    const res = await fn.call(admin, { action: 'create_store', request_id: '00000000-0000-4000-8000-000000000005',
      store_name: 'Loja Edge', owner_name: 'Dono Edge', email: 'dono.edge@teste.local', plan: 'customizado', mode: 'trial' });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/Loja em teste não tem plano/);
  });
});
