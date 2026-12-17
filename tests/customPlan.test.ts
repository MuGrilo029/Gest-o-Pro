import { describe, expect, it } from 'vitest';
import {
  CUSTOM_MODULE_OPTIONS, formatCentsInput, formatReais, optionalModuleKeys, parseReaisToCents, serverModuleKeys,
  validateCustomPlan, withParents, withoutDependents,
} from '../lib/customPlan';
import { CUSTOM_PLAN_CODE, CUSTOM_SELLER_MAX, CUSTOM_SELLER_MIN, LEGACY_PLANS as PLANS, isPlanCode } from '../lib/plans';

describe('plano Personalizado: código e fora da lista de preços', () => {
  it('o código é customizado e não entra em PLANS nem vira plano escolhível pelo fluxo comum', () => {
    expect(CUSTOM_PLAN_CODE).toBe('customizado');
    expect(PLANS.map(p => p.code)).not.toContain('customizado');
    expect(isPlanCode('customizado')).toBe(false);
  });

  it('limite de vendedores fica entre 1 e 6', () => {
    expect(CUSTOM_SELLER_MIN).toBe(1);
    expect(CUSTOM_SELLER_MAX).toBe(6);
  });
});

describe('módulos do Personalizado', () => {
  it('lista os módulos do app e inclui Cor da marca; o core aparece marcado como essencial', () => {
    const keys = CUSTOM_MODULE_OPTIONS.map(o => o.key);
    expect(keys).toContain('brand');
    expect(keys).toContain('boletos');
    const core = CUSTOM_MODULE_OPTIONS.filter(o => o.core).map(o => o.key).sort();
    expect(core).toEqual(['customers', 'dashboard', 'financial', 'inventory', 'sales', 'settings']);
  });

  it('marcar Boletos marca Financeiro; marcar Produção sob medida marca Produção', () => {
    expect(withParents(['boletos']).sort()).toEqual(['boletos', 'financial']);
    expect(withParents(['custom_production']).sort()).toEqual(['custom_production', 'production']);
    expect(withParents(['brand']).sort()).toEqual(['brand']);
  });

  it('desmarcar Financeiro desmarca Boletos (e a cadeia), sem mexer em outros módulos', () => {
    const selected = withParents(['boletos', 'brand']);
    expect(withoutDependents(selected, 'financial').sort()).toEqual(['brand']);
    expect(withoutDependents(['financial', 'boletos', 'custom_production', 'production'], 'production').sort())
      .toEqual(['boletos', 'financial']);
  });

  it('serverModuleKeys manda Financeiro quando Boletos (dependente) está marcado', () => {
    expect(serverModuleKeys(['boletos', 'financial', 'sales']).sort()).toEqual(['boletos', 'financial']);
    expect(serverModuleKeys(['brand']).sort()).toEqual(['brand']);
  });

  it('optionalModuleKeys devolve só os não essenciais', () => {
    expect(optionalModuleKeys(['sales', 'financial', 'brand', 'dashboard']).sort()).toEqual(['brand']);
  });
});

describe('valor mensal', () => {
  it('aceita vírgula e ponto, zero e valores com centavos; recusa lixo', () => {
    expect(parseReaisToCents('199,90')).toBe(19990);
    expect(parseReaisToCents('199.90')).toBe(19990);
    expect(parseReaisToCents('1.990,50')).toBe(199050);
    expect(parseReaisToCents('0')).toBe(0);
    expect(parseReaisToCents('0,00')).toBe(0);
    expect(parseReaisToCents('')).toBeNull();
    expect(parseReaisToCents('abc')).toBeNull();
    expect(parseReaisToCents('-5')).toBeNull();
    expect(parseReaisToCents('10,999')).toBeNull();
  });

  it('formata centavos para texto de tela', () => {
    expect(formatCentsInput(19990)).toBe('199,90');
    expect(formatCentsInput(0)).toBe('0,00');
    expect(formatReais(5000)).toBe('R$ 50,00');
  });
});

describe('validação do pedido do Personalizado', () => {
  const ok = { monthlyCents: 0, sellerLimit: 1, modules: [] as string[] };

  it('zero é valor válido e um vendedor é limite válido', () => {
    expect(validateCustomPlan(ok)).toBeNull();
  });

  it('recusa valor vazio, negativo e acima do teto', () => {
    expect(validateCustomPlan({ ...ok, monthlyCents: null })).toMatch(/valor mensal/i);
    expect(validateCustomPlan({ ...ok, monthlyCents: -1 })).toMatch(/valor mensal/i);
    expect(validateCustomPlan({ ...ok, monthlyCents: 100000001 })).toMatch(/valor mensal/i);
  });

  it('limite de vendedores só de 1 a 6, inteiro', () => {
    expect(validateCustomPlan({ ...ok, sellerLimit: null })).toMatch(/vendedores/);
    expect(validateCustomPlan({ ...ok, sellerLimit: 0 })).toMatch(/de 1 a 6/);
    expect(validateCustomPlan({ ...ok, sellerLimit: 7 })).toMatch(/de 1 a 6/);
    expect(validateCustomPlan({ ...ok, sellerLimit: 2.5 })).toMatch(/de 1 a 6/);
    expect(validateCustomPlan({ ...ok, sellerLimit: 6 })).toBeNull();
  });

  it('recusa módulo com dependência sem o pai', () => {
    expect(validateCustomPlan({ ...ok, modules: ['boletos'] })).toMatch(/Boletos exige Financeiro/);
    expect(validateCustomPlan({ ...ok, modules: ['custom_production'] })).toMatch(/Produção sob medida exige Produção/);
    expect(validateCustomPlan({ ...ok, modules: ['boletos', 'financial'] })).toBeNull();
  });
});
