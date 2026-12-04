import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestDb, type TestDb } from './harness';

/**
 * 081: carência de 5 dias para pagamento manual (acesso) e contadores novos do dashboard.
 * Dia N = N dias do calendário de São Paulo depois do vencimento (valid_until à meia-noite de São Paulo).
 * Dia 0 a 5: acesso. Dia 6: corta. Gateway, trial, suspensa e encerrada não têm carência.
 */

/** Grava valid_until = (hoje em São Paulo - n dias), à meia-noite de São Paulo. */
const diasAtras = (t: TestDb, id: string, n: number) =>
  t.sql(`UPDATE stores SET valid_until = (((now() AT TIME ZONE 'America/Sao_Paulo')::date - $2::int)::timestamp AT TIME ZONE 'America/Sao_Paulo')
         WHERE id = $1`, [id, n]);

describe('acesso com carência de 5 dias (manual x gateway)', () => {
  let t: TestDb;
  let owner: string;
  let admin: string;
  let manual: string;
  let gateway: string;
  let trial: string;
  let suspensa: string;
  let encerrada: string;

  const acesso = async (who: string | null, id: string) =>
    (await t.as<{ ok: boolean }>(who, 'SELECT store_access_ok($1) AS ok', [id]))[0].ok;

  beforeAll(async () => {
    t = await createTestDb();
    admin = await t.createUser('admin-car@teste.local', { platformAdmin: true });
    owner = await t.createUser('dono-car@teste.local');
    manual = await t.createStore('Manual', owner, { plan: 'crescimento' });
    gateway = await t.createStore('Gateway', await t.createUser('gw-car@teste.local'), { plan: 'crescimento' });
    await t.sql(`UPDATE stores SET billing_mode = 'gateway' WHERE id = $1`, [gateway]);
    trial = await t.createStore('Trial', await t.createUser('tr-car@teste.local'), { status: 'trial' });
    suspensa = await t.createStore('Suspensa', await t.createUser('su-car@teste.local'), { plan: 'inicio' });
    encerrada = await t.createStore('Encerrada', await t.createUser('en-car@teste.local'), { plan: 'inicio' });
    await t.as(admin, 'SELECT admin_close_store($1)', [encerrada]);
  }, 300_000);

  afterAll(async () => { await t?.close(); });

  it('manual: dia 0 a 5 com acesso; dia 6 corta', async () => {
    for (const n of [0, 1, 2, 3, 4, 5]) {
      await diasAtras(t, manual, n);
      expect(await acesso(owner, manual), `dia ${n}`).toBe(true);
    }
    await diasAtras(t, manual, 6);
    expect(await acesso(owner, manual), 'dia 6').toBe(false);
  });

  it('dia 6 corta sem gravar status: a loja continua active (o corte é pelo status efetivo)', async () => {
    const [s] = await t.sql<{ status: string }>(`SELECT status FROM stores WHERE id = $1`, [manual]);
    expect(s.status).toBe('active');
  });

  it('manual com prazo futuro tem acesso (controle)', async () => {
    await t.sql(`UPDATE stores SET valid_until = now() + interval '10 days' WHERE id = $1`, [manual]);
    expect(await acesso(owner, manual)).toBe(true);
  });

  it('gateway não tem carência: no dia 1 já corta', async () => {
    await diasAtras(t, gateway, 1);
    expect(await acesso(owner, gateway)).toBe(false);
  });

  it('trial vencido não ganha carência', async () => {
    await t.sql(`UPDATE stores SET trial_ends_at = now() - interval '1 hour' WHERE id = $1`, [trial]);
    expect(await acesso(owner, trial)).toBe(false);
  });

  it('suspensa (manual, prazo futuro) não tem acesso', async () => {
    await t.sql(`UPDATE stores SET valid_until = now() + interval '10 days' WHERE id = $1`, [suspensa]);
    await t.as(admin, 'SELECT admin_set_status($1, $2, NULL, NULL, false)', [suspensa, 'suspended']);
    expect(await acesso(owner, suspensa)).toBe(false);
  });

  it('encerrada pelo admin (manual, prazo ainda no futuro) não tem acesso', async () => {
    await t.sql(`UPDATE stores SET valid_until = now() + interval '10 days' WHERE id = $1`, [encerrada]);
    expect(await acesso(owner, encerrada)).toBe(false);
  });

  it('admin da plataforma continua com acesso e nenhum dono de outra loja ganha acesso indevido', async () => {
    expect(await acesso(admin, gateway)).toBe(true);
    expect(await acesso(owner, gateway)).toBe(false);
  });
});

describe('dashboard: contadores vencidas_sem_renovacao e suspensas (081)', () => {
  let t: TestDb;
  let admin: string;
  const stores: Record<string, string> = {};

  const dash = async () => (await t.as(admin, 'SELECT admin_financeiro_dashboard() AS d'))[0].d as any;
  const own = (n: string) => t.createUser(`${n}-081@teste.local`);

  beforeAll(async () => {
    t = await createTestDb();
    admin = await t.createUser('admin-081@teste.local', { platformAdmin: true });

    stores.M0 = await t.createStore('M0 manual dia 0', await own('m0'), { plan: 'crescimento' });
    await diasAtras(t, stores.M0, 0);
    stores.M5 = await t.createStore('M5 manual dia 5', await own('m5'), { plan: 'inicio' });
    await diasAtras(t, stores.M5, 5);
    stores.M6 = await t.createStore('M6 manual dia 6', await own('m6'), { plan: 'avancado' });
    await diasAtras(t, stores.M6, 6);
    stores.G3 = await t.createStore('G3 gateway dia 3', await own('g3'), { plan: 'crescimento' });
    await t.sql(`UPDATE stores SET billing_mode = 'gateway' WHERE id = $1`, [stores.G3]);
    await diasAtras(t, stores.G3, 3);
    stores.G7 = await t.createStore('G7 gateway dia 7', await own('g7'), { plan: 'crescimento' });
    await t.sql(`UPDATE stores SET billing_mode = 'gateway' WHERE id = $1`, [stores.G7]);
    await diasAtras(t, stores.G7, 7);

    stores.SU1 = await t.createStore('SU1 paga suspensa', await own('su1'), { plan: 'inicio' });
    await t.as(admin, 'SELECT admin_set_status($1, $2, NULL, NULL, false)', [stores.SU1, 'suspended']);
    stores.SU2 = await t.createStore('SU2 trial suspensa', await own('su2'), { status: 'trial' });
    await t.as(admin, 'SELECT admin_set_status($1, $2, NULL, NULL, false)', [stores.SU2, 'suspended']);

    stores.CL6 = await t.createStore('CL6 encerrada', await own('cl6'), { plan: 'crescimento' });
    await diasAtras(t, stores.CL6, 6);
    await t.as(admin, 'SELECT admin_close_store($1)', [stores.CL6]);

    stores.X6 = await t.createStore('X6 excluida', await own('x6'), { plan: 'crescimento' });
    await diasAtras(t, stores.X6, 6);
    await t.as(admin, 'SELECT admin_delete_store($1, $2)', [stores.X6, 'X6 excluida']);

    stores.T6 = await t.createStore('T6 teste', await own('t6'), { plan: 'crescimento' });
    await t.sql(`UPDATE stores SET is_test = true WHERE id = $1`, [stores.T6]);
    await diasAtras(t, stores.T6, 6);
  }, 300_000);

  afterAll(async () => { await t?.close(); });

  it('só o admin de plataforma lê o dashboard (não-admin e anon recusados)', async () => {
    const outro = await t.createUser('nao-admin-081@teste.local');
    await t.fails(outro, 'SELECT admin_financeiro_dashboard()');
    await t.fails(null, 'SELECT admin_financeiro_dashboard()');
  });

  it('vencidas_sem_renovacao: pagante com prazo vencido há mais de 5 dias (M6 e G7); dia 0 a 5 fica de fora', async () => {
    const d = await dash();
    expect(d.vencidas_sem_renovacao).toBe(2);
  });

  it('suspensas: só status gravado suspended (SU1 e SU2), sem excluída nem de teste', async () => {
    const d = await dash();
    expect(d.suspensas).toBe(2);
  });

  it('excluída e de teste ficam fora dos dois contadores e fora da base', async () => {
    const d = await dash();
    expect(d.lojas_excluidas).toBe(1);
    expect(d.lojas_de_teste_excluidas).toBe(1);
    expect(d.base_por_situacao.total).toBe(9);
  });

  it('atrasadas (inclui a carência) não mudam: M0, M5, M6, G3, G7', async () => {
    const d = await dash();
    expect(d.atrasados.quantidade.valor).toBe(5);
  });

  it('encerrada (CL6, prazo vencido há 6 dias) não entra em vencidas: ela tem status gravado expired', async () => {
    const d = await dash();
    // Se CL6 entrasse, seriam 3. Vencidas são só M6 e G7.
    expect(d.vencidas_sem_renovacao).toBe(2);
    const mapa = Object.fromEntries(d.base_por_situacao.itens.map((i: any) => [i.situacao, i.quantidade]));
    expect(mapa.encerrada).toBe(1);
  });
});
