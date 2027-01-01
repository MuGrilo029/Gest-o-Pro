import type { MockDb } from './supabaseMock';
import { addMonths, dueDateInMonth, monthOf, monthsBetween, monthsBornNow, nextJanuary } from '../../lib/recurringDates';

/**
 * Migração 099 (contas fixas) no banco falso: só o que as telas precisam, pelo contrato em docs/contratos/099-contas-fixas.md.
 * Não prova o SQL. Sem `ligarContasFixas`, as tabelas e funções não existem, como em um banco sem a migração.
 */
type Row = Record<string, any>;
type Reply = { status?: number; body: unknown };

export const TABELAS_099 = ['recurring_bills', 'recurring_bill_months'];

export interface ContasFixasMock {
  /** O "hoje" do banco. */
  today: string;
  /** Próximas chamadas que gravam e perdem a resposta, por função. */
  semResposta: Record<string, number>;
  /** Banco sem a migração 101: delete_recurring_bill não existe (PGRST202). */
  semExcluir?: boolean;
  /** Próxima exclusão é recusada com este código do PostgREST. */
  erroExcluir?: string;
}

export const ligarContasFixas = (db: MockDb, today: string): ContasFixasMock => (db.contasFixas = { today, semResposta: {} });

const novoId = () => globalThis.crypto.randomUUID();
const erro = (code: string, text = 'texto do banco'): Reply => ({ status: 400, body: { code: 'P0001', message: `${code}: ${text}` } });
const same = (a: unknown, b: unknown) => (a ?? null) === (b ?? null);

const rules = (db: MockDb) => db.table('recurring_bills');
const links = (db: MockDb, id: string) => db.table('recurring_bill_months').filter(m => m.recurring_bill_id === id).sort((a, b) => a.month.localeCompare(b.month));
const billOf = (db: MockDb, link: Row) => db.table('transactions').find(t => t.id === link.transaction_id);

const criarConta = (db: MockDb, rule: Row, month: string) => {
  const due = dueDateInMonth(month, rule.due_day);
  const id = novoId();
  db.table('transactions').push({
    id, description: rule.description, category: rule.category, amount: rule.amount, type: 'EXPENSE', date: due, due_date: due, has_boleto: rule.has_boleto,
    status: due < db.contasFixas!.today ? 'LATE' : 'PENDING', account_type: 'FIXED',
  });
  db.table('recurring_bill_months').push({
    recurring_bill_id: rule.id, month, transaction_id: id, generated_amount: rule.amount, generated_due_date: due,
    generated_description: rule.description, generated_category: rule.category, generated_has_boleto: rule.has_boleto,
  });
  return id;
};

const faltam = (db: MockDb, rule: Row, end: string | null = rule.end_month) => {
  const has = new Set(links(db, rule.id).map(l => l.month));
  return monthsBornNow(rule.start_month, end, db.contasFixas!.today).filter(m => !has.has(m));
};
const gerar = (db: MockDb, rule: Row) => faltam(db, rule).map(m => criarConta(db, rule, m)).length;

const motivo = (db: MockDb, link: Row, bill: Row, acao: 'UPDATE' | 'END', aberta?: string | null) => {
  const { today } = db.contasFixas!;
  if (bill.status === 'PAID') return 'PAGA';
  if (bill.amount !== link.generated_amount || bill.due_date !== link.generated_due_date || bill.description !== link.generated_description || bill.attachment_url) return 'ALTERADA';
  if (bill.due_date < today && bill.id !== aberta) return 'VENCIDA';
  return acao === 'END' && bill.due_date === today ? 'VENCE_HOJE' : '';
};

/** Separa o que muda do que fica, a partir de um mês. */
const separar = (db: MockDb, rule: Row, from: string, acao: 'UPDATE' | 'END', aberta?: string | null) => {
  const change: { link: Row; bill: Row }[] = [];
  const kept: Row[] = [];
  for (const link of links(db, rule.id).filter(l => l.month >= from)) {
    const bill = billOf(db, link);
    if (!bill) continue;
    const reason = motivo(db, link, bill, acao, aberta);
    if (reason) kept.push({ month: link.month, transaction_id: bill.id, due_date: bill.due_date, reason });
    else change.push({ link, bill });
  }
  return { change, kept };
};

const anoQueVem = (db: MockDb, rule: Row, end: string | null, from: string) => {
  const january = nextJanuary(db.contasFixas!.today);
  const first = [january, rule.start_month, from].sort().at(-1)!;
  const last = `${january.slice(0, 4)}-12-01`;
  return monthsBetween(first, end && end < last ? end : last).length;
};

const planejarEdicao = (db: MockDb, rule: Row, month: string, aberta: string | null) => {
  const link = aberta ? links(db, rule.id).find(l => l.transaction_id === aberta && l.month === month) : undefined;
  if (aberta && !link) return null;
  const why = link ? motivo(db, link, billOf(db, link)!, 'UPDATE', aberta) : '';
  const shifted = why === 'PAGA' || why === 'ALTERADA';
  const effective = shifted ? addMonths(month, 1) : month;
  return { shifted, effective, ...separar(db, rule, effective, 'UPDATE', aberta) };
};

const encerrada = (db: MockDb, r: Row) => !!r.end_month && (r.end_month < monthOf(db.contasFixas!.today) || r.end_month < r.start_month);

const RPC_099: Record<string, (a: Row, db: MockDb) => Reply> = {
  create_recurring_bill: (a, db) => {
    const content = { description: a.p_description, category: a.p_category, amount: a.p_amount, due_day: a.p_due_day, has_boleto: a.p_has_boleto, start_month: a.p_start_month, end_month: a.p_end_month ?? null };
    const old = rules(db).find(r => r.id === a.p_id);
    if (old) {
      if (!Object.entries(content).every(([k, v]) => same(old[k], v))) return erro('ID_EM_USO');
      return { body: { bill: old, created: links(db, old.id).length, replayed: true } };
    }
    if (a.p_start_month < monthOf(db.contasFixas!.today)) return erro('MES_PASSADO');
    const rule = { id: a.p_id, ...content, version: 1, last_request_id: null };
    rules(db).push(rule);
    return { body: { bill: rule, created: gerar(db, rule), replayed: false } };
  },
  preview_recurring_bill_change: (a, db) => {
    const rule = rules(db).find(r => r.id === a.p_id);
    if (!rule) return erro('REGRA_NAO_ENCONTRADA');
    if (encerrada(db, rule)) return erro('REGRA_ENCERRADA');
    if (a.p_action === 'END') {
      const { change, kept } = a.p_month ? separar(db, rule, addMonths(a.p_month, 1), 'END') : { change: [], kept: [] };
      return { body: { version: rule.version, effective_month: null, shifted: false, updated: 0, removed: change.length, created: faltam(db, rule, a.p_month).length, next_year: anoQueVem(db, rule, a.p_month, ''), kept } };
    }
    const plan = planejarEdicao(db, rule, a.p_month, a.p_open_transaction_id);
    if (!plan) return erro('CONTA_NAO_ENCONTRADA');
    return { body: { version: rule.version, effective_month: plan.effective, shifted: plan.shifted, updated: plan.change.length, removed: 0, created: faltam(db, rule).length, next_year: anoQueVem(db, rule, rule.end_month, plan.effective), kept: plan.kept } };
  },
  update_recurring_bill: (a, db) => {
    const rule = rules(db).find(r => r.id === a.p_id);
    if (!rule) return erro('REGRA_NAO_ENCONTRADA');
    if (rule.last_request_id === a.p_request_id) return { body: { bill: rule, replayed: true } };
    if (encerrada(db, rule)) return erro('REGRA_ENCERRADA');
    if (rule.version !== a.p_version) return erro('VERSAO_DIFERENTE');
    const plan = planejarEdicao(db, rule, a.p_from_month, a.p_open_transaction_id);
    if (!plan) return erro('CONTA_NAO_ENCONTRADA');
    Object.assign(rule, { description: a.p_description, category: a.p_category, amount: a.p_amount, due_day: a.p_due_day, has_boleto: a.p_has_boleto, version: rule.version + 1, last_request_id: a.p_request_id });
    for (const { link, bill } of plan.change) {
      const due = dueDateInMonth(link.month, rule.due_day);
      const next = due < db.contasFixas!.today ? bill.due_date : due;
      Object.assign(bill, { description: rule.description, category: rule.category, amount: rule.amount, has_boleto: rule.has_boleto, due_date: next, date: next });
      Object.assign(link, { generated_description: rule.description, generated_category: rule.category, generated_amount: rule.amount, generated_has_boleto: rule.has_boleto, generated_due_date: next });
    }
    return { body: { bill: rule, replayed: false, effective_month: plan.effective, shifted: plan.shifted, updated: plan.change.length, created: gerar(db, rule), next_year: 0, kept: plan.kept } };
  },
  end_recurring_bill: (a, db) => {
    const rule = rules(db).find(r => r.id === a.p_id);
    if (!rule) return erro('REGRA_NAO_ENCONTRADA');
    if (rule.last_request_id === a.p_request_id) return { body: { bill: rule, replayed: true } };
    if (encerrada(db, rule)) return erro('REGRA_ENCERRADA');
    if (rule.version !== a.p_version) return erro('VERSAO_DIFERENTE');
    const { change, kept } = a.p_end_month ? separar(db, rule, addMonths(a.p_end_month, 1), 'END') : { change: [], kept: [] };
    const gone = new Set(change.map(c => c.bill.id));
    db.tables.transactions = db.table('transactions').filter(t => !gone.has(t.id));
    db.tables.recurring_bill_months = db.table('recurring_bill_months').filter(l => !gone.has(l.transaction_id));
    Object.assign(rule, { end_month: a.p_end_month ?? null, version: rule.version + 1, last_request_id: a.p_request_id });
    return { body: { bill: rule, replayed: false, removed: change.length, created: gerar(db, rule), next_year: 0, kept } };
  },
  // Migração 101: vale também para a encerrada ou cancelada. Os vínculos somem; os lançamentos que ficam viram contas comuns.
  delete_recurring_bill: (a, db) => {
    if (db.contasFixas!.erroExcluir) return { status: 400, body: { code: db.contasFixas!.erroExcluir, message: 'falha no banco' } };
    const rule = rules(db).find(r => r.id === a.p_id);
    if (!rule) return erro('REGRA_NAO_ENCONTRADA');
    if (rule.version !== a.p_version) return erro('VERSAO_DIFERENTE');
    const { change, kept } = separar(db, rule, rule.start_month, 'END');
    const gone = new Set(change.map(c => c.bill.id));
    db.tables.transactions = db.table('transactions').filter(t => !gone.has(t.id));
    db.tables.recurring_bill_months = db.table('recurring_bill_months').filter(l => l.recurring_bill_id !== rule.id);
    db.tables.recurring_bills = rules(db).filter(r => r.id !== rule.id);
    return { body: { bill: rule, replayed: false, removed: change.length, created: 0, next_year: 0, kept } };
  },
  generate_my_recurring_bills: (_a, db) => {
    const open = rules(db).filter(r => !encerrada(db, r));
    return { body: { created: open.reduce((n, r) => n + gerar(db, r), 0), processed: open.length, failed: 0, more: false } };
  },
  create_recurring_bill_month: (a, db) => {
    const rule = rules(db).find(r => r.id === a.p_id);
    if (!rule) return erro('REGRA_NAO_ENCONTRADA');
    const link = links(db, rule.id).find(l => l.month === a.p_month);
    if (link) return { body: { status: 'already_handled', month: a.p_month, transaction_id: link.transaction_id } };
    if (a.p_month > monthOf(db.contasFixas!.today) || a.p_month < rule.start_month) return erro('MES_FORA_DO_PERIODO');
    return { body: { status: 'created', month: a.p_month, transaction_id: criarConta(db, rule, a.p_month) } };
  },
};

/** null = não é função da 099, ou o banco não tem a migração. 'perdida' = gravou e a resposta não chegou. */
export const rpcContasFixas = (name: string, args: Row, db: MockDb): Reply | 'perdida' | null => {
  const fn = RPC_099[name];
  if (!fn || !db.contasFixas || (name === 'delete_recurring_bill' && db.contasFixas.semExcluir)) return null;
  const reply = fn(args, db);
  if (!db.contasFixas.semResposta[name]) return reply;
  db.contasFixas.semResposta[name]--;
  return 'perdida';
};
