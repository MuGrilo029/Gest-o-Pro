import { test, expect, login } from './support/fixtures';
import { assertNoHorizontalOverflow, assertTouchTargets44 } from './support/mobileAudit';

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

test.describe('mobile 390px — Menu Mais e Shell', () => {
  test('menu Mais, header, navegação inferior e modal de perfil sem overflow e com alvos >= 44px', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('COM_STILLO_VIEW_MODE', 'mobile'));
    await login(page, 'owner');

    const nav = page.getByRole('navigation', { name: /navegação principal/i });
    await expect(nav).toBeVisible();
    await nav.getByRole('button', { name: 'Mais' }).click();

    await expect(page.getByRole('heading', { name: 'Mais' })).toBeVisible();
    await expect(page.getByRole('button', { name: /^clientes$/i })).toBeVisible();
    await expect(page.getByRole('button', { name: /^contas a pagar$/i })).toBeVisible();
    await expect(page.getByRole('button', { name: /^contas a receber$/i })).toBeVisible();
    await expect(page.getByRole('button', { name: /^boletos$/i })).toBeVisible();
    await expect(page.getByRole('button', { name: /usar versão desktop/i })).toBeVisible();

    await assertNoHorizontalOverflow(page, 'Menu Mais');
    await assertTouchTargets44(page, 'Menu Mais + Shell', 'header, main, nav');

    await page.getByRole('button', { name: /menu de perfil do usuário/i }).click();
    const dialog = page.getByRole('dialog', { name: /perfil do usuário/i });
    await expect(dialog).toBeVisible();
    await assertNoHorizontalOverflow(page, 'Modal Perfil');
    await assertTouchTargets44(page, 'Modal Perfil', '[role="dialog"]');
    await dialog.getByRole('button', { name: 'Fechar' }).click();
    await expect(dialog).toBeHidden();
  });
});
