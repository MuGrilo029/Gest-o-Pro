import { test, expect, login } from './support/fixtures';
import { assertNoHorizontalOverflow, assertTouchTargets44 } from './support/mobileAudit';

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

test.describe('mobile 390px — Estoque', () => {
  test('lista, filtra, busca e ajusta estoque de produto sem overflow e com alvos >= 44px', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('COM_STILLO_VIEW_MODE', 'mobile'));
    await login(page, 'owner');

    const nav = page.getByRole('navigation', { name: /navegação principal/i });
    await nav.getByRole('button', { name: 'Estoque' }).click();

    await expect(page.getByRole('heading', { name: 'Estoque' })).toBeVisible();
    await expect(page.getByText('Total em Estoque')).toBeVisible();
    await assertNoHorizontalOverflow(page, 'Estoque (lista)');
    await assertTouchTargets44(page, 'Estoque (lista)');

    await page.getByPlaceholder(/buscar produto/i).fill('Sofá');
    await assertNoHorizontalOverflow(page, 'Estoque (busca)');
    await assertTouchTargets44(page, 'Estoque (busca)');

    const productCard = page.locator('h4', { hasText: /sofá/i }).first();
    if (await productCard.isVisible()) {
      await productCard.click();
      const dialog = page.getByRole('dialog');
      await expect(dialog).toBeVisible();
      await page.waitForTimeout(250);
      await assertNoHorizontalOverflow(page, 'Estoque (modal ajuste)');
      await assertTouchTargets44(page, 'Estoque (modal ajuste)', '[role="dialog"]');
      await dialog.getByRole('button', { name: 'Fechar' }).click();
      await expect(dialog).toBeHidden();
    }
  });
});
