import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestDb, type TestDb } from './harness';

/**
 * Revisão da migração 074 (plano Personalizado): casos de borda que o plano principal não cobria.
 * - loja de teste com prazo vencido (status cru 'trial', status efetivo 'expired') não pode entrar nem sair
 *   do Personalizado, porque a troca deixaria a loja presa como encerrada;
 * - a troca pelo fluxo comum continua funcionando para os planos padrão.
 */
describe('plano Personalizado: revisão da 074', () => {
  let t: TestDb;
  let admin: string;
  let ownerExpired: string;
  let ownerPaid: string;
  let expiredTrial: string;
  let paidStore: string;

  beforeAll(async () => {
    t = await createTestDb();
    admin = await t.createUser('admin-rev@teste.local', { platformAdmin: true });
    ownerExpired = await t.createUser('dono-trial-vencido@teste.local');
    ownerPaid = await t.createUser('dono-pago-rev@teste.local');
    expiredTrial = await t.createStore('Loja Teste Vencida', ownerExpired, { plan: 'crescimento', status: 'trial' });
    await t.sql("UPDATE stores SET trial_ends_at = now() - interval '1 day' WHERE id = $1", [expiredTrial]);
    paidStore = await t.createStore('Loja Paga Rev', ownerPaid, { plan: 'inicio' });
  }, 180_000);

  afterAll(async () => { await t?.close(); });

  it('trial vencido (status efetivo expired) não recebe o Personalizado', async () => {
    const msg = await t.fails(admin, 'SELECT admin_set_custom_plan($1, $2, $3, $4::text[])', [expiredTrial, 1000, 3, []]);
    expect(msg).toMatch(/encerrada/i);
    const [row] = await t.sql<{ plan: string }>('SELECT plan FROM stores WHERE id = $1', [expiredTrial]);
    expect(row.plan).toBe('crescimento');
  });

  it('saída do Personalizado também é recusada para loja com trial vencido', async () => {
    // Estado que só chega aqui se a loja tiver entrado antes de vencer: forçado direto no banco.
    await t.sql(
      `UPDATE stores SET plan = 'customizado', custom_seller_limit = 2 WHERE id = $1`, [expiredTrial]);
    await t.sql(
      `UPDATE subscriptions SET plan_id = 'customizado' WHERE store_id = $1`, [expiredTrial]);
    const msg = await t.fails(admin, 'SELECT admin_clear_custom_plan($1, $2)', [expiredTrial, 'inicio']);
    expect(msg).toMatch(/encerrada/i);
  });

  it('troca pelo fluxo comum continua valendo para os planos padrão (inicio -> crescimento)', async () => {
    const r = await t.as<{ r: any }>(admin, 'SELECT admin_request_plan_change($1, $2) AS r', [paidStore, 'crescimento']);
    expect(r[0].r.kind).toBe('upgrade');
    const [st] = await t.sql<{ plan: string }>('SELECT plan FROM stores WHERE id = $1', [paidStore]);
    expect(st.plan).toBe('crescimento');
  });

  it('trial vencido não muda de plano pelo fluxo comum (planos padrão, 076)', async () => {
    const owner3 = await t.createUser('dono-trial-vencido-2@teste.local');
    const store3 = await t.createStore('Loja Trial Vencida Padrão', owner3, { plan: 'inicio', status: 'trial' });
    await t.sql("UPDATE stores SET trial_ends_at = now() - interval '1 day' WHERE id = $1", [store3]);
    const msg = await t.fails(admin, 'SELECT admin_request_plan_change($1, $2)', [store3, 'crescimento']);
    expect(msg).toMatch(/encerrada/i);
    const [row] = await t.sql<{ plan: string }>('SELECT plan FROM stores WHERE id = $1', [store3]);
    expect(row.plan).toBe('inicio');
  });
});
