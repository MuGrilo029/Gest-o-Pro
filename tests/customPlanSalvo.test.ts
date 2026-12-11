import { describe, expect, it } from 'vitest';
import { describeCustomChange, formatCentsInput } from '../lib/customPlan';

describe('valores salvos do Personalizado na tela', () => {
  it('preenche o valor no formato do campo (centavos com vírgula)', () => {
    expect(formatCentsInput(12345)).toBe('123,45');
    expect(formatCentsInput(0)).toBe('0,00');
  });

  it('mostra o atual contra o novo, sem campo vazio', () => {
    expect(describeCustomChange({ monthlyCents: 15000, sellerLimit: 3 }, { monthlyCents: 20000, sellerLimit: 4 }))
      .toBe('Hoje: R$ 150,00/mês, até 3 vendedor(es). Novo: R$ 200,00/mês, até 4 vendedor(es).');
  });

  it('avisa quando não há valores salvos para comparar', () => {
    expect(describeCustomChange({ monthlyCents: null, sellerLimit: null }, { monthlyCents: 0, sellerLimit: 1 }))
      .toContain('sem valores salvos');
  });
});
