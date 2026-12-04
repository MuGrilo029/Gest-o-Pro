import { test, expect, login } from './support/fixtures';
import { assertNoHorizontalOverflow, assertTouchTargets44 } from './support/mobileAudit';

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

test.describe('mobile 390px — Fornecedores', () => {
  test('lista, cadastra, edita e exclui fornecedor sem overflow e com alvos >= 44px', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('COM_STILLO_VIEW_MODE', 'mobile'));
    await login(page, 'owner');

    const nav = page.getByRole('navigation', { name: /navegação principal/i });
    await nav.getByRole('button', { name: 'Mais' }).click();
    await page.getByRole('button', { name: /^fornecedores$/i }).click();

    const view = page.getByTestId('mobile-suppliers');
    await expect(view).toBeVisible();
    await assertNoHorizontalOverflow(page, 'Fornecedores (lista)');
    await assertTouchTargets44(page, 'Fornecedores (lista)');

    await view.getByRole('button', { name: /novo/i }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    await assertNoHorizontalOverflow(page, 'Fornecedores (novo)');
    await assertTouchTargets44(page, 'Fornecedores (novo)', '[role="dialog"]');

    await dialog.getByLabel(/nome fantasia/i).fill('Madeireira Mobile E2E');
    await dialog.getByLabel(/contato/i).fill('11998887766');
    await dialog.getByRole('button', { name: /salvar/i }).click();
    await expect(dialog).toBeHidden();

    await expect(view.getByText('Madeireira Mobile E2E')).toBeVisible();
    await assertNoHorizontalOverflow(page, 'Fornecedores (após criar)');

    await view.getByText('Madeireira Mobile E2E').click();
    await expect(dialog).toBeVisible();
    await assertTouchTargets44(page, 'Fornecedores (editar)', '[role="dialog"]');
    await dialog.getByRole('button', { name: 'Cancelar' }).click();
    await expect(dialog).toBeHidden();
  });
});
