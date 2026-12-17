import { describe, expect, it } from 'vitest';
import { enderecoParaImpressao } from '../lib/receiptAddress';
import type { Customer, Sale } from '../types';

const sale = (over: Partial<Sale> = {}): Sale => ({
  id: 'sale-1', customerName: 'Maria Silva', customerPhone: '(11) 99999-0000', customerAddress: undefined,
  deliveryType: 'DELIVERY', total: 100, status: 'COMPLETED', date: '2026-12-01', items: [],
  ...over,
} as unknown as Sale);

const cliente = (over: Partial<Customer> = {}): Customer => ({
  id: 'c-1', name: 'Maria Silva', phone: '11999990000', address: 'Rua das Flores, 10', ...over,
});

describe('endereço na impressão do Histórico de pagamentos', () => {
  it('usa o endereço de entrega gravado no pedido', () => {
    expect(enderecoParaImpressao(sale({ customerAddress: 'Av. Central, 500' }), [cliente()])).toBe('Av. Central, 500');
  });

  it('sem endereço no pedido, usa o do cadastro do cliente (casamento único)', () => {
    expect(enderecoParaImpressao(sale(), [cliente()])).toBe('Rua das Flores, 10');
  });

  it('pedido de retirada nunca imprime endereço', () => {
    expect(enderecoParaImpressao(sale({ deliveryType: 'PICKUP', customerAddress: 'Av. Central, 500' }), [cliente()])).toBe('');
  });

  it('pedido antigo sem endereço e sem cadastro fica vazio (não preenche)', () => {
    expect(enderecoParaImpressao(sale(), [])).toBe('');
  });

  it('homônimo ambíguo no cadastro não é usado', () => {
    const outros = [cliente({ id: 'c-2', address: 'Outra Rua, 1', phone: '' }), cliente({ id: 'c-3', address: 'Terceira, 3', phone: '' })];
    expect(enderecoParaImpressao(sale({ customerPhone: undefined }), outros)).toBe('');
  });

  it('telefone diferente impede o uso do cadastro de outra pessoa com o mesmo nome', () => {
    expect(enderecoParaImpressao(sale(), [cliente({ phone: '21988887777' })])).toBe('');
  });

  it('nenhum dado de contato aparece no resultado além do endereço', () => {
    const r = enderecoParaImpressao(sale(), [cliente()]);
    expect(r).not.toMatch(/@/);
    expect(r).toBe('Rua das Flores, 10');
  });
});
