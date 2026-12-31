// 099: job, acesso da loja, isolamento, permissões, exclusão de loja e reversão.
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { id, MIGRATION, setup } from './contasFixasHelper';

const url = new URL(`../../database/migrations/pendentes/${MIGRATION}`, import.meta.url);
const source = readFileSync(url, 'utf8').replace(/\r/g, '');
let x: Awaited<ReturnType<typeof setup>>;
let s: string, owner: string;
beforeAll(async () => { x = await setup(); }, 120_000);
afterAll(async () => { await x?.t.close(); });
beforeEach(async () => {
  await x.t.db.exec('DELETE FROM recurring_bills');   // o job olha todas as lojas: cada teste começa sem regras
  ({ store: s, owner } = await x.store());
  await x.setDay('2027-12-10');
});
const failFor = async (description: string, run: () => Promise<void>) => {
  await x.t.db.exec(`CREATE FUNCTION public.zz_falha() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
    IF NEW.description = '${description}' THEN RAISE EXCEPTION 'falha simulada'; END IF; RETURN NEW; END $$;
    CREATE TRIGGER zz_falha BEFORE INSERT ON transactions FOR EACH ROW EXECUTE FUNCTION public.zz_falha();`);
  try { await run(); } finally { await x.t.db.exec('DROP TRIGGER zz_falha ON transactions; DROP FUNCTION public.zz_falha();'); }
};

describe('job', () => {
  it('em 31/12 não gera o ano seguinte; em 01/01 gera 12 por regra, uma vez só', async () => {
    const a = await x.create(owner, { p_start_month: '2027-12-01' });
    const other = await x.store();
    const b = await x.create(other.owner, { p_start_month: '2028-01-01', p_end_month: '2028-03-01' });
    await x.setNow('2028-01-01T02:59:00Z');
    expect(await x.job()).toMatchObject({ stores: 0, bills_created: 0, failed: 0 });
    await x.setNow('2028-01-01T03:15:00Z');
    const run = await x.job();
    expect(run).toMatchObject({ stores: 2, bills_created: 15, failed: 0, failures: [] });
    expect(run.finished_at).not.toBeNull();
    expect(await x.job()).toMatchObject({ stores: 0, bills_created: 0 });
    expect(await x.months(a.bill.id)).toHaveLength(13);
    expect(await x.months(b.bill.id)).toEqual(['2028-01', '2028-02', '2028-03']);
    expect((await x.accounts(a.bill.id)).at(-1)).toMatchObject({ date: '2028-01-01', due: '2028-12-10' });
  });
  it('só em 3 de janeiro: janeiro nasce do mesmo jeito', async () => {
    const { bill } = await x.create(owner, { p_start_month: '2027-12-01', p_due_day: 1 });
    await x.setDay('2028-01-03');
    expect(await x.job()).toMatchObject({ bills_created: 12 });
    expect((await x.accounts(bill.id))[1].due).toBe('2028-01-01');
  });
  it('falha em uma regra não impede as outras da loja nem as outras lojas; a próxima execução completa', async () => {
    const bad = await x.create(owner, { p_start_month: '2028-01-01', p_description: 'RUIM' });
    const good = await x.create(owner, { p_start_month: '2028-01-01' });
    const other = await x.store();
    const theirs = await x.create(other.owner, { p_start_month: '2028-01-01' });
    await x.setDay('2028-01-01');
    await failFor('RUIM', async () => {
      expect(await x.job()).toMatchObject({ stores: 2, bills_created: 24, failed: 1, failures: [{ bill: bad.bill.id, code: 'P0001' }] });
      expect(await x.rpc(owner, 'generate_my_recurring_bills')).toEqual({ created: 0, processed: 1, failed: 1, more: false });
    });
    expect(await x.months(good.bill.id)).toHaveLength(12);
    expect(await x.months(theirs.bill.id)).toHaveLength(12);
    expect(await x.months(bad.bill.id)).toHaveLength(0);
    expect(await x.job()).toMatchObject({ bills_created: 12, failed: 0 });
  });
  it('falha da loja inteira é contada e as outras seguem', async () => {
    const other = await x.store();
    await x.create(owner, { p_start_month: '2028-01-01' });
    await x.create(other.owner, { p_start_month: '2028-01-01' });
    await x.setDay('2028-01-01');
    // Falha fora do bloco da regra: a listagem da loja quebra.
    const [{ def }] = await x.t.sql<any>(`SELECT pg_get_functiondef('public._recurring_missing_months(uuid,date,date,integer)'::regprocedure) def`);
    const [{ gen }] = await x.t.sql<any>(`SELECT pg_get_functiondef('public._generate_recurring_bill(uuid)'::regprocedure) gen`);
    await x.t.db.exec(`CREATE OR REPLACE FUNCTION public._generate_recurring_bill(p_bill uuid) RETURNS integer LANGUAGE plpgsql SET search_path = '' AS $$
      BEGIN IF (SELECT store_id FROM public.recurring_bills WHERE id = p_bill) = '${s}' THEN RAISE lock_not_available; END IF;
      RETURN public._recurring_create_months(p_bill, ARRAY['2028-01-01'::date]); END $$`);
    try {
      expect(await x.job()).toMatchObject({ stores: 2, bills_created: 1, failed: 1, failures: [{ code: '55P03' }] });
    } finally { await x.t.db.exec(gen); await x.t.db.exec(def); }
    expect(await x.txCount(s)).toBe(0);
    expect(await x.txCount(other.store)).toBe(1);
  });
  it('confirma loja por loja: o que já foi confirmado fica se a execução for interrompida', async () => {
    const other = await x.store();
    await x.create(owner, { p_start_month: '2028-01-01' });
    await x.create(other.owner, { p_start_month: '2028-01-01' });
    await x.setDay('2028-01-01');
    const last = [s, other.store].sort()[1];
    const first = last === s ? other.store : s;
    // Erro no registro da 2ª loja, fora de qualquer tratamento: interrompe a procedure.
    await x.t.db.exec(`CREATE FUNCTION public.zz_para() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.stores = 2 THEN RAISE EXCEPTION 'interrompido'; END IF; RETURN NEW; END $$;
      CREATE TRIGGER zz_para BEFORE UPDATE ON recurring_bill_runs FOR EACH ROW EXECUTE FUNCTION public.zz_para();`);
    try { await expect(x.job()).rejects.toThrow(/interrompido/); }
    // A conexão do pg_cron fecha e solta a trava; aqui a sessão é a mesma.
    finally { await x.t.db.exec('DROP TRIGGER zz_para ON recurring_bill_runs; DROP FUNCTION public.zz_para(); SELECT pg_advisory_unlock_all();'); }
    expect([await x.txCount(first), await x.txCount(last)]).toEqual([12, 0]);
    expect((await x.t.sql<any>('SELECT * FROM recurring_bill_runs ORDER BY id DESC LIMIT 1'))[0]).toMatchObject({ stores: 1, finished_at: null });
    expect(await x.job()).toMatchObject({ stores: 1, bills_created: 12 });
  });
  it('segura a trava enquanto roda e a solta no fim', async () => {
    await x.create(owner, { p_start_month: '2028-01-01' });
    await x.setDay('2028-01-01');
    const locks = () => x.t.sql<any>(`SELECT 1 FROM pg_locks WHERE locktype = 'advisory'`);
    await x.t.db.exec(`CREATE TABLE zz_travas (n integer);
      CREATE FUNCTION public.zz_ve() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
        INSERT INTO public.zz_travas SELECT count(*) FROM pg_catalog.pg_locks WHERE locktype = 'advisory'; RETURN NEW; END $$;
      CREATE TRIGGER zz_ve AFTER UPDATE ON recurring_bill_runs FOR EACH ROW EXECUTE FUNCTION public.zz_ve();`);
    try {
      await x.job();
      expect((await x.t.sql<any>('SELECT min(n) n FROM zz_travas'))[0].n).toBe(1);
    } finally { await x.t.db.exec('DROP TRIGGER zz_ve ON recurring_bill_runs; DROP FUNCTION public.zz_ve(); DROP TABLE zz_travas;'); }
    expect(await locks()).toEqual([]);
  });
  it('consulta de saúde do documento do item 11: avisa sem execução, atrasada ou com falha', async () => {
    const q = readFileSync(new URL('../../docs/contas-fixas-alerta-job.md', import.meta.url), 'utf8').match(/```sql\r?\n([\s\S]*?)```/)![1];
    const alerta = async () => (await x.t.sql<any>(q))[0].alerta;
    await x.t.db.exec('DELETE FROM recurring_bill_runs');
    expect(await alerta()).toBe(true);
    await x.job();
    expect(await alerta()).toBe(false);
    await x.t.db.exec('UPDATE recurring_bill_runs SET failed = 1');
    expect(await alerta()).toBe(true);
    await x.t.db.exec(`UPDATE recurring_bill_runs SET failed = 0, finished_at = now() - interval '27 hours'`);
    expect(await alerta()).toBe(true);
  });
  it('a 099 não agenda nada; a 099b agenda às 03:15 UTC', async () => {
    const jobs = () => x.t.sql<any>(`SELECT schedule, command FROM cron.job WHERE command LIKE '%recurring%'`);
    expect(await jobs()).toEqual([]);
    await x.t.db.exec(readFileSync(new URL('../../database/manual/099b_agendar_contas_fixas.sql.desligado', import.meta.url), 'utf8'));
    expect(await jobs()).toEqual([{ schedule: '15 3 * * *', command: 'CALL public.generate_due_recurring_bills()' }]);
    await x.t.sql(`SELECT cron.unschedule('contas-fixas-diario')`);
  });
});

describe('acesso da loja', () => {
  // Estas regras usam o relógio real (081); só o mês da geração é simulado.
  const cases: [string, string, number][] = [
    ['ativa', `status = 'active'`, 12],
    ['vencida há 3 dias, contrato manual (tolerância)', `valid_until = now() - interval '3 days'`, 12],
    ['vencida há 7 dias', `valid_until = now() - interval '7 days'`, 0],
    ['vencida há 3 dias, sem contrato manual', `valid_until = now() - interval '3 days', billing_mode = 'gateway'`, 0],
    ['teste em andamento', `status = 'trial', trial_ends_at = now() + interval '1 day'`, 12],
    ['teste vencido', `status = 'trial', trial_ends_at = now() - interval '1 hour'`, 0],
    ['suspensa', `status = 'suspended'`, 0],
    ['inativa', `is_active = false`, 0],
  ];
  it.each(cases)('%s', async (_n, set, n) => {
    const { bill } = await x.create(owner, { p_start_month: '2028-01-01' });
    if (set.includes(`'gateway'`)) {
      const [m] = await x.t.sql<any>(`SELECT pg_get_constraintdef(oid) d FROM pg_constraint WHERE conrelid = 'stores'::regclass AND pg_get_constraintdef(oid) LIKE '%billing_mode%'`);
      const other = [...String(m?.d ?? '').matchAll(/'([a-z_]+)'/g)].map(r => r[1]).find(v => v !== 'manual_contract');
      set = set.replace('gateway', other ?? 'gateway');
    }
    await x.t.sql(`UPDATE stores SET ${set} WHERE id = $1`, [s]);
    await x.setDay('2028-01-01');
    expect(await x.job()).toMatchObject({ bills_created: n, failed: 0 });
    if (n === 0) {
      for (const [fn, args] of [['create_recurring_bill', x.createArgs({ p_start_month: '2028-01-01' })], ['generate_my_recurring_bills', {}],
        ['end_recurring_bill', x.endArgs(bill, '2028-02-01')]] as const)
        expect(await x.rpcFails(owner, fn, args), fn).toMatch(/^LOJA_SEM_ACESSO/);
      expect(await x.txCount(s)).toBe(0);
    }
  });
  it('reativada no último dia do mês: gera do mês do retorno em diante', async () => {
    const { bill } = await x.create(owner, { p_start_month: '2028-01-01' });
    await x.t.sql(`UPDATE stores SET status = 'suspended' WHERE id = $1`, [s]);
    await x.setDay('2028-02-15'); await x.job();
    await x.t.sql(`UPDATE stores SET status = 'active' WHERE id = $1`, [s]);
    await x.setDay('2028-03-31');
    expect(await x.rpc(owner, 'generate_my_recurring_bills')).toMatchObject({ created: 10 });
    expect((await x.months(bill.id))[0]).toBe('2028-03');
  });
  it('Financeiro desligado: não gera, não cria e não adia, mas encerra', async () => {
    const { bill } = await x.create(owner, { p_start_month: '2027-12-01', p_end_month: '2028-06-01' });
    const [{ def }] = await x.t.sql<any>(`SELECT pg_get_functiondef('public._store_module_on(uuid,text)'::regprocedure) def`);
    await x.t.db.exec(`CREATE OR REPLACE FUNCTION public._store_module_on(p_store uuid, p_module text) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT p_module <> 'financial' $$`);
    try {
      await x.setDay('2028-01-01');
      expect(await x.job()).toMatchObject({ stores: 0 });
      for (const [fn, args] of [['create_recurring_bill', x.createArgs({ p_start_month: '2028-01-01' })], ['generate_my_recurring_bills', {}],
        ['update_recurring_bill', x.updateArgs(bill, '2028-01-01')], ['create_recurring_bill_month', { p_id: bill.id, p_month: '2028-01-01' }],
        ['end_recurring_bill', x.endArgs(bill, '2028-09-01')]] as const)
        expect(await x.rpcFails(owner, fn, args), fn).toMatch(/^MODULO_DESLIGADO/);
      expect(await x.preview(owner, bill, 'END', '2028-02-01')).toMatchObject({ created: 0 });
      expect(await x.end(owner, bill, '2028-02-01')).toMatchObject({ created: 0, removed: 0 });
    } finally { await x.t.db.exec(def); }
  });
  it('admin da plataforma não grava em loja sem acesso', async () => {
    const admin = await x.t.createUser(`adm-${id()}@teste.local`, { platformAdmin: true });
    await x.t.sql('UPDATE profiles SET active_store_id = $1 WHERE id = $2', [s, admin]);
    expect((await x.create(admin, { p_start_month: '2028-01-01' })).replayed).toBe(false);
    await x.t.sql(`UPDATE stores SET status = 'suspended' WHERE id = $1`, [s]);
    expect(await x.rpcFails(admin, 'create_recurring_bill', x.createArgs({ p_start_month: '2028-01-01' }))).toMatch(/^LOJA_SEM_ACESSO/);
  });
});

describe('isolamento e permissões', () => {
  const calls = (b: any): [string, Record<string, unknown>][] => [
    ['create_recurring_bill', x.createArgs({ p_start_month: '2027-12-01' })],
    ['preview_recurring_bill_change', { p_id: b.id, p_action: 'END', p_month: '2027-12-01' }],
    ['update_recurring_bill', x.updateArgs(b, '2027-12-01')], ['end_recurring_bill', x.endArgs(b, '2027-12-01')],
    ['generate_my_recurring_bills', {}], ['create_recurring_bill_month', { p_id: b.id, p_month: '2027-12-01' }],
  ];
  it('gerente usa tudo; vendedor, entregador e anônimo, nada', async () => {
    const { bill } = await x.create(owner, { p_start_month: '2027-12-01' });
    const [manager, seller, courier] = await Promise.all(['g', 'v', 'e'].map(n => x.t.createUser(`${n}-${id()}@teste.local`)));
    await x.t.addMember(s, manager, 'MANAGER');
    await x.t.addMember(s, seller, 'SELLER');
    await x.t.sql(`INSERT INTO store_members (store_id, user_id, role) VALUES ($1, $2, 'ENTREGADOR')`, [s, courier]);
    await x.t.sql('UPDATE profiles SET active_store_id = $1 WHERE id = $2', [s, courier]);
    for (const who of [seller, courier]) {
      for (const [fn, args] of calls(bill)) expect(await x.rpcFails(who, fn, args), fn).toMatch(/^SEM_PERMISSAO/);
      for (const tab of ['recurring_bills', 'recurring_bill_months']) expect(await x.t.as(who, `SELECT * FROM ${tab}`)).toEqual([]);
    }
    for (const who of [null, 'service'] as const)
      for (const [fn, args] of calls(bill)) expect(await x.rpcFails(who, fn, args), fn).toMatch(/permission denied/);
    for (const who of [null, 'service'] as const)
      for (const tab of ['recurring_bills', 'recurring_bill_months']) expect(await x.t.fails(who, `SELECT * FROM ${tab}`)).toMatch(/permission denied/);
    expect(await x.t.as(manager, 'SELECT id FROM recurring_bills')).toEqual([{ id: bill.id }]);
    expect((await x.update(manager, bill, '2027-12-01')).updated).toBe(1);
  });
  it('outra loja não vê nem alcança a regra', async () => {
    const { bill } = await x.create(owner, { p_start_month: '2027-12-01' });
    const other = await x.store();
    expect(await x.t.as(other.owner, 'SELECT * FROM recurring_bills')).toEqual([]);
    expect(await x.t.as(other.owner, 'SELECT * FROM recurring_bill_months')).toEqual([]);
    for (const [fn, args] of calls(bill).filter(([f]) => !/^(create_recurring_bill|generate_my_recurring_bills)$/.test(f)))
      expect(await x.rpcFails(other.owner, fn, args), fn).toMatch(/^REGRA_NAO_ENCONTRADA/);
    await x.t.as(other.owner, 'SELECT public.generate_my_recurring_bills()');
    expect(await x.txCount(other.store)).toBe(0);
  });
  it('dono não escreve direto nas tabelas nem lê o registro do job', async () => {
    const { bill } = await x.create(owner, { p_start_month: '2027-12-01' });
    for (const q of [`UPDATE recurring_bills SET amount = 1`, `DELETE FROM recurring_bills`, `UPDATE recurring_bill_months SET transaction_id = NULL`, `DELETE FROM recurring_bill_months`,
      `INSERT INTO recurring_bills (id, store_id, description, category, amount, due_day, start_month) VALUES (gen_random_uuid(), '${s}', 'a', 'b', 1, 1, '2027-12-01')`])
      expect(await x.t.fails(owner, q), q).toMatch(/permission denied/);
    for (const who of [owner, null, 'service'] as const) expect(await x.t.fails(who, 'SELECT * FROM recurring_bill_runs')).toMatch(/permission denied/);
    expect(await x.rows(bill.id)).toEqual(['2027-12']);
  });
  it('job e funções internas: recusados para dono, anônimo e service_role', async () => {
    const fns = await x.t.sql<any>(`SELECT p.oid, p.oid::regprocedure::text sig, p.prokind k, p.prosecdef def, p.proconfig cfg FROM pg_proc p
      WHERE p.pronamespace = 'public'::regnamespace AND (p.proname LIKE '%recurring%') ORDER BY 2`);
    const open = fns.filter(f => /^(create|preview|update|end|generate_my)_recurring/.test(f.sig));
    const internal = fns.filter(f => !open.includes(f));
    expect(open).toHaveLength(6);
    expect(internal.length).toBeGreaterThanOrEqual(19);
    for (const role of ['anon', 'authenticated', 'service_role']) {
      for (const f of internal) expect((await x.t.sql<any>('SELECT has_function_privilege($1, $2::oid, \'EXECUTE\') p', [role, f.oid]))[0].p, `${role} ${f.sig}`).toBe(false);
      for (const f of open) expect((await x.t.sql<any>('SELECT has_function_privilege($1, $2::oid, \'EXECUTE\') p', [role, f.oid]))[0].p, `${role} ${f.sig}`).toBe(role === 'authenticated');
    }
    for (const who of [owner, null, 'service'] as const) {
      expect(await x.t.fails(who, 'CALL public.generate_due_recurring_bills()')).toMatch(/permission denied/);
      expect(await x.t.fails(who, 'SELECT * FROM public._generate_store_recurring_bills($1)', [s])).toMatch(/permission denied/);
      expect(await x.t.fails(who, 'SELECT public._generate_recurring_bill($1)', [id()])).toMatch(/permission denied/);
    }
    // search_path fixo em todas, menos na procedure, que faz COMMIT.
    for (const f of fns) {
      if (f.k === 'p') expect(f).toMatchObject({ def: false, cfg: null });
      else expect(f.cfg, f.sig).toEqual(['search_path=""']);
    }
  });
  it('a guarda de papel recusa mesmo com EXECUTE concedido por engano', async () => {
    await x.t.db.exec(`GRANT EXECUTE ON FUNCTION public._generate_recurring_bill(uuid), public._recurring_internal_only() TO service_role`);
    try { expect(await x.t.fails('service', 'SELECT public._generate_recurring_bill($1)', [id()])).toMatch(/^SEM_PERMISSAO/); }
    finally { await x.t.db.exec(`REVOKE EXECUTE ON FUNCTION public._generate_recurring_bill(uuid), public._recurring_internal_only() FROM service_role`); }
    await x.t.db.exec(`CREATE ROLE zz_outro LOGIN SUPERUSER; SET SESSION AUTHORIZATION zz_outro;`);
    try {
      await expect(x.t.db.exec('CALL public.generate_due_recurring_bills()')).rejects.toThrow(/^SEM_PERMISSAO/);
      await expect(x.t.sql('SELECT * FROM public._generate_store_recurring_bills($1)', [s])).rejects.toThrow(/^SEM_PERMISSAO/);
    } finally {
      // No PGlite, RESET não devolve a sessão: é preciso nomear o postgres.
      await x.t.db.exec('SET SESSION AUTHORIZATION postgres; DROP ROLE zz_outro;');
    }
    expect((await x.t.sql<any>('SELECT session_user u'))[0].u).toBe('postgres');
  });
});

describe('exclusão de loja', () => {
  it('apaga regras, meses, contas e modelos sob medida; nada mais entra na loja', async () => {
    const admin = await x.t.createUser(`adm-${id()}@teste.local`, { platformAdmin: true });
    const other = await x.store();
    const theirs = await x.create(other.owner, { p_start_month: '2027-12-01' });
    const { bill } = await x.create(owner, { p_start_month: '2027-12-01' });
    await x.create(owner, { p_start_month: '2028-01-01' });
    await x.t.sql(`INSERT INTO custom_production_models (id, store_id, name) VALUES ('m', $1, 'Modelo')`, [s]);
    const [{ name }] = await x.t.sql<any>('SELECT name FROM stores WHERE id = $1', [s]);
    const [{ r }] = await x.t.as<any>(admin, 'SELECT admin_delete_store($1, $2) r', [s, name]);
    expect(r.rows_deleted).toMatchObject({ recurring_bills: 2, recurring_bill_months: 1, transactions: 1, custom_production_models: 1 });
    expect(await x.months(theirs.bill.id)).toEqual(['2027-12']);
    await expect(x.t.sql(`INSERT INTO recurring_bills (id, store_id, description, category, amount, due_day, start_month) VALUES ($2, $1, 'a', 'b', 1, 1, '2027-12-01')`, [s, bill.id])).rejects.toThrow(/LOJA_EXCLUIDA/);
    await expect(x.t.sql(`INSERT INTO custom_production_models (id, store_id, name) VALUES ('n', $1, 'x')`, [s])).rejects.toThrow(/LOJA_EXCLUIDA/);
    await x.setDay('2028-01-01');
    // Só a outra loja, que não foi excluída, recebe o ano novo.
    expect(await x.job()).toMatchObject({ stores: 1, bills_created: 12, failed: 0 });
    expect(await x.txCount(s)).toBe(0);
  });
  it('a lista é a da 095 mais as duas tabelas, antes de transactions, e todas têm o gatilho', async () => {
    const base = readFileSync(new URL('../../database/migrations/095_modelos_producao_sob_medida.sql', import.meta.url), 'utf8').match(/SELECT ARRAY\[([\s\S]*?)\]/)![1].match(/'(\w+)'/g)!.map(v => v.slice(1, -1));
    const [{ d }] = await x.t.sql<any>('SELECT public._store_delete_tables() d');
    expect(d.filter((n: string) => !n.startsWith('recurring_'))).toEqual(base);
    expect(d.slice(d.indexOf('recurring_bill_months'), d.indexOf('transactions') + 1)).toEqual(['recurring_bill_months', 'recurring_bills', 'transactions']);
    const guards = (await x.t.sql<any>(`SELECT tgrelid::regclass::text n FROM pg_trigger WHERE tgname LIKE '%_deleted_guard' AND tgrelid <> 'stores'::regclass`)).map(g => g.n);
    expect(guards.sort()).toEqual([...d].sort());
  });
});

it('reaplicar não muda nada, e a reversão completa deixa as contas e o banco como antes', async () => {
  const { bill } = await x.create(owner, { p_start_month: '2027-12-01' });
  await x.t.db.exec(source);   // também devolve o "hoje" real: último teste do arquivo
  expect(await x.months(bill.id)).toEqual(['2027-12']);
  const revert = source.match(/^-- >>> REVERTER\n([\s\S]*?)^-- <<< REVERTER/m)![1].replace(/^-- ?/gm, '');
  await x.t.db.exec(revert);
  expect(await x.txCount(s)).toBe(1);
  await x.t.as(owner, 'DELETE FROM transactions WHERE store_id = $1', [s]);
  const left = await x.t.sql(`SELECT proname n FROM pg_proc WHERE proname LIKE '%recurring%' UNION ALL SELECT relname FROM pg_class WHERE relname LIKE 'recurring%'
    UNION ALL SELECT tgname FROM pg_trigger WHERE tgname LIKE '%recurring%' UNION ALL SELECT conname FROM pg_constraint WHERE conname = 'transactions_store_id_id_key'`);
  expect(left).toEqual([]);
  expect((await x.t.sql<any>('SELECT public._store_delete_tables() d'))[0].d).not.toContain('recurring_bills');
  await x.t.db.exec(source);
  expect((await x.t.sql<any>('SELECT count(*)::int n FROM recurring_bills'))[0].n).toBe(0);
});
