// Apoio dos testes da 099 (contas fixas por regra). Só PGlite: uma conexão, sem concorrência real.
import { randomUUID } from 'node:crypto';
import { createTestDb, type TestDb, type Who } from './harness';

export const MIGRATION = '099_contas_fixas_por_regra.sql';
export const id = () => randomUUID();

export interface Bill { id: string; version: number; start_month: string; end_month: string | null; amount: number; category: string }
export interface Tx { id: string; month: string; due: string; amount: number; status: string; description: string; category: string; has_boleto: boolean; date: string }

export async function setup() {
  const t = await createTestDb({ extra: [MIGRATION] });
  const h = helpers(t);
  return { t, ...h };
}

export function helpers(t: TestDb) {
  /** Troca o "hoje" do banco pelo instante dado, com a mesma conversão da função original. */
  const setNow = (instant: string) => t.db.exec(`CREATE OR REPLACE FUNCTION public._recurring_today() RETURNS date LANGUAGE sql STABLE
    SET search_path = '' AS $$ SELECT ('${instant}'::timestamptz AT TIME ZONE 'America/Sao_Paulo')::date $$`);
  /** Meio-dia de Brasília do dia dado. */
  const setDay = (day: string) => setNow(`${day}T15:00:00Z`);

  let seq = 0;
  const store = async (opts: { plan?: string; status?: 'trial' | 'active' } = {}) => {
    const n = ++seq;
    const owner = await t.createUser(`dono-cf${n}@teste.local`);
    const s = await t.createStore(`Loja CF ${n}`, owner, { plan: 'avancado', ...opts });
    return { store: s, owner };
  };
  const rpc = async <T = any>(who: Who, fn: string, args: Record<string, unknown> = {}): Promise<T> => {
    const k = Object.keys(args);
    const [r] = await t.as<any>(who, `SELECT public.${fn}(${k.map((x, i) => `${x} => $${i + 1}`).join(', ')}) AS r`, Object.values(args));
    return r.r;
  };
  const rpcFails = (who: Who, fn: string, args: Record<string, unknown> = {}) => {
    const k = Object.keys(args);
    return t.fails(who, `SELECT public.${fn}(${k.map((x, i) => `${x} => $${i + 1}`).join(', ')}) AS r`, Object.values(args));
  };
  const createArgs = (o: Record<string, unknown> = {}) => ({
    p_id: id(), p_description: 'Aluguel', p_category: 'Fixas', p_amount: 100, p_due_day: 10, p_has_boleto: false,
    p_start_month: '2027-01-01', p_end_month: null, ...o,
  });
  const create = (who: Who, o: Record<string, unknown> = {}) => rpc<{ bill: Bill; created: number; replayed: boolean }>(who, 'create_recurring_bill', createArgs(o));
  const updateArgs = (b: Bill, from: string, o: Record<string, unknown> = {}) => ({
    p_id: b.id, p_request_id: id(), p_version: b.version, p_from_month: from, p_description: 'Aluguel', p_category: 'Fixas',
    p_amount: 200, p_due_day: 10, p_has_boleto: false, p_open_transaction_id: null, ...o,
  });
  const update = (who: Who, b: Bill, from: string, o: Record<string, unknown> = {}) => rpc(who, 'update_recurring_bill', updateArgs(b, from, o));
  const endArgs = (b: Bill, end: string | null, o: Record<string, unknown> = {}) => ({ p_id: b.id, p_request_id: id(), p_version: b.version, p_end_month: end, ...o });
  const end = (who: Who, b: Bill, last: string | null, o: Record<string, unknown> = {}) => rpc(who, 'end_recurring_bill', endArgs(b, last, o));
  const preview = (who: Who, b: Bill, action: string, month: string | null, open: string | null = null) =>
    rpc(who, 'preview_recurring_bill_change', { p_id: b.id, p_action: action, p_month: month, p_open_transaction_id: open });

  /** Contas ligadas à regra, por mês. */
  const accounts = (bill: string) => t.sql<Tx>(
    `SELECT t.id, m.month::text, t.due_date::text due, t.amount::float8 amount, t.status, t.description, t.category, t.has_boleto, t.date::text date
       FROM recurring_bill_months m JOIN transactions t ON t.id = m.transaction_id WHERE m.recurring_bill_id = $1 ORDER BY m.month`, [bill]);
  const months = async (bill: string) => (await accounts(bill)).map(a => a.month.slice(0, 7));
  const rows = async (bill: string) => (await t.sql<{ m: string }>(
    `SELECT to_char(month, 'YYYY-MM') || CASE WHEN transaction_id IS NULL THEN ' excluída' ELSE '' END m FROM recurring_bill_months WHERE recurring_bill_id = $1 ORDER BY month`, [bill])).map(r => r.m);
  const txCount = async (s: string) => (await t.sql<{ n: number }>('SELECT count(*)::int n FROM transactions WHERE store_id = $1', [s]))[0].n;
  const job = async () => {
    await t.db.exec('CALL public.generate_due_recurring_bills()');
    return (await t.sql<any>('SELECT * FROM recurring_bill_runs ORDER BY id DESC LIMIT 1'))[0];
  };
  return { setNow, setDay, store, rpc, rpcFails, createArgs, create, updateArgs, update, endArgs, end, preview, accounts, months, rows, txCount, job };
}
