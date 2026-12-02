import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestDb, type TestDb } from './harness';

/**
 * 078: evento 'trial_converted' na troca de plano feita a partir de trial.
 * Mesma transação: 'plan_changed' continua igual; 'trial_converted' só quando a loja estava em trial.
 */
describe('078: trial_converted', () => {
  let t: TestDb;
  let admin: string;
  let trialStore: string;
  let activeStore: string;

  beforeAll(async () => {
    t = await createTestDb();
    admin = await t.createUser('admin-conv@teste.local', { platformAdmin: true });
    trialStore = await t.createStore('Teste que converte', await t.createUser('dono-conv-t@teste.local'), { plan: 'crescimento', status: 'trial' });
    activeStore = await t.createStore('Loja ativa muda de plano', await t.createUser('dono-conv-a@teste.local'), { plan: 'crescimento' });
  }, 180_000);

  afterAll(async () => { await t?.close(); });

  const eventos = async (store: string) =>
    t.sql<{ action: string; details: any }>(
      'SELECT action, details FROM admin_audit_logs WHERE store_id = $1 ORDER BY created_at, id', [store]);

  it('troca a partir de trial grava trial_converted com status_before e plano, e mantém plan_changed', async () => {
    await t.as(admin, 'SELECT admin_request_plan_change($1, $2)', [trialStore, 'inicio']);
    const ev = await eventos(trialStore);
    const conv = ev.find(e => e.action === 'trial_converted');
    expect(conv).toBeDefined();
    expect(conv!.details.status_before).toBe('trial');
    expect(conv!.details.plan).toBe('inicio');
    expect(ev.some(e => e.action === 'plan_changed')).toBe(true);
  });

  it('troca de loja ativa não grava trial_converted', async () => {
    await t.as(admin, 'SELECT admin_request_plan_change($1, $2)', [activeStore, 'avancado']);
    const ev = await eventos(activeStore);
    expect(ev.some(e => e.action === 'plan_changed')).toBe(true);
    expect(ev.some(e => e.action === 'trial_converted')).toBe(false);
  });
});
