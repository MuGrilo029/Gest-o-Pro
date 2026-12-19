import { Page } from '@playwright/test';
import { test, expect, login } from './support/fixtures';
import { assertNoHorizontalOverflow, assertTouchTargets44 } from './support/mobileAudit';

/** Abertura das telas: sem tela cheia de "carregando", com saída quando a tela não baixa, e avisos visíveis. */
const mobileOn = (page: Page) => page.addInitScript(() => localStorage.setItem('COM_STILLO_VIEW_MODE', 'mobile'));
const nav = (page: Page) => page.getByRole('navigation', { name: /navegação principal/i });

/** O arquivo da tela, no servidor de desenvolvimento e no build pronto. */
const SUPPLIERS = /pages\/Suppliers\.tsx|assets\/Suppliers-/;
const MOBILE_INVENTORY = /mobile\/MobileInventory\.tsx|assets\/MobileInventory-/;

/** Segura o arquivo da tela até liberar. */
const hold = async (page: Page, file: RegExp) => {
  let release = () => {};
  const gate = new Promise<void>(r => { release = r; });
  await page.route(file, async route => { await gate; await route.continue(); });
  return () => release();
};

test.describe('fluidez no desktop', () => {
  test('tela ainda baixando mostra esqueleto no conteúdo, e o menu continua funcionando', async ({ page }) => {
    const release = await hold(page, SUPPLIERS);
    await login(page, 'owner');
    const menu = page.getByRole('navigation');
    await menu.getByRole('button', { name: 'Fornecedores', exact: true }).click();
    await expect(page.locator('main [data-carregando]')).toBeVisible();

    await menu.getByRole('button', { name: 'Clientes', exact: true }).click();
    await expect(page.locator('main').getByRole('heading', { name: /clientes/i }).first()).toBeVisible();

    release();
    await menu.getByRole('button', { name: 'Fornecedores', exact: true }).click();
    await expect(page.locator('main').getByRole('button', { name: /novo fornecedor/i }).first()).toBeVisible();
  });

  test('tela que não baixa avisa, deixa usar o resto e abre ao tentar de novo', async ({ page }) => {
    await page.route(SUPPLIERS, r => r.abort());
    await login(page, 'owner');
    const menu = page.getByRole('navigation');
    await menu.getByRole('button', { name: 'Fornecedores', exact: true }).click();
    const aviso = page.getByRole('alert').filter({ hasText: 'Esta tela não abriu' });
    await expect(aviso).toBeVisible();

    await menu.getByRole('button', { name: 'Clientes', exact: true }).click();
    await expect(aviso).toHaveCount(0);
    await menu.getByRole('button', { name: 'Fornecedores', exact: true }).click();
    await expect(aviso).toBeVisible();

    await page.unroute(SUPPLIERS);
    await aviso.getByRole('button', { name: 'Tentar de novo' }).click();
    await expect(page.locator('main').getByRole('button', { name: /novo fornecedor/i }).first()).toBeVisible();
  });

  test('menu: o foco do teclado fica no item depois de abrir a tela', async ({ page }) => {
    await login(page, 'owner');
    const item = page.getByRole('navigation').getByRole('button', { name: 'Clientes', exact: true });
    await item.focus();
    await page.keyboard.press('Enter');
    await expect(page.locator('main').getByRole('heading', { name: /clientes/i }).first()).toBeVisible();
    await expect(item).toBeFocused();
    await expect(item).toHaveAttribute('aria-current', 'page');
  });
});

test.describe('fluidez no celular 390px', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test('avisos do sistema aparecem no celular e dá para fechar', async ({ page }) => {
    await mobileOn(page);
    await login(page, 'owner');
    await nav(page).getByRole('button', { name: 'Mais' }).click();
    await page.getByRole('button', { name: /^fornecedores$/i }).click();
    await page.getByTestId('mobile-suppliers').getByRole('button', { name: /novo/i }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel(/nome fantasia/i).fill('Fornecedor Aviso E2E');
    await dialog.getByRole('button', { name: /salvar/i }).click();

    const toast = page.locator('[data-toast="success"]').filter({ hasText: 'Fornecedor cadastrado' });
    await expect(toast).toBeVisible();
    await assertNoHorizontalOverflow(page, 'Aviso no celular');
    await assertTouchTargets44(page, 'Aviso no celular', '[data-toast]');
    await toast.getByRole('button', { name: 'Fechar aviso' }).click();
    await expect(toast).toHaveCount(0);
  });

  test('aba que não baixa não derruba o app: tenta de novo e abre', async ({ page }) => {
    await page.route(MOBILE_INVENTORY, r => r.abort());
    await mobileOn(page);
    await login(page, 'owner');
    await nav(page).getByRole('button', { name: 'Estoque' }).click();
    const aviso = page.getByRole('alert').filter({ hasText: 'Esta tela não abriu' });
    await expect(aviso).toBeVisible();
    await assertTouchTargets44(page, 'Tela que não abriu', '[role="alert"]');
    await nav(page).getByRole('button', { name: 'PDV' }).click();
    await expect(aviso).toHaveCount(0);
    await page.unroute(MOBILE_INVENTORY);
    await nav(page).getByRole('button', { name: 'Estoque' }).click();
    if (await aviso.isVisible()) await aviso.getByRole('button', { name: 'Tentar de novo' }).click();
    await expect(page.locator('main').getByRole('heading', { name: /estoque/i }).first()).toBeVisible();
  });
});
