import type { OverrideState } from './adminApi';

/** Estado mínimo de um módulo para decidir o toggle do painel admin. */
export interface ToggleModuleState {
  override: OverrideState;
  /** O que o plano daria sem override (vem de admin_store_modules.plan_enabled). */
  planEnabled?: boolean;
  core: boolean;
}

/** Estado efetivo: o override manda; sem override vale o plano. Essencial está sempre ligado. */
export const effectiveEnabled = (m: ToggleModuleState): boolean => {
  if (m.core) return true;
  if (m.override === 'grant') return true;
  if (m.override === 'revoke') return false;
  return !!m.planEnabled;
};

/**
 * O que gravar ao trocar o toggle para `target`:
 * - igual ao plano  -> remove o override (admin_clear_module_override), "seguir o plano";
 * - diferente do plano -> grava o override (admin_set_module_override com enabled = target).
 * Sem o plano informado, sempre grava o override.
 */
export type ToggleAction = { kind: 'clear' } | { kind: 'set'; enabled: boolean };

export const toggleAction = (m: ToggleModuleState, target: boolean): ToggleAction => {
  if (m.planEnabled === target) return { kind: 'clear' };
  return { kind: 'set', enabled: target };
};
