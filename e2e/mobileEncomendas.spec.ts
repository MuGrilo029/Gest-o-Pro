import { test, expect, login } from './support/fixtures';
import { assertNoHorizontalOverflow, assertTouchTargets44 } from './support/mobileAudit';

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

test.describe('mobile 390px — Encomendas', () => {
  test('lista, filtra, cria encomenda e abre detalhe sem overflow e com alvos >= 44px', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('COM_STILLO_VIEW_MODE', 'mobile'));
    await login(page, 'owner');

    const nav = page.getByRole('navigation', { name: /navegação principal/i });
    await nav.getByRole('button', { name: 'Mais' }).click();
    await page.getByRole('button', { name: /^encomendas$/i }).click();

    const view = page.getByTestId('mobile-orders');
    await expect(view).toBeVisible();
    await assertNoHorizontalOverflow(page, 'Encomendas (lista)');
    await assertTouchTargets44(page, 'Encomendas (lista)');

    await view.getByRole('button', { name: /nova/i }).click();
    const newDialog = page.getByRole('dialog', { name: /nova encomenda/i });
    await expect(newDialog).toBeVisible();
    await assertNoHorizontalOverflow(page, 'Encomendas (nova)');
    await assertTouchTargets44(page, 'Encomendas (nova)', '[role="dialog"]');

    await newDialog.getByLabel(/cliente/i).fill('Cliente Encomenda Mobile');
    await newDialog.getByLabel(/produto/i).fill('Poltrona Sob Medida');
    await newDialog.getByRole('button', { name: /salvar encomenda/i }).click();
    await expect(newDialog).toBeHidden();

    await expect(view.getByText('Cliente Encomenda Mobile')).toBeVisible();
    await assertNoHorizontalOverflow(page, 'Encomendas (após criar)');

    await view.getByText('Cliente Encomenda Mobile').click();
    const detailDialog = page.getByRole('dialog');
    await expect(detailDialog).toBeVisible();
    await assertNoHorizontalOverflow(page, 'Encomendas (detalhe)');
    await assertTouchTargets44(page, 'Encomendas (detalhe)', '[role="dialog"]');
    await detailDialog.getByRole('button', { name: 'Fechar' }).first().click();
    await expect(detailDialog).toBeHidden();
  });
});
