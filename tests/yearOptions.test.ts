import { describe, expect, it } from 'vitest';
import { yearOptions } from '../lib/utils';

describe('anos do filtro do Dashboard', () => {
  it('vai de 2024 até o ano atual', () => {
    expect(yearOptions(new Date(2026, 11, 31))).toEqual([2024, 2025, 2026]);
    expect(yearOptions(new Date(2027, 0, 1))).toEqual([2024, 2025, 2026, 2027]);
  });
  it('nunca fica vazia, mesmo com o relógio do computador errado', () => {
    expect(yearOptions(new Date(2020, 0, 1))).toEqual([2024]);
  });
});
