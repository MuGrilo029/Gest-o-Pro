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

const orders = async (id: string) => (await t.sql(`SELECT quantity, status FROM orders WHERE sale_id = $1 ORDER BY quantity`, [id])).map(o => `${o.status}:${o.quantity}`);
const flags = async (id: string) => (await t.sql(`SELECT quantity, by_order FROM sale_items WHERE sale_id = $1 ORDER BY by_order, quantity`, [id]))
  .map(i => `${i.by_order ? 'enc' : 'est'}:${i.quantity}`);

describe('by_order não é confiado ao cliente', () => {
  it('forjado em item novo e em item existente com estoque: vira falso, baixa estoque e não gera encomenda', async () => {
    const a = await product(10), b = await product(10);
    const id = await sale([line(a, 1)]);
    await edit(ownerA, id, [line(a, 3, 100, { by_order: true }), line(b, 2, 100, { by_order: true })]);
    expect([await stock(a), await stock(b)]).toEqual([[7], [8]]);
    expect(await orders(id)).toEqual([]);
    expect(await flags(id)).toEqual(['est:2', 'est:3']);
  });

  it('item novo sem saldo vira encomenda mesmo com a flag falsa; encomenda que vira estoque baixa o saldo', async () => {
    const a = await product(10), b = await product(0);
    const id = await sale([line(a, 1)]);
    await edit(ownerA, id, [line(a, 1), line(b, 2, 100, { by_order: false })]);
    expect(await orders(id)).toEqual(['PENDING:2']);
    await t.sql(`UPDATE products SET quantity = 5 WHERE id = $1`, [b]);
    await edit(ownerA, id, [line(a, 1), line(b, 2, 100, { by_order: false })]);
    expect([await stock(b), await orders(id)]).toEqual([[3], []]);
  });

  it('linhas repetidas: cada uma mantém a sua flag e não dá para converter estoque em encomenda', async () => {
    const pid = await product(2);
    const id = await sale([line(pid, 2), line(pid, 1)]);
    expect(await flags(id)).toEqual(['est:2', 'enc:1']);
    for (const items of [[line(pid, 2), line(pid, 1)], [line(pid, 2, 100, { by_order: false }), line(pid, 1, 100, { by_order: true })]]) {
      await edit(ownerA, id, items);
      expect([await flags(id), await stock(pid), await orders(id)]).toEqual([['est:2', 'enc:1'], [0], ['PENDING:1']]);
    }
    const e = await error(edit(ownerA, id, [line(pid, 3, 100, { by_order: true })]));
    expect(e.message).toMatch(/estoque em encomenda/);
  });

  it('reduzir e remover encomenda pendente', async () => {
    const pid = await product(0), other = await product();
    const id = await sale([line(pid, 3), line(other, 1)], { down_payment: 10 });
    await edit(ownerA, id, [line(pid, 1), line(other, 1)]);
    expect(await orders(id)).toEqual(['PENDING:1']);
    await edit(ownerA, id, [line(other, 1)]);
    expect([await orders(id), await stock(pid)]).toEqual([[], [0]]);
  });

  it('módulo de Encomendas desligado: avisa que não registrou a encomenda', async () => {
    const pid = await product(0);
    const id = await sale([line(pid, 1)]);
    await t.sql(`DELETE FROM orders WHERE sale_id = $1`, [id]);
    await t.sql(`INSERT INTO store_module_overrides (store_id, module_key, action, reason) VALUES ($1, 'orders', 'revoke', 'teste')`, [storeA]);
    try {
      const r = await edit(ownerA, id, [line(pid, 2)]);
      expect(r.warnings.join()).toMatch(/encomenda de Sofá não foi registrada/);
      expect(await orders(id)).toEqual([]);
    } finally {
      await t.sql(`DELETE FROM store_module_overrides WHERE store_id = $1`, [storeA]);
    }
  });
});

describe('variação e produto inválidos', () => {
  const FOREIGN = '33333333-3333-4333-8333-333333333333';

  it('serviço com variação de outro produto é recusado', async () => {
    const base = await product(), pid = await product(10, [6, 4]);
    const id = await sale([line(base, 1)]);
    for (const p of [base, null]) {
      const svc = line(p, 1, 100, { category: 'Serviços', variant_id: FOREIGN });
      expect((await error(edit(ownerA, id, [line(base, 1), svc]))).message).toMatch(/não pertence ao produto/);
    }
    await edit(ownerA, id, [line(base, 1), line(pid, 1, 100, { category: 'Serviços', variant_id: V1 })]);
    expect(await stock(pid)).toEqual([10, 6, 4]);
  });

  it('variação de outro produto ou loja é recusada, mesmo sem diferença de estoque', async () => {
    const pid = await product(0), base = await product();
    const id = await sale([line(base, 1)]);
    const e = await error(edit(ownerA, id, [line(base, 1), line(pid, 1, 100, { variant_id: FOREIGN })]));
    expect(e.message).toMatch(/não pertence ao produto/);
  });

  it('variação removida do produto: devolve ao total, mantém [] e não deixa aumentar', async () => {
    const pid = await product(10, [6, 4]);
    const id = await sale([azul(pid, 2)], { down_payment: 10 });
    await t.sql(`UPDATE products SET variants = '[]'::jsonb WHERE id = $1`, [pid]);
    expect((await error(edit(ownerA, id, [azul(pid, 3)]))).hint).toBe('NO_STOCK');
    const r = await edit(ownerA, id, [azul(pid, 1)]);
    expect(r.warnings.join()).toMatch(/não existe mais/);
    const [p] = await t.sql(`SELECT quantity, variants FROM products WHERE id = $1`, [pid]);
    expect([p.quantity, p.variants]).toEqual([9, []]);
  });

  it('produto com variações exige a variação para item novo ou aumento; item antigo sem ela segue editável', async () => {
    const pid = await product(10), base = await product();
    const id = await sale([line(pid, 2)], { down_payment: 10 });
    await t.sql(`UPDATE products SET variants = $2::jsonb WHERE id = $1`, [pid, JSON.stringify([{ id: V1, name: 'Azul', quantity: 8 }])]);
    await edit(ownerA, id, [line(pid, 2, 150)]);
    expect((await error(edit(ownerA, id, [line(pid, 3, 150)]))).message).toMatch(/Escolha a variação/);
    const other = await sale([line(base, 1)]);
    expect((await error(edit(ownerA, other, [line(base, 1), line(pid, 1)]))).message).toMatch(/Escolha a variação/);
    await edit(ownerA, id, [line(pid, 1, 150)]);
    expect(await stock(pid)).toEqual([9, 8]);
  });

  it('produto que saiu da loja: recusa em vez de pular o estoque', async () => {
    const pid = await product();
    const id = await sale([line(pid, 2), line(await product(), 1)], { down_payment: 10 });
    await t.sql(`UPDATE products SET store_id = $2 WHERE id = $1`, [pid, storeB]);
    expect((await error(edit(ownerA, id, [line(null, 1)]))).hint).toBe('NO_STOCK');
  });

  it('anônimo não tem EXECUTE', async () => {
    const [r] = await t.sql(`SELECT has_function_privilege('anon', 'public.edit_sale(uuid,jsonb,jsonb,jsonb,boolean)', 'EXECUTE') a,
                                    has_function_privilege('authenticated', 'public.edit_sale(uuid,jsonb,jsonb,jsonb,boolean)', 'EXECUTE') u`);
    expect([r.a, r.u]).toEqual([false, true]);
  });

  it('dry_run não altera as variações', async () => {
    const pid = await product(10, [6, 4]);
    const id = await sale([azul(pid, 2)]);
    const before = await snapshot(id, pid);
    const r = await edit(ownerA, id, [preto(pid, 3)], {}, { dry: true });
    expect(r.stock.map((x: any) => x.delta).sort()).toEqual([-2, 3]);
    expect(await snapshot(id, pid)).toBe(before);
  });

  it('troca a especificação e reduz a OS pendente, na mesma linha', async () => {
    const svc = (q: number, specs: string) => ({ product_name: 'Estofado', quantity: q, unit_price: 100, category: 'Serviços', service_specs: specs });
    const id = await sale([svc(3, 'couro')], { down_payment: 10 });
    const po = async () => await t.sql(`SELECT id, quantity, specs FROM production_orders WHERE sale_id = $1`, [id]);
    const [first] = await po();
    await edit(ownerA, id, [svc(3, 'linho')]);
    expect(await po()).toEqual([{ id: first.id, quantity: 3, specs: 'linho' }]);
    await edit(ownerA, id, [svc(1, 'linho')]);
    expect(await po()).toEqual([{ id: first.id, quantity: 1, specs: 'linho' }]);
  });
});

describe('dinheiro', () => {
  it('centavos e desconto', async () => {
    const pid = await product();
    const id = await sale([line(pid, 3, 33.33)], { down_payment: 0.01 });
    const r = await edit(ownerA, id, [line(pid, 3, 33.37)], { discount: 0.1, total: 100.01 });
    expect([r.total, r.paid, r.open]).toEqual([100.01, 0.01, 100]);
    expect(await amounts(id)).toEqual(['PAID:0.01', 'PENDING:100']);
    expect((await error(edit(ownerA, id, [line(pid, 1, 10)], { discount: 10.5 }))).message).toMatch(/desconto/);
  });

  it('parcela vencida (LATE) é aberta', async () => {
    const pid = await product();
    const id = await sale([line(pid, 2)], { down_payment: 50 });
    await t.sql(`UPDATE transactions SET status = 'LATE' WHERE sale_id = $1 AND status = 'PENDING'`, [id]);
    await edit(ownerA, id, [line(pid, 3)]);
    expect(await amounts(id)).toEqual(['LATE:250', 'PAID:50']);
    expect(await header(id)).toEqual([300, 'PARTIAL', 50, 250, 'PENDING']);
  });

  it('baixa parcial (linha paga + restante aberto): a paga fica', async () => {
    const pid = await product();
    const id = await sale([line(pid, 3)], { down_payment: 100 });
    await t.sql(`INSERT INTO transactions (store_id, sale_id, description, amount, type, category, status)
                 VALUES ($1, $2, 'Restante', 80, 'INCOME', 'Vendas', 'PAID')`, [storeA, id]);
    await t.sql(`UPDATE transactions SET amount = 120 WHERE sale_id = $1 AND status = 'PENDING'`, [id]);
    const r = await edit(ownerA, id, [line(pid, 2)]);
    expect([r.paid, r.open]).toEqual([180, 20]);
    expect(await amounts(id)).toEqual(['PAID:80', 'PAID:100', 'PENDING:20']);
  });

  it('sem due_date usa hoje; com data de entrega usa a entrega', async () => {
    const pid = await product();
    const a = await sale([line(pid, 1)]), b = await sale([line(pid, 1)]);
    await edit(ownerA, a, [line(pid, 2)]);
    await edit(ownerA, b, [line(pid, 2)], { delivery_date: '2027-03-15' });
    const due = async (id: string) => (await txs(id)).find(x => x[1] === 'PENDING')![2];
    expect(await due(a)).toBe((await t.sql(`SELECT CURRENT_DATE::text d`))[0].d);
    expect(await due(b)).toBe('2027-03-15');
  });

  /** Muda valor: LOCKED e nada muda. Muda só o cliente: passa, sem tocar em pagamento nem Financeiro. */
  async function onlyCustomer(id: string, pid: string, qty: number, message: RegExp) {
    const before = await snapshot(id, pid);
    const { paid, total } = await edit(ownerA, id, [line(pid, qty)], {}, { dry: true, expected: {} });
    const expected = { paid, total };
    for (const dry of [true, false]) {
      for (const items of [[line(pid, qty + 1)], [line(pid, qty, 90)]]) {
        const e = await error(edit(ownerA, id, items, {}, { dry, expected }));
        expect([e.hint, e.message]).toEqual(['LOCKED', expect.stringMatching(message)]);
      }
    }
    expect(await snapshot(id, pid)).toBe(before);
    const money = [await header(id), await amounts(id)];
    const r = await edit(ownerA, id, [line(pid, qty)], { customer_name: 'Ana', customer_phone: '1' }, { expected });
    expect(r.warnings.join()).toMatch(/só nome e dados do cliente/);
    expect([await header(id), await amounts(id)]).toEqual(money);
    expect((await t.sql(`SELECT customer_name FROM sales WHERE id = $1`, [id]))[0].customer_name).toBe('Ana');
  }

  it('venda antiga sem lançamento: só o cliente é editável', async () => {
    const pid = await product();
    const id = await sale([line(pid, 3)], { down_payment: 100 });
    await t.sql(`DELETE FROM transactions WHERE sale_id = $1`, [id]);
    await onlyCustomer(id, pid, 3, /não tem lançamento/);
  });

  it.each(['Diferença Venda #x', 'Restante'])('linha forjada "%s" em venda antiga não libera a edição', async (description) => {
    const pid = await product();
    const id = await sale([line(pid, 3)], { down_payment: 100 });
    await t.sql(`DELETE FROM transactions WHERE sale_id = $1`, [id]);
    await t.sql(`INSERT INTO transactions (store_id, sale_id, description, amount, type, category, status)
                 VALUES ($1, $2, $3, 300, 'INCOME', 'Vendas', 'PENDING')`, [storeA, id, description]);
    await onlyCustomer(id, pid, 3, /não confere/);
  });

  it.each([
    ['lançamento apagado', `DELETE FROM transactions WHERE sale_id = $1 AND status = 'PENDING'`],
    ['status fora do vocabulário', `UPDATE transactions SET status = 'CANCELED' WHERE sale_id = $1 AND status = 'PENDING'`],
    ['cabeçalho indica mais pago que o Financeiro', `UPDATE transactions SET status = 'PENDING' WHERE sale_id = $1`],
  ])('%s: só o cliente é editável', async (_, sql) => {
    const pid = await product();
    const id = await sale([line(pid, 3)], { down_payment: 100 });
    await t.sql(sql, [id]);
    await onlyCustomer(id, pid, 3, /não confere/);
  });

  it('depois de pagar o acréscimo, o pago soma entrada e parcela; down + restante = total', async () => {
    const pid = await product();
    const id = await sale([line(pid, 2)], { down_payment: 100 });
    await t.sql(`UPDATE transactions SET status = 'PAID' WHERE sale_id = $1`, [id]);
    await edit(ownerA, id, [line(pid, 3)]);
    expect(await header(id)).toEqual([300, 'PARTIAL', 200, 100, 'PENDING']);
    expect((await error(edit(ownerA, id, [line(pid, 1)]))).hint).toBe('TOTAL_BELOW_PAID');
    await edit(ownerA, id, [line(pid, 4)]);
    expect(await header(id)).toEqual([400, 'PARTIAL', 200, 200, 'PENDING']);
    expect(await amounts(id)).toEqual(['PAID:100', 'PAID:100', 'PENDING:200']);
  });

  it.each([['DELETE', 2], ['INSERT', 4]] as const)('falha no %s da cobrança desfaz tudo', async (op, qty) => {
    const pid = await product();
    const id = await sale([line(pid, 3)], op === 'DELETE' ? { down_payment: 200 } : {});
    await t.sql(`CREATE FUNCTION public.tg_boom() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'boom'; END $$`);
    await t.sql(`CREATE TRIGGER boom BEFORE ${op} ON transactions FOR EACH ROW EXECUTE FUNCTION public.tg_boom()`);
    try {
      const before = await snapshot(id, pid);
      expect((await error(edit(ownerA, id, [line(pid, qty)]))).message).toMatch(/boom/);
      expect(await snapshot(id, pid)).toBe(before);
    } finally {
      await t.sql(`DROP TRIGGER boom ON transactions`);
      await t.sql(`DROP FUNCTION public.tg_boom()`);
    }
  });
});
