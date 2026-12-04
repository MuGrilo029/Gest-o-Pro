import { test, expect, login } from './support/fixtures';
import { assertNoHorizontalOverflow, assertTouchTargets44 } from './support/mobileAudit';

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

test.describe('mobile 390px — Configurações (redesenho)', () => {
  test('empresa, senha própria (decisão 67), categorias, taxas, pedido e exportação, sem overflow e com alvos >= 44px', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('COM_STILLO_VIEW_MODE', 'mobile'));
    await login(page, 'owner');

    const nav = page.getByRole('navigation', { name: /navegação principal/i });
    await nav.getByRole('button', { name: 'Mais' }).click();
    await page.getByRole('button', { name: /^configurações$/i }).click();

    const view = page.getByTestId('mobile-settings');
    await expect(view).toBeVisible();
    await assertNoHorizontalOverflow(page, 'Configurações (empresa)');
    await assertTouchTargets44(page, 'Configurações (empresa)', '[data-testid="mobile-settings"]');

    // Empresa
    const empresa = view.getByRole('form', { name: /dados da empresa/i });
    await empresa.getByLabel(/nome da empresa/i).fill('Loja Mobile Teste');
    await empresa.getByRole('button', { name: /salvar alterações/i }).click();
    await expect(page.getByText(/configurações salvas com sucesso/i)).toBeVisible();
    await page.getByRole('button', { name: 'OK', exact: true }).click();
    await expect(page.getByText(/configurações salvas com sucesso/i)).toBeHidden();

    // Senha própria
    await view.getByRole('tab', { name: /^minha senha$/i }).click();
    await expect(view.getByLabel(/nova senha/i).first()).toBeVisible();
    await expect(view.getByLabel(/confirmar nova senha/i).first()).toBeVisible();
    await assertNoHorizontalOverflow(page, 'Configurações (senha)');
    await assertTouchTargets44(page, 'Configurações (senha)', '[data-testid="mobile-settings"]');

    // Categorias: cria uma de Produtos
    await view.getByRole('tab', { name: /^categorias$/i }).click();
    const novaCat = view.getByRole('form', { name: /nova categoria/i });
    await novaCat.getByLabel(/nome da nova categoria/i).fill('Categoria Mobile E2E');
    await novaCat.getByRole('button', { name: /adicionar categoria/i }).click();
    await expect(view.getByText('Categoria Mobile E2E')).toBeVisible();
    await assertNoHorizontalOverflow(page, 'Configurações (categorias)');
    await assertTouchTargets44(page, 'Configurações (categorias)', '[data-testid="mobile-settings"]');

    // Taxas de cartão: cria 2x a 3.5% e exclui
    await view.getByRole('tab', { name: /^taxas$/i }).click();
    const taxa = view.getByRole('form', { name: /taxa de cartão/i });
    await taxa.getByLabel(/parcelas/i).fill('2');
    await taxa.getByLabel(/taxa \(%\)/i).fill('3.5');
    await taxa.getByRole('button', { name: /salvar taxa/i }).click();
    await expect(view.getByText('Crédito 2x')).toBeVisible();
    await expect(view.getByText('3.5%')).toBeVisible();
    await assertNoHorizontalOverflow(page, 'Configurações (taxas)');
    await assertTouchTargets44(page, 'Configurações (taxas)', '[data-testid="mobile-settings"]');
    await view.getByRole('button', { name: /excluir taxa de crédito 2x/i }).click();
    await page.getByRole('button', { name: /^excluir$/i }).last().click();
    await expect(view.getByText('Crédito 2x')).toHaveCount(0);

    // Pedido e recibo
    await view.getByRole('tab', { name: /^pedido$/i }).click();
    await view.getByRole('radio', { name: /detalhado/i }).click();
    await expect(view.getByRole('radio', { name: /detalhado/i })).toHaveAttribute('aria-checked', 'true');
    await view.getByLabel(/mensagem no recibo/i).fill('Obrigado pela compra');
    await view.getByRole('button', { name: /salvar pedido e recibo/i }).click();
    await page.getByRole('button', { name: 'OK', exact: true }).click();
    await assertNoHorizontalOverflow(page, 'Configurações (pedido)');
    await assertTouchTargets44(page, 'Configurações (pedido)', '[data-testid="mobile-settings"]');

    // Exportar: baixa o módulo de clientes em CSV
    await view.getByRole('tab', { name: /^exportar$/i }).click();
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      view.getByRole('listitem').filter({ hasText: 'Clientes' }).getByRole('button', { name: 'CSV' }).click(),
    ]);
    expect(download.suggestedFilename()).toMatch(/^CUSTOMERS_.*\.csv$/i);
    await assertNoHorizontalOverflow(page, 'Configurações (exportar)');
    await assertTouchTargets44(page, 'Configurações (exportar)', '[data-testid="mobile-settings"]');
  });
});
