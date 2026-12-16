// Fila de cadastros públicos (090): cadastro público não cria loja; só o admin aprova (com plano) ou recusa.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestDb, type TestDb } from './harness';

let t: TestDb;
let admin: string, outsider: string;

beforeAll(async () => {
  t = await createTestDb();
  admin = await t.createUser('admin-fila@teste.local', { platformAdmin: true });
  outsider = await t.createUser('comum-fila@teste.local');
}, 120_000);
afterAll(async () => { await t?.close(); });

/** Cadastro público: conta confirmada com nome no metadata; limites por IP zerados para o teste. */
async function signup(email: string, store = `Loja ${email}`) {
  const id = await t.createUser(email);
  await t.sql(`UPDATE auth.users SET raw_user_meta_data = raw_user_meta_data || jsonb_build_object('full_name', 'Pessoa ' || $2::text) WHERE id = $1`, [id, email]);
  await t.sql(`DELETE FROM signup_rate_limit WHERE scope = 'ip'`);
  const [r] = await t.as<any>(id, 'SELECT start_self_trial($1) v', [store]);
  return { id, result: r.v };
}
const requestOf = async (user: string) => (await t.sql<any>('SELECT * FROM signup_requests WHERE user_id = $1', [user]))[0];
const ownedStores = async (user: string) => t.sql<any>(`SELECT s.* FROM stores s JOIN store_members m ON m.store_id = s.id AND m.role = 'OWNER' WHERE m.user_id = $1`, [user]);
const audit = async (action: string, requestId: string) =>
  t.sql<any>(`SELECT * FROM admin_audit_logs WHERE action = $1 AND details->>'request_id' = $2`, [action, requestId]);

describe('cadastro público entra na fila', () => {
  it('não cria loja nem dá acesso; grava pedido pendente com nome, e-mail e data', async () => {
    const { id, result } = await signup('fila1@teste.local', 'Loja Fila 1');
    expect(result).toBeNull();
    expect(await ownedStores(id)).toHaveLength(0);
    const r = await requestOf(id);
    expect(r).toMatchObject({ status: 'pending', email: 'fila1@teste.local', full_name: 'Pessoa fila1@teste.local', store_name: 'Loja Fila 1' });
    expect(r.created_at).toBeTruthy();
    expect(await t.as<any>(id, 'SELECT * FROM my_stores()')).toHaveLength(0);
    const [mine] = await t.as<any>(id, 'SELECT * FROM my_signup_request()');
    expect(mine).toMatchObject({ status: 'pending', store_name: 'Loja Fila 1' });
  });

  it('repetir o envio não duplica nem consome limite de novo', async () => {
    const { id } = await signup('fila2@teste.local');
    const before = (await t.sql<any>('SELECT count(*)::int n FROM signup_rate_limit'))[0].n;
    await t.as(id, `SELECT start_self_trial('Outro nome')`);
    expect((await t.sql<any>('SELECT count(*)::int n FROM signup_requests WHERE user_id = $1', [id]))[0].n).toBe(1);
    expect((await t.sql<any>('SELECT count(*)::int n FROM signup_rate_limit'))[0].n).toBe(before);
  });

  it('e-mail não confirmado não entra na fila', async () => {
    const [u] = await t.sql<any>(`INSERT INTO auth.users (email) VALUES ('naoconf@teste.local') RETURNING id`);
    expect(await t.fails(u.id, `SELECT start_self_trial('Loja X')`)).toMatch(/Confirme seu e-mail/);
    expect(await requestOf(u.id)).toBeUndefined();
  });

  it('ninguém lê a tabela direto; anônimo não chama nada', async () => {
    expect(await t.fails(outsider, 'SELECT * FROM signup_requests')).toMatch(/permission denied/);
    expect(await t.fails(null, `SELECT start_self_trial('X')`)).toMatch(/permission denied/);
    expect(await t.fails(null, 'SELECT * FROM my_signup_request()')).toMatch(/permission denied/);
  });
});

describe('só o admin decide', () => {
  it('usuário comum não lista, não aprova e não recusa', async () => {
    const { id } = await signup('fila3@teste.local');
    const r = await requestOf(id);
    expect(await t.fails(outsider, 'SELECT * FROM admin_list_signup_requests()')).toMatch(/administrador da plataforma/);
    expect(await t.fails(outsider, `SELECT admin_approve_signup($1, 'inicio')`, [r.id])).toMatch(/administrador da plataforma/);
    expect(await t.fails(id, `SELECT admin_approve_signup($1, 'inicio')`, [r.id])).toMatch(/administrador da plataforma/);
    expect(await t.fails(outsider, `SELECT admin_refuse_signup($1)`, [r.id])).toMatch(/administrador da plataforma/);
    expect((await requestOf(id)).status).toBe('pending');
  });

  it('admin vê a fila com nome, e-mail e data', async () => {
    const list = await t.as<any>(admin, 'SELECT * FROM admin_list_signup_requests()');
    const row = list.find(x => x.email === 'fila1@teste.local');
    expect(row).toMatchObject({ full_name: 'Pessoa fila1@teste.local', store_name: 'Loja Fila 1' });
    expect(row.created_at).toBeTruthy();
  });

  it('APROVAR cria a loja com o plano escolhido, libera o acesso, sai da fila e vai para a auditoria', async () => {
    const { id } = await signup('fila4@teste.local', 'Loja Fila 4');
    const r = await requestOf(id);
    const [{ v }] = await t.as<any>(admin, `SELECT admin_approve_signup($1, 'crescimento', 'trial', NULL) v`, [r.id]);
    const stores = await ownedStores(id);
    expect(stores).toHaveLength(1);
    expect(stores[0]).toMatchObject({ id: v.store_id, name: 'Loja Fila 4', plan: 'crescimento', is_active: true });
    expect(await requestOf(id)).toMatchObject({ status: 'approved', created_store_id: v.store_id, plan: 'crescimento', decided_by: admin });
    const mine = await t.as<any>(id, 'SELECT * FROM my_stores()');
    expect(mine.find(s => s.id === v.store_id)).toMatchObject({ role: 'OWNER' });
    const [access] = await t.as<any>(id, 'SELECT * FROM my_store_access()');
    expect(access.access_ok).toBe(true);
    expect((await t.as<any>(id, 'SELECT store_module_enabled($1, $2) v', [v.store_id, 'boletos']))[0].v).toBe(true);
    const logs = await audit('signup_approved', r.id);
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({ admin_id: admin, store_id: v.store_id });
    expect(logs[0].details).toMatchObject({ plan: 'crescimento', mode: 'trial', email: 'fila4@teste.local' });
    const list = await t.as<any>(admin, 'SELECT * FROM admin_list_signup_requests()');
    expect(list.find(x => x.id === r.id)).toBeUndefined();
    // Segunda decisão no mesmo pedido é recusada; nada duplica.
    expect(await t.fails(admin, `SELECT admin_approve_signup($1, 'inicio')`, [r.id])).toMatch(/PEDIDO_JA_DECIDIDO/);
    expect(await t.fails(admin, `SELECT admin_refuse_signup($1)`, [r.id])).toMatch(/PEDIDO_JA_DECIDIDO/);
    expect(await ownedStores(id)).toHaveLength(1);
  });

  it('aprovação segue as regras do admin: plano inválido e Personalizado em teste são recusados sem mudar nada', async () => {
    const { id } = await signup('fila5@teste.local');
    const r = await requestOf(id);
    expect(await t.fails(admin, `SELECT admin_approve_signup($1, 'premium', 'trial')`, [r.id])).toMatch(/Plano inválido/);
    expect(await t.fails(admin, `SELECT admin_approve_signup($1, 'customizado', 'trial')`, [r.id])).toMatch(/Personalizado/);
    expect((await requestOf(id)).status).toBe('pending');
    expect(await ownedStores(id)).toHaveLength(0);
    const [{ v }] = await t.as<any>(admin, `SELECT admin_approve_signup($1, 'avancado', 'paid', 60) v`, [r.id]);
    const [s] = await ownedStores(id);
    expect(s).toMatchObject({ id: v.store_id, plan: 'avancado', status: 'active' });
  });

  it('RECUSAR tira da fila, mantém a conta sem acesso, audita e não apaga nada', async () => {
    const { id } = await signup('fila6@teste.local');
    const r = await requestOf(id);
    await t.as(admin, `SELECT admin_refuse_signup($1, 'Cadastro duplicado')`, [r.id]);
    expect(await requestOf(id)).toMatchObject({ status: 'refused', reason: 'Cadastro duplicado', decided_by: admin, created_store_id: null });
    expect((await t.sql<any>('SELECT count(*)::int n FROM auth.users WHERE id = $1', [id]))[0].n).toBe(1);
    expect(await ownedStores(id)).toHaveLength(0);
    expect(await t.as<any>(id, 'SELECT * FROM my_stores()')).toHaveLength(0);
    const [mine] = await t.as<any>(id, 'SELECT * FROM my_signup_request()');
    expect(mine.status).toBe('refused');
    // Enviar de novo não reabre o pedido.
    await t.as(id, `SELECT start_self_trial('Loja nova')`);
    expect((await requestOf(id)).status).toBe('refused');
    const logs = await audit('signup_refused', r.id);
    expect(logs).toHaveLength(1);
    expect(logs[0].details).toMatchObject({ email: 'fila6@teste.local', reason: 'Cadastro duplicado' });
    expect((await t.as<any>(admin, 'SELECT * FROM admin_list_signup_requests()')).find(x => x.id === r.id)).toBeUndefined();
  });

  it('conta apagada antes da decisão não é aprovada', async () => {
    const { id } = await signup('fila10@teste.local');
    const r = await requestOf(id);
    await t.sql('DELETE FROM auth.users WHERE id = $1', [id]);
    expect(await t.fails(admin, `SELECT admin_approve_signup($1, 'inicio')`, [r.id])).toMatch(/CONTA_INEXISTENTE/);
  });

  it('conta que perdeu a confirmação ou já virou dona de loja não é aprovada', async () => {
    const { id } = await signup('fila7@teste.local');
    const r = await requestOf(id);
    await t.sql('UPDATE auth.users SET email_confirmed_at = NULL WHERE id = $1', [id]);
    expect(await t.fails(admin, `SELECT admin_approve_signup($1, 'inicio')`, [r.id])).toMatch(/CONTA_NAO_CONFIRMADA/);
    await t.sql('UPDATE auth.users SET email_confirmed_at = now() WHERE id = $1', [id]);
    await t.createStore('Loja paralela', id);
    expect(await t.fails(admin, `SELECT admin_approve_signup($1, 'inicio')`, [r.id])).toMatch(/UMA_LOJA_POR_DONO/);
    expect((await requestOf(id)).status).toBe('pending');
  });

  it('membro (vendedor) de outra loja só é aprovado com confirmação explícita, registrada na auditoria', async () => {
    const dono = await t.createUser('dono-outra@teste.local');
    const loja = await t.createStore('Loja do vendedor', dono, { plan: 'inicio' });
    const { id } = await signup('fila8@teste.local');
    await t.addMember(loja, id, 'SELLER');
    const r = await requestOf(id);
    const row = (await t.as<any>(admin, 'SELECT * FROM admin_list_signup_requests()')).find(x => x.id === r.id);
    expect(row.member_elsewhere).toBe(true);
    expect(await t.fails(admin, `SELECT admin_approve_signup($1, 'inicio')`, [r.id])).toMatch(/MEMBRO_DE_OUTRA_LOJA/);
    expect((await requestOf(id)).status).toBe('pending');
    await t.as(admin, `SELECT admin_approve_signup($1, 'inicio', 'trial', NULL, true)`, [r.id]);
    expect((await requestOf(id)).status).toBe('approved');
    expect((await audit('signup_approved', r.id))[0].details.member_elsewhere_confirmed).toBe(true);
  });

  it('a fila mostra o e-mail atual do login; conta apagada anonimiza o pedido e mantém a auditoria', async () => {
    const { id } = await signup('fila9@teste.local');
    const r = await requestOf(id);
    await t.sql(`UPDATE auth.users SET email = 'fila9-novo@teste.local' WHERE id = $1`, [id]);
    const row = (await t.as<any>(admin, 'SELECT * FROM admin_list_signup_requests()')).find(x => x.id === r.id);
    expect(row.email).toBe('fila9-novo@teste.local');
    await t.as(admin, `SELECT admin_refuse_signup($1)`, [r.id]);
    await t.sql('DELETE FROM auth.users WHERE id = $1', [id]);
    const kept = (await t.sql<any>('SELECT * FROM signup_requests WHERE id = $1', [r.id]))[0];
    expect(kept).toMatchObject({ user_id: null, email: 'conta-apagada', full_name: null, status: 'refused', store_name: expect.any(String) });
    expect(await audit('signup_refused', r.id)).toHaveLength(1);
  });
});

describe('isolamento e limites', () => {
  it('my_signup_request só devolve o pedido de quem chama, sem o motivo da recusa', async () => {
    const a = await signup('idor-a@teste.local', 'Loja A');
    const b = await signup('idor-b@teste.local', 'Loja B');
    const [ra] = await t.as<any>(a.id, 'SELECT * FROM my_signup_request()');
    const rb = await t.as<any>(b.id, 'SELECT * FROM my_signup_request()');
    expect(ra.store_name).toBe('Loja A');
    expect(rb).toHaveLength(1);
    expect(rb[0].store_name).toBe('Loja B');
    expect(Object.keys(ra).sort()).toEqual(['created_at', 'status', 'store_name']);
    expect(await t.as<any>(outsider, 'SELECT * FROM my_signup_request()')).toHaveLength(0);
  });

  it('pendente sem loja não lê linha nenhuma de tabela da loja', async () => {
    const { id } = await signup('semacesso@teste.local');
    const tables = await t.sql<any>(`SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relkind = 'r' AND EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid = c.oid AND a.attname = 'store_id' AND NOT a.attisdropped)`);
    expect(tables.length).toBeGreaterThan(10);
    const leaked: string[] = [];
    for (const { relname } of tables) {
      try {
        const [{ n }] = await t.as<any>(id, `SELECT count(*)::int n FROM public."${relname}"`);
        if (n > 0) leaked.push(`${relname}:${n}`);
      } catch { /* sem permissão de leitura: também bloqueado */ }
    }
    expect(leaked).toEqual([]);
    expect((await t.as<any>(id, 'SELECT current_store_id() id'))[0].id).toBeNull();
    expect(await t.fails(id, `SELECT create_sale('{"total":10,"payment_type":"FULL","payment_method":"PIX"}'::jsonb, '[{"product_name":"X","quantity":1,"unit_price":10}]'::jsonb)`)).toBeTruthy();
  });

  it('limite global de pedidos novos por 24 h', async () => {
    await t.sql(`UPDATE private.app_settings SET value = '0' WHERE key = 'signup_queue_daily_cap'`);
    const id = await t.createUser('limite@teste.local');
    await t.sql(`DELETE FROM signup_rate_limit WHERE scope = 'ip'`);
    expect(await t.fails(id, `SELECT start_self_trial('Loja limite')`)).toMatch(/muitos cadastros hoje/);
    expect(await requestOf(id)).toBeUndefined();
    // Valor inválido vale o padrão 50: não derruba o cadastro.
    await t.sql(`UPDATE private.app_settings SET value = 'abc' WHERE key = 'signup_queue_daily_cap'`);
    const ok = await signup('fila-cap-invalido@teste.local');
    expect(await requestOf(ok.id)).toMatchObject({ status: 'pending' });
    await t.sql(`UPDATE private.app_settings SET value = '50' WHERE key = 'signup_queue_daily_cap'`);
  });
});
