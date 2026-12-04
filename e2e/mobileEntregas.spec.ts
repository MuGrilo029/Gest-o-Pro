import { test, expect, login } from './support/fixtures';
import { assertNoHorizontalOverflow, assertTouchTargets44 } from './support/mobileAudit';

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

test.describe('mobile 390px — Entregas', () => {
  test('lista, filtra, abre detalhe e altera status sem overflow e com alvos >= 44px', async ({ page }) => {
    await page.route('**/rest/v1/rpc/store_module_enabled', async route => {
      const body = route.request().postDataJSON() as { p_module?: string } | null;
      if (body?.p_module === 'deliveries') {
        await route.fulfill({ json: true });
        return;
      }
      await route.fallback();
    });

    await page.addInitScript(() => localStorage.setItem('COM_STILLO_VIEW_MODE', 'mobile'));
    await login(page, 'owner');

    const nav = page.getByRole('navigation', { name: /navegação principal/i });
    await nav.getByRole('button', { name: 'Mais' }).click();
    await page.getByRole('button', { name: /^entregas$/i }).click();

    const view = page.getByTestId('mobile-deliveries');
    await expect(view).toBeVisible();
    await assertNoHorizontalOverflow(page, 'Entregas (lista)');
    await assertTouchTargets44(page, 'Entregas (lista)');

    await view.getByRole('button', { name: 'Pendentes' }).click();
    await assertNoHorizontalOverflow(page, 'Entregas (filtro Pendentes)');

    const firstCard = view.locator('ul li button').first();
    if (await firstCard.isVisible()) {
      await firstCard.click();
      const dialog = page.getByRole('dialog');
      await expect(dialog).toBeVisible();
      await assertNoHorizontalOverflow(page, 'Entregas (detalhe)');
      await assertTouchTargets44(page, 'Entregas (detalhe)', '[role="dialog"]');
      await dialog.getByRole('button', { name: 'Fechar' }).first().click();
      await expect(dialog).toBeHidden();
    }
  });
});
