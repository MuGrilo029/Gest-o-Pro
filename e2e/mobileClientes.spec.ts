import { test, expect, login } from './support/fixtures';
import { assertNoHorizontalOverflow, assertTouchTargets44 } from './support/mobileAudit';

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

test.describe('mobile 390px — Clientes', () => {
  test('lista, busca, cadastra, edita e exclui cliente sem overflow e com alvos >= 44px', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('COM_STILLO_VIEW_MODE', 'mobile'));
    await login(page, 'owner');

    const nav = page.getByRole('navigation', { name: /navegação principal/i });
    await nav.getByRole('button', { name: 'Mais' }).click();
    await page.getByRole('button', { name: /^clientes$/i }).click();

    const view = page.getByTestId('mobile-customers');
    await expect(view).toBeVisible();
    await assertNoHorizontalOverflow(page, 'Clientes (lista)');
    await assertTouchTargets44(page, 'Clientes (lista)');

    // Cadastra novo cliente
    await view.getByRole('button', { name: /novo cliente/i }).click();
    const dialog = page.getByRole('dialog', { name: /cadastrar novo cliente/i });
    await expect(dialog).toBeVisible();
    await assertNoHorizontalOverflow(page, 'Clientes (modal novo)');
    await assertTouchTargets44(page, 'Clientes (modal novo)', '[role="dialog"]');

    await dialog.getByLabel(/nome completo/i).fill('Maria Mobile E2E');
    await dialog.getByLabel(/telefone/i).fill('11999998888');
    await dialog.getByRole('button', { name: /salvar cliente/i }).click();

    await expect(view.getByText('Maria Mobile E2E')).toBeVisible();

    // Busca sem resultado -> estado vazio
    const search = view.getByLabel(/buscar cliente/i);
    await search.fill('Inexistente XYZ');
    await expect(view.getByText('Nenhum cliente encontrado')).toBeVisible();
    await view.getByRole('button', { name: /limpar busca/i }).last().click();

    // Abre detalhe, edita e exclui
    await view.getByRole('button', { name: /Maria Mobile E2E/i }).click();
    const editDialog = page.getByRole('dialog', { name: /editar cliente/i });
    await expect(editDialog).toBeVisible();
    await assertTouchTargets44(page, 'Clientes (modal editar)', '[role="dialog"]');

    await editDialog.getByRole('button', { name: /excluir/i }).click();
    await page.getByRole('dialog', { name: /confirmar exclusão/i }).getByRole('button', { name: /confirmar exclusão/i }).click();
    await expect(view.getByText('Maria Mobile E2E')).toHaveCount(0);
  });
});
