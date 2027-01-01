// Contas fixas: datas, parcelas, carga, junção de avisos e leitura das respostas do banco.
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({ rpc: vi.fn(), from: vi.fn() }));
vi.mock('../lib/supabase', () => ({ supabase: { rpc: db.rpc, from: db.from } }));

import {
  createRecurringBill, deleteRecurringBill, findSimilarBill, generateMissingBills, monthCell, previewRuleDelete, rulesInYear, updateRecurringBill,
  type BillMonth, type RecurringBill,
} from '../lib/recurringBills';
import {
  addMonths, addMonthsToDate, dueDateInMonth, dueWithinDays, endMonthToDeleteFuture, isAfterThisMonth, previewNewRule, previewPostponedEnd, ruleState, startMonthOptions, todayInBrazil,
} from '../lib/recurringDates';
import { buildInstallments, installmentId } from '../lib/installments';
import { loadOpenTransactions, loadPaidTransactions, mergeTransactionHalves } from '../lib/transactionLoad';
import { createCoalescer } from '../lib/coalesce';
import { changeMonthOptions } from '../components/recurring/RuleEditDialog';
import { typedFields } from '../components/recurring/BillRuleNotice';
import { deleteMessage } from '../components/recurring/RuleDeleteDialog';
import type { Transaction } from '../types';

const casos = JSON.parse(readFileSync('tests/fixtures/contasFixasDatas.json', 'utf8'));
const regra = (over: Partial<RecurringBill> = {}): RecurringBill => ({
  id: 'r1', description: 'Aluguel', category: 'Fixas', amount: 100, dueDay: 10, hasBoleto: false, startMonth: '2027-01-01', endMonth: null, version: 1, ...over,
});

beforeEach(() => { db.rpc.mockReset(); db.from.mockReset(); vi.spyOn(console, 'error').mockImplementation(() => undefined); });
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

describe('datas (mesmos casos do banco)', () => {
  it.each(casos.vencimento as { mes: string; dia: number; vence: string }[])('$mes, dia $dia vence em $vence', c => {
    expect(dueDateInMonth(c.mes, c.dia)).toBe(c.vence);
  });

  it.each(casos.geracao as { caso: string; agora: string; inicio: string; fim: string | null; contas: number }[])('$caso: $contas conta(s)', c => {
    const today = todayInBrazil(new Date(c.agora));
    expect(previewNewRule({ amount: 10.1, dueDay: 31, startMonth: c.inicio, endMonth: c.fim }, today).bills).toHaveLength(c.contas);
  });

  it('prévia: total sem erro de centavos, aviso de nascer vencida e ano seguinte', () => {
    expect(previewNewRule({ amount: 10.1, dueDay: 5, startMonth: '2027-10-01' }, '2027-10-10')).toMatchObject({ total: 30.3, bornOverdue: true, januaryYear: 2028 });
    expect(previewNewRule({ amount: 10, dueDay: 10, startMonth: '2027-10-01', endMonth: '2027-12-01' }, '2027-10-10')).toMatchObject({ bornOverdue: false, januaryYear: null });
  });

  it('início: do mês atual até 12 meses à frente', () => {
    const list = startMonthOptions('2026-12-31');
    expect([list[0], list.at(-1), list.length]).toEqual(['2026-12-01', '2027-12-01', 13]);
  });

  it('meses atravessam o ano e a data não escorrega', () => {
    expect([addMonths('2027-01-01', -1), addMonths('2027-12-01', 1)]).toEqual(['2026-12-01', '2028-01-01']);
    expect([1, 2, 13].map(n => addMonthsToDate('2027-01-31', n))).toEqual(['2027-02-28', '2027-03-31', '2028-02-29']);
  });

  it('adiar o fim: o que nasce agora e o que fica para janeiro', () => {
    expect(previewPostponedEnd({ startMonth: '2027-01-01', endMonth: '2027-09-01' }, '2028-02-01', '2027-06-10')).toMatchObject({ now: ['2027-10-01', '2027-11-01', '2027-12-01'], januaryCount: 2, januaryYear: 2028 });
  });

  it('apagar os futuros: fim no mês anterior ao atual, ou ao início se a regra nem começou', () => {
    expect(endMonthToDeleteFuture('2026-03-01', '2027-01-15')).toBe('2026-12-01');
    expect(endMonthToDeleteFuture('2027-01-01', '2027-01-15')).toBe('2026-12-01');
    expect(endMonthToDeleteFuture('2027-06-01', '2027-01-15')).toBe('2027-05-01');
  });

  it('situação da regra', () => {
    const s = (startMonth: string, endMonth: string | null) => ruleState({ startMonth, endMonth }, '2027-06-10');
    expect([s('2027-01-01', null), s('2027-01-01', '2027-06-01'), s('2027-01-01', '2027-05-01'), s('2027-08-01', null), s('2027-08-01', '2027-07-01')])
      .toEqual(['active', 'active', 'ended', 'not_started', 'cancelled']);
  });

  it('separa o que vence depois deste mês e conta os próximos 7 dias', () => {
    expect(['2026-12-31', '2027-01-01', '2026-11-30', undefined].map(d => isAfterThisMonth(d, '2026-12-05'))).toEqual([false, true, false, false]);
    expect(['2026-12-29', '2026-12-30', '2027-01-06', '2027-01-07'].map(d => dueWithinDays(d, 7, '2026-12-30'))).toEqual([false, true, true, false]);
  });
});

describe('parcelas', () => {
  const primeira = { id: '00000000-0000-4000-8000-0000000000ff', description: 'Forno', amount: 50, type: 'EXPENSE', category: 'Geral', date: '2027-01-31', dueDate: '2027-01-31', status: 'PENDING', installmentsTotal: 3, attachmentUrl: 'loja/a.pdf', paymentMethod: 'PIX' } as unknown as Transaction;

  it('ids previsíveis, datas do dia original, em aberto e anexo só na primeira', () => {
    const lista = buildInstallments(primeira, '2027-02-10');
    expect(lista.map(t => t.id.slice(-4))).toEqual(['00ff', '0100', '0101']);
    expect(lista.map(t => [t.dueDate, t.status, t.description])).toEqual([
      ['2027-01-31', 'LATE', 'Forno (1/3)'], ['2027-02-28', 'PENDING', 'Forno (2/3)'], ['2027-03-31', 'PENDING', 'Forno (3/3)'],
    ]);
    expect(lista.map(t => t.attachmentUrl)).toEqual(['loja/a.pdf', undefined, undefined]);
    expect(lista.every(t => t.paymentMethod === undefined)).toBe(true);
    expect(buildInstallments(primeira, '2027-02-10').map(t => t.id)).toEqual(lista.map(t => t.id));
  });

  it('o id dá a volta sem mudar de tamanho', () => {
    expect(installmentId('00000000-0000-4000-8000-ffffffffffff', 1)).toBe('00000000-0000-4000-8000-000000000000');
  });
});

describe('chamadas ao banco', () => {
  const nova = { id: 'r1', description: 'Aluguel', category: 'Fixas', amount: 100, dueDay: 10, hasBoleto: false, startMonth: '2027-01-01', endMonth: null };
  const semResposta = { data: null, error: { message: 'Failed to fetch' }, status: 0 };

  it('resposta perdida: repete uma vez com os mesmos dados', async () => {
    db.rpc.mockResolvedValueOnce(semResposta).mockResolvedValueOnce({ data: { created: 12, replayed: true }, error: null, status: 200 });
    expect(await createRecurringBill(nova)).toEqual({ ok: true, data: { created: 12, replayed: true } });
    expect(db.rpc).toHaveBeenCalledTimes(2);
    expect(db.rpc.mock.calls[0]).toEqual(db.rpc.mock.calls[1]);
    expect(db.rpc.mock.calls[0]).toEqual(['create_recurring_bill', {
      p_id: 'r1', p_description: 'Aluguel', p_category: 'Fixas', p_amount: 100, p_due_day: 10, p_has_boleto: false, p_start_month: '2027-01-01', p_end_month: null,
    }]);
  });

  it('sem resposta nas duas: não afirma que falhou', async () => {
    db.rpc.mockRejectedValue(new Error('rede'));
    const res = await createRecurringBill(nova);
    expect(res).toMatchObject({ ok: false, kind: 'unknown' });
    expect(db.rpc).toHaveBeenCalledTimes(2);
  });

  it.each([
    ['P0001', 'VERSAO_DIFERENTE: x', 'version'], ['P0001', 'MES_PASSADO: x', 'past_month'], ['P0001', 'LIMITE_REGRAS: x', 'limit'],
    ['P0001', 'ID_EM_USO: x', 'repeated_id'], ['PGRST202', 'Could not find', 'unavailable'], ['42501', 'permission denied', 'access'], ['23514', 'outra coisa', 'refused'],
  ])('recusa %s %s vira %s e não é repetida', async (code, message, kind) => {
    db.rpc.mockResolvedValue({ data: null, error: { code, message }, status: 400 });
    expect(await createRecurringBill(nova)).toMatchObject({ ok: false, kind });
    expect(db.rpc).toHaveBeenCalledTimes(1);
  });

  it('dado inválido mostra o texto do banco', async () => {
    db.rpc.mockResolvedValue({ data: null, error: { code: 'P0001', message: 'DADOS_INVALIDOS: Informe a categoria.' }, status: 400 });
    expect(await createRecurringBill(nova)).toMatchObject({ kind: 'invalid', message: 'Informe a categoria.' });
  });

  it('editar envia versão, pedido e a conta aberta', async () => {
    db.rpc.mockResolvedValue({ data: { replayed: false, updated: 3, kept: [{ month: '2027-01-01', transaction_id: 't1', due_date: '2027-01-10', reason: 'PAGA' }] }, error: null, status: 200 });
    const res = await updateRecurringBill({ rule: regra({ version: 4 }), fields: regra({ amount: 200 }), fromMonth: '2027-02-01', transactionId: 't2' }, 'p1');
    expect(db.rpc).toHaveBeenCalledWith('update_recurring_bill', expect.objectContaining({ p_id: 'r1', p_request_id: 'p1', p_version: 4, p_from_month: '2027-02-01', p_amount: 200, p_open_transaction_id: 't2' }));
    expect(res).toMatchObject({ ok: true, data: { updated: 3, kept: [{ transactionId: 't1', reason: 'PAGA' }] } });
  });

  it('geração continua enquanto houver mais, até 5 chamadas', async () => {
    db.rpc.mockResolvedValue({ data: { created: 2, failed: 0, more: true }, error: null, status: 200 });
    expect(await generateMissingBills()).toEqual({ ok: true, data: { created: 10, failed: 0 } });
    expect(db.rpc).toHaveBeenCalledTimes(5);
  });
});

describe('apagar conta fixa', () => {
  const HOJE = '2027-03-10';
  const falha = (code: string, message = 'x', status = 400) => ({ data: null, error: { code, message }, status });
  const semFuncao = falha('PGRST202', 'Could not find the function', 404);
  const nomes = () => db.rpc.mock.calls.map(c => c[0]);

  it('chama a função nova e conta o que saiu', async () => {
    db.rpc.mockResolvedValue({ data: { removed: 9, kept: [{ month: '2027-01-01', transaction_id: 't1', due_date: '2027-01-10', reason: 'PAGA' }] }, error: null, status: 200 });
    const res = await deleteRecurringBill(regra({ version: 4 }), HOJE, 'p1');
    expect(db.rpc.mock.calls).toEqual([['delete_recurring_bill', { p_id: 'r1', p_request_id: 'p1', p_version: 4 }]]);
    expect(res).toMatchObject({ ok: true, data: { outcome: 'deleted' } });
    expect(res.ok && deleteMessage(res.data)).toBe('Conta fixa apagada. 9 lançamentos apagados.');
  });

  it('repetição responde só a conta, sem contagens: diz que apagou', async () => {
    db.rpc.mockResolvedValue({ data: { bill: { id: 'r1' }, replayed: true }, error: null, status: 200 });
    const res = await deleteRecurringBill(regra({ version: 4 }), HOJE, 'p1');
    expect(res).toMatchObject({ ok: true, data: { outcome: 'deleted', replayed: true, removed: 0, kept: [] } });
    expect(res.ok && deleteMessage(res.data)).toBe('Conta fixa apagada.');
  });

  it('banco sem a função: cancela pelo caminho atual e avisa', async () => {
    db.rpc.mockResolvedValueOnce(semFuncao).mockResolvedValueOnce({ data: { removed: 2, kept: [] }, error: null, status: 200 });
    const res = await deleteRecurringBill(regra({ version: 4 }), HOJE, 'p1');
    expect(db.rpc.mock.calls[1]).toEqual(['end_recurring_bill', { p_id: 'r1', p_request_id: 'p1', p_version: 4, p_end_month: '2027-02-01' }]);
    expect(res.ok && deleteMessage(res.data)).toBe('A conta fixa foi só cancelada, porque a exclusão definitiva ainda não está ativada. 2 lançamentos apagados.');
  });

  it('banco sem a função e cancelamento recusado: devolve o erro, não o aviso', async () => {
    db.rpc.mockResolvedValueOnce(semFuncao).mockResolvedValueOnce(falha('P0001', 'VERSAO_DIFERENTE: x'));
    expect(await deleteRecurringBill(regra(), HOJE, 'p1')).toMatchObject({ ok: false, kind: 'version' });
  });

  it.each([['encerrada', { endMonth: '2027-02-01' }], ['cancelada', { startMonth: '2027-06-01', endMonth: '2027-05-01' }]])('%s: sem prévia do banco; sem a função, nada é gravado', async (_n, over) => {
    expect(await previewRuleDelete(regra(over), HOJE)).toMatchObject({ ok: true, data: { removed: 0, kept: [] } });
    expect(db.rpc).not.toHaveBeenCalled();
    db.rpc.mockResolvedValue(semFuncao);
    const res = await deleteRecurringBill(regra(over), HOJE, 'p1');
    expect(nomes()).toEqual(['delete_recurring_bill']);
    expect(res.ok && deleteMessage(res.data)).toMatch(/^Nada mudou: .*já estava encerrada ou cancelada/);
  });

  it.each([
    ['42883', 'function x does not exist', 400, 'unavailable'], ['42P01', 'relation x', 404, 'unavailable'], ['PGRST205', 'table', 404, 'unavailable'],
    ['PGRST203', 'ambígua', 300, 'refused'], ['42501', 'permission denied', 403, 'access'], ['P0001', 'VERSAO_DIFERENTE: x', 400, 'version'],
    ['P0001', 'MODULO_DESLIGADO: x', 400, 'module_off'], ['23503', 'chave', 409, 'refused'], ['PGRST000', 'sem banco', 503, 'unknown'],
  ])('erro %s (%s) não vira cancelamento', async (code, message, status, kind) => {
    db.rpc.mockResolvedValue(falha(code, message, status));
    expect(await deleteRecurringBill(regra(), HOJE, 'p1')).toMatchObject({ ok: false, kind });
    expect(new Set(nomes())).toEqual(new Set(['delete_recurring_bill']));
  });

  it('sem rede não vira cancelamento', async () => {
    db.rpc.mockRejectedValue(new Error('rede'));
    expect(await deleteRecurringBill(regra(), HOJE, 'p1')).toMatchObject({ ok: false, kind: 'unknown' });
    expect(nomes()).toEqual(['delete_recurring_bill', 'delete_recurring_bill']);
  });

  it('resposta perdida e conta já apagada: não diz que falhou', async () => {
    db.rpc.mockRejectedValueOnce(new Error('rede')).mockResolvedValueOnce(falha('P0001', 'REGRA_NAO_ENCONTRADA: x'));
    const res = await deleteRecurringBill(regra(), HOJE, 'p1');
    expect(res.ok && deleteMessage(res.data)).toBe('Esta conta fixa já não existe. A lista foi atualizada.');
    expect(nomes()).not.toContain('end_recurring_bill');
  });
});

describe('visão do ano', () => {
  const link = (over: Partial<BillMonth> = {}): BillMonth => ({ ruleId: 'r1', month: '2027-03-01', transactionId: 't1', amount: 100, dueDate: '2027-03-10', description: 'Aluguel', category: 'Fixas', hasBoleto: false, ...over });
  const conta = (over: object = {}) => ({ id: 't1', amount: 100, due_date: '2027-03-10', status: 'PENDING', ...over });
  const cell = (l?: BillMonth, b?: object, month = '2027-03-01', today = '2027-03-10') => monthCell(regra(), month, l, b as never, today);

  it('situação de cada mês', () => {
    expect(cell(link(), conta()).situation).toBe('upcoming');
    expect(cell(link(), conta(), undefined, '2027-03-11').situation).toBe('late');
    expect(cell(link(), conta({ amount: 90 }), undefined, '2027-03-11')).toMatchObject({ situation: 'altered', overdue: true });
    expect(cell(link(), conta({ status: 'PAID', amount: 40 }))).toMatchObject({ situation: 'paid', maybePartial: true });
    expect(cell(link({ transactionId: null })).situation).toBe('deleted');
  });

  it('mês sem conta: só dá para criar até o mês atual', () => {
    expect(cell()).toMatchObject({ situation: 'not_generated', canCreate: true, dueDate: '2027-03-10' });
    expect(cell(undefined, undefined, '2028-01-01')).toMatchObject({ situation: 'not_generated', canCreate: false });
    expect(cell(undefined, undefined, '2026-12-01').situation).toBe('outside');
  });

  it('regras do ano: vigentes e as que vão começar; cancelada sem conta some', () => {
    const rules = [regra({ id: 'a' }), regra({ id: 'b', startMonth: '2028-02-01' }), regra({ id: 'c', startMonth: '2027-08-01', endMonth: '2027-07-01' }), regra({ id: 'd', startMonth: '2026-01-01', endMonth: '2026-06-01' })];
    expect(rulesInYear({ rules, months: [], bills: new Map() }, 2027, '2027-06-10').map(r => r.id)).toEqual(['a', 'b']);
  });
});

describe('telas', () => {
  it('mês inicial da mudança', () => {
    expect(changeMonthOptions(regra(), undefined, '2027-10-10')).toEqual(['2027-10-01', '2027-11-01', '2027-12-01', '2028-01-01']);
    expect(changeMonthOptions(regra({ endMonth: '2027-11-01' }), undefined, '2027-10-10')).toEqual(['2027-10-01', '2027-11-01']);
    expect(changeMonthOptions(regra(), { transactionId: 't', month: '2027-05-01' }, '2027-05-10')).toEqual(['2027-05-01']);
    expect(changeMonthOptions(regra(), { transactionId: 't', month: '2027-12-01' }, '2027-12-10')).toEqual(['2027-12-01', '2028-01-01']);
    expect(changeMonthOptions(regra({ startMonth: '2028-04-01' }), undefined, '2027-10-10')).toEqual(['2028-04-01']);
  });

  it('só o que foi digitado segue para as próximas', () => {
    const aberta = { description: 'Aluguel', category: 'Fixas', amount: 100, dueDate: '2027-02-28' } as Transaction;
    expect(typedFields({ ...aberta }, aberta)).toEqual({});
    expect(typedFields({ ...aberta, amount: 120, dueDate: '2027-02-15' }, aberta)).toEqual({ amount: 120, dueDay: 15 });
  });

  it('conta parecida: mesma descrição sem acento, ou mesma categoria e valor', () => {
    const t = { id: '1', type: 'EXPENSE', description: 'Água (2/3)', category: 'Fixas', amount: 80, dueDate: '2027-03-05' } as Transaction;
    const busca = (d: { description: string; category: string; amount: number }, month = '2027-03-01') => findSimilarBill([t], d, month)?.id;
    expect(busca({ description: 'agua', category: '', amount: 1 })).toBe('1');
    expect(busca({ description: 'Conta', category: 'Fixas', amount: 80 })).toBe('1');
    expect(busca({ description: 'Conta', category: 'Fixas', amount: 81 })).toBeUndefined();
    expect(busca({ description: 'agua', category: '', amount: 1 }, '2027-04-01')).toBeUndefined();
  });
});

describe('carga dos lançamentos', () => {
  /** Banco falso com o teto de 1.000 linhas por resposta. */
  const banco = (rows: { id: string; status: string | null; due_date: string }[]) => ({
    from: () => {
      let list = [...rows];
      let max = 1000;
      let from = 0;
      const q: any = {
        select: () => q,
        or: () => { list = list.filter(r => r.status === null || r.status.toLowerCase() !== 'paid'); return q; },
        ilike: () => { list = list.filter(r => r.status?.toLowerCase() === 'paid'); return q; },
        order: (col: 'id' | 'due_date', o?: { ascending: boolean }) => { if (col === 'due_date' || !o) list = [...list].sort((a, b) => (o ? b.due_date.localeCompare(a.due_date) || a.id.localeCompare(b.id) : col === 'id' && !q.byDate ? a.id.localeCompare(b.id) : 0)); if (o) q.byDate = true; return q; },
        gt: (_c: string, v: string) => { list = list.filter(r => r.id > v); return q; },
        limit: (n: number) => { max = Math.min(n, 1000); return q; },
        range: (a: number, b: number) => { from = a; max = Math.min(b - a + 1, 1000); return q; },
        then: (ok: (r: unknown) => unknown) => Promise.resolve({ data: list.slice(from, from + max), error: null }).then(ok),
      };
      return q;
    },
  }) as never;
  const linhas = (n: number, status: string | null, prefix: string) => Array.from({ length: n }, (_, i) => ({ id: `${prefix}${String(i).padStart(5, '0')}`, status, due_date: `2027-01-${String((i % 28) + 1).padStart(2, '0')}` }));

  it('traz todas as em aberto, mesmo acima de 2.000, sem repetir', async () => {
    const rows = await loadOpenTransactions(banco([...linhas(2300, 'PENDING', 'a'), ...linhas(5, null, 'n'), ...linhas(50, 'paid', 'p')]));
    expect(rows).toHaveLength(2305);
    expect(new Set(rows.map(r => r.id)).size).toBe(2305);
  });

  it('as pagas param no limite de carga', async () => {
    expect(await loadPaidTransactions(banco([...linhas(2300, 'PAID', 'p'), ...linhas(10, 'LATE', 'a')]))).toHaveLength(2000);
  });

  it('conta paga entre as duas leituras fica como paga; metade que falhou mantém a tela', () => {
    const t = (id: string, status: string) => ({ id, status, date: '2027-01-01' });
    expect(mergeTransactionHalves([t('1', 'PENDING'), t('2', 'LATE')], [t('1', 'PAID')], [])).toEqual([t('2', 'LATE'), t('1', 'PAID')]);
    expect(mergeTransactionHalves(null, [t('1', 'PAID')], [t('1', 'PENDING'), t('3', 'PENDING')])).toEqual([t('3', 'PENDING'), t('1', 'PAID')]);
    expect(mergeTransactionHalves([t('2', 'PENDING')], null, [t('9', 'PAID')])).toEqual([t('2', 'PENDING'), t('9', 'PAID')]);
  });
});

describe('avisos em rajada', () => {
  it('24 avisos viram uma recarga; aviso durante a recarga vira mais uma', async () => {
    vi.useFakeTimers();
    let solta = () => {};
    const run = vi.fn(() => new Promise<void>(ok => { solta = ok; }));
    const c = createCoalescer(run);
    for (let i = 0; i < 24; i++) c.trigger();
    await vi.advanceTimersByTimeAsync(400);
    expect(run).toHaveBeenCalledTimes(1);
    c.trigger();
    c.trigger();
    solta();
    await vi.advanceTimersByTimeAsync(400);
    expect(run).toHaveBeenCalledTimes(2);
  });

  it('avisos sem parar não adiam além de 2 segundos, e parar cancela', async () => {
    vi.useFakeTimers();
    const run = vi.fn();
    const c = createCoalescer(run);
    for (let i = 0; i < 20; i++) { c.trigger(); await vi.advanceTimersByTimeAsync(110); }
    expect(run).toHaveBeenCalledTimes(1);
    c.stop();
    await vi.advanceTimersByTimeAsync(5000);
    expect(run).toHaveBeenCalledTimes(1);
  });
});
