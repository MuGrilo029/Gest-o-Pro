import { test, expect, login } from './support/fixtures';

/**
 * Dashboard financeiro (item próprio na barra lateral do admin, só o dono). Mock: RPC admin_financeiro_dashboard com o contrato de exemplo
 * (tests/fixtures, gerado do contrato 078). Os números abaixo são os do exemplo.
 */
test.describe('dashboard financeiro (admin)', () => {
  test('dono abre Financeiro pela barra lateral com 12 KPIs, tooltips e seção complementar', async ({ page }) => {
    await login(page, 'admin');
    await expect(page.getByRole('tab', { name: 'Financeiro' })).toHaveCount(0);
    await page.locator('aside').getByRole('button', { name: 'Financeiro', exact: true }).click();

    const dash = page.getByTestId('finance-dashboard');
    await expect(dash.getByText('Recebido registrado manualmente; cobrança automática não está ligada.')).toBeVisible();
    await expect(dash.getByText(/Lojas de teste excluídas dos números: 0\./)).toBeVisible();
    // Período aparece uma única vez no cabeçalho (não repetido em cada card).
    await expect(dash.getByText(/^Período:/)).toHaveCount(1);

    // Número vindo do contrato (MRR 4900 = R$ 49,00 no exemplo) e motivo de "sem dado" (recebido).
    await expect(dash.getByText('R$ 49,00').first()).toBeVisible();
    await expect(dash.getByText(/Nenhum pagamento registrado neste período/).first()).toBeVisible();
    await expect(dash.getByText('Base por situação', { exact: false })).toBeVisible();
    await expect(dash.getByText(/2 loja\(s\)/)).toBeVisible();

    // Grid principal tem 12 cards e a seção complementar tem os demais.
    await expect(dash.getByRole('region', { name: 'Indicadores principais' }).locator('article')).toHaveCount(12);
    await expect(dash.getByRole('region', { name: 'Indicadores complementares' }).locator('article')).toHaveCount(6);

    // Textos longos ficam no tooltip (i), exibidos ao acionar o botão.
    await dash.getByRole('button', { name: 'Explicação: Churn' }).click();
    await expect(dash.getByRole('tooltip')).toContainText('Pagantes que saíram no período, por encerramento ou exclusão');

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
