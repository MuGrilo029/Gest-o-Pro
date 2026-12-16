/**
 * Calcula a nova quantidade de um item do carrinho do orçamento (botões + e -).
 *
 * - Mínimo 1.
 * - Quando o item tem estoque conhecido (variação ou produto simples), o + para no estoque.
 * - Estoque 0 ou desconhecido não limita (comportamento anterior mantido).
 */
export interface CartQuantityItem {
    quantity: number;
    stock?: number;
    variantId?: string;
    variants?: { id: string; quantity: number }[];
}

export function nextCartQuantity(item: CartQuantityItem, delta: number): number {
    const newQty = Math.max(1, item.quantity + delta);
    const limit = item.variantId
        ? item.variants?.find(v => v.id === item.variantId)?.quantity
        : item.stock;

    if (!limit || limit <= 0) return newQty;

    // Já no limite (ou acima dele) e tentando aumentar: fica como está.
    if (delta > 0 && item.quantity >= limit) return item.quantity;

    return Math.min(newQty, limit);
}
