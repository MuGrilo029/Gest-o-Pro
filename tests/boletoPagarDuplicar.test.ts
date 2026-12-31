// @vitest-environment jsdom
// Usa a store de verdade com um banco falso em memória: baixa e cópia de boleto.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React from 'react';
import { act, cleanup, render, waitFor } from '@testing-library/react';

type Row = Record<string, any>;
const db = vi.hoisted(() => ({
  rows: [] as any[],
  // 'transactions.update' → uma falha por chamada, na ordem ('ok' = passa). '*' no fim repete para sempre.
  // error: recusa do banco | blocked: zero linhas (RLS) | throws/offline: não chegou | lost: gravou e a resposta se perdeu
  // http500/http504: resposta de erro sem código, sem gravar
  fail: {} as Record<string, ('ok' | 'error' | 'blocked' | 'throws' | 'offline' | 'lost' | 'http500' | 'http504' | 'semColuna' | '*')[]>,
  // Outro aparelho age logo antes desta operação (uma vez).
  before: {} as Record<string, (payload?: any) => void | Promise<void>>,
  calls: [] as string[],
  // Banco sem a migração 098: recusa qualquer gravação que cite payment_notes ('PGRST204' ou '42703').
  semObs: '' as '' | 'PGRST204' | '42703',
  removed: [] as string[],
}));

vi.mock('../lib/supabase', () => {
  const query = (table: string) => {
    let op = 'select', payload: any, single = false, paid: boolean | null = null;
    const filters: [string, any][] = [];
    const exec = async () => {
      if (table !== 'transactions') return { data: single ? null : [], error: null };
      const key = `transactions.${op}`;
      if (op !== 'select') db.calls.push(key);
      const other = db.before[key];
      delete db.before[key];
      await other?.(payload);
      const queue = db.fail[key] ?? [];
      const mode = queue[1] === '*' ? queue[0] : queue.shift();
      const semRede = { data: null, error: { code: '', message: 'TypeError: Failed to fetch' }, status: 0 };
      if (mode === 'throws') throw new TypeError('Failed to fetch');
      if (mode === 'offline') return semRede;
      if (mode === 'error') return { data: null, error: { code: '42501', message: 'recusado' }, status: 403 };
      if (mode === 'semColuna') return { data: null, error: { code: 'PGRST204', message: "Could not find the 'account_type' column" }, status: 400 };
      if (db.semObs && op !== 'select' && [payload].flat().some((p: Row) => p && 'payment_notes' in p)) return { data: null, error: { code: db.semObs, message: "Could not find the 'payment_notes' column" }, status: 400 };
      if (mode === 'http500' || mode === 'http504') return { data: null, error: { message: 'falha' }, status: Number(mode.slice(4)) };
      if (mode === 'blocked') return { data: [], error: null };
      const hit = (r: Row) => filters.every(([k, v]) => r[k] === v) && (paid === null || (String(r.status ?? '').toLowerCase() === 'paid') === paid);
      if (op === 'insert' && db.rows.some(r => [payload].flat().some((p: Row) => p.id === r.id))) return { data: null, error: { code: '23505', message: 'duplicate key' }, status: 409 };
      if (op === 'insert') db.rows.push(...(Array.isArray(payload) ? payload : [payload]).map((r: Row) => ({ ...r })));
      const found = db.rows.filter(hit);
      if (op === 'update') found.forEach(r => Object.assign(r, payload));
      if (op === 'delete') db.rows = db.rows.filter(r => !hit(r));
      if (mode === 'lost') return semRede;
      return { data: op === 'insert' ? null : found.map(r => ({ ...r })), error: null };
    };
    const q: any = {
      select: () => q, order: () => q, limit: () => q, range: () => q,
      // Só a consulta das pagas usa ilike, e a paginação (gt) não passa da primeira página nestes testes.
      ilike: (k: string, v: string) => { if (k !== 'status' || v !== 'paid') throw new Error(`filtro sem dublê: ${k} ${v}`); paid = true; return q; },
      single: () => { single = true; return q; },
      insert: (p: any) => { op = 'insert'; payload = p; return q; },
      update: (p: any) => { op = 'update'; payload = p; return q; },
      delete: () => { op = 'delete'; return q; },
      eq: (k: string, v: any) => { filters.push([k, v]); return q; },
      or: (f: string) => {
        if (!['status.is.null,status.not.ilike.paid', 'status.ilike.paid'].includes(f)) throw new Error(`filtro sem dublê: ${f}`);
        paid = f === 'status.ilike.paid';
        return q;
      },
      then: (ok: any, ko: any) => exec().then(ok, ko),
    };
    return q;
  };
  const channel: any = { on: () => channel, subscribe: () => channel };
  const storage = { from: () => ({ remove: async (p: string[]) => { db.removed.push(...p); return { error: null }; } }) };
  return { supabase: { from: query, storage, channel: () => channel, removeChannel: () => {} } };
});
const loja = { id: 'loja-1' };
vi.mock('../contexts/StoreContext', () => ({
  useStore: () => ({ activeStore: loja, status: 'ready', role: 'OWNER', isManager: true, isPlatformAdmin: false, isModuleEnabled: () => true }),
}));

import { AppProvider, useAppStore } from '../store';
import { BOLETO_INTERVAL_DAYS, addDaysISO, duplicateBoletoDraft } from '../lib/boletoActions';
import { getToasts, removeToast } from '../lib/toasts';
import type { Transaction } from '../types';

let store: ReturnType<typeof useAppStore>;
const Probe = () => { store = useAppStore(); return null; };

const boleto = (over: Row = {}): Row => ({
  id: 'b1', description: 'Tecido', amount: 100, type: 'EXPENSE', category: 'Insumos', date: '2026-03-01', due_date: '2026-03-20',
  status: 'PENDING', supplier_id: 'f1', has_boleto: true, attachment_url: 'loja-1/a.pdf', account_type: 'VARIABLE',
  installments_total: 1, current_installment: 1, payment_method: 'BOLETO', sale_id: null, ...over,
});
const agora = (iso: string) => vi.setSystemTime(new Date(iso));
const abrir = async (...rows: Row[]) => {
  db.rows = rows;
  render(React.createElement(React.StrictMode, null, React.createElement(AppProvider, null, React.createElement(Probe))));
  await waitFor(() => { expect(store.isInitialized).toBe(true); expect(store.transactions).toHaveLength(rows.length); });
};
const pagar = async (valor: number, id = 'b1') => {
  let ok: boolean | undefined;
  await act(async () => { ok = await store.payBoleto(id, valor, 'PIX', 'obs'); });
  return ok;
};
const erros = () => getToasts().filter(t => t.type === 'error').map(t => t.message);
const linha = (id: string) => db.rows.find(r => r.id === id)!;
const naTela = (id: string) => store.transactions.find(t => t.id === id)!;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  agora('2026-03-10T15:00:00Z');
  db.fail = {}; db.before = {}; db.calls = []; db.removed = []; db.semObs = '';
  getToasts().forEach(t => removeToast(t.id));
  for (const m of ['error', 'log', 'warn'] as const) vi.spyOn(console, m).mockImplementation(() => {});
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); });

describe('payBoleto', () => {
  it.each([
    ['antes do vencimento', '2026-03-10T15:00:00Z', '2026-03-10'],
    ['no dia', '2026-03-20T15:00:00Z', '2026-03-20'],
    ['depois do vencimento', '2026-04-05T15:00:00Z', '2026-04-05'],
    ['23h59 em Brasília (UTC já virou)', '2026-04-01T02:59:00Z', '2026-03-31'],
    ['00h01 em Brasília', '2026-04-01T03:01:00Z', '2026-04-01'],
  ])('total %s grava a data do clique', async (_n, clique, dia) => {
    agora(clique);
    await abrir(boleto());
    expect(await pagar(100)).toBe(true);
    expect(db.rows).toHaveLength(1);
    expect(db.rows[0]).toMatchObject({ status: 'PAID', due_date: dia, payment_method: 'PIX', amount: 100 });
    expect(store.transactions[0]).toMatchObject({ status: 'PAID', dueDate: dia, paymentMethod: 'PIX' });
  });

  it('usa o dia do clique, não o da abertura da tela', async () => {
    await abrir(boleto());
    agora('2026-03-11T15:00:00Z');
    await pagar(100);
    expect(db.rows[0].due_date).toBe('2026-03-11');
  });

  it('parcial: parte paga hoje, saldo no vencimento original', async () => {
    await abrir(boleto({ amount: 33.33 }));
    expect(await pagar(10)).toBe(true);
    const [saldo, paga] = db.rows;
    expect(saldo).toMatchObject({ id: 'b1', amount: 23.33, due_date: '2026-03-20', status: 'PENDING' });
    expect(paga).toMatchObject({ amount: 10, due_date: '2026-03-10', status: 'PAID', supplier_id: 'f1', attachment_url: 'loja-1/a.pdf' });
    expect(store.transactions.map(t => [t.amount, t.dueDate, t.status])).toEqual([[10, '2026-03-10', 'PAID'], [23.33, '2026-03-20', 'PENDING']]);
  });

  it.each(['error', 'blocked', 'http500'] as const)('total recusado (%s): false e continua em aberto', async modo => {
    await abrir(boleto());
    db.fail['transactions.update'] = [modo, '*'];
    expect(await pagar(100)).toBe(false);
    expect(naTela('b1')).toMatchObject({ status: 'PENDING', dueDate: '2026-03-20' });
    expect(erros()).toEqual([expect.stringContaining('continua em aberto')]);
  });

  it.each(['throws', 'offline', 'http504'] as const)('total sem rede (%s): false, em aberto na tela e pede para conferir', async modo => {
    await abrir(boleto());
    db.fail['transactions.update'] = [modo, '*'];
    expect(await pagar(100)).toBe(false);
    expect(naTela('b1')).toMatchObject({ status: 'PENDING', dueDate: '2026-03-20' });
    expect(erros()).toEqual([expect.stringContaining('Confira')]);
  });

  it('total com resposta perdida: reconhece a própria gravação', async () => {
    await abrir(boleto());
    db.fail['transactions.update'] = ['lost'];
    expect(await pagar(100)).toBe(true);
    expect(naTela('b1')).toMatchObject({ status: 'PAID', dueDate: '2026-03-10' });
    expect(erros()).toEqual([]);
  });

  it.each([
    ['insert recusado', { 'transactions.insert': ['error'] }], ['saldo recusado', { 'transactions.update': ['error'] }],
    ['saldo barrado pelo RLS', { 'transactions.update': ['blocked'] }],
    ['insert com erro 500', { 'transactions.insert': ['http500', '*'] }], ['saldo com erro 500', { 'transactions.update': ['http500', '*'] }],
  ] as const)('parcial com %s: não sobra linha paga', async (_n, fail) => {
    await abrir(boleto());
    Object.assign(db.fail, structuredClone(fail));
    expect(await pagar(40)).toBe(false);
    expect(db.rows).toEqual([boleto()]);
    expect(store.transactions).toHaveLength(1);
    expect(erros()).toEqual([expect.stringContaining('continua em aberto')]);
  });

  it.each([
    ['insert gravado', { 'transactions.insert': ['lost'] }], ['insert que não chegou', { 'transactions.insert': ['offline'] }],
    ['saldo gravado', { 'transactions.update': ['lost'] }], ['saldo que não chegou', { 'transactions.update': ['throws'] }],
  ] as const)('parcial com resposta perdida, %s: completa uma vez só', async (_n, fail) => {
    await abrir(boleto());
    Object.assign(db.fail, structuredClone(fail));
    expect(await pagar(40)).toBe(true);
    expect(db.rows.map(r => [r.amount, r.status])).toEqual([[60, 'PENDING'], [40, 'PAID']]);
    expect(store.transactions.map(t => t.amount).sort()).toEqual([40, 60]);
    expect(erros()).toEqual([]);
  });

  it('saldo reduzido sem confirmação possível: mantém a linha paga e pede para conferir', async () => {
    await abrir(boleto());
    // Gravou, a resposta se perdeu e a rede caiu: nem a repetição nem a releitura respondem.
    db.fail['transactions.update'] = ['lost', 'offline'];
    db.fail['transactions.select'] = ['ok', 'offline'];
    expect(await pagar(40)).toBe(false);
    expect(db.rows.map(r => [r.amount, r.status])).toEqual([[60, 'PENDING'], [40, 'PAID']]);
    expect(store.transactions.map(t => t.amount).sort()).toEqual([40, 60]); // recarregou
    expect(erros()).toEqual([expect.stringContaining('Confira')]);
  });

  it('sem resposta e depois erro 500: não afirma que o boleto continua em aberto', async () => {
    await abrir(boleto());
    db.fail['transactions.update'] = ['offline', 'http500'];
    expect(await pagar(100)).toBe(false);
    expect(erros()).toEqual([expect.stringContaining('Confira')]);
  });

  it.each(['error', 'blocked', 'offline'] as const)('desfazer que falha (%s): recarrega e não diz que nada foi pago', async modo => {
    await abrir(boleto());
    db.fail['transactions.update'] = ['error'];
    db.fail['transactions.delete'] = [modo];
    expect(await pagar(40)).toBe(false);
    expect(db.rows).toHaveLength(2);
    expect(store.transactions.map(t => t.amount).sort()).toEqual([100, 40]);
    expect(erros()).toEqual([expect.stringContaining('parte dele pode ter sido gravada')]);
  });

  it.each([100, 40])('tela desatualizada: outro aparelho já pagou, baixa de %s é recusada', async valor => {
    await abrir(boleto());
    Object.assign(linha('b1'), { status: 'PAID', due_date: '2026-03-05', payment_method: 'DINHEIRO' });
    expect(await pagar(valor)).toBe(false);
    expect(db.rows).toHaveLength(1);
    expect(linha('b1')).toMatchObject({ amount: 100, due_date: '2026-03-05', payment_method: 'DINHEIRO' });
    expect(naTela('b1')).toMatchObject({ status: 'PAID', dueDate: '2026-03-05' });
    expect(erros()).toEqual([expect.stringContaining('mudou')]);
  });

  it.each([100, 40])('outro aparelho paga uma parte durante a baixa de %s: a mudança dele fica', async valor => {
    await abrir(boleto());
    db.before['transactions.update'] = () => { linha('b1').amount = 70; db.rows.push(boleto({ id: 'outro', amount: 30, status: 'PAID' })); };
    expect(await pagar(valor)).toBe(false);
    expect(db.rows.map(r => [r.id, r.amount, r.status])).toEqual([['b1', 70, 'PENDING'], ['outro', 30, 'PAID']]);
    expect(naTela('b1').amount).toBe(70);
    expect(erros()).toEqual([expect.stringContaining('mudou')]);
  });

  it('delete e releitura sem resposta: a linha paga não conta como apagada', async () => {
    await abrir(boleto());
    db.fail['transactions.update'] = ['error'];
    db.fail['transactions.delete'] = ['offline'];
    db.fail['transactions.select'] = ['ok', 'offline'];
    expect(await pagar(40)).toBe(false);
    expect(db.rows.map(r => [r.amount, r.status])).toEqual([[100, 'PENDING'], [40, 'PAID']]);
    expect(erros()).toEqual([expect.stringContaining('parte dele pode ter sido gravada')]);
  });

  it('recarga que já trouxe a linha paga: ela não duplica na tela', async () => {
    await abrir(boleto());
    let trazidas = 0;
    db.before['transactions.update'] = async () => {
      await store.refreshData(true); // entra na fila de estado antes da atualização da baixa
      trazidas = db.rows.length;
    };
    expect(await pagar(40)).toBe(true);
    expect(trazidas).toBe(2);
    expect(store.transactions.map(t => t.amount)).toEqual([40, 60]);
  });

  it('valor acima do saldo é recusado sem gravar', async () => {
    await abrir(boleto());
    expect(await pagar(150)).toBe(false);
    expect(db.calls).toEqual([]);
    expect(erros()).toEqual([expect.stringMatching(/passa do saldo.*100,00/)]);
  });

  it('clique duplo paga uma vez só', async () => {
    await abrir(boleto());
    let r: boolean[] = [];
    await act(async () => { r = await Promise.all([store.payBoleto('b1', 40, 'PIX'), store.payBoleto('b1', 40, 'PIX')]); });
    expect(r).toEqual([true, false]);
    expect(db.rows.map(x => x.amount)).toEqual([60, 40]);
  });

  it('recusa valor inválido, boleto pago e conta que não é boleto', async () => {
    await abrir(boleto(), boleto({ id: 'pago', status: 'PAID' }), boleto({ id: 'luz', has_boleto: false }), boleto({ id: 'rec', type: 'INCOME' }));
    for (const [v, id] of [[0, 'b1'], [NaN, 'b1'], [100, 'pago'], [100, 'luz'], [100, 'rec'], [100, 'nada']] as const) expect(await pagar(v, id)).toBe(false);
    expect(db.calls).toEqual([]);
  });
});

describe('outros caminhos de baixa', () => {
  it('splitTransactionPayment e updateTransaction em boleto ignoram a data informada', async () => {
    await abrir(boleto(), boleto({ id: 'b2' }));
    await act(async () => { await store.splitTransactionPayment('b1', 100, 'PIX', '', '2026-01-01'); });
    await act(async () => { await store.updateTransaction({ ...store.transactions.find(t => t.id === 'b2')!, status: 'PAID' }); });
    expect(db.rows.map(r => [r.status, r.due_date])).toEqual([['PAID', '2026-03-10'], ['PAID', '2026-03-10']]);
  });

  it('updateTransaction em boleto atrasado também grava a data do clique', async () => {
    await abrir(boleto({ due_date: '2026-03-01' }));
    expect(naTela('b1').status).toBe('LATE');
    await act(async () => { await store.updateTransaction({ ...naTela('b1'), status: 'PAID' }); });
    expect(linha('b1')).toMatchObject({ status: 'PAID', due_date: '2026-03-10' });
    expect(naTela('b1')).toMatchObject({ status: 'PAID', dueDate: '2026-03-10' });
  });

  it.each(['error', 'blocked', 'offline'] as const)('updateTransaction que falha (%s) não deixa a tela como paga', async modo => {
    await abrir(boleto());
    db.fail['transactions.update'] = [modo, '*'];
    await act(async () => { await store.updateTransaction({ ...naTela('b1'), status: 'PAID' }); });
    expect(naTela('b1')).toMatchObject({ status: 'PENDING', dueDate: '2026-03-20' });
    expect(erros()).toHaveLength(1);
  });

  it('updateTransaction não troca a data de quem já foi pago em outro aparelho', async () => {
    await abrir(boleto());
    Object.assign(linha('b1'), { status: 'PAID', due_date: '2026-03-05' });
    await act(async () => { await store.updateTransaction({ ...naTela('b1'), status: 'PAID' }); });
    expect(linha('b1').due_date).toBe('2026-03-05');
    expect(naTela('b1').dueDate).toBe('2026-03-05');
  });

  it('editar boleto já pago não muda a data', async () => {
    await abrir(boleto({ status: 'PAID', due_date: '2026-02-02' }));
    await act(async () => { await store.updateTransaction({ ...store.transactions[0], description: 'Novo' }); });
    expect(db.rows[0]).toMatchObject({ description: 'Novo', due_date: '2026-02-02' });
  });

  it.each([['conta comum', { has_boleto: false }], ['recebimento', { type: 'INCOME' }]])('%s não muda de comportamento', async (_n, over) => {
    await abrir(boleto(over), boleto({ id: 'b2', ...over }), boleto({ id: 'b3', ...over }));
    await act(async () => { await store.splitTransactionPayment('b1', 100, 'PIX', '', '2026-03-05'); });
    await act(async () => { await store.updateTransaction({ ...store.transactions.find(t => t.id === 'b2')!, status: 'PAID' }); });
    await act(async () => { await store.splitTransactionPayment('b3', 40, 'PIX', '', '2026-03-05'); });
    expect(db.rows.map(r => [r.amount, r.status, r.due_date])).toEqual([
      [100, 'PAID', '2026-03-20'], [100, 'PAID', '2026-03-20'], [60, 'PENDING', '2026-03-20'], [40, 'PAID', '2026-03-05'],
    ]);
  });
});

describe('updateTransaction com o que o formulário mostrou', () => {
  type Esperado = Pick<Transaction, 'amount' | 'status'>;
  const salvar = async (t: Transaction, esperado?: Esperado) => {
    let ok: boolean | undefined;
    await act(async () => { ok = await store.updateTransaction(t, esperado); });
    return ok;
  };
  const quita = () => { Object.assign(linha('b1'), { status: 'PAID', due_date: '2026-03-05' }); };
  const pagaParte = () => { linha('b1').amount = 60; db.rows.push(boleto({ id: 'outro', amount: 40, status: 'PAID' })); };

  describe.each([['tela antiga', false], ['tela já recarregada', true]] as const)('%s', (_n, recarregada) => {
    it.each([['quita os 100', quita], ['paga 40', pagaParte]] as const)('outro aparelho %s e aqui se salva só a descrição: nada é desfeito', async (_m, outro) => {
      await abrir(boleto());
      const aberto = naTela('b1');
      outro();
      const banco = structuredClone(db.rows);
      if (recarregada) await act(async () => { await store.refreshData(true); });
      expect(await salvar({ ...aberto, description: 'Novo' }, aberto)).toBe(false);
      expect(db.rows).toEqual(banco);
      expect(naTela('b1')).toMatchObject({ amount: banco[0].amount, status: banco[0].status, dueDate: banco[0].due_date, description: 'Tecido' });
      expect(erros()).toEqual([expect.stringContaining('mudou')]);
    });

    it.each([['quita os 100', quita], ['paga 40', pagaParte]] as const)('outro aparelho %s e aqui se marca como pago: a baixa é recusada', async (_m, outro) => {
      await abrir(boleto());
      const aberto = naTela('b1');
      outro();
      const banco = structuredClone(db.rows);
      if (recarregada) await act(async () => { await store.refreshData(true); });
      expect(await salvar({ ...aberto, status: 'PAID' }, aberto)).toBe(false);
      expect(db.rows).toEqual(banco);
      expect(erros()).toEqual([expect.stringContaining('mudou')]);
    });
  });

  it('formulário aberto como pago não refaz a baixa de quem foi reaberto em outro aparelho', async () => {
    await abrir(boleto({ status: 'PAID' }));
    const aberto = naTela('b1');
    linha('b1').status = 'PENDING';
    await act(async () => { await store.refreshData(true); });
    expect(await salvar({ ...aberto, description: 'Novo' }, aberto)).toBe(false);
    expect(linha('b1')).toMatchObject({ status: 'PENDING', description: 'Tecido', due_date: '2026-03-20' });
  });

  it.each([
    ['em aberto', {}], ['atrasado só na tela', { due_date: '2026-03-01' }], ['pago', { status: 'PAID' }],
    ['pago em minúsculo', { status: 'paid' }], ['sem status', { status: null }],
  ] as [string, Row][])('sem mudança de fora, %s: grava valor e descrição e devolve true', async (_n, over) => {
    await abrir(boleto(over));
    const aberto = naTela('b1');
    expect(await salvar({ ...aberto, description: 'Novo', amount: 80 }, aberto)).toBe(true);
    expect(linha('b1')).toMatchObject({ description: 'Novo', amount: 80 });
    expect(naTela('b1')).toMatchObject({ description: 'Novo', amount: 80, status: aberto.status });
    expect(erros()).toEqual([]);
  });

  it('mudar o valor e marcar como pago: exige o valor da abertura e grava o do formulário', async () => {
    await abrir(boleto());
    const aberto = naTela('b1');
    expect(await salvar({ ...aberto, amount: 105, status: 'PAID' }, aberto)).toBe(true);
    expect(linha('b1')).toMatchObject({ amount: 105, status: 'PAID', due_date: '2026-03-10' });
  });

  describe.each([['com expected', true], ['sem expected', false]] as const)('retorno %s', (_n, com) => {
    const editar = () => { const t = naTela('b1'); return salvar({ ...t, description: 'Novo', amount: 80 }, com ? t : undefined); };

    it.each([
      ['error', 'Erro ao atualizar'], ['blocked', 'Erro ao atualizar'], ['http500', 'Erro ao atualizar'],
      ['offline', 'Não foi possível confirmar'], ['throws', 'Não foi possível confirmar'],
    ] as const)('falha (%s): false, um aviso e a tela como no banco', async (modo, aviso) => {
      await abrir(boleto());
      const antes = store.transactions;
      db.fail['transactions.update'] = [modo, '*'];
      expect(await editar()).toBe(false);
      expect(store.transactions).toEqual(antes);
      expect(erros()).toEqual([expect.stringContaining(aviso)]);
    });

    it('sem rede também para recarregar: a tela não mostra o que não foi gravado', async () => {
      await abrir(boleto());
      db.fail['transactions.update'] = ['offline', '*'];
      db.fail['transactions.select'] = ['offline', '*'];
      expect(await editar()).toBe(false);
      expect(naTela('b1')).toMatchObject({ description: 'Tecido', amount: 100 });
    });

    it('gravou e a resposta se perdeu: true', async () => {
      await abrir(boleto());
      db.fail['transactions.update'] = ['lost'];
      expect(await editar()).toBe(true);
      expect(naTela('b1')).toMatchObject({ description: 'Novo', amount: 80 });
      expect(erros()).toEqual([]);
    });

    it('lançamento apagado em outro aparelho: false e sai da tela', async () => {
      await abrir(boleto());
      db.before['transactions.update'] = () => { db.rows = []; };
      expect(await editar()).toBe(false);
      expect(store.transactions).toEqual([]);
      expect(erros()).toEqual([expect.stringContaining('mudou')]);
    });

    it.each([['ok', true], ['error', false]] as const)('banco sem account_type, segunda gravação %s: devolve %s', async (modo, esperado) => {
      await abrir(boleto());
      db.fail['transactions.update'] = ['semColuna', modo];
      expect(await editar()).toBe(esperado);
      expect(naTela('b1').amount).toBe(esperado ? 80 : 100);
      expect(erros()).toHaveLength(esperado ? 0 : 1);
    });
  });

  it('banco sem account_type: a segunda gravação também exige o que o formulário mostrou', async () => {
    await abrir(boleto());
    const aberto = naTela('b1');
    quita();
    db.fail['transactions.update'] = ['semColuna'];
    expect(await salvar({ ...aberto, description: 'Novo' }, aberto)).toBe(false);
    expect(linha('b1')).toMatchObject({ status: 'PAID', due_date: '2026-03-05', description: 'Tecido' });
  });

  it('sem expected e sem resposta: não repete a gravação por cima de outro aparelho', async () => {
    await abrir(boleto());
    db.fail['transactions.update'] = ['offline'];
    expect(await salvar({ ...naTela('b1'), description: 'Novo' })).toBe(false);
    expect(db.calls).toEqual(['transactions.update']);
  });

  it('resposta perdida em que só a categoria mudou: não afirma que gravou', async () => {
    await abrir(boleto());
    db.fail['transactions.update'] = ['offline', '*'];
    const t = naTela('b1');
    expect(await salvar({ ...t, category: 'Outra' }, t)).toBe(false);
  });

  it.each([[true, 'ok'], [false, 'error']] as const)('baixa pelo formulário devolve %s', async (esperado, modo) => {
    await abrir(boleto());
    db.fail['transactions.update'] = [modo];
    const t = naTela('b1');
    expect(await salvar({ ...t, status: 'PAID' }, t)).toBe(esperado);
  });
});

describe('addTransaction diz se gravou', () => {
  const novo = { description: 'Novo', amount: 50, type: 'EXPENSE', category: 'Geral', date: '2026-03-10', dueDate: '2026-04-09', status: 'PENDING', hasBoleto: true };
  const casos = [
    ['um lançamento', { ...novo, id: '00000000-0000-4000-8000-000000000001', accountType: 'VARIABLE' }, 1],
    ['série de 3 parcelas', { ...novo, id: '00000000-0000-4000-8000-000000000001', accountType: 'FIXED', installmentsTotal: 3 }, 3],
  ] as [string, unknown, number][];
  const salvar = async (t: unknown) => {
    let ok: boolean | undefined;
    await act(async () => { ok = await store.addTransaction(t as Transaction); });
    return ok;
  };
  const sucessos = () => getToasts().filter(t => t.type === 'success');

  describe.each(casos)('%s', (_n, t, linhas) => {
    it('gravado: true, na tela e no banco', async () => {
      await abrir(boleto());
      expect(await salvar(t)).toBe(true);
      expect(db.rows).toHaveLength(1 + linhas);
      expect(store.transactions).toHaveLength(1 + linhas);
      expect(erros()).toEqual([]);
    });

    it.each([['error', 'Erro ao salvar'], ['http500', 'Erro ao salvar'], ['offline', 'Confira a lista'], ['throws', 'Confira a lista']] as const)(
      'INSERT que falha (%s): false, um aviso e a lista volta ao que era', async (modo, aviso) => {
        await abrir(boleto());
        const antes = store.transactions;
        db.fail['transactions.insert'] = [modo, '*'];
        expect(await salvar(t)).toBe(false);
        expect(store.transactions).toEqual(antes);
        expect(db.rows).toEqual([boleto()]);
        expect(erros()).toEqual([expect.stringContaining(aviso)]);
        expect(sucessos()).toEqual([]);
      });

    it('sem rede também para recarregar: ainda assim sai da tela', async () => {
      await abrir(boleto());
      db.fail['transactions.insert'] = ['offline', '*'];
      db.fail['transactions.select'] = ['offline', '*'];
      expect(await salvar(t)).toBe(false);
      expect(store.transactions.map(x => x.id)).toEqual(['b1']);
    });

    it('gravou e a resposta se perdeu: true, sem duplicar', async () => {
      await abrir(boleto());
      db.fail['transactions.insert'] = ['lost'];
      expect(await salvar(t)).toBe(true);
      expect(db.rows).toHaveLength(1 + linhas);
      expect(erros()).toEqual([]);
    });

    it('gravou e nada confirma: false, mas a recarga mostra o que está no banco', async () => {
      await abrir(boleto());
      db.fail['transactions.insert'] = ['lost', 'offline'];
      expect(await salvar(t)).toBe(false);
      expect(store.transactions).toHaveLength(1 + linhas);
      expect(erros()).toEqual([expect.stringContaining('Confira a lista')]);
    });
  });

  it.each([['ok', true], ['error', false]] as const)('banco sem account_type, segunda gravação %s: devolve %s', async (modo, esperado) => {
    await abrir(boleto());
    db.fail['transactions.insert'] = ['semColuna', modo];
    expect(await salvar(casos[0][1])).toBe(esperado);
    expect(store.transactions).toHaveLength(esperado ? 2 : 1);
    expect(erros()).toHaveLength(esperado ? 0 : 1);
  });
});

describe('duplicar', () => {
  it.each([
    ['2026-03-10', '2026-04-09'], ['2026-01-31', '2026-03-02'], ['2028-01-31', '2028-03-01'], ['2028-02-01', '2028-03-02'],
    ['2026-12-15', '2027-01-14'], ['2026-03-10T23:30:00-03:00', '2026-04-09'], ['2026-03-10 00:00:00', '2026-04-09'],
  ])('%s + 30 dias = %s', (de, para) => expect(addDaysISO(de, BOLETO_INTERVAL_DAYS)).toBe(para));

  it('boleto pago vira rascunho PENDING com os dados copiados, e salvar grava todos', async () => {
    await abrir(boleto({ status: 'PAID', sale_id: 'v1' }));
    const draft = duplicateBoletoDraft(store.transactions[0]);
    expect(draft).not.toHaveProperty('id');
    expect(draft).not.toHaveProperty('saleId');
    expect(draft).toMatchObject({ status: 'PENDING', date: '2026-03-10', dueDate: '2026-04-19' });
    await act(async () => { await store.addTransaction({ ...draft, id: 'b2' } as Transaction); });
    const { current_installment: _c, ...original } = boleto();
    expect(db.rows[1]).toMatchObject({ ...original, id: 'b2', status: 'PENDING', date: '2026-03-10', due_date: '2026-04-19' });
    expect(db.rows[0].status).toBe('PAID');
  });

  it('cópia de uma parcela fixa cria um boleto só; série nova continua criando todas', async () => {
    await abrir(boleto({ account_type: 'FIXED', installments_total: 3, current_installment: 2 }));
    const draft = duplicateBoletoDraft(store.transactions[0]);
    expect(draft).toMatchObject({ installmentsTotal: 3, currentInstallment: 2 });
    await act(async () => { await store.addTransaction({ ...draft, id: 'b2' } as Transaction); });
    expect(db.rows).toHaveLength(2);
    expect(db.rows[1]).toMatchObject({ installments_total: 3, current_installment: 2 });
    const { currentInstallment: _c, ...nova } = draft;
    await act(async () => { await store.addTransaction({ ...nova, id: 'b3' } as Transaction); });
    expect(db.rows).toHaveLength(5);
  });

  it.each([
    ['Sofá (2/5)', 2, 5, 'Sofá'],
    ['Sofá (azul) (2/5)', 2, 5, 'Sofá (azul)'],
    ['Sofá (2/5) (2/5)', 2, 5, 'Sofá (2/5)'],
    ['Sofá (azul)', 2, 5, 'Sofá (azul)'],
    ['Sofá (2/5) azul', 2, 5, 'Sofá (2/5) azul'],
    ['Sofá (3/5)', 2, 5, 'Sofá (3/5)'],
    ['Sofá (2/6)', 2, 5, 'Sofá (2/6)'],
    ['Sofá (2/5)', undefined, undefined, 'Sofá (2/5)'],
    ['Sofá (2/5)', undefined, 5, 'Sofá (2/5)'],
    ['Sofá (1/1)', 1, 1, 'Sofá (1/1)'],
  ])('cópia de "%s" (parcela %s de %s) fica "%s"', (description, currentInstallment, installmentsTotal, esperado) => {
    const original = { description, currentInstallment, installmentsTotal, dueDate: '2026-03-10' } as Transaction;
    expect(duplicateBoletoDraft(original).description).toBe(esperado);
    expect(original.description).toBe(description);
  });

  it('trocar o anexo consulta o banco antes de apagar o arquivo antigo', async () => {
    await abrir(boleto());
    db.rows.push(boleto({ id: 'fora-da-tela' }));
    const trocar = (attachmentUrl: string) => act(async () => { await store.updateTransaction({ ...naTela('b1'), attachmentUrl }); });
    await trocar('loja-1/b.pdf');
    expect(db.removed).toEqual([]);
    await trocar('loja-1/c.pdf');
    expect(db.removed).toEqual(['loja-1/b.pdf']);
  });

  it.each(['error', 'offline', 'throws'] as const)('consulta de uso que falha (%s) não apaga o arquivo', async modo => {
    await abrir(boleto());
    db.fail['transactions.select'] = [modo];
    await act(async () => { await store.deleteTransaction('b1'); });
    expect(db.rows).toEqual([]);
    expect(db.removed).toEqual([]);
  });

  it('anexo compartilhado só sai com o último lançamento, mesmo se a cópia não está na tela', async () => {
    await abrir(boleto(), boleto({ id: 'b2' }));
    db.rows.push(boleto({ id: 'fora-da-tela' }));
    await act(async () => { await store.deleteTransaction('b1'); });
    await act(async () => { await store.deleteTransaction('b2'); });
    expect(db.removed).toEqual([]);
    db.rows = db.rows.filter(r => r.id !== 'fora-da-tela').concat(boleto({ id: 'ultimo' }));
    await act(async () => { await store.refreshData(true); });
    await act(async () => { await store.deleteTransaction('ultimo'); });
    expect(db.removed).toEqual(['loja-1/a.pdf']);
  });
});

// Abrir a tela não cria conta: os meses das contas fixas só nascem pela regra (migração 099).
it.each([null, 0, 1])('conta fixa de mês anterior (installments_total %s) não gera cópia ao abrir', async total => {
  await abrir(boleto({ account_type: 'FIXED', due_date: '2026-02-10', installments_total: total }));
  await act(async () => { await new Promise(r => setTimeout(r, 0)); });
  expect(db.calls).toEqual([]);
});

describe('observação do pagamento', () => {
  const aviso = 'A observação não foi salva';
  // Boleto e conta comum usam o mesmo modal e a mesma gravação.
  describe.each([['boleto', {}], ['conta a pagar', { has_boleto: false }], ['conta a receber', { type: 'INCOME', has_boleto: false }]] as const)('%s', (_n, over) => {
    const baixar = async (valor: number, texto: string) => {
      let ok: boolean | undefined;
      await act(async () => { ok = await store.splitTransactionPayment('b1', valor, 'PIX', texto, '2026-03-05'); });
      return ok;
    };

    it('total: grava sem espaços nas pontas e continua lá após recarregar', async () => {
      await abrir(boleto(over));
      expect(await baixar(100, '  Pago via app ')).toBe(true);
      expect(db.rows).toHaveLength(1);
      expect(db.rows[0]).toMatchObject({ status: 'PAID', payment_notes: 'Pago via app' });
      expect(naTela('b1').paymentNotes).toBe('Pago via app');
      await act(async () => { await store.refreshData(true); });
      expect(naTela('b1').paymentNotes).toBe('Pago via app');
      expect(erros()).toEqual([]);
    });

    it.each([100, 40])('baixa de %s com texto acima do limite: corta em 500 e o pagamento passa', async valor => {
      await abrir(boleto(over));
      expect(await baixar(valor, ` ${'😀'.repeat(600)} `)).toBe(true);
      expect(db.rows.find(r => r.status === 'PAID')!.payment_notes).toBe('😀'.repeat(500));
    });

    it('duas baixas: cada parte com o seu texto e o saldo sem nenhum', async () => {
      await abrir(boleto(over));
      expect(await baixar(40, '1ª parte')).toBe(true);
      expect(linha('b1')).toMatchObject({ amount: 60, status: 'PENDING' });
      expect(linha('b1').payment_notes ?? null).toBeNull();
      expect(naTela('b1').paymentNotes).toBeUndefined();
      expect(await baixar(60, 'final')).toBe(true);
      expect(db.rows.map(r => [r.amount, r.status, r.payment_notes])).toEqual([[60, 'PAID', 'final'], [40, 'PAID', '1ª parte']]);
      expect(store.transactions.map(t => [t.amount, t.paymentNotes])).toEqual([[40, '1ª parte'], [60, 'final']]);
    });

    it('texto vazio fica nulo, inclusive no lugar de uma observação anterior', async () => {
      await abrir(boleto({ ...over, payment_notes: 'antiga' }));
      expect(await baixar(100, '   ')).toBe(true);
      expect(linha('b1').payment_notes).toBeNull();
      expect(naTela('b1').paymentNotes).toBeUndefined();
    });

    it.each([[100, 'PGRST204'], [40, 'PGRST204'], [100, '42703'], [40, '42703']] as const)('banco sem a coluna, baixa de %s (%s): paga uma vez e avisa', async (valor, codigo) => {
      await abrir(boleto(over));
      db.semObs = codigo;
      expect(await baixar(valor, 'obs')).toBe(true);
      expect(db.rows.filter(r => r.status === 'PAID').map(r => r.amount)).toEqual([valor]);
      expect(db.rows.reduce((soma, r) => soma + r.amount, 0)).toBe(100);
      expect(db.rows.some(r => 'payment_notes' in r)).toBe(false);
      expect(store.transactions.every(t => !t.paymentNotes)).toBe(true);
      expect(db.calls).toEqual(valor === 100 ? ['transactions.update', 'transactions.update'] : ['transactions.insert', 'transactions.insert', 'transactions.update']);
      expect(erros()).toEqual([expect.stringContaining(aviso)]);
    });

    it.each([100, 40])('banco sem a coluna e sem texto, baixa de %s: nem tenta gravar a observação', async valor => {
      await abrir(boleto(over));
      db.semObs = 'PGRST204';
      expect(await baixar(valor, '')).toBe(true);
      expect(db.calls).toHaveLength(valor === 100 ? 1 : 2);
      expect(erros()).toEqual([]);
    });

    it.each([[100, 'update'], [40, 'insert'], [40, 'update']] as const)('baixa de %s recusada no %s por outro motivo: não repete sem a observação e nada fica pago', async (valor, passo) => {
      await abrir(boleto(over));
      db.fail[`transactions.${passo}`] = ['error', '*'];
      expect(await baixar(valor, 'obs')).toBe(false);
      expect(db.calls.filter(c => c === `transactions.${passo}`)).toHaveLength(1);
      expect(db.rows).toEqual([boleto(over)]);
      expect(erros()).toEqual([expect.stringContaining('continua em aberto')]);
    });

    it.each([100, 40])('baixa de %s sem resposta do banco: não afirma nada e pede para conferir', async valor => {
      await abrir(boleto(over));
      db.fail[valor === 100 ? 'transactions.update' : 'transactions.insert'] = ['offline', '*'];
      expect(await baixar(valor, 'obs')).toBe(false);
      expect(db.rows).toEqual([boleto(over)]);
      expect(erros()).toEqual([expect.stringContaining('Confira')]);
    });

    it.each([[100, 'update'], [40, 'insert'], [40, 'update']] as const)('baixa de %s gravada com a resposta do %s perdida: paga uma vez, com a observação', async (valor, passo) => {
      await abrir(boleto(over));
      db.fail[`transactions.${passo}`] = ['lost'];
      expect(await baixar(valor, 'obs')).toBe(true);
      expect(db.rows.filter(r => r.status === 'PAID').map(r => [r.amount, r.payment_notes])).toEqual([[valor, 'obs']]);
      expect(erros()).toEqual([]);
    });

    it.each([100, 40])('baixa de %s: resposta perdida e depois coluna ausente não é repetida sem a observação', async valor => {
      await abrir(boleto(over));
      db.semObs = 'PGRST204';
      db.fail[valor === 100 ? 'transactions.update' : 'transactions.insert'] = ['offline'];
      expect(await baixar(valor, 'obs')).toBe(false);
      expect(db.calls).toHaveLength(2);
      expect(db.rows).toEqual([boleto(over)]);
      expect(erros()).toEqual([expect.stringContaining('Confira')]);
    });

    it('clique duplo na baixa parcial paga uma vez só', async () => {
      await abrir(boleto(over));
      let r: boolean[] = [];
      await act(async () => { r = await Promise.all([1, 2].map(() => store.splitTransactionPayment('b1', 40, 'PIX', 'obs', '2026-03-05'))); });
      expect(r).toEqual([true, false]);
      expect(db.rows.map(x => x.amount)).toEqual([60, 40]);
    });
  });

  describe.each([['boleto', {}], ['conta a pagar', { has_boleto: false }], ['conta a receber', { type: 'INCOME', has_boleto: false }]] as const)('tentar de novo a parcial sem resposta: %s', (_n, over) => {
    const baixar = async (valor: number, { metodo = 'PIX', texto = 'obs' } = {}) => {
      let ok: boolean | undefined;
      await act(async () => { ok = await store.splitTransactionPayment('b1', valor, metodo, texto, '2026-03-05'); });
      return ok;
    };
    const pagas = () => db.rows.filter(r => r.status === 'PAID').map(r => r.amount);
    // O insert grava, a resposta se perde e a segunda tentativa fica sem rede.
    const semResposta = async () => {
      await abrir(boleto(over));
      db.fail['transactions.insert'] = ['lost', 'offline'];
      expect(await baixar(40)).toBe(false);
      expect(pagas()).toEqual([40]);
      expect(linha('b1').amount).toBe(100);
    };

    it('a mesma baixa termina a anterior, sem segunda linha paga', async () => {
      await semResposta();
      expect(await baixar(40)).toBe(true);
      expect(pagas()).toEqual([40]);
      expect(linha('b1').amount).toBe(60);
      expect(store.transactions.map(t => [t.amount, t.status, t.paymentNotes])).toEqual([[40, 'PAID', 'obs'], [60, naTela('b1').status, undefined]]);
    });

    it.each([['valor', 50, {}], ['valor para o total', 100, {}], ['forma', 40, { metodo: 'DINHEIRO' }], ['observação', 40, { texto: 'outra' }]] as const)('mudou %s: não grava e manda conferir', async (_c, valor, mudou) => {
      await semResposta();
      db.calls = [];
      expect(await baixar(valor, mudou)).toBe(false);
      expect(await baixar(valor, mudou)).toBe(false);
      expect(db.calls).toEqual([]);
      expect(erros().at(-1)).toContain('R$ 40,00');
      expect(await baixar(40)).toBe(true); // com os dados originais, conclui
      expect(pagas()).toEqual([40]);
      expect(linha('b1').amount).toBe(60);
    });

    it.each([['mesmos dados', 40], ['outro valor', 30], ['o saldo todo', 60]] as const)('a primeira já tinha reduzido o saldo (%s): nada é pago e o modal fica aberto', async (_c, valor) => {
      await abrir(boleto(over));
      db.fail['transactions.update'] = ['lost', 'offline'];
      db.fail['transactions.select'] = ['ok', 'offline'];
      expect(await baixar(40)).toBe(false);
      expect(linha('b1').amount).toBe(60);
      db.calls = [];
      expect(await baixar(valor)).toBe(false);
      expect(erros().at(-1)).toMatch(/R\$ 40,00 já estava gravada/);
      expect(db.calls).toEqual([]);
      expect(pagas()).toEqual([40]);
      // Depois do aviso, uma baixa nova é possível.
      expect(await baixar(20)).toBe(true);
      expect(pagas()).toEqual([40, 20]);
      expect(linha('b1').amount).toBe(40);
    });

    it('a primeira não chegou: outra tentativa, até com outro valor, grava uma linha só', async () => {
      await abrir(boleto(over));
      db.fail['transactions.insert'] = ['offline', 'offline'];
      expect(await baixar(40)).toBe(false);
      expect(await baixar(50)).toBe(true);
      expect(pagas()).toEqual([50]);
      expect(linha('b1').amount).toBe(50);
    });

    it('a primeira chega atrasada, no meio da segunda com outro valor: não reduz o saldo pelo valor errado', async () => {
      await abrir(boleto(over));
      db.fail['transactions.insert'] = ['offline', 'offline', 'offline'];
      expect(await baixar(40)).toBe(false);
      db.before['transactions.insert'] = p => { db.rows.push({ ...p, amount: 40 }); };
      expect(await baixar(50)).toBe(false);
      expect(pagas()).toEqual([40]);
      expect(linha('b1').amount).toBe(100);
      expect(await baixar(40)).toBe(true);
      expect(pagas()).toEqual([40]);
      expect(linha('b1').amount).toBe(60);
    });

    it('a redução anterior chega no meio da retomada: a parte paga não é apagada', async () => {
      await semResposta();
      db.before['transactions.update'] = () => { linha('b1').amount = 60; };
      expect(await baixar(40)).toBe(false);
      expect(pagas()).toEqual([40]);
      expect(await baixar(40)).toBe(false); // só avisa que já estava gravada
      expect(pagas()).toEqual([40]);
      expect(linha('b1').amount).toBe(60);
    });

    it('sem conseguir conferir a anterior, não grava', async () => {
      await semResposta();
      db.calls = [];
      db.fail['transactions.select'] = ['offline', 'offline'];
      expect(await baixar(40)).toBe(false);
      expect(db.calls).toEqual([]);
    });

    const editar = async (id: string, mudou: Partial<Transaction>) => {
      let ok: boolean | undefined;
      await act(async () => { ok = await store.updateTransaction({ ...naTela(id), ...mudou }, naTela(id)); });
      return ok;
    };
    const idDaParte = () => db.rows.find(r => r.id !== 'b1')!.id;

    it.each([[''], ['obs']])('parte paga reaberta (observação "%s"): não diz que pagou e manda excluir a parte em aberto', async texto => {
      await abrir(boleto(over));
      db.fail['transactions.insert'] = ['lost', 'offline'];
      expect(await baixar(40, { texto })).toBe(false);
      expect(await editar(idDaParte(), { status: 'PENDING' })).toBe(true);
      db.calls = [];
      for (const pagar of [() => baixar(40, { texto: '' }), () => editar('b1', { status: 'PAID' })]) {
        expect(await pagar()).toBe(false);
        expect(erros().at(-1)).toMatch(/exclua o lançamento em aberto de R\$ 40,00/);
        expect(erros().at(-1)).not.toMatch(/mesmos dados/);
      }
      expect(db.calls).toEqual([]);
      expect(pagas()).toEqual([]);
      await act(async () => { await store.deleteTransaction(idDaParte()); });
      expect(await baixar(40)).toBe(true);
      expect(pagas()).toEqual([40]);
      expect(linha('b1').amount).toBe(60);
    });

    it('retomada desfeita porque o banco recusou: a linha paga sai da tela', async () => {
      await semResposta();
      expect(store.transactions).toHaveLength(2);
      db.fail['transactions.update'] = ['error'];
      expect(await baixar(40)).toBe(false);
      expect(db.rows).toMatchObject([{ id: 'b1', amount: 100, status: 'PENDING' }]);
      expect(store.transactions.map(t => t.id)).toEqual(['b1']);
    });

    it.each([['baixa parcial', () => baixar(40)], ['um clique', () => editar('b1', { status: 'PAID' })]])('valor editado com a parcial pendente, %s: avisa que a parte paga não foi descontada', async (_c, pagar) => {
      await semResposta();
      expect(await editar('b1', { amount: 110 })).toBe(true);
      db.calls = [];
      expect(await pagar()).toBe(false);
      expect(db.calls).toEqual([]);
      expect(erros().at(-1)).toMatch(/R\$ 40,00 .*não foi descontada do saldo/);
      expect(linha('b1')).toMatchObject({ amount: 110, status: 'PENDING' });
    });

    const umClique = () => editar('b1', { status: 'PAID' });
    const editada = async (valor = 110) => {
      await semResposta();
      expect(await editar('b1', { amount: valor })).toBe(true);
    };

    it('valor aumentado para 110: nenhum clique quita o valor cheio, e o aviso dá o valor certo', async () => {
      await editada();
      db.calls = [];
      for (let i = 0; i < 3; i++) {
        expect(await umClique()).toBe(false);
        expect(erros().at(-1)).toContain('corrija para R$ 70,00, já com o desconto');
        expect(erros().at(-1)).toContain('exclua o lançamento pago de R$ 40,00');
      }
      expect(db.calls).toEqual([]);
      expect(pagas()).toEqual([40]);
    });

    it('valor aumentado para 110: repetir a parcial avisa e depois conclui a anterior, com uma parte só', async () => {
      await editada();
      expect(await baixar(40)).toBe(false);
      expect(await baixar(40)).toBe(true);
      expect(pagas()).toEqual([40]);
      expect(linha('b1')).toMatchObject({ amount: 70, status: 'PENDING' });
    });

    it.each([['baixa parcial', () => baixar(40)], ['um clique', umClique]])('valor volta de 110 para 100 depois do aviso (%s): a parcial conclui a anterior', async (_c, pagar) => {
      await editada();
      expect(await pagar()).toBe(false);
      expect(await editar('b1', { amount: 100 })).toBe(true);
      expect(await umClique()).toBe(false);
      expect(erros().at(-1)).toContain('corrija para R$ 60,00');
      expect(await baixar(40)).toBe(true);
      expect(pagas()).toEqual([40]);
      expect(linha('b1').amount).toBe(60);
    });

    it('valor aumentado duas vezes: continua protegido', async () => {
      await editada();
      expect(await umClique()).toBe(false);
      expect(await editar('b1', { amount: 120 })).toBe(true);
      expect(await umClique()).toBe(false);
      expect(await umClique()).toBe(false);
      expect(erros().at(-1)).toContain('corrija para R$ 80,00');
      expect(pagas()).toEqual([40]);
    });

    it('corrigir para 70, como o aviso pede, deixa concluir normalmente', async () => {
      await editada();
      expect(await umClique()).toBe(false);
      expect(await umClique()).toBe(false);
      expect(await editar('b1', { amount: 70 })).toBe(true);
      expect(await umClique()).toBe(true);
      expect(pagas().sort()).toEqual([40, 70]);
    });

    it('valor corrigido igual a um saldo conhecido: o aviso só manda concluir ou excluir a parte', async () => {
      await editada(140);
      expect(await umClique()).toBe(false);
      expect(erros().at(-1)).not.toContain('corrija');
      await act(async () => { await store.deleteTransaction(idDaParte()); });
      expect(await umClique()).toBe(true);
      expect(pagas()).toEqual([140]);
    });

    it('valor no meio (80): avisa uma vez que não dá para saber e depois aceita', async () => {
      await editada(80);
      expect(await umClique()).toBe(false);
      expect(erros().at(-1)).toContain('não dá para saber');
      expect(pagas()).toEqual([40]);
      expect(await umClique()).toBe(true);
      expect(pagas().sort()).toEqual([40, 80]);
    });

    describe.each([['baixa parcial', () => baixar(40)], ['um clique', umClique]])('parte reaberta e valor aumentado para 110, %s', (_c, pagar) => {
      const emAberto = () => db.rows.filter(r => r.status !== 'PAID').map(r => r.amount).sort();
      const reaberta = async () => {
        await editada();
        expect(await editar(idDaParte(), { status: 'PENDING' })).toBe(true);
      };

      it('nenhum clique paga enquanto a parte em aberto não for excluída', async () => {
        await reaberta();
        db.calls = [];
        const cliques: unknown[] = [];
        for (let i = 0; i < 3; i++) cliques.push([await pagar(), pagas(), emAberto()]);
        expect(cliques).toEqual(Array(3).fill([false, [], [110, 40]]));
        expect(db.calls).toEqual([]);
        expect(erros().at(-1)).toMatch(/exclua o lançamento em aberto de R\$ 40,00/);
      });

      it('excluir a parte em aberto, como o aviso pede, libera o pagamento', async () => {
        await reaberta();
        expect(await pagar()).toBe(false);
        expect(await pagar()).toBe(false);
        await act(async () => { await store.deleteTransaction(idDaParte()); });
        expect(await pagar()).toBe(true);
        expect([...pagas(), ...emAberto()].reduce((soma, valor) => soma + valor, 0)).toBe(110);
      });

      it('corrigir o saldo para 70, já com o desconto, também libera, e a parte em aberto pode ser paga', async () => {
        await reaberta();
        expect(await pagar()).toBe(false);
        expect(await editar('b1', { amount: 70 })).toBe(true);
        expect(await pagar()).toBe(false); // avisa uma vez
        expect(erros().at(-1)).toContain('não dá para saber');
        expect(erros().at(-1)).not.toContain('exclua');
        expect(await pagar()).toBe(true);
        expect(await editar(idDaParte(), { status: 'PAID' })).toBe(true);
        expect([...pagas(), ...emAberto()].reduce((soma, valor) => soma + valor, 0)).toBe(110);
      });
    });

    it('excluir a parte paga libera uma baixa nova', async () => {
      await semResposta();
      await act(async () => { await store.deleteTransaction(db.rows.find(r => r.id !== 'b1')!.id); });
      expect(await baixar(70)).toBe(true);
      expect(pagas()).toEqual([70]);
      expect(linha('b1').amount).toBe(30);
    });

    it('marcar como pago com um clique não quita o valor cheio por cima da parte paga', async () => {
      await semResposta();
      let ok: boolean | undefined;
      await act(async () => { ok = await store.updateTransaction({ ...naTela('b1'), status: 'PAID' }, naTela('b1')); });
      expect(ok).toBe(false);
      expect(pagas()).toEqual([40]);
    });

    it.each([[33.335, 33.335], [33.335, 33.34], [33.335, 33.33]])('saldo de %s pago com %s é baixa total', async (saldo, valor) => {
      await abrir(boleto({ ...over, amount: saldo }));
      expect(await baixar(valor)).toBe(true);
      expect(db.rows).toMatchObject([{ status: 'PAID', amount: saldo }]);
    });

    it.each([[33.335, 33.35], [100, 100.01]])('saldo de %s com %s passa do saldo e é recusado', async (saldo, valor) => {
      await abrir(boleto({ ...over, amount: saldo }));
      expect(await baixar(valor)).toBe(false);
      expect(db.calls).toEqual([]);
    });

    it('um centavo a menos ainda é parcial', async () => {
      await abrir(boleto(over));
      expect(await baixar(99.99)).toBe(true);
      expect(linha('b1')).toMatchObject({ amount: 0.01, status: 'PENDING' });
    });

    it('um clique em conta aberta com observação antiga limpa o texto', async () => {
      await abrir(boleto({ ...over, payment_notes: 'antiga' }));
      await act(async () => { await store.updateTransaction({ ...naTela('b1'), status: 'PAID' }, naTela('b1')); });
      expect(linha('b1')).toMatchObject({ status: 'PAID', payment_notes: null });
      expect(naTela('b1').paymentNotes).toBeUndefined();
    });

    it('um clique com o banco sem a coluna não cita payment_notes', async () => {
      await abrir(boleto(over));
      db.semObs = 'PGRST204';
      let ok: boolean | undefined;
      await act(async () => { ok = await store.updateTransaction({ ...naTela('b1'), status: 'PAID' }, naTela('b1')); });
      expect(ok).toBe(true);
      expect(db.calls).toEqual(['transactions.update']);
      expect(linha('b1')).not.toHaveProperty('payment_notes');
    });
  });

  const pago = (over: Row = {}) => boleto({ status: 'PAID', payment_notes: 'obs', ...over });

  it('editar um pago mantém a observação, mesmo que o formulário a perca', async () => {
    await abrir(pago());
    await act(async () => { await store.updateTransaction({ ...naTela('b1'), description: 'Novo', paymentNotes: undefined }, naTela('b1')); });
    expect(linha('b1')).toMatchObject({ description: 'Novo', payment_notes: 'obs' });
    expect(naTela('b1').paymentNotes).toBe('obs');
  });

  it('voltar para em aberto apaga a observação', async () => {
    await abrir(pago({ has_boleto: false }));
    await act(async () => { await store.updateTransaction({ ...naTela('b1'), status: 'PENDING' }, naTela('b1')); });
    expect(linha('b1')).toMatchObject({ status: 'PENDING', payment_notes: null });
    expect(naTela('b1').paymentNotes).toBeUndefined();
  });

  it('reabrir e duplicar com o banco sem a coluna funcionam', async () => {
    await abrir(boleto({ status: 'PAID', has_boleto: false }));
    db.semObs = 'PGRST204';
    let ok: boolean[] = [];
    await act(async () => { ok = [await store.updateTransaction({ ...naTela('b1'), status: 'PENDING' }, naTela('b1')), await store.addTransaction({ ...duplicateBoletoDraft(naTela('b1')), id: 'copia' } as Transaction)]; });
    expect(ok).toEqual([true, true]);
    expect(linha('b1').status).toBe('PENDING');
    expect(linha('copia').status).toBe('PENDING');
    expect(erros()).toEqual([]);
  });

  it('editar com o banco sem a coluna não cita payment_notes', async () => {
    await abrir(boleto({ status: 'PAID' }));
    db.semObs = 'PGRST204';
    let ok: boolean | undefined;
    await act(async () => { ok = await store.updateTransaction({ ...naTela('b1'), description: 'Novo' }, naTela('b1')); });
    expect(ok).toBe(true);
    expect(db.calls).toEqual(['transactions.update']);
  });

  it('parcial de conta comum grava os mesmos campos de antes, sem fornecedor nem anexo', async () => {
    await abrir(boleto({ has_boleto: false, supplier_id: 'f1', attachment_url: 'loja/x.pdf' }));
    await act(async () => { await store.splitTransactionPayment('b1', 40, 'PIX', '', '2026-03-05'); });
    const parte = db.rows.find(r => r.id !== 'b1')!;
    expect(parte).toMatchObject({ amount: 40, due_date: '2026-03-05' });
    expect(parte).not.toHaveProperty('supplier_id');
    expect(parte).not.toHaveProperty('attachment_url');
  });

  it('duplicar e copiar não levam a observação', async () => {
    await abrir(pago());
    expect(duplicateBoletoDraft(naTela('b1'))).not.toHaveProperty('paymentNotes');
    await act(async () => { await store.addTransaction({ ...naTela('b1'), id: 'copia' }); });
    expect(linha('copia')).not.toHaveProperty('payment_notes');
    expect(naTela('copia').paymentNotes).toBeUndefined();
    expect(linha('b1').payment_notes).toBe('obs');
  });
});
