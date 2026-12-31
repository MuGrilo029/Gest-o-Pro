// 098 (pendente): observação do pagamento em transactions.payment_notes.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestDb, type TestDb } from './harness';

const FILE = '098_observacao_pagamento.sql';
const SQL = readFileSync(path.resolve(__dirname, '../../database/migrations/pendentes', FILE), 'utf8');
const REVERTER = SQL.split('-- >>> REVERTER')[1].split('-- <<< REVERTER')[0]
  .split('\n').slice(1).map(l => l.replace(/^-- ?/, '')).join('\n');

let t: TestDb;
let ownerA: string, managerA: string, sellerA: string, entrA: string, ownerB: string;
let storeA: string, storeB: string, antiga: string;

const nova = async (who: string, store: string, notes: string | null) => (await t.as(who,
  `INSERT INTO public.transactions (store_id, description, amount, type, status, payment_notes)
   VALUES ($1, 'Luz', 100, 'EXPENSE', 'PAID', $2) RETURNING id, payment_notes`, [store, notes]))[0];

beforeAll(async () => {
  t = await createTestDb();
  ownerA = await t.createUser('dono.a@teste.local');
  managerA = await t.createUser('gerente.a@teste.local');
  sellerA = await t.createUser('vend.a@teste.local');
  entrA = await t.createUser('entregador.a@teste.local');
  ownerB = await t.createUser('dono.b@teste.local');
  storeA = await t.createStore('Loja A', ownerA, { plan: 'avancado' });
  storeB = await t.createStore('Loja B', ownerB, { plan: 'avancado' });
  await t.addMember(storeA, managerA, 'MANAGER');
  await t.addMember(storeA, sellerA, 'SELLER');
  await t.sql(`INSERT INTO public.store_members (store_id, user_id, role) VALUES ($1, $2, 'ENTREGADOR')`, [storeA, entrA]);
  await t.sql(`UPDATE public.profiles SET active_store_id = $1 WHERE id = $2`, [storeA, entrA]);
  // Linha gravada antes da migração: precisa continuar igual.
  [{ id: antiga }] = await t.sql(`INSERT INTO public.transactions (store_id, description, amount, type) VALUES ($1, 'Antiga', 50, 'EXPENSE') RETURNING id`, [storeA]);
  await t.db.exec(SQL);
}, 120_000);

afterAll(async () => { await t?.close(); });

describe('098: observação do pagamento', () => {
  it('linha antiga continua igual, com observação nula', async () => {
    const [r] = await t.as(ownerA, `SELECT description, amount::float AS amount, payment_notes FROM public.transactions WHERE id = $1`, [antiga]);
    expect(r).toEqual({ description: 'Antiga', amount: 50, payment_notes: null });
  });

  it('dono e gerente gravam, leem, alteram e limpam', async () => {
    const texto = 'Pago no Pix, comprovante nº 12\nção "aspas"';
    const a = await nova(ownerA, storeA, texto);
    expect(a.payment_notes).toBe(texto);
    expect((await nova(managerA, storeA, null)).payment_notes).toBeNull();
    const [alterada] = await t.as(managerA, `UPDATE public.transactions SET payment_notes = 'outra' WHERE id = $1 RETURNING payment_notes`, [a.id]);
    expect(alterada.payment_notes).toBe('outra');
    const [limpa] = await t.as(ownerA, `UPDATE public.transactions SET payment_notes = NULL WHERE id = $1 RETURNING payment_notes`, [a.id]);
    expect(limpa.payment_notes).toBeNull();
  });

  it('aceita 1000 caracteres (acento conta 1) e recusa 1001', async () => {
    expect((await nova(ownerA, storeA, 'ç'.repeat(1000))).payment_notes).toHaveLength(1000);
    expect(await t.fails(ownerA, `INSERT INTO public.transactions (store_id, description, amount, type, payment_notes)
      VALUES ($1, 'x', 1, 'EXPENSE', $2)`, [storeA, 'a'.repeat(1001)])).toMatch(/transactions_payment_notes_tamanho/);
  });

  it('outra loja não lê, não altera e não grava', async () => {
    const a = await nova(ownerA, storeA, 'segredo da loja A');
    expect(await t.as(ownerB, `SELECT id FROM public.transactions WHERE payment_notes IS NOT NULL`)).toEqual([]);
    expect(await t.as(ownerB, `UPDATE public.transactions SET payment_notes = 'x' WHERE id = $1 RETURNING id`, [a.id])).toEqual([]);
    expect(await t.fails(ownerB, `INSERT INTO public.transactions (store_id, description, amount, type, payment_notes)
      VALUES ($1, 'x', 1, 'EXPENSE', 'x')`, [storeA])).toMatch(/row-level security/);
    expect((await t.sql(`SELECT payment_notes FROM public.transactions WHERE id = $1`, [a.id]))[0].payment_notes).toBe('segredo da loja A');
    expect((await nova(ownerB, storeB, 'da B')).payment_notes).toBe('da B');
  });

  it('vendedor, entregador e anônimo não leem nem gravam', async () => {
    const a = await nova(ownerA, storeA, 'só gerência');
    for (const who of [sellerA, entrA]) {
      expect(await t.as(who, `SELECT payment_notes FROM public.transactions`)).toEqual([]);
      expect(await t.as(who, `UPDATE public.transactions SET payment_notes = 'x' WHERE id = $1 RETURNING id`, [a.id])).toEqual([]);
      expect(await t.fails(who, `INSERT INTO public.transactions (store_id, description, amount, type, payment_notes)
        VALUES ($1, 'x', 1, 'EXPENSE', 'x')`, [storeA])).toMatch(/row-level security/);
    }
    // Sem sessão: ou o papel não tem grant, ou o RLS devolve vazio. Nunca o texto.
    const anon = await t.as(null, `SELECT payment_notes FROM public.transactions`).catch((e: any) => String(e.message));
    expect(typeof anon === 'string' ? /permission denied/.test(anon) : anon.length === 0).toBe(true);
  });

  it('pagamento parcial: a observação fica só na linha paga', async () => {
    const [conta] = await t.as(ownerA, `INSERT INTO public.transactions (store_id, description, amount, type) VALUES ($1, 'Parcial', 300, 'EXPENSE') RETURNING id`, [storeA]);
    await nova(ownerA, storeA, 'entrada em dinheiro');
    await t.as(ownerA, `UPDATE public.transactions SET amount = 200 WHERE id = $1`, [conta.id]);
    expect((await t.sql(`SELECT payment_notes FROM public.transactions WHERE id = $1`, [conta.id]))[0].payment_notes).toBeNull();
  });

  it('reaplicar mantém os dados; reverter remove a coluna; aplicar de novo funciona', async () => {
    const a = await nova(ownerA, storeA, 'fica');
    await t.db.exec(SQL);
    expect((await t.sql(`SELECT payment_notes FROM public.transactions WHERE id = $1`, [a.id]))[0].payment_notes).toBe('fica');
    await t.db.exec(REVERTER);
    expect(await t.sql(`SELECT 1 FROM information_schema.columns WHERE table_name = 'transactions' AND column_name = 'payment_notes'`)).toEqual([]);
    await t.db.exec(SQL);
    expect((await t.sql(`SELECT payment_notes FROM public.transactions WHERE id = $1`, [a.id]))[0].payment_notes).toBeNull();
  });
});
