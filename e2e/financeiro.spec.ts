import { test, expect, login } from './support/fixtures';

/**
 * Dashboard financeiro (aba do painel admin, só o dono). Mock: a RPC admin_finance_dashboard ainda não existe.
 */
test.describe('dashboard financeiro (admin)', () => {
  test('dono vê a aba Financeiro, o aviso fixo e o estado "aguardando o Backend"', async ({ page }) => {
    await login(page, 'admin');
    await page.getByRole('tab', { name: 'Financeiro' }).click();

    const dash = page.getByTestId('admin-panel');
    await expect(dash.getByRole('heading', { name: 'Financeiro' })).toBeVisible();
    await expect(dash.getByText('Recebido registrado manualmente; cobrança automática não está ligada.')).toBeVisible();
    await expect(dash.getByText(/aguardando o Backend/)).toBeVisible();
    await expect(dash.getByText(/dado de exemplo/)).toHaveCount(0);
  });
});
