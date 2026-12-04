import { describe, expect, it } from 'vitest';
import { customLimitFromInput, validateCustomPlan } from '../lib/customPlan';

describe('limite de vendedores do formulário do Personalizado', () => {
  it('vazio (não escolhido) vira null, nunca 1 nem 0', () => {
    expect(customLimitFromInput('')).toBeNull();
    expect(customLimitFromInput('   ')).toBeNull();
  });

  it('valores escolhidos viram inteiros', () => {
    expect(customLimitFromInput('1')).toBe(1);
    expect(customLimitFromInput('6')).toBe(6);
  });

  it('sem limite escolhido, o pedido é recusado com mensagem', () => {
    expect(validateCustomPlan({ monthlyCents: 0, sellerLimit: customLimitFromInput(''), modules: [] })).toMatch(/limite de vendedores/i);
  });

  it('com limite escolhido, o pedido passa', () => {
    expect(validateCustomPlan({ monthlyCents: 0, sellerLimit: customLimitFromInput('2'), modules: [] })).toBeNull();
  });
});
