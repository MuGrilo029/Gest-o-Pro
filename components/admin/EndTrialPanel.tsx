import React, { useEffect, useRef, useState } from 'react';
import { AlertTriangle, Loader2 } from 'lucide-react';
import { AdminStoreRow, EndTrialResult, endTrial, fetchStoreModules } from '../../lib/adminApi';
import { CUSTOM_PLAN_NAME } from '../../lib/plans';
import { optionalModuleKeys } from '../../lib/customPlan';
import { EndTrialCycle, EndTrialPlan, END_TRIAL_PLAN, endTrialPlanName, endTrialPriceText } from '../../lib/endTrial';
import { CustomPlanDraft, CustomPlanFields, EMPTY_CUSTOM_DRAFT, readCustomDraft } from './CustomPlanFields';

const btn = 'px-3.5 py-2 rounded-lg text-sm font-semibold transition-all duration-200 disabled:opacity-50';
const btnPrimary = `${btn} bg-[#6366F1] text-white hover:bg-[#5558E6] shadow-[0_0_20px_rgba(99,102,241,0.22)]`;
const btnOutline = `${btn} border border-white/[0.1] bg-[#131826] text-slate-200 hover:bg-white/[0.06] hover:border-white/20`;
const card = 'space-y-3 bg-[#131826] p-4 rounded-xl border border-white/[0.06]';

/**
 * Encerrar teste e contratar (só admin da plataforma, só loja em teste). Duas etapas na própria ficha:
 * preencher o Personalizado (valor mensal, limite e módulos), depois confirmar o resumo.
 * Desde 17/12 o único plano é o Personalizado, mensal. A RPC admin_end_trial confere tudo de novo.
 */
export const EndTrialPanel: React.FC<{
  store: AdminStoreRow;
  onDone: (result: EndTrialResult, summary: { plan: EndTrialPlan; cycle: EndTrialCycle; priceCents: number }) => void | Promise<void>;
  onBusyChange?: (busy: boolean) => void;
}> = ({ store, onDone, onBusyChange }) => {
  const plan: EndTrialPlan = END_TRIAL_PLAN;
  const cycle: EndTrialCycle = 'monthly';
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

  // Módulos enviados: só os opcionais. Financeiro é essencial e não vai na lista; Boletos sozinho vale.
  const modules = optionalModuleKeys(draft.modules);
  const custom = readCustomDraft(draft);
  const priceCents = custom.cents;
  const limit = custom.limit;
  const sellers = store.sellersCount;
  const excess = sellers !== null && limit !== null ? Math.max(0, sellers - limit) : 0;
  // Sem valor válido não há contratação: o valor precisa estar digitado para começar a cobrança.
  const ready = priceCents !== null && excess === 0 && custom.problem === null;

  const back = () => { if (!busy) { setStep('form'); setError(null); } };

  const confirm = async () => {
    if (sending.current || !ready || priceCents === null || limit === null) return;
    sending.current = true;
    setBusy(true);
    setError(null);
    try {
      const result = await endTrial({
        storeId: store.id,
        plan,
        cycle,
        custom: { monthlyCents: priceCents, sellerLimit: limit, modules },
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

  if (step === 'confirm' && priceCents !== null && limit !== null) {
    return (
      <section aria-labelledby="end-trial-confirm-h" className={card} data-testid="end-trial-confirm">
        <h3 id="end-trial-confirm-h" className="font-semibold text-[#F8FAFC]">Confirmar contratação</h3>
        <dl className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div><dt className="text-[11px] uppercase tracking-[0.06em] text-[#94A3B8]">Loja</dt><dd className="mt-0.5 text-white break-words">{store.name}</dd></div>
          <div><dt className="text-[11px] uppercase tracking-[0.06em] text-[#94A3B8]">Plano</dt><dd className="mt-0.5 text-white">{endTrialPlanName(plan)}</dd></div>
          <div><dt className="text-[11px] uppercase tracking-[0.06em] text-[#94A3B8]">Valor</dt><dd className="mt-0.5 text-white tabular-nums" data-testid="end-trial-price">{endTrialPriceText(priceCents, cycle)}</dd></div>
          <div><dt className="text-[11px] uppercase tracking-[0.06em] text-[#94A3B8]">{CUSTOM_PLAN_NAME}</dt><dd className="mt-0.5 text-white">Até {limit} vendedor(es) · {modules.length} módulo(s) extra</dd></div>
        </dl>
        <p className="flex gap-2 p-3 rounded-lg bg-amber-500/10 border border-amber-500/30 text-amber-200" data-testid="end-trial-warning">
          <AlertTriangle size={16} className="shrink-0 mt-0.5" aria-hidden="true" />
          <span>Os dias de teste restantes serão perdidos e a cobrança começa hoje.</span>
        </p>
        {hasOverrides && (
          <p role="note" className="p-3 rounded-lg bg-[#6366F1]/10 border border-[#6366F1]/30 text-slate-200" data-testid="end-trial-overrides">
            Esta loja tem ajustes de módulo feitos no teste. No {CUSTOM_PLAN_NAME} eles são removidos: valem só os módulos escolhidos aqui.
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
        Encerra o teste de <strong className="text-white">{store.name}</strong> e começa a assinatura paga hoje, no plano {CUSTOM_PLAN_NAME}.
      </p>

      <CustomPlanFields
        draft={draft}
        onChange={setDraft}
        valueTouched={valueTouched}
        onValueTouched={() => setValueTouched(true)}
        idPrefix="end-trial-custom"
        testId="end-trial-custom-form"
        valueHelp="Valor por mês, digitado pelo admin. Zero é aceito. Sem valor não há contratação."
      />

      <p className="text-xs text-slate-400" data-testid="end-trial-custom-cycle">O plano {CUSTOM_PLAN_NAME} é só mensal.</p>

      <p className="text-base text-white" data-testid="end-trial-total">
        Valor: <strong className="tabular-nums">{priceCents === null ? '—' : endTrialPriceText(priceCents, cycle)}</strong>
      </p>

      {excess > 0 && (
        <p role="alert" className="p-3 rounded-lg bg-amber-500/10 border border-amber-500/30 text-amber-200">
          A loja tem {sellers} vendedor(es) e o limite escolhido é {limit}. Exclua {excess} na aba Equipe antes de contratar.
        </p>
      )}

      <button onClick={() => { setError(null); setStep('confirm'); }} disabled={!ready} className={btnPrimary}>
        Continuar
      </button>
    </div>
  );
};
