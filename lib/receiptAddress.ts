import type { Customer, Sale } from '../types';

const digits = (value?: string) => (value || '').replace(/\D/g, '');
const norm = (value?: string) => (value || '').trim().toLowerCase();

/**
 * Endereço de entrega para impressão de comprovante/pedido.
 * 1. Usa o endereço gravado no pedido (só para entrega em domicílio).
 * 2. Se vazio, usa o endereço do cadastro do cliente, só quando o casamento for único
 *    (mesmo nome e, se houver, mesmo telefone). Sem vínculo direto de cliente no pedido,
 *    nunca chuta um cadastro parecido.
 */
export function enderecoParaImpressao(sale: Sale | null | undefined, customers: Customer[] = []): string {
  if (!sale || sale.deliveryType !== 'DELIVERY') return '';
  const gravado = (sale.customerAddress || '').trim();
  if (gravado) return gravado;

  const candidatos = customers.filter(c =>
    norm(c.name) === norm(sale.customerName) &&
    (!digits(sale.customerPhone) || !digits(c.phone) || digits(c.phone) === digits(sale.customerPhone)) &&
    (c.address || '').trim() !== '',
  );
  return candidatos.length === 1 ? candidatos[0].address!.trim() : '';
}
