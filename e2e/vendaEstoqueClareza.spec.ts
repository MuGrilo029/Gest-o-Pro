import { Page } from '@playwright/test';
import { test, expect, login } from './support/fixtures';
import { assertNoHorizontalOverflow } from './support/mobileAudit';

/** PDV e Estoque: preço no padrão brasileiro, botões com nome e filtro que responde no texto e no teclado. */
const main = (page: Page) => page.locator('main');
const abrir = (page: Page, label: string) => page.getByRole('navigation').getByRole('button', { name: label, exact: true }).click();

test('PDV: carrinho com botões nomeados, do tamanho certo, e valores em reais', async ({ page, db }) => {
  test.skip(!db, 'só no modo mock');
  await login(page, 'owner');
  await page.locator('header').getByRole('button', { name: 'Nova venda' }).click();
  await main(page).getByRole('textbox', { name: 'Buscar produtos' }).fill('Sofá');
  await main(page).getByRole('heading', { name: 'Sofá E2E 3 lugares' }).click();

  const mais = main(page).getByRole('button', { name: 'Aumentar quantidade de Sofá E2E 3 lugares' });
  const menos = main(page).getByRole('button', { name: 'Diminuir quantidade de Sofá E2E 3 lugares' });
  const remover = main(page).getByRole('button', { name: 'Remover Sofá E2E 3 lugares do carrinho' });
  for (const botao of [mais, menos, remover]) {
    const box = (await botao.boundingBox())!;
    expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(32);
  }
  const total = main(page).getByText('Total', { exact: true }).locator('xpath=..');
  await expect(total).toContainText('R$ 1.500,00');
  await mais.click();
  await expect(total).toContainText('R$ 3.000,00');
  await menos.click();
  await expect(total).toContainText('R$ 1.500,00');
  await remover.click();
  await expect(main(page).getByText('Carrinho vazio')).toBeVisible();
});

for (const tela of ['Estoque', 'Vendas / PDV']) {
  test(`${tela}: "Apenas em estoque" filtra pelo texto e pelo teclado`, async ({ page, db }) => {
    test.skip(!db, 'só no modo mock');
    db!.table('products').find(p => p.name === 'Mesa E2E')!.quantity = 0;
    await login(page, 'owner');
    await abrir(page, tela);
    const mesa = main(page).getByText('Mesa E2E', { exact: true });
    await expect(mesa).toBeVisible();
    const filtro = main(page).getByRole('switch', { name: 'Apenas em estoque' });
    await filtro.getByText('Apenas em estoque').click();
    await expect(filtro).toHaveAttribute('aria-checked', 'true');
    await expect(mesa).toHaveCount(0);
    await filtro.press('Space');
    await expect(filtro).toHaveAttribute('aria-checked', 'false');
    await expect(mesa).toBeVisible();
  });
}

test('Estoque: tabela mostra o preço no padrão brasileiro', async ({ page }) => {
  await login(page, 'owner');
  await abrir(page, 'Estoque');
  await expect(main(page).getByRole('row', { name: /Sofá E2E 3 lugares/ })).toContainText('R$ 1.500,00');
});

test('filtros de período e buscas têm nome', async ({ page }) => {
  await login(page, 'owner');
  await expect(main(page).getByRole('combobox', { name: 'Comparar com' })).toBeVisible();
  await abrir(page, 'Histórico de Vendas');
  for (const nome of ['Mês', 'Ano', 'Status da venda']) {
    await expect(main(page).getByRole('combobox', { name: nome, exact: true })).toBeVisible();
  }
  await expect(main(page).getByRole('textbox', { name: 'Buscar venda por cliente, telefone ou ID' })).toBeVisible();
  await abrir(page, 'Clientes');
  await expect(main(page).getByRole('textbox', { name: /buscar cliente/i })).toBeVisible();
});

test.describe('390px', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test('buscas do celular têm nome', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('COM_STILLO_VIEW_MODE', 'mobile'));
    await login(page, 'owner');
    const nav = page.getByRole('navigation', { name: 'Navegação Principal' });
    for (const [aba, nome] of [['PDV', 'Buscar produto ou SKU'], ['Histórico', 'Buscar venda por cliente'], ['Estoque', 'Buscar produto, código ou SKU']]) {
      await nav.getByRole('button', { name: aba }).click();
      await expect(page.getByRole('textbox', { name: nome, exact: true })).toBeVisible();
    }
  });

  test('modo desktop em tela pequena: a lista de produtos aparece e o carrinho cabe na tela', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('COM_STILLO_CURRENT_VIEW', 'SALES'));
    await login(page, 'owner');
    // O menu começa aberto por cima da tela: fecha tocando fora dele.
    await page.getByTitle('Alternar Menu').waitFor();
    await page.touchscreen.tap(370, 500);
    await main(page).getByRole('heading', { name: 'Sofá E2E 3 lugares' }).click();
    for (const alvo of [
      main(page).getByRole('switch', { name: 'Apenas em estoque' }),
      main(page).getByRole('button', { name: 'Remover Sofá E2E 3 lugares do carrinho' }),
    ]) {
      const box = (await alvo.boundingBox())!;
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(390);
    }
    await expect(main(page).getByText('Total', { exact: true }).locator('xpath=..')).toContainText('R$ 1.500,00');
    await page.screenshot({ path: test.info().outputPath('pdv-390.png'), fullPage: true });
    await assertNoHorizontalOverflow(page, 'PDV do modo desktop em 390px');
  });
});
