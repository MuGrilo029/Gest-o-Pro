import React, { useCallback, useEffect, useState } from 'react';
import { Loader2, Trash2 } from 'lucide-react';
import { changePlan, clearCustomPlan, setCustomPlan } from '../../lib/adminApi';
import { StoreMember, listStoreMembers, removeStoreMember } from '../../lib/teamApi';
import {
  CUSTOM_PLAN_CODE, CUSTOM_PLAN_NAME, CUSTOM_SELLER_MAX, CUSTOM_SELLER_MIN,
  PLANS, PlanCode, formatPlanPrice, getPlan, planSellersLabel,
} from '../../lib/plans';
import {
  CUSTOM_MODULE_OPTIONS, customLimitFromInput, customPlanTrialNotice, formatReais, optionalModuleKeys, parseReaisToCents, serverModuleKeys,
  validateCustomPlan, withParents, withoutDependents,
} from '../../lib/customPlan';
import { fetchStoreModules } from '../../lib/adminApi';
import { alertDialog, confirmDialog } from '../UI';

type PlanOrCustom = PlanCode | typeof CUSTOM_PLAN_CODE;
/** Loja em teste: não aceita o Personalizado (decisão 63). */
const TRIAL = 'trial';

/**
 * Trocar plano (decisões 1, 4 e 34) e, desde 2/12, o plano Personalizado (migração 074).
 * Downgrade e limite menor: a tela avisa e obriga excluir os vendedores excedentes ANTES de salvar.
 * O banco confere de novo (limite, dependências, cobrança e trial).
 * Personalizado: entra e sai só por aqui (admin); o fluxo comum de troca recusa o Personalizado.
 */
export const PlanChangePanel: React.FC<{
  storeId: string;
  storeName: string;
  currentPlan: PlanOrCustom | typeof TRIAL | null;
  onChanged: () => void;
}> = ({ storeId, storeName, currentPlan, onChanged }) => {
  const isCustomNow = currentPlan === CUSTOM_PLAN_CODE;
  const isTrialNow = currentPlan === TRIAL;
  const trialNotice = customPlanTrialNotice(isTrialNow);
  const [target, setTarget] = useState<PlanOrCustom>(
    isCustomNow ? CUSTOM_PLAN_CODE : (currentPlan === null || isTrialNow ? 'inicio' : currentPlan),
  );
  // Mostra a validação do Personalizado depois que o campo de valor foi tocado.
  const [valueTouched, setValueTouched] = useState(false);
  const [members, setMembers] = useState<StoreMember[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // Formulário do Personalizado. Os valores atuais da loja não são lidos aqui: confira antes de salvar.
  const [customModules, setCustomModules] = useState<string[]>([]);
  // Começa vazio: o formulário não lê o limite atual da loja, então não pré-seleciona um número (salvar sem escolher derrubaria a loja).
  const [customLimit, setCustomLimit] = useState<string>('');
  const [customValue, setCustomValue] = useState<string>('');
  // Módulos que a loja já tem no Personalizado (overrides concedidos). Usados para carregar o formulário e avisar o que sai.
  const [previousModules, setPreviousModules] = useState<string[]>([]);
  const [modulesError, setModulesError] = useState(false);

  useEffect(() => {
    if (!isCustomNow) return;
    let cancelled = false;
    fetchStoreModules(storeId)
      .then(mods => {
        if (cancelled) return;
        const granted = mods.filter(m => !m.core && m.override === 'grant').map(m => m.key as string);
        setPreviousModules(granted);
        // Só preenche se o admin ainda não mexeu nos módulos.
        setCustomModules(prev => (prev.length ? prev : withParents(granted)));
      })
      .catch(() => { if (!cancelled) setModulesError(true); });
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

  const isCustomTarget = target === CUSTOM_PLAN_CODE;
  const standard = target === CUSTOM_PLAN_CODE ? null : getPlan(target);
  const customLimitNum = customLimitFromInput(customLimit);
  const customCents = parseReaisToCents(customValue);
  const customProblem = validateCustomPlan({
    monthlyCents: customCents,
    sellerLimit: customLimitNum,
    // Os essenciais (ex.: Financeiro) contam para a dependência, mesmo sem ir ao servidor.
    modules: withParents([...customModules, ...CUSTOM_MODULE_OPTIONS.filter(o => o.core).map(o => o.key as string)]),
  });

  const sellers = (members || []).filter(m => m.role === 'SELLER');
  const limitForTarget = standard ? standard.maxSellers : (Number.isInteger(customLimitNum) ? customLimitNum : null);
  const excess = members && limitForTarget !== null ? Math.max(0, sellers.length - limitForTarget) : 0;
  const same = !isCustomTarget && target === currentPlan;
  const canChange = !!members && !busy && excess === 0 && (isCustomTarget ? customProblem === null : !same);

  const toggleModule = (key: string, checked: boolean) => {
    setCustomModules(checked ? withParents([...customModules, key]) : withoutDependents(customModules, key));
  };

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
    if (target === CUSTOM_PLAN_CODE) {
      if (customLimitNum === null || customCents === null) return; // o botão já está desabilitado; guarda extra
      const cents = customCents;
      const modules = serverModuleKeys(customModules);
      const removed = previousModules.filter(k => !modules.includes(k));
      const removedText = removed.length
        ? ` Saem: ${removed.map(k => CUSTOM_MODULE_OPTIONS.find(o => o.key === k)?.name ?? k).join(', ')}.`
        : '';
      const text = `Colocar "${storeName}" no plano ${CUSTOM_PLAN_NAME}: ${formatReais(cents)}/mês, até ${customLimitNum} vendedor(es), ${modules.length} módulo(s) extra?${removedText}`;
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
      return;
    }

    const plan = getPlan(target);
    const question = isCustomNow
      ? `Sair do ${CUSTOM_PLAN_NAME} e colocar "${storeName}" no plano ${plan.name}? Os módulos e o limite personalizados desta loja são removidos.`
      : `Trocar o plano de "${storeName}" para ${plan.name}?`;
    if (!(await confirmDialog(question, { title: 'Trocar plano', confirmLabel: 'Trocar plano' }))) return;
    setBusy(true);
    try {
      const res = isCustomNow ? await clearCustomPlan(storeId, target) : await changePlan(storeId, target);
      onChanged();
      const when = res?.status === 'agendado' && res.effective ? ` A troca vale a partir de ${new Date(res.effective).toLocaleString('pt-BR')}.` : '';
      await alertDialog(`Plano de "${storeName}": ${plan.name}.${when}`, 'Pronto');
    } catch (e: any) {
      await alertDialog(e?.message || 'Não foi possível trocar o plano. Nada foi alterado.', 'Erro');
    } finally {
      setBusy(false);
    }
  };

  const currentLabel = currentPlan === null
    ? 'sem assinatura'
    : isTrialNow ? 'Teste'
    : currentPlan === CUSTOM_PLAN_CODE ? CUSTOM_PLAN_NAME
    : getPlan(currentPlan).name;

  return (
    <div className="space-y-4" data-testid="plan-change">
      <p>Plano atual: <strong>{currentLabel}</strong>{members && <> · {sellers.length} vendedor(es)</>}</p>

      <fieldset className="space-y-2">
        <legend className="font-semibold text-wine-950 dark:text-white mb-1">Novo plano</legend>
        {PLANS.map(p => (
          <label key={p.code} className={`flex items-start gap-2 p-3 rounded-lg border cursor-pointer ${target === p.code ? 'border-wine-700 bg-wine-50 dark:bg-slate-700/50' : 'border-wine-100 dark:border-slate-700'}`}>
            <input type="radio" name="novo-plano" checked={target === p.code} onChange={() => setTarget(p.code)} className="mt-1" />
            <span>
              <span className="font-semibold">{p.name}</span> — {formatPlanPrice(p.priceCents)}/mês · {planSellersLabel(p).toLowerCase()}
              {p.code === currentPlan && <span className="ml-1 text-xs text-wine-500">(atual)</span>}
            </span>
          </label>
        ))}
        <label className={`flex items-start gap-2 p-3 rounded-lg border ${isTrialNow ? 'opacity-60 cursor-not-allowed' : 'cursor-pointer'} ${isCustomTarget ? 'border-wine-700 bg-wine-50 dark:bg-slate-700/50' : 'border-wine-100 dark:border-slate-700'}`}>
          <input type="radio" name="novo-plano" checked={isCustomTarget} disabled={isTrialNow} onChange={() => setTarget(CUSTOM_PLAN_CODE)} aria-describedby={trialNotice ? 'custom-plan-help' : undefined} className="mt-1" />
          <span>
            <span className="font-semibold">{CUSTOM_PLAN_NAME}</span> — valor, módulos e limite de vendedores definidos para esta loja
            {isCustomNow && <span className="ml-1 text-xs text-wine-500">(atual)</span>}
            {trialNotice && (
              <span id="custom-plan-help" className="block text-xs text-wine-500 dark:text-slate-400">{trialNotice}</span>
            )}
          </span>
        </label>
      </fieldset>

      {isCustomTarget && (
        <fieldset className="space-y-3 p-3 rounded-lg border border-wine-100 dark:border-slate-700" data-testid="custom-plan-form">
          <legend className="font-semibold text-wine-950 dark:text-white px-1">{CUSTOM_PLAN_NAME} desta loja</legend>
          {isCustomNow && (
            <p role="note" className="text-xs text-amber-800 dark:text-amber-200">
              Valor e limite atuais não aparecem nesta tela: confira e preencha antes de salvar.
              {modulesError && ' Não foi possível ler os módulos atuais: marque-os de novo.'}
            </p>
          )}
          <label className="block">Valor mensal (R$) *
            <input
              inputMode="decimal"
              placeholder="0,00"
              value={customValue}
              onChange={e => { setCustomValue(e.target.value); setValueTouched(true); }}
              onBlur={() => setValueTouched(true)}
              aria-describedby="custom-value-help"
              className="mt-1 w-full rounded-lg border border-wine-200 dark:border-slate-600 px-3 py-2 text-sm bg-white dark:bg-slate-900"
            />
          </label>
          <p id="custom-value-help" className="text-xs text-wine-500 dark:text-slate-400">Zero é aceito. Cobrança fora do Asaas (contrato manual).</p>
          <label className="block">Limite de vendedores *
            <select value={customLimit} onChange={e => setCustomLimit(e.target.value)} aria-describedby="custom-limit-help" className="mt-1 w-full rounded-lg border border-wine-200 dark:border-slate-600 px-3 py-2 text-sm bg-white dark:bg-slate-900">
              <option value="" disabled>Escolha o limite</option>
              {Array.from({ length: CUSTOM_SELLER_MAX - CUSTOM_SELLER_MIN + 1 }, (_, i) => CUSTOM_SELLER_MIN + i).map(n => (
                <option key={n} value={n}>{n} vendedor{n > 1 ? 'es' : ''}</option>
              ))}
            </select>
          </label>
          <p id="custom-limit-help" className={`text-xs ${customLimitNum === null ? 'text-amber-800 dark:text-amber-200 font-semibold' : 'text-wine-500 dark:text-slate-400'}`}>
            {customLimitNum === null
              ? 'Escolha o limite de vendedores para salvar. A tela não mostra o limite atual da loja.'
              : `Limite de ${customLimitNum} vendedor(es) para esta loja.`}
          </p>
          <fieldset className="space-y-1">
            <legend className="font-medium">Módulos</legend>
            {CUSTOM_MODULE_OPTIONS.map(o => o.core ? (
              <label key={o.key} className="flex gap-2 text-wine-600 dark:text-slate-400">
                <input type="checkbox" checked disabled /> {o.name} (essencial)
              </label>
            ) : (
              <label key={o.key} className="flex gap-2">
                <input
                  type="checkbox"
                  checked={customModules.includes(o.key)}
                  onChange={e => toggleModule(o.key, e.target.checked)}
                /> {o.name}
              </label>
            ))}
          </fieldset>
          <p className="text-xs text-wine-500 dark:text-slate-400">Marcar um módulo marca o que ele exige (ex.: Boletos marca Financeiro).</p>
          {customProblem && (valueTouched || customValue !== '') && <p role="status" className="text-xs text-amber-800 dark:text-amber-200">{customProblem}</p>}
        </fieldset>
      )}

      {loadError && <p role="alert" className="text-red-700">{loadError}</p>}
      {!members && !loadError && <p className="flex items-center gap-2"><Loader2 size={14} className="animate-spin" aria-hidden="true" /> Lendo a equipe…</p>}

      {members && excess > 0 && (
        <div role="alert" className="p-3 rounded-lg bg-amber-50 dark:bg-amber-900/30 text-amber-900 dark:text-amber-200 space-y-2" data-testid="downgrade-warning">
          <p className="font-semibold">
            {standard
              ? <>O plano {standard.name} aceita {standard.maxSellers} vendedor(es) e a loja tem {sellers.length}.</>
              : <>O limite do {CUSTOM_PLAN_NAME} é {limitForTarget} vendedor(es) e a loja tem {sellers.length}.</>}
            {' '}Exclua {excess} vendedor(es) antes de trocar.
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

      {members && standard && excess === 0 && !same && (
        <p className="text-sm text-wine-600 dark:text-slate-400">A loja cabe no plano {standard.name}: módulos fora dele deixam de aparecer para a loja.</p>
      )}

      <button onClick={apply} disabled={!canChange} className="px-4 py-2 rounded-lg bg-wine-900 text-white text-sm font-semibold disabled:opacity-50">
        {busy ? 'Salvando…' : isCustomTarget ? `Salvar ${CUSTOM_PLAN_NAME}` : 'Trocar plano'}
      </button>
    </div>
  );
};
