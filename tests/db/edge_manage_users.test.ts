// E01 (limite por IP e por conta) e E07 (permissões de vendedor) no index.ts real da manage-users.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestDb, type TestDb } from './harness';
import { loadManageUsers } from '../doubles/edgeHarness';

let t: TestDb;
let fn: Awaited<ReturnType<typeof loadManageUsers>>;
let ownerA: string, ownerB: string;
let storeA: string, storeB: string;

beforeAll(async () => {
  t = await createTestDb();
  ownerA = await t.createUser('dono.a@teste.local');
  ownerB = await t.createUser('dono.b@teste.local');
  storeA = await t.createStore('A', ownerA, { plan: 'avancado' });
  storeB = await t.createStore('B', ownerB, { plan: 'avancado' });
  fn = await loadManageUsers(t, 'manage-users');
}, 120_000);
afterAll(async () => { await t?.close(); });

describe('E01: limite por IP não se engana com x-forwarded-for forjado', () => {
  it('30 chamadas do mesmo IP real, com o primeiro item trocado, passam do limite na 31ª', async () => {
    const codigos: number[] = [];
    for (let i = 0; i < 31; i++) {
      const r = await fn.request({ 'x-forwarded-for': `10.7.7.${i}, 198.51.100.77` }, { action: 'create_member' });
      codigos.push(r.status);
    }
    expect(codigos.slice(0, 30).every(c => c === 401)).toBe(true); // sem login: recusado depois do limite
    expect(codigos[30]).toBe(429);
  });
});

describe('E01: limite por conta autenticada, mesmo trocando de IP', () => {
  it('um dono que troca de IP a cada chamada é limitado na 31ª', async () => {
    const codigos: number[] = [];
    for (let i = 0; i < 31; i++) {
      const r = await fn.request(
        { Authorization: `Bearer ${ownerA}`, 'x-forwarded-for': `203.0.113.${100 + i}` },
        { action: 'create_member', store_id: storeA, email: 'sem-arroba' });
      codigos.push(r.status);
    }
    expect(codigos.slice(0, 30).every(c => c === 400)).toBe(true); // e-mail inválido: passou do limite
    expect(codigos[30]).toBe(429);
  });
});

describe('E07: permissões do vendedor limitadas à lista branca', () => {
  it('telas fora da lista (SETTINGS, FOO) não são gravadas; as permitidas são', async () => {
    const r = await fn.call(ownerB, {
      action: 'create_member', store_id: storeB, email: 'vend.nova@teste.local', name: 'Nova',
      role: 'SELLER', permissions: ['SALES', 'SETTINGS', 'FOO', 'SALES', 'DASHBOARD'],
    });
    expect(r.status).toBe(200);
    const [{ permissions }] = await t.sql<{ permissions: string[] }>(
      `SELECT sm.permissions FROM public.store_members sm JOIN public.profiles p ON p.id = sm.user_id
        WHERE p.email = 'vend.nova@teste.local' AND sm.store_id = $1`, [storeB]);
    expect(permissions).toEqual(['SALES', 'DASHBOARD']);
  });

  it('entregador não recebe telas de vendedor (permissions vazio)', async () => {
    const r = await fn.call(ownerB, {
      action: 'create_member', store_id: storeB, email: 'entrega.nova@teste.local', name: 'Ent',
      role: 'ENTREGADOR', permissions: ['SALES'],
    });
    expect(r.status).toBe(200);
    const [{ permissions }] = await t.sql<{ permissions: string[] }>(
      `SELECT sm.permissions FROM public.store_members sm JOIN public.profiles p ON p.id = sm.user_id
        WHERE p.email = 'entrega.nova@teste.local' AND sm.store_id = $1`, [storeB]);
    expect(permissions).toEqual([]);
  });
});
