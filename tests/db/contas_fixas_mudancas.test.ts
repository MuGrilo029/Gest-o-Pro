// 099: pagar, ajustar, excluir, editar, encerrar, adiar e cancelar.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { endMonthToDeleteFuture } from '../../lib/recurringDates';
import { id, setup, type Bill } from './contasFixasHelper';

let x: Awaited<ReturnType<typeof setup>>;
let s: string, owner: string;
beforeAll(async () => { x = await setup(); }, 120_000);
afterAll(async () => { await x?.t.close(); });
beforeEach(async () => { ({ store: s, owner } = await x.store()); await x.setDay('2027-05-15'); });

const own = (q: string, p: unknown[] = []) => x.t.as(owner, q, p);
/** Regra de janeiro a dezembro criada em 05/01, vista em 15/05: jan a mai vencidas (dia 10), jun a dez a vencer. */
async function yearly(o: Record<string, unknown> = {}) {
  await x.setDay('2027-01-05');
  const { bill } = await x.create(owner, o);
  await x.setDay('2027-05-15');
  return { bill, acc: await x.accounts(bill.id) };
}
const amounts = async (b: Bill) => (await x.accounts(b.id)).map(a => a.amount);
const reasons = (r: any) => Object.fromEntries(r.kept.map((k: any) => [k.month.slice(5, 7), k.reason]));

describe('uma conta por vez', () => {
  it('pagar, pagar em parte, ajustar e excluir só mexem naquela conta', async () => {
    const { bill, acc } = await yearly();
    await own(`UPDATE transactions SET status = 'PAID' WHERE id = $1`, [acc[0].id]);
    await own(`UPDATE transactions SET amount = 60 WHERE id = $1`, [acc[1].id]);
    await own(`INSERT INTO transactions (description, amount, type, category, due_date, status, store_id) VALUES ('Aluguel', 40, 'EXPENSE', 'Fixas', '2027-02-10', 'PAID', $1)`, [s]);
    await own(`UPDATE transactions SET due_date = '2027-07-20' WHERE id = $1`, [acc[6].id]);
    await own('DELETE FROM transactions WHERE id = $1', [acc[7].id]);
    expect(await amounts(bill)).toEqual([100, 60, ...Array(9).fill(100)]);
    expect(await x.rows(bill.id)).toContain('2027-08 excluída');
    expect(await x.rpc(owner, 'generate_my_recurring_bills')).toMatchObject({ created: 0 });
    expect(await x.months(bill.id)).not.toContain('2027-08');
  });
  it('o vínculo impede mudar a loja ou o id da conta', async () => {
    const { acc } = await yearly();
    const other = await x.store();
    await expect(x.t.sql('UPDATE transactions SET store_id = $2 WHERE id = $1', [acc[0].id, other.store])).rejects.toThrow(/foreign key/);
    await expect(x.t.sql('UPDATE transactions SET id = gen_random_uuid() WHERE id = $1', [acc[0].id])).rejects.toThrow(/foreign key/);
  });
});

describe('editar esta e as próximas', () => {
  it('muda só as intactas a partir do mês; vencidas, pagas, ajustadas e excluídas ficam; prévia igual ao resultado', async () => {
    const { bill, acc } = await yearly();
    await own(`UPDATE transactions SET status = 'PAID' WHERE id = $1`, [acc[5].id]);                 // jun paga
    await own(`UPDATE transactions SET description = 'Aluguel sala 2' WHERE id = $1`, [acc[6].id]);   // jul: só descrição
    await own(`UPDATE transactions SET category = 'Outras' WHERE id = $1`, [acc[7].id]);              // ago: só categoria
    await own(`UPDATE transactions SET attachment_url = 'loja/x.pdf' WHERE id = $1`, [acc[8].id]);    // set: só anexo
    await own(`INSERT INTO transaction_payments (transaction_id, amount, store_id) VALUES ($1, 1, $2)`, [acc[9].id, s]); // out
    await own('DELETE FROM transactions WHERE id = $1', [acc[10].id]);                                // nov excluída
    await own(`UPDATE transactions SET attachment_url = '', status = 'pending' WHERE id = $1`, [acc[11].id]); // dez segue intacta
    const p = await x.preview(owner, bill, 'UPDATE', '2027-01-01');
    expect(await amounts(bill)).toEqual(Array(11).fill(100));
    const r = await x.update(owner, bill, '2027-01-01', { p_due_day: 20, p_has_boleto: true });
    expect(r).toMatchObject({ replayed: false, updated: 1, created: 0, next_year: 12, shifted: false, effective_month: '2027-01-01' });
    for (const k of ['updated', 'created', 'next_year', 'kept', 'shifted', 'effective_month']) expect(p[k], k).toEqual(r[k]);
    expect(reasons(r)).toEqual({ '01': 'VENCIDA', '02': 'VENCIDA', '03': 'VENCIDA', '04': 'VENCIDA', '05': 'VENCIDA',
      '06': 'PAGA', '07': 'ALTERADA', '08': 'ALTERADA', '09': 'ALTERADA', '10': 'ALTERADA' });
    expect((await x.accounts(bill.id)).at(-1)).toMatchObject({ amount: 200, due: '2027-12-20', has_boleto: true });
    expect(r.bill).toMatchObject({ version: 2, amount: 200, due_day: 20 });
  });
  it('duas edições seguidas alcançam as mesmas contas', async () => {
    const { bill } = await yearly();
    const a = await x.update(owner, bill, '2027-06-01');
    const b = await x.update(owner, a.bill, '2027-08-01', { p_amount: 300, p_description: 'Aluguel novo' });
    expect([a.updated, b.updated]).toEqual([7, 5]);
    expect(await amounts(bill)).toEqual([...Array(5).fill(100), 200, 200, ...Array(5).fill(300)]);
  });
  it('conta vencida aberta na tela e intacta muda junto; as outras vencidas, não', async () => {
    const { bill, acc } = await yearly();
    await own(`UPDATE transactions SET status = 'LATE' WHERE id = ANY ($1)`, [acc.slice(0, 5).map(a => a.id)]);
    const r = await x.update(owner, bill, '2027-04-01', { p_open_transaction_id: acc[3].id, p_due_day: 5 });
    expect(r).toMatchObject({ updated: 8, shifted: false });
    const now = await x.accounts(bill.id);
    expect(now[3]).toMatchObject({ amount: 200, due: '2027-04-10', status: 'LATE' });   // novo dia já passou: mantém a data
    expect(now[4]).toMatchObject({ amount: 100, due: '2027-05-10' });
    expect(now[5]).toMatchObject({ amount: 200, due: '2027-06-05' });
  });
  it('vencida do mês atual com dia novo ainda por vir volta a ficar em aberto', async () => {
    const { bill, acc } = await yearly();
    await own(`UPDATE transactions SET status = 'LATE' WHERE id = $1`, [acc[4].id]);
    await x.update(owner, bill, '2027-05-01', { p_open_transaction_id: acc[4].id, p_due_day: 20 });
    expect((await x.accounts(bill.id))[4]).toMatchObject({ due: '2027-05-20', status: 'PENDING', amount: 200 });
  });
  it('novo dia que já passou neste mês: valor novo, data mantida, e a próxima edição ainda alcança a conta', async () => {
    const { bill } = await yearly({ p_due_day: 25 });
    const a = await x.update(owner, bill, '2027-05-01', { p_due_day: 3 });
    expect((await x.accounts(bill.id))[4]).toMatchObject({ amount: 200, due: '2027-05-25' });
    expect((await x.accounts(bill.id))[5].due).toBe('2027-06-03');
    expect((await x.update(owner, a.bill, '2027-05-01', { p_amount: 250, p_due_day: 3 })).updated).toBe(8);
  });
  it.each([['paga', `status = 'PAID'`], ['paga em parte por uma aba antiga', 'amount = 30']])('conta aberta %s: a mudança começa no mês seguinte', async (_n, set) => {
    const { bill, acc } = await yearly();
    await own(`UPDATE transactions SET ${set} WHERE id = $1`, [acc[5].id]);
    const p = await x.preview(owner, bill, 'UPDATE', '2027-06-01', acc[5].id);
    const r = await x.update(owner, bill, '2027-06-01', { p_open_transaction_id: acc[5].id });
    expect(r).toMatchObject({ shifted: true, effective_month: '2027-07-01', updated: 6, kept: [] });
    expect(p).toMatchObject({ shifted: true, effective_month: '2027-07-01', updated: 6 });
  });
  it('em dezembro, conta aberta já paga: vale a partir de janeiro, com 0 contas agora', async () => {
    const { bill, acc } = await yearly();
    await x.setDay('2027-12-20');
    await own(`UPDATE transactions SET status = 'PAID' WHERE id = $1`, [acc[11].id]);
    const r = await x.update(owner, bill, '2027-12-01', { p_open_transaction_id: acc[11].id });
    expect(r).toMatchObject({ shifted: true, effective_month: '2028-01-01', updated: 0, created: 0, next_year: 12 });
    await x.setDay('2028-01-01');
    await x.rpc(owner, 'generate_my_recurring_bills');
    expect((await amounts(bill)).slice(11)).toEqual([100, ...Array(12).fill(200)]);
  });
  it('conta aberta de outro mês, de outra regra ou excluída é recusada', async () => {
    const { bill, acc } = await yearly();
    const o = await x.create(owner, { p_start_month: '2027-06-01' });
    const [foreign] = await x.accounts(o.bill.id);
    for (const open of [acc[6].id, foreign.id, id()])
      expect(await x.rpcFails(owner, 'update_recurring_bill', x.updateArgs(bill, '2027-06-01', { p_open_transaction_id: open }))).toMatch(/^CONTA_NAO_ENCONTRADA/);
  });
  it('regra que começa no ano que vem: edita com 0 contas, e janeiro nasce com o valor novo', async () => {
    const { bill } = await x.create(owner, { p_start_month: '2028-02-01' });
    const r = await x.update(owner, bill, '2028-02-01');
    expect(r).toMatchObject({ updated: 0, created: 0, next_year: 11, kept: [] });
    await x.setDay('2028-01-01');
    await x.rpc(owner, 'generate_my_recurring_bills');
    expect(await amounts(bill)).toEqual(Array(11).fill(200));
  });
  it('mudança só a partir de janeiro não mexe nas contas que já existem', async () => {
    const { bill } = await yearly();
    expect(await x.update(owner, bill, '2028-01-01')).toMatchObject({ updated: 0, next_year: 12 });
    expect(await amounts(bill)).toEqual(Array(12).fill(100));
  });
  it('mês que falta antes da mudança nasce com o valor antigo; depois dela, com o novo', async () => {
    const { bill } = await yearly();
    await x.t.sql(`DELETE FROM recurring_bill_months WHERE recurring_bill_id = $1 AND month IN ('2027-06-01', '2027-09-01')`, [bill.id]);
    const p = await x.preview(owner, bill, 'UPDATE', '2027-08-01');
    const r = await x.update(owner, bill, '2027-08-01');
    expect(r).toMatchObject({ created: 2, updated: 4 });
    expect(p).toMatchObject({ created: 2, updated: 4 });
    expect(await amounts(bill)).toEqual([...Array(7).fill(100), ...Array(5).fill(200)]);
  });
  it('mês inicial fora do permitido', async () => {
    const { bill } = await yearly({ p_end_month: '2027-10-01' });
    for (const m of ['2026-12-01', '2027-11-01', '2028-02-01'])
      expect(await x.rpcFails(owner, 'update_recurring_bill', x.updateArgs(bill, m)), m).toMatch(/^MES_INVALIDO/);
    const open = await x.create(owner, { p_start_month: '2027-06-01' });
    expect(await x.rpcFails(owner, 'update_recurring_bill', x.updateArgs(open.bill, '2028-02-01'))).toMatch(/^MES_INVALIDO/);
  });
  it('reabrir boleto pago: com o vencimento gerado de volta, a conta é intacta outra vez', async () => {
    const { bill, acc } = await yearly({ p_has_boleto: true });
    await own(`UPDATE transactions SET status = 'PAID', due_date = '2027-05-15' WHERE id = $1`, [acc[6].id]);
    const [m] = await own('SELECT generated_due_date::text d FROM recurring_bill_months WHERE transaction_id = $1', [acc[6].id]) as any[];
    expect(m.d).toBe('2027-07-10');
    await own(`UPDATE transactions SET status = 'PENDING', due_date = $2 WHERE id = $1`, [acc[6].id, m.d]);
    expect((await x.update(owner, bill, '2027-07-01', { p_has_boleto: true })).updated).toBe(6);
  });
});

describe('encerrar, adiar e cancelar', () => {
  it('apaga só as intactas depois do fim e com vencimento depois de hoje, e lista as que ficam', async () => {
    const { bill, acc } = await yearly({ p_due_day: 15 });   // maio vence hoje
    await own(`UPDATE transactions SET status = 'PAID' WHERE id = $1`, [acc[7].id]);
    await own(`UPDATE transactions SET amount = 50 WHERE id = $1`, [acc[8].id]);
    await own('DELETE FROM transactions WHERE id = $1', [acc[9].id]);
    // Encerrar no passado também encerra: abril e maio já nasceram e ficam.
    const p = await x.preview(owner, bill, 'END', '2027-03-01');
    const r = await x.end(owner, bill, '2027-03-01');
    expect(r).toMatchObject({ removed: 4, created: 0, next_year: 0, replayed: false });
    for (const k of ['removed', 'created', 'next_year', 'kept']) expect(p[k], k).toEqual(r[k]);
    expect(reasons(r)).toEqual({ '04': 'VENCIDA', '05': 'VENCE_HOJE', '08': 'PAGA', '09': 'ALTERADA' });
    expect(await x.rows(bill.id)).toEqual(['2027-01', '2027-02', '2027-03', '2027-04', '2027-05', '2027-08', '2027-09', '2027-10 excluída']);
    expect(await x.txCount(s)).toBe(7);
    await x.setDay('2028-01-01');
    expect(await x.rpc(owner, 'generate_my_recurring_bills')).toMatchObject({ created: 0 });
  });
  it('adiar recria os meses removidos do ano, menos a excluída; os do ano seguinte nascem em janeiro', async () => {
    const { bill, acc } = await yearly();
    await own('DELETE FROM transactions WHERE id = $1', [acc[10].id]);
    const a = await x.end(owner, bill, '2027-08-01');
    expect(a.removed).toBe(3);
    const p = await x.preview(owner, a.bill, 'END', '2028-03-01');
    const b = await x.end(owner, a.bill, '2028-03-01');
    expect(b).toMatchObject({ removed: 0, created: 3, next_year: 3 });
    expect(p).toMatchObject({ removed: 0, created: 3, next_year: 3 });
    expect((await x.rows(bill.id)).slice(8)).toEqual(['2027-09', '2027-10', '2027-11 excluída', '2027-12']);
    await x.setDay('2028-01-02');
    expect(await x.rpc(owner, 'generate_my_recurring_bills')).toMatchObject({ created: 3 });
  });
  it('tirar o fim deixa a regra sem prazo', async () => {
    const { bill } = await yearly({ p_end_month: '2027-08-01' });
    expect(await x.end(owner, bill, null)).toMatchObject({ created: 4, next_year: 12, bill: { end_month: null } });
  });
  it('cancelar grava o fim no mês anterior ao início; não gera, não edita e não reabre', async () => {
    await x.setDay('2027-12-20');
    const { bill } = await x.create(owner, { p_start_month: '2028-01-01' });
    const r = await x.end(owner, bill, '2027-12-01');
    expect(r.bill.end_month).toBe('2027-12-01');
    // O fim é o mês atual, mas antes do início: continua cancelada.
    expect(await x.rpcFails(owner, 'end_recurring_bill', x.endArgs(r.bill, '2028-06-01'))).toMatch(/^REGRA_ENCERRADA/);
    expect(await x.rpcFails(owner, 'update_recurring_bill', x.updateArgs(r.bill, '2028-01-01'))).toMatch(/^REGRA_ENCERRADA/);
    await x.setDay('2028-01-01');
    expect(await x.rpc(owner, 'generate_my_recurring_bills')).toMatchObject({ created: 0 });
    expect(await x.txCount(s)).toBe(0);
  });
  it('fim antes do início e regra já encerrada são recusados', async () => {
    const { bill } = await yearly({ p_start_month: '2027-03-01', p_end_month: '2027-04-01' });
    expect(await x.rpcFails(owner, 'end_recurring_bill', x.endArgs(bill, '2027-08-01'))).toMatch(/^REGRA_ENCERRADA/);
    const other = await x.create(owner, { p_start_month: '2027-07-01' });
    expect(await x.rpcFails(owner, 'end_recurring_bill', x.endArgs(other.bill, '2027-05-01'))).toMatch(/^FIM_ANTES_DO_INICIO/);
  });
  it('o CHECK da tabela aceita só até um mês antes do início', async () => {
    const { bill } = await yearly();
    await expect(x.t.sql(`UPDATE recurring_bills SET end_month = '2026-11-01' WHERE id = $1`, [bill.id])).rejects.toThrow(/period_check/);
  });
});

describe('apagar os lançamentos futuros (ação da tela)', () => {
  const HOJE = '2027-05-15';
  it('apaga as futuras intactas; paga, vencida e alterada ficam; nada volta a ser gerado', async () => {
    const { bill, acc } = await yearly({ p_due_day: 20 });   // maio ainda vai vencer
    await own(`UPDATE transactions SET status = 'PAID' WHERE id = $1`, [acc[7].id]);
    await own(`UPDATE transactions SET amount = 50 WHERE id = $1`, [acc[8].id]);
    const r = await x.end(owner, bill, endMonthToDeleteFuture(bill.start_month, HOJE));
    expect(r).toMatchObject({ removed: 6, created: 0, next_year: 0 });   // mai, jun, jul, out, nov, dez
    expect(reasons(r)).toEqual({ '08': 'PAGA', '09': 'ALTERADA' });
    const ficam = ['2027-01', '2027-02', '2027-03', '2027-04', '2027-08', '2027-09'];   // jan a abr vencidas
    expect(await x.rows(bill.id)).toEqual(ficam);
    expect(await x.txCount(s)).toBe(6);
    expect(await x.rpc(owner, 'generate_my_recurring_bills')).toMatchObject({ created: 0 });
    for (const day of ['2027-06-01', '2028-01-01']) {
      await x.setDay(day);
      await x.job();
      expect(await x.rows(bill.id)).toEqual(ficam);
      expect(await x.txCount(s)).toBe(6);
    }
  });
  it('regra que começa no mês que vem: apaga tudo e fica cancelada', async () => {
    const { bill } = await x.create(owner, { p_start_month: '2027-06-01' });
    expect(await x.end(owner, bill, endMonthToDeleteFuture(bill.start_month, HOJE))).toMatchObject({ removed: 7, created: 0 });
    expect(await x.txCount(s)).toBe(0);
  });
  it('vendedor não vê a prévia nem apaga', async () => {
    const { bill } = await yearly();
    const seller = await x.t.createUser('vendedor-apagar@teste.local');
    await x.t.addMember(s, seller, 'SELLER');
    const args = x.endArgs(bill, endMonthToDeleteFuture(bill.start_month, HOJE));
    expect(await x.rpcFails(seller, 'end_recurring_bill', args)).toMatch(/^SEM_PERMISSAO/);
    expect(await x.rpcFails(seller, 'preview_recurring_bill_change', { p_id: bill.id, p_action: 'END', p_month: args.p_end_month, p_open_transaction_id: null })).toMatch(/^SEM_PERMISSAO/);
    expect(await x.txCount(s)).toBe(12);
  });
});

describe('versão e resposta perdida', () => {
  it('versão antiga é recusada em editar e encerrar', async () => {
    const { bill } = await yearly();
    await x.update(owner, bill, '2027-06-01');
    expect(await x.rpcFails(owner, 'update_recurring_bill', x.updateArgs(bill, '2027-06-01'))).toMatch(/^VERSAO_DIFERENTE/);
    expect(await x.rpcFails(owner, 'end_recurring_bill', x.endArgs(bill, '2027-08-01'))).toMatch(/^VERSAO_DIFERENTE/);
    expect(await x.rpcFails(owner, 'end_recurring_bill', x.endArgs(bill, '2027-08-01', { p_request_id: null }))).toMatch(/^DADOS_INVALIDOS/);
  });
  it('repetir a edição ou o encerramento devolve sucesso, mesmo depois da virada do mês e com a regra encerrada', async () => {
    const { bill } = await yearly();
    const u = x.updateArgs(bill, '2027-05-01');
    const r = await x.rpc(owner, 'update_recurring_bill', u);
    expect(await x.rpc(owner, 'update_recurring_bill', u)).toEqual({ bill: r.bill, replayed: true });
    const e = x.endArgs(r.bill, '2027-05-01');
    const done = await x.rpc(owner, 'end_recurring_bill', e);
    await x.setDay('2027-06-01');
    expect(await x.rpc(owner, 'end_recurring_bill', e)).toEqual({ bill: done.bill, replayed: true });
    expect(await amounts(bill)).toEqual(Array(5).fill(100));
  });
});

describe('categoria renomeada', () => {
  it('atualiza a regra e os valores gerados só desta loja; o ano seguinte nasce com o nome novo', async () => {
    const other = await x.store();
    await x.setDay('2027-01-05');
    const theirs = await x.create(other.owner);
    const { bill, acc } = await yearly();
    await x.t.sql(`INSERT INTO categories (name, type, store_id) VALUES ('Fixas', 'EXPENSE', $1), ('Fixas', 'EXPENSE', $2)`, [s, other.store]);
    await own(`UPDATE transactions SET category = 'Outras' WHERE id = $1`, [acc[11].id]);
    await own(`UPDATE categories SET name = 'Despesas fixas' WHERE name = 'Fixas'`);
    await own(`UPDATE transactions SET category = 'Despesas fixas' WHERE category = 'Fixas'`);   // o que a tela faz em seguida
    const [b] = await own('SELECT category, version FROM recurring_bills WHERE id = $1', [bill.id]) as any[];
    expect(b).toEqual({ category: 'Despesas fixas', version: 2 });
    expect(await x.rpcFails(owner, 'update_recurring_bill', x.updateArgs(bill, '2027-06-01'))).toMatch(/^VERSAO_DIFERENTE/);
    const r = await x.update(owner, { ...bill, version: 2 }, '2027-06-01', { p_category: 'Despesas fixas' });
    expect(r.updated).toBe(6);
    expect(reasons(r)).toEqual({ 12: 'ALTERADA' });
    expect((await x.t.sql<any>('SELECT category, version FROM recurring_bills WHERE id = $1', [theirs.bill.id]))[0]).toEqual({ category: 'Fixas', version: 1 });
    await x.setDay('2028-01-01');
    await x.rpc(owner, 'generate_my_recurring_bills');
    expect((await x.accounts(bill.id)).at(-1)!.category).toBe('Despesas fixas');
  });
});

describe('renomear categoria', () => {
  const category = async (name: string, type: string) =>
    (await x.t.sql<{ id: string }>('INSERT INTO categories (name, type, store_id) VALUES ($1, $2, $3) RETURNING id', [name, type, s]))[0].id;
  /** O que a tela faz: troca o nome da categoria e depois o texto nos lançamentos da loja. */
  const rename = async (catId: string, from: string, to: string) => {
    await own('UPDATE categories SET name = $2 WHERE id = $1', [catId, to]);
    await own('UPDATE transactions SET category = $2 WHERE category = $1', [from, to]);
  };
  const ruleCategory = async (bill: string) =>
    (await x.t.sql<{ category: string; version: number }>('SELECT category, version FROM recurring_bills WHERE id = $1', [bill]))[0];

  it('nome único: a regra acompanha, as contas seguem intactas e outra loja não muda', async () => {
    const cat = await category('Fixas', 'EXPENSE');
    const { bill } = await yearly();
    const other = await x.store();
    const theirs = await x.create(other.owner, { p_start_month: '2027-06-01' });
    await rename(cat, 'Fixas', 'Custos');
    expect(await ruleCategory(bill.id)).toEqual({ category: 'Custos', version: 2 });
    expect(await ruleCategory(theirs.bill.id)).toEqual({ category: 'Fixas', version: 1 });
    expect((await x.update(owner, { ...bill, version: 2 }, '2027-06-01', { p_category: 'Custos' })).updated).toBe(7);
  });
  it.each(['EXPENSE', 'SUPPLIER', 'PRODUCT'])('outra categoria %s com o mesmo nome: a regra acompanha e as contas seguem intactas', async type => {
    await category('Fixas', type);
    const renamed = await category('Fixas', 'EXPENSE');
    const { bill } = await yearly();
    await rename(renamed, 'Fixas', 'Custos');
    expect(await ruleCategory(bill.id)).toEqual({ category: 'Custos', version: 2 });
    const p = await x.preview(owner, bill, 'UPDATE', '2027-06-01');
    expect(p).toMatchObject({ updated: 7, kept: [] });
  });
});

describe('auditoria', () => {
  const logs = () => x.t.sql<{ action: string; admin_id: string; details: any }>(
    `SELECT action, admin_id, details FROM admin_audit_logs WHERE store_id = $1 AND action LIKE 'recurring%' ORDER BY created_at, action`, [s]);
  const actions = async () => (await logs()).map(l => l.action);
  const platformAdmin = async () => {
    const admin = await x.t.createUser(`adm-${id()}@teste.local`, { platformAdmin: true });
    await x.t.addMember(s, admin, 'OWNER');
    return admin;
  };

  it('encerrar grava loja, usuário, contagem e ids; repetir não grava de novo', async () => {
    const { bill, acc } = await yearly();
    expect(await logs()).toEqual([]);
    const args = x.endArgs(bill, '2027-08-01');
    await x.rpc(owner, 'end_recurring_bill', args);
    await x.rpc(owner, 'end_recurring_bill', args);
    const [l, ...rest] = await logs();
    expect(rest).toEqual([]);
    expect(l).toMatchObject({ action: 'recurring_bill_end', admin_id: owner, details: { count: 4, bill_ids: [bill.id] } });
    expect([...l.details.transaction_ids].sort()).toEqual(acc.slice(8).map(a => a.id).sort());
  });
  it('excluir várias contas num comando grava um registro; uma só, ou lançamento comum, não', async () => {
    const { bill, acc } = await yearly();
    await own('DELETE FROM transactions WHERE id = $1', [acc[0].id]);
    await own(`INSERT INTO transactions (description, amount, type, category, due_date, status, store_id) VALUES ('a', 1, 'EXPENSE', 'b', '2027-02-10', 'PAID', $1), ('c', 1, 'EXPENSE', 'b', '2027-02-10', 'PAID', $1)`, [s]);
    await own(`DELETE FROM transactions WHERE category = 'b'`);
    expect(await logs()).toEqual([]);
    const ids = acc.slice(5, 8).map(a => a.id);
    await own('DELETE FROM transactions WHERE id = ANY ($1)', [ids]);
    const [l, ...rest] = await logs();
    expect(rest).toEqual([]);
    expect(l).toMatchObject({ action: 'recurring_bill_accounts_delete', admin_id: owner, details: { count: 3, bill_ids: [bill.id] } });
    expect([...l.details.transaction_ids].sort()).toEqual([...ids].sort());
  });
  it('admin da plataforma: cadastrar, editar, excluir uma conta, renomear categoria e encerrar ficam registrados', async () => {
    await x.t.sql(`INSERT INTO categories (name, type, store_id) VALUES ('Fixas', 'EXPENSE', $1)`, [s]);
    const admin = await platformAdmin();
    const { bill } = await x.create(admin, { p_start_month: '2027-06-01' });
    const u = await x.update(admin, bill, '2027-06-01');
    const [first] = await x.accounts(bill.id);
    await x.t.as(admin, 'DELETE FROM transactions WHERE id = $1', [first.id]);
    await x.t.as(admin, `UPDATE categories SET name = 'Custos' WHERE name = 'Fixas'`);
    await x.t.as(admin, `UPDATE transactions SET category = 'Custos' WHERE category = 'Fixas'`);
    await x.end(admin, { ...u.bill, version: u.bill.version + 1 }, '2027-08-01');
    const all = await logs();
    expect(all.map(l => [l.action, l.details.count])).toEqual([['recurring_bill_create', 7], ['recurring_bill_update', 7],
      ['recurring_bill_accounts_delete', 1], ['recurring_bill_category_rename', 1], ['recurring_bill_end', 4]]);
    expect(all.every(l => l.admin_id === admin)).toBe(true);
    expect(all[0].details.transaction_ids).toHaveLength(7);
  });
  it('admin da plataforma: gerar o que falta e criar um mês ficam registrados', async () => {
    const { bill } = await yearly();
    const admin = await platformAdmin();
    await x.t.sql(`DELETE FROM recurring_bill_months WHERE recurring_bill_id = $1 AND month IN ('2027-04-01', '2027-09-01')`, [bill.id]);
    await x.rpc(admin, 'generate_my_recurring_bills');
    await x.rpc(admin, 'create_recurring_bill_month', { p_id: bill.id, p_month: '2027-04-01' });
    await x.rpc(admin, 'generate_my_recurring_bills');   // nada a criar: não grava
    expect((await logs()).map(l => [l.action, l.details.count, l.details.transaction_ids.length]))
      .toEqual([['recurring_bill_generate', 1, 1], ['recurring_bill_month_create', 1, 1]]);
  });
  it('dono cadastrando e editando não grava', async () => {
    const { bill } = await yearly();
    await x.update(owner, bill, '2027-06-01');
    expect(await actions()).toEqual([]);
  });
});
