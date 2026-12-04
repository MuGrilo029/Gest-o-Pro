import { test, expect, login } from './support/fixtures';
import { assertNoHorizontalOverflow, assertTouchTargets44 } from './support/mobileAudit';
import { accounts } from './support/env';

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

test.describe('mobile 390px — vendedor não vê Financeiro (decisão 68)', () => {
  test.skip(!accounts().seller, 'Conta de vendedor de teste não configurada (E2E_SELLER_EMAIL/PASSWORD).');

  test('menu Mais do vendedor não lista Contas a pagar, Contas a receber nem Boletos', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('COM_STILLO_VIEW_MODE', 'mobile'));
    await login(page, 'seller');

    const nav = page.getByRole('navigation', { name: /navegação principal/i });
    await expect(nav).toBeVisible();
    await nav.getByRole('button', { name: 'Mais' }).click();

    await expect(page.getByRole('heading', { name: 'Mais' })).toBeVisible();
    await expect(page.getByRole('button', { name: /^clientes$/i })).toBeVisible();
    await expect(page.getByRole('button', { name: /^contas a pagar$/i })).toHaveCount(0);
    await expect(page.getByRole('button', { name: /^contas a receber$/i })).toHaveCount(0);
    await expect(page.getByRole('button', { name: /^boletos$/i })).toHaveCount(0);

    await assertNoHorizontalOverflow(page, 'Menu Mais (vendedor)');
    await assertTouchTargets44(page, 'Menu Mais (vendedor)', 'main');
  });
  test('perfil mostra o papel real do vendedor (não ADMIN)', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('COM_STILLO_VIEW_MODE', 'mobile'));
    await login(page, 'seller');

    await page.getByRole('button', { name: /menu de perfil do usuário/i }).click();
    const dialog = page.getByRole('dialog', { name: /perfil do usuário/i });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByText('Vendedor', { exact: true })).toBeVisible();
    await expect(dialog.getByText('ADMIN', { exact: true })).toHaveCount(0);
  });
});
