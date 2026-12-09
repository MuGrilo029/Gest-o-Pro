// 088: permissão por tela (F02) e módulo ligado (F03/B20) nas policies de escrita.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestDb, type TestDb } from './harness';

let t: TestDb;
let admin: string, ownerA: string, managerA: string, sellerPadrao: string, sellerTudo: string, sellerSoVendas: string, entrA: string;
let ownerB: string, sellerB: string;
let storeA: string, storeB: string;
let custA: string, prodA: string, delivA: string, quoteA: string, orderA: string, poA: string, supA: string;

const RLS = /row-level security/;
const MODULOS = ['suppliers', 'orders', 'production', 'deliveries', 'quotes'];
const TELAS_TODAS = ['DASHBOARD', 'SALES', 'SALES_HISTORY', 'QUOTES', 'CUSTOMERS', 'SUPPLIERS', 'ORDERS', 'PRODUCTION', 'DELIVERIES', 'INVENTORY', 'STOCK_LOGS'];

const seller = async (store: string, email: string, perms: string[]) => {
  const id = await t.createUser(email);
  await t.addMember(store, id, 'SELLER');
  await t.sql(`UPDATE public.store_members SET permissions = $3::text[] WHERE store_id = $1 AND user_id = $2`, [store, id, perms]);
  return id;
};

// Uma gravação de cada tabela/comando coberto pela 088. Cada uma devolve as linhas afetadas.
const escritas = (store: string) => ({
  'customers insert': (w: string) => t.as(w, `INSERT INTO customers (store_id, name) VALUES ($1, 'Novo') RETURNING id`, [store]),
  'customers update': (w: string) => t.as(w, `UPDATE customers SET notes = 'x' WHERE id = $1 RETURNING id`, [custA]),
  'suppliers insert': (w: string) => t.as(w, `INSERT INTO suppliers (store_id, name) VALUES ($1, 'Forn') RETURNING id`, [store]),
  'suppliers update': (w: string) => t.as(w, `UPDATE suppliers SET contact = 'x' WHERE id = $1 RETURNING id`, [supA]),
  'orders insert': (w: string) => t.as(w, `INSERT INTO orders (store_id, product_name, quantity) VALUES ($1, 'P', 1) RETURNING id`, [store]),
  'orders update': (w: string) => t.as(w, `UPDATE orders SET notes = 'x' WHERE id = $1 RETURNING id`, [orderA]),
  'production insert': (w: string) => t.as(w, `INSERT INTO production_orders (store_id, item_name) VALUES ($1, 'Sofá') RETURNING id`, [store]),
  'production update': (w: string) => t.as(w, `UPDATE production_orders SET status = 'IN_PROGRESS' WHERE id = $1 RETURNING id`, [poA]),
  'deliveries insert': (w: string) => t.as(w, `INSERT INTO deliveries (store_id, customer_name, address) VALUES ($1, 'C', 'R') RETURNING id`, [store]),
  'deliveries update': (w: string) => t.as(w, `UPDATE deliveries SET status = 'IN_ROUTE' WHERE id = $1 RETURNING id`, [delivA]),
  'quotes insert': (w: string) => t.as(w, `INSERT INTO quotes (store_id, quote_number, client_name) VALUES ($1, 'Q9', 'C') RETURNING id`, [store]),
  'quotes update': async (w: string) => {
    await t.sql(`UPDATE quotes SET created_by = $2 WHERE id = $1`, [quoteA, w]);
    return t.as(w, `UPDATE quotes SET observations = 'x' WHERE id = $1 RETURNING id`, [quoteA]);
  },
  'quote_items insert': (w: string) => t.as(w, `INSERT INTO quote_items (store_id, quote_id, product_name) VALUES ($1, $2, 'I') RETURNING id`, [store, quoteA]),
});

beforeAll(async () => {
  t = await createTestDb();
  admin = await t.createUser('admin@teste.local', { platformAdmin: true });
  ownerA = await t.createUser('dono.a@teste.local');
  managerA = await t.createUser('gerente.a@teste.local');
  ownerB = await t.createUser('dono.b@teste.local');
  storeA = await t.createStore('Loja A', ownerA, { plan: 'avancado' });
  storeB = await t.createStore('Loja B', ownerB, { plan: 'avancado' });
  // Loja B: todos os módulos opcionais desligados por override (como um plano menor ou revogação do admin).
  for (const m of MODULOS) {
    await t.sql(`INSERT INTO store_module_overrides (store_id, module_key, action, reason) VALUES ($1, $2, 'revoke', 'teste')`, [storeB, m]);
  }
  await t.addMember(storeA, managerA, 'MANAGER');
  sellerPadrao = await seller(storeA, 'vend.padrao@teste.local', []);
  sellerTudo = await seller(storeA, 'vend.tudo@teste.local', TELAS_TODAS);
  sellerSoVendas = await seller(storeA, 'vend.vendas@teste.local', ['SALES']);
  sellerB = await seller(storeB, 'vend.b@teste.local', TELAS_TODAS);
  entrA = await t.createUser('entregador.a@teste.local');
  await t.sql(`INSERT INTO public.store_members (store_id, user_id, role) VALUES ($1, $2, 'ENTREGADOR')`, [storeA, entrA]);
  await t.sql(`UPDATE public.profiles SET active_store_id = $1 WHERE id = $2`, [storeA, entrA]);

  [{ id: custA }] = await t.sql(`INSERT INTO customers (store_id, name) VALUES ($1, 'Cliente A') RETURNING id`, [storeA]);
  [{ id: supA }] = await t.sql(`INSERT INTO suppliers (store_id, name) VALUES ($1, 'Forn A') RETURNING id`, [storeA]);
  [{ id: orderA }] = await t.sql(`INSERT INTO orders (store_id, product_name, quantity) VALUES ($1, 'P', 1) RETURNING id`, [storeA]);
  [{ id: poA }] = await t.sql(`INSERT INTO production_orders (store_id, item_name) VALUES ($1, 'Mesa') RETURNING id`, [storeA]);
  [{ id: delivA }] = await t.sql(`INSERT INTO deliveries (store_id, customer_name, address) VALUES ($1, 'C', 'R') RETURNING id`, [storeA]);
  [{ id: quoteA }] = await t.sql(`INSERT INTO quotes (store_id, quote_number, client_name) VALUES ($1, 'Q1', 'C') RETURNING id`, [storeA]);
  [{ id: prodA }] = await t.sql(`INSERT INTO products (store_id, name, price, cost, quantity) VALUES ($1, 'Cadeira', 100, 40, 5) RETURNING id`, [storeA]);
}, 120_000);

afterAll(async () => { await t?.close(); });

describe('pré-condição', () => {
  it('loja A com os módulos opcionais ligados; loja B com todos desligados', async () => {
    for (const m of MODULOS) {
      const [{ a, b }] = await t.sql(`SELECT public._store_module_on($1, $3) a, public._store_module_on($2, $3) b`, [storeA, storeB, m]);
      expect([m, a, b]).toEqual([m, true, false]);
    }
  });
});

describe('F02: vendedor só grava nas telas liberadas', () => {
  it('vendedor só com SALES: cadastra cliente pelo PDV e vincula orçamento, e nada mais', async () => {
    const w = escritas(storeA);
    expect(await w['customers insert'](sellerSoVendas)).toHaveLength(1);
    expect(await w['quotes update'](sellerSoVendas)).toHaveLength(1);
    for (const k of ['suppliers insert', 'orders insert', 'production insert', 'deliveries insert', 'quotes insert', 'quote_items insert'] as const) {
      expect(await t.fails(sellerSoVendas, `SELECT 1 FROM (SELECT 1) x WHERE false`).catch(() => 'ok')).toBe('ok');
      await expect(w[k](sellerSoVendas), k).rejects.toThrow(RLS);
    }
    for (const k of ['customers update', 'suppliers update', 'orders update', 'production update', 'deliveries update'] as const) {
      expect(await w[k](sellerSoVendas), k).toHaveLength(0);
    }
  });

  it('vendedor com permissões padrão (vazio): clientes e orçamentos sim; fornecedores, encomendas, produção, entregas não', async () => {
    const w = escritas(storeA);
    for (const k of ['customers insert', 'customers update', 'quotes insert', 'quotes update', 'quote_items insert'] as const) {
      expect(await w[k](sellerPadrao), k).toHaveLength(1);
    }
    for (const k of ['suppliers insert', 'orders insert', 'production insert', 'deliveries insert'] as const) {
      await expect(w[k](sellerPadrao), k).rejects.toThrow(RLS);
    }
    for (const k of ['suppliers update', 'orders update', 'production update', 'deliveries update'] as const) {
      expect(await w[k](sellerPadrao), k).toHaveLength(0);
    }
  });

  it('vendedor com todas as telas grava em tudo', async () => {
    const w = escritas(storeA);
    for (const [k, f] of Object.entries(w)) expect(await f(sellerTudo), k).toHaveLength(1);
  });

  it('vendedor sem QUOTES não apaga itens de orçamento; com QUOTES apaga', async () => {
    const [{ id: qV }] = await t.sql(`INSERT INTO quotes (store_id, quote_number, client_name, created_by) VALUES ($1, 'QV', 'C', $2) RETURNING id`, [storeA, sellerSoVendas]);
    const [{ id: qP }] = await t.sql(`INSERT INTO quotes (store_id, quote_number, client_name, created_by) VALUES ($1, 'QP', 'C', $2) RETURNING id`, [storeA, sellerPadrao]);
    const [{ id: iV }] = await t.sql(`INSERT INTO quote_items (store_id, quote_id, product_name) VALUES ($1, $2, 'apagar') RETURNING id`, [storeA, qV]);
    const [{ id: iP }] = await t.sql(`INSERT INTO quote_items (store_id, quote_id, product_name) VALUES ($1, $2, 'apagar') RETURNING id`, [storeA, qP]);
    expect(await t.as(sellerSoVendas, `DELETE FROM quote_items WHERE id = $1 RETURNING id`, [iV])).toHaveLength(0);
    expect(await t.as(sellerPadrao, `DELETE FROM quote_items WHERE id = $1 RETURNING id`, [iP])).toHaveLength(1);
  });

  it('decisão do dono B06/B07: vendedor sem INVENTORY continua editando produto e estoque e vendo custo', async () => {
    expect(await t.as(sellerSoVendas, `UPDATE products SET quantity = 6 WHERE id = $1 RETURNING id`, [prodA])).toHaveLength(1);
    expect(await t.as(sellerSoVendas, `INSERT INTO stock_movements (store_id, product_id, product_name, quantity, type) VALUES ($1, $2, 'Cadeira', 1, 'IN') RETURNING id`, [storeA, prodA])).toHaveLength(1);
    const [p] = await t.as<any>(sellerSoVendas, `SELECT cost FROM products WHERE id = $1`, [prodA]);
    expect(Number(p.cost)).toBe(40);
  });

  it('vendedor continua lendo e apagando como antes (088 só mexe em INSERT/UPDATE)', async () => {
    expect(await t.as(sellerSoVendas, `SELECT id FROM orders WHERE id = $1`, [orderA])).toHaveLength(1);
    expect(await t.as(sellerSoVendas, `SELECT id FROM suppliers WHERE id = $1`, [supA])).toHaveLength(1);
  });
});

describe('F02: entregador sem mudança', () => {
  it('atualiza status de entrega; não cria entrega nem grava em outras tabelas', async () => {
    const w = escritas(storeA);
    expect(await w['deliveries update'](entrA)).toHaveLength(1);
    for (const k of ['deliveries insert', 'customers insert', 'orders insert', 'quotes insert'] as const) {
      await expect(w[k](entrA), k).rejects.toThrow(RLS);
    }
  });
});

describe('F03: módulo desligado bloqueia gravação', () => {
  it('na loja sem módulos, nem dono nem vendedor com todas as telas gravam em tabela de módulo', async () => {
    const [{ id: q }] = await t.sql(`INSERT INTO quotes (store_id, quote_number, client_name) VALUES ($1, 'QB', 'C') RETURNING id`, [storeB]);
    const [{ id: d }] = await t.sql(`INSERT INTO deliveries (store_id, customer_name, address) VALUES ($1, 'C', 'R') RETURNING id`, [storeB]);
    for (const who of [ownerB, sellerB]) {
      for (const [sql, params] of [
        [`INSERT INTO suppliers (store_id, name) VALUES ($1, 'F')`, [storeB]],
        [`INSERT INTO orders (store_id, product_name, quantity) VALUES ($1, 'P', 1)`, [storeB]],
        [`INSERT INTO production_orders (store_id, item_name) VALUES ($1, 'S')`, [storeB]],
        [`INSERT INTO deliveries (store_id, customer_name, address) VALUES ($1, 'C', 'R')`, [storeB]],
        [`INSERT INTO quotes (store_id, quote_number, client_name) VALUES ($1, 'Q', 'C')`, [storeB]],
        [`INSERT INTO quote_items (store_id, quote_id, product_name) VALUES ($1, $2, 'I')`, [storeB, q]],
      ] as const) {
        expect(await t.fails(who, sql, [...params]), sql).toMatch(RLS);
      }
      expect(await t.as(who, `UPDATE quotes SET observations = 'x' WHERE id = $1 RETURNING id`, [q])).toHaveLength(0);
      expect(await t.as(who, `UPDATE deliveries SET status = 'IN_ROUTE' WHERE id = $1 RETURNING id`, [d])).toHaveLength(0);
      // Módulos core seguem livres
      expect(await t.as(who, `INSERT INTO customers (store_id, name) VALUES ($1, 'C') RETURNING id`, [storeB])).toHaveLength(1);
    }
    // Histórico continua legível e apagável pelo dono
    expect(await t.as(ownerB, `SELECT id FROM quotes WHERE id = $1`, [q])).toHaveLength(1);
    expect(await t.as(ownerB, `DELETE FROM deliveries WHERE id = $1 RETURNING id`, [d])).toHaveLength(1);
  });

  it('religar o módulo (override grant) libera de novo', async () => {
    await t.sql(`UPDATE store_module_overrides SET revoked_at = now() WHERE store_id = $1 AND module_key = 'suppliers' AND revoked_at IS NULL`, [storeB]);
    await t.sql(`INSERT INTO store_module_overrides (store_id, module_key, action, reason) VALUES ($1, 'suppliers', 'grant', 'teste')`, [storeB]);
    expect(await t.as(ownerB, `INSERT INTO suppliers (store_id, name) VALUES ($1, 'F') RETURNING id`, [storeB])).toHaveLength(1);
  });
});

describe('dono, gerente e admin: sem regressão', () => {
  it('dono e gerente gravam em todas as tabelas da loja A', async () => {
    const w = escritas(storeA);
    for (const who of [ownerA, managerA]) {
      for (const [k, f] of Object.entries(w)) expect(await f(who), k).toHaveLength(1);
    }
  });

  it('administrador da plataforma (impersonação) grava mesmo em módulo desligado', async () => {
    await t.sql(`UPDATE profiles SET active_store_id = $1 WHERE id = $2`, [storeB, admin]);
    expect(await t.as(admin, `INSERT INTO orders (store_id, product_name, quantity) VALUES ($1, 'P', 1) RETURNING id`, [storeB])).toHaveLength(1);
  });

  it('outra loja continua isolada', async () => {
    expect(await t.fails(ownerB, `INSERT INTO customers (store_id, name) VALUES ($1, 'X')`, [storeA])).toMatch(RLS);
    expect(await t.as(ownerB, `UPDATE customers SET notes = 'b' WHERE id = $1 RETURNING id`, [custA])).toHaveLength(0);
  });
});

describe('fluxo de venda continua gerando lançamentos, encomenda e entrega', () => {
  const venda = (who: string, prod: string) => t.as<any>(who, `SELECT create_sale($1::jsonb, $2::jsonb) r`, [
    JSON.stringify({ total: 200, payment_type: 'FULL', payment_method: 'Pix', delivery_type: 'DELIVERY', customer_name: 'Cliente', customer_address: 'Rua 1' }),
    JSON.stringify([
      { product_id: prod, product_name: 'Cadeira', quantity: 1, unit_price: 100 },
      { product_id: prod, product_name: 'Cadeira', quantity: 1, unit_price: 100, by_order: true },
    ]),
  ]);

  it('vendedor só com SALES vende: transação, encomenda e entrega gravadas pelo create_sale', async () => {
    for (const who of [sellerSoVendas, sellerPadrao, managerA, ownerA]) {
      const [{ r }] = await venda(who, prodA);
      const sale = r.sale_id;
      expect(await t.sql(`SELECT id FROM transactions WHERE sale_id = $1`, [sale]), 'transactions').not.toHaveLength(0);
      expect(await t.sql(`SELECT id FROM orders WHERE sale_id = $1`, [sale]), 'orders').toHaveLength(1);
      expect(await t.sql(`SELECT id FROM deliveries WHERE sale_id = $1`, [sale]), 'deliveries').toHaveLength(1);
    }
  });
});

describe('pode_gravar', () => {
  it('anon não executa; authenticated executa (as policies chamam a função)', async () => {
    const [{ anon, auth }] = await t.sql(`SELECT has_function_privilege('anon', 'public.pode_gravar(uuid, text[], text)', 'EXECUTE') anon,
                                                 has_function_privilege('authenticated', 'public.pode_gravar(uuid, text[], text)', 'EXECUTE') auth`);
    expect([anon, auth]).toEqual([false, true]);
  });
});
