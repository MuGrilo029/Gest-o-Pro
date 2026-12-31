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

/** Todos os campos enviados já estão na linha. Na dúvida (formato diferente), responde que não. */
const hasFields = (row: Row, fields: Row): boolean => Object.entries(fields).every(([key, value]) =>
  value === undefined || (typeof value === 'number' ? sameMoney(row[key], value) : (row[key] ?? null) === value));

type OnRefused = (message: string, code: string) => void;

interface UpdateOptions {
  /** Valor e situação que o banco precisa ter. "Atrasado" é calculado na tela, então só importa se está pago ou não. */
  expected?: { amount: number; paid: boolean };
  /** Reconhece a linha já alterada por esta chamada, para resposta perdida não parecer mudança de outro aparelho. */
  isApplied?: (row: Row) => boolean;
  /** Recebe a mensagem e o código do banco quando ele recusa. */
  onRefused?: OnRefused;
}

/** Altera um lançamento e confirma. Com `expected`, só grava se ele continua como foi lido. */
export const updateTransactionRow = async (id: string, fields: Row, { expected, isApplied = row => hasFields(row, fields), onRefused }: UpdateOptions = {}): Promise<WriteResult> => {
  const attempt = () => {
    const query = supabase.from('transactions').update(fields).eq('id', id);
    return run((expected ? query.eq('amount', expected.amount).or(expected.paid ? 'status.ilike.paid' : NOT_PAID) : query).select('id'));
  };
  const isAsRead = (row: Row) => !expected || (isPaidRow(row) === expected.paid && sameMoney(row.amount, expected.amount));

  const first = await attempt();
  if (first !== 'unknown' && first.code !== NO_REASON) {
    if (first.rows.length) return 'ok';
    if (first.code) {
      onRefused?.(first.message ?? '', first.code);
      return 'refused';
    }
    // Zero linhas: o lançamento mudou, ou o RLS barrou (nesse caso a linha continua igual).
    const row = await readTransactionRow(id);
    return row && isAsRead(row) ? 'refused' : 'changed';
  }

  // Resposta perdida: repetir só é seguro com a condição; sem ela, a repetição poderia passar por cima de outro aparelho.
  const second = expected ? await attempt() : first;
  if (second !== 'unknown' && second.rows.length) return 'ok';
  const row = await readTransactionRow(id);
  if (row && isApplied(row)) return 'ok';
  // Só é recusa se o servidor respondeu às duas tentativas; sem resposta, uma delas ainda pode chegar atrasada.
  return first !== 'unknown' && second !== 'unknown' && row && isAsRead(row) ? 'refused' : 'unknown';
};

/** Altera o boleto só se ele continua em aberto e com o valor lido. */
export const updateOpenBoleto = (id: string, amountRead: number, fields: Row, isApplied: (row: Row) => boolean, onRefused?: OnRefused): Promise<WriteResult> =>
  updateTransactionRow(id, fields, { expected: { amount: amountRead, paid: false }, isApplied, onRefused });

/**
 * Insere uma vez só: na segunda tentativa, id repetido quer dizer que a primeira gravou. Uma lista entra inteira ou não entra.
 * `onRefused` recebe a mensagem e o código do banco quando ele recusa.
 */
export const insertTransactionOnce = async (row: Row | Row[], onRefused?: OnRefused): Promise<WriteResult> => {
  const attempt = () => run(supabase.from('transactions').insert(row));
  const first = await attempt();
  if (first !== 'unknown' && first.code !== NO_REASON) {
    if (!first.code) return 'ok';
    onRefused?.(first.message ?? '', first.code);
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

/** O banco ainda não tem a coluna da observação? PGRST204 vem do PostgREST e 42703 do Postgres. */
const isMissingNotesColumn = (message: string, code: string): boolean =>
  (code === 'PGRST204' || code === '42703') && message.includes('payment_notes');

/**
 * Grava a baixa com a observação. Só quando o banco recusa por não ter a coluna, repete uma vez sem ela:
 * essa recusa garante que nada foi gravado. Resultado desconhecido nunca é repetido aqui.
 * `notes` undefined = nada a enviar.
 */
export const writeWithNotes = async (
  notes: string | null | undefined,
  write: (notesField: { payment_notes?: string | null }, onRefused: OnRefused) => Promise<WriteResult>,
): Promise<{ result: WriteResult; notesSaved: boolean }> => {
  if (notes === undefined) return { result: await write({}, () => {}), notesSaved: true };
  let missing = false;
  const result = await write({ payment_notes: notes }, (message, code) => { missing = isMissingNotesColumn(message, code); });
  if (result !== 'refused' || !missing) return { result, notesSaved: true };
  return { result: await write({}, () => {}), notesSaved: !notes };
};
