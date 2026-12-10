import React, { useEffect, useRef, useState } from 'react';
import { AlertTriangle, Loader2 } from 'lucide-react';
import { AdminStoreRow, EndTrialResult, endTrial, fetchStoreModules } from '../../lib/adminApi';
import { CUSTOM_PLAN_CODE, CUSTOM_PLAN_NAME, PLANS, getPlan, isPlanCode, planSellersLabel } from '../../lib/plans';
import { optionalModuleKeys } from '../../lib/customPlan';
import {
  END_TRIAL_CYCLES, EndTrialCycle, EndTrialPlan, cycleLabel, cyclesFor, endTrialPlanName, endTrialPriceCents, endTrialPriceText,
} from '../../lib/endTrial';
import { CustomPlanDraft, CustomPlanFields, EMPTY_CUSTOM_DRAFT, readCustomDraft } from './CustomPlanFields';

const btn = 'px-3.5 py-2 rounded-lg text-sm font-semibold transition-all duration-200 disabled:opacity-50';
const btnPrimary = `${btn} bg-[#6366F1] text-white hover:bg-[#5558E6] shadow-[0_0_20px_rgba(99,102,241,0.22)]`;
const btnOutline = `${btn} border border-white/[0.1] bg-[#131826] text-slate-200 hover:bg-white/[0.06] hover:border-white/20`;
const card = 'space-y-3 bg-[#131826] p-4 rounded-xl border border-white/[0.06]';
const option = (on: boolean) =>
  `flex items-start gap-2 p-3 rounded-lg border cursor-pointer ${on ? 'border-[#6366F1] bg-[#6366F1]/10' : 'border-white/[0.08]'}`;

/**
 * Encerrar teste e contratar (só admin da plataforma, só loja em teste). Duas etapas na própria ficha:
 * escolher plano e ciclo, depois confirmar o resumo. A RPC admin_end_trial confere tudo de novo.
 */
export const EndTrialPanel: React.FC<{
  store: AdminStoreRow;
  onDone: (result: EndTrialResult, summary: { plan: EndTrialPlan; cycle: EndTrialCycle; priceCents: number }) => void | Promise<void>;
  onBusyChange?: (busy: boolean) => void;
}> = ({ store, onDone, onBusyChange }) => {
  const [plan, setPlan] = useState<EndTrialPlan>(isPlanCode(store.plan) ? store.plan : 'crescimento');
  const [cycle, setCycle] = useState<EndTrialCycle>('monthly');
  const [draft, setDraft] = useState<CustomPlanDraft>(EMPTY_CUSTOM_DRAFT);
  const [valueTouched, setValueTouched] = useState(false);
  const [step, setStep] = useState<'form' | 'confirm'>('form');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Trava síncrona: dois cliques rápidos não mandam dois pedidos.
  const sending = useRef(false);
  // Ajustes de módulo (overrides) ativos, lidos como no ModuleOverridesPanel. Falha na leitura: sem aviso.
  const [hasOverrides, setHasOverrides] = useState(false);

  useEffect(() => {
    let cancelled = false;
    fetchStoreModules(store.id)
      .then(mods => { if (!cancelled) setHasOverrides(mods.some(m => !m.core && m.override !== null)); })
      .catch(() => { /* só um aviso: sem a leitura, a confirmação segue sem ele */ });
    return () => { cancelled = true; };
  }, [store.id]);

  useEffect(() => { onBusyChange?.(busy); }, [busy, onBusyChange]);
  // Ao sair (ex.: troca de aba logo após o sucesso), nunca deixar o painel travado como ocupado.
  useEffect(() => () => { onBusyChange?.(false); }, [onBusyChange]);

  const isCustom = plan === CUSTOM_PLAN_CODE;
  // Personalizado é só mensal: ao escolhê-lo, o ciclo volta para Mensal e o Anual some.
  useEffect(() => { if (!cyclesFor(plan).includes(cycle)) setCycle('monthly'); }, [plan, cycle]);
  const cycles = END_TRIAL_CYCLES.filter(c => cyclesFor(plan).includes(c.id));
  // Módulos enviados: só os opcionais. Financeiro é essencial e não vai na lista; Boletos sozinho vale.
  const modules = optionalModuleKeys(draft.modules);
  const custom = readCustomDraft(draft);
  const priceCents = endTrialPriceCents(plan, cycle, isCustom ? custom.cents : null);
  const limit = isCustom ? custom.limit : getPlan(plan).maxSellers;
  const sellers = store.sellersCount;
  const excess = sellers !== null && limit !== null ? Math.max(0, sellers - limit) : 0;
  const ready = priceCents !== null && excess === 0 && (!isCustom || custom.problem === null);

  const back = () => { if (!busy) { setStep('form'); setError(null); } };

  const confirm = async () => {
    if (sending.current || !ready || priceCents === null) return;
    sending.current = true;
    setBusy(true);
    setError(null);
    try {
      const result = await endTrial({
        storeId: store.id,
        plan,
        cycle,
        custom: isCustom && custom.cents !== null && custom.limit !== null
          ? { monthlyCents: custom.cents, sellerLimit: custom.limit, modules }
          : undefined,
      });
      setBusy(false);
      await onDone(result, { plan, cycle, priceCents });
    } catch (e: any) {
      setError(e?.message || 'Não foi possível encerrar o teste. Nada foi alterado.');
      setBusy(false);
    } finally {
      sending.current = false;
    }
  };

  if (step === 'confirm' && priceCents !== null) {
    return (
      <section aria-labelledby="end-trial-confirm-h" className={card} data-testid="end-trial-confirm">
        <h3 id="end-trial-confirm-h" className="font-semibold text-[#F8FAFC]">Confirmar contratação</h3>
        <dl className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div><dt className="text-[11px] uppercase tracking-[0.06em] text-[#94A3B8]">Loja</dt><dd className="mt-0.5 text-white break-words">{store.name}</dd></div>
          <div><dt className="text-[11px] uppercase tracking-[0.06em] text-[#94A3B8]">Plano</dt><dd className="mt-0.5 text-white">{endTrialPlanName(plan)}</dd></div>
          <div><dt className="text-[11px] uppercase tracking-[0.06em] text-[#94A3B8]">Ciclo</dt><dd className="mt-0.5 text-white">{cycleLabel(cycle)}</dd></div>
          <div><dt className="text-[11px] uppercase tracking-[0.06em] text-[#94A3B8]">Valor</dt><dd className="mt-0.5 text-white tabular-nums" data-testid="end-trial-price">{endTrialPriceText(priceCents, cycle)}</dd></div>
          {isCustom && custom.limit !== null && (
            <div className="sm:col-span-2"><dt className="text-[11px] uppercase tracking-[0.06em] text-[#94A3B8]">Personalizado</dt><dd className="mt-0.5 text-white">Até {custom.limit} vendedor(es) · {modules.length} módulo(s) extra</dd></div>
          )}
        </dl>
        <p className="flex gap-2 p-3 rounded-lg bg-amber-500/10 border border-amber-500/30 text-amber-200" data-testid="end-trial-warning">
          <AlertTriangle size={16} className="shrink-0 mt-0.5" aria-hidden="true" />
          <span>Os dias de teste restantes serão perdidos e a cobrança começa hoje.</span>
        </p>
        {hasOverrides && (
          <p role="note" className="p-3 rounded-lg bg-[#6366F1]/10 border border-[#6366F1]/30 text-slate-200" data-testid="end-trial-overrides">
            Esta loja tem ajustes de módulo feitos no teste. Nos planos Início, Crescimento e Avançado eles continuam valendo; no Personalizado são removidos.
          </p>
        )}
        {error && <p role="alert" className="p-3 rounded-lg bg-[#F43F5E]/10 border border-[#F43F5E]/30 text-[#FB7185]">{error}</p>}
        <div className="flex flex-wrap gap-2">
          <button onClick={back} disabled={busy} className={btnOutline}>Cancelar</button>
          <button onClick={confirm} disabled={busy} className={`${btnPrimary} flex items-center gap-1.5`}>
            {busy && <Loader2 size={14} className="animate-spin" aria-hidden="true" />}
            {busy ? 'Contratando…' : 'Confirmar e contratar'}
          </button>
        </div>
      </section>
    );
  }

  return (
    <div className="space-y-4" data-testid="end-trial-form">
      <p className="text-slate-300">
        Encerra o teste de <strong className="text-white">{store.name}</strong> e começa a assinatura paga hoje.
      </p>

      <fieldset className={card}>
        <legend className="sr-only">Plano</legend>
        <p className="font-semibold text-[#F8FAFC]" aria-hidden="true">Plano</p>
        {PLANS.map(p => (
          <label key={p.code} className={option(plan === p.code)}>
            <input type="radio" name="end-trial-plan" checked={plan === p.code} onChange={() => setPlan(p.code)} className="mt-1" />
            <span>
              <span className="font-semibold text-white">{p.name}</span>
              <span className="text-slate-400"> — {endTrialPriceText(endTrialPriceCents(p.code, cycle)!, cycle)} · {planSellersLabel(p).toLowerCase()}</span>
            </span>
          </label>
        ))}
        <label className={option(isCustom)}>
          <input type="radio" name="end-trial-plan" checked={isCustom} onChange={() => setPlan(CUSTOM_PLAN_CODE)} className="mt-1" />
          <span>
            <span className="font-semibold text-white">{CUSTOM_PLAN_NAME}</span>
            <span className="text-slate-400"> — valor, módulos e limite de vendedores definidos para esta loja</span>
          </span>
        </label>
      </fieldset>

      {isCustom && (
        <CustomPlanFields
          draft={draft}
          onChange={setDraft}
          valueTouched={valueTouched}
          onValueTouched={() => setValueTouched(true)}
          idPrefix="end-trial-custom"
          testId="end-trial-custom-form"
          valueHelp="Valor por mês. Zero é aceito. O Personalizado é só mensal."
        />
      )}

      <fieldset className={card}>
        <legend className="sr-only">Ciclo</legend>
        <p className="font-semibold text-[#F8FAFC]" aria-hidden="true">Ciclo</p>
        <div className="flex flex-wrap gap-2">
          {cycles.map(c => (
            <label key={c.id} className={`${option(cycle === c.id)} flex-1 min-w-[8rem]`}>
              <input type="radio" name="end-trial-cycle" checked={cycle === c.id} onChange={() => setCycle(c.id)} className="mt-1" />
              <span className="text-white">{c.label}{c.id === 'yearly' && <span className="text-slate-400"> (10 meses, vale 12)</span>}</span>
            </label>
          ))}
        </div>
        {isCustom && <p className="text-xs text-slate-400" data-testid="end-trial-custom-cycle">O plano {CUSTOM_PLAN_NAME} é só mensal.</p>}
      </fieldset>

      <p className="text-base text-white" data-testid="end-trial-total">
        Valor: <strong className="tabular-nums">{priceCents === null ? '—' : endTrialPriceText(priceCents, cycle)}</strong>
      </p>

      {excess > 0 && (
        <p role="alert" className="p-3 rounded-lg bg-amber-500/10 border border-amber-500/30 text-amber-200">
          A loja tem {sellers} vendedor(es) e o plano escolhido aceita {limit}. Exclua {excess} na aba Equipe antes de contratar.
        </p>
      )}

      <button onClick={() => { setError(null); setStep('confirm'); }} disabled={!ready} className={btnPrimary}>
        Continuar
      </button>
    </div>
  );
};
