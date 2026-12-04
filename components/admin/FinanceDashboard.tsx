import React, { useEffect, useState } from 'react';
import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer } from 'recharts';
import { Loader2 } from 'lucide-react';
import { BASE_TEXT, CHURN_TEXT, EXCLUIDAS_DE_PAGANTES_TEXT, EXCLUIDAS_TEXT, SUSPENSAS_TEXT, VENCIDAS_TEXT,FAIXA_LABEL, MANUAL_RECEIVED_NOTICE, SITUACAO_LABEL, baseSum, formatCentsBRL, formatPct, metricText, semTesteNote, taxaNote } from '../../lib/financeDashboard';
import { FinanceDashboardData, SAMPLE_LABEL } from '../../lib/financeDashboardModel';
import { loadFinanceDashboard } from '../../lib/financeDashboardData';
import { AdminStoreRow, StoreStatus, listStores } from '../../lib/adminApi';

const STATUS_TEXT: Record<StoreStatus, string> = { active: 'Ativa', trial: 'Teste', suspended: 'Suspensa', expired: 'Expirada' };
const PLANO_TEXT: Record<string, string> = { inicio: 'Início', crescimento: 'Crescimento', avancado: 'Avançado', customizado: 'Personalizado' };
import { useStore } from '../../contexts/StoreContext';

/**
 * Dashboard financeiro (só o dono do SaaS). Dados da RPC admin_financeiro_dashboard (078), leitura só.
 * Cada indicador mostra o valor ou o motivo do "sem dado" que o servidor mandou.
 */

const BAR = '#7f1d1d';

const Indicator: React.FC<{ title: string; value: string; period: string; note?: string | null }> = ({ title, value, period, note }) => (
  <div className="p-4 rounded-xl bg-white dark:bg-slate-800 border border-wine-100 dark:border-slate-700">
    <p className="text-xs uppercase tracking-wide text-wine-600 dark:text-slate-400">{title}</p>
    <p className="text-xl font-bold text-wine-950 dark:text-white mt-1 break-words">{value}</p>
    <p className="text-xs text-wine-600 dark:text-slate-400 mt-1">Período: {period}</p>
    {note && <p className="text-xs text-wine-500 dark:text-slate-500 mt-1">{note}</p>}
  </div>
);

const money = (v: number) => formatCentsBRL(v);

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

  // Aviso fixo: aparece em todos os estados.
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

  const periodo = `${data.periodo.de} a ${data.periodo.ate}`;
  const pagantes = data.pagantes.quantidade;
  const planos = data.pagantes.porPlano;
  const mrrTotal = planos.reduce((s, p) => s + p.mrrCentavos, 0);
  const atrasados = data.atrasados.quantidade;
  const baseTotal = data.baseSituacao.total;
  const baseOk = baseSum(data.baseSituacao.itens) === baseTotal;
  const recebidoTem = data.recebido.porMes.some(m => m.centavos > 0);

  return (
    <div className="space-y-4" data-testid="finance-dashboard">
      {data.source === 'sample' && (
        <div role="status" className="p-3 rounded-lg bg-amber-100 dark:bg-amber-900/40 font-semibold text-amber-900 dark:text-amber-200">{SAMPLE_LABEL}: os números abaixo não são reais.</div>
      )}
      {notice}
      <p className="text-xs text-wine-600 dark:text-slate-400">
        Gerado em {data.geradoEm}. Lojas de teste excluídas dos números: {data.testesExcluidos}.
        {data.pagantes.legadosForaDosNumeros > 0 && <> Planos legados fora dos números: {data.pagantes.legadosForaDosNumeros}.</>}
      </p>

      <section aria-label="Assinaturas" className="p-4 rounded-xl bg-white dark:bg-slate-800 border border-wine-100 dark:border-slate-700 space-y-2">
        <h3 className="font-semibold text-wine-950 dark:text-white">Assinaturas</h3>
        {lojasErro ? (
          <p role="alert" className="text-sm text-red-700 dark:text-red-300">Não foi possível carregar as assinaturas.</p>
        ) : lojas === null ? (
          <p className="text-sm">Carregando assinaturas…</p>
        ) : lojas.length === 0 ? (
          <p className="text-sm">Nenhuma loja cadastrada.</p>
        ) : (
          <ul className="divide-y divide-wine-100 dark:divide-slate-700 text-sm">
            {lojas.map(l => (
              <li key={l.id} className="py-2 flex flex-wrap items-center gap-2">
                <span className="font-medium">{l.name}</span>
                <span className="text-wine-600 dark:text-slate-400">{l.plan ? (PLANO_TEXT[l.plan] ?? l.plan) : 'sem plano'}</span>
                <span className="text-wine-600 dark:text-slate-400">· {STATUS_TEXT[l.status] ?? l.status}</span>
                {l.isTest && <span className="px-2 py-0.5 rounded bg-amber-100 text-amber-900 dark:bg-amber-900/40 dark:text-amber-200 text-xs font-semibold">teste</span>}
              </li>
            ))}
          </ul>
        )}
        <p className="text-xs text-wine-600 dark:text-slate-400">Lojas marcadas como teste aparecem com a etiqueta "teste" e ficam fora dos números.</p>
      </section>

      <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4" aria-label="Indicadores">
        <Indicator title="Pagantes" value={metricText(pagantes)} period={periodo} note={[`Lojas pagantes agora.`, semTesteNote(data.testesExcluidos)].filter(Boolean).join(' ')} />
        <Indicator title="MRR" value={metricText(data.mrr, money)} period={periodo} note={[data.mrr.nota, semTesteNote(data.testesExcluidos)].filter(Boolean).join(' ')} />
        <Indicator title="Ticket médio" value={metricText(data.ticket, money)} period={periodo} note="Valor médio mensal por loja paga." />
        <Indicator title="Inadimplência" value={metricText(data.atrasados.inadimplencia, formatPct)} period={periodo} note={data.atrasados.inadimplencia.nota} />
        <Indicator title="Atrasados" value={metricText(atrasados)} period={periodo} note={`MRR em atraso: ${money(data.atrasados.mrrCentavos)}`} />
        <Indicator title="Suspensos" value={String(data.suspensos.suspensasPeloAdmin + data.suspensos.encerradasOuVencidas)} period={periodo}
          note={`Suspensas pelo admin: ${data.suspensos.suspensasPeloAdmin}. Encerradas ou vencidas: ${data.suspensos.encerradasOuVencidas}.`} />
        <Indicator title="Testes ativos" value={String(data.trials.ativos)} period="agora" note={`Vencem em 7 dias: ${data.trials.vencemEm7Dias}.`} />
        <Indicator title="Recebido" value={metricText(data.recebido.total, money)} period={periodo} note={`Origem: ${data.recebido.origem.replace(/_/g, ' ')}.`} />
        <Indicator title="Novos pagantes" value={metricText(data.novosPagantes)} period={periodo} />
        <Indicator title="Conversão trial → pago" value={metricText(data.conversao.lojasConvertidas)} period={periodo} note={taxaNote(data.conversao.taxa, formatPct)} />
        <Indicator title="Churn" value={metricText(data.churn.encerradas)} period={periodo}
          note={`${taxaNote(data.churn.taxa, formatPct)} ${CHURN_TEXT}`} />
        <Indicator title="Excluídas de pagantes" value={metricText(data.excluidasDePagantes)} period={periodo} note={EXCLUIDAS_DE_PAGANTES_TEXT} />
        <Indicator title="Vencidas sem renovação" value={metricText(data.vencidasSemRenovacao)} period={periodo} note={VENCIDAS_TEXT} />
        <Indicator title="Suspensas" value={metricText(data.suspensasCount)} period="agora" note={SUSPENSAS_TEXT} />
        <Indicator title="Excluídas" value={metricText(data.lojasExcluidas)} period="agora" note={EXCLUIDAS_TEXT} />
        <Indicator title="Renovações em 30 dias" value={String(data.renovacoes30.quantidade)} period="próximos 30 dias" note={`MRR: ${money(data.renovacoes30.mrrCentavos)}`} />
        <Indicator title="Previsão do próximo mês" value={money(data.previsaoProximoMes.mrrCentavos)} period={data.previsaoProximoMes.mes} note={data.previsaoProximoMes.nota} />
        <Indicator title="No limite de vendedores" value={String(data.noLimiteDeVendedores)} period="agora" />
      </section>

      <section className="p-4 rounded-xl bg-white dark:bg-slate-800 border border-wine-100 dark:border-slate-700">
        <h3 className="font-semibold text-wine-950 dark:text-white">Recebido por mês</h3>
        <p className="text-xs text-wine-600 dark:text-slate-400 mb-2">Período: {periodo}. Recebido registrado manualmente.</p>
        {recebidoTem ? (
          <div className="h-56" role="img" aria-label="Barras: recebido por mês">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={data.recebido.porMes.map(r => ({ name: r.mes, valor: r.centavos / 100 }))}>
                <CartesianGrid strokeDasharray="3 3" />
                <XAxis dataKey="name" />
                <YAxis />
                <Tooltip formatter={(v: number) => money(v * 100)} />
                <Bar dataKey="valor" fill={BAR} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        ) : (
          <p className="text-sm text-wine-600 dark:text-slate-400">{data.recebido.total.motivo ?? 'Nenhum pagamento registrado neste período.'}</p>
        )}
      </section>

      <section className="grid gap-4 lg:grid-cols-3">
        <div className="p-4 rounded-xl bg-white dark:bg-slate-800 border border-wine-100 dark:border-slate-700">
          <h3 className="font-semibold text-wine-950 dark:text-white">Pagantes por plano</h3>
          <p className="text-xs text-wine-600 dark:text-slate-400 mb-2">Período: agora.</p>
          <div className="h-48" role="img" aria-label="Barras: pagantes por plano">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={planos.map(p => ({ name: p.rotulo, lojas: p.quantidade }))}>
                <CartesianGrid strokeDasharray="3 3" />
                <XAxis dataKey="name" />
                <YAxis allowDecimals={false} />
                <Tooltip />
                <Bar dataKey="lojas" fill={BAR} />
              </BarChart>
            </ResponsiveContainer>
          </div>
          <ul className="text-xs mt-2 space-y-1">
            {planos.map(p => <li key={p.plano}>{p.rotulo}: {p.semDado ? (p.motivo ?? 'sem dado') : `${p.quantidade} loja(s)`}</li>)}
          </ul>
        </div>

        <div className="p-4 rounded-xl bg-white dark:bg-slate-800 border border-wine-100 dark:border-slate-700">
          <h3 className="font-semibold text-wine-950 dark:text-white">MRR por plano</h3>
          <p className="text-xs text-wine-600 dark:text-slate-400 mb-2">Período: agora. Total: {money(mrrTotal)}.</p>
          <div className="h-48" role="img" aria-label="Barras: MRR por plano">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={planos.map(p => ({ name: p.rotulo, valor: p.mrrCentavos / 100 }))}>
                <CartesianGrid strokeDasharray="3 3" />
                <XAxis dataKey="name" />
                <YAxis />
                <Tooltip formatter={(v: number) => money(v * 100)} />
                <Bar dataKey="valor" fill={BAR} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="p-4 rounded-xl bg-white dark:bg-slate-800 border border-wine-100 dark:border-slate-700">
          <h3 className="font-semibold text-wine-950 dark:text-white">Atrasados por faixa</h3>
          <p className="text-xs text-wine-600 dark:text-slate-400 mb-2">Período: agora. Faixa = dias desde o vencimento.</p>
          {atrasados.semDado || (atrasados.value ?? 0) === 0 ? (
            <p className="text-sm text-wine-600 dark:text-slate-400">{atrasados.motivo ?? 'Nenhuma loja atrasada.'}</p>
          ) : (
            <div className="h-48" role="img" aria-label="Barras: atrasados por faixa">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={data.atrasados.faixas.map(f => ({ name: FAIXA_LABEL[f.faixa] ?? f.faixa, lojas: f.quantidade }))}>
                  <CartesianGrid strokeDasharray="3 3" />
                  <XAxis dataKey="name" />
                  <YAxis allowDecimals={false} />
                  <Tooltip />
                  <Bar dataKey="lojas" fill={BAR} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>
      </section>

      <section className="p-4 rounded-xl bg-white dark:bg-slate-800 border border-wine-100 dark:border-slate-700">
        <h3 className="font-semibold text-wine-950 dark:text-white">Base por situação</h3>
        <p className="text-xs text-wine-600 dark:text-slate-400 mb-2">{BASE_TEXT} Total: {baseTotal} loja(s){baseOk ? '' : ' (a soma das situações não bate com o total)'}.</p>
        <ul className="text-sm grid gap-1 sm:grid-cols-2 lg:grid-cols-4">
          {data.baseSituacao.itens.map(i => <li key={i.situacao}>{SITUACAO_LABEL[i.situacao] ?? i.situacao}: {i.quantidade}</li>)}
        </ul>
      </section>
    </div>
  );
};

