// Migração 100 (edit_sale): editar venda sem cancelar. Só PGlite local.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestDb, type TestDb } from './harness';

let t: TestDb;
let admin: string, ownerA: string, managerA: string, sellerA: string, ownerB: string;
let storeA: string, storeB: string;

beforeAll(async () => {
  t = await createTestDb();
  admin = await t.createUser('admin@teste.local', { platformAdmin: true });
  ownerA = await t.createUser('dono.a@teste.local');
  managerA = await t.createUser('gerente.a@teste.local');
  sellerA = await t.createUser('vendedor.a@teste.local');
  ownerB = await t.createUser('dono.b@teste.local');
  storeA = await t.createStore('Loja A', ownerA, { plan: 'avancado' });
  storeB = await t.createStore('Loja B', ownerB, { plan: 'avancado' });
  await t.addMember(storeA, managerA, 'MANAGER');
  await t.addMember(storeA, sellerA, 'SELLER');
}, 120_000);
afterAll(async () => { await t?.close(); });

const V1 = '11111111-1111-4111-8111-111111111111';
const V2 = '22222222-2222-4222-8222-222222222222';

async function product(qty = 10, variants?: [number, number]) {
  const json = variants ? [{ id: V1, name: 'Azul', quantity: variants[0] }, { id: V2, name: 'Preto', quantity: variants[1] }] : [];
  const [{ id }] = await t.sql(
    `INSERT INTO products (name, price, quantity, variants, has_variations, store_id) VALUES ('Sofá', 100, $1, $2::jsonb, $3, $4) RETURNING id`,
    [qty, JSON.stringify(json), !!variants, storeA]);
  return id as string;
}
const line = (id: string | null, quantity: number, unit_price = 100, extra: object = {}) =>
  ({ product_id: id, product_name: 'Sofá', quantity, unit_price, category: 'Geral', ...extra });
const azul = (id: string, quantity: number, price = 100) => line(id, quantity, price, { variant_id: V1, variant_name: 'Azul' });
const preto = (id: string, quantity: number) => line(id, quantity, 100, { variant_id: V2, variant_name: 'Preto' });

async function sale(items: any[], data: any = {}) {
  const total = items.reduce((a, i) => a + i.quantity * i.unit_price, 0);
  const down = data.down_payment ?? 0;
  const [{ r }] = await t.as(ownerA, `SELECT create_sale($1::jsonb, $2::jsonb) r`, [JSON.stringify({
    customer_name: 'Maria', payment_method: 'PIX', total,
    ...(down ? { payment_type: 'PARTIAL', remaining_amount: total - down, remaining_status: 'PENDING' } : { payment_type: 'FULL' }),
    ...data,
  }), JSON.stringify(items)]);
  return r.sale_id as string;
}

const paid = async (id: string) => Number((await t.sql(
  `SELECT COALESCE(sum(amount), 0) s FROM transactions WHERE sale_id = $1 AND type = 'INCOME' AND status = 'PAID'`, [id]))[0].s);
async function edit(who: string, id: string, items: any[], data: any = {}, opts: { dry?: boolean; expected?: object } = {}) {
  const [s] = await t.sql(`SELECT total FROM sales WHERE id = $1`, [id]);
  const expected = opts.expected ?? { total: Number(s.total), paid: await paid(id) };
  const [{ r }] = await t.as(who, `SELECT edit_sale($1, $2::jsonb, $3::jsonb, $4::jsonb, $5) r`,
    [id, JSON.stringify(data), JSON.stringify(items), JSON.stringify(expected), !!opts.dry]);
  return r;
}
const error = async (p: Promise<unknown>) => {
  try { await p; } catch (e: any) { return { message: String(e.message), hint: e.hint, code: e.code }; }
  throw new Error('era para falhar e passou');
};

const stock = async (id: string) => {
  const [p] = await t.sql(`SELECT quantity, variants FROM products WHERE id = $1`, [id]);
  return [p.quantity, ...(p.variants ?? []).map((v: any) => v.quantity)];
};
const txs = async (id: string) => (await t.sql(
  `SELECT amount, status, due_date::text d FROM transactions WHERE sale_id = $1 AND type = 'INCOME' ORDER BY status, due_date, amount`, [id]))
  .map(x => [Number(x.amount), x.status, x.d]);
const amounts = async (id: string) => (await txs(id)).map(x => `${x[1]}:${x[0]}`);
const header = async (id: string) => {
  const [s] = await t.sql(`SELECT * FROM sales WHERE id = $1`, [id]);
  return [Number(s.total), s.payment_type, Number(s.down_payment), Number(s.remaining_amount), s.remaining_status];
};
/** Foto de tudo o que a edição pode tocar, para provar que nada mudou. */
const snapshot = async (id: string, pid: string) => JSON.stringify(await Promise.all([
  t.sql(`SELECT * FROM sales WHERE id = $1`, [id]),
  t.sql(`SELECT * FROM sale_items WHERE sale_id = $1 ORDER BY id`, [id]),
  t.sql(`SELECT * FROM transactions WHERE sale_id = $1 ORDER BY id`, [id]),
  t.sql(`SELECT * FROM deliveries WHERE sale_id = $1 ORDER BY id`, [id]),
  t.sql(`SELECT * FROM production_orders WHERE sale_id = $1 ORDER BY id`, [id]),
  t.sql(`SELECT * FROM orders WHERE sale_id = $1 ORDER BY id`, [id]),
  t.sql(`SELECT quantity, variants FROM products WHERE id = $1`, [pid]),
  t.sql(`SELECT id FROM stock_movements WHERE product_id = $1 ORDER BY id`, [pid]),
]));

describe('nome, valor e quantidade', () => {
  it('muda o nome do cliente sem mexer em estoque nem valores', async () => {
    const pid = await product();
    const id = await sale([line(pid, 2)], { down_payment: 50 });
    const r = await edit(ownerA, id, [line(pid, 2)], { customer_name: 'João' });
    expect(r.stock).toEqual([]);
    const [s] = await t.sql(`SELECT customer_name FROM sales WHERE id = $1`, [id]);
    expect(s.customer_name).toBe('João');
    const desc = await t.sql(`SELECT description, status FROM transactions WHERE sale_id = $1 ORDER BY status`, [id]);
    expect(desc.map(d => d.description.split(' - ')[1])).toEqual(['Maria', 'João']);
    expect(await amounts(id)).toEqual(['PAID:50', 'PENDING:150']);
  });

  it('exemplo do print: entrada 2000 paga, restante 3930 pendente; muda o valor e a entrada fica', async () => {
    const pid = await product();
    const id = await sale([line(pid, 1, 5930)], { down_payment: 2000 });
    const r = await edit(ownerA, id, [line(pid, 1, 6500)]);
    expect([r.total, r.paid, r.open]).toEqual([6500, 2000, 4500]);
    expect(await amounts(id)).toEqual(['PAID:2000', 'PENDING:4500']);
    expect(await header(id)).toEqual([6500, 'PARTIAL', 2000, 4500, 'PENDING']);
  });

  it('quantidade sobe 2: baixa só 2; desce 3: devolve só 3', async () => {
    const pid = await product(10);
    const id = await sale([line(pid, 2)]);
    expect(await stock(pid)).toEqual([8]);
    expect((await edit(managerA, id, [line(pid, 4)])).stock[0].delta).toBe(2);
    expect(await stock(pid)).toEqual([6]);
    // 200 já pagos: o mínimo possível é 2 unidades.
    await edit(managerA, id, [line(pid, 2)]);
    expect(await stock(pid)).toEqual([8]);
    const mov = await t.sql(`SELECT type, quantity FROM stock_movements WHERE product_id = $1 ORDER BY quantity`, [pid]);
    expect(mov.map(m => `${m.type}:${m.quantity}`)).toEqual(['SALE:-2', 'SALE:-2', 'RETURN:2']);
  });

  it('venda quitada que aumenta: pago intacto e a diferença vira cobrança pendente', async () => {
    const pid = await product();
    const id = await sale([line(pid, 2)]);
    await edit(ownerA, id, [line(pid, 3)], { due_date: '2027-02-10' });
    expect(await txs(id)).toEqual([[200, 'PAID', expect.any(String)], [100, 'PENDING', '2027-02-10']]);
    expect(await header(id)).toEqual([300, 'PARTIAL', 200, 100, 'PENDING']);
  });

  it('remaining_payment_method omitido mantém a forma gravada, com e sem saldo novo', async () => {
    const pid = await product();
    const id = await sale([line(pid, 2)], { down_payment: 50, remaining_payment_method: 'Boleto' });
    await t.sql(`UPDATE transactions SET payment_method = 'Dinheiro' WHERE sale_id = $1 AND status = 'PENDING'`, [id]);
    const method = async () => [
      (await t.sql(`SELECT remaining_payment_method m FROM sales WHERE id = $1`, [id]))[0].m,
      (await t.sql(`SELECT payment_method m FROM transactions WHERE sale_id = $1 AND status = 'PENDING'`, [id]))[0].m,
    ];
    await edit(ownerA, id, [line(pid, 2)], { customer_name: 'Ana' });
    expect(await method()).toEqual(['Boleto', 'Dinheiro']);
    await edit(ownerA, id, [line(pid, 3)]);
    expect(await method()).toEqual(['Boleto', 'Dinheiro']);
  });

  it('remover a diferença inteira apaga a parcela e quita a venda', async () => {
    const pid = await product();
    const id = await sale([line(pid, 3)], { down_payment: 200 });
    await edit(ownerA, id, [line(pid, 2)]);
    expect(await amounts(id)).toEqual(['PAID:200']);
    expect(await header(id)).toEqual([200, 'PARTIAL', 200, 0, 'PAID']);
  });
});

describe('variações', () => {
  it('sobe e desce mexendo na variação certa e no total', async () => {
    const pid = await product(10, [6, 4]);
    const id = await sale([azul(pid, 2)], { down_payment: 100 });
    expect(await stock(pid)).toEqual([8, 4, 4]);
    await edit(ownerA, id, [azul(pid, 4)]);
    expect(await stock(pid)).toEqual([6, 2, 4]);
    await edit(ownerA, id, [azul(pid, 1)]);
    expect(await stock(pid)).toEqual([9, 5, 4]);
    const [item] = await t.sql(`SELECT variant_id, variant_name, quantity FROM sale_items WHERE sale_id = $1`, [id]);
    expect([item.variant_id, item.variant_name, item.quantity]).toEqual([V1, 'Azul', 1]);
  });

  it('troca de variação devolve uma e baixa a outra, mesmo com o total zerado', async () => {
    const pid = await product(3, [2, 2]);
    const id = await sale([azul(pid, 2), preto(pid, 1)]);
    expect(await stock(pid)).toEqual([0, 0, 1]);
    await edit(ownerA, id, [azul(pid, 1), preto(pid, 2)]);
    expect(await stock(pid)).toEqual([0, 1, 0]);
  });

  it('variação sem saldo recusa', async () => {
    const pid = await product(10, [2, 8]);
    const id = await sale([azul(pid, 2)]);
    const e = await error(edit(ownerA, id, [azul(pid, 3)]));
    expect(e.hint).toBe('NO_STOCK');
    expect(await stock(pid)).toEqual([8, 0, 8]);
  });

  it('excluir depois de editar devolve o que ficou na venda', async () => {
    const pid = await product(10, [6, 4]);
    const id = await sale([azul(pid, 2)]);
    await edit(ownerA, id, [azul(pid, 5)]);
    await t.as(ownerA, `SELECT delete_sale($1)`, [id]);
    expect(await stock(pid)).toEqual([10, 6, 4]);
  });
});

describe('várias parcelas', () => {
  async function installments() {
    const pid = await product(50);
    const id = await sale([line(pid, 10)], { down_payment: 100 });
    await t.sql(`UPDATE transactions SET amount = 300, due_date = '2027-02-01' WHERE sale_id = $1 AND status = 'PENDING'`, [id]);
    for (const d of ['2027-03-01', '2027-04-01']) {
      await t.sql(`INSERT INTO transactions (store_id, sale_id, description, amount, type, category, due_date, status)
                   VALUES ($1, $2, 'Parcela', 300, 'INCOME', 'Vendas', $3, 'PENDING')`, [storeA, id, d]);
    }
    return { pid, id };
  }
  const open = async (id: string) => (await txs(id)).filter(x => x[1] === 'PENDING').map(x => `${x[2]}:${x[0]}`);

  it('aumento vai para a última, sem consolidar', async () => {
    const { pid, id } = await installments();
    await edit(ownerA, id, [line(pid, 11)]);
    expect(await open(id)).toEqual(['2027-02-01:300', '2027-03-01:300', '2027-04-01:400']);
  });

  it('redução maior que a última segue para a anterior; a primeira e a paga ficam', async () => {
    const { pid, id } = await installments();
    await edit(ownerA, id, [line(pid, 6)]);
    expect(await open(id)).toEqual(['2027-02-01:300', '2027-03-01:200']);
    expect(await paid(id)).toBe(100);
  });
});

describe('recusas', () => {
  it('total abaixo do pago', async () => {
    const pid = await product();
    const id = await sale([line(pid, 3)], { down_payment: 250 });
    const before = await snapshot(id, pid);
    const e = await error(edit(ownerA, id, [line(pid, 2)]));
    expect(e.hint).toBe('TOTAL_BELOW_PAID');
    expect(await snapshot(id, pid)).toBe(before);
  });

  it('tela desatualizada (pago ou total diferentes)', async () => {
    const pid = await product();
    const id = await sale([line(pid, 2)], { down_payment: 50 });
    for (const expected of [{ total: 200, paid: 0 }, { total: 999, paid: 50 }, {}]) {
      expect((await error(edit(ownerA, id, [line(pid, 3)], {}, { expected }))).hint).toBe('SALE_CHANGED');
    }
  });

  it('falha no meio: o primeiro produto já baixado volta e nada muda', async () => {
    const ids = [await product(10), await product(1)].sort();
    // O produto processado depois (maior id) é o que não tem saldo.
    await t.sql(`UPDATE products SET quantity = 10 WHERE id = $1`, [ids[0]]);
    await t.sql(`UPDATE products SET quantity = 1 WHERE id = $1`, [ids[1]]);
    const id = await sale([line(ids[0], 1), line(ids[1], 1)], { down_payment: 50 });
    const before = [await snapshot(id, ids[0]), await snapshot(id, ids[1])];
    const e = await error(edit(ownerA, id, [line(ids[0], 3), line(ids[1], 5)]));
    expect(e.hint).toBe('NO_STOCK');
    expect([await snapshot(id, ids[0]), await snapshot(id, ids[1])]).toEqual(before);
  });

  it('falha no último passo (lançamento) desfaz estoque, itens e cabeçalho', async () => {
    const pid = await product();
    const id = await sale([line(pid, 2)], { down_payment: 50 });
    await t.sql(`CREATE FUNCTION public.tg_boom() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'boom'; END $$`);
    await t.sql(`CREATE TRIGGER boom BEFORE UPDATE ON transactions FOR EACH ROW EXECUTE FUNCTION public.tg_boom()`);
    try {
      const before = await snapshot(id, pid);
      expect((await error(edit(ownerA, id, [line(pid, 3)]))).message).toMatch(/boom/);
      expect(await snapshot(id, pid)).toBe(before);
    } finally {
      await t.sql(`DROP TRIGGER boom ON transactions`);
      await t.sql(`DROP FUNCTION public.tg_boom()`);
    }
  });

  it('vendedor, outra loja, admin em outra loja e anônimo', async () => {
    const pid = await product();
    const id = await sale([line(pid, 2)]);
    const before = await snapshot(id, pid);
    expect((await error(edit(sellerA, id, [line(pid, 3)]))).code).toBe('42501');
    expect((await error(edit(ownerB, id, [line(pid, 3)]))).code).toBe('42501');
    await t.as(admin, `SELECT set_active_store($1)`, [storeB]);
    expect((await error(edit(admin, id, [line(pid, 3)]))).message).toMatch(/outra loja/);
    expect(await t.fails(null, `SELECT edit_sale($1, '{}', '[]', '{}')`, [id])).toMatch(/permission denied/);
    expect(await snapshot(id, pid)).toBe(before);
  });

  it('produto de outra loja', async () => {
    const pid = await product();
    const id = await sale([line(pid, 2)]);
    const [{ id: other }] = await t.sql(`INSERT INTO products (name, price, quantity, store_id) VALUES ('B', 1, 5, $1) RETURNING id`, [storeB]);
    expect((await error(edit(ownerA, id, [line(other, 2)]))).message).toMatch(/não pertence/);
  });
});

describe('prévia e registros ligados', () => {
  it('dry_run devolve o resultado e não grava', async () => {
    const pid = await product();
    const id = await sale([line(pid, 2)], { down_payment: 50 });
    const before = await snapshot(id, pid);
    const r = await edit(ownerA, id, [line(pid, 5)], { customer_name: 'Outro' }, { dry: true });
    expect([r.total, r.paid, r.open, r.stock[0].delta]).toEqual([500, 50, 450, 3]);
    expect(await snapshot(id, pid)).toBe(before);
  });

  it('entrega pendente acompanha; entregue não reduz e o acréscimo ganha entrega nova', async () => {
    const pid = await product();
    const id = await sale([line(pid, 2)], { delivery_type: 'DELIVERY', customer_address: 'Rua 1' });
    const notes = async () => (await t.sql(`SELECT status, notes, address FROM deliveries WHERE sale_id = $1 ORDER BY status, notes`, [id]))
      .map(d => `${d.status}|${d.notes}|${d.address}`);
    await edit(ownerA, id, [line(pid, 3)], { customer_address: 'Rua 2' });
    expect(await notes()).toEqual(['PENDING|3x Sofá|Rua 2']);
    await t.sql(`UPDATE deliveries SET status = 'DELIVERED' WHERE sale_id = $1`, [id]);
    const locked = await error(edit(ownerA, id, [line(pid, 2)]));
    expect([locked.hint, locked.message]).toEqual(['LOCKED', 'Já entregue: Sofá. Não é possível remover nem reduzir.']);
    const pickup = await error(edit(ownerA, id, [line(pid, 3)], { delivery_type: 'PICKUP' }));
    expect([pickup.hint, pickup.message]).toEqual(['LOCKED', 'Há entrega em rota ou concluída (Sofá): não dá para mudar para retirada.']);
    await edit(ownerA, id, [line(pid, 5)]);
    expect(await notes()).toEqual(['DELIVERED|3x Sofá|Rua 2', 'PENDING|2x Sofá|Rua 2']);
  });

  it('OS pendente acompanha; OS concluída não reduz nem some', async () => {
    const pid = await product();
    const svc = (q: number) => ({ product_name: 'Estofado', quantity: q, unit_price: 100, category: 'Serviços', service_specs: 'x' });
    const id = await sale([svc(2), line(pid, 1)]);
    const po = async () => (await t.sql(`SELECT quantity, status FROM production_orders WHERE sale_id = $1`, [id])).map(p => `${p.status}:${p.quantity}`);
    await edit(ownerA, id, [svc(3), line(pid, 1)]);
    expect(await po()).toEqual(['PENDING:3']);
    await t.sql(`UPDATE production_orders SET status = 'COMPLETED' WHERE sale_id = $1`, [id]);
    expect((await error(edit(ownerA, id, [line(pid, 3)]))).hint).toBe('LOCKED');
    await edit(ownerA, id, [svc(3), line(pid, 2)]);
    expect(await po()).toEqual(['COMPLETED:3']);
  });

  it('encomenda pendente acompanha; já pedida não reduz', async () => {
    const pid = await product(0);
    const id = await sale([line(pid, 2)]);
    const orders = async () => (await t.sql(`SELECT quantity, status FROM orders WHERE sale_id = $1`, [id])).map(o => `${o.status}:${o.quantity}`);
    await edit(ownerA, id, [line(pid, 3, 100, { by_order: true })]);
    expect(await orders()).toEqual(['PENDING:3']);
    expect(await stock(pid)).toEqual([0]);
    await t.sql(`UPDATE orders SET status = 'ORDERED' WHERE sale_id = $1`, [id]);
    expect((await error(edit(ownerA, id, [line(pid, 2, 100, { by_order: true })]))).hint).toBe('LOCKED');
  });

  it('by_order omitido mantém a encomenda e não baixa estoque', async () => {
    const pid = await product(0);
    const id = await sale([line(pid, 2)]);
    await edit(ownerA, id, [line(pid, 2)], { customer_name: 'Ana' });
    expect(await stock(pid)).toEqual([0]);
    expect((await t.sql(`SELECT by_order FROM sale_items WHERE sale_id = $1`, [id]))[0].by_order).toBe(true);
  });

  it('serviço mantém o produto de origem e não mexe em estoque', async () => {
    const pid = await product(10);
    const svc = (q: number) => line(pid, q, 100, { category: 'Serviços' });
    const id = await sale([svc(1)]);
    const r = await edit(ownerA, id, [svc(2)]);
    expect([r.stock, await stock(pid)]).toEqual([[], [10]]);
    expect((await t.sql(`SELECT product_id FROM sale_items WHERE sale_id = $1`, [id]))[0].product_id).toBe(pid);
  });

  it('admin na loja certa edita e fica na auditoria; prévia não audita', async () => {
    await t.as(admin, `SELECT set_active_store($1)`, [storeA]);
    const pid = await product();
    const id = await sale([line(pid, 2)]);
    const logs = async () => (await t.sql(`SELECT count(*)::int n FROM admin_audit_logs WHERE action = 'edit_sale'`))[0].n;
    const n = await logs();
    await edit(admin, id, [line(pid, 3)], {}, { dry: true });
    expect(await logs()).toBe(n);
    await edit(admin, id, [line(pid, 3)]);
    expect(await logs()).toBe(n + 1);
  });

  it('taxa de cartão já lançada fica', async () => {
    await t.sql(`INSERT INTO card_fees (installments, percentage, store_id) VALUES (1, 3, $1)`, [storeA]);
    const pid = await product();
    const id = await sale([line(pid, 1)], { payment_method: 'Cartão Crédito', card_installments: 1, card_fee_amount: 3 });
    await edit(ownerA, id, [line(pid, 2)]);
    const fee = await t.sql(`SELECT amount FROM transactions WHERE sale_id = $1 AND type = 'EXPENSE'`, [id]);
    expect(fee.map(f => Number(f.amount))).toEqual([3]);
  });
});
