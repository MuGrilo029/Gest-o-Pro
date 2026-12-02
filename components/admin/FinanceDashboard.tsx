import React, { useEffect, useState } from 'react';
import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer } from 'recharts';
import { Loader2 } from 'lucide-react';
import {
  DASHBOARD_PLANS, MANUAL_RECEIVED_NOTICE, OVERDUE_BUCKETS, averageTicketCents, delinquencyLabel,
  formatCentsBRL, formatIndicatorCents, hasAnyReceived, lastMonths,
} from '../../lib/financeDashboard';
import { FinanceDashboardData, SAMPLE_LABEL } from '../../lib/financeDashboardModel';
import { loadFinanceDashboard } from '../../lib/financeDashboardData';
import { useStore } from '../../contexts/StoreContext';

/**
 * Dashboard financeiro (só o dono do SaaS). Indicadores com valor, período e "sem dado" do plano.
 * Sem escrita no banco: só leitura da RPC (quando existir).
 */

const RECEIVED_MONTHS = 12;

const Indicator: React.FC<{ title: string; value: string; period: string; emptyText?: string | null; help: string }> = ({ title, value, period, emptyText, help }) => (
  <div className="p-4 rounded-xl bg-white dark:bg-slate-800 border border-wine-100 dark:border-slate-700">
    <p className="text-xs uppercase tracking-wide text-wine-600 dark:text-slate-400">{title}</p>
    <p className="text-2xl font-bold text-wine-950 dark:text-white mt-1">{value}</p>
    <p className="text-xs text-wine-600 dark:text-slate-400 mt-1">Período: {period}</p>
    {emptyText && <p className="text-sm text-wine-600 dark:text-slate-400 mt-1">{emptyText}</p>}
    <p className="text-xs text-wine-500 dark:text-slate-500 mt-2">{help}</p>
  </div>
);

export const FinanceDashboard: React.FC = () => {
  const { isPlatformAdmin } = useStore();
  const [data, setData] = useState<FinanceDashboardData | null>(null);
  const [unavailable, setUnavailable] = useState(false);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!isPlatformAdmin) return;
    let cancelled = false;
    const now = new Date();
    const months = lastMonths(now, RECEIVED_MONTHS);
    loadFinanceDashboard({ from: `${months[0]}-01`, to: now.toISOString().slice(0, 10) })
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
  // Aviso fixo: aparece em todos os estados (carregando, indisponível e com dados).
  const notice = <div role="note" className="p-3 rounded-lg bg-wine-50 dark:bg-slate-800 text-sm text-wine-800 dark:text-slate-200">{MANUAL_RECEIVED_NOTICE}</div>;
  if (loading) return <div className="space-y-4">{notice}<p className="flex items-center gap-2 text-sm"><Loader2 size={14} className="animate-spin" aria-hidden="true" /> Carregando dashboard…</p></div>;
  if (unavailable || !data) {
    return (
      <div className="space-y-4">
        {notice}
        <div role="status" className="p-4 rounded-xl bg-amber-50 dark:bg-amber-900/30 text-amber-900 dark:text-amber-200">
          Dashboard aguardando o Backend (função de leitura ainda não aplicada). Nenhum número foi inventado.
        </div>
      </div>
    );
  }

  const payers = DASHBOARD_PLANS.reduce((sum, p) => sum + data.paidByPlan[p.key], 0);
  const mrr = DASHBOARD_PLANS.reduce((sum, p) => sum + data.mrrCentsByPlan[p.key], 0);
  const ticket = averageTicketCents(mrr, payers);
  const received = data.receivedByMonth;
  const receivedHasData = hasAnyReceived(received);
  const period = `últimos ${RECEIVED_MONTHS} meses`;

  return (
    <div className="space-y-4" data-testid="finance-dashboard">
      {data.source === 'sample' && (
        <div role="status" className="p-3 rounded-lg bg-amber-100 dark:bg-amber-900/40 font-semibold text-amber-900 dark:text-amber-200">{SAMPLE_LABEL}: os números abaixo não são reais.</div>
      )}
      {notice}

      <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4" aria-label="Indicadores">
        <Indicator title="Pagantes" value={String(payers)} period="agora" help="Lojas pagantes ativas, por plano. Não inclui lojas em teste."
          emptyText={payers === 0 ? 'Nenhuma loja paga.' : null} />
        <Indicator title="MRR" value={formatCentsBRL(mrr)} period="agora" help="Quanto as lojas pagantes pagariam por mês. Não é o que entrou no caixa." />
        <Indicator title="Ticket médio" value={formatIndicatorCents(ticket)} period="agora" help="Valor médio mensal por loja paga." />
        <Indicator title="Inadimplência" value={delinquencyLabel(data.overdueTotal, payers)} period="agora" help="Percentual de lojas pagantes com prazo vencido." />
        <Indicator title="Atrasados" value={String(data.overdueTotal)} period="agora" help="Lojas pagantes com o prazo vencido e ainda sem renovação."
          emptyText={data.overdueTotal === 0 ? 'Nenhuma loja atrasada.' : null} />
        <Indicator title="Suspensos" value={String(data.suspended)} period="agora" help="Lojas sem acesso agora: suspensas pelo admin ou vencidas."
          emptyText={data.suspended === 0 ? 'Nenhuma loja suspensa.' : null} />
        <Indicator title="Testes ativos" value={String(data.trialsActive)} period="agora" help="Lojas no período de teste que ainda têm acesso."
          emptyText={data.trialsActive === 0 ? 'Nenhuma loja em teste agora.' : null} />
        <Indicator title="Testes que vencem em 7 dias" value={String(data.trialsEndingIn7Days)} period="próximos 7 dias" help="Testes que acabam nos próximos 7 dias."
          emptyText={data.trialsEndingIn7Days === 0 ? 'Nenhum teste vence nos próximos 7 dias.' : null} />
      </section>

      <section className="p-4 rounded-xl bg-white dark:bg-slate-800 border border-wine-100 dark:border-slate-700">
        <h3 className="font-semibold text-wine-950 dark:text-white">Recebido por mês</h3>
        <p className="text-xs text-wine-600 dark:text-slate-400 mb-2">Período: {period}. Recebido registrado manualmente.</p>
        {receivedHasData ? (
          <div className="h-56" role="img" aria-label="Barras: recebido por mês">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={received.map(r => ({ name: r.month, valor: r.cents / 100 }))}>
                <CartesianGrid strokeDasharray="3 3" />
                <XAxis dataKey="name" />
                <YAxis />
                <Tooltip formatter={(v: number) => formatCentsBRL(v * 100)} />
                <Bar dataKey="valor" fill="#7f1d1d" />
              </BarChart>
            </ResponsiveContainer>
          </div>
        ) : (
          <p className="text-sm text-wine-600 dark:text-slate-400">Nenhum pagamento registrado neste período. Os pagamentos entram aqui quando você os registra.</p>
        )}
      </section>

      <section className="grid gap-4 lg:grid-cols-3">
        <div className="p-4 rounded-xl bg-white dark:bg-slate-800 border border-wine-100 dark:border-slate-700 lg:col-span-1">
          <h3 className="font-semibold text-wine-950 dark:text-white">Pagantes por plano</h3>
          <p className="text-xs text-wine-600 dark:text-slate-400 mb-2">Período: agora. Lojas pagantes, por plano.</p>
          {payers > 0 ? (
            <div className="h-48" role="img" aria-label="Barras: pagantes por plano">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={DASHBOARD_PLANS.map(p => ({ name: p.label, lojas: data.paidByPlan[p.key] }))}>
                  <CartesianGrid strokeDasharray="3 3" />
                  <XAxis dataKey="name" />
                  <YAxis allowDecimals={false} />
                  <Tooltip />
                  <Bar dataKey="lojas" fill="#7f1d1d" />
                </BarChart>
              </ResponsiveContainer>
            </div>
          ) : <p className="text-sm text-wine-600 dark:text-slate-400">Nenhuma loja paga neste plano.</p>}
        </div>

        <div className="p-4 rounded-xl bg-white dark:bg-slate-800 border border-wine-100 dark:border-slate-700">
          <h3 className="font-semibold text-wine-950 dark:text-white">MRR por plano</h3>
          <p className="text-xs text-wine-600 dark:text-slate-400 mb-2">Período: agora.</p>
          {mrr > 0 ? (
            <div className="h-48" role="img" aria-label="Barras: MRR por plano">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={DASHBOARD_PLANS.map(p => ({ name: p.label, valor: data.mrrCentsByPlan[p.key] / 100 }))}>
                  <CartesianGrid strokeDasharray="3 3" />
                  <XAxis dataKey="name" />
                  <YAxis />
                  <Tooltip formatter={(v: number) => formatCentsBRL(v * 100)} />
                  <Bar dataKey="valor" fill="#7f1d1d" />
                </BarChart>
              </ResponsiveContainer>
            </div>
          ) : <p className="text-sm text-wine-600 dark:text-slate-400">Sem pagantes: MRR zero.</p>}
        </div>

        <div className="p-4 rounded-xl bg-white dark:bg-slate-800 border border-wine-100 dark:border-slate-700">
          <h3 className="font-semibold text-wine-950 dark:text-white">Atrasados por faixa</h3>
          <p className="text-xs text-wine-600 dark:text-slate-400 mb-2">Período: agora. Faixa = dias desde o vencimento.</p>
          {data.overdueTotal > 0 ? (
            <div className="h-48" role="img" aria-label="Barras: atrasados por faixa">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={OVERDUE_BUCKETS.map(b => ({ name: b.label, lojas: data.overdue[b.key] }))}>
                  <CartesianGrid strokeDasharray="3 3" />
                  <XAxis dataKey="name" />
                  <YAxis allowDecimals={false} />
                  <Tooltip />
                  <Bar dataKey="lojas" fill="#7f1d1d" />
                </BarChart>
              </ResponsiveContainer>
            </div>
          ) : <p className="text-sm text-wine-600 dark:text-slate-400">Nenhuma loja atrasada.</p>}
        </div>
      </section>
    </div>
  );
};
