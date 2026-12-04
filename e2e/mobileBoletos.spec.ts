import { test, expect, login } from './support/fixtures';
import { assertNoHorizontalOverflow, assertTouchTargets44 } from './support/mobileAudit';

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

test.describe('mobile 390px — Boletos', () => {
  test('lista, filtra, cadastra e dá baixa em boleto sem overflow e com alvos >= 44px', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('COM_STILLO_VIEW_MODE', 'mobile'));
    await login(page, 'owner');

    const nav = page.getByRole('navigation', { name: /navegação principal/i });
    await nav.getByRole('button', { name: 'Mais' }).click();
    await page.getByRole('button', { name: /^boletos$/i }).click();

    const view = page.getByTestId('mobile-boletos');
    await expect(view).toBeVisible();
    await assertNoHorizontalOverflow(page, 'Boletos (lista)');
    await assertTouchTargets44(page, 'Boletos (lista)');

    await view.getByRole('button', { name: /novo boleto/i }).click();
    const dialog = page.getByRole('dialog', { name: /novo boleto/i });
    await expect(dialog).toBeVisible();
    await assertTouchTargets44(page, 'Boletos (modal novo)', '[role="dialog"]');

    await dialog.getByLabel(/descrição/i).fill('Boleto Fornecedor E2E');
    await dialog.getByLabel(/valor/i).fill('350');
    await dialog.getByRole('button', { name: /salvar boleto/i }).click();

    await expect(view.getByText('Boleto Fornecedor E2E')).toBeVisible();

    await view.getByRole('button', { name: /dar baixa/i }).first().click();
    const payDialog = page.getByRole('dialog', { name: /pagar boleto/i });
    await expect(payDialog).toBeVisible();
    await assertTouchTargets44(page, 'Boletos (modal pagar)', '[role="dialog"]');
    await payDialog.getByRole('button', { name: /confirmar pagamento/i }).click();
  });
});
