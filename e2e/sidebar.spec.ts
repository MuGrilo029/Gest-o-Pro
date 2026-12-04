import { test, expect, login } from './support/fixtures';

/** Seções da barra lateral: abertas por padrão; o que o usuário fecha continua fechado após recarregar. */
test.describe('barra lateral: seções', () => {
  test('abre todas por padrão e lembra o fechamento manual após recarregar', async ({ page }) => {
    await login(page, 'owner');
    const search = page.getByRole('searchbox', { name: /buscar tela no menu/i });
    await expect(search).toBeVisible();
    const nav = page.getByRole('navigation');
    const contasAPagar = nav.getByRole('button', { name: 'Contas a Pagar', exact: true });
    const vendas = nav.getByRole('button', { name: 'Vendas / PDV', exact: true });

    // Padrão: Financeiro e Comercial abertas, sem nenhuma ação do usuário.
    await expect(contasAPagar).toBeVisible();
    await expect(vendas).toBeVisible();

    // Fecha só a seção Financeiro.
    await nav.getByRole('button', { name: 'Financeiro', exact: true }).click();
    await expect(contasAPagar).toHaveCount(0);
    await expect(vendas).toBeVisible();

    // Recarrega: Financeiro continua fechada; Comercial continua aberta.
    await page.reload();
    await expect(search).toBeVisible();
    await expect(contasAPagar).toHaveCount(0);
    await expect(vendas).toBeVisible();

    // Reabre: volta a aparecer e a preferência também sobrevive ao recarregar.
    await nav.getByRole('button', { name: 'Financeiro', exact: true }).click();
    await expect(contasAPagar).toBeVisible();
    await page.reload();
    await expect(search).toBeVisible();
    await expect(contasAPagar).toBeVisible();
  });
});
