import type { Transaction } from '../types';
import { supabase } from './supabase';
import { dueDateInMonth, endMonthToDeleteFuture, monthOf, monthsBetween, ruleState } from './recurringDates';

/** Contas fixas por regra (migração 099). Toda chamada às funções do banco passa por este arquivo. Contrato: docs/contratos/099-contas-fixas.md. */

export interface RecurringBill {
  id: string;
  description: string;
  category: string;
  amount: number;
  dueDay: number;
  hasBoleto: boolean;
  startMonth: string;
  endMonth: string | null;
  version: number;
}

/** A conta que a regra criou em um mês. `transactionId` nulo = o lojista excluiu a conta. */
export interface BillMonth {
  ruleId: string;
  month: string;
  transactionId: string | null;
  amount: number;
  dueDate: string;
  description: string;
  category: string;
  hasBoleto: boolean;
}

export type RuleFields = Pick<RecurringBill, 'description' | 'category' | 'amount' | 'dueDay' | 'hasBoleto'>;

export type KeptReason = 'PAGA' | 'ALTERADA' | 'VENCIDA' | 'VENCE_HOJE';
export interface KeptBill { transactionId: string; month: string; dueDate: string; reason: KeptReason }

/** O que muda (prévia) ou mudou (gravação). `replayed`: já estava gravado de uma tentativa anterior, e as contagens não vêm. */
export interface ChangeEffect {
  replayed: boolean;
  version: number | null;
  effectiveMonth: string | null;
  /** A conta aberta está paga ou foi ajustada: a mudança começa no mês seguinte. */
  shifted: boolean;
  updated: number;
  removed: number;
  created: number;
  nextYear: number;
  kept: KeptBill[];
}

type Row = Record<string, any>;

export type RuleErrorKind = 'unavailable' | 'unknown' | 'version' | 'past_month' | 'ended' | 'limit' | 'access' | 'module_off' | 'repeated_id' | 'gone' | 'busy' | 'invalid' | 'refused';
/** `missingFunction`: o banco não tem a função chamada (só PGRST202). */
export type RuleFailure = { ok: false; kind: RuleErrorKind; message: string; missingFunction?: boolean };
export type RuleResult<T> = { ok: true; data: T } | RuleFailure;

/** Tabela ou função que o banco ainda não tem: a migração 099 não foi aplicada. */
const MISSING = new Set(['PGRST202', 'PGRST205', '42P01', '42883']);

const KINDS: Record<string, RuleErrorKind> = {
  VERSAO_DIFERENTE: 'version',
  MES_PASSADO: 'past_month',
  REGRA_ENCERRADA: 'ended',
  LIMITE_REGRAS: 'limit',
  SEM_PERMISSAO: 'access',
  LOJA_SEM_ACESSO: 'access',
  MODULO_DESLIGADO: 'module_off',
  ID_EM_USO: 'repeated_id',
  REGRA_NAO_ENCONTRADA: 'gone',
  CONTA_NAO_ENCONTRADA: 'gone',
  MES_FORA_DO_PERIODO: 'gone',
  MUITAS_CHAMADAS: 'busy',
  DADOS_INVALIDOS: 'invalid',
  MES_DISTANTE: 'invalid',
  FIM_ANTES_DO_INICIO: 'invalid',
  MES_INVALIDO: 'invalid',
};

const MESSAGES: Record<RuleErrorKind, string> = {
  unavailable: 'As contas fixas ainda não estão disponíveis nesta loja.',
  unknown: 'Não foi possível confirmar se foi salvo. Tente de novo: a repetição não cria nada em dobro.',
  version: 'Esta conta fixa mudou em outra aba ou aparelho. Nada foi salvo: confira os dados atualizados.',
  past_month: 'O mês virou enquanto a tela estava aberta. A conta agora começa no mês atual: confira e salve de novo.',
  ended: 'Esta conta fixa já foi encerrada e não pode ser alterada.',
  limit: 'A loja chegou ao limite de 100 contas fixas ativas. Encerre uma para cadastrar outra.',
  access: 'Sem acesso para alterar contas fixas nesta loja.',
  module_off: 'O módulo Financeiro está desligado nesta loja.',
  repeated_id: 'Esta conta fixa já tinha sido salva na tentativa anterior, com outros dados. Confira em Contas fixas e edite por lá.',
  gone: 'Esta conta mudou desde que a tela abriu. Nada foi salvo: confira os dados atualizados.',
  busy: 'Muitas alterações em pouco tempo. Espere um minuto e tente de novo.',
  invalid: 'Confira os dados informados. Nada foi salvo.',
  refused: 'Não foi possível salvar. Nada foi alterado.',
};

/** Depois destes erros, o que está na tela ficou velho. */
export const needsReload = (kind: RuleErrorKind): boolean => ['version', 'ended', 'repeated_id', 'gone'].includes(kind);

type Reply = { data: any; error: { code?: string; message?: string } | null; status?: number };

/** Sem resposta (rede, 502 em diante) é diferente de recusa: pode ter gravado. */
const failure = ({ error, status }: Reply): RuleFailure => {
  const fail = (kind: RuleErrorKind, message = MESSAGES[kind]): RuleFailure => ({ ok: false, kind, message });
  if (!status || status > 500 || (status === 500 && !error?.code)) return fail('unknown');
  if (error?.code === 'PGRST202') return { ...fail('unavailable'), missingFunction: true };
  if (error?.code && MISSING.has(error.code)) return fail('unavailable');
  const [, code, text] = /^([A-Z_]+):\s*(.*)$/s.exec(error?.message ?? '') ?? [];
  const kind = KINDS[code];
  // Dado recusado: o texto do banco diz qual campo corrigir.
  if (kind) return fail(kind, kind === 'invalid' && text ? text : undefined);
  return fail(error?.code === '42501' ? 'access' : 'refused');
};

/** Todas as funções reconhecem a repetição, por id ou por regra + mês: resposta perdida é repetida uma vez. */
const call = async <T>(name: string, args: Row, read: (data: any) => T): Promise<RuleResult<T>> => {
  let failed: RuleFailure = { ok: false, kind: 'unknown', message: MESSAGES.unknown };
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const reply = (await supabase.rpc(name, args)) as Reply;
      if (!reply.error) return { ok: true, data: read(reply.data ?? {}) };
      failed = failure(reply);
      console.error(`Contas fixas: ${name} falhou`, failed.kind, reply.error.code ?? reply.status);
    } catch {
      failed = { ok: false, kind: 'unknown', message: MESSAGES.unknown };
    }
    if (failed.kind !== 'unknown') break;
  }
  return failed;
};

const ruleFromRow = (r: Row): RecurringBill => ({
  id: r.id, description: r.description, category: r.category, amount: Number(r.amount), dueDay: Number(r.due_day), hasBoleto: !!r.has_boleto,
  startMonth: String(r.start_month).slice(0, 10), endMonth: r.end_month ? String(r.end_month).slice(0, 10) : null, version: Number(r.version),
});

const monthFromRow = (r: Row): BillMonth => ({
  ruleId: r.recurring_bill_id, month: String(r.month).slice(0, 10), transactionId: r.transaction_id ?? null, amount: Number(r.generated_amount),
  dueDate: String(r.generated_due_date).slice(0, 10), description: r.generated_description, category: r.generated_category, hasBoleto: !!r.generated_has_boleto,
});

const effectFromReply = (r: Row): ChangeEffect => ({
  replayed: !!r.replayed,
  version: r.version == null ? null : Number(r.version),
  effectiveMonth: r.effective_month ? String(r.effective_month).slice(0, 10) : null,
  shifted: !!r.shifted,
  updated: Number(r.updated) || 0,
  removed: Number(r.removed) || 0,
  created: Number(r.created) || 0,
  nextYear: Number(r.next_year) || 0,
  kept: (r.kept ?? []).map((k: Row) => ({ transactionId: k.transaction_id, month: k.month, dueDate: k.due_date, reason: k.reason })),
});

const ruleArgs = (f: RuleFields) => ({ p_description: f.description, p_category: f.category, p_amount: f.amount, p_due_day: f.dueDay, p_has_boleto: f.hasBoleto });

export const createRecurringBill = (rule: Omit<RecurringBill, 'version'>) =>
  call('create_recurring_bill', { p_id: rule.id, ...ruleArgs(rule), p_start_month: rule.startMonth, p_end_month: rule.endMonth }, r => ({ created: Number(r.created) || 0, replayed: !!r.replayed }));

export interface RuleChange { rule: RecurringBill; fields: RuleFields; fromMonth: string; transactionId: string | null }

export const previewRuleChange = ({ rule, fromMonth, transactionId }: RuleChange) =>
  call('preview_recurring_bill_change', { p_id: rule.id, p_action: 'UPDATE', p_month: fromMonth, p_open_transaction_id: transactionId }, effectFromReply);

export const updateRecurringBill = ({ rule, fields, fromMonth, transactionId }: RuleChange, requestId: string) =>
  call('update_recurring_bill', { p_id: rule.id, p_request_id: requestId, p_version: rule.version, p_from_month: fromMonth, ...ruleArgs(fields), p_open_transaction_id: transactionId }, effectFromReply);

/** `endMonth` null = sem fim. Cancelar = o mês anterior ao início. */
export const previewRuleEnd = (rule: RecurringBill, endMonth: string | null) =>
  call('preview_recurring_bill_change', { p_id: rule.id, p_action: 'END', p_month: endMonth, p_open_transaction_id: null }, effectFromReply);

export const endRecurringBill = (rule: RecurringBill, endMonth: string | null, requestId: string) =>
  call('end_recurring_bill', { p_id: rule.id, p_request_id: requestId, p_version: rule.version, p_end_month: endMonth }, effectFromReply);

const NO_EFFECT: ChangeEffect = { replayed: false, version: null, effectiveMonth: null, shifted: false, updated: 0, removed: 0, created: 0, nextYear: 0, kept: [] };
export const isOver = (rule: RecurringBill, today: string) => ['ended', 'cancelled'].includes(ruleState(rule, today));

/** O que sai e o que fica ao apagar. A encerrada já não tem futuros intactos, e a prévia do banco a recusaria. */
export const previewRuleDelete = async (rule: RecurringBill, today: string): Promise<RuleResult<ChangeEffect>> =>
  isOver(rule, today) ? { ok: true, data: NO_EFFECT } : previewRuleEnd(rule, endMonthToDeleteFuture(rule.startMonth, today));

/**
 * deleted: apagada. already_gone: não existia mais (ex.: a resposta anterior se perdeu).
 * only_cancelled / already_over: o banco ainda não tem a exclusão (migração 101); foi só cancelada, ou já estava e nada mudou.
 */
export type DeleteOutcome = 'deleted' | 'already_gone' | 'only_cancelled' | 'already_over';
export type DeleteResult = ChangeEffect & { outcome: DeleteOutcome };

/** Apaga a conta fixa de verdade. Só a falta da função no banco leva ao cancelamento; qualquer outro erro é devolvido. */
export const deleteRecurringBill = async (rule: RecurringBill, today: string, requestId: string): Promise<RuleResult<DeleteResult>> => {
  const as = (outcome: DeleteOutcome) => (effect: ChangeEffect): DeleteResult => ({ ...effect, outcome });
  const res = await call('delete_recurring_bill', { p_id: rule.id, p_request_id: requestId, p_version: rule.version }, r => as('deleted')(effectFromReply(r)));
  if (res.ok === true) return res;
  if (res.kind === 'gone') return { ok: true, data: as('already_gone')(NO_EFFECT) };
  if (!res.missingFunction) return res;
  if (isOver(rule, today)) return { ok: true, data: as('already_over')(NO_EFFECT) };
  const ended = await endRecurringBill(rule, endMonthToDeleteFuture(rule.startMonth, today), requestId);
  return ended.ok === true ? { ok: true, data: as('only_cancelled')(ended.data) } : ended;
};

export const createRecurringBillMonth = (ruleId: string, month: string) =>
  call('create_recurring_bill_month', { p_id: ruleId, p_month: month }, r => ({ created: r.status === 'created' }));

/** Gera o que falta na loja ativa. O banco faz 25 regras por chamada e avisa se há mais: 4 bastam para o teto de 100. */
export const generateMissingBills = async (maxCalls = 5): Promise<RuleResult<{ created: number; failed: number }>> => {
  let created = 0;
  let notMade = 0;
  for (let i = 0; i < maxCalls; i++) {
    const res = await call('generate_my_recurring_bills', {}, r => ({ created: Number(r.created) || 0, failed: Number(r.failed) || 0, more: !!r.more }));
    if (!res.ok) return res;
    created += res.data.created;
    notMade += res.data.failed;
    if (!res.data.more) break;
  }
  return { ok: true, data: { created, failed: notMade } };
};

let tablesSeen = false;

/** A migração já foi aplicada? Na dúvida (sem resposta) diz que sim: a tela mostra o erro e deixa tentar de novo. */
export const recurringBillsAvailable = async (): Promise<boolean> => {
  if (tablesSeen) return true;
  const reply = (await supabase.from('recurring_bills').select('id').limit(1)) as Reply;
  if (!reply.error) tablesSeen = true;
  return !reply.error || failure(reply).kind !== 'unavailable';
};

export interface YearData { rules: RecurringBill[]; months: BillMonth[]; bills: Map<string, Row> }

const CHUNK = 100;

/** As regras e as contas do ano, lidas pelo vínculo: não dependem do limite de carga dos lançamentos. */
export const loadRecurringYear = async (year: number): Promise<RuleResult<YearData>> => {
  const PAGE = 1000;
  const readAll = async (query: (from: number) => PromiseLike<any>): Promise<Row[] | RuleFailure> => {
    const rows: Row[] = [];
    for (let from = 0; ; from += PAGE) {
      const reply = (await query(from)) as Reply;
      if (reply.error) return failure(reply);
      rows.push(...(reply.data ?? []));
      if ((reply.data ?? []).length < PAGE) return rows;
    }
  };
  try {
    const [rules, months] = await Promise.all([
      readAll(from => supabase.from('recurring_bills').select('*').order('description').order('id').range(from, from + PAGE - 1)),
      readAll(from => supabase.from('recurring_bill_months').select('*').gte('month', `${year}-01-01`).lte('month', `${year}-12-01`)
        .order('recurring_bill_id').order('month').range(from, from + PAGE - 1)),
    ]);
    if (!Array.isArray(rules)) return rules;
    if (!Array.isArray(months)) return months;
    const ids = months.map(m => m.transaction_id).filter(Boolean) as string[];
    const chunks = Array.from({ length: Math.ceil(ids.length / CHUNK) }, (_, i) => ids.slice(i * CHUNK, (i + 1) * CHUNK));
    const bills = new Map<string, Row>();
    // Poucas por vez: a tela abre com até 1.200 contas no ano.
    for (let i = 0; i < chunks.length; i += 4) {
      const replies = (await Promise.all(chunks.slice(i, i + 4).map(part => supabase.from('transactions').select('*').in('id', part)))) as Reply[];
      const failed = replies.find(r => r.error);
      if (failed) return failure(failed);
      for (const reply of replies) for (const row of reply.data ?? []) bills.set(row.id, row);
    }
    return { ok: true, data: { rules: rules.map(ruleFromRow), months: months.map(monthFromRow), bills } };
  } catch {
    return { ok: false, kind: 'unknown', message: MESSAGES.unknown };
  }
};

/** A regra e o mês de uma conta. null = conta comum, ou banco sem a migração; undefined = não deu para ler. */
export const readBillRule = async (transactionId: string): Promise<{ rule: RecurringBill; month: BillMonth } | null | undefined> => {
  try {
    const link = (await supabase.from('recurring_bill_months').select('*').eq('transaction_id', transactionId)) as Reply;
    if (link.error) return failure(link).kind === 'unavailable' ? null : undefined;
    if (!link.data?.length) return null;
    const month = monthFromRow(link.data[0]);
    const rule = (await supabase.from('recurring_bills').select('*').eq('id', month.ruleId)) as Reply;
    if (rule.error || !rule.data?.length) return undefined;
    return { rule: ruleFromRow(rule.data[0]), month };
  } catch {
    return undefined;
  }
};

/** Vencimento com que a conta fixa nasceu. null = conta comum; undefined = não deu para ler. */
export const readGeneratedDueDate = async (transactionId: string): Promise<string | null | undefined> => {
  try {
    const link = (await supabase.from('recurring_bill_months').select('*').eq('transaction_id', transactionId)) as Reply;
    if (link.error) return failure(link).kind === 'unavailable' ? null : undefined;
    return link.data?.length ? monthFromRow(link.data[0]).dueDate : null;
  } catch {
    return undefined;
  }
};

// ---------------- Visão do ano

export type MonthSituation = 'paid' | 'upcoming' | 'late' | 'altered' | 'deleted' | 'not_generated' | 'outside';

export interface MonthCell {
  month: string;
  situation: MonthSituation;
  amount: number | null;
  dueDate: string | null;
  transactionId: string | null;
  overdue: boolean;
  /** Paga por valor diferente do gerado: pode haver outra parte paga em Lançamentos. */
  maybePartial: boolean;
  /** Mês sem conta que o lojista pode criar agora. */
  canCreate: boolean;
}

export const monthCell = (rule: RecurringBill, month: string, link: BillMonth | undefined, bill: Row | undefined, today: string): MonthCell => {
  const cell: MonthCell = { month, situation: 'outside', amount: null, dueDate: null, transactionId: null, overdue: false, maybePartial: false, canCreate: false };
  if (!link) {
    if (month < rule.startMonth || (rule.endMonth && month > rule.endMonth)) return cell;
    return { ...cell, situation: 'not_generated', dueDate: dueDateInMonth(month, rule.dueDay), canCreate: month <= monthOf(today) };
  }
  if (!link.transactionId || !bill) return { ...cell, situation: 'deleted' };
  const amount = Number(bill.amount);
  const dueDate = String(bill.due_date ?? bill.date).slice(0, 10);
  const changed = Math.abs(amount - link.amount) >= 0.005;
  const paid = String(bill.status ?? '').toUpperCase() === 'PAID';
  const overdue = !paid && dueDate < today;
  return {
    ...cell, amount, dueDate, overdue, transactionId: bill.id, maybePartial: paid && changed,
    situation: paid ? 'paid' : changed ? 'altered' : overdue ? 'late' : 'upcoming',
  };
};

/** Quais regras aparecem no ano: as que valem nele, as que têm conta nele e, no ano atual, as que ainda vão começar. */
export const rulesInYear = (data: YearData, year: number, today: string): RecurringBill[] => {
  const withBills = new Set(data.months.map(m => m.ruleId));
  return data.rules.filter(r => {
    if (withBills.has(r.id)) return true;
    if (r.endMonth && r.endMonth < r.startMonth) return false;
    if (Number(today.slice(0, 4)) === year && r.startMonth > `${year}-12-01`) return true;
    return monthsBetween(r.startMonth > `${year}-01-01` ? r.startMonth : `${year}-01-01`, r.endMonth && r.endMonth < `${year}-12-01` ? r.endMonth : `${year}-12-01`).length > 0;
  });
};

const plain = (text: string) => text.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s*\(\d+\/\d+\)\s*$/, '').trim().toLowerCase();

/** Conta a pagar parecida no mesmo mês: mesma descrição, ou mesma categoria e valor. */
export const findSimilarBill = (transactions: Transaction[], draft: { description: string; category: string; amount: number }, month: string): Transaction | undefined => {
  if (!draft.description.trim()) return undefined;
  return transactions.find(t => t.type === 'EXPENSE' && monthOf(t.dueDate) === month
    && (plain(t.description) === plain(draft.description)
      || (!!draft.category && t.category === draft.category && draft.amount > 0 && Math.abs(t.amount - draft.amount) < 0.005)));
};
