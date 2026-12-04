import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestDb, type TestDb } from './harness';

/**
 * 080: churn conta pagante que saiu no período (encerramento ou exclusão), uma vez por loja.
 * Lojas (cada conta é dona de uma loja). "hist" = evento create_store de 400 dias atrás (plano no log).
 *  P1 inicio pagante ativa (base)                 C1 crescimento pagante encerrada (churn)
 *  E1 avancado pagante excluída, sem encerrar (churn + excluída de pagante)
 *  E2 inicio pagante encerrada e depois excluída (churn 1x + excluída de pagante)
 *  N1 trial excluída (não conta)                  N2 crescimento suspensa e excluída (não conta: não estava ativa)
 *  T1 teste encerrada (não conta)                 T2 teste excluída (não conta)
 *  O1 crescimento encerrada ANTES do período (não conta)
 *  + 'Loja Principal' do harness (plano custom, ativa: categoria outra)
 * Esperado: churn 3 (C1, E1, E2); excluidas_de_pagantes 2 (E1, E2); lojas_excluidas 5; lojas_de_teste_excluidas 1;
 * base 4 (P1 pagante, C1 e O1 encerradas, Loja Principal outra).
 */
describe('dashboard financeiro: churn de pagante (080)', () => {
  let t: TestDb;
  let admin: string;
  const stores: Record<string, string> = {};

  const dash = async () => (await t.as(admin, 'SELECT admin_financeiro_dashboard() AS d'))[0].d as any;
  const excluir = (id: string, nome: string) => t.as(admin, 'SELECT admin_delete_store($1, $2)', [id, nome]);
  const encerrar = (id: string) => t.as(admin, 'SELECT admin_close_store($1)', [id]);
  const hist = (id: string, plan: string, mode = 'paid') =>
    t.sql(`INSERT INTO admin_audit_logs (admin_id, store_id, action, details, created_at)
           VALUES ($1, $2, 'create_store', $3::jsonb, now() - interval '400 days')`,
      [admin, id, JSON.stringify({ mode, plan })]);

  beforeAll(async () => {
    t = await createTestDb();
    admin = await t.createUser('admin-churn@teste.local', { platformAdmin: true });
    const own = (n: string) => t.createUser(`${n}-churn@teste.local`);

    stores.P1 = await t.createStore('P1 ativa', await own('p1'), { plan: 'inicio' });
    await t.sql(`UPDATE stores SET valid_until = now() + interval '400 days' WHERE id = $1`, [stores.P1]);
    await hist(stores.P1, 'inicio');

    stores.C1 = await t.createStore('C1 pagante encerrada', await own('c1'), { plan: 'crescimento' });
    await hist(stores.C1, 'crescimento');
    await encerrar(stores.C1);

    stores.E1 = await t.createStore('E1 pagante excluida', await own('e1'), { plan: 'avancado' });
    await hist(stores.E1, 'avancado');
    await excluir(stores.E1, 'E1 pagante excluida');

    stores.E2 = await t.createStore('E2 encerrada e excluida', await own('e2'), { plan: 'inicio' });
    await hist(stores.E2, 'inicio');
    await encerrar(stores.E2);
    await excluir(stores.E2, 'E2 encerrada e excluida');

    stores.N1 = await t.createStore('N1 trial excluida', await own('n1'), { status: 'trial' });
    await hist(stores.N1, 'crescimento', 'trial');
    await excluir(stores.N1, 'N1 trial excluida');

    stores.N2 = await t.createStore('N2 suspensa excluida', await own('n2'), { plan: 'crescimento' });
    await hist(stores.N2, 'crescimento');
    await t.as(admin, 'SELECT admin_set_status($1, $2, NULL, NULL, false)', [stores.N2, 'suspended']);
    await excluir(stores.N2, 'N2 suspensa excluida');

    stores.T1 = await t.createStore('T1 teste encerrada', await own('t1'), { plan: 'crescimento' });
    await t.sql(`UPDATE stores SET is_test = true WHERE id = $1`, [stores.T1]);
    await hist(stores.T1, 'crescimento');
    await encerrar(stores.T1);

    stores.T2 = await t.createStore('T2 teste excluida', await own('t2'), { plan: 'inicio' });
    await t.sql(`UPDATE stores SET is_test = true WHERE id = $1`, [stores.T2]);
    await hist(stores.T2, 'inicio');
    await excluir(stores.T2, 'T2 teste excluida');

    stores.O1 = await t.createStore('O1 saiu antes', await own('o1'), { plan: 'crescimento' });
    await hist(stores.O1, 'crescimento');
    await encerrar(stores.O1);
    await t.sql(`UPDATE admin_audit_logs SET created_at = now() - interval '400 days'
                  WHERE store_id = $1 AND action = 'close_store'`, [stores.O1]);
  }, 300_000);

  afterAll(async () => { await t?.close(); });

  it('só o admin de plataforma lê o dashboard (não-admin e anon recusados)', async () => {
    const outro = await t.createUser('nao-admin-churn@teste.local');
    await t.fails(outro, 'SELECT admin_financeiro_dashboard()');
    await t.fails(null, 'SELECT admin_financeiro_dashboard()');
  });

  it('churn conta pagante encerrada e pagante excluída; cada loja uma vez (E2 entra só uma vez)', async () => {
    const d = await dash();
    expect(d.churn.encerradas_no_periodo.valor).toBe(3);
    expect(d.churn.taxa_pct.sem_dado).toBe(true);
  });

  it('excluidas_de_pagantes conta só pagante excluída no período (E1, E2)', async () => {
    const d = await dash();
    expect(d.excluidas_de_pagantes).toBe(2);
  });

  it('contadores separados: excluídas, e teste excluída fora do contador de teste', async () => {
    const d = await dash();
    expect(d.lojas_excluidas).toBe(5);
    expect(d.lojas_de_teste_excluidas).toBe(1);
  });

  it('base não tem loja excluída nem de teste: P1, C1, O1 e a Loja Principal do harness', async () => {
    const d = await dash();
    expect(d.base_por_situacao.total).toBe(4);
    const mapa = Object.fromEntries(d.base_por_situacao.itens.map((i: any) => [i.situacao, i.quantidade]));
    expect(mapa).toEqual({ pagante: 1, atrasada: 0, teste_ativo: 0, teste_vencido: 0, suspensa: 0, encerrada: 2, outra: 1 });
  });

  it('pagantes conta só P1', async () => {
    const d = await dash();
    expect(d.pagantes.quantidade.valor).toBe(1);
  });
});
