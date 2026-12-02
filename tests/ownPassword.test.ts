import { describe, expect, it } from 'vitest';
import { ownPasswordProblem } from '../lib/ownPasswordRules';

describe('troca de senha do próprio usuário', () => {
  it('pede a nova senha quando vazia', () => {
    expect(ownPasswordProblem('', '')).toMatch(/Digite a nova senha/);
  });

  it('aplica a regra de 8 caracteres (mesma do servidor)', () => {
    expect(ownPasswordProblem('abcdefg', 'abcdefg')).toMatch(/8 caracteres/);
    expect(ownPasswordProblem('abcdefgh', 'abcdefgh')).toBeNull();
  });

  it('a regra só exige tamanho: 12345678 é aceita como nova senha (sem exigir números)', () => {
    expect(ownPasswordProblem('12345678', '12345678')).toBeNull();
  });

  it('confirmação precisa ser igual', () => {
    expect(ownPasswordProblem('nova-senha-1', 'nova-senha-2')).toMatch(/não conferem/);
  });

  it('senha longa demais é recusada (limite de 72)', () => {
    const long = 'a'.repeat(73);
    expect(ownPasswordProblem(long, long)).toMatch(/72/);
  });
});
