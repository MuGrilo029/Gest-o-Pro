import { describe, it, expect } from 'vitest';
import { nextCartQuantity } from '../lib/cartQuantity';

describe('nextCartQuantity (carrinho do orçamento)', () => {
  it('aumenta de 1 até 3 em produto simples com estoque 5', () => {
    let item = { quantity: 1, stock: 5 };
    item = { ...item, quantity: nextCartQuantity(item, 1) };
    expect(item.quantity).toBe(2);
    item = { ...item, quantity: nextCartQuantity(item, 1) };
    expect(item.quantity).toBe(3);
  });

  it('não passa do estoque', () => {
    expect(nextCartQuantity({ quantity: 2, stock: 2 }, 1)).toBe(2);
    expect(nextCartQuantity({ quantity: 1, stock: 2 }, 5)).toBe(2);
  });

  it('diminui e nunca fica abaixo de 1', () => {
    expect(nextCartQuantity({ quantity: 3, stock: 5 }, -1)).toBe(2);
    expect(nextCartQuantity({ quantity: 1, stock: 5 }, -1)).toBe(1);
  });

  it('sem estoque conhecido (0 ou ausente) não limita', () => {
    expect(nextCartQuantity({ quantity: 1, stock: 0 }, 1)).toBe(2);
    expect(nextCartQuantity({ quantity: 1 }, 1)).toBe(2);
  });

  it('usa o estoque da variação quando há variação', () => {
    const item = {
      quantity: 1,
      stock: 99,
      variantId: 'v2',
      variants: [{ id: 'v1', quantity: 10 }, { id: 'v2', quantity: 2 }],
    };
    expect(nextCartQuantity(item, 1)).toBe(2);
    expect(nextCartQuantity({ ...item, quantity: 2 }, 1)).toBe(2);
  });
});
