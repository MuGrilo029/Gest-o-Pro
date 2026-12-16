/**
 * Quantidade de um item do carrinho do orçamento (botões + e -, e adicionar de novo pela lista).
 *
 * Regra (igual ao PDV de Vendas): produto com estoque cadastrado (> 0) vai até o estoque disponível;
 * produto sem estoque cadastrado (0 ou ausente) segue como encomenda e não tem limite fixo.
 * Mínimo 1.
 */
export interface CartQuantityItem {
    quantity: number;
    stock?: number;
    variantId?: string;
    variants?: { id: string; quantity: number }[];
}

/** Estoque que limita o item, ou null quando o produto não controla estoque. */
export function cartStockLimit(item: CartQuantityItem): number | null {
    const limit = item.variantId
        ? item.variants?.find(v => v.id === item.variantId)?.quantity
        : item.stock;
    return limit && limit > 0 ? limit : null;
}

export function nextCartQuantity(item: CartQuantityItem, delta: number): number {
    const newQty = Math.max(1, item.quantity + delta);
    const limit = cartStockLimit(item);
    if (limit === null) return newQty;

    // Já no limite (ou acima dele) e tentando aumentar: fica como está.
    if (delta > 0 && item.quantity >= limit) return item.quantity;

    return Math.min(newQty, limit);
}

/** true quando o item chegou ao estoque disponível (mostra o aviso na tela). */
export function isAtStockLimit(item: CartQuantityItem): boolean {
    const limit = cartStockLimit(item);
    return limit !== null && item.quantity >= limit;
}
