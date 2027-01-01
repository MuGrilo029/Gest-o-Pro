// 101: apagar a conta fixa de verdade. Só PGlite: uma conexão, sem concorrência real.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestDb } from './harness';
import { MIG_DIR } from './load.mjs';
import { helpers, id, MIGRATION, type Bill } from './contasFixasHelper';

const DELETE_MIGRATION = '101_excluir_conta_fixa.sql';

let x: ReturnType<typeof helpers> & { t: Awaited<ReturnType<typeof createTestDb>> };
let s: string, owner: string;
beforeAll(async () => {
  const t = await createTestDb({ extra: [MIGRATION, DELETE_MIGRATION] });
  x = { t, ...helpers(t) };
}, 120_000);
afterAll(async () => { await x?.t.close(); });
beforeEach(async () => { ({ store: s, owner } = await x.store()); await x.setDay('2027-05-15'); });

const own = (q: string, p: unknown[] = []) => x.t.as(owner, q, p);
const args = (b: Bill, o: Record<string, unknown> = {}) => ({ p_id: b.id, p_request_id: id(), p_version: b.version, ...o });
const del = (who: string, b: Bill, o: Record<string, unknown> = {}) => x.rpc(who, 'delete_recurring_bill', args(b, o));
const fails = (who: string | null, b: Bill, o: Record<string, unknown> = {}) => x.rpcFails(who, 'delete_recurring_bill', args(b, o));
const ruleCount = async (b: string) => (await x.t.sql<any>(
  `SELECT (SELECT count(*) FROM recurring_bills WHERE id = $1)::int r, (SELECT count(*) FROM recurring_bill_months WHERE recurring_bill_id = $1)::int m`, [b]))[0];
const txIds = async (store = s) => (await x.t.sql<{ id: string }>('SELECT id FROM transactions WHERE store_id = $1', [store])).map(r => r.id).sort();
const logs = () => x.t.sql<{ action: string; admin_id: string; details: any }>(
  `SELECT action, admin_id, details FROM admin_audit_logs WHERE store_id = $1 AND action LIKE 'recurring%'`, [s]);

/** Regra de jan a dez criada em 05/01, vista em 15/05: jan a mai vencidas (dia 10), jun a dez a vencer. */
async function yearly(o: Record<string, unknown> = {}) {
  await x.setDay('2027-01-05');
  const { bill } = await x.create(owner, o);
  await x.setDay('2027-05-15');
  return { bill, acc: await x.accounts(bill.id) };
}

describe('o que sai e o que fica', () => {
  it('apaga a regra, os meses e só as futuras intactas; o resto fica igual', async () => {
    const { bill, acc } = await yearly();
    await own(`UPDATE transactions SET status = 'PAID' WHERE id = $1`, [acc[5].id]);                  // jun paga
    await own(`UPDATE transactions SET amount = 60 WHERE id = $1`, [acc[6].id]);                      // jul: baixa parcial (saldo)
    await own(`INSERT INTO transaction_payments (transaction_id, amount, store_id) VALUES ($1, 1, $2)`, [acc[7].id, s]); // ago
    await own(`UPDATE transactions SET attachment_url = 'loja/x.pdf' WHERE id = $1`, [acc[8].id]);    // set: anexo
    await own(`UPDATE transactions SET description = 'Outra' WHERE id = $1`, [acc[9].id]);            // out: descrição
    await own('DELETE FROM transactions WHERE id = $1', [acc[10].id]);                                 // nov já excluída
    const keptIds = [...acc.slice(0, 10).map(a => a.id)].sort();
    const before = await x.t.sql('SELECT * FROM transactions WHERE id = ANY ($1) ORDER BY id', [keptIds]);

    const r = await del(owner, bill);

    expect(r).toMatchObject({ replayed: false, removed: 1, created: 0, next_year: 0 });
    expect(r.bill).toMatchObject({ id: bill.id, version: 1, description: 'Aluguel' });
    expect(Object.fromEntries(r.kept.map((k: any) => [k.month.slice(5, 7), k.reason]))).toEqual({
      '01': 'VENCIDA', '02': 'VENCIDA', '03': 'VENCIDA', '04': 'VENCIDA', '05': 'VENCIDA',
      '06': 'PAGA', '07': 'ALTERADA', '08': 'ALTERADA', '09': 'ALTERADA', '10': 'ALTERADA' });
    expect(await ruleCount(bill.id)).toEqual({ r: 0, m: 0 });
    expect(await txIds()).toEqual(keptIds);
    expect(await x.t.sql('SELECT * FROM transactions WHERE id = ANY ($1) ORDER BY id', [keptIds])).toEqual(before);
  });

  it('vence hoje fica; vence amanhã sai (o dia é o de Brasília)', async () => {
    const { bill, acc } = await yearly();
    await x.setNow('2027-06-11T02:30:00Z');                    // 23h30 de 10/06 em São Paulo
    const r = await del(owner, bill);
    expect(r.removed).toBe(6);
    expect(r.kept.at(-1)).toMatchObject({ transaction_id: acc[5].id, reason: 'VENCE_HOJE', due_date: '2027-06-10' });
    expect(await txIds()).toEqual(acc.slice(0, 6).map(a => a.id).sort());
  });

  it.each([['encerrada', '2027-08-01', 2], ['cancelada', '2026-12-01', 0]])('vale para regra já %s', async (_, end, left) => {
    const { bill } = await yearly();
    await x.setDay('2027-01-05');
    const ended = await x.end(owner, bill, end);
    const r = await del(owner, ended.bill);
    expect(r.removed).toBe(left === 0 ? 0 : 8);
    expect(await ruleCount(bill.id)).toEqual({ r: 0, m: 0 });
  });

  it('encerrada há tempo, com o módulo desligado, ainda pode ser apagada', async () => {
    const { bill } = await yearly();
    const ended = await x.end(owner, bill, '2027-06-01');
    await x.setDay('2028-03-01');
    const [{ def }] = await x.t.sql<any>(`SELECT pg_get_functiondef('public._store_module_on(uuid,text)'::regprocedure) def`);
    await x.t.db.exec(`CREATE OR REPLACE FUNCTION public._store_module_on(p_store uuid, p_module text) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT p_module <> 'financial' $$`);
    try { expect(await del(owner, ended.bill)).toMatchObject({ removed: 0, replayed: false }); }
    finally { await x.t.db.exec(def); }
  });

  it('não mexe em outra regra nem em outra loja, e nada volta a ser gerado', async () => {
    const { bill } = await yearly();
    await x.setDay('2027-01-05');
    const second = await x.create(owner, { p_description: 'Internet' });
    const other = await x.store();
    const theirs = await x.create(other.owner);
    await x.setDay('2027-05-15');
    const theirTx = await txIds(other.store);
    await del(owner, bill);
    expect(await ruleCount(second.bill.id)).toEqual({ r: 1, m: 12 });
    expect(await ruleCount(theirs.bill.id)).toEqual({ r: 1, m: 12 });
    expect(await txIds(other.store)).toEqual(theirTx);
    const n = (await txIds()).length;
    expect(await x.rpc(owner, 'generate_my_recurring_bills')).toMatchObject({ created: 0, failed: 0 });
    await x.setDay('2028-01-02');
    await x.rpc(owner, 'generate_my_recurring_bills');
    expect((await txIds()).length).toBe(n + 12);               // só a Internet
  });
});

describe('acesso e repetição', () => {
  it('gerente pode; vendedor, outra loja, anônimo e servidor não', async () => {
    const { bill } = await yearly();
    const seller = await x.t.createUser(`v-${id()}@teste.local`);
    await x.t.addMember(s, seller, 'SELLER');
    const manager = await x.t.createUser(`g-${id()}@teste.local`);
    await x.t.addMember(s, manager, 'MANAGER');
    const other = await x.store();
    expect(await fails(seller, bill)).toMatch(/^SEM_PERMISSAO/);
    expect(await fails(other.owner, bill)).toMatch(/^REGRA_NAO_ENCONTRADA/);
    expect(await fails(null, bill)).toMatch(/permission denied/);
    expect(await x.t.fails('service', 'SELECT public.delete_recurring_bill($1, $2, 1)', [bill.id, id()])).toMatch(/permission denied/);
    expect(await ruleCount(bill.id)).toEqual({ r: 1, m: 12 });
    expect(await del(manager, bill)).toMatchObject({ removed: 7 });
  });

  it('versão antiga e id de operação vazio não apagam nada', async () => {
    const { bill } = await yearly();
    await x.update(owner, bill, '2027-06-01');
    expect(await fails(owner, bill)).toMatch(/^VERSAO_DIFERENTE/);
    expect(await fails(owner, bill, { p_request_id: null })).toMatch(/^DADOS_INVALIDOS/);
    expect(await ruleCount(bill.id)).toEqual({ r: 1, m: 12 });
  });

  it('o mesmo request_id devolve sucesso sem apagar nem registrar de novo; outro id ou outra loja, não', async () => {
    const { bill } = await yearly();
    const a = args(bill);
    await x.rpc(owner, 'delete_recurring_bill', a);
    const left = await txIds();
    expect(await x.rpc(owner, 'delete_recurring_bill', a)).toEqual({ bill: { id: bill.id }, replayed: true });
    expect(await txIds()).toEqual(left);
    expect(await logs()).toHaveLength(1);
    expect(await x.rpcFails(owner, 'delete_recurring_bill', { ...a, p_request_id: id() })).toMatch(/^REGRA_NAO_ENCONTRADA/);
    expect(await x.rpcFails(owner, 'delete_recurring_bill', { ...a, p_id: id() })).toMatch(/^REGRA_NAO_ENCONTRADA/);
    const other = await x.store();
    expect(await x.rpcFails(other.owner, 'delete_recurring_bill', a)).toMatch(/^REGRA_NAO_ENCONTRADA/);
  });

  it('audita ids e contagens, sem registro extra do gatilho de exclusão', async () => {
    const { bill, acc } = await yearly();
    const a = args(bill);
    await x.rpc(owner, 'delete_recurring_bill', a);
    const [l, ...rest] = await logs();
    expect(rest).toEqual([]);
    expect(l).toMatchObject({ action: 'recurring_bill_delete', admin_id: owner,
      details: { count: 7, kept_count: 5, bill_ids: [bill.id], request_id: a.p_request_id } });
    expect([...l.details.transaction_ids].sort()).toEqual(acc.slice(5).map(t => t.id).sort());
    expect([...l.details.kept_transaction_ids].sort()).toEqual(acc.slice(0, 5).map(t => t.id).sort());
  });

  it('se a auditoria falhar, nada é apagado', async () => {
    const { bill } = await yearly();
    const before = await txIds();
    await x.t.db.exec(`CREATE FUNCTION public.zz_falha() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'falha simulada'; END $$;
      CREATE TRIGGER zz_falha BEFORE INSERT ON admin_audit_logs FOR EACH ROW EXECUTE FUNCTION public.zz_falha();`);
    try { expect(await fails(owner, bill)).toMatch(/falha simulada/); }
    finally { await x.t.db.exec('DROP TRIGGER zz_falha ON admin_audit_logs; DROP FUNCTION public.zz_falha();'); }
    expect(await ruleCount(bill.id)).toEqual({ r: 1, m: 12 });
    expect(await txIds()).toEqual(before);
  });

  it('a migração pode rodar duas vezes e só authenticated executa', async () => {
    await x.t.db.exec(readFileSync(path.join(MIG_DIR, 'pendentes', DELETE_MIGRATION), 'utf8'));
    const rows = await x.t.sql<{ role: string; ok: boolean }>(`SELECT role, has_function_privilege(role, 'public.delete_recurring_bill(uuid,uuid,integer)', 'EXECUTE') ok
      FROM unnest(ARRAY['anon', 'authenticated', 'service_role']) role ORDER BY role`);
    expect(rows.map(r => [r.role, r.ok])).toEqual([['anon', false], ['authenticated', true], ['service_role', false]]);
  });
});
