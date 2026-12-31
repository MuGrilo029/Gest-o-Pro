// 098 (pendente): observação do pagamento em transactions.payment_notes.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestDb, type TestDb } from './harness';

const FILE = '098_observacao_pagamento.sql';
const SQL = readFileSync(path.resolve(__dirname, '../../database/migrations/pendentes', FILE), 'utf8');
const REVERTER = SQL.split('-- >>> REVERTER')[1].split('-- <<< REVERTER')[0]
  .split('\n').slice(1).map(l => l.replace(/^-- ?/, '')).join('\n');
// O arquivo tem duas transações: a etapa 1 termina no primeiro COMMIT.
const CORTE = SQL.indexOf('\nCOMMIT;') + '\nCOMMIT;'.length;
const ETAPA1 = SQL.slice(0, CORTE), ETAPA2 = SQL.slice(CORTE);

let t: TestDb;
let ownerA: string, managerA: string, sellerA: string, entrA: string, ownerB: string;
let storeA: string, storeB: string, antiga: string;

const nova = async (who: string, store: string, notes: string | null) => (await t.as(who,
  `INSERT INTO public.transactions (store_id, description, amount, type, status, payment_notes)
   VALUES ($1, 'Luz', 100, 'EXPENSE', 'PAID', $2) RETURNING id, payment_notes`, [store, notes]))[0];
const obs = async (id: string) => (await t.as(ownerA, `SELECT payment_notes FROM public.transactions WHERE id = $1`, [id]))[0].payment_notes;
/** Estado da constraint: true = validada, false = NOT VALID, undefined = não existe. */
const validada = async () => (await t.sql<{ v: boolean }>(`SELECT convalidated AS v FROM pg_constraint
  WHERE conrelid = 'public.transactions'::regclass AND conname = 'transactions_payment_notes_tamanho'`))[0]?.v;
/** Tenta gravar por todos os caminhos: na linha, às cegas (sem WHERE, que dispensa a leitura) e inserindo na loja A. */
const tentarGravar = async (who: string | null, id: string) => {
  const naLinha = await t.as(who, `UPDATE public.transactions SET payment_notes = 'invadido' WHERE id = $1 RETURNING id`, [id]).catch((e: any) => String(e.message));
  await t.as(who, `UPDATE public.transactions SET payment_notes = 'invadido'`).catch(() => {});
  const inserir = await t.fails(who, `INSERT INTO public.transactions (store_id, description, amount, type, payment_notes) VALUES ($1, 'x', 1, 'EXPENSE', 'invadido')`, [storeA]);
  return { naLinha, inserir };
};
const invadidas = () => t.as(ownerA, `SELECT id FROM public.transactions WHERE payment_notes = 'invadido'`);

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

  it('aceita 500 caracteres (acento conta 1) e recusa 501', async () => {
    expect((await nova(ownerA, storeA, 'ç'.repeat(500))).payment_notes).toHaveLength(500);
    expect(await t.fails(ownerA, `INSERT INTO public.transactions (store_id, description, amount, type, payment_notes)
      VALUES ($1, 'x', 1, 'EXPENSE', $2)`, [storeA, 'a'.repeat(501)])).toMatch(/transactions_payment_notes_tamanho/);
  });

  it('outra loja não lê, e a tentativa de gravar não altera a linha', async () => {
    const a = await nova(ownerA, storeA, 'segredo da loja A');
    expect(await t.as(ownerB, `SELECT id FROM public.transactions WHERE payment_notes IS NOT NULL`)).toEqual([]);
    const r = await tentarGravar(ownerB, a.id);
    expect(r.naLinha).toEqual([]);
    expect(r.inserir).toMatch(/row-level security/);
    expect(await obs(a.id)).toBe('segredo da loja A');
    expect(await invadidas()).toEqual([]);
    expect((await nova(ownerB, storeB, 'da B')).payment_notes).toBe('da B');
  });

  it('vendedor e entregador não leem, e a tentativa de gravar não altera a linha', async () => {
    const a = await nova(ownerA, storeA, 'só gerência');
    for (const who of [sellerA, entrA]) {
      expect(await t.as(who, `SELECT payment_notes FROM public.transactions`)).toEqual([]);
      const r = await tentarGravar(who, a.id);
      expect(r.naLinha).toEqual([]);
      expect(r.inserir).toMatch(/row-level security/);
      expect(await obs(a.id)).toBe('só gerência');
      expect(await invadidas()).toEqual([]);
    }
  });

  it('anônimo não lê, e a tentativa de gravar não altera a linha', async () => {
    const a = await nova(ownerA, storeA, 'só gerência');
    // Sem sessão: ou o papel não tem grant, ou o RLS devolve vazio. Nunca o texto.
    const recusado = (r: unknown) => typeof r === 'string' ? /permission denied/.test(r) : Array.isArray(r) && r.length === 0;
    expect(recusado(await t.as(null, `SELECT payment_notes FROM public.transactions`).catch((e: any) => String(e.message)))).toBe(true);
    const r = await tentarGravar(null, a.id);
    expect(recusado(r.naLinha)).toBe(true);
    expect(r.inserir).toMatch(/permission denied|row-level security/);
    expect(await obs(a.id)).toBe('só gerência');
    expect(await invadidas()).toEqual([]);
  });

  it('pagamento parcial: só a linha paga tem o texto, o saldo fica sem', async () => {
    const [conta] = await t.as(ownerA, `INSERT INTO public.transactions (store_id, description, amount, type) VALUES ($1, 'Parcial', 300, 'EXPENSE') RETURNING id`, [storeA]);
    // As duas gravações da baixa parcial: a parte paga vira outra linha e o saldo é reduzido na original.
    await t.as(ownerA, `INSERT INTO public.transactions (store_id, description, amount, type, status, payment_notes)
      VALUES ($1, 'Parcial', 100, 'EXPENSE', 'PAID', 'entrada em dinheiro')`, [storeA]);
    await t.as(ownerA, `UPDATE public.transactions SET amount = 200 WHERE id = $1`, [conta.id]);
    expect(await t.as(ownerA, `SELECT amount::float AS amount, status, payment_notes FROM public.transactions WHERE description = 'Parcial' ORDER BY amount`))
      .toEqual([{ amount: 100, status: 'PAID', payment_notes: 'entrada em dinheiro' }, { amount: 200, status: 'PENDING', payment_notes: null }]);
  });
});

describe('098: aplicação em duas etapas, reaplicação e reversão', () => {
  const recusa501 = async () => expect(await t.fails(ownerA, `INSERT INTO public.transactions (store_id, description, amount, type, payment_notes)
    VALUES ($1, 'x', 1, 'EXPENSE', $2)`, [storeA, 'a'.repeat(501)])).toMatch(/transactions_payment_notes_tamanho/);

  it('termina com a constraint validada, e reaplicar mantém os dados', async () => {
    expect(await validada()).toBe(true);
    const a = await nova(ownerA, storeA, 'fica');
    await t.db.exec(SQL);
    expect(await validada()).toBe(true);
    expect(await obs(a.id)).toBe('fica');
  });

  it('reverter remove a coluna e a constraint e mantém os lançamentos', async () => {
    const a = await nova(ownerA, storeA, 'some');
    const total = () => t.sql(`SELECT count(*)::int AS n FROM public.transactions`);
    const antes = await total();
    await t.db.exec(REVERTER);
    expect(await t.sql(`SELECT 1 FROM information_schema.columns WHERE table_name = 'transactions' AND column_name = 'payment_notes'`)).toEqual([]);
    expect(await validada()).toBeUndefined();
    expect(await total()).toEqual(antes);
    await t.db.exec(REVERTER); // reverter de novo não dá erro
    await t.db.exec(SQL);
    expect(await validada()).toBe(true);
    expect(await obs(a.id)).toBeNull();
  });

  it('parada entre as etapas: o limite já vale, os dados ficam e reaplicar conclui a validação', async () => {
    await t.db.exec(REVERTER);
    await t.db.exec(ETAPA1);
    expect(await validada()).toBe(false);
    const a = await nova(ownerA, storeA, 'ç'.repeat(500));
    await recusa501();
    await t.db.exec(SQL);
    expect(await validada()).toBe(true);
    expect(await obs(a.id)).toHaveLength(500);
    await recusa501();
  });

  it('a validação não segura bloqueio que impeça leitura ou gravação', async () => {
    await t.db.exec(REVERTER);
    await t.db.exec(ETAPA1);
    const fim = ETAPA2.lastIndexOf('COMMIT;');
    await t.db.exec(ETAPA2.slice(0, fim));
    const travas = await t.sql<{ mode: string }>(`SELECT DISTINCT mode FROM pg_locks WHERE relation = 'public.transactions'::regclass AND granted`);
    await t.db.exec(ETAPA2.slice(fim));
    expect(travas.map(l => l.mode)).toContain('ShareUpdateExclusiveLock');
    for (const m of ['ShareLock', 'ShareRowExclusiveLock', 'ExclusiveLock', 'AccessExclusiveLock']) expect(travas.map(l => l.mode)).not.toContain(m);
    expect(await validada()).toBe(true);
    // SET LOCAL: o limite de espera não vaza para a sessão.
    expect((await t.sql(`SHOW lock_timeout`))[0].lock_timeout).toBe('0');
  });
});
