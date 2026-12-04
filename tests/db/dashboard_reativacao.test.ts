import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestDb, type TestDb } from './harness';

/**
 * Loja encerrada que volta a assinar (decisão do dono): conta como pagante de novo.
 * Lojas (cada conta é dona de uma loja):
 *  O  inicio pagante, ativa (sempre pagante)
 *  R  crescimento pagante, encerrada pelo admin (close_store) e depois reativada (admin_set_status active, 30 dias)
 * Antes da reativação: pagantes 1 (O), churn 1 (R), base encerrada 1.
 * Depois: pagantes 2 (O, R), MRR = inicio + crescimento, base pagante 2, encerrada 0, churn continua 1
 * (a saída do período da encerramento continua contando).
 */
describe('dashboard financeiro: loja encerrada que volta a pagar (080 + teste)', () => {
  let t: TestDb;
  let admin: string;
  const stores: Record<string, string> = {};
  let inicioPrice: number;
  let crescPrice: number;

  const dash = async () => (await t.as(admin, 'SELECT admin_financeiro_dashboard() AS d'))[0].d as any;
  const mapa = (d: any) => Object.fromEntries(d.base_por_situacao.itens.map((i: any) => [i.situacao, i.quantidade]));

  beforeAll(async () => {
    t = await createTestDb();
    admin = await t.createUser('admin-react@teste.local', { platformAdmin: true });
    const price = async (k: string) => (await t.sql<{ p: number }>('SELECT price_cents AS p FROM plans WHERE key = $1', [k]))[0].p;
    inicioPrice = await price('inicio');
    crescPrice = await price('crescimento');
    stores.O = await t.createStore('O ativa', await t.createUser('o-react@teste.local'), { plan: 'inicio' });
    await t.sql(`UPDATE stores SET valid_until = now() + interval '400 days' WHERE id = $1`, [stores.O]);
    stores.R = await t.createStore('R reativada', await t.createUser('r-react@teste.local'), { plan: 'crescimento' });
    await t.sql(`UPDATE stores SET valid_until = now() + interval '400 days' WHERE id = $1`, [stores.R]);
    await t.sql(`INSERT INTO subscription_payments (store_id, amount, period_days, paid_at) VALUES ($1, 99, 30, now() - interval '5 days')`, [stores.R]);
    await t.as(admin, 'SELECT admin_close_store($1)', [stores.R]);
  }, 300_000);

  afterAll(async () => { await t?.close(); });

  it('loja encerrada não conta como pagante e o churn conta a saída', async () => {
    const d = await dash();
    expect(d.pagantes.quantidade.valor).toBe(1);
    expect(d.churn.encerradas_no_periodo.valor).toBe(1);
    expect(mapa(d).encerrada).toBe(1);
  });

  it('reativada com dias volta a contar na base, nos pagantes e no MRR; o churn do período continua', async () => {
    await t.as(admin, 'SELECT admin_set_status($1, $2, NULL, $3, false)', [stores.R, 'active', 30]);
    const d = await dash();
    expect(d.pagantes.quantidade.valor).toBe(2);
    expect(d.mrr_centavos.valor).toBe(inicioPrice + crescPrice);
    expect(mapa(d).pagante).toBe(2);
    expect(mapa(d).encerrada).toBe(0);
    expect(d.base_por_situacao.total).toBe(3);
    expect(d.churn.encerradas_no_periodo.valor).toBe(1);
  });

  it('só o admin de plataforma lê o dashboard (não-admin e anon recusados)', async () => {
    const outro = await t.createUser('nao-admin-react@teste.local');
    await t.fails(outro, 'SELECT admin_financeiro_dashboard()');
    await t.fails(null, 'SELECT admin_financeiro_dashboard()');
  });
});
