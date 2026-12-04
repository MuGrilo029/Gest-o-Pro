import React, { useCallback, useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { AdminModuleState, clearModuleOverride, fetchStoreModules, setModuleOverride } from '../../lib/adminApi';
import { MODULES } from '../../lib/modules';
import { CORE_MODULES } from '../../lib/plans';
import { toggleAction } from '../../lib/moduleToggle';
import { alertDialog } from '../UI';

const NAME: Record<string, string> = { ...Object.fromEntries(MODULES.map(m => [m.key, m.name])), brand: 'Cor da marca' };

/**
 * Override de módulo por loja (decisão 17): só liga ou desliga, sem motivo nem validade.
 * Trocar para o mesmo valor do plano remove o override ("seguir o plano").
 * Essencial (Dashboard, Vendas, Clientes, Estoque, Configurações, Financeiro) fica travado ligado (decisão 14).
 */
export const ModuleOverridesPanel: React.FC<{ storeId: string }> = ({ storeId }) => {
  const [mods, setMods] = useState<AdminModuleState[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);

  // Erro ao reler mantém a lista anterior e mostra o erro (não some a lista).
  const load = useCallback(async () => {
    setError(null);
    try {
      setMods(await fetchStoreModules(storeId));
    } catch (e: any) {
      setError(e?.message || 'Não foi possível ler os módulos.');
    }
  }, [storeId]);

  useEffect(() => { load(); }, [load]);

  const act = async (m: AdminModuleState, target: boolean) => {
    // Sem o valor do plano (fallback sem admin_store_modules), não grava: sem ele não dá para
    // saber se o certo é override ou "seguir o plano".
    if (m.planEnabled === undefined) {
      await alertDialog('Não foi possível confirmar o plano desta loja. Nada foi alterado.', 'Erro');
      return;
    }
    setBusyKey(m.key);
    try {
      const action = toggleAction(m, target);
      if (action.kind === 'clear') await clearModuleOverride(storeId, m.key);
      else await setModuleOverride(storeId, m.key, action.enabled);
      await load();
    } catch (e: any) {
      await alertDialog(e?.message || 'Não foi possível salvar. Nada foi alterado.', 'Erro');
    } finally {
      setBusyKey(null);
    }
  };

  if (!mods && error) return <p role="alert" className="text-red-700">{error}</p>;
  if (!mods) return <p className="flex items-center gap-2"><Loader2 size={14} className="animate-spin" aria-hidden="true" /> Carregando módulos…</p>;

  return (
    <>
    {error && <p role="alert" className="mb-2 text-red-700">{error}</p>}
    <ul className="divide-y divide-wine-100 dark:divide-slate-700" data-testid="module-overrides">
      {mods.map(m => {
        // Essencial trava ligado: pela lista do servidor (core) e pela lista do app (CORE_MODULES, que inclui Financeiro).
        const locked = m.core || (CORE_MODULES as readonly string[]).includes(m.key);
        const on = locked || m.enabled;
        return (
          <li key={m.key} className="flex flex-wrap items-center justify-between gap-2 py-2">
            <div className="min-w-0">
              <p className="font-medium text-wine-950 dark:text-white">{NAME[m.key] ?? m.label ?? m.key}</p>
              <p className="text-xs text-wine-500 dark:text-slate-400">
                {locked ? 'Essencial: sempre ligado' : on ? 'Ligado' : 'Desligado'}
                {!locked && m.override === 'grant' && ' · ligado manualmente'}
                {!locked && m.override === 'revoke' && ' · desligado manualmente'}
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={on}
              aria-label={`${NAME[m.key] ?? m.key}${locked ? ' (essencial, sempre ligado)' : ''}`}
              data-testid={`module-toggle-${m.key}`}
              disabled={locked || busyKey === m.key}
              onClick={() => act(m, !on)}
              className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors disabled:opacity-60 ${on ? 'bg-[#6366F1]' : 'bg-wine-200 dark:bg-slate-600'}`}
            >
              <span className={`inline-block h-5 w-5 transform rounded-full bg-white shadow transition-transform ${on ? 'translate-x-5' : 'translate-x-0.5'}`} aria-hidden="true" />
            </button>
          </li>
        );
      })}
    </ul>
    </>
  );
};
