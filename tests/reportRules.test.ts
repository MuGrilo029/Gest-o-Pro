import { describe, expect, it } from 'vitest';
import { isDirectCost, matchCategory } from '../lib/reportRules';

describe('regras de relatório: custo direto', () => {
  it('categoria marcada como CMV é custo direto', () => {
    expect(isDirectCost({ isCmv: true }, 'Qualquer', undefined)).toBe(true);
  });
  it('palavra-chave no nome ou no grupo indica custo direto', () => {
    expect(isDirectCost(undefined, 'Matéria Prima couro', undefined)).toBe(true);
    expect(isDirectCost(undefined, 'Aluguel', 'Insumos da produção')).toBe(true);
  });
  it('despesa comum não é custo direto', () => {
    expect(isDirectCost(undefined, 'Aluguel', 'Operacional')).toBe(false);
  });
});

describe('regras de relatório: casar categoria', () => {
  const cats = [
    { id: 'c1', name: 'Energia', type: 'INCOME' },
    { id: 'c2', name: 'Energia', type: 'EXPENSE' },
    { id: 'c3', name: 'Aluguel', type: 'EXPENSE' },
  ];
  it('casa pelo id', () => {
    expect(matchCategory('c3', cats)?.name).toBe('Aluguel');
  });
  it('casa pelo nome sem acento e sem caixa, preferindo a de despesa', () => {
    expect(matchCategory('  ENERGIA ', cats)?.id).toBe('c2');
  });
  it('sem nome ou sem correspondência retorna undefined', () => {
    expect(matchCategory('', cats)).toBeUndefined();
    expect(matchCategory('Inexistente', cats)).toBeUndefined();
  });
});
