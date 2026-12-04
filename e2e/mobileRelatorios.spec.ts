import { randomUUID } from 'node:crypto';
import { test, expect, login } from './support/fixtures';
import { assertNoHorizontalOverflow, assertTouchTargets44 } from './support/mobileAudit';

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

test.describe('mobile 390px — Relatórios (seis abas)', () => {
  test('DRE, vendas, estoque, despesas, clientes e boletos com as regras do desktop, sem overflow e com alvos >= 44px', async ({ page, db }) => {
    // Relatórios é do plano Avançado (módulo reports).
    db!.stores[0].plan = 'avancado';
    const now = new Date().toISOString();
    const saleId = randomUUID();
    db!.table('sales').push(
      { id: saleId, date: now, total: 200, discount: 0, status: 'COMPLETED', payment_method: 'CASH', payment_type: 'FULL', customer_name: 'Cliente Relatório', delivery_type: 'PICKUP', remaining_status: 'PAID',
        sale_items: [{ id: randomUUID(), sale_id: saleId, product_name: 'Sofá Relatório', quantity: 2, unit_price: 100, total: 200 }] },
      { id: randomUUID(), date: now, total: 999, discount: 0, status: 'CANCELLED', payment_method: 'CASH', payment_type: 'FULL', customer_name: 'Venda cancelada', delivery_type: 'PICKUP', remaining_status: 'PAID', sale_items: [] },
    );
    db!.table('transactions').push(
      { id: randomUUID(), type: 'INCOME', status: 'PAID', amount: 200, date: now, due_date: now, description: 'Recebimento', category: 'Vendas' },
      { id: randomUUID(), type: 'EXPENSE', status: 'PAID', amount: 50, date: now, due_date: now, description: 'Frete', category: 'Logística' },
      { id: randomUUID(), type: 'EXPENSE', status: 'PENDING', amount: 80, date: now, due_date: now, description: 'Boleto fornecedor', category: 'Fornecedores', has_boleto: true },
    );

    await page.addInitScript(() => localStorage.setItem('COM_STILLO_VIEW_MODE', 'mobile'));
    await login(page, 'owner');

    const nav = page.getByRole('navigation', { name: /navegação principal/i });
    await nav.getByRole('button', { name: 'Mais' }).click();
    await page.getByRole('button', { name: /^relatórios$/i }).click();

    const view = page.getByTestId('mobile-reports');
    await expect(view).toBeVisible();

    // DRE (aba inicial): receita 200, operacional 50 (Frete), resultado 150; a cancelada não entra
    const dre = view.getByRole('group', { name: 'DRE' });
    await expect(dre.getByText(/200,00/).first()).toBeVisible();
    await expect(dre.getByText(/150,00/)).toBeVisible();
    await assertNoHorizontalOverflow(page, 'Relatórios (DRE)');
    await assertTouchTargets44(page, 'Relatórios (DRE)', '[data-testid="mobile-reports"]');

    await view.getByRole('tab', { name: 'Vendas' }).click();
    await expect(view.getByText('Sofá Relatório')).toBeVisible();
    await expect(view.getByText(/999,00/)).toHaveCount(0);

    await view.getByRole('tab', { name: 'Despesas' }).click();
    await expect(view.getByText('Sem grupo')).toBeVisible();
    await expect(view.getByText(/80,00/).first()).toBeVisible();

    await view.getByRole('tab', { name: 'Estoque' }).click();
    await expect(view.getByText(/valor em estoque/i)).toBeVisible();

    await view.getByRole('tab', { name: 'Clientes' }).click();
    await expect(view.getByText('Cliente Relatório')).toBeVisible();

    await view.getByRole('tab', { name: 'Boletos' }).click();
    await expect(view.getByText('Boleto fornecedor')).toBeVisible();
    await assertNoHorizontalOverflow(page, 'Relatórios (boletos)');
    await assertTouchTargets44(page, 'Relatórios (boletos)', '[data-testid="mobile-reports"]');

    await view.getByRole('button', { name: /^ano$/i }).click();
    await expect(view.getByRole('button', { name: /^ano$/i })).toHaveAttribute('aria-pressed', 'true');
  });
});
