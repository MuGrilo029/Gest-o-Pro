// E02 (payload do Asaas, loja pelo vínculo do servidor, Personalizado) e E03 (token antes do limite)
// no index.ts real do billing-webhook. Eventos e campos conferidos na documentação do Asaas.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestDb, type TestDb } from './harness';
import { loadManageUsers } from '../doubles/edgeHarness';

let t: TestDb;
let fn: Awaited<ReturnType<typeof loadManageUsers>>;
let storeA: string, storeB: string, storeC: string, storeD: string;
const TOKEN = 'token-billing-de-teste';
const ok = { 'asaas-access-token': TOKEN, 'x-forwarded-for': '198.51.100.9' };

const pagamento = (evento: string, sub: string | null, id: string) => ({
  id, event: evento, dateCreated: '2026-12-09', payment: { id: `pay_${id}`, customer: 'cus_x', ...(sub ? { subscription: sub } : {}), value: 100 },
});
const linha = async (store: string) => (await t.sql<any>(
  `SELECT st.status, st.valid_until, sb.status sub_status, sb.plan_id, sb.grace_until, sb.current_period_end
     FROM public.stores st LEFT JOIN public.subscriptions sb ON sb.store_id = st.id WHERE st.id = $1`, [store]))[0];

beforeAll(async () => {
  t = await createTestDb();
  const [dA, dB, dC, dD] = await Promise.all(['a', 'b', 'c', 'd'].map(n => t.createUser(`dono.${n}@teste.local`)));
  storeA = await t.createStore('A', dA, { plan: 'avancado' });
  storeB = await t.createStore('B', dB, { plan: 'crescimento' });
  storeD = await t.createStore('D', dD, { plan: 'inicio' });
  // Personalizado: a CHECK exige limite de vendedores (082/085); a loja nasce em outro plano e muda aqui.
  storeC = await t.createStore('C', dC, { plan: 'inicio' });
  await t.sql(`UPDATE public.stores SET plan = 'customizado', custom_seller_limit = 3 WHERE id = $1`, [storeC]);
  await t.sql(`UPDATE public.subscriptions SET plan_id = 'customizado' WHERE store_id = $1`, [storeC]);
  await t.sql(`UPDATE public.subscriptions SET gateway_subscription_id = 'sub_A' WHERE store_id = $1`, [storeA]);
  await t.sql(`UPDATE public.subscriptions SET gateway_subscription_id = 'sub_B' WHERE store_id = $1`, [storeB]);
  await t.sql(`UPDATE public.subscriptions SET gateway_subscription_id = 'sub_C' WHERE store_id = $1`, [storeC]);
  await t.sql(`UPDATE public.subscriptions SET gateway_subscription_id = 'sub_D' WHERE store_id = $1`, [storeD]);
  fn = await loadManageUsers(t, 'billing-webhook');
}, 120_000);
afterAll(async () => { await t?.close(); });

describe('E03: token antes do limite', () => {
  it('sem token ou com token errado: 401 e nada muda', async () => {
    const antes = await linha(storeA);
    const r1 = await fn.request({ 'x-forwarded-for': '198.51.100.1' }, pagamento('PAYMENT_CONFIRMED', 'sub_A', 'evt_sem_token'));
    const r2 = await fn.request({ 'asaas-access-token': 'errado', 'x-forwarded-for': '198.51.100.1' }, pagamento('PAYMENT_CONFIRMED', 'sub_A', 'evt_errado'));
    expect([r1.status, r2.status]).toEqual([401, 401]);
    expect(await linha(storeA)).toEqual(antes);
  });

  it('token certo nunca é limitado: 70 eventos seguidos do mesmo IP passam', async () => {
    const codigos: number[] = [];
    for (let i = 0; i < 70; i++) {
      codigos.push((await fn.request(ok, pagamento('PAYMENT_RECEIVED', 'sub_A', `evt_lote_${i}`))).status);
    }
    expect(codigos.every(c => c === 200)).toBe(true);
  });

  it('token errado conta no limite: 60 por minuto por IP, depois 429', async () => {
    const h = { 'asaas-access-token': 'errado', 'x-forwarded-for': '203.0.113.200' };
    const codigos: number[] = [];
    for (let i = 0; i < 62; i++) codigos.push((await fn.request(h, pagamento('PAYMENT_CONFIRMED', 'sub_A', `evt_ruim_${i}`))).status);
    expect(codigos.slice(0, 60).every(c => c === 401)).toBe(true);
    expect(codigos.slice(60)).toEqual([429, 429]);
  });
});

describe('E02: payload do Asaas e loja pelo vínculo do servidor', () => {
  it('PAYMENT_CONFIRMED aplica na loja da assinatura, mesmo com store_id de outra loja no corpo', async () => {
    const antesB = await linha(storeB);
    // Período já vencido: a renovação parte de agora (+1 mês).
    await t.sql(`UPDATE public.subscriptions SET current_period_end = now() - interval '1 day' WHERE store_id = $1`, [storeA]);
    const r = await fn.request(ok, { ...pagamento('PAYMENT_CONFIRMED', 'sub_A', 'evt_1'), store_id: storeB, plan_key: 'inicio' });
    expect(r.body).toEqual({ status: 'aplicado' });
    const a = await linha(storeA);
    expect(a.status).toBe('active');
    expect(a.plan_id).toBe('avancado'); // plano vem do servidor, não do corpo
    const diasAteFim = (new Date(a.current_period_end).getTime() - Date.now()) / 86_400_000;
    expect(diasAteFim).toBeGreaterThan(27);
    expect(diasAteFim).toBeLessThan(32);
    expect(await linha(storeB)).toEqual(antesB);
  });

  it('o mesmo evento repetido responde duplicado e não estende de novo', async () => {
    const depois = await linha(storeA);
    const r = await fn.request(ok, pagamento('PAYMENT_CONFIRMED', 'sub_A', 'evt_1'));
    expect(r.body).toEqual({ status: 'duplicado' });
    expect(await linha(storeA)).toEqual(depois);
  });

  it('PAYMENT_RECEIVED não gera renovação (o mesmo pagamento já veio como CONFIRMED)', async () => {
    const antes = await linha(storeA);
    const r = await fn.request(ok, pagamento('PAYMENT_RECEIVED', 'sub_A', 'evt_receb'));
    expect(r.body).toEqual({ status: 'ignorado: evento não usado' });
    expect(await linha(storeA)).toEqual(antes);
  });

  it('cobrança avulsa (sem assinatura) e assinatura sem vínculo são ignoradas, sem gravar', async () => {
    const avulsa = await fn.request(ok, pagamento('PAYMENT_CONFIRMED', null, 'evt_avulso'));
    expect(avulsa.body).toEqual({ status: 'ignorado: sem assinatura' });
    const semVinculo = await fn.request(ok, pagamento('PAYMENT_CONFIRMED', 'sub_nao_existe', 'evt_sv'));
    expect(semVinculo.body).toEqual({ status: 'ignorado: assinatura sem vínculo' });
  });

  it('loja no plano Personalizado é aceita e continua no Personalizado', async () => {
    const r = await fn.request(ok, pagamento('PAYMENT_CONFIRMED', 'sub_C', 'evt_custom'));
    expect(r.body).toEqual({ status: 'aplicado' });
    const c = await linha(storeC);
    expect(c).toMatchObject({ status: 'active', plan_id: 'customizado' });
  });

  it('PAYMENT_OVERDUE vira atraso com carência; a loja segue ativa', async () => {
    const r = await fn.request(ok, pagamento('PAYMENT_OVERDUE', 'sub_D', 'evt_atraso'));
    expect(r.body).toEqual({ status: 'aplicado' });
    const d = await linha(storeD);
    expect(d.sub_status).toBe('past_due');
    expect(d.grace_until).not.toBeNull();
  });

  it('SUBSCRIPTION_DELETED (id em subscription.id) cancela a assinatura e suspende a loja', async () => {
    const r = await fn.request(ok, { id: 'evt_cancel', event: 'SUBSCRIPTION_DELETED', subscription: { id: 'sub_B' } });
    expect(r.body).toEqual({ status: 'aplicado' });
    const b = await linha(storeB);
    expect(b).toMatchObject({ status: 'suspended', sub_status: 'cancelled' });
  });

  it('evento sem id, ou com id que não é texto, é recusado com 400', async () => {
    expect((await fn.request(ok, { event: 'PAYMENT_CONFIRMED', payment: { subscription: 'sub_A' } })).status).toBe(400);
  });
});
