import { test, expect, login } from './support/fixtures';
import { assertNoHorizontalOverflow } from './support/mobileAudit';

/**
 * Admin da plataforma: ao entrar, abre em Assinaturas (STORE_ADMIN) mesmo que a última tela
 * salva tenha sido Configurações. Conta admin, nunca a do dono.
 */
test.describe('admin da plataforma: entrada em Assinaturas', () => {
  test('desktop: última tela SETTINGS, admin entra em STORE_ADMIN', async ({ page }) => {
    await page.addInitScript(() => {
      if (!sessionStorage.getItem('e2e-seed')) {
        localStorage.setItem('COM_STILLO_CURRENT_VIEW', 'SETTINGS');
        sessionStorage.setItem('e2e-seed', '1');
      }
    });
    await login(page, 'admin');
    await expect(page.getByTestId('admin-panel')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Configurações', exact: true })).toHaveCount(0);
    expect(await page.evaluate(() => localStorage.getItem('COM_STILLO_CURRENT_VIEW'))).toBe('STORE_ADMIN');

    // Depois de entrar, a navegação do admin é respeitada: não volta sozinho para Assinaturas.
    await page.getByRole('button', { name: 'Financeiro', exact: true }).first().click();
    await expect(page.getByTestId('admin-panel')).toBeHidden();
    expect(await page.evaluate(() => localStorage.getItem('COM_STILLO_CURRENT_VIEW'))).toBe('ADMIN_FINANCE');
  });

  test('390px: última tela SETTINGS, admin entra em Assinaturas', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.addInitScript(() => {
      if (!sessionStorage.getItem('e2e-seed')) {
        localStorage.setItem('COM_STILLO_CURRENT_VIEW', 'SETTINGS');
        localStorage.setItem('COM_STILLO_VIEW_MODE', 'mobile');
        sessionStorage.setItem('e2e-seed', '1');
      }
    });
    await login(page, 'admin');
    await expect(page.getByTestId('admin-panel')).toBeVisible();
    await assertNoHorizontalOverflow(page, 'Assinaturas (admin 390px)');
  });
});
