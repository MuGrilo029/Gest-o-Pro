// @vitest-environment jsdom
// Usa a store de verdade com um banco falso em memória: concluir a OS grava a entrega em deliveries.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React from 'react';
import { act, cleanup, render, waitFor } from '@testing-library/react';

type Row = Record<string, any>;
const db = vi.hoisted(() => ({
  tables: {} as Record<string, any[]>,
  fail: {} as Record<string, any>, // 'deliveries.insert' → { error } | { blocked: true } | { throws: true } | { conflict: linha } | { lost: true } (grava, mas a resposta se perde)
  calls: [] as string[],
  modules: true,
}));

vi.mock('../lib/supabase', () => {
  const query = (table: string) => {
    let op = 'select', payload: any, single = false;
    const filters: [string, any][] = [];
    const exec = async () => {
      const rows = (db.tables[table] ||= []);
      const key = `${table}.${op}`;
      if (op !== 'select') db.calls.push(key);
      const hit = (r: Row) => filters.every(([k, v]) => r[k] === v);
      const f = db.fail[key];
      if (f?.throws) throw new TypeError('Failed to fetch');
      if (f?.error) return { data: null, error: f.error };
      if (f?.blocked) return { data: [], error: null };
      if (f?.conflict) rows.push(f.conflict);
      if (op === 'insert') {
        if (rows.some(r => r.id === payload.id)) return { data: null, error: { code: '23505', message: 'duplicate key' } };
        rows.push({ ...payload });
        return { data: null, error: null };
      }
      const found = rows.filter(hit);
      if (op === 'update') found.forEach(r => Object.assign(r, payload));
      if (op === 'delete') db.tables[table] = rows.filter(r => !hit(r));
      if (f?.lost) throw new TypeError('Failed to fetch');
      return { data: single ? found[0] ?? null : found.map(r => ({ ...r })), error: null };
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
  return { supabase: { from: query, channel: () => channel, removeChannel: () => {} } };
});
const loja = { id: 'loja-1' };
vi.mock('../contexts/StoreContext', () => ({
  useStore: () => ({
    activeStore: loja, status: 'ready', role: 'OWNER', isManager: true, isPlatformAdmin: false,
    isModuleEnabled: (m: string) => m !== 'deliveries' || db.modules,
  }),
}));

import { AppProvider, useAppStore } from '../store';
import { getToasts, removeToast } from '../lib/toasts';

let store: ReturnType<typeof useAppStore>;
const Probe = () => { store = useAppStore(); return null; };

const os = (over: Row = {}): Row => ({
  id: 'os-1', sale_id: null, customer_name: 'Bia', customer_phone: '(11) 99999-0000', customer_address: 'Rua das Flores, 10',
  item_name: 'Mesa', specs: 'Mesa de jantar', quantity: 1, date: '2026-12-30', status: 'IN_PROGRESS', ...over,
});
const entrega = (over: Row = {}): Row => ({
  id: 'en-venda', production_order_id: 'os-1', sale_id: null, customer_name: 'Bia', address: 'Rua das Flores, 10',
  date: '2027-01-15', status: 'PENDING', origin: 'PRODUCTION', ...over,
});
const abrir = async () => {
  // StrictMode executa o callback do setData duas vezes: gravação dentro dele apareceria em dobro.
  render(React.createElement(React.StrictMode, null, React.createElement(AppProvider, null, React.createElement(Probe))));
  await waitFor(() => expect(store.productionOrders).toHaveLength(db.tables.production_orders.length));
};
const mudar = async (status: any) => {
  let ok: boolean | undefined;
  await act(async () => { ok = await store.updateProductionOrderStatus('os-1', status); });
  return ok;
};
const noBanco = () => db.tables.deliveries;
const statusOs = () => [db.tables.production_orders[0].status, store.productionOrders[0].status];
const avisos = () => getToasts().filter(t => t.type === 'error').map(t => t.message);

beforeEach(() => {
  db.tables = { production_orders: [os()], deliveries: [] };
  db.fail = {};
  db.calls = [];
  db.modules = true;
  getToasts().forEach(t => removeToast(t.id));
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'log').mockImplementation(() => {});
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('concluir OS', () => {
  it('grava a entrega com o mesmo id da tela e o vínculo com a OS', async () => {
    await abrir();
    expect(await mudar('COMPLETED')).toBe(true);
    expect(noBanco()).toHaveLength(1);
    expect(noBanco()[0]).toMatchObject({ production_order_id: 'os-1', status: 'PENDING', origin: 'PRODUCTION', address: 'Rua das Flores, 10' });
    expect(noBanco()[0].notes).toContain('(11) 99999-0000');
    expect(store.deliveries.map(d => d.id)).toEqual([noBanco()[0].id]);
    expect(statusOs()).toEqual(['COMPLETED', 'COMPLETED']);
    expect(avisos()).toEqual([]);
  });

  it('clique duplo grava uma vez só', async () => {
    await abrir();
    let r: boolean[] = [];
    await act(async () => { r = await Promise.all([store.updateProductionOrderStatus('os-1', 'COMPLETED'), store.updateProductionOrderStatus('os-1', 'COMPLETED')]); });
    expect(r).toEqual([true, false]);
    expect(db.calls.filter(c => c === 'deliveries.insert')).toHaveLength(1);
    expect(noBanco()).toHaveLength(1);
    expect(store.deliveries).toHaveLength(1);
  });

  it('concluir de novo não duplica', async () => {
    await abrir();
    await mudar('COMPLETED');
    await mudar('COMPLETED');
    expect(noBanco()).toHaveLength(1);
    expect(store.deliveries).toHaveLength(1);
  });

  it('entrega que está no banco e não na tela é aproveitada', async () => {
    await abrir();
    noBanco().push(entrega({ status: 'IN_ROUTE' }));
    expect(await mudar('COMPLETED')).toBe(true);
    expect(db.calls).not.toContain('deliveries.insert');
    expect(store.deliveries).toMatchObject([{ id: 'en-venda', status: 'IN_ROUTE' }]);
  });

  it('outro aparelho grava no mesmo instante: usa a entrega dele', async () => {
    await abrir();
    db.fail['deliveries.insert'] = { conflict: entrega({ id: 'os-1', notes: 'outro aparelho' }) };
    expect(await mudar('COMPLETED')).toBe(true);
    expect(noBanco()).toHaveLength(1);
    expect(store.deliveries).toMatchObject([{ id: 'os-1', notes: 'outro aparelho' }]);
    expect(avisos()).toEqual([]);
  });

  it('OS de venda não ganha segunda entrega', async () => {
    db.tables.production_orders = [os({ sale_id: 'v-1' })];
    db.tables.deliveries = [entrega({ sale_id: 'v-1' })];
    await abrir();
    await mudar('COMPLETED');
    expect(noBanco().map(d => d.id)).toEqual(['en-venda']);
    expect(store.deliveries.map(d => d.id)).toEqual(['en-venda']);
  });

  it('módulo Entregas desligado: conclui sem gravar entrega', async () => {
    db.modules = false;
    await abrir();
    expect(await mudar('COMPLETED')).toBe(true);
    expect(db.calls).toEqual(['production_orders.update']);
    expect(store.deliveries).toEqual([]);
    expect(statusOs()).toEqual(['COMPLETED', 'COMPLETED']);
  });
});

describe('falha ao concluir avisa e não muda a tela', () => {
  it.each([
    ['erro do banco', { error: { code: '500', message: 'x' } }, /não foi possível gravar a entrega/],
    ['queda de rede', { throws: true }, /não foi possível gravar a entrega/],
    ['sem permissão', { error: { code: '42501', message: 'row-level security' } }, /não tem permissão para criar a entrega/],
  ])('entrega: %s', async (_nome, falha, texto) => {
    await abrir();
    db.fail['deliveries.insert'] = falha;
    expect(await mudar('COMPLETED')).toBe(false);
    expect(noBanco()).toEqual([]);
    expect(store.deliveries).toEqual([]);
    expect(statusOs()).toEqual(['IN_PROGRESS', 'IN_PROGRESS']);
    expect(avisos()).toEqual([expect.stringMatching(texto)]);
    // A trava é liberada: dá para tentar de novo.
    db.fail = {};
    expect(await mudar('COMPLETED')).toBe(true);
    expect(noBanco()).toHaveLength(1);
  });

  it.each([
    ['erro do banco', { error: { code: '500', message: 'x' } }],
    ['bloqueio do RLS, que não devolve erro', { blocked: true }],
  ])('OS: %s desfaz a entrega recém-criada', async (_nome, falha) => {
    await abrir();
    db.fail['production_orders.update'] = falha;
    expect(await mudar('COMPLETED')).toBe(false);
    expect(noBanco()).toEqual([]);
    expect(store.deliveries).toEqual([]);
    expect(statusOs()).toEqual(['IN_PROGRESS', 'IN_PROGRESS']);
    expect(avisos()).toHaveLength(1);
  });

  it('OS falha e a entrega não pode ser desfeita: a tela mostra a entrega que ficou no banco', async () => {
    await abrir();
    db.fail = { 'production_orders.update': { throws: true }, 'deliveries.delete': { blocked: true } };
    expect(await mudar('COMPLETED')).toBe(false);
    expect(store.deliveries.map(d => d.id)).toEqual(noBanco().map(d => d.id));
    expect(avisos()[0]).toMatch(/será aproveitada/);
    db.fail = {};
    expect(await mudar('COMPLETED')).toBe(true);
    expect(noBanco()).toHaveLength(1);
  });

  it('a OS foi gravada, mas a resposta se perdeu: trata como concluída e mantém a entrega', async () => {
    await abrir();
    db.fail['production_orders.update'] = { lost: true };
    expect(await mudar('COMPLETED')).toBe(true);
    expect(db.calls).not.toContain('deliveries.delete');
    expect(store.deliveries.map(d => d.id)).toEqual(noBanco().map(d => d.id));
    expect(noBanco()).toHaveLength(1);
    expect(statusOs()).toEqual(['COMPLETED', 'COMPLETED']);
    expect(avisos()).toEqual([]);
  });

  it('OS falha e a releitura também: não apaga a entrega e avisa', async () => {
    await abrir();
    db.fail = { 'production_orders.update': { lost: true }, 'production_orders.select': { throws: true } };
    expect(await mudar('COMPLETED')).toBe(false);
    expect(db.calls).not.toContain('deliveries.delete');
    expect(noBanco()).toHaveLength(1);
    expect(store.deliveries).toHaveLength(1);
    expect(avisos()).toEqual([expect.stringMatching(/a entrega criada foi mantida/)]);
  });

  it('OS falha numa OS de venda: a entrega da venda fica', async () => {
    db.tables.deliveries = [entrega({ sale_id: 'v-1' })];
    await abrir();
    db.fail['production_orders.update'] = { throws: true };
    expect(await mudar('COMPLETED')).toBe(false);
    expect(noBanco()).toHaveLength(1);
  });
});

describe('voltar a OS de etapa', () => {
  it.each(['IN_PROGRESS', 'PENDING'])('para %s apaga a entrega PENDING no banco e na tela', async status => {
    await abrir();
    await mudar('COMPLETED');
    expect(await mudar(status)).toBe(true);
    expect(noBanco()).toEqual([]);
    expect(store.deliveries).toEqual([]);
    expect(statusOs()).toEqual([status, status]);
  });

  it.each(['IN_ROUTE', 'DELIVERED', 'CANCELED'])('entrega %s fica, mesmo se a tela ainda mostra PENDING', async status => {
    await abrir();
    await mudar('COMPLETED');
    noBanco()[0].status = status; // mudou em outro aparelho
    expect(await mudar('IN_PROGRESS')).toBe(true);
    expect(noBanco()).toMatchObject([{ id: 'os-1', status }]);
    expect(store.deliveries).toMatchObject([{ id: 'os-1', status }]);
    expect(avisos()).toEqual([]);
  });

  it.each([
    ['IN_ROUTE', []],
    ['DELIVERED', [expect.stringMatching(/já está entregue/)]],
    ['CANCELED', [expect.stringMatching(/já está cancelada/)]],
  ])('voltar e concluir de novo com a entrega %s: não reabre nem cria outra', async (status, esperado) => {
    await abrir();
    await mudar('COMPLETED');
    noBanco()[0].status = status;
    await mudar('IN_PROGRESS');
    expect(await mudar('COMPLETED')).toBe(true);
    expect(db.calls.filter(c => c === 'deliveries.insert')).toHaveLength(1);
    expect(noBanco()).toMatchObject([{ id: 'os-1', status }]);
    expect(noBanco()).toHaveLength(1);
    expect(store.deliveries).toMatchObject([{ id: 'os-1', status }]);
    expect(statusOs()).toEqual(['COMPLETED', 'COMPLETED']);
    expect(avisos()).toEqual(esperado);
  });

  it('entrega da venda, criada pelo create_sale, não é apagada', async () => {
    db.tables.production_orders = [os({ sale_id: 'v-1', status: 'PENDING' })];
    db.tables.deliveries = [entrega({ sale_id: 'v-1' })];
    await abrir();
    for (const s of ['IN_PROGRESS', 'COMPLETED', 'IN_PROGRESS', 'PENDING']) await mudar(s);
    expect(noBanco()).toMatchObject([{ id: 'en-venda', date: '2027-01-15' }]);
    expect(store.deliveries).toHaveLength(1);
  });

  it.each([
    ['vendedor não pode apagar (RLS, sem erro)', { blocked: true }, /só o dono ou o gerente/],
    ['queda de rede', { throws: true }, /não foi possível apagar/],
  ])('%s: avisa e mantém a entrega na tela', async (_nome, falha, texto) => {
    await abrir();
    await mudar('COMPLETED');
    db.fail['deliveries.delete'] = falha;
    expect(await mudar('IN_PROGRESS')).toBe(true);
    expect(noBanco()).toHaveLength(1);
    expect(store.deliveries).toHaveLength(1);
    expect(avisos()).toEqual([expect.stringMatching(texto)]);
  });

  it('falha ao salvar a OS não apaga a entrega', async () => {
    await abrir();
    await mudar('COMPLETED');
    db.fail['production_orders.update'] = { throws: true };
    expect(await mudar('IN_PROGRESS')).toBe(false);
    expect(noBanco()).toHaveLength(1);
    expect(store.deliveries).toHaveLength(1);
    expect(statusOs()).toEqual(['COMPLETED', 'COMPLETED']);
  });
});
