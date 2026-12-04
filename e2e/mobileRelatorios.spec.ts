import { randomUUID } from 'node:crypto';
import { test, expect, login } from './support/fixtures';
import { assertNoHorizontalOverflow, assertTouchTargets44 } from './support/mobileAudit';

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

test.describe('mobile 390px — Relatórios (resumo)', () => {
  test('resumo do período sem vendas canceladas, mais vendidos, troca de período, sem overflow e com alvos >= 44px', async ({ page, db }) => {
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
      { id: randomUUID(), type: 'INCOME', status: 'PAID', amount: 200, date: now, description: 'Recebimento', category: 'Vendas' },
      { id: randomUUID(), type: 'EXPENSE', status: 'PAID', amount: 50, date: now, description: 'Frete', category: 'Logística' },
    );

    await page.addInitScript(() => localStorage.setItem('COM_STILLO_VIEW_MODE', 'mobile'));
    await login(page, 'owner');

    const nav = page.getByRole('navigation', { name: /navegação principal/i });
    await nav.getByRole('button', { name: 'Mais' }).click();
    await page.getByRole('button', { name: /^relatórios$/i }).click();

    const view = page.getByTestId('mobile-reports');
    await expect(view).toBeVisible();
    await expect(view.getByText('Sofá Relatório')).toBeVisible();
    await expect(view.getByText(/200,00/).first()).toBeVisible();
    await expect(view.getByText(/999,00/)).toHaveCount(0);
    await expect(view.getByText(/50,00/)).toBeVisible();
    await assertNoHorizontalOverflow(page, 'Relatórios (resumo)');
    await assertTouchTargets44(page, 'Relatórios (resumo)', '[data-testid="mobile-reports"]');

    await view.getByRole('button', { name: /^ano$/i }).click();
    await expect(view.getByRole('button', { name: /^ano$/i })).toHaveAttribute('aria-pressed', 'true');
    // A venda é de hoje, então também entra no período Ano.
    await expect(view.getByText('Sofá Relatório')).toBeVisible();
  });
});
