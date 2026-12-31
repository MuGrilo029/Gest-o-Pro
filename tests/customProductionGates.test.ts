import { describe, expect, it, vi } from 'vitest';

vi.mock('../lib/supabase', () => ({ supabase: {} }));

import { parseChecklistItemsInput, isAnswerFilled } from '../components/CustomProductionConfigurator';

describe('checklist sem itens duplicados', () => {
  it('aceita itens distintos e ignora espaços e vírgulas sobrando', () => {
    expect(parseChecklistItemsInput('Sim, Não, , Talvez ')).toEqual({ items: ['Sim', 'Não', 'Talvez'], hasDuplicate: false });
  });

  it('rejeita itens repetidos, inclusive com diferença de maiúsculas', () => {
    expect(parseChecklistItemsInput('Sim, Não, sim').hasDuplicate).toBe(true);
    expect(parseChecklistItemsInput('Gaveta, Gaveta').hasDuplicate).toBe(true);
  });

  it('resposta com itens duplicados salvos no modelo não conta itens em dobro', () => {
    const field = { id: 'f-ck', label: 'Acessórios', type: 'checklist' as const, required: true, checklistItems: ['Trilho', 'Trilho'] };
    expect(isAnswerFilled(field, ['Trilho'])).toBe(true);
    expect(isAnswerFilled(field, [])).toBe(false);
  });
});
