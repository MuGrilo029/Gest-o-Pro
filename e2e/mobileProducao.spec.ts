import { test, expect, login } from './support/fixtures';
import { assertNoHorizontalOverflow, assertTouchTargets44 } from './support/mobileAudit';

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

test.describe('mobile 390px — Produção', () => {
  test('lista, filtra, cria OS e abre detalhe sem overflow e com alvos >= 44px', async ({ page }) => {
    await page.route('**/rest/v1/rpc/store_module_enabled', async route => {
      const body = route.request().postDataJSON() as { p_module?: string } | null;
      if (body?.p_module === 'production') {
        await route.fulfill({ json: true });
        return;
      }
      await route.fallback();
    });

    await page.addInitScript(() => localStorage.setItem('COM_STILLO_VIEW_MODE', 'mobile'));
    await login(page, 'owner');

    const nav = page.getByRole('navigation', { name: /navegação principal/i });
    await nav.getByRole('button', { name: 'Mais' }).click();
    await page.getByRole('button', { name: /^produção$/i }).click();

    const view = page.getByTestId('mobile-production');
    await expect(view).toBeVisible();
    await assertNoHorizontalOverflow(page, 'Produção (lista)');
    await assertTouchTargets44(page, 'Produção (lista)');

    await view.getByRole('button', { name: /nova os/i }).click();
    const newDialog = page.getByRole('dialog', { name: /nova ordem de produção/i });
    await expect(newDialog).toBeVisible();
    await assertNoHorizontalOverflow(page, 'Produção (nova OS)');
    await assertTouchTargets44(page, 'Produção (nova OS)', '[role="dialog"]');

    await newDialog.getByLabel(/cliente/i).fill('Cliente OS Mobile');
    await newDialog.getByLabel(/item \/ modelo/i).fill('Sofá Retrátil 2,20m');
    await newDialog.getByLabel(/prazo/i).fill('2026-12-20');
    await newDialog.getByRole('button', { name: /salvar os/i }).click();
    await expect(newDialog).toBeHidden();

    await expect(view.getByText('Sofá Retrátil 2,20m')).toBeVisible();
    await assertNoHorizontalOverflow(page, 'Produção (após criar)');

    await view.getByText('Sofá Retrátil 2,20m').click();
    const detailDialog = page.getByRole('dialog');
    await expect(detailDialog).toBeVisible();
    await assertTouchTargets44(page, 'Produção (detalhe)', '[role="dialog"]');
    await detailDialog.getByRole('button', { name: 'Fechar' }).first().click();
    await expect(detailDialog).toBeHidden();
  });
});
