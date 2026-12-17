import React, { useCallback, useEffect, useState } from 'react';
import { Loader2, RefreshCcw, X, Plus, Eye } from 'lucide-react';
import { useStore } from '../../contexts/StoreContext';
import { confirmDialog, alertDialog } from '../UI';
import { formatRemaining } from '../SubscriptionBanner';
import {
  AdminStoreFilters, AdminStoreRow, StoreStatus, closeStore, extendStore, listStores, setStoreStatus,
} from '../../lib/adminApi';
import { CUSTOM_PLAN_CODE, CUSTOM_PLAN_NAME, PLANS, PlanCode, isPlanCode } from '../../lib/plans';
import { CreateStoreForm } from './CreateStoreForm';
import { PlanChangePanel } from './PlanChangePanel';
import { ModuleOverridesPanel } from './ModuleOverridesPanel';
import { DeleteStorePanel } from './DeleteStorePanel';
import { EndTrialPanel } from './EndTrialPanel';
import { canEndTrial, cycleLabel, endTrialPlanName, endTrialPriceText } from '../../lib/endTrial';
import { TeamPanel } from '../TeamPanel';
import { SignupQueuePanel } from './SignupQueuePanel';

/**
 * Painel admin da plataforma: uma tela de assinaturas (decisões 33–38 e 41).
 * Substitui StoreAdmin, AdminDashboard e ClientesArea.
 * - Só o dono do SaaS (is_platform_admin): o App só monta esta tela para ele; o banco confere de novo.
 * - Sem KPIs (MRR, churn, totais), sem motivo obrigatório e sem duas etapas.
 * - Ações: criar loja, estender, suspender/reativar, encerrar, trocar plano, override de módulo, equipe.
 * - "Abrir loja" usa a impersonação (só o dono do SaaS, sem limite de tempo e sem log).
 * - Pagamento manual: adiado com a cobrança (decisões 5–12).
 */

const STATUS_LABEL: Record<StoreStatus, string> = {
  trial: 'Em teste',
  active: 'Ativa',
  suspended: 'Suspensa',
  expired: 'Encerrada / vencida',
};
const STATUS_CLASS: Record<StoreStatus, string> = {
  trial: 'bg-[#6366F1]/15 text-[#818CF8] border border-[#6366F1]/30',
  active: 'bg-[#10B981]/15 text-[#10B981] border border-[#10B981]/30',
  suspended: 'bg-[#64748B]/20 text-slate-300 border border-[#64748B]/30',
  expired: 'bg-[#F43F5E]/15 text-[#FB7185] border border-[#F43F5E]/30',
};
const PLAN_LABEL: Record<string, string> = Object.fromEntries([...PLANS.map(p => [p.code, p.name]), ['trial', 'Teste'], [CUSTOM_PLAN_CODE, CUSTOM_PLAN_NAME]]);

export const planLabel = (plan: string | null) => (plan ? PLAN_LABEL[plan] ?? 'Plano legado' : 'Sem assinatura');

const StatusBadge: React.FC<{ status: StoreStatus }> = ({ status }) => (
  <span className={`inline-flex items-center gap-1.5 text-xs font-semibold px-2.5 py-0.5 rounded-full whitespace-nowrap ${STATUS_CLASS[status] ?? STATUS_CLASS.active}`}>
    {status === 'active' && <span className="w-1.5 h-1.5 rounded-full bg-[#10B981] animate-pulse" aria-hidden="true" />}
    {STATUS_LABEL[status] ?? status}
  </span>
);

const remainingText = (s: AdminStoreRow, now: number) => {
  if (!s.endsAt) return 'Sem vencimento';
  const ms = s.endsAt.getTime() - now;
  return ms <= 0 ? `Vencido em ${s.endsAt.toLocaleDateString('pt-BR')}` : `${formatRemaining(ms)} (${s.endsAt.toLocaleDateString('pt-BR')})`;
};

const PendingBadge: React.FC = () => (
  <span className="text-xs font-semibold px-2.5 py-0.5 rounded-full whitespace-nowrap bg-[#F43F5E]/15 text-[#FB7185] border border-[#F43F5E]/30">Exclusão pendente</span>
);

type Tab = 'assinatura' | 'contratar' | 'plano' | 'modulos' | 'equipe' | 'excluir';
const TABS: { id: Tab; label: string }[] = [
  { id: 'assinatura', label: 'Assinatura' },
  { id: 'contratar', label: 'Encerrar teste' },
  { id: 'plano', label: 'Plano' },
  { id: 'modulos', label: 'Módulos' },
  { id: 'equipe', label: 'Equipe' },
  { id: 'excluir', label: 'Excluir' },
];

const btn = 'px-3.5 py-2 rounded-lg text-sm font-semibold transition-all duration-200 disabled:opacity-50';
const btnPrimary = `${btn} bg-[#6366F1] text-white hover:bg-[#5558E6] shadow-[0_0_20px_rgba(99,102,241,0.22)]`;
const btnOutline = `${btn} border border-white/[0.1] bg-[#131826] text-slate-200 hover:bg-white/[0.06] hover:border-white/20`;
const btnDanger = `${btn} border border-[#F43F5E]/35 bg-[#F43F5E]/10 text-[#FB7185] hover:bg-[#F43F5E]/20`;
const END_TRIAL_LABEL = 'Encerrar teste e contratar';
const field = 'rounded-lg border border-white/[0.08] px-3 py-2 text-sm bg-[#0D111C] text-slate-100 placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-[#6366F1]/50';

export const AdminPanel: React.FC = () => {
  const { startImpersonation, stopImpersonation, impersonatedStore, activeStore, reload, isPlatformAdmin } = useStore();
  const [rows, setRows] = useState<AdminStoreRow[]>([]);
  const [next, setNext] = useState<{ afterKey: string; afterId: string } | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [filters, setFilters] = useState<AdminStoreFilters>({ status: '', plan: '', q: '' });
  const [search, setSearch] = useState('');
  const [now, setNow] = useState(() => Date.now());
  const [openId, setOpenId] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>('assinatura');
  const [creating, setCreating] = useState(false);
  // Enquanto a criação está em andamento, o formulário não fecha.
  const [createBusy, setCreateBusy] = useState(false);
  const [deleteBusy, setDeleteBusy] = useState(false);
  // Enquanto "Encerrar teste e contratar" envia, a ficha não fecha nem troca de aba.
  const [endTrialBusy, setEndTrialBusy] = useState(false);
  const [busy, setBusy] = useState(false);
  const [customDays, setCustomDays] = useState('30');

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const page = await listStores(filters);
      setRows(page.items);
      setNext(page.next);
    } catch (e: any) {
      setError(e?.message || 'Não foi possível carregar as lojas.');
    } finally {
      setLoading(false);
    }
  }, [filters]);

  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 30000);
    return () => window.clearInterval(t);
  }, []);
  // Busca: espera o usuário parar de digitar.
  useEffect(() => {
    const t = window.setTimeout(() => setFilters(f => (f.q === search ? f : { ...f, q: search })), 350);
    return () => window.clearTimeout(t);
  }, [search]);

  const loadMore = async () => {
    if (!next) return;
    setLoadingMore(true);
    try {
      const page = await listStores(filters, next);
      setRows(r => [...r, ...page.items]);
      setNext(page.next);
    } catch (e: any) {
      await alertDialog(e?.message || 'Não foi possível carregar mais lojas.', 'Erro');
    } finally {
      setLoadingMore(false);
    }
  };

  // Busca local complementa o filtro do servidor enquanto a RPC não aceitar `q`.
  const q = (filters.q || '').trim().toLowerCase();
  const visible = q
    ? rows.filter(r => r.name.toLowerCase().includes(q) || (r.ownerEmail || '').toLowerCase().includes(q))
    : rows;
  const selected = rows.find(r => r.id === openId) || null;

  const run = async (label: string, fn: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await fn();
      await load();
      await alertDialog(label, 'Pronto');
    } catch (e: any) {
      await alertDialog(e?.message || 'Não foi possível salvar. Nada foi alterado.', 'Erro');
    } finally {
      setBusy(false);
    }
  };

  const extend = async (s: AdminStoreRow, amount: { hours?: number; days?: number }, text: string) => {
    if (!(await confirmDialog(`Estender o acesso de "${s.name}" em ${text}?`, { title: 'Estender', confirmLabel: 'Estender' }))) return;
    await run(`Prazo de "${s.name}" estendido em ${text}.`, () => extendStore(s.id, amount));
  };

  const toggleSuspend = async (s: AdminStoreRow) => {
    const suspend = s.status !== 'suspended';
    const ok = await confirmDialog(
      suspend ? `Suspender "${s.name}"? A loja perde o acesso agora.` : `Reativar o acesso de "${s.name}"?`,
      { title: suspend ? 'Suspender loja' : 'Reativar loja', confirmLabel: suspend ? 'Suspender' : 'Reativar', danger: suspend },
    );
    if (!ok) return;
    await run(suspend ? `"${s.name}" suspensa.` : `"${s.name}" reativada.`, () => setStoreStatus(s.id, suspend ? 'suspended' : 'active'));
  };

  const close = async (s: AdminStoreRow) => {
    const ok = await confirmDialog(`Encerrar "${s.name}"? A loja fica sem acesso.`, { title: 'Encerrar loja', confirmLabel: 'Encerrar', danger: true });
    if (!ok) return;
    await run(`"${s.name}" encerrada.`, () => closeStore(s.id));
  };

  const openStore = async (s: AdminStoreRow) => {
    try {
      await startImpersonation(s.id, s.name);
    } catch (e: any) {
      await alertDialog(e?.message || 'Não foi possível abrir a loja.', 'Erro');
    }
  };

  // Loja com exclusão pendente só oferece concluir a exclusão.
  const openDetail = (s: AdminStoreRow) => { setOpenId(s.id); setTab(s.deletionPending ? 'excluir' : 'assinatura'); };
  const closeCreate = () => { if (!createBusy) setCreating(false); };
  const closeDetail = () => { if (!deleteBusy && !endTrialBusy) setOpenId(null); };
  const openEndTrial = (s: AdminStoreRow) => { setOpenId(s.id); setTab('contratar'); };

  /** Loja excluída: fecha o painel, tira da lista e sai dela se era a loja aberta. */
  const afterDelete = async (s: AdminStoreRow, loginsKept: number) => {
    setDeleteBusy(false);
    setOpenId(null);
    setRows(r => r.filter(x => x.id !== s.id));
    await alertDialog(`A loja "${s.name}" foi excluída.${loginsKept ? ` ${loginsKept} login(s) mantido(s).` : ''}`, 'Pronto');
    if (impersonatedStore?.id === s.id) await stopImpersonation();
    else if (activeStore?.id === s.id) await reload();
    else await load();
  };

  return (
    <div className="dark min-h-full bg-[#0B0E17] text-slate-100 relative overflow-x-hidden">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-0 h-72 bg-[radial-gradient(ellipse_at_top,rgba(99,102,241,0.14),transparent_65%)]"
      />
      <div className="relative max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-8 space-y-6" data-testid="admin-panel">
        <header className="flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2.5 flex-wrap">
              <h1 className="text-xl sm:text-2xl font-semibold text-[#F8FAFC]">Assinaturas</h1>
              <span className="px-2.5 py-0.5 rounded-full text-xs font-medium bg-[#6366F1]/15 text-[#818CF8] border border-[#6366F1]/30">
                Admin SaaS
              </span>
            </div>
            <p className="text-xs sm:text-sm text-slate-400">Lojas, planos e prazos. Só o dono do SaaS acessa esta tela.</p>
          </div>
          <div className="flex gap-2">
            <button onClick={() => setCreating(true)} className={`${btnPrimary} flex items-center gap-1.5`}><Plus size={16} aria-hidden="true" /> Criar loja</button>
            <button onClick={load} className={`${btnOutline} flex items-center gap-2`}><RefreshCcw size={14} aria-hidden="true" /> Atualizar</button>
          </div>
        </header>

        <SignupQueuePanel onApproved={load} />

        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4 bg-[#131826] p-4 rounded-xl border border-white/[0.06]">
          <input aria-label="Buscar loja ou e-mail do dono" placeholder="Buscar loja ou e-mail do dono" value={search} onChange={e => setSearch(e.target.value)} className={field} />
          <select aria-label="Plano" value={filters.plan} onChange={e => setFilters(f => ({ ...f, plan: e.target.value as PlanCode | typeof CUSTOM_PLAN_CODE | '' }))} className={field}>
            <option value="">Todos os planos</option>
            {PLANS.map(p => <option key={p.code} value={p.code}>{p.name}</option>)}
            <option value={CUSTOM_PLAN_CODE}>{CUSTOM_PLAN_NAME}</option>
          </select>
          <select aria-label="Status" value={filters.status} onChange={e => setFilters(f => ({ ...f, status: e.target.value as StoreStatus | '' }))} className={field}>
            <option value="">Todos os status</option>
            {(Object.keys(STATUS_LABEL) as StoreStatus[]).map(s => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}
          </select>
          {(filters.plan || filters.status || search) && (
            <button onClick={() => { setSearch(''); setFilters({ status: '', plan: '', q: '' }); }} className="text-sm text-[#818CF8] hover:text-white underline justify-self-start self-center">Limpar filtros</button>
          )}
        </div>

        {loading && <p className="flex items-center gap-2 text-sm text-slate-300"><Loader2 size={16} className="animate-spin text-[#6366F1]" aria-hidden="true" /> Carregando…</p>}

        {!loading && error && (
          <div role="alert" className="bg-[#131826] rounded-xl border border-[#F43F5E]/30 p-6 text-center space-y-3">
            <p className="text-[#FB7185] text-sm">{error}</p>
            <button onClick={load} className={btnPrimary}>Tentar de novo</button>
          </div>
        )}

        {!loading && !error && visible.length === 0 && (
          <div className="bg-[#131826] rounded-xl border border-white/[0.06] p-6 text-center text-slate-400 text-sm">
            {rows.length === 0 ? 'Nenhuma loja encontrada.' : 'Nenhuma loja com esses filtros.'}
          </div>
        )}

        {!loading && !error && visible.length > 0 && (
          <>
            {/* Celular: cartões */}
            <ul className="space-y-3 md:hidden">
              {visible.map(s => (
                <li key={s.id}>
                  <button
                    onClick={() => openDetail(s)}
                    className="w-full text-left bg-[#131826] rounded-xl border border-white/[0.06] hover:border-white/15 transition-all duration-200 p-4 space-y-1.5"
                    data-testid="admin-store-card"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <span className="font-semibold text-white break-words">{s.name}</span>
                      {s.deletionPending ? <PendingBadge /> : <StatusBadge status={s.status} />}
                    </div>
                    <p className="text-sm text-slate-300 tabular-nums">{planLabel(s.plan)} · {remainingText(s, now)}</p>
                    {s.ownerEmail && <p className="text-xs text-[#64748B] break-all">{s.ownerEmail}</p>}
                  </button>
                  {canEndTrial(s) && (
                    <button onClick={() => openEndTrial(s)} className={`${btnOutline} w-full mt-2`} aria-label={`${END_TRIAL_LABEL}: ${s.name}`}>{END_TRIAL_LABEL}</button>
                  )}
                </li>
              ))}
            </ul>

            {/* Desktop: tabela */}
            <div className="hidden md:block overflow-x-auto bg-[#131826] rounded-xl border border-white/[0.06]">
              <table className="w-full text-sm">
                <thead className="bg-[#0D111C] text-left text-[11px] uppercase tracking-[0.06em] font-semibold text-[#94A3B8] border-b border-white/[0.06]">
                  <tr>
                    <th scope="col" className="px-4 py-3.5">Loja</th>
                    <th scope="col" className="px-4 py-3.5">Dono</th>
                    <th scope="col" className="px-4 py-3.5">Plano</th>
                    <th scope="col" className="px-4 py-3.5">Vendedores</th>
                    <th scope="col" className="px-4 py-3.5">Status</th>
                    <th scope="col" className="px-4 py-3.5">Vencimento</th>
                    <th scope="col" className="px-4 py-3.5 text-right">Ações</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.06]">
                  {visible.map(s => (
                    <tr key={s.id} className="hover:bg-white/[0.02] transition-colors" data-testid="admin-store-row">
                      <td className="px-4 py-3.5 font-medium text-white">{s.name}</td>
                      <td className="px-4 py-3.5 text-slate-300 break-all">{s.ownerEmail || '—'}</td>
                      <td className="px-4 py-3.5">
                        <span className={`inline-flex px-2.5 py-0.5 rounded-full text-xs font-medium border ${
                          s.plan === CUSTOM_PLAN_CODE
                            ? 'bg-[#6366F1]/15 text-[#818CF8] border-[#6366F1]/25'
                            : 'bg-white/[0.05] text-slate-200 border-white/[0.08]'
                        }`}>
                          {planLabel(s.plan)}
                        </span>
                      </td>
                      <td className="px-4 py-3.5 text-slate-300 tabular-nums">
                        {s.sellersCount ?? '—'}{s.maxSellers != null ? ` / ${s.maxSellers}` : ''}
                      </td>
                      <td className="px-4 py-3.5">{s.deletionPending ? <PendingBadge /> : <StatusBadge status={s.status} />}</td>
                      <td className="px-4 py-3.5 text-slate-300 tabular-nums">{remainingText(s, now)}</td>
                      <td className="px-4 py-3.5">
                        <div className="flex justify-end gap-2">
                          {s.deletionPending
                            ? <button onClick={() => openDetail(s)} className={btnDanger}>Concluir exclusão</button>
                            : (
                              <>
                                <button onClick={() => openStore(s)} className={`${btnOutline} flex items-center gap-1.5`} aria-label={`Abrir a loja ${s.name}`}><Eye size={14} aria-hidden="true" /> Abrir</button>
                                {canEndTrial(s) && (
                                  <button onClick={() => openEndTrial(s)} className={`${btnOutline} whitespace-nowrap`} aria-label={`${END_TRIAL_LABEL}: ${s.name}`}>{END_TRIAL_LABEL}</button>
                                )}
                                <button onClick={() => openDetail(s)} className={btnPrimary}>Gerenciar</button>
                              </>
                            )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {next && (
              <div className="text-center">
                <button onClick={loadMore} disabled={loadingMore} className={btnOutline}>{loadingMore ? 'Carregando…' : 'Carregar mais'}</button>
              </div>
            )}
          </>
        )}

        {creating && (
          <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm md:flex md:justify-end" onClick={closeCreate}>
            <aside role="dialog" aria-modal="true" aria-label="Criar loja" onClick={e => e.stopPropagation()} className="dark bg-[#0D111C] border-l border-white/[0.08] text-slate-100 w-full md:w-[480px] h-full overflow-y-auto shadow-2xl p-5">
              <div className="flex items-center justify-between mb-4 pb-3 border-b border-white/[0.06]">
                <h2 className="text-lg font-semibold text-[#F8FAFC]">Criar loja</h2>
                <button onClick={closeCreate} disabled={createBusy} aria-label="Fechar" className="p-2 rounded-lg text-slate-400 hover:text-white hover:bg-white/[0.06] disabled:opacity-40"><X size={18} /></button>
              </div>
              <CreateStoreForm onCancel={() => setCreating(false)} onCreated={() => load()} onBusyChange={setCreateBusy} />
            </aside>
          </div>
        )}

        {selected && (
          <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm md:flex md:justify-end" onClick={closeDetail}>
            <aside role="dialog" aria-modal="true" aria-label={`Gerenciar ${selected.name}`} onClick={e => e.stopPropagation()} className={`dark bg-[#0D111C] border-l border-white/[0.08] text-slate-100 w-full h-full overflow-y-auto shadow-2xl ${tab === 'equipe' ? 'md:w-[min(1040px,100vw)]' : 'md:w-[640px]'}`}>
              <div className="flex items-start justify-between gap-2 p-5 border-b border-white/[0.06]">
                <div className="min-w-0">
                  <h2 className="font-semibold text-lg text-[#F8FAFC] break-words">{selected.name}</h2>
                  <div className="flex flex-wrap gap-2 items-center text-sm mt-1.5">
                    <StatusBadge status={selected.status} />
                    <span className="text-slate-400 tabular-nums">{planLabel(selected.plan)} · {remainingText(selected, now)}</span>
                  </div>
                </div>
                <div className="flex gap-2 shrink-0">
                  {!selected.deletionPending && <button onClick={() => openStore(selected)} className={`${btnOutline} flex items-center gap-1.5`}><Eye size={14} aria-hidden="true" /> Abrir loja</button>}
                  <button onClick={closeDetail} disabled={deleteBusy || endTrialBusy} aria-label="Fechar" className="p-2 rounded-lg text-slate-400 hover:text-white hover:bg-white/[0.06] disabled:opacity-40"><X size={18} /></button>
                </div>
              </div>

              <nav className="flex gap-1 overflow-x-auto px-4 pt-2 border-b border-white/[0.06]" role="tablist">
                {TABS.filter(t => (!selected.deletionPending || t.id === 'excluir') && (t.id !== 'contratar' || canEndTrial(selected))).map(t => (
                  <button
                    key={t.id}
                    role="tab"
                    aria-selected={tab === t.id}
                    disabled={deleteBusy || endTrialBusy}
                    onClick={() => setTab(t.id)}
                    className={`whitespace-nowrap px-3.5 py-2 text-sm rounded-t-lg transition-colors ${
                      tab === t.id
                        ? 'font-semibold text-white border-b-2 border-[#6366F1]'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {t.label}
                  </button>
                ))}
              </nav>

              <div className="p-5 space-y-5 text-sm text-slate-200" role="tabpanel">
                {tab === 'assinatura' && (
                  <>
                    <dl className="grid grid-cols-1 sm:grid-cols-2 gap-3 bg-[#131826] p-4 rounded-xl border border-white/[0.06]">
                      <div><dt className="text-[11px] uppercase tracking-[0.06em] text-[#94A3B8]">Dono</dt><dd className="break-all mt-0.5 text-white">{selected.ownerEmail || '—'}</dd></div>
                      <div><dt className="text-[11px] uppercase tracking-[0.06em] text-[#94A3B8]">Plano</dt><dd className="mt-0.5 text-white">{planLabel(selected.plan)}</dd></div>
                      <div><dt className="text-[11px] uppercase tracking-[0.06em] text-[#94A3B8]">Vencimento</dt><dd className="mt-0.5 text-white tabular-nums">{selected.endsAt ? selected.endsAt.toLocaleString('pt-BR') : '—'}</dd></div>
                      <div><dt className="text-[11px] uppercase tracking-[0.06em] text-[#94A3B8]">Criada em</dt><dd className="mt-0.5 text-white tabular-nums">{selected.createdAt ? new Date(selected.createdAt).toLocaleDateString('pt-BR') : '—'}</dd></div>
                    </dl>

                    {canEndTrial(selected) && (
                      <section aria-labelledby="contratar-h" className="space-y-3 bg-[#131826] p-4 rounded-xl border border-[#6366F1]/30">
                        <h3 id="contratar-h" className="font-semibold text-[#F8FAFC]">Teste grátis</h3>
                        <p className="text-slate-400">Encerra o teste agora e começa a assinatura paga hoje, no plano e ciclo escolhidos.</p>
                        <button disabled={busy} onClick={() => setTab('contratar')} className={btnPrimary}>{END_TRIAL_LABEL}</button>
                      </section>
                    )}

                    <section aria-labelledby="estender-h" className="space-y-3 bg-[#131826] p-4 rounded-xl border border-white/[0.06]">
                      <h3 id="estender-h" className="font-semibold text-[#F8FAFC]">Estender prazo</h3>
                      <div className="flex flex-wrap gap-2">
                        <button disabled={busy} onClick={() => extend(selected, { hours: 1 }, '1 hora')} className={btnOutline}>+1 hora</button>
                        <button disabled={busy} onClick={() => extend(selected, { hours: 24 }, '24 horas')} className={btnOutline}>+24 horas</button>
                        <button disabled={busy} onClick={() => extend(selected, { days: 7 }, '7 dias')} className={btnOutline}>+7 dias</button>
                        <button disabled={busy} onClick={() => extend(selected, { days: 30 }, '30 dias')} className={btnOutline}>+30 dias</button>
                      </div>
                      <div className="flex flex-wrap items-end gap-2">
                        <label className="flex flex-col text-xs text-slate-400">
                          Outro prazo (dias)
                          <input type="number" min={1} max={3650} value={customDays} onChange={e => setCustomDays(e.target.value)} className={`${field} w-28 mt-1 tabular-nums`} />
                        </label>
                        <button
                          disabled={busy || !(Number(customDays) > 0)}
                          onClick={() => extend(selected, { days: Math.floor(Number(customDays)) }, `${Math.floor(Number(customDays))} dias`)}
                          className={btnPrimary}
                        >Estender</button>
                      </div>
                    </section>

                    <section aria-labelledby="status-h" className="space-y-3 bg-[#131826] p-4 rounded-xl border border-white/[0.06]">
                      <h3 id="status-h" className="font-semibold text-[#F8FAFC]">Acesso da loja</h3>
                      <div className="flex flex-wrap gap-2">
                        <button disabled={busy} onClick={() => toggleSuspend(selected)} className={selected.status === 'suspended' ? btnPrimary : btnDanger}>
                          {selected.status === 'suspended' ? 'Reativar loja' : 'Suspender loja'}
                        </button>
                        <button disabled={busy || selected.status === 'expired'} onClick={() => close(selected)} className={btnDanger}>Encerrar loja</button>
                      </div>
                    </section>

                    <p className="text-xs text-[#64748B]">
                      Cobrança automática e pagamento manual ainda não estão disponíveis nesta tela.
                    </p>
                  </>
                )}

                {tab === 'contratar' && canEndTrial(selected) && (
                  <EndTrialPanel
                    key={selected.id}
                    store={selected}
                    onBusyChange={setEndTrialBusy}
                    onDone={async (res, sum) => {
                      setTab('assinatura');
                      await load();
                      const until = res?.period_end ? ` Vale até ${new Date(res.period_end).toLocaleDateString('pt-BR')}.` : '';
                      await alertDialog(
                        `Teste encerrado. "${selected.name}" agora está no plano ${endTrialPlanName(sum.plan)} (${cycleLabel(sum.cycle).toLowerCase()}), ${endTrialPriceText(res?.price_cents ?? sum.priceCents, sum.cycle)}. A cobrança começa hoje.${until}`,
                        'Pronto',
                      );
                    }}
                  />
                )}

                {tab === 'plano' && (
                  <PlanChangePanel
                    key={selected.id}
                    storeId={selected.id}
                    storeName={selected.name}
                    currentPlan={selected.plan === CUSTOM_PLAN_CODE ? CUSTOM_PLAN_CODE : selected.plan === 'trial' ? 'trial' : isPlanCode(selected.plan) ? selected.plan : null}
                    onChanged={load}
                  />
                )}

                {tab === 'modulos' && <ModuleOverridesPanel key={selected.id} storeId={selected.id} />}

                {tab === 'excluir' && (
                  <DeleteStorePanel key={selected.id} storeId={selected.id} storeName={selected.name} onBusyChange={setDeleteBusy} onDeleted={o => afterDelete(selected, o.loginsKept)} onPartial={load} />
                )}

                {tab === 'equipe' && (
                  <TeamPanel key={selected.id} store={{ id: selected.id, name: selected.name, plan: selected.plan }} onChanged={load} />
                )}
              </div>
            </aside>
          </div>
        )}
      </div>
    </div>
  );
};
