import { supabase } from './supabase';

/**
 * Gravações da baixa de boleto. Sem função transacional no banco, cada passo precisa ser seguro sozinho:
 * o UPDATE só vale se a linha ainda está como foi lida, e repetir um passo nunca paga duas vezes.
 *
 * ok        gravado e confirmado
 * refused   o banco recusou; nada foi gravado
 * changed   outra aba ou aparelho mudou o boleto; nada foi gravado
 * unknown   a resposta se perdeu e não deu para confirmar
 */
export type WriteResult = 'ok' | 'refused' | 'changed' | 'unknown';
type Row = Record<string, any>;
type RawResult = { rows: Row[]; code: string | null; message?: string } | 'unknown';

/** Pago pode estar em minúsculo ou o status vazio em linha gravada fora do app. */
const NOT_PAID = 'status.is.null,status.not.ilike.paid';
export const isPaidRow = (row: Row): boolean => String(row.status ?? '').toUpperCase() === 'PAID';
export const sameMoney = (a: unknown, b: unknown): boolean => Math.abs(Number(a) - Number(b)) < 0.005;

/** O servidor respondeu com erro sem dizer o motivo: só relendo a linha dá para saber se gravou. */
const NO_REASON = 'HTTP_ERROR';

/** O supabase-js devolve queda de rede como erro com status 0 e sem código: isso não é recusa do banco. De 502 em diante quem responde é o gateway. */
const run = async (query: PromiseLike<{ data: unknown; error: { code?: string; message?: string } | null; status?: number }>): Promise<RawResult> => {
  try {
    const { data, error, status } = await query;
    if (!error) return { rows: Array.isArray(data) ? data : [], code: null };
    if (!status) return 'unknown';
    if (error.code) return { rows: [], code: error.code, message: error.message };
    return status <= 500 ? { rows: [], code: NO_REASON } : 'unknown';
  } catch {
    return 'unknown';
  }
};

/** undefined = não foi possível ler; null = a linha não existe. */
export const readTransactionRow = async (id: string): Promise<Row | null | undefined> => {
  const res = await run(supabase.from('transactions').select('*').eq('id', id));
  if (res === 'unknown' || res.code) return undefined;
  return res.rows[0] ?? null;
};

/** O boleto ainda está em aberto e com o valor que a tela mostrou? */
export const isStillOpen = (row: Row | null, amountRead: number): boolean => !!row && !isPaidRow(row) && sameMoney(row.amount, amountRead);

/**
 * Altera o boleto só se ele continua em aberto e com o valor lido. `isApplied` reconhece a linha já alterada
 * por esta chamada, para uma resposta perdida não ser confundida com mudança de outro aparelho.
 */
export const updateOpenBoleto = async (id: string, amountRead: number, fields: Row, isApplied: (row: Row) => boolean): Promise<WriteResult> => {
  const attempt = () => run(supabase.from('transactions').update(fields).eq('id', id).eq('amount', amountRead).or(NOT_PAID).select('id'));

  const first = await attempt();
  if (first !== 'unknown' && first.code !== NO_REASON) {
    if (first.rows.length) return 'ok';
    if (first.code) return 'refused';
    // Zero linhas: o boleto mudou, ou o RLS barrou (nesse caso a linha continua igual).
    const row = await readTransactionRow(id);
    return row && isStillOpen(row, amountRead) ? 'refused' : 'changed';
  }

  // Resposta perdida: repetir é seguro, porque a condição falha se a primeira tentativa já gravou.
  const second = await attempt();
  if (second !== 'unknown' && second.rows.length) return 'ok';
  const row = await readTransactionRow(id);
  if (row && isApplied(row)) return 'ok';
  // Só é recusa se o servidor respondeu às duas tentativas; sem resposta, uma delas ainda pode chegar atrasada.
  return first !== 'unknown' && second !== 'unknown' && row && isStillOpen(row, amountRead) ? 'refused' : 'unknown';
};

/**
 * Insere uma vez só: na segunda tentativa, id repetido quer dizer que a primeira gravou. Uma lista entra inteira ou não entra.
 * `onRefused` recebe a mensagem do banco quando ele recusa.
 */
export const insertTransactionOnce = async (row: Row | Row[], onRefused?: (message: string) => void): Promise<WriteResult> => {
  const attempt = () => run(supabase.from('transactions').insert(row));
  const first = await attempt();
  if (first !== 'unknown' && first.code !== NO_REASON) {
    if (!first.code) return 'ok';
    onRefused?.(first.message ?? '');
    return 'refused';
  }
  const second = await attempt();
  if (second === 'unknown') return 'unknown';
  if (!second.code || second.code === '23505') return 'ok';
  return first !== 'unknown' && (await readTransactionRow(Array.isArray(row) ? row[0].id : row.id)) === null ? 'refused' : 'unknown';
};

/** true só quando a linha comprovadamente não está mais no banco. */
export const removeTransactionRow = async (id: string): Promise<boolean> => {
  const res = await run(supabase.from('transactions').delete().eq('id', id).select('id'));
  if (res !== 'unknown' && res.rows.length) return true;
  return (await readTransactionRow(id)) === null;
};
