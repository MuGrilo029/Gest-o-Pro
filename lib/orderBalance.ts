import { Delivery, ProductionOrder, Sale, Transaction } from '../types';
import { formatCurrency } from './utils';

/** Saldo da OS sem venda vinculada (total menos sinal). Com venda, o saldo é o da venda. */
export const manualOrderBalance = (order?: ProductionOrder): number =>
  !order || order.saleId ? 0 : Math.max(0, (order.totalValue || 0) - (order.downPayment || 0));

/** Saldo em aberto da entrega: da venda ligada (total menos pagamentos concluídos) ou, sem venda, da OS manual. */
export const deliveryBalance = (
  delivery: Delivery,
  sales: Sale[],
  transactions: Transaction[],
  productionOrders: ProductionOrder[]
): number => {
  if (!delivery.saleId) {
    return delivery.productionOrderId ? manualOrderBalance(productionOrders.find(o => o.id === delivery.productionOrderId)) : 0;
  }
  const sale = sales.find(s => s.id === delivery.saleId);
  if (!sale) return 0;
  const paid = transactions
    .filter(t => t.type === 'INCOME' && t.status === 'PAID' && t.saleId === sale.id)
    .reduce((acc, t) => acc + t.amount, 0);
  return Math.max(0, sale.total - paid);
};

/** Aviso ao concluir OS manual com saldo. Só informa: a conclusão não é bloqueada. */
export const completedOrderNotice = (order: ProductionOrder): string | null => {
  const balance = manualOrderBalance(order);
  return balance > 0
    ? `Produção concluída com saldo em aberto de R$ ${formatCurrency(balance)}. Confirme o recebimento antes de entregar.`
    : null;
};
