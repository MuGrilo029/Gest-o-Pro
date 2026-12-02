import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestDb, type TestDb } from './harness';

/**
 * Auditoria (2/12): RPCs de loja (admin_extend_store, admin_set_status) em estados e valores de borda.
 * Cada teste descreve o comportamento esperado; os que falham mostram o achado.
 */
describe('auditoria: extensão e status de loja', () => {
  let t: TestDb;
  let admin: string;
  let owner: string;
  let suspendedPaid: string;
  let expiredRaw: string;
  let paidStore: string;

  beforeAll(async () => {
    t = await createTestDb();
    admin = await t.createUser('admin-aud@teste.local', { platformAdmin: true });
    owner = await t.createUser('dono-aud@teste.local');
    suspendedPaid = await t.createStore('Loja Suspensa Paga', await t.createUser('d1-aud@teste.local'), { plan: 'crescimento' });
    await t.sql("UPDATE stores SET status = 'suspended' WHERE id = $1", [suspendedPaid]);
    expiredRaw = await t.createStore('Loja Expirada Crua', await t.createUser('d2-aud@teste.local'), { plan: 'inicio' });
    await t.sql("UPDATE stores SET status = 'expired' WHERE id = $1", [expiredRaw]);
    paidStore = await t.createStore('Loja Paga Aud', await t.createUser('d3-aud@teste.local'), { plan: 'inicio' });
  }, 180_000);

  afterAll(async () => { await t?.close(); });

  it('extensão de loja suspensa não diz sucesso sem reativar a loja', async () => {
    let err = '';
    try { await t.as(admin, 'SELECT admin_extend_store($1, NULL, $2)', [suspendedPaid, 5]); } catch (e: any) { err = String(e.message); }
    const [st] = await t.sql<{ status: string }>('SELECT status FROM stores WHERE id = $1', [suspendedPaid]);
    // Aceitável: recusar com mensagem, ou reativar. Não aceitável: sucesso com a loja ainda suspensa.
    expect(err !== '' || st.status === 'active').toBe(true);
  });

  it('extensão de loja com status expired cru não diz sucesso sem reativar', async () => {
    let err = '';
    try { await t.as(admin, 'SELECT admin_extend_store($1, NULL, $2)', [expiredRaw, 5]); } catch (e: any) { err = String(e.message); }
    const [st] = await t.sql<{ status: string }>('SELECT status FROM stores WHERE id = $1', [expiredRaw]);
    expect(err !== '' || st.status === 'active').toBe(true);
  });

  it('extensão recusa valor negativo (horas negativas com dias positivos não encurtam o prazo)', async () => {
    await t.fails(admin, 'SELECT admin_extend_store($1, $2, $3)', [paidStore, -48, 1]);
  });

  it('admin_set_status ativo recusa dias negativos (não cria validade no passado)', async () => {
    await t.fails(admin, 'SELECT admin_set_status($1, $2, NULL, $3, false)', [paidStore, 'active', -5]);
  });

  // DECISÃO PENDENTE (não corrigido): admin_set_status 'trial' numa loja com assinatura deixa a assinatura 'active'.
  it.skip('admin_set_status trial numa loja paga: a assinatura não fica ativa em conflito com o status', async () => {
    // Achado de consistência (decisão a confirmar): o status vira 'trial' e a assinatura continua 'active'.
    await t.as(admin, 'SELECT admin_set_status($1, $2, NULL, $3, false)', [paidStore, 'trial', 3]);
    const [sb] = await t.sql<{ status: string }>('SELECT status FROM subscriptions WHERE store_id = $1', [paidStore]);
    expect(sb.status).not.toBe('active');
  });

  it('trial vencido (status cru trial) continua estendível e volta a trial', async () => {
    const d = await t.createUser('d5-aud@teste.local');
    const trialExp = await t.createStore('Loja Trial Vencido Aud', d, { plan: 'crescimento', status: 'trial' });
    await t.sql("UPDATE stores SET trial_ends_at = now() - interval '1 day' WHERE id = $1", [trialExp]);
    await t.as(admin, 'SELECT admin_extend_store($1, NULL, $2)', [trialExp, 3]);
    const [st] = await t.sql<{ status: string; trial_ends_at: Date }>('SELECT status, trial_ends_at FROM stores WHERE id = $1', [trialExp]);
    expect(st.status).toBe('trial');
    expect(new Date(st.trial_ends_at).getTime()).toBeGreaterThan(Date.now());
  });

  it('loja suspensa sem assinatura: aplicar módulos mantém o core', async () => {
    const orphan = await t.createStore('Loja Sem Assinatura', await t.createUser('d4-aud@teste.local'));
    await t.sql("UPDATE stores SET status = 'suspended' WHERE id = $1", [orphan]);
    await t.sql('SELECT apply_store_modules($1)', [orphan]);
    const mods = await t.sql<{ module_key: string }>(
      'SELECT module_key FROM store_modules WHERE store_id = $1 AND enabled ORDER BY module_key', [orphan]);
    expect(mods.map(m => m.module_key)).toEqual(expect.arrayContaining(['dashboard', 'sales']));
  });
});
