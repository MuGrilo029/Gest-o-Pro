import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestDb, type TestDb } from './harness';

/**
 * Dashboard financeiro (078): admin-only e números conferidos com dados semeados à mão.
 * Lojas (todas com dono próprio; cada conta é dona de no máximo uma loja):
 *  A inicio pagante (1 vendedor = limite)     B crescimento atrasada 3 dias   C avancado atrasada 15 dias
 *  D crescimento atrasada 40 dias            E crescimento suspensa pelo admin (já pagou)
 *  F crescimento encerrada pelo admin (já pagou)   G trial vence em 3 dias   H trial vence em 20 dias
 *  I trial vencido (nunca pagou)              J teste (is_test) pagante      K Personalizado pagante
 *  L plano legado 'pro'                       M inicio pagante criada como paga
 *  N trial que trocou de plano para inicio (trial_converted)
 * Esperado: pagantes = A, K, M; MRR = preço inicio x2 + 150000; recebido = 49 + 99 reais.
 * Datas de renovação/previsão dependem do dia; o teste confere o que é fixo e a regra das datas.
 */
describe('dashboard financeiro (078)', () => {
  let t: TestDb;
  let admin: string;
  let stores: Record<string, string> = {};
  let inicioPrice: number;
  let crescPrice: number;

  const dash = async () => (await t.as(admin, 'SELECT admin_financeiro_dashboard() AS d'))[0].d as any;

  beforeAll(async () => {
    t = await createTestDb();
    admin = await t.createUser('admin-dash@teste.local', { platformAdmin: true });
    const price = async (k: string) => (await t.sql<{ p: number }>('SELECT price_cents AS p FROM plans WHERE key = $1', [k]))[0].p;
    inicioPrice = await price('inicio');
    crescPrice = await price('crescimento');
    const own = (n: string) => t.createUser(`${n}-dash@teste.local`);
    const days = (d: number) => `now() + interval '${d} days'`;

    stores.A = await t.createStore('A', await own('a'), { plan: 'inicio' });
    await t.addMember(stores.A, await t.createUser('vend-a@teste.local'), 'SELLER');
    await t.sql(`UPDATE stores SET valid_until = ${days(400)} WHERE id = $1`, [stores.A]);

    stores.B = await t.createStore('B', await own('b'), { plan: 'crescimento' });
    await t.sql(`UPDATE stores SET valid_until = ${days(-3)} WHERE id = $1`, [stores.B]);
    stores.C = await t.createStore('C', await own('c'), { plan: 'avancado' });
    await t.sql(`UPDATE stores SET valid_until = ${days(-15)} WHERE id = $1`, [stores.C]);
    stores.D = await t.createStore('D', await own('d'), { plan: 'crescimento' });
    await t.sql(`UPDATE stores SET valid_until = ${days(-40)} WHERE id = $1`, [stores.D]);

    stores.E = await t.createStore('E', await own('e'), { plan: 'crescimento' });
    await t.sql(`INSERT INTO subscription_payments (store_id, amount, period_days, paid_at) VALUES ($1, 99, 30, now() - interval '1 day')`, [stores.E]);
    await t.as(admin, 'SELECT admin_set_status($1, $2, NULL, NULL, false)', [stores.E, 'suspended']);

    stores.F = await t.createStore('F', await own('f'), { plan: 'crescimento' });
    await t.sql(`INSERT INTO subscription_payments (store_id, amount, period_days, paid_at) VALUES ($1, 10, 30, now() - interval '2 days')`, [stores.F]);
    await t.as(admin, 'SELECT admin_close_store($1)', [stores.F]);

    stores.G = await t.createStore('G', await own('g'), { status: 'trial' });
    await t.sql(`UPDATE stores SET trial_ends_at = ${days(3)} WHERE id = $1`, [stores.G]);
    stores.H = await t.createStore('H', await own('h'), { status: 'trial' });
    await t.sql(`UPDATE stores SET trial_ends_at = ${days(20)} WHERE id = $1`, [stores.H]);
    stores.I = await t.createStore('I', await own('i'), { status: 'trial' });
    await t.sql(`UPDATE stores SET trial_ends_at = ${days(-1)} WHERE id = $1`, [stores.I]);

    stores.J = await t.createStore('J teste', await own('j'), { plan: 'inicio' });
    await t.sql(`UPDATE stores SET is_test = true, valid_until = ${days(400)} WHERE id = $1`, [stores.J]);
    await t.sql(`INSERT INTO subscription_payments (store_id, amount, period_days, paid_at) VALUES ($1, 500, 30, now())`, [stores.J]);

    stores.K = await t.createStore('K', await own('k'), { plan: 'crescimento' });
    await t.as(admin, 'SELECT admin_set_custom_plan($1, $2, $3, $4::text[])', [stores.K, 150000, 2, ['financial']]);
    await t.sql(`UPDATE stores SET valid_until = ${days(400)} WHERE id = $1`, [stores.K]);

    stores.L = await t.createStore('L', await own('l'));
    await t.sql(`INSERT INTO subscriptions (store_id, plan_id, status, price_cents) VALUES ($1, 'pro', 'active', 19900)`, [stores.L]);

    stores.M = await t.createStore('M', await own('m'), { plan: 'inicio' });
    await t.sql(`UPDATE stores SET valid_until = date_trunc('month', now()) + interval '1 month 2 days' WHERE id = $1`, [stores.M]);
    await t.sql(
      `INSERT INTO admin_audit_logs (admin_id, store_id, action, details, created_at)
       VALUES ($1, $2, 'create_store', '{"mode":"paid","plan":"inicio"}'::jsonb, now())`, [admin, stores.M]);

    stores.N = await t.createStore('N', await own('n'), { plan: 'crescimento', status: 'trial' });
    await t.as(admin, 'SELECT admin_request_plan_change($1, $2)', [stores.N, 'inicio']);

    // Pagamento antigo (fora de 12 meses) da loja A: não entra no recebido.
    await t.sql(`INSERT INTO subscription_payments (store_id, amount, period_days, paid_at) VALUES ($1, 49, 30, now() - interval '400 days')`, [stores.A]);
    await t.sql(`INSERT INTO subscription_payments (store_id, amount, period_days, paid_at) VALUES ($1, 49, 30, now())`, [stores.A]);
  }, 300_000);

  afterAll(async () => { await t?.close(); });

  it('só o admin de plataforma lê o dashboard (não-admin e anon recusados)', async () => {
    const outro = await t.createUser('nao-admin-dash@teste.local');
    await t.fails(outro, 'SELECT admin_financeiro_dashboard()');
    await t.fails(null, 'SELECT admin_financeiro_dashboard()');
  });

  it('exclui a loja de teste e conta pagantes por plano (A, K, M)', async () => {
    const d = await dash();
    expect(d.lojas_de_teste_excluidas).toBe(1);
    expect(d.pagantes.quantidade.valor).toBe(3);
    const porPlano = Object.fromEntries(d.pagantes.por_plano.map((p: any) => [p.plano, p]));
    expect(porPlano.inicio.quantidade).toBe(2);
    expect(porPlano.customizado.quantidade).toBe(1);
    expect(porPlano.crescimento.quantidade).toBe(0);
    expect(porPlano.crescimento.sem_dado).toBe(true);
    // Legados: L (pro) e a loja padrão do harness ('custom'), ambas ativas e fora dos pagantes.
    expect(d.pagantes.planos_legados_fora_dos_numeros).toBe(2);
  });

  it('MRR e ticket médio em centavos, sem trial e sem loja de teste', async () => {
    const d = await dash();
    expect(d.mrr_centavos.valor).toBe(inicioPrice * 2 + 150000);
    expect(d.ticket_medio_centavos.valor).toBe(Math.round((inicioPrice * 2 + 150000) / 3));
  });

  it('recebido: soma só pagamento de loja real dentro do período, origem manual', async () => {
    const d = await dash();
    expect(d.recebido.origem).toBe('registrado_manualmente');
    // 49 (A, hoje) + 99 (E, ontem) + 10 (F, anteontem) = 158 reais; J (teste) e o de 400 dias ficam fora.
    expect(d.recebido.total_centavos.valor).toBe(15800);
    expect(d.recebido.total_centavos.sem_dado).toBe(false);
  });

  it('atrasados por faixa e inadimplência = atrasados / (pagantes + atrasados)', async () => {
    const d = await dash();
    expect(d.atrasados.quantidade.valor).toBe(3);
    expect(d.atrasados.faixas.map((f: any) => f.quantidade)).toEqual([1, 1, 1]);
    expect(d.atrasados.inadimplencia_pct.valor).toBe(50);
  });

  it('suspensos separados, trials ativos e a vencer em 7 dias', async () => {
    const d = await dash();
    expect(d.suspensos.suspensas_pelo_admin).toBe(1);
    expect(d.suspensos.encerradas_ou_vencidas).toBe(1);
    expect(d.trials.ativos).toBe(3);
    expect(d.trials.vencem_em_7_dias).toBe(2);
  });

  it('conversão e churn: contagem real; taxa sem dado com motivo', async () => {
    const d = await dash();
    expect(d.conversao_trial_para_pago.lojas_convertidas.valor).toBe(1);
    expect(d.conversao_trial_para_pago.taxa_pct.sem_dado).toBe(true);
    expect(d.conversao_trial_para_pago.taxa_pct.motivo).toMatch(/início do período/);
    expect(d.churn.encerradas_no_periodo.valor).toBe(1);
    expect(d.churn.taxa_pct.sem_dado).toBe(true);
  });

  it('novos pagantes: conversão de trial e lojas criadas como pagas', async () => {
    const d = await dash();
    expect(d.novos_pagantes.valor).toBe(2);
  });

  it('previsão do próximo mês pega só a loja com vencimento no mês seguinte (M)', async () => {
    const d = await dash();
    expect(d.previsao_proximo_mes.quantidade).toBe(1);
    expect(d.previsao_proximo_mes.mrr_centavos).toBe(inicioPrice);
  });

  it('renovações em 30 dias: contagem consistente com as datas (depende do dia, não fixa)', async () => {
    const d = await dash();
    expect(d.renovacoes_proximos_30_dias.quantidade).toBeGreaterThanOrEqual(0);
    expect(d.renovacoes_proximos_30_dias.quantidade).toBeLessThanOrEqual(1);
  });

  it('lojas no limite de vendedores (A usa o único vendedor do inicio)', async () => {
    const d = await dash();
    expect(d.no_limite_de_vendedores.quantidade).toBe(1);
  });

  it('base por situação soma o total (14 lojas reais, incluindo a loja padrão do harness)', async () => {
    const d = await dash();
    expect(d.base_por_situacao.total).toBe(14);
    const mapa = Object.fromEntries(d.base_por_situacao.itens.map((i: any) => [i.situacao, i.quantidade]));
    expect(mapa).toEqual({ pagante: 3, atrasada: 3, teste_ativo: 3, teste_vencido: 1, suspensa: 1, encerrada: 1, outra: 2 });
    const soma = Object.values(mapa).reduce((a: number, b: any) => a + b, 0);
    expect(soma).toBe(d.base_por_situacao.total);
  });

  it('período inválido é recusado', async () => {
    await t.fails(admin, 'SELECT admin_financeiro_dashboard($1, $2)', ['2026-02-01', '2026-01-01']);
  });
});
