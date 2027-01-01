import { test, expect, login } from './support/fixtures';
import { uuid } from './support/supabaseMock';

/**
 * Reimpressão do recibo pelo Histórico de pagamentos: pedido de entrega mostra o endereço gravado no pedido.
 * Só no modo mock.
 */
test.describe('recibo de pagamento com endereço de entrega', () => {
  test('reimprimir pelo Histórico de pagamentos mostra o endereço de entrega do pedido', async ({ page, db }) => {
    test.skip(!db, 'só no modo mock');
    const mock = db!;
    const saleId = uuid();
    // A tela abre no mês atual: a data precisa acompanhar o dia da execução.
    const hoje = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
    mock.table('sales').push({
      id: saleId, customer_name: 'Cliente Entrega E2E', customer_phone: '', customer_address: 'Rua Teste E2E, 123',
      delivery_type: 'DELIVERY', date: hoje, total: 100, discount: 0, payment_method: 'PIX', payment_type: 'FULL',
      status: 'COMPLETED', remaining_status: 'PAID', observations: '', items: [],
    });
    mock.table('transactions').push({
      id: uuid(), type: 'INCOME', status: 'PAID', amount: 100, description: 'Venda #' + saleId.slice(0, 4) + ' - Cliente Entrega E2E',
      date: hoje, sale_id: saleId, category: 'Venda', payment_method: 'PIX',
    });

    await login(page, 'owner');
    await page.locator('aside').getByRole('button', { name: 'Contas a Receber', exact: true }).first().click();
    await page.getByRole('button', { name: 'Imprimir Recibo' }).first().click();

    await expect(page.getByTestId('recibo-endereco')).toContainText('Rua Teste E2E, 123');
  });
});
