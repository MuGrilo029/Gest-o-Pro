import React, { useCallback, useEffect, useState } from 'react';
import { Loader2, Trash2 } from 'lucide-react';
import { fetchStoreModules, setCustomPlan } from '../../lib/adminApi';
import { StoreMember, listStoreMembers, removeStoreMember } from '../../lib/teamApi';
import { StoreCustomValues, fetchStoreCustomValues } from '../../lib/storeCustomPlan';
import { CUSTOM_PLAN_CODE, CUSTOM_PLAN_NAME } from '../../lib/plans';
import {
  CUSTOM_MODULE_OPTIONS, customPlanTrialNotice, describeCustomChange, formatCentsInput, formatReais, serverModuleKeys, withParents,
} from '../../lib/customPlan';
import { CustomPlanDraft, CustomPlanFields, EMPTY_CUSTOM_DRAFT, readCustomDraft } from './CustomPlanFields';
import { alertDialog, confirmDialog } from '../UI';

/** Loja em teste: não aceita o Personalizado (decisão 63). */
const TRIAL = 'trial';

/**
 * Plano da loja: só o Personalizado (pedido do dono de 17/12). O admin digita o valor mensal, o limite de vendedores
 * e os módulos. Sem plano fixo para escolher.
 * - Valor "a definir": a loja aparece sem valor até o admin digitar um. Nenhuma cobrança é gerada enquanto estiver assim.
 * - Downgrade de limite: a tela obriga excluir os vendedores excedentes ANTES de salvar.
 * - O banco confere de novo (limite, dependências, cobrança manual e trial).
 */
export const PlanChangePanel: React.FC<{
  storeId: string;
  storeName: string;
  currentPlan: typeof CUSTOM_PLAN_CODE | typeof TRIAL | null;
  onChanged: () => void;
}> = ({ storeId, storeName, currentPlan, onChanged }) => {
  const isCustomNow = currentPlan === CUSTOM_PLAN_CODE;
  const isTrialNow = currentPlan === TRIAL;
  const trialNotice = customPlanTrialNotice(isTrialNow);
  // Mostra a validação do Personalizado depois que o campo de valor foi tocado.
  const [valueTouched, setValueTouched] = useState(false);
  const [members, setMembers] = useState<StoreMember[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // Formulário do Personalizado: começa com os valores salvos da loja (valor, limite e módulos).
  const [draft, setDraft] = useState<CustomPlanDraft>(EMPTY_CUSTOM_DRAFT);
  const customModules = draft.modules;
  // Valores salvos (valor mensal e limite) e módulos extras já salvos. Usados para preencher o formulário e mostrar o que muda.
  const [saved, setSaved] = useState<StoreCustomValues | null>(null);
  const [previousModules, setPreviousModules] = useState<string[]>([]);
  const [savedError, setSavedError] = useState<string | null>(null);
  const customLoading = isCustomNow && saved === null && savedError === null;

  useEffect(() => {
    if (!isCustomNow) return;
    let cancelled = false;
    setSavedError(null);
    Promise.all([fetchStoreCustomValues(storeId), fetchStoreModules(storeId)])
      .then(([values, mods]) => {
        if (cancelled) return;
        const granted = mods.filter(m => !m.core && m.override === 'grant').map(m => m.key as string);
        setSaved(values);
        setPreviousModules(granted);
        // Preenche só o que o admin ainda não digitou. Valor "a definir" fica em branco.
        setDraft(prev => ({
          value: prev.value || (values.monthlyCents !== null ? formatCentsInput(values.monthlyCents) : ''),
          limit: prev.limit || (values.sellerLimit !== null ? String(values.sellerLimit) : ''),
          modules: prev.modules.length ? prev.modules : withParents(granted),
        }));
      })
      .catch((e: any) => { if (!cancelled) setSavedError(e?.message || 'Não foi possível ler os valores salvos desta loja.'); });
    return () => { cancelled = true; };
  }, [storeId, isCustomNow]);

  const load = useCallback(async () => {
    setLoadError(null);
    try {
      setMembers(await listStoreMembers(storeId));
    } catch (e: any) {
      setMembers(null);
      setLoadError(e?.message || 'Não foi possível ler a equipe da loja.');
    }
  }, [storeId]);

  useEffect(() => { load(); }, [load]);

  const { cents: customCents, limit: customLimitNum, problem: customProblem } = readCustomDraft(draft);

  const sellers = (members || []).filter(m => m.role === 'SELLER');
  const limitForTarget = Number.isInteger(customLimitNum) ? customLimitNum : null;
  const excess = members && limitForTarget !== null ? Math.max(0, sellers.length - limitForTarget) : 0;
  const canSave = !isTrialNow && !!members && !busy && excess === 0 && customProblem === null && !customLoading;

  const removeSeller = async (m: StoreMember) => {
    if (!(await confirmDialog(`Excluir ${m.name || m.email} da loja "${storeName}"? A pessoa perde o acesso.`, { title: 'Excluir vendedor', confirmLabel: 'Excluir', danger: true }))) return;
    setBusy(true);
    try {
      await removeStoreMember(storeId, m.userId);
      await load();
    } catch (e: any) {
      await alertDialog(e?.message || 'Não foi possível excluir.', 'Erro');
    } finally {
      setBusy(false);
    }
  };

  const apply = async () => {
    if (customLimitNum === null || customCents === null) return; // o botão já está desabilitado; guarda extra
    const cents = customCents;
    const modules = serverModuleKeys(customModules);
    const removed = previousModules.filter(k => !modules.includes(k));
    const removedText = removed.length
      ? ` Saem: ${removed.map(k => CUSTOM_MODULE_OPTIONS.find(o => o.key === k)?.name ?? k).join(', ')}.`
      : '';
    const changeText = saved && !saved.pending ? ` ${describeCustomChange(saved, { monthlyCents: cents, sellerLimit: customLimitNum })}` : '';
    const text = `Salvar o ${CUSTOM_PLAN_NAME} de "${storeName}": ${formatReais(cents)}/mês, até ${customLimitNum} vendedor(es), ${modules.length} módulo(s) extra?${changeText}${removedText}`;
    if (!(await confirmDialog(text, { title: 'Plano Personalizado', confirmLabel: 'Salvar' }))) return;
    setBusy(true);
    try {
      await setCustomPlan(storeId, cents, customLimitNum, modules);
      onChanged();
      await alertDialog(`Plano de "${storeName}": ${CUSTOM_PLAN_NAME}, ${formatReais(cents)}/mês.`, 'Pronto');
    } catch (e: any) {
      await alertDialog(e?.message || 'Não foi possível salvar o plano. Nada foi alterado.', 'Erro');
    } finally {
      setBusy(false);
    }
  };

  const currentLabel = currentPlan === null
    ? 'sem assinatura'
    : isTrialNow ? 'Teste'
    : CUSTOM_PLAN_NAME;

  if (isTrialNow) {
    return (
      <div className="space-y-3" data-testid="plan-change">
        <p>Plano atual: <strong>{currentLabel}</strong></p>
        <p role="note" className="text-sm text-wine-700 dark:text-slate-300">{trialNotice ?? 'Loja em teste: o Personalizado entra depois do fim do teste, em "Encerrar teste e contratar".'}</p>
      </div>
    );
  }

  return (
    <div className="space-y-4" data-testid="plan-change">
      <p>
        Plano atual: <strong>{currentLabel}</strong>
        {members && <> · {sellers.length} vendedor(es){isCustomNow && saved?.sellerLimit != null && <> de {saved.sellerLimit}</>}</>}
      </p>

      {isCustomNow && (
        <div className="p-3 rounded-lg bg-wine-50 dark:bg-slate-800 space-y-1 text-sm" data-testid="custom-saved-values">
          <p className="font-semibold text-wine-950 dark:text-white">Salvo hoje</p>
          {savedError ? (
            <p role="alert" className="text-red-700 dark:text-red-300">{savedError} Confira antes de salvar.</p>
          ) : saved === null ? (
            <p className="flex items-center gap-2"><Loader2 size={14} className="animate-spin" aria-hidden="true" /> Lendo os valores salvos…</p>
          ) : (
            <ul className="flex flex-wrap gap-x-4 gap-y-1">
              <li>Valor mensal: <strong data-testid="custom-saved-value">{saved.pending ? 'a definir' : saved.monthlyCents !== null ? `${formatReais(saved.monthlyCents)}/mês` : 'não encontrado'}</strong></li>
              <li>Limite de vendedores: <strong>{saved.sellerLimit ?? 'não encontrado'}</strong></li>
              <li>Vendedores hoje: <strong>{sellers.length}</strong></li>
            </ul>
          )}
          {saved?.pending && (
            <p className="text-xs text-wine-600 dark:text-slate-400">Digite o valor mensal abaixo para começar a cobrança. Enquanto estiver "a definir", nenhuma cobrança é gerada.</p>
          )}
        </div>
      )}

      <CustomPlanFields draft={draft} onChange={setDraft} valueTouched={valueTouched} onValueTouched={() => setValueTouched(true)}>
        {isCustomNow && savedError && (
          <p role="note" className="text-xs text-amber-800 dark:text-amber-200">Não foi possível ler os módulos atuais: marque-os de novo.</p>
        )}
      </CustomPlanFields>

      {loadError && <p role="alert" className="text-red-700">{loadError}</p>}
      {!members && !loadError && <p className="flex items-center gap-2"><Loader2 size={14} className="animate-spin" aria-hidden="true" /> Lendo a equipe…</p>}

      {members && excess > 0 && (
        <div role="alert" className="p-3 rounded-lg bg-amber-50 dark:bg-amber-900/30 text-amber-900 dark:text-amber-200 space-y-2" data-testid="downgrade-warning">
          <p className="font-semibold">
            O limite do {CUSTOM_PLAN_NAME} é {limitForTarget} vendedor(es) e a loja tem {sellers.length}.
            {' '}Remova {excess} vendedor(es) antes de salvar. Nada é apagado automaticamente.
          </p>
          <ul className="divide-y divide-amber-200 dark:divide-amber-800">
            {sellers.map(m => (
              <li key={m.userId} className="flex items-center justify-between gap-2 py-2">
                <span className="min-w-0 break-all">{m.name || '—'} · {m.email}</span>
                <button disabled={busy} onClick={() => removeSeller(m)} aria-label={`Excluir vendedor ${m.email}`} className="shrink-0 flex items-center gap-1 px-2 py-1 rounded border border-red-300 text-red-700 text-xs font-semibold disabled:opacity-60">
                  <Trash2 size={14} aria-hidden="true" /> Excluir
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      <button onClick={apply} disabled={!canSave} className="px-4 py-2 rounded-lg bg-wine-900 text-white text-sm font-semibold disabled:opacity-50">
        {busy ? 'Salvando…' : `Salvar ${CUSTOM_PLAN_NAME}`}
      </button>
    </div>
  );
};
