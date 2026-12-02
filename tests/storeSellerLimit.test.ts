import { describe, expect, it } from 'vitest';
import { sellerLimitFor, storeSellerLimit } from '../lib/plans';

describe('limite de vendedores da loja (tela de equipe)', () => {
  it('Personalizado usa o limite da própria loja (stores.custom_seller_limit)', () => {
    expect(storeSellerLimit('customizado', 3)).toBe(3);
    expect(storeSellerLimit('customizado', 1)).toBe(1);
    expect(storeSellerLimit('customizado', 6)).toBe(6);
  });

  it('Personalizado sem limite válido não mostra contador (null), em vez de usar o plano padrão', () => {
    expect(storeSellerLimit('customizado', null)).toBeNull();
    expect(storeSellerLimit('customizado', undefined)).toBeNull();
    expect(storeSellerLimit('customizado', 0)).toBeNull();
    expect(storeSellerLimit('customizado', 7)).toBeNull();
    expect(storeSellerLimit('customizado', 2.5)).toBeNull();
  });

  it('planos padrão seguem o limite do plano, ignorando o campo da loja', () => {
    expect(storeSellerLimit('inicio', 9)).toBe(sellerLimitFor('inicio'));
    expect(storeSellerLimit('trial', null)).toBe(sellerLimitFor('trial'));
  });
});
