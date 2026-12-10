import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestDb, type TestDb } from './harness';

// 085: encerrar o teste e contratar (admin_end_trial). Só admin da plataforma; assinatura começa no encerramento.
describe('encerrar teste e contratar (085)', () => {
  let t: TestDb;
  let admin: string;
  let n = 0;

  const novaLoja = async (plan = 'avancado', status: 'trial' | 'active' = 'trial') => {
    n += 1;
    const owner = await t.createUser(`dono${n}.encerrar@teste.local`);
    const store = await t.createStore(`Loja Encerrar ${n}`, owner, { plan, status });
    return { owner, store };
  };
  const encerrar = (who: string | null, store: string, plan: string, cycle: string,
                    cents: number | null = null, limit: number | null = null, mods: string[] | null = null) =>
    t.as<{ r: any }>(who, 'SELECT public.admin_end_trial($1, $2, $3, $4, $5, $6::text[]) AS r',
      [store, plan, cycle, cents, limit, mods]);
  const falha = (who: string | null, store: string, plan: string, cycle: string,
                 cents: number | null = null, limit: number | null = null, mods: string[] | null = null) =>
    t.fails(who, 'SELECT public.admin_end_trial($1, $2, $3, $4, $5, $6::text[])', [store, plan, cycle, cents, limit, mods]);
  const loja = async (store: string) => (await t.sql<any>(
    `SELECT st.status, st.is_trial, st.plan, st.billing_mode, st.custom_seller_limit,
            abs(extract(epoch FROM st.trial_ends_at - now())) < 60 AS teste_acabou_agora,
            st.valid_until, sb.plan_id, sb.status AS sub_status, sb.billing_cycle, sb.price_cents,
            sb.current_period_start, sb.current_period_end
       FROM public.stores st LEFT JOIN public.subscriptions sb ON sb.store_id = st.id WHERE st.id = $1`, [store]))[0];
  const ligados = async (store: string) => (await t.sql<{ module_key: string }>(
    `SELECT module_key FROM public.store_modules WHERE store_id = $1 AND enabled ORDER BY 1`, [store])).map(r => r.module_key);

  beforeAll(async () => {
    t = await createTestDb();
    admin = await t.createUser('admin.encerrar@teste.local', { platformAdmin: true });
  }, 180_000);

  afterAll(async () => { await t?.close(); });

  it('converte nos três planos padrão, mensal e anual, com preço e período corretos', async () => {
    const plans = await t.sql<{ key: string; price_cents: number; annual_price_cents: number }>(
      `SELECT key, price_cents, annual_price_cents FROM public.plans WHERE key IN ('inicio', 'crescimento', 'avancado')`);
    expect(plans).toHaveLength(3);
    for (const pl of plans) {
      for (const cycle of ['monthly', 'yearly']) {
        const { store } = await novaLoja('avancado');
        const [{ r }] = await encerrar(admin, store, pl.key, cycle);
        const price = cycle === 'yearly' ? pl.annual_price_cents : pl.price_cents;
        expect(price, pl.key).toBeGreaterThan(0);
        expect(r).toMatchObject({ store_id: store, plan: pl.key, cycle, price_cents: price });
        const [{ meses, comeca_agora }] = await t.sql<any>(
          `SELECT (extract(year FROM age($2::timestamptz, $1::timestamptz)) * 12 + extract(month FROM age($2::timestamptz, $1::timestamptz)))::int AS meses,
                  abs(extract(epoch FROM $1::timestamptz - now())) < 60 AS comeca_agora`, [r.period_start, r.period_end]);
        expect(meses, `${pl.key} ${cycle}`).toBe(cycle === 'yearly' ? 12 : 1);
        expect(comeca_agora).toBe(true);

        const s = await loja(store);
        expect(s).toMatchObject({ status: 'active', is_trial: false, plan: pl.key, billing_mode: 'manual_contract',
          custom_seller_limit: null, teste_acabou_agora: true, plan_id: pl.key, sub_status: 'active',
          billing_cycle: cycle, price_cents: price });
        expect(new Date(s.valid_until).getTime()).toBe(new Date(r.period_end).getTime());
        expect(new Date(s.current_period_end).getTime()).toBe(new Date(r.period_end).getTime());
        expect(new Date(s.current_period_start).getTime()).toBe(new Date(r.period_start).getTime());
      }
    }
  });

  it('aplica os módulos do plano escolhido (sai o conjunto do teste)', async () => {
    const { store } = await novaLoja('avancado');
    const esperado = (await t.sql<{ module_key: string }>(
      `SELECT pm.module_key FROM public.plan_modules pm JOIN public.module_catalog mc ON mc.key = pm.module_key
        WHERE pm.plan_key = 'inicio' AND mc.active AND (pm.enabled OR mc.core) ORDER BY 1`)).map(r => r.module_key);
    await encerrar(admin, store, 'inicio', 'monthly');
    expect(await ligados(store)).toEqual(esperado);
    const [{ store_effective_status: eff }] = await t.sql<any>(
      `SELECT public.store_effective_status(status, trial_ends_at, valid_until) FROM public.stores WHERE id = $1`, [store]);
    expect(eff).toBe('active');
  });

  it('Personalizado: valor, limite e módulos gravados na mesma chamada; assinatura ativa mensal', async () => {
    const { store } = await novaLoja('crescimento');
    const [{ r }] = await encerrar(admin, store, 'customizado', 'monthly', 15000, 2, ['boletos', 'brand']);
    expect(r).toMatchObject({ plan: 'customizado', cycle: 'monthly', price_cents: 15000 });
    const s = await loja(store);
    expect(s).toMatchObject({ status: 'active', is_trial: false, plan: 'customizado', custom_seller_limit: 2,
      plan_id: 'customizado', sub_status: 'active', billing_cycle: 'monthly', price_cents: 15000 });
    expect(new Date(s.current_period_end).getTime()).toBe(new Date(r.period_end).getTime());
    const opcionais = (await t.sql<{ module_key: string }>(
      `SELECT sm.module_key FROM public.store_modules sm JOIN public.module_catalog mc ON mc.key = sm.module_key
        WHERE sm.store_id = $1 AND sm.enabled AND NOT mc.core ORDER BY 1`, [store])).map(x => x.module_key);
    expect(opcionais).toEqual(['boletos', 'brand']);
  });

  it('Personalizado: recusa anual, dados faltando e as validações da 082 (sem mudar a loja)', async () => {
    const { store } = await novaLoja('crescimento');
    expect(await falha(admin, store, 'customizado', 'yearly', 1000, 2, [])).toMatch(/só mensal/);
    expect(await falha(admin, store, 'customizado', 'monthly', null, 2, [])).toMatch(/informe valor mensal/);
    expect(await falha(admin, store, 'customizado', 'monthly', 1000, 9, [])).toMatch(/Limite de vendedores inválido/);
    expect(await falha(admin, store, 'customizado', 'monthly', 1000, 2, ['custom_production'])).toMatch(/DEPENDENCIA/);
    expect(await falha(admin, store, 'inicio', 'monthly', 1000, null, null)).toMatch(/só valem para o plano Personalizado/);
    const s = await loja(store);
    expect(s).toMatchObject({ status: 'trial', plan: 'crescimento', sub_status: 'trialing' });
  });

  it('trial vencido também converte', async () => {
    const { store } = await novaLoja('avancado');
    await t.sql(`UPDATE public.stores SET trial_ends_at = now() - interval '3 days' WHERE id = $1`, [store]);
    await encerrar(admin, store, 'crescimento', 'monthly');
    expect(await loja(store)).toMatchObject({ status: 'active', plan: 'crescimento', sub_status: 'active' });
  });

  it('loja de teste sem assinatura ganha a assinatura ativa', async () => {
    n += 1;
    const owner = await t.createUser(`dono${n}.encerrar@teste.local`);
    const store = await t.createStore(`Loja Sem Assinatura ${n}`, owner, { status: 'trial' });
    expect(await t.sql(`SELECT 1 FROM public.subscriptions WHERE store_id = $1`, [store])).toHaveLength(0);
    await encerrar(admin, store, 'avancado', 'yearly');
    expect(await loja(store)).toMatchObject({ plan_id: 'avancado', sub_status: 'active', billing_cycle: 'yearly' });
  });

  it('recusa quem não é admin da plataforma: dono, outro usuário e anônimo', async () => {
    const { owner, store } = await novaLoja('avancado');
    const outro = await t.createUser('outro.encerrar@teste.local');
    for (const who of [owner, outro]) {
      expect(await falha(who, store, 'inicio', 'monthly')).toMatch(/admin|permiss|negad/i);
    }
    expect(await falha(null, store, 'inicio', 'monthly')).toMatch(/permission denied/i);
    expect(await loja(store)).toMatchObject({ status: 'trial', sub_status: 'trialing' });
  });

  it('EXECUTE: só authenticated (sem PUBLIC e sem anon)', async () => {
    const [g] = await t.sql<any>(
      `SELECT has_function_privilege('anon', 'public.admin_end_trial(uuid,text,text,integer,integer,text[])', 'EXECUTE') AS anon,
              has_function_privilege('authenticated', 'public.admin_end_trial(uuid,text,text,integer,integer,text[])', 'EXECUTE') AS auth`);
    expect(g).toEqual({ anon: false, auth: true });
  });

  it('recusa loja paga, encerrada, suspensa e excluída', async () => {
    const { store: paga } = await novaLoja('inicio', 'active');
    expect(await falha(admin, paga, 'crescimento', 'monthly')).toMatch(/não está em teste \(situação: paga\)/);

    const { store: enc } = await novaLoja('avancado');
    await t.sql(`UPDATE public.stores SET status = 'expired' WHERE id = $1`, [enc]);
    expect(await falha(admin, enc, 'inicio', 'monthly')).toMatch(/situação: encerrada/);

    const { store: sus } = await novaLoja('avancado');
    await t.sql(`UPDATE public.stores SET status = 'suspended' WHERE id = $1`, [sus]);
    expect(await falha(admin, sus, 'inicio', 'monthly')).toMatch(/situação: suspensa/);

    const { store: exc } = await novaLoja('avancado');
    await t.sql(`UPDATE public.stores SET deleted_at = now() WHERE id = $1`, [exc]);
    expect(await falha(admin, exc, 'inicio', 'monthly')).toMatch(/Loja excluída/);
  });

  it('recusa plano e ciclo inválidos', async () => {
    const { store } = await novaLoja('avancado');
    for (const p of ['pro', 'custom', 'trial', 'foo']) expect(await falha(admin, store, p, 'monthly')).toMatch(/Plano inválido/);
    for (const c of ['annual', 'semanal', 'MONTHLY']) expect(await falha(admin, store, 'inicio', c)).toMatch(/Ciclo inválido/);
  });

  it('recusa por limite de vendedores, com a contagem, e não muda a loja', async () => {
    const { store } = await novaLoja('avancado');
    for (let i = 0; i < 2; i++) await t.addMember(store, await t.createUser(`vend${i}.encerrar@teste.local`), 'SELLER');
    const msg = await falha(admin, store, 'inicio', 'monthly');
    expect(msg).toMatch(/LIMITE_VENDEDORES: remova 1 vendedor\(es\).*limite 1, a loja tem 2/);
    expect(await loja(store)).toMatchObject({ status: 'trial', sub_status: 'trialing' });
    // Personalizado com limite menor também recusa (regra da 082).
    expect(await falha(admin, store, 'customizado', 'monthly', 1000, 1, [])).toMatch(/LIMITE_VENDEDORES/);
    expect(await loja(store)).toMatchObject({ status: 'trial', plan: 'avancado' });
    // Plano que comporta: passa.
    await encerrar(admin, store, 'crescimento', 'monthly');
  });

  it('grava a auditoria end_trial e trial_converted na mesma transação', async () => {
    const { store } = await novaLoja('avancado');
    const [{ fim }] = await t.sql<any>(`SELECT trial_ends_at AS fim FROM public.stores WHERE id = $1`, [store]);
    const [{ r }] = await encerrar(admin, store, 'crescimento', 'yearly');
    const logs = await t.sql<any>(
      `SELECT admin_id, action, details FROM public.admin_audit_logs
        WHERE store_id = $1 AND action IN ('end_trial', 'trial_converted') ORDER BY action`, [store]);
    expect(logs.map(l => l.action)).toEqual(['end_trial', 'trial_converted']);
    const e = logs[0];
    expect(e.admin_id).toBe(admin);
    expect(e.details).toMatchObject({ plan: 'crescimento', cycle: 'yearly', price_cents: r.price_cents });
    expect(new Date(e.details.trial_ends_at_anterior).getTime()).toBe(new Date(fim).getTime());
    expect(new Date(e.details.period_end).getTime()).toBe(new Date(r.period_end).getTime());
    expect(logs[1].details).toMatchObject({ status_before: 'trial', from: 'avancado', plan: 'crescimento' });
  });

  it('segunda chamada na mesma loja é recusada (já é paga)', async () => {
    const { store } = await novaLoja('avancado');
    await encerrar(admin, store, 'inicio', 'monthly');
    expect(await falha(admin, store, 'crescimento', 'yearly')).toMatch(/situação: paga/);
    expect(await loja(store)).toMatchObject({ plan: 'inicio', billing_cycle: 'monthly' });
  });

  it('dashboard financeiro: a loja convertida sai de teste e entra em pagantes, MRR e conversões', async () => {
    const dash = async () => (await t.as<{ d: any }>(admin, 'SELECT public.admin_financeiro_dashboard() AS d'))[0].d;
    const { store } = await novaLoja('avancado');
    const antes = await dash();
    const [{ price_cents }] = await t.sql<any>(`SELECT price_cents FROM public.plans WHERE key = 'crescimento'`);
    await encerrar(admin, store, 'crescimento', 'monthly');
    const depois = await dash();
    expect(depois.pagantes.quantidade.valor - antes.pagantes.quantidade.valor).toBe(1);
    expect(depois.trials.ativos - antes.trials.ativos).toBe(-1);
    expect(Number(depois.mrr_centavos.valor) - Number(antes.mrr_centavos.valor)).toBe(price_cents);
    expect(depois.conversao_trial_para_pago.lojas_convertidas.valor - antes.conversao_trial_para_pago.lojas_convertidas.valor).toBe(1);
    expect(depois.novos_pagantes.valor - antes.novos_pagantes.valor).toBe(1);
  });

  it('recusa plano padrão se o preço do ciclo (price_cents ou annual_price_cents) for NULL', async () => {
    const { store } = await novaLoja('avancado');
    const [{ annual_price_cents: origAnnual }] = await t.sql<any>(`SELECT annual_price_cents FROM public.plans WHERE key = 'inicio'`);
    try {
      await t.sql(`ALTER TABLE public.plans ALTER COLUMN annual_price_cents DROP NOT NULL`);
      await t.sql(`UPDATE public.plans SET annual_price_cents = NULL WHERE key = 'inicio'`);
      expect(await falha(admin, store, 'inicio', 'yearly')).toMatch(/Preço do plano inicio no ciclo yearly não configurado/);
      expect(await loja(store)).toMatchObject({ status: 'trial', sub_status: 'trialing' });
    } finally {
      await t.sql(`UPDATE public.plans SET annual_price_cents = $1 WHERE key = 'inicio'`, [origAnnual]);
      await t.sql(`ALTER TABLE public.plans ALTER COLUMN annual_price_cents SET NOT NULL`);
    }
  });
});
