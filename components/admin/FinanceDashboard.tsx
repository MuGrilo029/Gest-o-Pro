import React, { useEffect, useState } from 'react';
import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer } from 'recharts';
import {
  AlertTriangle,
  ArrowRightLeft,
  BarChart3,
  Calendar,
  Clock,
  Info,
  Loader2,
  PauseCircle,
  ShieldAlert,
  Timer,
  Trash2,
  TrendingUp,
  UserMinus,
  UserPlus,
  Users,
  Wallet,
} from 'lucide-react';
import {
  BASE_TEXT,
  CHURN_TEXT,
  EXCLUIDAS_DE_PAGANTES_TEXT,
  EXCLUIDAS_TEXT,
  FAIXA_LABEL,
  MANUAL_RECEIVED_NOTICE,
  SITUACAO_LABEL,
  SUSPENSAS_TEXT,
  VENCIDAS_TEXT,
  baseSum,
  formatCentsBRL,
  formatPct,
  metricText,
  semTesteNote,
  taxaNote,
} from '../../lib/financeDashboard';
import { FinanceDashboardData, SAMPLE_LABEL } from '../../lib/financeDashboardModel';
import { loadFinanceDashboard } from '../../lib/financeDashboardData';
import { AdminStoreRow, StoreStatus, listStores } from '../../lib/adminApi';
import { useStore } from '../../contexts/StoreContext';

const STATUS_TEXT: Record<StoreStatus, string> = { active: 'Ativa', trial: 'Teste', suspended: 'Suspensa', expired: 'Expirada' };
const STATUS_BADGE_CLASS: Record<StoreStatus, string> = {
  active: 'bg-[#10B981]/15 text-[#10B981] border-[#10B981]/30',
  trial: 'bg-[#6366F1]/15 text-[#818CF8] border-[#6366F1]/30',
  suspended: 'bg-[#64748B]/20 text-slate-300 border-[#64748B]/30',
  expired: 'bg-[#F43F5E]/15 text-[#FB7185] border-[#F43F5E]/30',
};
const PLANO_TEXT: Record<string, string> = { inicio: 'Início', crescimento: 'Crescimento', avancado: 'Avançado', customizado: 'Personalizado' };

type Tone = 'emerald' | 'indigo' | 'amber' | 'rose' | 'slate';

const TONE_GLOW: Record<Tone, string> = {
  emerald: 'from-[#10B981]/12 via-transparent to-transparent',
  indigo: 'from-[#6366F1]/15 via-transparent to-transparent',
  amber: 'from-[#F59E0B]/12 via-transparent to-transparent',
  rose: 'from-[#F43F5E]/15 via-transparent to-transparent',
  slate: 'from-[#64748B]/10 via-transparent to-transparent',
};

const TONE_ICON_BG: Record<Tone, string> = {
  emerald: 'bg-[#10B981]/12 text-[#10B981]',
  indigo: 'bg-[#6366F1]/15 text-[#818CF8]',
  amber: 'bg-[#F59E0B]/15 text-[#F59E0B]',
  rose: 'bg-[#F43F5E]/15 text-[#F43F5E]',
  slate: 'bg-[#64748B]/15 text-slate-300',
};

const InfoTooltip: React.FC<{ title: string; text: string }> = ({ title, text }) => {
  const [hovered, setHovered] = useState(false);
  const [pinned, setPinned] = useState(false);
  const open = hovered || pinned;
  return (
    <div
      className="relative inline-flex"
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
    >
      <button
        type="button"
        aria-label={`Explicação: ${title}`}
        aria-expanded={open}
        title={text}
        onClick={() => setPinned(p => !p)}
        onFocus={() => setHovered(true)}
        onBlur={() => { setHovered(false); setPinned(false); }}
        className="p-1 rounded-md text-slate-400 hover:text-white hover:bg-white/10 transition-colors focus:outline-none focus:ring-2 focus:ring-[#6366F1]/60"
      >
        <Info size={14} aria-hidden="true" />
      </button>
      {open && (
        <div
          role="tooltip"
          className="absolute right-0 top-7 w-64 p-3 rounded-lg bg-[#0D111C] border border-white/15 text-xs leading-relaxed text-slate-200 shadow-2xl z-30"
        >
          {text}
        </div>
      )}
    </div>
  );
};

interface KpiCardProps {
  title: string;
  value: string;
  note?: string | null;
  tooltip?: string;
  tone?: Tone;
  badgeTone?: 'amber' | 'rose';
  icon?: React.ReactNode;
  footer?: React.ReactNode;
}

const KpiCard: React.FC<KpiCardProps> = ({
  title,
  value,
  note,
  tooltip,
  tone = 'indigo',
  badgeTone,
  icon,
  footer,
}) => (
  <article
    className={`relative p-5 rounded-xl bg-[#131826] border border-white/[0.06] transition-all duration-200 hover:-translate-y-0.5 hover:border-white/15 flex flex-col justify-between gap-3 ${
      badgeTone === 'rose' ? 'shadow-[inset_0_0_40px_rgba(244,63,94,0.06)]' : ''
    }`}
  >
    <div
      aria-hidden="true"
      className={`pointer-events-none absolute inset-0 rounded-xl bg-gradient-to-bl ${TONE_GLOW[tone]}`}
    />
    <div className="relative flex items-start justify-between gap-2">
      <div className="flex items-center gap-2 flex-wrap">
        {badgeTone === 'amber' ? (
          <span className="px-2 py-0.5 rounded-full text-[11px] uppercase tracking-[0.06em] font-semibold bg-[#F59E0B]/15 text-[#F59E0B]">
            {title}
          </span>
        ) : badgeTone === 'rose' ? (
          <span className="px-2 py-0.5 rounded-full text-[11px] uppercase tracking-[0.06em] font-semibold bg-[#F43F5E]/15 text-[#F43F5E]">
            {title}
          </span>
        ) : (
          <p className="text-[11px] uppercase tracking-[0.06em] font-semibold text-[#94A3B8]">{title}</p>
        )}
      </div>
      <div className="flex items-center gap-1.5 shrink-0">
        {tooltip && <InfoTooltip title={title} text={tooltip} />}
        {icon && (
          <div className={`w-8 h-8 rounded-lg flex items-center justify-center ${TONE_ICON_BG[tone]}`} aria-hidden="true">
            {icon}
          </div>
        )}
      </div>
    </div>

    <div className="relative space-y-1">
      <p className="text-xl sm:text-2xl font-bold text-white tabular-nums leading-snug break-words">{value}</p>
      {note && <p className="text-xs text-[#94A3B8] leading-relaxed">{note}</p>}
    </div>

    {footer && <div className="relative pt-1">{footer}</div>}
  </article>
);

const MrrSparkline: React.FC<{ hasValue: boolean }> = ({ hasValue }) => (
  <svg viewBox="0 0 180 28" className="w-full h-7 overflow-visible" aria-hidden="true">
    <defs>
      <linearGradient id="mrr-line" x1="0%" y1="0%" x2="100%" y2="0%">
        <stop offset="0%" stopColor="#6366F1" />
        <stop offset="100%" stopColor="#10B981" />
      </linearGradient>
    </defs>
    {hasValue ? (
      <>
        <path
          d="M 2 22 C 35 20, 60 15, 92 14 C 124 13, 148 8, 174 6"
          fill="none"
          stroke="url(#mrr-line)"
          strokeWidth="2"
          strokeLinecap="round"
        />
        <circle cx="174" cy="6" r="3" fill="#10B981" />
      </>
    ) : (
      <>
        <line x1="2" y1="20" x2="174" y2="20" stroke="url(#mrr-line)" strokeWidth="2" strokeDasharray="3 3" opacity="0.6" />
        <circle cx="174" cy="20" r="3" fill="#10B981" />
      </>
    )}
  </svg>
);

const MiniReceivedBars: React.FC<{ months: { mes: string; centavos: number }[] }> = ({ months }) => {
  const items = months.length > 0 ? months.slice(-6) : [{ mes: '1', centavos: 0 }, { mes: '2', centavos: 0 }, { mes: '3', centavos: 0 }, { mes: '4', centavos: 0 }];
  const max = Math.max(...items.map(m => m.centavos), 0);
  return (
    <svg viewBox="0 0 180 28" className="w-full h-7" aria-hidden="true">
      {items.map((m, idx) => {
        const w = 180 / items.length;
        const barW = Math.min(18, w * 0.55);
        const x = idx * w + (w - barW) / 2;
        const h = max > 0 ? Math.max(4, (m.centavos / max) * 22) : 4;
        const y = 26 - h;
        return (
          <rect
            key={`${m.mes}-${idx}`}
            x={x}
            y={y}
            width={barW}
            height={h}
            rx="2"
            fill={m.centavos > 0 ? '#10B981' : '#334155'}
            opacity={m.centavos > 0 ? 0.9 : 0.55}
          />
        );
      })}
    </svg>
  );
};

const money = (v: number) => formatCentsBRL(v);

const DARK_TOOLTIP_STYLE = {
  backgroundColor: '#0D111C',
  border: '1px solid rgba(255,255,255,0.12)',
  borderRadius: '0.5rem',
  color: '#F8FAFC',
  fontSize: '12px',
};

export const FinanceDashboard: React.FC = () => {
  const { isPlatformAdmin } = useStore();
  const [data, setData] = useState<FinanceDashboardData | null>(null);
  const [unavailable, setUnavailable] = useState(false);
  const [loading, setLoading] = useState(true);
  const [lojas, setLojas] = useState<AdminStoreRow[] | null>(null);
  const [lojasErro, setLojasErro] = useState(false);

  // Bloco Assinaturas: lista de lojas (mesma fonte da aba Assinaturas), com etiqueta de teste.
  useEffect(() => {
    if (!isPlatformAdmin) return;
    let cancelled = false;
    listStores({})
      .then(page => { if (!cancelled) setLojas(page.items); })
      .catch(() => { if (!cancelled) setLojasErro(true); });
    return () => { cancelled = true; };
  }, [isPlatformAdmin]);

  useEffect(() => {
    if (!isPlatformAdmin) return;
    let cancelled = false;
    loadFinanceDashboard()
      .then(res => {
        if (cancelled) return;
        if (res.kind === 'data') setData(res.data);
        else setUnavailable(true);
      })
      .catch(() => { if (!cancelled) setUnavailable(true); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [isPlatformAdmin]);

  if (!isPlatformAdmin) return null;

  const shell = (content: React.ReactNode) => (
    <div className="min-h-full bg-[#0B0E17] text-slate-100 relative overflow-x-hidden">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-0 h-72 bg-[radial-gradient(ellipse_at_top,rgba(99,102,241,0.14),transparent_65%)]"
      />
      <div className="relative max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-8 space-y-6" data-testid="finance-dashboard">
        {content}
      </div>
    </div>
  );

  // Aviso fixo: aparece em todos os estados.
  const notice = (
    <div role="note" className="px-4 py-2.5 rounded-xl bg-[#131826] border border-white/[0.06] text-xs sm:text-sm text-slate-300 flex items-center gap-2">
      <span className="w-2 h-2 rounded-full bg-[#6366F1] shrink-0" aria-hidden="true" />
      <span>{MANUAL_RECEIVED_NOTICE}</span>
    </div>
  );

  if (loading) {
    return shell(
      <>
        <header className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-xl sm:text-2xl font-semibold text-[#F8FAFC]">GESTÃO PRO · Financeiro</h1>
            <p className="text-xs text-[#64748B] mt-1">Pagantes, receita e atrasos da plataforma.</p>
          </div>
        </header>
        {notice}
        <p className="flex items-center gap-2 text-sm text-slate-300">
          <Loader2 size={15} className="animate-spin text-[#6366F1]" aria-hidden="true" /> Carregando dashboard…
        </p>
      </>,
    );
  }

  if (unavailable || !data) {
    return shell(
      <>
        <header className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-xl sm:text-2xl font-semibold text-[#F8FAFC]">GESTÃO PRO · Financeiro</h1>
            <p className="text-xs text-[#64748B] mt-1">Pagantes, receita e atrasos da plataforma.</p>
          </div>
        </header>
        {notice}
        <div role="status" className="p-4 rounded-xl bg-[#F59E0B]/10 border border-[#F59E0B]/30 text-[#FCD34D] text-sm">
          Dashboard aguardando o Backend (função de leitura ainda não aplicada). Nenhum número foi inventado.
        </div>
      </>,
    );
  }

  const periodo = `${data.periodo.de} a ${data.periodo.ate}`;
  const pagantes = data.pagantes.quantidade;
  const planos = data.pagantes.porPlano;
  const mrrTotal = planos.reduce((s, p) => s + p.mrrCentavos, 0);
  const atrasados = data.atrasados.quantidade;
  const baseTotal = data.baseSituacao.total;
  const baseOk = baseSum(data.baseSituacao.itens) === baseTotal;
  const recebidoTem = data.recebido.porMes.some(m => m.centavos > 0);
  const mrrHasValue = !data.mrr.semDado && (data.mrr.value ?? 0) > 0;
  const suspensosTotal = data.suspensos.suspensasPeloAdmin + data.suspensos.encerradasOuVencidas;

  return shell(
    <>
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1.5">
          <div className="flex items-center gap-2.5 flex-wrap">
            <h1 className="text-xl sm:text-2xl font-semibold text-[#F8FAFC]">GESTÃO PRO · Financeiro</h1>
            <span className="px-2.5 py-0.5 rounded-full text-xs font-medium bg-[#6366F1]/15 text-[#818CF8] border border-[#6366F1]/30">
              Admin SaaS
            </span>
          </div>
          <p className="text-xs text-slate-400">
            Pagantes, receita e atrasos da plataforma. Só o dono do SaaS acessa esta tela.
          </p>
          <p className="text-xs text-[#64748B]">
            Gerado em {data.geradoEm}. Lojas de teste excluídas dos números: {data.testesExcluidos}.
            {data.pagantes.legadosForaDosNumeros > 0 && <> Planos legados fora dos números: {data.pagantes.legadosForaDosNumeros}.</>}
          </p>
        </div>

        <div className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-[#131826] border border-white/[0.08] text-xs font-medium text-slate-200">
          <Calendar size={14} className="text-[#818CF8]" aria-hidden="true" />
          <span>Período: {periodo}</span>
        </div>
      </header>

      {data.source === 'sample' && (
        <div role="status" className="p-3 rounded-xl bg-[#F59E0B]/15 border border-[#F59E0B]/30 font-semibold text-sm text-[#FCD34D]">
          {SAMPLE_LABEL}: os números abaixo não são reais.
        </div>
      )}

      {notice}

      {/* Grid principal: 12 KPIs (3 fileiras de 4) */}
      <section aria-label="Indicadores principais" className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
        {/* Linha 1: Saúde Financeira Principal */}
        <KpiCard
          title="Pagantes"
          value={metricText(pagantes)}
          note={['Lojas pagantes agora.', semTesteNote(data.testesExcluidos)].filter(Boolean).join(' ')}
          tone="indigo"
          icon={<Users size={16} />}
        />

        <KpiCard
          title="MRR"
          value={metricText(data.mrr, money)}
          note={[data.mrr.nota, semTesteNote(data.testesExcluidos)].filter(Boolean).join(' ') || 'Receita mensal recorrente.'}
          tone="emerald"
          icon={<TrendingUp size={16} />}
          footer={<MrrSparkline hasValue={mrrHasValue} />}
        />

        <KpiCard
          title="Ticket médio"
          value={metricText(data.ticket, money)}
          note="Valor médio mensal por loja paga."
          tone="indigo"
          icon={<BarChart3 size={16} />}
        />

        <KpiCard
          title="Inadimplência"
          value={metricText(data.atrasados.inadimplencia, formatPct)}
          note="Atrasados ÷ (pagantes + atrasados)."
          tooltip={data.atrasados.inadimplencia.nota ?? 'Calculada sobre lojas pagantes somadas às atrasadas.'}
          tone="amber"
          badgeTone="amber"
          icon={<AlertTriangle size={16} />}
        />

        {/* Linha 2: Risco, Retenção e Caixa */}
        <KpiCard
          title="Atrasados"
          value={metricText(atrasados)}
          note={`MRR em atraso: ${money(data.atrasados.mrrCentavos)}`}
          tone="rose"
          badgeTone="rose"
          icon={<ShieldAlert size={16} />}
        />

        <KpiCard
          title="Suspensos"
          value={String(suspensosTotal)}
          note={`Suspensas pelo admin: ${data.suspensos.suspensasPeloAdmin}. Encerradas ou vencidas: ${data.suspensos.encerradasOuVencidas}.`}
          tone="slate"
          icon={<PauseCircle size={16} />}
        />

        <KpiCard
          title="Testes ativos"
          value={String(data.trials.ativos)}
          note={`Vencem em 7 dias: ${data.trials.vencemEm7Dias}.`}
          tone="indigo"
          icon={<Timer size={16} />}
        />

        <KpiCard
          title="Recebido"
          value={metricText(data.recebido.total, money)}
          note={`Origem: ${data.recebido.origem.replace(/_/g, ' ')}.`}
          tone="emerald"
          icon={<Wallet size={16} />}
          footer={<MiniReceivedBars months={data.recebido.porMes} />}
        />

        {/* Linha 3: Aquisição e Movimentação */}
        <KpiCard
          title="Novos pagantes"
          value={metricText(data.novosPagantes)}
          note="Novas lojas pagantes no período."
          tooltip={`Novos pagantes contabilizados entre ${data.periodo.de} e ${data.periodo.ate}.`}
          tone="emerald"
          icon={<UserPlus size={16} />}
        />

        <KpiCard
          title="Conversão trial → pago"
          value={metricText(data.conversao.lojasConvertidas)}
          note="Lojas convertidas no período."
          tooltip={taxaNote(data.conversao.taxa, formatPct)}
          tone="indigo"
          icon={<ArrowRightLeft size={16} />}
        />

        <KpiCard
          title="Churn"
          value={metricText(data.churn.encerradas)}
          note={taxaNote(data.churn.taxa, formatPct)}
          tooltip={CHURN_TEXT}
          tone="rose"
          icon={<UserMinus size={16} />}
        />

        <KpiCard
          title="Excluídas de pagantes"
          value={metricText(data.excluidasDePagantes)}
          note="Pagantes excluídas sem encerramento."
          tooltip={EXCLUIDAS_DE_PAGANTES_TEXT}
          tone="slate"
          icon={<Trash2 size={16} />}
        />
      </section>

      {/* Segunda seção: indicadores complementares (fora dos 12 cards principais) */}
      <section aria-label="Indicadores complementares" className="space-y-3">
        <h2 className="text-xs uppercase tracking-[0.06em] font-semibold text-[#94A3B8]">
          Indicadores complementares
        </h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          <KpiCard
            title="Vencidas sem renovação"
            value={metricText(data.vencidasSemRenovacao)}
            note="Fora do churn."
            tooltip={VENCIDAS_TEXT}
            tone="amber"
            icon={<Clock size={16} />}
          />

          <KpiCard
            title="Suspensas"
            value={metricText(data.suspensasCount)}
            note="Suspensas pelo admin agora."
            tooltip={SUSPENSAS_TEXT}
            tone="slate"
            icon={<PauseCircle size={16} />}
          />

          <KpiCard
            title="Excluídas"
            value={metricText(data.lojasExcluidas)}
            note="Fora da base e dos números."
            tooltip={EXCLUIDAS_TEXT}
            tone="slate"
            icon={<Trash2 size={16} />}
          />

          <KpiCard
            title="Renovações em 30 dias"
            value={String(data.renovacoes30.quantidade)}
            note={`MRR: ${money(data.renovacoes30.mrrCentavos)} · próximos 30 dias.`}
            tone="indigo"
            icon={<Calendar size={16} />}
          />

          <KpiCard
            title="Previsão do próximo mês"
            value={money(data.previsaoProximoMes.mrrCentavos)}
            note={[data.previsaoProximoMes.mes, data.previsaoProximoMes.nota].filter(Boolean).join(' · ')}
            tone="emerald"
            icon={<TrendingUp size={16} />}
          />

          <KpiCard
            title="No limite de vendedores"
            value={String(data.noLimiteDeVendedores)}
            note="Lojas no limite agora."
            tone="amber"
            icon={<Users size={16} />}
          />
        </div>
      </section>

      {/* Gráficos */}
      <section className="p-5 rounded-xl bg-[#131826] border border-white/[0.06]">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
          <div>
            <h3 className="font-semibold text-[#F8FAFC]">Recebido por mês</h3>
            <p className="text-xs text-[#64748B]">Recebido registrado manualmente.</p>
          </div>
        </div>
        {recebidoTem ? (
          <div className="h-56" role="img" aria-label="Barras: recebido por mês">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={data.recebido.porMes.map(r => ({ name: r.mes, valor: r.centavos / 100 }))}>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.06)" />
                <XAxis dataKey="name" stroke="#94A3B8" fontSize={12} />
                <YAxis stroke="#94A3B8" fontSize={12} />
                <Tooltip contentStyle={DARK_TOOLTIP_STYLE} formatter={(v: number) => money(v * 100)} />
                <Bar dataKey="valor" fill="#10B981" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        ) : (
          <p className="text-sm text-slate-400">{data.recebido.total.motivo ?? 'Nenhum pagamento registrado neste período.'}</p>
        )}
      </section>

      <section className="grid gap-4 lg:grid-cols-3">
        <div className="p-5 rounded-xl bg-[#131826] border border-white/[0.06]">
          <h3 className="font-semibold text-[#F8FAFC]">Pagantes por plano</h3>
          <p className="text-xs text-[#64748B] mb-3">Situação atual.</p>
          <div className="h-48" role="img" aria-label="Barras: pagantes por plano">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={planos.map(p => ({ name: p.rotulo, lojas: p.quantidade }))}>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.06)" />
                <XAxis dataKey="name" stroke="#94A3B8" fontSize={12} />
                <YAxis allowDecimals={false} stroke="#94A3B8" fontSize={12} />
                <Tooltip contentStyle={DARK_TOOLTIP_STYLE} />
                <Bar dataKey="lojas" fill="#6366F1" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
          <ul className="text-xs text-slate-300 mt-3 space-y-1">
            {planos.map(p => (
              <li key={p.plano} className="flex justify-between">
                <span>{p.rotulo}</span>
                <span className="tabular-nums text-slate-400">{p.semDado ? (p.motivo ?? 'sem dado') : `${p.quantidade} loja(s)`}</span>
              </li>
            ))}
          </ul>
        </div>

        <div className="p-5 rounded-xl bg-[#131826] border border-white/[0.06]">
          <h3 className="font-semibold text-[#F8FAFC]">MRR por plano</h3>
          <p className="text-xs text-[#64748B] mb-3">Total: <span className="tabular-nums text-slate-300">{money(mrrTotal)}</span>.</p>
          <div className="h-48" role="img" aria-label="Barras: MRR por plano">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={planos.map(p => ({ name: p.rotulo, valor: p.mrrCentavos / 100 }))}>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.06)" />
                <XAxis dataKey="name" stroke="#94A3B8" fontSize={12} />
                <YAxis stroke="#94A3B8" fontSize={12} />
                <Tooltip contentStyle={DARK_TOOLTIP_STYLE} formatter={(v: number) => money(v * 100)} />
                <Bar dataKey="valor" fill="#10B981" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="p-5 rounded-xl bg-[#131826] border border-white/[0.06]">
          <h3 className="font-semibold text-[#F8FAFC]">Atrasados por faixa</h3>
          <p className="text-xs text-[#64748B] mb-3">Faixa = dias desde o vencimento.</p>
          {atrasados.semDado || (atrasados.value ?? 0) === 0 ? (
            <p className="text-sm text-slate-400">{atrasados.motivo ?? 'Nenhuma loja atrasada.'}</p>
          ) : (
            <div className="h-48" role="img" aria-label="Barras: atrasados por faixa">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={data.atrasados.faixas.map(f => ({ name: FAIXA_LABEL[f.faixa] ?? f.faixa, lojas: f.quantidade }))}>
                  <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.06)" />
                  <XAxis dataKey="name" stroke="#94A3B8" fontSize={12} />
                  <YAxis allowDecimals={false} stroke="#94A3B8" fontSize={12} />
                  <Tooltip contentStyle={DARK_TOOLTIP_STYLE} />
                  <Bar dataKey="lojas" fill="#F43F5E" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>
      </section>

      {/* Base por situação */}
      <section className="p-5 rounded-xl bg-[#131826] border border-white/[0.06]">
        <h3 className="font-semibold text-[#F8FAFC]">Base por situação</h3>
        <p className="text-xs text-[#64748B] mt-1 mb-3">
          {BASE_TEXT} Total: <span className="tabular-nums text-slate-300">{baseTotal} loja(s)</span>
          {baseOk ? '' : ' (a soma das situações não bate com o total)'}.
        </p>
        <ul className="text-sm grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
          {data.baseSituacao.itens.map(i => (
            <li key={i.situacao} className="flex items-center justify-between px-3 py-2 rounded-lg bg-[#0D111C] border border-white/[0.04]">
              <span className="text-slate-300">{SITUACAO_LABEL[i.situacao] ?? i.situacao}</span>
              <span className="font-semibold text-white tabular-nums">{i.quantidade}</span>
            </li>
          ))}
        </ul>
      </section>

      {/* Bloco Assinaturas (ed86b0a) */}
      <section aria-label="Assinaturas" className="p-5 rounded-xl bg-[#131826] border border-white/[0.06] space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="font-semibold text-[#F8FAFC]">Assinaturas</h3>
          <p className="text-xs text-[#64748B]">Lojas marcadas como teste aparecem com a etiqueta "teste" e ficam fora dos números.</p>
        </div>
        {lojasErro ? (
          <p role="alert" className="text-sm text-[#FB7185]">Não foi possível carregar as assinaturas.</p>
        ) : lojas === null ? (
          <p className="text-sm text-slate-400">Carregando assinaturas…</p>
        ) : lojas.length === 0 ? (
          <p className="text-sm text-slate-400">Nenhuma loja cadastrada.</p>
        ) : (
          <ul className="divide-y divide-white/[0.06] text-sm">
            {lojas.map(l => (
              <li key={l.id} className="py-2.5 flex flex-wrap items-center gap-2.5">
                <span className="font-medium text-white">{l.name}</span>
                <span className="px-2 py-0.5 rounded-full text-xs bg-[#6366F1]/15 text-[#818CF8] border border-[#6366F1]/25">
                  {l.plan ? (PLANO_TEXT[l.plan] ?? l.plan) : 'sem plano'}
                </span>
                <span className={`px-2 py-0.5 rounded-full text-xs border ${STATUS_BADGE_CLASS[l.status] ?? 'bg-slate-800 text-slate-300 border-white/10'}`}>
                  {STATUS_TEXT[l.status] ?? l.status}
                </span>
                {l.isTest && (
                  <span className="px-2 py-0.5 rounded-full bg-[#F59E0B]/15 text-[#FCD34D] border border-[#F59E0B]/30 text-xs font-semibold">
                    teste
                  </span>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  );
};
