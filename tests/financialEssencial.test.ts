import { describe, expect, it } from 'vitest';
import { CORE_MODULES, LEGACY_PLANS as PLANS } from '../lib/plans';
import { MODULES } from '../lib/modules';
import { CUSTOM_MODULE_OPTIONS, optionalModuleKeys } from '../lib/customPlan';

describe('Financeiro é essencial (pedido do dono)', () => {
  it('Financeiro está em CORE_MODULES', () => {
    expect(CORE_MODULES).toContain('financial');
  });

  it('Financeiro aparece uma vez por plano (sem duplicar)', () => {
    for (const plan of PLANS) {
      const count = plan.modules.filter(m => m === 'financial').length;
      expect(count, `plano ${plan.code}`).toBe(1);
    }
  });

  it('Financeiro está em todos os planos pagos', () => {
    for (const plan of PLANS) {
      expect(plan.modules, `plano ${plan.code}`).toContain('financial');
    }
  });

  it('no catálogo, Financeiro é core', () => {
    const fin = MODULES.find(m => m.key === 'financial');
    expect(fin?.core).toBe(true);
  });

  it('no Personalizado, Financeiro vem como essencial (fora das chaves enviadas)', () => {
    const opt = CUSTOM_MODULE_OPTIONS.find(o => o.key === 'financial');
    expect(opt?.core).toBe(true);
    expect(optionalModuleKeys(['financial', 'boletos'])).toEqual(['boletos']);
  });

  it('Boletos continua exigindo Financeiro', () => {
    const boletos = MODULES.find(m => m.key === 'boletos');
    expect(boletos?.dependsOn).toContain('financial');
  });
});
