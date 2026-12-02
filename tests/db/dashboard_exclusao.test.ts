import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestDb, type TestDb } from './harness';

/**
 * 079: dashboard financeiro não conta loja excluída (deleted_at) na base, no churn, no recebido nem em suspensos.
 * Lojas (cada conta é dona de uma loja):
 *  P inicio pagante, paga 49 hoje                      X crescimento encerrada pelo admin (churn 1)
 *  Z crescimento paga 99 hoje, encerrada e EXCLUÍDA    W trial excluída
 *  T teste (is_test) inicio pagante, paga 500 hoje     U teste (is_test) encerrada pelo admin
 *  + 'Loja Principal' do harness (plano custom, ativa, fora dos planos pagos: categoria outra)
 * Esperado: lojas_excluidas 2 (Z, W); lojas_de_teste_excluidas 2 (T, U); base 3 (P, X, Loja Principal);
 * churn 1 (só X); recebido 4900 (só P); pagantes 1 (P); suspensos encerradas 1 (X).
 */
describe('dashboard financeiro: exclusão de loja (079)', () => {
  let t: TestDb;
  let admin: string;
  const stores: Record<string, string> = {};
  let inicioPrice: number;

  const dash = async () => (await t.as(admin, 'SELECT admin_financeiro_dashboard() AS d'))[0].d as any;
  const excluir = async (id: string, nome: string) =>
    t.as(admin, 'SELECT admin_delete_store($1, $2)', [id, nome]);

  beforeAll(async () => {
    t = await createTestDb();
    admin = await t.createUser('admin-excl@teste.local', { platformAdmin: true });
    inicioPrice = (await t.sql<{ p: number }>(`SELECT price_cents AS p FROM plans WHERE key = 'inicio'`))[0].p;
    const own = (n: string) => t.createUser(`${n}-excl@teste.local`);

    stores.P = await t.createStore('P ativa', await own('p'), { plan: 'inicio' });
    await t.sql(`UPDATE stores SET valid_until = now() + interval '400 days' WHERE id = $1`, [stores.P]);
    await t.sql(`INSERT INTO subscription_payments (store_id, amount, period_days, paid_at) VALUES ($1, 49, 30, now())`, [stores.P]);

    stores.X = await t.createStore('X encerrada', await own('x'), { plan: 'crescimento' });
    await t.as(admin, 'SELECT admin_close_store($1)', [stores.X]);

    stores.Z = await t.createStore('Z excluida paga', await own('z'), { plan: 'crescimento' });
    await t.sql(`INSERT INTO subscription_payments (store_id, amount, period_days, paid_at) VALUES ($1, 99, 30, now())`, [stores.Z]);
    await t.as(admin, 'SELECT admin_close_store($1)', [stores.Z]);
    await excluir(stores.Z, 'Z excluida paga');

    stores.W = await t.createStore('W trial excluida', await own('w'), { status: 'trial' });
    await excluir(stores.W, 'W trial excluida');

    stores.T = await t.createStore('T teste', await own('tt'), { plan: 'inicio' });
    await t.sql(`UPDATE stores SET is_test = true, valid_until = now() + interval '400 days' WHERE id = $1`, [stores.T]);
    await t.sql(`INSERT INTO subscription_payments (store_id, amount, period_days, paid_at) VALUES ($1, 500, 30, now())`, [stores.T]);

    stores.U = await t.createStore('U teste encerrada', await own('u'), { plan: 'crescimento' });
    await t.sql(`UPDATE stores SET is_test = true WHERE id = $1`, [stores.U]);
    await t.as(admin, 'SELECT admin_close_store($1)', [stores.U]);
  }, 300_000);

  afterAll(async () => { await t?.close(); });

  it('só o admin de plataforma lê o dashboard (não-admin e anon recusados)', async () => {
    const outro = await t.createUser('nao-admin-excl@teste.local');
    await t.fails(outro, 'SELECT admin_financeiro_dashboard()');
    await t.fails(null, 'SELECT admin_financeiro_dashboard()');
  });

  it('lojas excluídas ficam no contador separado; lojas de teste contam à parte, sem sobreposição', async () => {
    const d = await dash();
    expect(d.lojas_excluidas).toBe(2);
    expect(d.lojas_de_teste_excluidas).toBe(2);
  });

  it('base não tem loja excluída nem de teste: P, X e a Loja Principal do harness', async () => {
    const d = await dash();
    expect(d.base_por_situacao.total).toBe(3);
    const mapa = Object.fromEntries(d.base_por_situacao.itens.map((i: any) => [i.situacao, i.quantidade]));
    expect(mapa).toEqual({ pagante: 1, atrasada: 0, teste_ativo: 0, teste_vencido: 0, suspensa: 0, encerrada: 1, outra: 1 });
    const soma = Object.values(mapa).reduce((a: number, b: any) => a + b, 0);
    expect(soma).toBe(d.base_por_situacao.total);
  });

  it('pagantes e MRR contam só P', async () => {
    const d = await dash();
    expect(d.pagantes.quantidade.valor).toBe(1);
    expect(d.mrr_centavos.valor).toBe(inicioPrice);
    const porPlano = Object.fromEntries(d.pagantes.por_plano.map((p: any) => [p.plano, p]));
    expect(porPlano.inicio.quantidade).toBe(1);
    expect(porPlano.crescimento.quantidade).toBe(0);
  });

  it('churn conta só X: Z (excluída) e U (teste) ficam fora', async () => {
    const d = await dash();
    expect(d.churn.encerradas_no_periodo.valor).toBe(1);
    expect(d.churn.taxa_pct.sem_dado).toBe(true);
  });

  it('recebido conta só o pagamento de P: Z (excluída) e T (teste) ficam fora', async () => {
    const d = await dash();
    expect(d.recebido.total_centavos.valor).toBe(4900);
    expect(d.recebido.total_centavos.sem_dado).toBe(false);
  });

  it('suspensos encerradas conta só X: Z (excluída) fica fora', async () => {
    const d = await dash();
    expect(d.suspensos.encerradas_ou_vencidas).toBe(1);
    expect(d.suspensos.suspensas_pelo_admin).toBe(0);
  });

  it('trials e conversões não contam loja excluída (W é trial excluída)', async () => {
    const d = await dash();
    expect(d.trials.ativos).toBe(0);
    expect(d.conversao_trial_para_pago.lojas_convertidas.valor).toBe(0);
  });
});
