// 087: fechamento de segurança (achados-banco.md, B01–B05, B08–B12). Cada papel: dono, gerente, vendedor,
// entregador, outra loja e anônimo.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestDb, type TestDb } from './harness';

let t: TestDb;
let admin: string, ownerA: string, managerA: string, sellerA: string, entrA: string, ownerB: string;
let storeA: string, storeB: string;
let deliveryA: string, txA: string, quoteSeller: string;

const RLS = /row-level security|permission denied/;

beforeAll(async () => {
  t = await createTestDb();
  admin = await t.createUser('admin@teste.local', { platformAdmin: true });
  ownerA = await t.createUser('dono.a@teste.local');
  managerA = await t.createUser('gerente.a@teste.local');
  sellerA = await t.createUser('vendedor.a@teste.local');
  entrA = await t.createUser('entregador.a@teste.local');
  ownerB = await t.createUser('dono.b@teste.local');
  storeA = await t.createStore('Loja A', ownerA, { plan: 'avancado' });
  storeB = await t.createStore('Loja B', ownerB, { plan: 'avancado' });
  await t.addMember(storeA, managerA, 'MANAGER');
  await t.addMember(storeA, sellerA, 'SELLER');
  await t.sql(`UPDATE public.store_members SET permissions = ARRAY['DASHBOARD','SALES','SALES_HISTORY','QUOTES','CUSTOMERS','DELIVERIES'] WHERE store_id = $1 AND user_id = $2`, [storeA, sellerA]);
  await t.sql(`INSERT INTO public.store_members (store_id, user_id, role) VALUES ($1, $2, 'ENTREGADOR')`, [storeA, entrA]);
  await t.sql(`UPDATE public.profiles SET active_store_id = $1 WHERE id = $2`, [storeA, entrA]);
  [{ id: deliveryA }] = await t.sql(`INSERT INTO public.deliveries (store_id, customer_name, address, status) VALUES ($1, 'Cliente A', 'Rua 1', 'PENDING') RETURNING id`, [storeA]);
  [{ id: txA }] = await t.sql(`INSERT INTO public.transactions (store_id, description, amount, type) VALUES ($1, 'Aluguel', 100, 'EXPENSE') RETURNING id`, [storeA]);
  [{ id: quoteSeller }] = await t.sql(`INSERT INTO public.quotes (store_id, quote_number, client_name, subtotal, created_by) VALUES ($1, 'Q1', 'Cliente', 10, $2) RETURNING id`, [storeA, sellerA]);
}, 120_000);

afterAll(async () => { await t?.close(); });

const put = (who: string | null, bucket: string, name: string) =>
  t.as(who, `INSERT INTO storage.objects (bucket_id, name) VALUES ($1, $2) RETURNING id`, [bucket, name]);
const putFails = (who: string | null, bucket: string, name: string) =>
  t.fails(who, `INSERT INTO storage.objects (bucket_id, name) VALUES ($1, $2)`, [bucket, name]);

describe('B01: anexos de produção só dono e gerente', () => {
  it('dono e gerente enviam, leem e trocam; vendedor, entregador e outra loja não', async () => {
    await put(ownerA, 'producao-anexos', `${storeA}/os/ficha-dono.pdf`);
    await put(managerA, 'producao-anexos', `${storeA}/os/ficha-gerente.pdf`);
    expect(await putFails(sellerA, 'producao-anexos', `${storeA}/os/v.pdf`)).toMatch(RLS);
    expect(await putFails(entrA, 'producao-anexos', `${storeA}/os/e.pdf`)).toMatch(RLS);
    expect(await putFails(ownerB, 'producao-anexos', `${storeA}/os/b.pdf`)).toMatch(RLS);
    expect(await putFails(null, 'producao-anexos', `${storeA}/os/anon.pdf`)).toMatch(RLS);
    const ler = (who: string) => t.as(who, `SELECT name FROM storage.objects WHERE bucket_id = 'producao-anexos'`);
    expect(await ler(ownerA)).toHaveLength(2);
    expect(await ler(managerA)).toHaveLength(2);
    expect(await ler(sellerA)).toHaveLength(0);
    expect(await ler(entrA)).toHaveLength(0);
    expect(await ler(ownerB)).toHaveLength(0);
    expect(await t.as(sellerA, `UPDATE storage.objects SET metadata = '{}' WHERE bucket_id = 'producao-anexos' RETURNING id`)).toHaveLength(0);
    expect(await t.as(managerA, `UPDATE storage.objects SET metadata = '{}' WHERE bucket_id = 'producao-anexos' RETURNING id`)).toHaveLength(2);
  });
});

describe('B02/F04 e B03: bucket products', () => {
  it('limite de 5 MB e só JPEG, PNG e WebP; continua público', async () => {
    const [b] = await t.sql(`SELECT public, file_size_limit, allowed_mime_types FROM storage.buckets WHERE id = 'products'`);
    expect(b).toEqual({ public: true, file_size_limit: 5242880, allowed_mime_types: ['image/jpeg', 'image/png', 'image/webp'] });
  });

  it('dono, gerente e vendedor gravam na pasta da própria loja; entregador e outra loja não', async () => {
    await put(ownerA, 'products', `${storeA}/sofa.jpg`);
    await put(sellerA, 'products', `${storeA}/mesa.webp`);
    expect(await putFails(entrA, 'products', `${storeA}/x.jpg`)).toMatch(RLS);
    expect(await putFails(sellerA, 'products', `${storeB}/x.jpg`)).toMatch(RLS);
    expect(await putFails(sellerA, 'products', `x.jpg`)).toMatch(RLS);
    expect(await putFails(ownerB, 'products', `${storeA}/x.jpg`)).toMatch(RLS);
    expect(await t.as(entrA, `SELECT id FROM storage.objects WHERE bucket_id = 'products'`)).toHaveLength(0);
    expect(await t.as(entrA, `DELETE FROM storage.objects WHERE bucket_id = 'products' RETURNING id`)).toHaveLength(0);
    expect(await t.as(managerA, `SELECT id FROM storage.objects WHERE bucket_id = 'products'`)).toHaveLength(2);
  });
});

describe('B04: cancelar entrega só dono e gerente', () => {
  it('vendedor não cancela; muda outro status; gerente cancela; servidor sem usuário passa', async () => {
    expect(await t.fails(sellerA, `UPDATE deliveries SET status = 'CANCELED' WHERE id = $1`, [deliveryA])).toMatch(/dono ou o gerente/);
    expect(await t.as(sellerA, `UPDATE deliveries SET status = 'IN_ROUTE' WHERE id = $1 RETURNING id`, [deliveryA])).toHaveLength(1);
    expect(await t.fails(entrA, `UPDATE deliveries SET status = 'CANCELED' WHERE id = $1`, [deliveryA])).toMatch(/em rota ou entregue/);
    expect(await t.as(managerA, `UPDATE deliveries SET status = 'CANCELED' WHERE id = $1 RETURNING id`, [deliveryA])).toHaveLength(1);
    // Já cancelada: vendedor ainda edita observação sem esbarrar no gatilho.
    expect(await t.as(sellerA, `UPDATE deliveries SET notes = 'ok' WHERE id = $1 RETURNING id`, [deliveryA])).toHaveLength(1);
    await t.sql(`UPDATE deliveries SET status = 'PENDING' WHERE id = $1`, [deliveryA]);
    await t.sql(`UPDATE deliveries SET status = 'CANCELED' WHERE id = $1`, [deliveryA]);
    await t.sql(`UPDATE deliveries SET status = 'PENDING' WHERE id = $1`, [deliveryA]);
    expect(await t.as(ownerA, `UPDATE deliveries SET status = 'CANCELED' WHERE id = $1 RETURNING id`, [deliveryA])).toHaveLength(1);
  });
});

describe('B05: pagamentos de lançamento', () => {
  it('vendedor e entregador não inserem; gerente insere; outra loja não', async () => {
    const ins = `INSERT INTO transaction_payments (transaction_id, amount, store_id) VALUES ($1, 10, $2) RETURNING id`;
    expect(await t.fails(sellerA, ins, [txA, storeA])).toMatch(RLS);
    expect(await t.fails(entrA, ins, [txA, storeA])).toMatch(RLS);
    expect(await t.fails(ownerB, ins, [txA, storeA])).toMatch(RLS);
    expect(await t.as(managerA, ins, [txA, storeA])).toHaveLength(1);
    expect(await t.as(sellerA, `SELECT id FROM transaction_payments`)).toHaveLength(0);
    expect(await t.as(ownerA, `SELECT id FROM transaction_payments`)).toHaveLength(1);
  });
});

describe('B08: grupos de categoria só dono e gerente gravam', () => {
  it('vendedor não cria nem edita; todos da loja leem', async () => {
    expect(await t.fails(sellerA, `INSERT INTO category_groups (name, store_id) VALUES ('X', $1)`, [storeA])).toMatch(RLS);
    await t.as(managerA, `INSERT INTO category_groups (name, store_id) VALUES ('Despesas fixas', $1)`, [storeA]);
    expect(await t.as(sellerA, `UPDATE category_groups SET name = 'Y' RETURNING id`)).toHaveLength(0);
    expect(await t.as(ownerA, `UPDATE category_groups SET name = 'Fixas' RETURNING id`)).toHaveLength(1);
    expect(await t.as(sellerA, `SELECT name FROM category_groups`)).toEqual([{ name: 'Fixas' }]);
    expect(await t.as(ownerB, `SELECT name FROM category_groups`)).toHaveLength(0);
  });
});

describe('B09: vendedor não passa o orçamento para outra pessoa', () => {
  it('created_by de outro ou nulo é recusado; editar o próprio passa; gerente reatribui', async () => {
    expect(await t.fails(sellerA, `UPDATE quotes SET created_by = $1 WHERE id = $2`, [managerA, quoteSeller])).toMatch(RLS);
    expect(await t.fails(sellerA, `UPDATE quotes SET created_by = NULL WHERE id = $1`, [quoteSeller])).toMatch(RLS);
    expect(await t.as(sellerA, `UPDATE quotes SET subtotal = 20 WHERE id = $1 RETURNING id`, [quoteSeller])).toHaveLength(1);
    expect(await t.as(managerA, `UPDATE quotes SET created_by = $1 WHERE id = $2 RETURNING id`, [managerA, quoteSeller])).toHaveLength(1);
  });
});

describe('B10: dono e gerente removem entregador', () => {
  it('vendedor não remove; gerente remove entregador; gerente não remove dono', async () => {
    expect(await t.fails(sellerA, `SELECT remove_store_member($1, $2)`, [storeA, entrA])).toMatch(/só removem/);
    expect(await t.fails(managerA, `SELECT remove_store_member($1, $2)`, [storeA, ownerA])).toMatch(/só removem/);
    expect(await t.fails(ownerB, `SELECT remove_store_member($1, $2)`, [storeA, entrA])).toMatch(/só removem/);
    await t.as(managerA, `SELECT remove_store_member($1, $2)`, [storeA, entrA]);
    expect(await t.sql(`SELECT 1 FROM store_members WHERE user_id = $1`, [entrA])).toHaveLength(0);
    const [{ active_store_id }] = await t.sql(`SELECT active_store_id FROM profiles WHERE id = $1`, [entrA]);
    expect(active_store_id).toBeNull();
    // volta para os próximos testes
    await t.sql(`INSERT INTO public.store_members (store_id, user_id, role) VALUES ($1, $2, 'ENTREGADOR')`, [storeA, entrA]);
    await t.sql(`UPDATE public.profiles SET active_store_id = $1 WHERE id = $2`, [storeA, entrA]);
  });
});

describe('B11: trilha de auditoria só pelo servidor', () => {
  it('nem o admin insere direto; o admin continua lendo', async () => {
    expect(await t.fails(admin, `INSERT INTO admin_audit_logs (action, details) VALUES ('forjado', '{}')`)).toMatch(RLS);
    expect(await t.fails(ownerA, `INSERT INTO admin_audit_logs (action, details) VALUES ('forjado', '{}')`)).toMatch(RLS);
    await t.as(admin, `SELECT id FROM admin_audit_logs LIMIT 1`);
  });
});

describe('B12: privilégios de anon e authenticated', () => {
  it('anon não tem privilégio em nenhuma tabela do public (plans inclusive, B13)', async () => {
    const rows = await t.sql(`
      SELECT c.relname, p.privilege_type FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace AND n.nspname = 'public',
             LATERAL unnest(ARRAY['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER']) AS p(privilege_type)
       WHERE c.relkind IN ('r', 'v', 'm', 'p') AND has_table_privilege('anon', c.oid, p.privilege_type)
       ORDER BY 1, 2`);
    expect(rows).toEqual([]);
  });

  it('authenticated sem TRUNCATE, TRIGGER e REFERENCES em tabela do public', async () => {
    const [{ n }] = await t.sql(`
      SELECT count(*)::int n FROM pg_class c JOIN pg_namespace ns ON ns.oid = c.relnamespace AND ns.nspname = 'public'
       WHERE c.relkind IN ('r', 'p')
         AND (has_table_privilege('authenticated', c.oid, 'TRUNCATE') OR has_table_privilege('authenticated', c.oid, 'TRIGGER')
              OR has_table_privilege('authenticated', c.oid, 'REFERENCES'))`);
    expect(n).toBe(0);
  });

  it('anon não executa nenhuma função do public', async () => {
    const rows = await t.sql(`
      SELECT p.proname FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace AND n.nspname = 'public'
       WHERE has_function_privilege('anon', p.oid, 'EXECUTE') ORDER BY 1`);
    expect(rows).toEqual([]);
  });

  it('authenticated não executa função interna (gatilhos, rotinas do servidor e auxiliares definer)', async () => {
    const rows = await t.sql<{ proname: string }>(`
      SELECT p.proname FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace AND n.nspname = 'public'
       WHERE has_function_privilege('authenticated', p.oid, 'EXECUTE')
         AND (p.prorettype = 'trigger'::regtype OR p.prorettype = 'event_trigger'::regtype
              OR p.proname ~ '^(enforce_|tg_|expire_|purge_|process_billing|apply_store_modules|apply_pending|_audit|_require_x|_store_module_on|_push_|_process_)'
              OR p.proname IN ('add_store_member', 'apply_plan_modules_internal'))
       ORDER BY 1`);
    expect(rows.map(r => r.proname)).toEqual([]);
    // apply_plan_modules é RPC do painel: executável, mas recusa quem não é admin.
    expect(await t.fails(ownerA, `SELECT apply_plan_modules($1, 'avancado')`, [storeA])).toMatch(/administrador/);
  });

  it('B13: plans só para logado; o membro segue lendo a loja', async () => {
    expect(await t.fails(null, `SELECT key FROM plans`)).toMatch(/permission denied/);
    expect((await t.as(sellerA, `SELECT key FROM plans`)).length).toBeGreaterThan(0);
    expect(await t.as(sellerA, `SELECT id FROM deliveries`)).toHaveLength(1);
  });
});
