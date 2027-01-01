import type { Product, Sale, SaleItem } from '../types';
import { formatCurrency } from './utils';

/**
 * Edição de venda (RPC edit_sale, migração 100): venda, itens, estoque e saldo mudam numa transação só no servidor.
 * O que já foi pago nunca muda; a diferença vai para o saldo a receber.
 */
export const money = (v: unknown): number => Math.round((Number(v) || 0) * 100) / 100;

/** O que a tela leu ao abrir a edição. O servidor recusa se o total ou o pago mudou desde então. */
export interface SaleEditBase {
  total: number;
  paid: number;
}

export interface SaleEditResult {
  sale_id: string;
  total: number;
  paid: number;
  open: number;
  stock: { product_id: string; variant_id: string | null; name: string; delta: number }[];
  warnings: string[];
}

export type SaleEditOutcome =
  | { ok: true; result: SaleEditResult }
  | { ok: false; code: string; message: string };

export interface SalePayments {
  /** Já pago, calculado pelo servidor na prévia do edit_sale: é o que volta em p_expected. */
  paid: number;
  /** Avisos do servidor para a venda como está. */
  warnings: string[];
  /** O Financeiro não confere com a venda: itens e desconto não mudam (o servidor responde LOCKED). */
  itemsLocked: boolean;
  /** Parcelas em aberto: o servidor ajusta a diferença a partir da última e mantém os vencimentos. */
  openCount: number;
  /** Vencimento da última parcela em aberto (a mais tardia), a que recebe a diferença. */
  dueDate: string;
}

export type SalePaymentsOutcome =
  | { ok: true; payments: SalePayments }
  | { ok: false; message: string };

/** O que a prévia sem mudança diz da venda. Os outros avisos do servidor não travam a edição. */
export const previewPayments = (preview: SaleEditResult): Pick<SalePayments, 'paid' | 'warnings' | 'itemsLocked'> => {
  const warnings = preview.warnings || [];
  return { paid: Number(preview.paid), warnings, itemsLocked: warnings.some(w => /só nome e dados do cliente/i.test(w)) };
};

/** Parcelas de receita da venda (a taxa de cartão é despesa e não entra). O valor pago não sai daqui. */
export const openInstallments = (rows: { type?: string; status?: string; due_date?: string | null }[]): Pick<SalePayments, 'openCount' | 'dueDate'> => {
  const open = rows.filter(t => t.type === 'INCOME' && ['PENDING', 'LATE'].includes(String(t.status || '').toUpperCase()));
  return {
    openCount: open.length,
    dueDate: open.filter(t => t.due_date).map(t => String(t.due_date).slice(0, 10)).sort().at(-1) || '',
  };
};

export const openBalance = (total: number, paid: number): number => Math.max(0, money(total - paid));

/** Mensagem quando o total novo fica abaixo do que o cliente já pagou; null quando está certo. */
export const belowPaidProblem = (total: number, paid: number): string | null =>
  money(total) < money(paid)
    ? `O total da venda (R$ ${formatCurrency(money(total))}) não pode ficar menor que o valor já pago (R$ ${formatCurrency(money(paid))}).`
    : null;

// --- Estoque disponível na edição ---

interface StockLine {
  id?: string;
  productId?: string;
  variantId?: string | null;
  category?: string;
  serviceType?: string;
  byOrder?: boolean;
}

/** Item que baixa estoque: tem produto e não é serviço, produção interna nem encomenda. */
const usesStock = (i: StockLine) => !!i.productId && !i.byOrder && i.category !== 'Serviços' && i.serviceType !== 'INTERNAL';
const sameStock = (a: StockLine, b: StockLine) => a.productId === b.productId && (a.variantId || '') === (b.variantId || '');

/** Quantidade do produto (ou da variação) que a venda já tirou do estoque. */
export const quantityInSale = (line: StockLine, original: SaleItem[]): number =>
  original.filter(i => usesStock(i) && sameStock(i, line)).reduce((acc, i) => acc + (Number(i.quantity) || 0), 0);

/**
 * Máximo da linha na edição: estoque + o que a venda já tem, menos o que as outras linhas do carrinho usam.
 * null = sem limite (avulso, serviço, encomenda ou produto sem estoque que ainda não estava na venda).
 */
export const editQuantityLimit = (
  line: StockLine,
  cart: (StockLine & { cartQty: number })[],
  original: SaleItem[],
  products: Product[],
): number | null => {
  if (!usesStock(line)) return null;
  const product = products.find(p => p.id === line.productId);
  if (!product) return null;
  const stock = Math.max(0, Number(line.variantId ? product.variants?.find(v => v.id === line.variantId)?.quantity : product.quantity) || 0);
  const available = stock + quantityInSale(line, original);
  if (available <= 0) return null;
  const others = cart.filter(i => i.id !== line.id && usesStock(i) && sameStock(i, line)).reduce((acc, i) => acc + i.cartQty, 0);
  return Math.max(0, available - others);
};

/** Diminuir é sempre permitido (mínimo 1); aumentar para no limite, sem reduzir o que já estava na linha. */
export const nextEditQuantity = (quantity: number, delta: number, limit: number | null): number => {
  const next = Math.max(1, quantity + delta);
  return limit === null || delta <= 0 ? next : Math.max(quantity, Math.min(next, limit));
};

// --- Envio e erros ---

const editItems = (items: SaleItem[]) => items.map(i => ({
  product_id: i.productId || null,
  variant_id: i.variantId || null,
  variant_name: i.variantName || null,
  product_name: i.productName || 'Item sem nome',
  description: i.description || null,
  quantity: Number(i.quantity),
  unit_price: Number(i.unitPrice) || 0,
  category: i.category || 'Geral',
  service_type: i.serviceType || null,
  service_specs: (typeof i.serviceSpecs === 'object' ? JSON.stringify(i.serviceSpecs) : i.serviceSpecs) || null,
  color: i.color || null,
  by_order: !!i.byOrder,
}));

/** Itens ou desconto mudaram? Mesma comparação do servidor: sem mudança, ele mantém o total gravado. */
export const saleValuesChanged = (original: Sale, items: SaleItem[], discount: number): boolean => {
  const values = (list: SaleItem[]) => editItems(list)
    .map(i => JSON.stringify([i.product_id ? `${i.product_id}/${i.variant_id || ''}` : `n:${i.product_name}`, i.quantity, i.unit_price, i.service_specs || '', i.by_order]))
    .sort().join();
  return Math.abs(Number(discount) - (Number(original.discount) || 0)) > 0.005 || values(items) !== values(original.items);
};

/** Prévia da venda como está (nada é gravado): devolve o já pago. Cabeçalho vazio = o servidor mantém o gravado. */
export const editPreviewPayload = (s: Sale) => ({ p_sale: s.id, p_sale_data: {}, p_items: editItems(s.items), p_expected: {}, p_dry_run: true });

export const editSalePayload = (s: Sale, dueDate: string | null) => ({
  p_sale: s.id,
  p_sale_data: {
    customer_name: s.customerName,
    customer_phone: s.customerPhone || null,
    customer_address: s.customerAddress || null,
    delivery_type: s.deliveryType,
    delivery_date: s.deliveryDate || null,
    observations: s.observations || null,
    discount: money(s.discount),
    total: money(s.total),
    // Sem valor, a chave não vai no envio e o servidor mantém a forma gravada (null gravaria vazio).
    payment_method: s.paymentMethod || undefined,
    remaining_payment_method: s.remainingPaymentMethod || undefined,
    due_date: dueDate || null,
  },
  p_items: editItems(s.items),
});

interface RpcError {
  code?: string;
  hint?: string | null;
  message?: string;
}

/** Erro do edit_sale em português claro. `code` diz à tela se ela precisa recarregar a venda. */
export const saleEditError = (error: RpcError): { code: string; message: string } => {
  const detail = (error.message || '').trim();
  const hint = (error.hint || '').trim();
  if (hint === 'SALE_CHANGED') {
    return { code: hint, message: 'Esta venda mudou ou recebeu um pagamento depois que você abriu a edição. Nada foi salvo. Os dados atuais já estão na tela: confira e refaça a alteração.' };
  }
  if (hint === 'TOTAL_BELOW_PAID') {
    return { code: hint, message: 'O novo total ficou menor que o valor já pago pelo cliente. Nada foi salvo. Ajuste os itens ou o desconto.' };
  }
  if (hint === 'NO_STOCK') {
    return { code: hint, message: `${/estoque/i.test(detail) ? detail : 'Não há estoque suficiente para a nova quantidade.'} Nada foi salvo.` };
  }
  if (hint === 'LOCKED') {
    return { code: hint, message: `Esta alteração não pode ser feita. ${detail} Nada foi salvo.`.replace(/\s+/g, ' ') };
  }
  if (error.code === '42501') {
    if (/outra loja|esta loja/i.test(detail)) return { code: 'FORBIDDEN', message: `${detail} Nada foi salvo.` };
    return { code: 'FORBIDDEN', message: 'Você não tem permissão para editar esta venda. Só o dono ou o gerente da loja pode alterar.' };
  }
  if (error.code === 'PGRST202') {
    return { code: 'UNAVAILABLE', message: 'A edição de venda ainda não foi liberada no sistema. Nada foi salvo. Tente mais tarde ou fale com o suporte.' };
  }
  // Sem código do banco, a resposta se perdeu: a alteração pode ter sido gravada.
  if (!error.code) {
    return { code: 'UNKNOWN', message: 'Não foi possível confirmar se a alteração foi salva. Confira a venda no Histórico antes de tentar de novo.' };
  }
  if (/^Escolha a variação/i.test(detail)) {
    return { code: 'FAILED', message: `${detail} Nada foi salvo. Volte aos produtos, remova o item e adicione de novo com a variação.` };
  }
  return { code: 'FAILED', message: `Não foi possível salvar a venda: ${detail || 'erro desconhecido'}` };
};
