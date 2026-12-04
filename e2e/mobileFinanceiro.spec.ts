import { test, expect, login } from './support/fixtures';
import { assertNoHorizontalOverflow, assertTouchTargets44 } from './support/mobileAudit';

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

test.describe('mobile 390px — Financeiro (Pagar e Receber)', () => {
  test('lista, filtra, lança despesa e dá baixa sem overflow e com alvos >= 44px', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('COM_STILLO_VIEW_MODE', 'mobile'));
    await login(page, 'owner');

    const nav = page.getByRole('navigation', { name: /navegação principal/i });
    await nav.getByRole('button', { name: 'Mais' }).click();
    await page.getByRole('button', { name: /contas a pagar/i }).click();

    const view = page.getByTestId('mobile-financial');
    await expect(view).toBeVisible();
    await assertNoHorizontalOverflow(page, 'Financeiro Pagar (lista)');
    await assertTouchTargets44(page, 'Financeiro Pagar (lista)');

    // Lança nova despesa
    await view.getByRole('button', { name: /nova despesa/i }).click();
    const dialog = page.getByRole('dialog', { name: /novo lançamento/i });
    await expect(dialog).toBeVisible();
    await assertTouchTargets44(page, 'Financeiro (modal novo)', '[role="dialog"]');

    await dialog.getByLabel(/descrição/i).fill('Frete Mobile E2E');
    await dialog.getByLabel(/valor/i).fill('120');
    await dialog.getByRole('button', { name: /salvar/i }).click();

    await expect(view.getByText('Frete Mobile E2E')).toBeVisible();

    // Dá baixa na despesa
    await view.getByRole('button', { name: /dar baixa/i }).first().click();
    const payDialog = page.getByRole('dialog', { name: /registrar pagamento/i });
    await expect(payDialog).toBeVisible();
    await assertTouchTargets44(page, 'Financeiro (modal baixa)', '[role="dialog"]');
    await payDialog.getByRole('button', { name: /confirmar baixa/i }).click();

    // Contas a Receber
    await page.getByRole('button', { name: /voltar para mais/i }).click();
    await page.getByRole('button', { name: /contas a receber/i }).click();
    await expect(view.getByRole('heading', { name: /contas a receber/i })).toBeVisible();
    await assertNoHorizontalOverflow(page, 'Financeiro Receber (lista)');
    await assertTouchTargets44(page, 'Financeiro Receber (lista)');
  });
});
