// 099: datas, cadastro, repetição e geração pela tela.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { id, setup } from './contasFixasHelper';

const casos = JSON.parse(readFileSync(new URL('../fixtures/contasFixasDatas.json', import.meta.url), 'utf8')) as {
  vencimento: { mes: string; dia: number; vence: string }[];
  geracao: { caso: string; agora: string; inicio: string; fim: string | null; contas: number }[];
};
let x: Awaited<ReturnType<typeof setup>>;
let s: string, owner: string;
beforeAll(async () => { x = await setup(); }, 120_000);
afterAll(async () => { await x?.t.close(); });
beforeEach(async () => { ({ store: s, owner } = await x.store()); await x.setDay('2027-01-05'); });

describe('datas', () => {
  it('o "hoje" da migração lê o relógio do banco em Brasília', async () => {
    const src = readFileSync(new URL('../../database/migrations/pendentes/099_contas_fixas_por_regra.sql', import.meta.url), 'utf8');
    expect(src).toMatch(/_recurring_today\(\)\s*RETURNS date[^$]*\$\$\s*SELECT \(now\(\) AT TIME ZONE 'America\/Sao_Paulo'\)::date\s*\$\$/);
  });
  it.each(casos.vencimento)('dia $dia em $mes vence em $vence', async c => {
    expect((await x.t.sql<any>('SELECT public._recurring_due_date($1, $2)::text d', [c.mes, c.dia]))[0].d).toBe(c.vence);
  });
  it.each(casos.geracao)('$caso: $contas conta(s)', async c => {
    await x.setNow(c.agora);
    const r = await x.create(owner, { p_start_month: c.inicio, p_end_month: c.fim });
    expect(r.created).toBe(c.contas);
    expect(await x.accounts(r.bill.id)).toHaveLength(c.contas);
  });
  it('dia 31 no ano inteiro, sem acumular o ajuste de fevereiro', async () => {
    const r = await x.create(owner, { p_due_day: 31 });
    expect((await x.accounts(r.bill.id)).map(a => a.due.slice(5))).toEqual(
      ['01-31', '02-28', '03-31', '04-30', '05-31', '06-30', '07-31', '08-31', '09-30', '10-31', '11-30', '12-31']);
  });
  it('mês passado e mais de 12 meses à frente são recusados; 12 meses é aceito', async () => {
    expect(await x.rpcFails(owner, 'create_recurring_bill', x.createArgs({ p_start_month: '2026-12-01' }))).toMatch(/^MES_PASSADO/);
    expect(await x.rpcFails(owner, 'create_recurring_bill', x.createArgs({ p_start_month: '2028-02-01' }))).toMatch(/^MES_DISTANTE/);
    expect((await x.create(owner, { p_start_month: '2028-01-01' })).created).toBe(0);
  });
});

describe('cadastro', () => {
  it('a conta nasce em aberto, fixa, com a data de hoje em Brasília', async () => {
    const r = await x.create(owner, { p_description: '  Internet  ', p_has_boleto: true, p_amount: 99.9 });
    const [tx] = await x.t.sql<any>(`SELECT t.*, t.date::text d FROM transactions t WHERE store_id = $1 ORDER BY due_date LIMIT 1`, [s]);
    expect(tx).toMatchObject({ type: 'EXPENSE', account_type: 'FIXED', status: 'PENDING', d: '2027-01-05', description: 'Internet', category: 'Fixas', has_boleto: true, store_id: s });
    expect(Number(tx.amount)).toBe(99.9);
    expect(r.bill).not.toHaveProperty('store_id');
    expect((await x.t.sql<any>('SELECT created_by, updated_by FROM recurring_bills WHERE id = $1', [r.bill.id]))[0]).toEqual({ created_by: owner, updated_by: owner });
  });
  it.each([
    [{ p_description: '  ' }, /^DADOS_INVALIDOS/], [{ p_description: 'x'.repeat(201) }, /^DADOS_INVALIDOS/], [{ p_category: null }, /^DADOS_INVALIDOS/],
    [{ p_amount: 0 }, /^DADOS_INVALIDOS/], [{ p_amount: -1 }, /^DADOS_INVALIDOS/], [{ p_amount: 10000000 }, /^DADOS_INVALIDOS/],
    [{ p_amount: 1.005 }, /^DADOS_INVALIDOS/], [{ p_amount: 'NaN' }, /^DADOS_INVALIDOS/], [{ p_amount: null }, /^DADOS_INVALIDOS/],
    [{ p_due_day: 0 }, /^DADOS_INVALIDOS/], [{ p_due_day: 32 }, /^DADOS_INVALIDOS/], [{ p_has_boleto: null }, /^DADOS_INVALIDOS/],
    [{ p_start_month: '2027-01-02' }, /^DADOS_INVALIDOS/], [{ p_start_month: null }, /^DADOS_INVALIDOS/], [{ p_id: null }, /^DADOS_INVALIDOS/],
    [{ p_start_month: '2027-03-01', p_end_month: '2027-02-01' }, /^FIM_ANTES_DO_INICIO/],
  ])('recusa %j e não grava nada', async (o, re) => {
    expect(await x.rpcFails(owner, 'create_recurring_bill', x.createArgs(o))).toMatch(re);
    expect(await x.txCount(s)).toBe(0);
  });
  it('falha no meio: nem regra, nem contas', async () => {
    await x.t.db.exec(`CREATE FUNCTION public.zz_falha() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
      IF NEW.description = 'FALHA' AND NEW.due_date > '2027-06-01' THEN RAISE EXCEPTION 'falha simulada'; END IF; RETURN NEW; END $$;
      CREATE TRIGGER zz_falha BEFORE INSERT ON transactions FOR EACH ROW EXECUTE FUNCTION public.zz_falha();`);
    try {
      expect(await x.rpcFails(owner, 'create_recurring_bill', x.createArgs({ p_description: 'FALHA' }))).toMatch(/falha simulada/);
      expect(await x.txCount(s)).toBe(0);
      expect(await x.t.sql('SELECT 1 FROM recurring_bills WHERE store_id = $1', [s])).toEqual([]);
    } finally { await x.t.db.exec('DROP TRIGGER zz_falha ON transactions; DROP FUNCTION public.zz_falha();'); }
  });
  it('até 100 regras ativas; encerradas e canceladas não contam', async () => {
    await x.t.sql(`INSERT INTO recurring_bills (id, store_id, description, category, amount, due_day, start_month, end_month)
      SELECT gen_random_uuid(), $1, 'R', 'C', 1, 1, '2027-01-01', CASE WHEN g > 100 THEN '2026-12-01'::date END FROM generate_series(1, 103) g`, [s]);
    expect(await x.rpcFails(owner, 'create_recurring_bill', x.createArgs())).toMatch(/^LIMITE_REGRAS/);
    await x.t.sql(`UPDATE recurring_bills SET end_month = '2026-12-01' WHERE id = (SELECT id FROM recurring_bills WHERE store_id = $1 AND end_month IS NULL LIMIT 1)`, [s]);
    expect((await x.create(owner)).created).toBe(12);
    expect(await x.rpcFails(owner, 'create_recurring_bill', x.createArgs())).toMatch(/^LIMITE_REGRAS/);
  });
});

describe('repetição', () => {
  it('salvar duas vezes e em dois aparelhos com o mesmo id não duplica', async () => {
    const manager = await x.t.createUser(`ger-${id()}@teste.local`);
    await x.t.addMember(s, manager, 'MANAGER');
    const args = x.createArgs();
    const first = await x.rpc(owner, 'create_recurring_bill', args);
    const again = await x.rpc(manager, 'create_recurring_bill', args);
    expect(first).toMatchObject({ created: 12, replayed: false });
    expect(again).toEqual({ ...first, replayed: true });
    expect(await x.txCount(s)).toBe(12);
  });
  it('resposta perdida na virada do mês: a repetição é aceita mesmo com o início no passado', async () => {
    const args = x.createArgs();
    await x.rpc(owner, 'create_recurring_bill', args);
    await x.setDay('2027-02-01');
    expect(await x.rpc(owner, 'create_recurring_bill', args)).toMatchObject({ created: 12, replayed: true });
  });
  it('mesmo id com outro conteúdo, ou de outra loja, devolve o mesmo erro', async () => {
    const args = x.createArgs();
    await x.rpc(owner, 'create_recurring_bill', args);
    const other = await x.store();
    const e1 = await x.rpcFails(owner, 'create_recurring_bill', { ...args, p_amount: 101 });
    const e2 = await x.rpcFails(other.owner, 'create_recurring_bill', args);
    expect(e1).toMatch(/^ID_EM_USO/);
    expect(e2).toBe(e1);
    expect(await x.txCount(other.store)).toBe(0);
  });
});

describe('geração pela tela e mês não gerado', () => {
  it('gera o ano novo uma vez só e não recria a conta excluída', async () => {
    await x.setDay('2027-11-20');
    const { bill } = await x.create(owner, { p_start_month: '2027-11-01' });
    const [nov] = await x.accounts(bill.id);
    await x.t.as(owner, 'DELETE FROM transactions WHERE id = $1', [nov.id]);
    expect(await x.rpc(owner, 'generate_my_recurring_bills')).toEqual({ created: 0, processed: 0, failed: 0, more: false });
    expect(await x.rows(bill.id)).toEqual(['2027-11 excluída', '2027-12']);
    await x.setDay('2028-01-01');
    expect(await x.rpc(owner, 'generate_my_recurring_bills')).toEqual({ created: 12, processed: 1, failed: 0, more: false });
    expect(await x.rpc(owner, 'generate_my_recurring_bills')).toEqual({ created: 0, processed: 0, failed: 0, more: false });
    expect((await x.rows(bill.id))[0]).toBe('2027-11 excluída');
  });
  it('teto de 25 regras por chamada, com aviso de que falta continuar', async () => {
    await x.t.sql(`INSERT INTO recurring_bills (id, store_id, description, category, amount, due_day, start_month)
      SELECT gen_random_uuid(), $1, 'R' || g, 'C', 1, 1, '2027-12-01' FROM generate_series(1, 60) g`, [s]);
    const got = [];
    for (let i = 0; i < 4; i++) got.push(await x.rpc(owner, 'generate_my_recurring_bills'));
    expect(got).toEqual([25, 25, 10, 0].map((n, i) => ({ created: n, processed: n, failed: 0, more: i < 2 })));
  });
  it('limite de chamadas por minuto, por usuário', async () => {
    for (let i = 0; i < 30; i++) await x.rpc(owner, 'generate_my_recurring_bills');
    expect(await x.rpcFails(owner, 'generate_my_recurring_bills')).toMatch(/^MUITAS_CHAMADAS/);
    const other = await x.store();
    expect(await x.rpc(other.owner, 'generate_my_recurring_bills')).toMatchObject({ created: 0 });
  });
  it('job parado por mais de um mês: os meses passados ficam como não gerados e são criados só a pedido', async () => {
    await x.setDay('2026-12-10');
    const { bill } = await x.create(owner, { p_start_month: '2026-12-01' });
    await x.setDay('2027-03-15');
    expect(await x.rpc(owner, 'generate_my_recurring_bills')).toMatchObject({ created: 10 });
    expect((await x.rows(bill.id)).slice(0, 3)).toEqual(['2026-12', '2027-03', '2027-04']);
    const feb = await x.rpc(owner, 'create_recurring_bill_month', { p_id: bill.id, p_month: '2027-02-01' });
    expect(feb).toMatchObject({ status: 'created', month: '2027-02-01' });
    expect(await x.rpc(owner, 'create_recurring_bill_month', { p_id: bill.id, p_month: '2027-02-01' })).toEqual({ ...feb, status: 'already_handled' });
    await x.t.as(owner, 'DELETE FROM transactions WHERE id = $1', [feb.transaction_id]);
    expect(await x.rpc(owner, 'create_recurring_bill_month', { p_id: bill.id, p_month: '2027-02-01' })).toEqual({ status: 'already_handled', month: '2027-02-01', transaction_id: null });
    for (const m of ['2026-11-01', '2027-04-01', '2028-01-01'])
      expect(await x.rpcFails(owner, 'create_recurring_bill_month', { p_id: bill.id, p_month: m }), m).toMatch(/^MES_FORA_DO_PERIODO/);
  });
  it('mês depois do fim da regra não pode ser criado', async () => {
    const { bill } = await x.create(owner, { p_end_month: '2027-02-01' });
    await x.setDay('2027-04-02');
    expect(await x.rpcFails(owner, 'create_recurring_bill_month', { p_id: bill.id, p_month: '2027-03-01' })).toMatch(/^MES_FORA_DO_PERIODO/);
  });
});
