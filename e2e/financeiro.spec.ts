import { test, expect, login } from './support/fixtures';

/**
 * Dashboard financeiro (aba do painel admin, só o dono). Mock: RPC admin_financeiro_dashboard com o contrato de exemplo
 * (tests/fixtures, gerado do contrato 078). Os números abaixo são os do exemplo.
 */
test.describe('dashboard financeiro (admin)', () => {
  test('dono vê a aba Financeiro com os números do contrato, avisos e sem dado de exemplo', async ({ page }) => {
    await login(page, 'admin');
    await page.getByRole('tab', { name: 'Financeiro' }).click();

    const dash = page.getByTestId('finance-dashboard');
    await expect(dash.getByText('Recebido registrado manualmente; cobrança automática não está ligada.')).toBeVisible();
    await expect(dash.getByText('Lojas de teste excluídas dos números: 0.')).toBeVisible();
    // Número vindo do contrato (MRR 4900 = R$ 49,00 no exemplo) e motivo de "sem dado" (recebido).
    await expect(dash.getByText('R$ 49,00').first()).toBeVisible();
    await expect(dash.getByText(/Nenhum pagamento registrado neste período/).first()).toBeVisible();
    await expect(dash.getByText('Base por situação', { exact: false })).toBeVisible();
    await expect(dash.getByText(/Total: 2 loja\(s\)/)).toBeVisible();
    // Definições do Produto: churn, base e o indicador Excluídas (campo da 079 ainda não existe no mock).
    await expect(dash.getByText('Pagantes que saíram no período, por encerramento ou exclusão, em % das pagantes que havia no início. Cada loja conta uma vez.')).toBeVisible();
    await expect(dash.getByText('Excluídas de pagantes', { exact: true })).toBeVisible();
    await expect(dash.getByText('Aguardando o Backend (migração 080).')).toBeVisible();
    await expect(dash.getByText('Vencidas sem renovação', { exact: true })).toBeVisible();
    await expect(dash.getByText('Suspensas', { exact: true }).first()).toBeVisible();
    await expect(dash.getByText('Aguardando o Backend (migração 081).').first()).toBeVisible();
    await expect(dash.getByText('Todas as lojas cadastradas, por situação atual.')).toBeVisible();
    await expect(dash.getByText('Excluídas', { exact: true })).toBeVisible();
    await expect(dash.getByText('Aguardando o Backend (migração 079).')).toBeVisible();
    // Dado de exemplo do desenvolvimento nunca aparece com a RPC real.
    await expect(dash.getByText(/dado de exemplo/)).toHaveCount(0);
  });
});
