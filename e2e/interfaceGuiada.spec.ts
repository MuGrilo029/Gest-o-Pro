import { Page } from '@playwright/test';
import { test, expect, login } from './support/fixtures';
import { assertNoHorizontalOverflow } from './support/mobileAudit';

/** Mesmo nome no menu e no título, telas vazias que dizem o que fazer, e venda a um clique. */
const menu = (page: Page) => page.getByRole('navigation');
const main = (page: Page) => page.locator('main');
const open = (page: Page, label: string) => menu(page).getByRole('button', { name: label, exact: true }).click();

test.describe('interface guiada no desktop', () => {
  test('o título da tela é o mesmo nome do menu', async ({ page, db }) => {
    test.skip(!db, 'só no modo mock');
    db!.stores[0].plan = 'avancado';
    await login(page, 'owner');
    for (const label of ['Dashboard', 'Relatórios', 'Contas a Pagar', 'Contas a Receber', 'Boletos', 'Histórico de Vendas',
      'Clientes', 'Estoque', 'Produção', 'Fornecedores', 'Encomendas', 'Entregas', 'Configurações', 'Equipe']) {
      await open(page, label);
      await expect(main(page).getByRole('heading', { name: label, exact: true }).first(), label).toBeVisible();
      // Só o documento: o gráfico pode estar animando a largura dentro do próprio cartão.
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `rolagem lateral em ${label}`).toBe(true);
    }
  });

  test('nova venda a um clique de qualquer tela; some dentro do PDV', async ({ page }) => {
    await login(page, 'owner');
    await open(page, 'Clientes');
    const atalho = page.locator('header').getByRole('button', { name: 'Nova venda' });
    await atalho.click();
    await expect(main(page).getByText('Carrinho vazio')).toBeVisible();
    await expect(atalho).toHaveCount(0);
  });

  test('sem permissão de vendas, o atalho não aparece', async ({ page, db }) => {
    test.skip(!db, 'só no modo mock');
    db!.members.find(m => m.email === 'vendedor1@e2e.test')!.permissions = ['DASHBOARD', 'CUSTOMERS'];
    await login(page, 'seller');
    await expect(menu(page).getByRole('button', { name: 'Clientes', exact: true })).toBeVisible();
    await expect(page.locator('header').getByRole('button', { name: 'Nova venda' })).toHaveCount(0);
  });

  test('busca sem resultado oferece limpar os filtros', async ({ page }) => {
    await login(page, 'owner');
    await open(page, 'Fornecedores');
    const busca = main(page).getByPlaceholder(/buscar por nome/i);
    await busca.fill('zzz-nao-existe');
    await expect(main(page).getByText('Nenhum fornecedor encontrado')).toBeVisible();
    await main(page).getByRole('button', { name: 'Limpar busca' }).click();
    await expect(busca).toHaveValue('');

    await open(page, 'Histórico de Vendas');
    const buscaVenda = main(page).getByPlaceholder(/buscar cliente/i);
    await buscaVenda.fill('zzz-nao-existe');
    await expect(main(page).getByText('Nenhuma venda com esses filtros')).toBeVisible();
    await main(page).getByRole('button', { name: 'Limpar filtros' }).click();
    await expect(buscaVenda).toHaveValue('');
  });

  test('filtros de Produção e Histórico de Vendas cabem inteiros na tela', async ({ page, db }) => {
    test.skip(!db, 'só no modo mock');
    db!.stores[0].plan = 'avancado';
    await login(page, 'owner');
    const cabe = async (placeholder: RegExp, minimo: number) => {
      const campo = main(page).getByPlaceholder(placeholder);
      await expect(campo).toBeVisible();
      const box = (await campo.boundingBox())!;
      expect(box.x + box.width).toBeLessThanOrEqual(page.viewportSize()!.width);
      expect(box.width).toBeGreaterThanOrEqual(minimo);
    };
    await open(page, 'Produção');
    await cabe(/filtrar por cliente, item/i, 180);
    await open(page, 'Histórico de Vendas');
    await cabe(/buscar cliente/i, 400);
  });

  test('tela vazia leva direto para a ação', async ({ page, db }) => {
    test.skip(!db, 'só no modo mock');
    db!.stores[0].plan = 'avancado';
    await login(page, 'owner');
    await open(page, 'Encomendas');
    await main(page).getByRole('button', { name: 'Criar encomenda' }).click();
    await expect(page.getByRole('dialog').or(page.getByText(/encomenda manual/i)).first()).toBeVisible();
  });
});

test.describe('interface guiada em 390px (telas do desktop reaproveitadas)', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test('modo desktop em tela pequena: atalho e telas vazias sem rolagem lateral', async ({ page, db }) => {
    test.skip(!db, 'só no modo mock');
    db!.stores[0].plan = 'avancado';
    await page.addInitScript(() => localStorage.setItem('COM_STILLO_VIEW_MODE', 'desktop'));
    await login(page, 'owner');
    await page.getByTitle('Alternar Menu').click();
    await open(page, 'Encomendas');
    await expect(main(page).getByRole('button', { name: 'Criar encomenda' })).toBeVisible();
    await assertNoHorizontalOverflow(page, 'Desktop em 390px');
  });
});
