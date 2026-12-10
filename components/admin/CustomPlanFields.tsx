import React from 'react';
import { CUSTOM_PLAN_NAME, CUSTOM_SELLER_MAX, CUSTOM_SELLER_MIN } from '../../lib/plans';
import {
  CUSTOM_MODULE_OPTIONS, customLimitFromInput, parseReaisToCents, validateCustomPlan, withParents, withoutDependents,
} from '../../lib/customPlan';

/** Estado do formulário do Personalizado: texto do valor, limite escolhido (vazio = nada) e módulos marcados. */
export interface CustomPlanDraft {
  value: string;
  limit: string;
  modules: string[];
}

export const EMPTY_CUSTOM_DRAFT: CustomPlanDraft = { value: '', limit: '', modules: [] };

/** Valor, limite e primeiro problema do rascunho (null = pode enviar). Mesma validação de lib/customPlan.ts. */
export const readCustomDraft = (d: CustomPlanDraft) => {
  const cents = parseReaisToCents(d.value);
  const limit = customLimitFromInput(d.limit);
  const problem = validateCustomPlan({
    monthlyCents: cents,
    sellerLimit: limit,
    // Os essenciais (ex.: Financeiro) contam para a dependência, mesmo sem ir ao servidor.
    modules: withParents([...d.modules, ...CUSTOM_MODULE_OPTIONS.filter(o => o.core).map(o => o.key as string)]),
  });
  return { cents, limit, problem };
};

/**
 * Campos do plano Personalizado (valor mensal, limite de vendedores e módulos), usados na troca de plano
 * e em "Encerrar teste e contratar". `idPrefix` deixa os ids únicos quando há mais de um na tela.
 */
export const CustomPlanFields: React.FC<{
  draft: CustomPlanDraft;
  onChange: (d: CustomPlanDraft) => void;
  valueTouched: boolean;
  onValueTouched: () => void;
  idPrefix?: string;
  testId?: string;
  valueHelp?: string;
  children?: React.ReactNode;
}> = ({ draft, onChange, valueTouched, onValueTouched, idPrefix = 'custom', testId = 'custom-plan-form', valueHelp, children }) => {
  const { limit: limitNum, problem } = readCustomDraft(draft);
  const toggleModule = (key: string, checked: boolean) =>
    onChange({ ...draft, modules: checked ? withParents([...draft.modules, key]) : withoutDependents(draft.modules, key) });

  return (
    <fieldset className="space-y-3 p-3 rounded-lg border border-wine-100 dark:border-slate-700" data-testid={testId}>
      <legend className="font-semibold text-wine-950 dark:text-white px-1">{CUSTOM_PLAN_NAME} desta loja</legend>
      {children}
      <label className="block">Valor mensal (R$) *
        <input
          inputMode="decimal"
          placeholder="0,00"
          value={draft.value}
          onChange={e => { onChange({ ...draft, value: e.target.value }); onValueTouched(); }}
          onBlur={onValueTouched}
          aria-describedby={`${idPrefix}-value-help`}
          className="mt-1 w-full rounded-lg border border-wine-200 dark:border-slate-600 px-3 py-2 text-sm bg-white dark:bg-slate-900"
        />
      </label>
      <p id={`${idPrefix}-value-help`} className="text-xs text-wine-500 dark:text-slate-400">{valueHelp ?? 'Zero é aceito. Cobrança fora do Asaas (contrato manual).'}</p>
      <label className="block">Limite de vendedores *
        <select value={draft.limit} onChange={e => onChange({ ...draft, limit: e.target.value })} aria-describedby={`${idPrefix}-limit-help`} className="mt-1 w-full rounded-lg border border-wine-200 dark:border-slate-600 px-3 py-2 text-sm bg-white dark:bg-slate-900">
          <option value="" disabled>Escolha o limite</option>
          {Array.from({ length: CUSTOM_SELLER_MAX - CUSTOM_SELLER_MIN + 1 }, (_, i) => CUSTOM_SELLER_MIN + i).map(n => (
            <option key={n} value={n}>{n} vendedor{n > 1 ? 'es' : ''}</option>
          ))}
        </select>
      </label>
      <p id={`${idPrefix}-limit-help`} className={`text-xs ${limitNum === null ? 'text-amber-800 dark:text-amber-200 font-semibold' : 'text-wine-500 dark:text-slate-400'}`}>
        {limitNum === null
          ? 'Escolha o limite de vendedores para salvar. A tela não mostra o limite atual da loja.'
          : `Limite de ${limitNum} vendedor(es) para esta loja.`}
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
              checked={draft.modules.includes(o.key)}
              onChange={e => toggleModule(o.key, e.target.checked)}
            /> {o.name}
          </label>
        ))}
      </fieldset>
      <p className="text-xs text-wine-500 dark:text-slate-400">Marcar um módulo marca o que ele exige (ex.: Boletos marca Financeiro).</p>
      {problem && (valueTouched || draft.value !== '') && <p role="status" className="text-xs text-amber-800 dark:text-amber-200">{problem}</p>}
    </fieldset>
  );
};
