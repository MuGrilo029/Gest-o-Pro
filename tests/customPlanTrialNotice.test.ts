import { describe, expect, it } from 'vitest';
import { customPlanTrialNotice } from '../lib/customPlan';

describe('aviso do Personalizado no troca de plano', () => {
  it('loja paga não mostra aviso de loja em teste', () => {
    expect(customPlanTrialNotice(false)).toBeNull();
  });

  it('loja em teste (trial) mostra o aviso de que não pode ter o Personalizado', () => {
    expect(customPlanTrialNotice(true)).toBe('Loja em teste não pode ter o plano Personalizado. Escolha um plano pago primeiro.');
  });

  it('o aviso de loja em teste não usa o texto antigo "não aceitam este plano"', () => {
    expect(customPlanTrialNotice(true)).not.toMatch(/não aceitam este plano/);
  });
});
