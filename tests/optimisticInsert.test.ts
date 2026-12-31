import { describe, expect, it, vi } from 'vitest';
import { PostgrestError } from '@supabase/supabase-js';
import { insertOrRollback } from '../lib/optimisticInsert';

describe('insertOrRollback (OS otimista)', () => {
  it('sucesso: mantém o item e não devolve erro', async () => {
    const rollback = vi.fn();
    expect(await insertOrRollback(async () => ({ error: null }), rollback)).toEqual({ error: null });
    expect(rollback).not.toHaveBeenCalled();
  });

  it('erro devolvido pelo servidor: desfaz e repassa o mesmo erro', async () => {
    const rollback = vi.fn();
    const error = new PostgrestError({ message: 'negado', details: '', hint: '', code: '42501' });
    expect((await insertOrRollback(async () => ({ error }), rollback)).error).toBe(error);
    expect(rollback).toHaveBeenCalledTimes(1);
  });

  it('exceção de rede: desfaz e devolve erro sem lançar', async () => {
    const rollback = vi.fn();
    const { error } = await insertOrRollback(async () => { throw new TypeError('Failed to fetch'); }, rollback);
    expect(error?.message).toBe('Failed to fetch');
    expect(rollback).toHaveBeenCalledTimes(1);
  });
});
