import type { SupabaseClient } from '@supabase/supabase-js';
import { LOAD_LIMITS } from './loadLimits';

type Row = Record<string, any>;

/** O banco devolve no máximo 1.000 linhas por consulta. */
const PAGE = 1000;
/** Status vazio ou em minúsculo existe em linha gravada fora do app. */
const NOT_PAID = 'status.is.null,status.not.ilike.paid';

/** Todas as contas em aberto. A página continua do último id lido: conta paga no meio da leitura não faz outra ser pulada. */
export const loadOpenTransactions = async (db: SupabaseClient): Promise<Row[]> => {
  const rows: Row[] = [];
  for (let last: string | null = null; ;) {
    let query = db.from('transactions').select('*').or(NOT_PAID).order('id').limit(PAGE);
    if (last) query = query.gt('id', last);
    const { data, error } = await query;
    if (error) throw error;
    const page: Row[] = data ?? [];
    rows.push(...page);
    if (page.length < PAGE) return rows;
    last = page[page.length - 1].id;
  }
};

/** As contas pagas de vencimento mais recente, até o limite de carga. */
export const loadPaidTransactions = async (db: SupabaseClient): Promise<Row[]> => {
  const rows = new Map<string, Row>();
  for (let from = 0; from < LOAD_LIMITS.transactions; from += PAGE) {
    const { data, error } = await db.from('transactions').select('*').ilike('status', 'paid')
      .order('due_date', { ascending: false, nullsFirst: false }).order('id')
      .range(from, Math.min(from + PAGE, LOAD_LIMITS.transactions) - 1);
    if (error) throw error;
    for (const row of data ?? []) rows.set(row.id, row);
    if ((data ?? []).length < PAGE) break;
  }
  return [...rows.values()];
};

/**
 * Junta as duas consultas sem repetir linha. Conta paga entre uma e outra aparece nas duas: vale a paga.
 * Se uma falhou (null), a parte dela continua como estava na tela.
 */
export const mergeTransactionHalves = <T extends { id: string; status: string }>(open: T[] | null, paid: T[] | null, previous: T[]): T[] => {
  if (!open && !paid) return previous;
  const paidRows = paid ?? previous.filter(t => t.status === 'PAID' && !open!.some(o => o.id === t.id));
  const paidIds = new Set(paidRows.map(t => t.id));
  const openRows = (open ?? previous.filter(t => t.status !== 'PAID')).filter(t => !paidIds.has(t.id));
  return [...openRows, ...paidRows].sort((a: any, b: any) => String(b.date ?? '').localeCompare(String(a.date ?? '')));
};
