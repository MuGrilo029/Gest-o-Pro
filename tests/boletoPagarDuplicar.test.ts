// @vitest-environment jsdom
// Usa a store de verdade com um banco falso em memória: baixa e cópia de boleto.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React from 'react';
import { act, cleanup, render, waitFor } from '@testing-library/react';

type Row = Record<string, any>;
const db = vi.hoisted(() => ({
  rows: [] as any[],
  // 'transactions.update' → erro, zero linhas (RLS), rede caída, ou gravou e a resposta se perdeu. Vale uma vez se once.
  fail: {} as Record<string, { mode: 'error' | 'blocked' | 'throws' | 'lost'; once?: boolean }>,
  calls: [] as string[],
  removed: [] as string[],
}));

vi.mock('../lib/supabase', () => {
  const query = (table: string) => {
    let op = 'select', payload: any, single = false;
    const filters: [string, any][] = [];
    const exec = async () => {
      if (table !== 'transactions') return { data: single ? null : [], error: null };
      const key = `transactions.${op}`;
      if (op !== 'select') db.calls.push(key);
      const f = db.fail[key];
      if (f?.once) delete db.fail[key];
      if (f?.mode === 'throws') throw new TypeError('Failed to fetch');
      if (f?.mode === 'error') return { data: null, error: { code: '42501', message: 'recusado' } };
      if (f?.mode === 'blocked') return { data: [], error: null };
      const hit = (r: Row) => filters.every(([k, v]) => r[k] === v);
      if (op === 'insert') db.rows.push(...(Array.isArray(payload) ? payload : [payload]).map((r: Row) => ({ ...r })));
      const found = db.rows.filter(hit);
      if (op === 'update') found.forEach(r => Object.assign(r, payload));
      if (op === 'delete') db.rows = db.rows.filter(r => !hit(r));
      if (f?.mode === 'lost') throw new TypeError('Failed to fetch');
      return { data: op === 'insert' ? null : found.map(r => ({ ...r })), error: null };
    };
    const q: any = {
      select: () => q, order: () => q, limit: () => q,
      single: () => { single = true; return q; },
      insert: (p: any) => { op = 'insert'; payload = p; return q; },
      update: (p: any) => { op = 'update'; payload = p; return q; },
      delete: () => { op = 'delete'; return q; },
      eq: (k: string, v: any) => { filters.push([k, v]); return q; },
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
const erros = () => getToasts().filter(t => t.type === 'error').length;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  agora('2026-03-10T15:00:00Z');
  db.fail = {}; db.calls = []; db.removed = [];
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

  it.each(['error', 'blocked', 'throws'] as const)('total com banco em falha (%s): false e continua em aberto', async mode => {
    await abrir(boleto());
    db.fail['transactions.update'] = { mode };
    expect(await pagar(100)).toBe(false);
    expect(store.transactions[0]).toMatchObject({ status: 'PENDING', dueDate: '2026-03-20' });
    expect(erros()).toBe(1);
  });

  it.each([
    ['insert recusado', 'transactions.insert', 'error'], ['insert com resposta perdida', 'transactions.insert', 'lost'],
    ['saldo recusado', 'transactions.update', 'error'], ['saldo barrado pelo RLS', 'transactions.update', 'blocked'],
    ['saldo com resposta perdida', 'transactions.update', 'lost'],
  ] as const)('parcial com %s: desfaz tudo', async (_n, op, mode) => {
    await abrir(boleto());
    db.fail[op] = { mode, once: true };
    expect(await pagar(40)).toBe(false);
    expect(db.rows).toEqual([boleto()]);
    expect(store.transactions).toHaveLength(1);
    expect(store.transactions[0]).toMatchObject({ amount: 100, status: 'PENDING', dueDate: '2026-03-20' });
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

describe('duplicar', () => {
  it.each([
    ['2026-03-10', '2026-04-09'], ['2026-01-31', '2026-03-02'], ['2028-01-31', '2028-03-01'], ['2028-02-01', '2028-03-02'],
    ['2026-12-15', '2027-01-14'], ['2026-03-10T23:30:00-03:00', '2026-04-09'], ['2026-03-10 00:00:00', '2026-04-09'],
  ])('%s + 30 dias = %s', (de, para) => expect(addDaysISO(de, BOLETO_INTERVAL_DAYS)).toBe(para));

  it('boleto pago vira rascunho PENDING com os dados copiados, e salvar grava todos', async () => {
    await abrir(boleto({ status: 'PAID' }));
    const draft = duplicateBoletoDraft(store.transactions[0]);
    expect(draft).not.toHaveProperty('id');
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

// Registra o comportamento atual: a carga troca installments_total vazio por 1, e o gerador só aceita vazio ou 0.
it.each([null, 0, 1])('conta fixa de mês anterior (installments_total %s) não gera cópia ao abrir', async total => {
  await abrir(boleto({ account_type: 'FIXED', due_date: '2026-02-10', installments_total: total }));
  await act(async () => { await new Promise(r => setTimeout(r, 0)); });
  expect(db.calls).toEqual([]);
});
