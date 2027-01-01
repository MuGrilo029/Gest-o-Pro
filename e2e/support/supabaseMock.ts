import { rpcContasFixas, TABELAS_099, type ContasFixasMock } from './contasFixasMock';
import type { Page, Route } from '@playwright/test';
import financeiroExemplo from '../../tests/fixtures/contrato-dashboard-financeiro-exemplo';

/**
 * Supabase falso, só em memória, para o E2E rodar sem banco (modo "mock").
 * Intercepta no navegador as chamadas para a URL falsa do Supabase (VITE_SUPABASE_URL do servidor de teste):
 * Auth (login), PostgREST (tabelas e RPCs) e Edge Functions (manage-users).
 * Nada sai da máquina; nenhuma loja real é tocada.
 *
 * As regras de negócio que o banco aplica (limite de vendedores, downgrade) são reproduzidas aqui
 * do jeito combinado com o Backend, para a tela poder ser testada. A prova de verdade dessas regras
 * é o teste do Backend no banco local; este mock só testa a tela.
 */

export const MOCK_SUPABASE_URL = 'https://e2e-mock.supabase.co';

type Row = Record<string, any>;
type RpcHandler = (args: Row, db: MockDb) => { status?: number; body: unknown };

export interface MockUser {
  id: string;
  email: string;
  password: string;
  name: string;
  isPlatformAdmin?: boolean;
}

export interface MockStore {
  id: string;
  name: string;
  status: 'trial' | 'active' | 'suspended' | 'expired';
  plan: string | null;
  ownerEmail: string;
  endsAt: string | null;
  createdAt: string;
  /** Exclusão começada e não concluída (066). */
  deletedAt?: string;
  filesLeft?: number;
  /** stores.seller_max_discount_percent (064); ausente = 10. */
  maxDiscount?: number;
  /** Plano Personalizado (074): limite de vendedores e valor mensal da loja, em centavos. */
  customLimit?: number;
  customCents?: number;
}

/** Fila de cadastros públicos (090). */
export interface MockSignupRequest {
  id: string; userId: string; email: string; fullName: string | null; storeName: string;
  status: 'pending' | 'approved' | 'refused'; createdAt: string; plan?: string; storeId?: string; reason?: string | null;
}

export interface MockMember { storeId: string; userId: string; email: string; name: string; role: 'OWNER' | 'MANAGER' | 'SELLER' | 'ENTREGADOR'; permissions: string[] }

const PLAN_LIMITS: Record<string, number> = { inicio: 1, crescimento: 3, avancado: 6, trial: 6 };
const PLAN_RANK: Record<string, number> = { inicio: 0, crescimento: 1, avancado: 2 };
// Essenciais como o banco (082): Financeiro entra no core, então não aceita override.
const CORE = new Set(['dashboard', 'sales', 'customers', 'inventory', 'settings', 'financial']);
const PLAN_MODULES: Record<string, string[]> = {
  inicio: [...CORE, 'financial'], // 065: Financeiro também no Início
  crescimento: [...CORE, 'financial', 'boletos', 'suppliers', 'orders'],
  avancado: [...CORE, 'financial', 'boletos', 'suppliers', 'orders', 'reports', 'production', 'quotes', 'deliveries', 'push_notifications', 'custom_production', 'brand'],
};
PLAN_MODULES.trial = PLAN_MODULES.avancado;
// Personalizado (074): o plano base traz só o core; os módulos da loja entram como overrides.
PLAN_MODULES.customizado = [...CORE];
/** Limite de vendedores da loja: o do Personalizado é da própria loja; os planos, da tabela. */
const sellerLimitOf = (s: MockStore): number =>
  s.plan === 'customizado' ? s.customLimit ?? 0 : PLAN_LIMITS[s.status === 'trial' ? 'trial' : s.plan || 'inicio'];

let seq = 0;
export const uuid = () => {
  seq += 1;
  const hex = (seq + 0x1000).toString(16).padStart(12, '0');
  return `00000000-0000-4000-8000-${hex.slice(-12)}`;
};

const b64url = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');
const fakeJwt = (sub: string, email: string) =>
  `${b64url({ alg: 'HS256', typ: 'JWT' })}.${b64url({ sub, email, role: 'authenticated', aud: 'authenticated', exp: Math.floor(Date.now() / 1000) + 3600 })}.e2e`;

export class MockDb {
  users: MockUser[] = [];
  stores: MockStore[] = [];
  members: MockMember[] = [];
  tables: Record<string, Row[]> = {};
  /** Colunas que o banco ainda não tem (migração não aplicada): gravar nelas é recusado como no PostgREST. */
  missingColumns: Record<string, string[]> = {};
  overrides: { storeId: string; module: string; enabled: boolean }[] = [];
  termsAccepted: { userId: string; version: string }[] = [];
  /** create_store: pedidos já atendidos (chave de repetição → resposta). */
  createRequests = new Map<string, { storeId: string; accountCreated: boolean; email: string }>();
  /** Falhas e demora injetadas pelos testes no manage-users. */
  faults: {
    createLogin?: number; lostResponse?: number; deleteStore?: number; deletePartial?: number; blocker?: string; delayMs?: number;
    /** admin_end_trial: mensagem de erro do servidor (uma vez) e demora da resposta. */
    endTrialError?: string; endTrialDelayMs?: number;
  } = {};
  /** Arquivos aceitos pelo Storage falso ("bucket/caminho") e tentativas recusadas. */
  uploads: string[] = [];
  refusedUploads: string[] = [];
  removedFiles: string[] = [];
  signedFiles: string[] = [];
  /** Usuário logado (pelo token da última chamada). */
  currentUserId: string | null = null;
  activeStore: Record<string, string> = {};
  calls: { name: string; args: Row }[] = [];
  signupRequests: MockSignupRequest[] = [];
  /** Migração 099 (contas fixas): só existe depois de `ligarContasFixas`. */
  contasFixas: ContasFixasMock | null = null;

  table(name: string) {
    if (!this.tables[name]) this.tables[name] = [];
    return this.tables[name];
  }

  user() { return this.users.find(u => u.id === this.currentUserId) || null; }

  sellers(storeId: string) { return this.members.filter(m => m.storeId === storeId && m.role === 'SELLER'); }

  /** O que o plano daria, sem olhar o override. */
  planModuleEnabled(storeId: string, key: string) {
    if (CORE.has(key)) return true;
    const st = this.stores.find(s => s.id === storeId);
    const plan = st?.status === 'trial' ? 'trial' : st?.plan || 'inicio';
    return (PLAN_MODULES[plan] || PLAN_MODULES.inicio).includes(key);
  }

  moduleEnabled(storeId: string, key: string) {
    if (CORE.has(key)) return true;
    const ov = this.overrides.find(o => o.storeId === storeId && o.module === key);
    if (ov) return ov.enabled;
    return this.planModuleEnabled(storeId, key);
  }
}

/** Cenário padrão: admin do SaaS, um dono com loja no Crescimento e 3 vendedores, produtos e um cliente. */
export const seedDefault = (db = new MockDb()) => {
  const now = new Date();
  const in30 = new Date(now.getTime() + 30 * 86400000).toISOString();
  db.users.push(
    { id: uuid(), email: 'admin@e2e.test', password: 'senha-admin', name: 'Admin SaaS', isPlatformAdmin: true },
    { id: uuid(), email: 'dono@e2e.test', password: 'senha-dono', name: 'Dona Teste' },
  );
  const owner = db.users[1];
  const store: MockStore = { id: uuid(), name: 'Loja E2E Móveis', status: 'active', plan: 'crescimento', ownerEmail: owner.email, endsAt: in30, createdAt: now.toISOString() };
  db.stores.push(store);
  db.members.push({ storeId: store.id, userId: owner.id, email: owner.email, name: owner.name, role: 'OWNER', permissions: [] });
  for (let i = 1; i <= 3; i += 1) {
    const u: MockUser = { id: uuid(), email: `vendedor${i}@e2e.test`, password: 'x', name: `Vendedor ${i}` };
    db.users.push(u);
    db.members.push({ storeId: store.id, userId: u.id, email: u.email, name: u.name, role: 'SELLER', permissions: [] });
  }
  db.activeStore[owner.id] = store.id;
  db.table('products').push(
    { id: uuid(), name: 'Sofá E2E 3 lugares', sku: 'E2E-SOF', price: 1500, cost: 700, quantity: 5, min_stock: 1, category: 'Sofás' },
    { id: uuid(), name: 'Mesa E2E', sku: 'E2E-MES', price: 800, cost: 300, quantity: 2, min_stock: 1, category: 'Mesas' },
  );
  // Taxas de cartão da loja (linha 0 = débito).
  db.table('card_fees').push(
    { id: uuid(), installments: 0, percentage: 1.5 },
    { id: uuid(), installments: 1, percentage: 3 },
    { id: uuid(), installments: 3, percentage: 4 },
  );
  db.table('customers').push({ id: uuid(), name: 'Cliente E2E', cpf_cnpj: '', phone: '', email: '', address: '' });
  db.table('company_settings').push({ id: uuid(), name: 'Loja E2E Móveis', cnpj: '', phone: '', address: '', receipt_message: '' });
  return db;
};

const storeRow = (db: MockDb, s: MockStore) => ({
  id: s.id,
  name: s.name,
  status: s.status,
  // Como store_effective_status: teste com prazo vencido aparece como 'expired', mas o status gravado continua 'trial'.
  effective_status: s.status === 'trial' && s.endsAt && new Date(s.endsAt).getTime() <= Date.now() ? 'expired' : s.status,
  plano: s.plan,
  assinatura_status: s.plan ? 'active' : null,
  fim: s.endsAt,
  chave: s.endsAt,
  trial_ends_at: s.status === 'trial' ? s.endsAt : null,
  valid_until: s.status === 'trial' ? null : s.endsAt,
  created_at: s.createdAt,
  owner_email: s.ownerEmail,
  exclusao_pendente: !!s.deletedAt,
  sellers_count: db.sellers(s.id).length,
  max_sellers: s.plan === 'customizado' ? s.customLimit ?? null : s.plan ? PLAN_LIMITS[s.plan] ?? null : null,
});

const requireAdmin = (db: MockDb) => {
  if (!db.user()?.isPlatformAdmin) return { status: 403, body: { code: '42501', message: 'Acesso negado: só o administrador da plataforma.' } };
  return null;
};

/** 068: dono ou gerente da loja ativa (ou o admin na loja aberta) com Financeiro e Boletos ligados. */
const canAccessBoletos = (db: MockDb) => {
  const uid = db.currentUserId;
  const storeId = uid ? db.activeStore[uid] ?? (db.user()?.isPlatformAdmin ? db.stores[0]?.id : undefined) : undefined;
  if (!uid || !storeId) return false;
  const role = db.members.find(m => m.storeId === storeId && m.userId === uid)?.role;
  const manager = db.user()?.isPlatformAdmin || role === 'OWNER' || role === 'MANAGER';
  return !!manager && db.moduleEnabled(storeId, 'financial') && db.moduleEnabled(storeId, 'boletos');
};

const RPC: Record<string, RpcHandler> = {
  can_access_boletos: (_a, db) => ({ body: canAccessBoletos(db) }),
  my_stores: (_a, db) => {
    const uid = db.currentUserId;
    const u = db.user();
    const list = (u?.isPlatformAdmin
      ? db.stores.map(s => ({ ...s, role: 'OWNER' }))
      : db.members.filter(m => m.userId === uid).map(m => ({ ...db.stores.find(s => s.id === m.storeId)!, role: m.role, permissions: m.permissions }))
    ).filter(s => !s.deletedAt);
    return { body: list.map(s => ({ id: s.id, name: s.name, role: (s as any).role, permissions: (s as any).permissions || [], is_active_store: db.activeStore[uid!] === s.id })) };
  },
  my_store_access: (_a, db) => ({
    body: db.stores.map(s => ({
      store_id: s.id, status: s.status, effective_status: s.status, plan: s.plan,
      trial_ends_at: s.status === 'trial' ? s.endsAt : null, valid_until: s.endsAt,
      seconds_remaining: s.endsAt ? Math.floor((new Date(s.endsAt).getTime() - Date.now()) / 1000) : null,
      access_ok: s.status === 'active' || s.status === 'trial',
    })),
  }),
  set_active_store: (a, db) => { db.activeStore[db.currentUserId!] = a.p_store; return { body: null }; },
  store_module_enabled: (a, db) => ({ body: db.moduleEnabled(a.p_store, a.p_module) }),
  store_brand_color: () => ({ body: null }),
  record_terms_acceptance: (a, db) => { db.termsAccepted.push({ userId: db.currentUserId!, version: a.p_version }); return { body: null }; },
  list_store_members: (a, db) => ({
    body: db.members.filter(m => m.storeId === a.p_store).map(m => ({ user_id: m.userId, email: m.email, name: m.name, role: m.role, permissions: m.permissions, created_at: new Date().toISOString() })),
  }),
  remove_store_member: (a, db) => {
    db.members = db.members.filter(m => !(m.storeId === a.p_store && m.userId === a.p_user));
    return { body: null };
  },
  // Dashboard financeiro (078): contrato de exemplo, só admin de plataforma.
  admin_financeiro_dashboard: (_a, db) => { const deny = requireAdmin(db); if (deny) return deny; return { body: financeiroExemplo }; },
  admin_list_stores: (a, db) => {
    const deny = requireAdmin(db); if (deny) return deny;
    const f = a.p_filters || {};
    const items = db.stores
      .filter(s => !f.status || s.status === f.status)
      .filter(s => !f.plan || s.plan === f.plan)
      .map(s => storeRow(db, s));
    return { body: { items, count: items.length, has_more: false, next_after_key: null, next_after_id: null } };
  },
  admin_create_client: (a, db) => {
    const deny = requireAdmin(db); if (deny) return deny;
    const now = Date.now();
    const trial = a.p_mode === 'trial';
    const s: MockStore = {
      id: uuid(), name: a.p_store_name, status: trial ? 'trial' : 'active', plan: trial ? null : a.p_plan,
      ownerEmail: a.p_email, endsAt: new Date(now + (trial ? 3600000 : (a.p_days || 30) * 86400000)).toISOString(), createdAt: new Date(now).toISOString(),
    };
    db.stores.push(s);
    const existing = db.users.find(u => u.email === a.p_email);
    if (existing) db.members.push({ storeId: s.id, userId: existing.id, email: existing.email, name: existing.name, role: 'OWNER', permissions: [] });
    return { body: [{ store_id: s.id, account_exists: !!existing }] };
  },
  admin_extend_store: (a, db) => {
    const deny = requireAdmin(db); if (deny) return deny;
    const s = db.stores.find(x => x.id === a.p_store)!;
    const base = Math.max(Date.now(), s.endsAt ? new Date(s.endsAt).getTime() : 0);
    s.endsAt = new Date(base + (a.p_hours || 0) * 3600000 + (a.p_days || 0) * 86400000).toISOString();
    return { body: s.endsAt };
  },
  admin_set_status: (a, db) => {
    const deny = requireAdmin(db); if (deny) return deny;
    db.stores.find(x => x.id === a.p_store)!.status = a.p_status;
    return { body: null };
  },
  admin_close_store: (a, db) => {
    const deny = requireAdmin(db); if (deny) return deny;
    db.stores.find(x => x.id === a.p_store)!.status = 'expired';
    return { body: { status: 'expired' } };
  },
  admin_request_plan_change: (a, db) => {
    const deny = requireAdmin(db); if (deny) return deny;
    const s = db.stores.find(x => x.id === a.p_store)!;
    if (s.plan === 'customizado') return { status: 400, body: { code: 'P0001', message: 'PERSONALIZADO: a loja está no plano Personalizado. Saia dele pela opção própria (admin_clear_custom_plan).' } };
    const sellers = db.sellers(s.id).length;
    const limit = PLAN_LIMITS[a.p_plan];
    const downgrade = s.plan && PLAN_RANK[a.p_plan] < PLAN_RANK[s.plan];
    if (downgrade && sellers > limit) {
      return { status: 400, body: { code: 'P0001', message: `LIMITE_VENDEDORES: a loja tem ${sellers} vendedores e o plano ${a.p_plan} aceita ${limit}.` } };
    }
    s.plan = a.p_plan;
    return { body: { kind: downgrade ? 'downgrade' : 'upgrade', status: 'aplicado', plan: a.p_plan } };
  },
  admin_set_custom_plan: (a, db) => {
    const deny = requireAdmin(db); if (deny) return deny;
    const s = db.stores.find(x => x.id === a.p_store)!;
    const mods: string[] = a.p_modules || [];
    if (mods.includes('boletos') && !mods.includes('financial')) return { status: 400, body: { code: 'P0001', message: 'DEPENDENCIA: Boletos exige Financeiro e Produção personalizada exige Produção.' } };
    if (mods.includes('custom_production') && !mods.includes('production')) return { status: 400, body: { code: 'P0001', message: 'DEPENDENCIA: Boletos exige Financeiro e Produção personalizada exige Produção.' } };
    const sellers = db.sellers(s.id).length;
    if (sellers > a.p_seller_limit) return { status: 400, body: { code: 'P0001', message: `LIMITE_VENDEDORES: remova ${sellers - a.p_seller_limit} vendedor(es) antes de fixar o limite em ${a.p_seller_limit} (a loja tem ${sellers}).` } };
    s.plan = 'customizado';
    s.customLimit = a.p_seller_limit;
    s.customCents = a.p_monthly_cents;
    db.overrides = db.overrides.filter(o => o.storeId !== a.p_store);
    for (const m of mods) db.overrides.push({ storeId: a.p_store, module: m, enabled: true });
    return { body: { plan: 'customizado', monthly_cents: a.p_monthly_cents, seller_limit: a.p_seller_limit, modules: mods } };
  },
  admin_clear_custom_plan: (a, db) => {
    const deny = requireAdmin(db); if (deny) return deny;
    const s = db.stores.find(x => x.id === a.p_store)!;
    if (s.plan !== 'customizado') return { status: 400, body: { code: 'P0001', message: 'A loja não está no plano Personalizado.' } };
    const limit = PLAN_LIMITS[a.p_to_plan];
    const sellers = db.sellers(s.id).length;
    if (sellers > limit) return { status: 400, body: { code: 'P0001', message: `LIMITE_VENDEDORES: remova ${sellers - limit} vendedor(es) antes de mudar para o plano ${a.p_to_plan} (limite ${limit}, a loja tem ${sellers}).` } };
    s.plan = a.p_to_plan;
    s.customLimit = undefined;
    s.customCents = undefined;
    db.overrides = db.overrides.filter(o => o.storeId !== a.p_store);
    return { body: { kind: 'saida_personalizado', status: 'aplicado', plan: a.p_to_plan } };
  },
  // Encerrar teste e contratar (085): a assinatura paga começa hoje; 'yearly' = 10 mensalidades, 12 meses. Mensagens como a 085.
  admin_end_trial: (a, db) => {
    const deny = requireAdmin(db); if (deny) return deny;
    const fail = (message: string) => ({ status: 400, body: { code: 'P0001', message } });
    if (db.faults.endTrialError) { const m = db.faults.endTrialError; db.faults.endTrialError = undefined; return fail(m); }
    const s = db.stores.find(x => x.id === a.p_store);
    if (!s) return fail('Loja não encontrada.');
    if (s.deletedAt) return fail('Loja excluída: não há teste para encerrar.');
    if (!['inicio', 'crescimento', 'avancado', 'customizado'].includes(a.p_plan)) return fail(`Plano inválido: ${a.p_plan}. Use inicio, crescimento, avancado ou customizado.`);
    if (!['monthly', 'yearly'].includes(a.p_cycle)) return fail(`Ciclo inválido: ${a.p_cycle}. Use monthly (mensal) ou yearly (anual).`);
    const custom = a.p_plan === 'customizado';
    const PRICES: Record<string, number> = { inicio: 4900, crescimento: 9900, avancado: 19900 };
    if (custom) {
      if (a.p_cycle !== 'monthly') return fail('O plano Personalizado é só mensal.');
      if (a.p_custom_monthly_cents == null || a.p_custom_seller_limit == null || a.p_custom_modules == null) {
        return fail('Personalizado: informe valor mensal, limite de vendedores e módulos.');
      }
    } else if (a.p_custom_monthly_cents != null || a.p_custom_seller_limit != null || a.p_custom_modules != null) {
      return fail('Valor, limite e módulos próprios só valem para o plano Personalizado.');
    }
    if (s.status !== 'trial') {
      const sit: Record<string, string> = { active: 'paga', suspended: 'suspensa', expired: 'encerrada' };
      return fail(`A loja não está em teste (situação: ${sit[s.status] ?? s.status}). Só loja em teste pode encerrar o teste e contratar.`);
    }
    const limit = custom ? a.p_custom_seller_limit : PLAN_LIMITS[a.p_plan];
    const sellers = db.sellers(s.id).length;
    if (sellers > limit) return fail(`LIMITE_VENDEDORES: remova ${sellers - limit} vendedor(es) antes de contratar o plano ${a.p_plan} (limite ${limit}, a loja tem ${sellers}).`);
    const monthly = custom ? a.p_custom_monthly_cents : PRICES[a.p_plan];
    const annual = a.p_cycle === 'yearly';
    const price = annual ? monthly * 10 : monthly;
    const start = new Date();
    const end = new Date(start);
    end.setMonth(end.getMonth() + (annual ? 12 : 1));
    s.status = 'active';
    s.plan = a.p_plan;
    s.endsAt = end.toISOString();
    db.overrides = db.overrides.filter(o => o.storeId !== s.id);
    if (custom) {
      s.customLimit = a.p_custom_seller_limit;
      s.customCents = a.p_custom_monthly_cents;
      for (const m of a.p_custom_modules as string[]) db.overrides.push({ storeId: s.id, module: m, enabled: true });
    }
    return { body: { store_id: s.id, plan: a.p_plan, cycle: a.p_cycle, price_cents: price, period_start: start.toISOString(), period_end: end.toISOString() } };
  },
  admin_store_modules: (a, db) => {
    const deny = requireAdmin(db); if (deny) return deny;
    const keys = ['dashboard', 'reports', 'financial', 'boletos', 'sales', 'quotes', 'customers', 'inventory', 'production', 'custom_production', 'suppliers', 'orders', 'deliveries', 'push_notifications', 'settings', 'brand'];
    return {
      body: keys.map(k => {
        const ov = db.overrides.find(o => o.storeId === a.p_store && o.module === k);
        return { module_key: k, enabled: db.moduleEnabled(a.p_store, k), plan_enabled: db.planModuleEnabled(a.p_store, k), core: CORE.has(k), override: ov ? (ov.enabled ? 'grant' : 'revoke') : null };
      }),
    };
  },
  admin_set_module_override: (a, db) => {
    const deny = requireAdmin(db); if (deny) return deny;
    if (CORE.has(a.p_module)) return { status: 400, body: { code: 'P0001', message: 'Módulo core não aceita override.' } };
    db.overrides = db.overrides.filter(o => !(o.storeId === a.p_store && o.module === a.p_module));
    db.overrides.push({ storeId: a.p_store, module: a.p_module, enabled: !!a.p_enabled });
    return { body: null };
  },
  admin_clear_module_override: (a, db) => {
    db.overrides = db.overrides.filter(o => !(o.storeId === a.p_store && o.module === a.p_module));
    return { body: null };
  },
  // create_sale (059 + 060): confere os valores como o banco e grava venda, itens, estoque e lançamentos.
  create_sale: (a, db) => {
    const fail = (message: string) => ({ status: 400, body: { code: 'P0001', message } });
    const sale: Row = { id: a.p_sale?.id || uuid(), ...a.p_sale };
    const items: Row[] = a.p_items || [];
    if (!items.length) return fail('Não é possível salvar uma venda sem itens.');
    if (items.some(i => !(Number(i.quantity) > 0) || !Number.isInteger(Number(i.quantity)))) return fail('A quantidade de cada item deve ser maior que zero.');
    if (items.some(i => i.product_id && !db.table('products').some(p => p.id === i.product_id))) return fail('Produto não pertence a esta loja.');
    if (items.some(i => Number(i.unit_price) < 0)) return fail('O preço unitário não pode ser negativo.');
    const r2 = (v: number) => Math.round(v * 100) / 100;
    const subtotal = items.reduce((acc, i) => acc + Number(i.quantity) * Number(i.unit_price || 0), 0);
    const discount = Number(sale.discount || 0);
    if (discount < 0 || discount > subtotal + 0.005) return fail(`O desconto deve ficar entre 0 e o subtotal (${r2(subtotal)}).`);
    // 064: limite do vendedor, com 1 centavo de tolerância.
    {
      const uid = db.currentUserId!;
      const storeId = db.activeStore[uid];
      const role = db.members.find(x => x.storeId === storeId && x.userId === uid)?.role;
      if (role === 'SELLER') {
        const pct = db.stores.find(s => s.id === storeId)?.maxDiscount ?? 10;
        const max = r2(subtotal * pct / 100);
        if (discount > max + 0.01) {
          return { status: 403, body: { code: '42501', message: `Desconto acima do limite do vendedor (${pct} por cento): máximo ${max.toFixed(2)}. Peça ao gerente ou ao dono.` } };
        }
      }
    }
    const total = r2(subtotal - discount);
    if ('total' in sale && Math.abs(Number(sale.total) - total) > 0.01) return fail(`O total da venda não confere com os itens (calculado: ${total}).`);
    if (!['FULL', 'PARTIAL'].includes(sale.payment_type)) return fail('Tipo de pagamento inválido.');
    const isCard = (m: unknown) => typeof m === 'string' && (['CREDIT_CARD', 'DEBIT_CARD'].includes(m) || /cart[ãa]o/i.test(m));
    const isDebit = (m: unknown) => typeof m === 'string' && (m === 'DEBIT_CARD' || /d[ée]bito/i.test(m));
    let down = Number(sale.down_payment || 0);
    let remaining = Number(sale.remaining_amount || 0);
    let cardAmount = 0;
    if (sale.payment_type === 'FULL') {
      if (down > 0.005 && Math.abs(down - total) > 0.01) return fail('A entrada deve ficar entre 0 e o total.');
      remaining = 0;
      cardAmount = isCard(sale.payment_method) ? total : 0;
    } else {
      if (down < 0 || down > total + 0.005) return fail('A entrada deve ficar entre 0 e o total.');
      if ('remaining_amount' in sale && Math.abs(remaining - (total - down)) > 0.01) return fail(`O restante deve ser o total menos a entrada (${r2(total - down)}).`);
      remaining = r2(total - down);
      cardAmount = (isCard(sale.down_payment_method) ? down : 0) + (isCard(sale.remaining_payment_method) ? remaining : 0);
    }
    const fee = Number(sale.card_fee_amount || 0);
    if (fee < 0 || fee > total + 0.005) return fail('A taxa de cartão deve ficar entre 0 e o total.');
    if (fee > 0.005 && cardAmount === 0) return fail('Taxa de cartão só em pagamento com cartão.');
    const fees = db.table('card_fees');
    if (cardAmount > 0 && fees.length) {
      if (sale.payment_type === 'FULL') {
        const inst = isDebit(sale.payment_method) ? 0 : Number(sale.card_installments || 0);
        const pct = Number(fees.find(f => Number(f.installments) === inst)?.percentage || 0);
        const expected = r2(total * pct / 100);
        if (Math.abs(fee - expected) > 0.01) return fail(`A taxa de cartão não confere com a taxa da loja (esperado: ${expected}).`);
      } else {
        const maxPct = Math.max(...fees.map(f => Number(f.percentage)));
        if (fee > r2(cardAmount * maxPct / 100) + 0.01) return fail('A taxa de cartão passa da taxa configurada da loja.');
      }
    } else if (fee > 0.005) {
      return fail('Loja sem taxa de cartão cadastrada: a taxa da venda deve ser 0.');
    }

    Object.assign(sale, { total, down_payment: down, remaining_amount: remaining });
    db.table('sales').push(sale);
    let movimentos = 0;
    for (const it of items) {
      db.table('sale_items').push({ id: uuid(), sale_id: sale.id, ...it });
      const prod = db.table('products').find(p => p.id === it.product_id);
      if (prod && !it.by_order && it.category !== 'Serviços') {
        prod.quantity = Number(prod.quantity) - Number(it.quantity);
        db.table('stock_movements').push({ id: uuid(), product_id: prod.id, quantity: -Number(it.quantity), type: 'SALE', date: sale.date });
        movimentos += 1;
      }
    }
    const store = db.stores.find(st => st.id === db.activeStore[db.currentUserId!]);
    let lancamentos = 0;
    if (store && db.moduleEnabled(store.id, 'financial')) {
      const push = (t: Row) => { db.table('transactions').push({ id: uuid(), sale_id: sale.id, date: sale.date, ...t }); lancamentos += 1; };
      if (fee > 0.005) push({ description: 'Taxa de Cartão', amount: fee, type: 'EXPENSE', status: 'PAID' });
      if (sale.payment_type === 'FULL') push({ description: 'Venda', amount: total, type: 'INCOME', status: 'PAID' });
      else {
        if (down > 0) push({ description: 'Entrada', amount: down, type: 'INCOME', status: 'PAID' });
        if (remaining > 0) push({ description: 'Restante', amount: remaining, type: 'INCOME', status: sale.remaining_status === 'PAID' ? 'PAID' : 'PENDING' });
      }
    }
    return { body: { sale_id: sale.id, itens: items.length, encomendas: 0, ordens_producao: 0, entregas: 0, lancamentos, movimentos_estoque: movimentos } };
  },
  // set_seller_discount_limit (064): só o dono (ou admin na loja ativa).
  set_seller_discount_limit: (a, db) => {
    const fail = (status: number, code: string, message: string) => ({ status, body: { code, message } });
    const uid = db.currentUserId;
    if (!uid) return fail(401, '42501', 'Faça login para alterar o limite de desconto.');
    const store = db.stores.find(s => s.id === db.activeStore[uid]);
    if (!store) return fail(403, '42501', 'Sem loja ativa ou acesso bloqueado.');
    const role = db.members.find(x => x.storeId === store.id && x.userId === uid)?.role;
    if (!db.user()?.isPlatformAdmin && role !== 'OWNER') return fail(403, '42501', 'Só o dono da loja altera o limite de desconto.');
    const p = Number(a.p_percent);
    if (!(p >= 0 && p <= 100)) return fail(400, '22023', 'O limite de desconto deve ficar entre 0 e 100.');
    store.maxDiscount = p;
    return { body: p };
  },
  // delete_sale (063): só dono/gerente; devolve estoque e apaga tudo da venda numa chamada.
  delete_sale: (a, db) => {
    const uid = db.currentUserId;
    if (!uid) return { status: 401, body: { code: '42501', message: 'Faça login para excluir a venda.' } };
    const storeId = db.activeStore[uid];
    const role = db.members.find(m => m.storeId === storeId && m.userId === uid)?.role;
    if (!db.user()?.isPlatformAdmin && role !== 'OWNER' && role !== 'MANAGER') {
      return { status: 403, body: { code: '42501', message: 'Apenas dono ou gerente pode excluir vendas.' } };
    }
    const sale = db.table('sales').find(x => x.id === a.p_sale_id);
    if (!sale) return { status: 404, body: { code: 'P0002', message: 'Venda não encontrada.' } };
    let estoque = 0;
    const items = db.table('sale_items').filter(i => i.sale_id === sale.id);
    for (const it of items) {
      const prod = db.table('products').find(p => p.id === it.product_id);
      if (prod && !it.by_order) {
        prod.quantity = Number(prod.quantity) + Number(it.quantity);
        db.table('stock_movements').push({ id: uuid(), product_id: prod.id, quantity: Number(it.quantity), type: 'RETURN' });
        estoque += 1;
      }
    }
    const before = db.table('transactions').length;
    db.tables.transactions = db.table('transactions').filter(t => t.sale_id !== sale.id);
    db.tables.sale_items = db.table('sale_items').filter(i => i.sale_id !== sale.id);
    db.tables.sales = db.table('sales').filter(x => x.id !== sale.id);
    return { body: { sale_id: sale.id, estoque_devolvido: estoque, lancamentos: before - db.table('transactions').length, itens: items.length, ordens_producao: 0, entregas: 0, encomendas: 0 } };
  },
  // edit_sale (100), simplificada: diferença de estoque por produto/variação e saldo; o pago não muda.
  edit_sale: (a, db) => {
    const fail = (message: string, hint?: string, code = 'P0001', status = 400) => ({ status, body: { code, message, hint: hint ?? null } });
    const uid = db.currentUserId!;
    const role = db.members.find(m => m.storeId === db.activeStore[uid] && m.userId === uid)?.role;
    if (!db.user()?.isPlatformAdmin && role !== 'OWNER' && role !== 'MANAGER') return fail('Apenas dono ou gerente pode editar a venda.', undefined, '42501', 403);
    const sale = db.table('sales').find(x => x.id === a.p_sale);
    if (!sale) return fail('Venda não encontrada.', undefined, 'P0002', 404);
    const r2 = (v: number) => Math.round(v * 100) / 100;
    const items: Row[] = a.p_items;
    const data: Row = a.p_sale_data;
    const income = db.table('transactions').filter(t => t.sale_id === sale.id && t.type === 'INCOME');
    const sum = (...status: string[]) => r2(income.filter(t => status.includes(t.status)).reduce((acc, t) => acc + Number(t.amount), 0));
    // Pago = o maior entre os lançamentos pagos e o cabeçalho; valores só mudam se o Financeiro confere com a venda.
    const headerPaid = sale.payment_type === 'PARTIAL'
      ? Number(sale.down_payment || 0) + (sale.remaining_status === 'PAID' ? Number(sale.remaining_amount || 0) : 0)
      : sale.remaining_status === 'PENDING' ? 0 : Number(sale.total);
    const paid = Math.max(sum('PAID'), headerPaid);
    const matches = income.length > 0 && Math.abs(sum('PENDING', 'LATE', 'PAID') - Number(sale.total)) <= 0.01 && headerPaid <= sum('PAID') + 0.01;
    const values = (list: Row[]) => list.map(i => JSON.stringify([i.product_id ? `${i.product_id}/${i.variant_id || ''}` : i.product_name, Number(i.quantity), Number(i.unit_price), i.service_specs || '', !!i.by_order])).sort().join();
    const changed = Math.abs(Number(data.discount ?? sale.discount ?? 0) - Number(sale.discount || 0)) > 0.005 || values(items) !== values(sale.sale_items || []);
    const warnings = matches ? [] : ['Nesta venda só nome e dados do cliente podem ser editados.'];
    if (!a.p_dry_run && (Math.abs(a.p_expected.total - Number(sale.total)) > 0.01 || Math.abs(a.p_expected.paid - paid) > 0.01)) {
      return fail('A venda ou os pagamentos mudaram. Recarregue e edite de novo.', 'SALE_CHANGED');
    }
    const total = r2(items.reduce((acc, i) => acc + Number(i.quantity) * Number(i.unit_price), 0) - Number(data.discount ?? sale.discount ?? 0));
    if (data.total !== undefined && Math.abs(total - Number(data.total)) > 0.01) return fail(`O total da venda não confere com os itens (calculado: ${total}).`);
    if (changed && !matches) return fail(`${income.length ? 'O Financeiro desta venda não confere com ela' : 'Esta venda não tem lançamento no Financeiro'}: só nome e dados do cliente podem ser editados.`, 'LOCKED');
    if (!changed) {
      const { due_date: _due, total: _total, discount: _discount, ...customer } = data;
      if (!a.p_dry_run) Object.assign(sale, customer);
      return { body: { sale_id: sale.id, total: Number(sale.total), paid, open: r2(Number(sale.total) - paid), stock: [], warnings } };
    }
    if (total < paid) return fail(`O novo total (${total}) fica abaixo do que já foi pago (${paid}).`, 'TOTAL_BELOW_PAID');
    const deltas = new Map<string, number>();
    const add = (list: Row[], sign: number) => list.filter(i => i.product_id && !i.by_order && i.category !== 'Serviços')
      .forEach(i => { const k = `${i.product_id}/${i.variant_id || ''}`; deltas.set(k, (deltas.get(k) || 0) + sign * Number(i.quantity)); });
    add(sale.sale_items || [], -1);
    add(items, 1);
    const changes = [...deltas].filter(([, delta]) => delta !== 0).map(([k, delta]) => {
      const [productId, variantId] = k.split('/');
      const product = db.table('products').find(p => p.id === productId)!;
      return { product, variant: (product.variants || []).find((v: Row) => v.id === variantId), variantId, delta };
    });
    const short = changes.find(c => Number((c.variant ?? c.product).quantity) < c.delta);
    if (short) return fail(`Estoque insuficiente para ${short.product.name}: disponível ${(short.variant ?? short.product).quantity}, necessário ${short.delta}.`, 'NO_STOCK');
    for (const c of changes) {
      c.product.quantity = Number(c.product.quantity) - c.delta;
      if (c.variant) c.variant.quantity = Number(c.variant.quantity) - c.delta;
    }
    const open = r2(total - paid);
    const pending = income.find(t => t.status !== 'PAID');
    if (pending && open > 0) pending.amount = open;
    else if (pending) db.tables.transactions = db.table('transactions').filter(t => t !== pending);
    else if (open > 0 && income.length) {
      db.table('transactions').push({ id: uuid(), sale_id: sale.id, description: 'Restante', amount: open, type: 'INCOME', status: 'PENDING', date: sale.date, due_date: data.due_date, payment_method: data.remaining_payment_method });
    }
    const { due_date: _due, ...header } = data;
    Object.assign(sale, header, { total, sale_items: items.map(i => ({ id: uuid(), sale_id: sale.id, ...i })), ...(open > 0 ? { payment_type: 'PARTIAL', down_payment: paid, remaining_amount: open, remaining_status: 'PENDING' } : {}) });
    return { body: { sale_id: sale.id, total, paid, open, stock: changes.map(c => ({ product_id: c.product.id, variant_id: c.variantId || null, name: c.product.name, delta: c.delta })), warnings: [] } };
  },
  start_self_trial: (a, db) => {
    const uid = db.currentUserId;
    if (!uid) return { status: 400, body: { message: 'Faça login para enviar o cadastro.' } };
    if (db.signupRequests.some(x => x.userId === uid && (x.status === 'pending' || x.status === 'approved'))) return { body: null };
    const nome = String(a.p_name ?? '').trim();
    if (nome.length < 2) return { status: 400, body: { message: 'Informe o nome da loja (de 2 a 100 caracteres).' } };
    const user = db.users.find(u => u.id === uid);
    // 092: pedido recusado sai do vínculo e perde os dados pessoais; o novo entra pendente.
    for (const x of db.signupRequests) if (x.userId === uid && x.status === 'refused') Object.assign(x, { userId: null, email: 'conta-apagada', fullName: null });
    db.signupRequests.push({ id: uuid(), userId: uid, email: user?.email ?? '', fullName: user?.name ?? null, storeName: nome, status: 'pending', createdAt: new Date().toISOString() });
    return { body: null };
  },
  // 090: fila de cadastros públicos (mesmas regras do banco, simplificadas).
  my_signup_request: (_a, db) => {
    const r = db.signupRequests.find(x => x.userId === db.currentUserId);
    return { body: r ? [{ status: r.status, store_name: r.storeName, created_at: r.createdAt }] : [] };
  },
  admin_list_signup_requests: (_a, db) => {
    if (!db.user()?.isPlatformAdmin) return { status: 400, body: { message: 'Apenas o administrador da plataforma pode fazer isso.' } };
    return {
      body: db.signupRequests.filter(r => r.status === 'pending').map(r => ({
        id: r.id, full_name: r.fullName, email: db.users.find(u => u.id === r.userId)?.email ?? r.email, store_name: r.storeName,
        created_at: r.createdAt, member_elsewhere: db.members.some(m => m.userId === r.userId),
      })),
    };
  },
  admin_approve_signup: (a, db) => {
    const err = (message: string) => ({ status: 400, body: { message } });
    if (!db.user()?.isPlatformAdmin) return err('Apenas o administrador da plataforma pode fazer isso.');
    const r = db.signupRequests.find(x => x.id === a.p_request);
    if (!r) return err('PEDIDO_INEXISTENTE: cadastro não encontrado.');
    if (r.status !== 'pending') return err('PEDIDO_JA_DECIDIDO: este cadastro já foi decidido.');
    // Trial não tem plano (p_plan null, como no banco após 094); só loja paga escolhe um.
    if (a.p_mode === 'paid' && !PLAN_LIMITS[a.p_plan] && a.p_plan !== 'customizado') return err(`Plano inválido: ${a.p_plan}.`);
    if (a.p_plan === 'customizado' && a.p_mode !== 'paid') return err('O plano Personalizado é só para loja paga (contrato manual).');
    if (!a.p_confirm_member && db.members.some(m => m.userId === r.userId)) return err('MEMBRO_DE_OUTRA_LOJA: esta conta já participa de outra loja. Confirme para aprovar mesmo assim.');
    const u = db.users.find(x => x.id === r.userId)!;
    const trial = a.p_mode === 'trial';
    const now = Date.now();
    const st: MockStore = {
      id: uuid(), name: r.storeName, status: trial ? 'trial' : 'active', plan: a.p_plan, ownerEmail: u.email,
      endsAt: new Date(now + (trial ? 3600000 : (a.p_days || 30) * 86400000)).toISOString(), createdAt: new Date(now).toISOString(),
    };
    db.stores.push(st);
    db.members.push({ storeId: st.id, userId: u.id, email: u.email, name: u.name, role: 'OWNER', permissions: [] });
    db.activeStore[u.id] = st.id;
    Object.assign(r, { status: 'approved', plan: a.p_plan, storeId: st.id });
    db.table('admin_audit_logs').push({ id: uuid(), admin_id: db.currentUserId, store_id: st.id, action: 'signup_approved', details: { request_id: r.id, plan: a.p_plan, mode: a.p_mode, days: a.p_days } });
    return { body: { store_id: st.id } };
  },
  admin_refuse_signup: (a, db) => {
    const err = (message: string) => ({ status: 400, body: { message } });
    if (!db.user()?.isPlatformAdmin) return err('Apenas o administrador da plataforma pode fazer isso.');
    const r = db.signupRequests.find(x => x.id === a.p_request);
    if (!r) return err('PEDIDO_INEXISTENTE: cadastro não encontrado.');
    if (r.status !== 'pending') return err('PEDIDO_JA_DECIDIDO: este cadastro já foi decidido.');
    // 092: recusa apaga e-mail, nome e loja do pedido; o motivo vai só para a auditoria.
    Object.assign(r, { status: 'refused', reason: null, email: 'recusado', fullName: null, storeName: '' });
    db.table('admin_audit_logs').push({ id: uuid(), admin_id: db.currentUserId, store_id: null, action: 'signup_refused', details: { request_id: r.id } });
    return { body: null };
  },
};

/** manage-users: create_store, delete_store_preview e delete_store (contrato do Backend, 956ad91). */
const handleStoreAction = (b: Row, db: MockDb): { status?: number; body: unknown } | null => {
  if (!['create_store', 'delete_store_preview', 'delete_store'].includes(b.action)) return null;
  const fail = (status: number, error: string) => ({ status, body: { error } });
  if (!db.user()?.isPlatformAdmin) return fail(403, 'Apenas o administrador da plataforma pode fazer isso.');

  if (b.action === 'create_store') {
    const email = String(b.email || '').trim().toLowerCase();
    const done = db.createRequests.get(b.request_id);
    if (done) {
      if (done.email !== email) return fail(409, 'REQUISICAO_REUTILIZADA: este pedido já foi usado com outros dados.');
      return { body: { ok: true, store_id: done.storeId, account_created: done.accountCreated, temporary_password: done.accountCreated ? '12345678' : null, already_created: true } };
    }
    const existing = db.users.find(u => u.email === email);
    if (existing && db.members.some(m => m.userId === existing.id && m.role === 'OWNER')) {
      return fail(409, 'UMA_LOJA_POR_DONO: esta conta já é dona de outra loja.');
    }
    if (!existing && (db.faults.createLogin ?? 0) > 0) {
      db.faults.createLogin! -= 1; // tudo ou nada: nenhuma loja sobra
      return fail(502, 'Não foi possível criar o login do dono. Nenhuma loja foi criada.');
    }
    const now = Date.now();
    const trial = b.mode === 'trial';
    const s: MockStore = {
      id: uuid(), name: b.store_name, status: trial ? 'trial' : 'active', plan: trial ? null : b.plan,
      ownerEmail: email, endsAt: new Date(now + (trial ? 3600000 : (b.days || 30) * 86400000)).toISOString(), createdAt: new Date(now).toISOString(),
    };
    db.stores.push(s);
    const u = existing ?? { id: uuid(), email, password: '12345678', name: b.owner_name };
    if (!existing) db.users.push(u);
    db.members.push({ storeId: s.id, userId: u.id, email: u.email, name: u.name, role: 'OWNER', permissions: [] });
    db.createRequests.set(b.request_id, { storeId: s.id, accountCreated: !existing, email });
    if ((db.faults.lostResponse ?? 0) > 0) {
      db.faults.lostResponse! -= 1; // o servidor criou, mas a resposta se perdeu
      return fail(504, 'O servidor demorou demais para responder.');
    }
    return { body: { ok: true, store_id: s.id, account_created: !existing, temporary_password: existing ? null : '12345678', already_created: false } };
  }

  const store = db.stores.find(s => s.id === b.store_id);
  if (b.action === 'delete_store_preview') {
    if (!store) return fail(404, 'Loja não encontrada.');
    const gone = !!store.deletedAt;
    const members = db.members.filter(m => m.storeId === store.id);
    return {
      body: {
        ok: true,
        preview: {
          store: { id: store.id, name: store.name, status: store.status, deleted_at: store.deletedAt ?? null },
          rows: gone ? { sales: 0, products: 0 } : { sales: db.table('sales').length, products: db.table('products').length, store_members: members.length, quotes: 0 },
          storage: { products: store.filesLeft ?? 2, 'producao-anexos': 0 },
          logins: members.map(m => ({ user_id: m.userId, email: m.email, role: m.role, action: 'apagar', reason: null })),
          logins_rule: 'apaga_todos',
          warning: (() => {
            const affected = members
              .filter(m => db.members.some(o => o.userId === m.userId && o.storeId !== store.id))
              .map(m => db.stores.find(s => s.id !== store.id && db.members.some(o => o.userId === m.userId && o.storeId === s.id))?.name)
              .filter(Boolean) as string[];
            return affected.length ? 'As seguintes lojas ficarao sem dono: ' + affected.join(', ') + '.' : null;
          })(),
          retained: { admin_audit_logs: 3 },
          blocker: db.faults.blocker ?? null,
        },
      },
    };
  }
  // delete_store: repetir continua de onde parou; loja já concluída responde ok.
  const result = (s: MockStore | undefined, status: 'concluida' | 'parcial', extra: Row = {}) => ({
    body: { ok: true, store_id: b.store_id, store_name: s?.name, status, storage_remaining: s?.filesLeft ?? 0, logins_remaining: 0, logins_kept: [], files_removed: 0, logins_deleted: 0, errors: [], ...extra },
  });
  if (!store) return result(undefined, 'concluida');
  if (String(b.confirm_name).trim() !== store.name.trim()) return fail(409, 'NOME_NAO_CONFERE: o nome digitado não confere com o nome da loja.');
  if (db.faults.blocker) return fail(409, 'ASSINATURA_NO_GATEWAY: ' + db.faults.blocker);
  if ((db.faults.deleteStore ?? 0) > 0) {
    db.faults.deleteStore! -= 1; // falhou no banco: nada mudou
    return fail(500, 'Não foi possível excluir a loja. Nada foi apagado.');
  }
  if ((db.faults.deletePartial ?? 0) > 0) {
    db.faults.deletePartial! -= 1; // banco apagado, arquivos sobraram
    store.deletedAt = new Date().toISOString();
    store.status = 'expired';
    store.filesLeft = 2;
    return result(store, 'parcial', { errors: ['Não foi possível apagar arquivos de products.'] });
  }
  db.members = db.members.filter(m => m.storeId !== store.id);
  db.stores = db.stores.filter(s => s.id !== store.id);
  for (const [uid, sid] of Object.entries(db.activeStore)) if (sid === store.id) delete db.activeStore[uid];
  return result({ ...store, filesLeft: 0 }, 'concluida');
};

/** Lê os filtros simples do PostgREST que o app usa (coluna=eq.valor). */
const eqFilters = (url: URL) => {
  const out: [string, string][] = [];
  url.searchParams.forEach((v, k) => {
    if (v.startsWith('eq.')) out.push([k, decodeURIComponent(v.slice(3))]);
  });
  return out;
};

/** Lê or=(col.is.null,col.not.ilike.valor): basta uma condição valer. Operador que o mock não conhece não filtra. */
const matchesOr = (url: URL, row: Row): boolean => url.searchParams.getAll('or').every(group =>
  group.slice(1, -1).split(',').some(cond => {
    const [col, ...rest] = cond.split('.');
    const negate = rest[0] === 'not';
    const [op, ...value] = negate ? rest.slice(1) : rest;
    const cell = row[col] ?? null;
    if (op === 'is' && value[0] === 'null') return (cell === null) !== negate;
    if (op !== 'eq' && op !== 'ilike') return true;
    if (cell === null) return false; // como no SQL: comparação com NULL nunca é verdadeira
    const [a, b] = [String(cell), value.join('.')];
    return (op === 'eq' ? a === b : a.toLowerCase() === b.toLowerCase()) !== negate;
  }));

/** Lê os filtros coluna=in.(a,b); valor com vírgula ou parêntese vem entre aspas. Lista vazia não casa com nada. */
const inFilters = (url: URL) => {
  const out: [string, string[]][] = [];
  url.searchParams.forEach((v, k) => {
    if (!v.startsWith('in.(') || !v.endsWith(')')) return;
    const items = v.slice(4, -1).match(/"(?:\\.|[^"\\])*"|[^,]+/g) ?? [];
    out.push([k, items.map(i => (i.startsWith('"') ? i.slice(1, -1).replace(/\\(.)/g, '$1') : i))]);
  });
  return out;
};

/** Lê coluna=gte.valor e coluna=lte.valor, comparando como texto (datas AAAA-MM-DD). */
const matchesRange = (url: URL, row: Row): boolean => [...url.searchParams].every(([k, v]) => {
  const [, op, value] = /^(gte|lte)\.(.*)$/.exec(v) ?? [];
  if (!op) return true;
  return row[k] != null && (op === 'gte' ? String(row[k]) >= value : String(row[k]) <= value);
});

const json = (route: Route, status: number, body: unknown, headers: Record<string, string> = {}) =>
  route.fulfill({ status, contentType: 'application/json', headers: { 'access-control-allow-origin': '*', ...headers }, body: body === undefined ? '' : JSON.stringify(body) });

export const installSupabaseMock = async (page: Page, db: MockDb) => {
  await page.route(`${MOCK_SUPABASE_URL}/**`, async route => {
    const req = route.request();
    const url = new URL(req.url());
    const path = url.pathname;
    const method = req.method();
    if (method === 'OPTIONS') return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' } });

    const auth = req.headers()['authorization'] || '';
    const token = auth.replace(/^Bearer\s+/i, '');
    try {
      const payload = JSON.parse(Buffer.from(token.split('.')[1] || '', 'base64url').toString() || '{}');
      db.currentUserId = payload.sub || null;
    } catch { db.currentUserId = null; }

    const body = (() => { try { return req.postDataJSON(); } catch { return null; } })();

    // ---------------- Storage (como a RLS: só dentro da pasta {store_id}/ da loja ativa)
    if (path.startsWith('/storage/v1/object/')) {
      const rest = decodeURIComponent(path.slice('/storage/v1/object/'.length));
      const pixel = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhWz+2wAAAABJRU5ErkJggg==', 'base64');
      // Leitura pública ou por URL assinada: arquivos antigos continuam abrindo.
      if (method === 'GET') return route.fulfill({ status: 200, contentType: 'image/png', headers: { 'access-control-allow-origin': '*' }, body: pixel });
      if (method === 'DELETE') {
        // remove([caminhos]): só o que a política deixa apagar.
        const bucket = rest.split('/')[0];
        const storeId = db.activeStore[db.currentUserId!] ?? (db.user()?.isPlatformAdmin ? db.stores[0]?.id : undefined);
        const prefixes: string[] = req.postDataJSON()?.prefixes ?? [];
        const allowed = prefixes.filter(p => p.split('/')[0] === storeId && (bucket !== 'boletos' || canAccessBoletos(db)));
        db.removedFiles.push(...allowed.map(p => `${bucket}/${p}`));
        return json(route, 200, allowed.map(name => ({ name })));
      }
      const sign = rest.startsWith('sign/');
      const [bucket, ...parts] = (sign ? rest.slice('sign/'.length) : rest).split('/');
      const objectPath = parts.join('/');
      const storeId = db.activeStore[db.currentUserId!] ?? (db.user()?.isPlatformAdmin ? db.stores[0]?.id : undefined);
      if (!db.currentUserId || parts.length < 2 || parts[0] !== storeId || (bucket === 'boletos' && !canAccessBoletos(db))) {
        db.refusedUploads.push(`${bucket}/${objectPath}`);
        return json(route, 400, { statusCode: '403', error: 'Unauthorized', message: 'new row violates row-level security policy' });
      }
      if (sign) {
        db.signedFiles.push(`${bucket}/${objectPath}`);
        return json(route, 200, { signedURL: `/object/sign/${bucket}/${objectPath}?token=e2e` });
      }
      db.uploads.push(`${bucket}/${objectPath}`);
      return json(route, 200, { Key: `${bucket}/${objectPath}`, Id: uuid() });
    }

    // ---------------- Auth
    if (path.startsWith('/auth/v1/')) {
      if (path === '/auth/v1/token') {
        const u = db.users.find(x => x.email === body?.email && x.password === body?.password);
        if (!u) return json(route, 400, { error: 'invalid_grant', error_description: 'Invalid login credentials', code: 'invalid_credentials', message: 'Invalid login credentials' });
        const user = { id: u.id, email: u.email, aud: 'authenticated', role: 'authenticated', app_metadata: {}, user_metadata: { full_name: u.name }, created_at: new Date().toISOString() };
        return json(route, 200, { access_token: fakeJwt(u.id, u.email), token_type: 'bearer', expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600, refresh_token: `r-${u.id}`, user });
      }
      if (path === '/auth/v1/user') {
        const u = db.user();
        if (!u) return json(route, 401, { message: 'not logged' });
        return json(route, 200, { id: u.id, email: u.email, aud: 'authenticated', role: 'authenticated', app_metadata: {}, user_metadata: { full_name: u.name } });
      }
      if (path === '/auth/v1/logout') return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*' } });
      return json(route, 200, {});
    }

    // ---------------- Edge Functions
    if (path === '/functions/v1/manage-users') {
      db.calls.push({ name: 'manage-users', args: body || {} });
      if (db.faults.delayMs) await new Promise(r => setTimeout(r, db.faults.delayMs));
      const adminAction = handleStoreAction(body || {}, db);
      if (adminAction) return json(route, adminAction.status ?? 200, adminAction.body);
      if (body?.action === 'create_member') {
        if (body.role === 'SELLER') {
          const st = db.stores.find(s => s.id === body.store_id);
          const limit = st ? sellerLimitOf(st) : 1;
          if (db.sellers(body.store_id).length >= limit) return json(route, 400, { error: `LIMITE_VENDEDORES: o plano permite ${limit} vendedor(es).` });
        }
        let u = db.users.find(x => x.email === body.email);
        const existing = !!u;
        if (!u) { u = { id: uuid(), email: body.email, password: body.password || '12345678', name: body.name || body.email }; db.users.push(u); }
        db.members.push({ storeId: body.store_id, userId: u.id, email: u.email, name: u.name, role: body.role, permissions: body.permissions || [] });
        // Contrato do Backend: sem senha e chamado pelo admin, a conta nova recebe a provisória 12345678.
        const temp = !existing && !body.password && db.user()?.isPlatformAdmin ? '12345678' : undefined;
        return json(route, 200, { existing_account: existing, temporary_password: temp });
      }
      return json(route, 200, {});
    }

    // ---------------- RPC
    if (path.startsWith('/rest/v1/rpc/')) {
      const name = path.slice('/rest/v1/rpc/'.length);
      db.calls.push({ name, args: body || {} });
      const recurring = rpcContasFixas(name, body || {}, db);
      if (recurring === 'perdida') return route.abort();
      if (recurring) return json(route, recurring.status ?? 200, recurring.body);
      const h = RPC[name];
      if (name === 'admin_end_trial' && db.faults.endTrialDelayMs) await new Promise(r => setTimeout(r, db.faults.endTrialDelayMs));
      if (!h) return json(route, 404, { code: 'PGRST202', message: `Could not find the function public.${name}` });
      const res = h(body || {}, db);
      return json(route, res.status ?? 200, res.body);
    }

    // ---------------- Tabelas
    if (path.startsWith('/rest/v1/')) {
      const table = path.slice('/rest/v1/'.length);
      if (TABELAS_099.includes(table) && !db.contasFixas) return json(route, 404, { code: 'PGRST205', message: `Could not find the table 'public.${table}' in the schema cache` });
      const rows = db.table(table);
      const filters = eqFilters(url);
      const match = (r: Row) => filters.every(([k, v]) => String(r[k]) === v) && matchesOr(url, r);
      const wantsObject = (req.headers()['accept'] || '').includes('vnd.pgrst.object');

      if (table === 'stores' && method === 'GET') {
        const found = db.stores.filter(s => filters.every(([k, v]) => k !== 'id' || s.id === v))
          .map(s => ({ id: s.id, name: s.name, seller_max_discount_percent: s.maxDiscount ?? 10, custom_seller_limit: s.customLimit ?? null }));
        if (wantsObject) return found.length ? json(route, 200, found[0]) : json(route, 406, { code: 'PGRST116', message: 'no rows' });
        return json(route, 200, found);
      }

      // Assinatura do Personalizado (subscriptions, como o banco): valor mensal salvo da loja, se houver.
      if (table === 'subscriptions' && method === 'GET') {
        const subs = db.stores
          .filter(s => s.plan === 'customizado' && s.customCents !== undefined && filters.every(([k, v]) => k !== 'store_id' || s.id === v))
          .map(s => ({ store_id: s.id, plan_id: 'customizado', status: 'active', price_cents: s.customCents, current_period_start: s.createdAt }));
        if (wantsObject) return subs.length ? json(route, 200, subs[0]) : json(route, 406, { code: 'PGRST116', message: 'no rows' });
        return json(route, 200, subs);
      }

      if (table === 'profiles' && method === 'GET') {
        const u = db.user();
        const p = u ? [{ id: u.id, name: u.name, email: u.email, is_platform_admin: !!u.isPlatformAdmin, roles: [] }] : [];
        return wantsObject ? json(route, p.length ? 200 : 406, p[0] ?? { message: 'no rows' }) : json(route, 200, p);
      }

      if (method === 'GET' || method === 'HEAD') {
        const lists = inFilters(url);
        // Como o RLS: linha com loja só aparece na loja ativa. Sem store_id (maioria dos testes, uma loja só), aparece sempre.
        const activeStore = db.activeStore[db.currentUserId!];
        const visible = (r: Row) => !r.store_id || r.store_id === activeStore;
        const found = rows.filter(r => visible(r) && match(r) && matchesRange(url, r) && lists.every(([k, values]) => values.includes(String(r[k]))));
        if (wantsObject) return found.length ? json(route, 200, found[0]) : json(route, 406, { code: 'PGRST116', message: 'no rows' });
        return json(route, 200, found, { 'content-range': `0-${Math.max(found.length - 1, 0)}/${found.length}` });
      }
      if (method === 'POST' || method === 'PATCH') {
        const missing = (db.missingColumns[table] ?? []).find(c => (Array.isArray(body) ? body : [body]).some((r: Row) => r && c in r));
        if (missing) return json(route, 400, { code: 'PGRST204', message: `Could not find the '${missing}' column of '${table}' in the schema cache` });
        // 098: o limite conta caracteres, não unidades UTF-16.
        if (table === 'transactions' && (Array.isArray(body) ? body : [body]).some((r: Row) => [...String(r?.payment_notes ?? '')].length > 500)) {
          return json(route, 400, { code: '23514', message: 'new row for relation "transactions" violates check constraint "transactions_payment_notes_tamanho"' });
        }
      }
      if (method === 'POST') {
        const list = (Array.isArray(body) ? body : [body]).map((r: Row) => ({ id: r.id || uuid(), ...r }));
        for (const r of list) {
          const i = rows.findIndex(x => x.id === r.id);
          if (i >= 0) rows[i] = { ...rows[i], ...r }; else rows.push(r);
        }
        return json(route, 201, wantsObject ? list[0] : list);
      }
      if (method === 'PATCH') {
        const updated: Row[] = [];
        rows.forEach((r, i) => { if (match(r)) { rows[i] = { ...r, ...body }; updated.push(rows[i]); } });
        return json(route, 200, wantsObject ? updated[0] ?? null : updated);
      }
      if (method === 'DELETE') {
        // 063: DELETE direto em sales negado para todos os papéis (só pela RPC delete_sale).
        if (table === 'sales') return json(route, 403, { code: '42501', message: 'permission denied for table sales' });
        const inLists = inFilters(url);
        // 099: excluir a conta deixa o mês marcado como excluído.
        if (table === 'transactions') {
          const gone = new Set(rows.filter(r => match(r) && inLists.every(([k, values]) => values.includes(String(r[k])))).map(r => r.id));
          for (const link of db.table('recurring_bill_months')) if (gone.has(link.transaction_id)) link.transaction_id = null;
        }
        db.tables[table] = rows.filter(r => !(match(r) && inLists.every(([k, values]) => values.includes(String(r[k])))));
        return json(route, 200, []);
      }
    }

    return json(route, 404, { message: `mock: rota sem resposta ${method} ${path}` });
  });
};
