import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { addToast, getToasts, removeToast, subscribeToasts, TOAST_MS } from '../lib/toasts';

beforeEach(() => vi.useFakeTimers());
afterEach(() => { vi.runAllTimers(); vi.useRealTimers(); });
const messages = () => getToasts().map(t => t.message);

describe('avisos rápidos', () => {
  it('sucesso some em 3 s e erro fica 6 s', () => {
    addToast('Salvo', 'success');
    addToast('Não salvou', 'error');
    vi.advanceTimersByTime(TOAST_MS.success);
    expect(messages()).toEqual(['Não salvou']);
    vi.advanceTimersByTime(TOAST_MS.error - TOAST_MS.success);
    expect(messages()).toEqual([]);
  });

  it('não empilha o mesmo aviso, nem quando só muda a pontuação do fim', () => {
    addToast('Venda finalizada com sucesso', 'success');
    addToast('Venda finalizada com sucesso!', 'success');
    expect(messages()).toEqual(['Venda finalizada com sucesso!']);
    addToast('Venda finalizada com sucesso!', 'error');
    expect(messages()).toHaveLength(2);
  });

  it('avisa quem está ouvindo ao abrir e ao fechar', () => {
    const seen: number[] = [];
    const stop = subscribeToasts(() => seen.push(getToasts().length));
    addToast('Oi', 'info');
    removeToast(getToasts()[0].id);
    stop();
    addToast('Depois', 'info');
    expect(seen).toEqual([1, 0]);
  });
});
