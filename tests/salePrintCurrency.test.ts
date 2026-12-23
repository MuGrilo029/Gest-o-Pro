import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { SalePrintTemplate } from '../components/SalePrintTemplate';

describe('recibo impresso', () => {
  it('mostra os valores no padrão brasileiro', () => {
    const sale: any = {
      id: 'abcd1234', customerName: 'Cliente', date: '2026-12-01', total: 1400, discount: 100, status: 'COMPLETED',
      paymentType: 'PARTIAL', downPayment: 1000, downPaymentMethod: 'PIX', remainingAmount: 400, remainingPaymentMethod: 'PIX',
      items: [{ productId: 'p', productName: 'Sofá', quantity: 1, unitPrice: 1500 }],
    };
    const html = renderToStaticMarkup(createElement(SalePrintTemplate, { sale, companySettings: {} as any, transactions: [] }));
    for (const v of ['R$ 1.500,00', 'R$ 100,00', 'R$ 1.400,00', 'R$ 1.000,00', 'R$ 400,00']) expect(html).toContain(v);
    expect(html).not.toMatch(/\d\.\d{2}(?!\d)/);
  });
});
