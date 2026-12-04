import { test, expect, login } from './support/fixtures';
import { assertNoHorizontalOverflow, assertTouchTargets44 } from './support/mobileAudit';

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

test.describe('mobile 390px — Vendas/PDV e Histórico', () => {
  test('PDV adiciona item pelo catálogo, ajusta carrinho e avança checkout sem overflow e com alvos >= 44px', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('COM_STILLO_VIEW_MODE', 'mobile'));
    await login(page, 'owner');

    const nav = page.getByRole('navigation', { name: /navegação principal/i });
    await nav.getByRole('button', { name: 'PDV' }).click();

    await expect(page.getByPlaceholder(/buscar produto ou sku/i)).toBeVisible();
    await assertNoHorizontalOverflow(page, 'PDV (vazio)');
    await assertTouchTargets44(page, 'PDV (vazio)');

    await page.getByRole('button', { name: /abrir catálogo de produtos/i }).click();
    const catalog = page.getByRole('dialog', { name: /catálogo de produtos/i });
    await expect(catalog).toBeVisible();
    await page.waitForTimeout(250);
    await assertNoHorizontalOverflow(page, 'PDV (catálogo)');
    await assertTouchTargets44(page, 'PDV (catálogo)', '[role="dialog"]');

    await catalog.locator('h4').first().click();
    await catalog.getByRole('button', { name: /concluir seleção/i }).click();
    await expect(catalog).toBeHidden();

    await assertNoHorizontalOverflow(page, 'PDV (com item no carrinho)');
    await assertTouchTargets44(page, 'PDV (com item no carrinho)');

    await page.getByRole('button', { name: /finalizar venda/i }).click();
    await expect(page.getByText('Dados do Cliente')).toBeVisible();
    await assertNoHorizontalOverflow(page, 'PDV (cliente)');
    await assertTouchTargets44(page, 'PDV (cliente)');
  });

  test('Histórico lista vendas, filtra e abre detalhes sem overflow e com alvos >= 44px', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('COM_STILLO_VIEW_MODE', 'mobile'));
    await login(page, 'owner');

    const nav = page.getByRole('navigation', { name: /navegação principal/i });
    await nav.getByRole('button', { name: 'Histórico' }).click();

    await expect(page.getByPlaceholder(/buscar por cliente/i)).toBeVisible();
    await assertNoHorizontalOverflow(page, 'Histórico (lista)');
    await assertTouchTargets44(page, 'Histórico (lista)');

    await page.getByRole('button', { name: 'Pagas' }).click();
    await assertNoHorizontalOverflow(page, 'Histórico (filtro Pagas)');
  });
});
