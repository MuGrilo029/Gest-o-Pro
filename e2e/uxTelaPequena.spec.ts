import { test, expect, login } from './support/fixtures';
import { findLowContrastText } from './support/mobileAudit';

/** Menu fechado em tela estreita, cartões de produto pelo teclado e ajustes de Configurações no celular. */
const SOFA = 'Sofá E2E 3 lugares';

test('PDV: cartão de produto entra no carrinho com Enter e Espaço', async ({ page, db }) => {
  test.skip(!db, 'só no modo mock');
  await login(page, 'owner');
  await page.locator('header').getByRole('button', { name: 'Nova venda' }).click();
  const main = page.locator('main');
  const cartao = main.getByRole('button', { name: `Adicionar ${SOFA} ao carrinho` });
  const total = main.getByText('Total', { exact: true }).locator('xpath=..');
  await cartao.press('Enter');
  await expect(total).toContainText('R$ 1.500,00');
  await cartao.press('Space');
  await expect(total).toContainText('R$ 3.000,00');
  await main.getByRole('button', { name: 'Adicionar item avulso' }).press('Enter');
  await expect(page.getByRole('heading', { name: /item avulso/i }).last()).toBeVisible();
});

test('Orçamentos: cartão pelo teclado e preços no padrão brasileiro', async ({ page, db }) => {
  test.skip(!db, 'só no modo mock');
  db!.stores[0].plan = 'avancado';
  await login(page, 'owner');
  await page.getByRole('navigation').getByRole('button', { name: 'Orçamentos', exact: true }).click();
  await page.getByRole('button', { name: `Adicionar ${SOFA} ao orçamento` }).press('Enter');
  await expect(page.getByTestId('orc-item-total')).toHaveText('R$ 1.500,00');
  await expect(page.locator('main')).not.toContainText('1500.00');
  await expect(page.getByRole('textbox', { name: 'Buscar produtos' })).toBeVisible();
});

test.describe('390px', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test('modo desktop: menu começa fechado, abre pelo botão e fecha ao escolher a tela', async ({ page }) => {
    await login(page, 'owner');
    const botao = page.getByRole('button', { name: 'Alternar Menu' });
    const clientes = page.getByRole('navigation').getByRole('button', { name: 'Clientes', exact: true });
    await expect(botao).toHaveAttribute('aria-expanded', 'false');
    await expect(clientes).toBeHidden();
    await botao.click();
    await expect(botao).toHaveAttribute('aria-expanded', 'true');
    await clientes.click();
    await expect(page.getByRole('textbox', { name: /buscar cliente/i })).toBeVisible();
    await expect(clientes).toBeHidden();
  });

  test('modo desktop: filtros do Dashboard cabem na tela', async ({ page }) => {
    await login(page, 'owner');
    for (const nome of ['Mês', 'Ano', 'Comparar com']) {
      const box = (await page.getByRole('combobox', { name: nome, exact: true }).boundingBox())!;
      expect(box.x, nome).toBeGreaterThanOrEqual(12);
      expect(box.x + box.width, nome).toBeLessThanOrEqual(378);
    }
    await page.screenshot({ path: test.info().outputPath('dashboard-390.png') });
    // Os ícones de fundo dos cartões passam da borda de propósito (cortados): mede-se a página.
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  });

  test('Configurações: nomes inteiros em Exportar e campos de senha de 44px', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('COM_STILLO_VIEW_MODE', 'mobile'));
    await login(page, 'owner');
    await page.getByRole('navigation', { name: 'Navegação Principal' }).getByRole('button', { name: 'Mais' }).click();
    await page.getByRole('button', { name: /^configurações$/i }).click();
    const view = page.getByTestId('mobile-settings');
    await view.getByRole('tab', { name: 'Exportar' }).click();
    const nome = view.getByText('Contas a Receber (Financeiro)');
    await expect(nome).toBeVisible();
    expect(await nome.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
    expect(await findLowContrastText(page, '[data-testid="mobile-settings"]')).toEqual([]);
    await page.screenshot({ path: test.info().outputPath('exportar-390.png') });
    await view.getByRole('tab', { name: 'Minha senha' }).click();
    for (const campo of await view.locator('input[type="password"]').all()) {
      expect((await campo.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    }
  });
});
