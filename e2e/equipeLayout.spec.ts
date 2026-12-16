import { test, expect, login } from './support/fixtures';

/**
 * Aba Equipe do painel admin: layout novo (lista + "Criar acesso" lado a lado no desktop, empilhados no celular),
 * botões com texto, confirmação antes de remover, telas liberadas em grade sem sobreposição.
 * Loja de teste "Loja E2E Móveis" (Crescimento com 3 vendedores, seed do mock). Só no modo mock.
 */
test.describe('aba Equipe (admin): layout', () => {
  const openEquipe = async (page: import('@playwright/test').Page) => {
    await login(page, 'admin');
    await page.getByTestId('admin-store-row').filter({ hasText: 'Loja E2E Móveis' }).getByRole('button', { name: /gerenciar/i }).click();
    const drawer = page.getByRole('dialog', { name: /gerenciar loja e2e móveis/i });
    await drawer.getByRole('tab', { name: 'Equipe' }).click();
    await expect(drawer.getByTestId('seller-count')).toContainText('3 de 3');
    return drawer;
  };

  test('desktop: lista e "Criar acesso" lado a lado, botões com texto, telas em 2 colunas', async ({ page }) => {
    await page.setViewportSize({ width: 1366, height: 860 });
    const drawer = await openEquipe(page);

    const list = drawer.getByText(/^Pessoas em /);
    const form = drawer.getByText('Criar acesso', { exact: true }).first();
    const listBox = await list.boundingBox();
    const formBox = await form.boundingBox();
    expect(listBox && formBox).toBeTruthy();
    // Mesma linha (topos próximos) e formulário à direita da lista.
    expect(Math.abs(listBox!.y - formBox!.y)).toBeLessThan(40);
    expect(formBox!.x).toBeGreaterThan(listBox!.x + listBox!.width - 5);

    // Botões com texto visível, sem ícone solto.
    const first = drawer.getByTestId('team-member').first();
    await expect(first.getByRole('button', { name: /^Editar / })).toContainText('Editar');
    await expect(first.getByRole('button', { name: /^Trocar senha/ })).toContainText('Trocar senha');
    await expect(first.getByRole('button', { name: /^Remover / })).toContainText('Remover');

    // Telas liberadas: duas colunas, sem caixas sobrepostas.
    const dash = await page.getByText('Dashboard', { exact: true }).first().boundingBox();
    const sales = await page.getByText('Vendas / PDV', { exact: true }).first().boundingBox();
    expect(dash && sales).toBeTruthy();
    expect(sales!.x).toBeGreaterThan(dash!.x + dash!.width - 1);

    await drawer.screenshot({ path: test.info().outputPath('equipe-desktop.png') });
  });

  test('remover pede confirmação antes de tirar a pessoa', async ({ page }) => {
    await page.setViewportSize({ width: 1366, height: 860 });
    const drawer = await openEquipe(page);
    await drawer.getByRole('button', { name: 'Remover vendedor1@e2e.test' }).click();
    const dialog = page.getByRole('alertdialog');
    await expect(dialog).toContainText(/remover .* desta loja/i);
    await dialog.getByRole('button', { name: /cancel/i }).click();
    await expect(drawer.getByTestId('seller-count')).toContainText('3 de 3');
  });

  test.describe('celular 390px', () => {
    test.use({ viewport: { width: 390, height: 844 } });

    test('lista e formulário empilhados, sem estourar a largura', async ({ page }) => {
      await login(page, 'admin');
      // O menu lateral começa aberto no celular e cobre a lista: fecho pelo botão (clique no elemento).
      await page.getByRole('button', { name: 'Alternar Menu' }).evaluate((el: HTMLElement) => el.click());
      await page.getByRole('list').getByRole('button', { name: /Loja E2E Móveis/ }).click();
      const drawer = page.getByRole('dialog', { name: /gerenciar loja e2e móveis/i });
      await drawer.getByRole('tab', { name: 'Equipe' }).click();
      await expect(drawer.getByTestId('seller-count')).toContainText('3 de 3');

      const listBox = await drawer.getByText(/^Pessoas em /).boundingBox();
      const formBox = await drawer.getByText('Criar acesso', { exact: true }).first().boundingBox();
      expect(listBox && formBox).toBeTruthy();
      expect(formBox!.y).toBeGreaterThan(listBox!.y + 20);

      const overflow = await drawer.evaluate(el => el.scrollWidth - el.clientWidth);
      expect(overflow).toBeLessThanOrEqual(1);
      // Os botões ficam dentro da tela (o Card esconde o estouro, então mede-se a posição real).
      const rights = await drawer.getByRole("button", { name: /^Remover / }).evaluateAll(els => els.map(e => e.getBoundingClientRect().right));
      expect(rights.length).toBeGreaterThan(0);
      expect(Math.max(...rights)).toBeLessThanOrEqual(390);

      await drawer.screenshot({ path: test.info().outputPath('equipe-celular-390.png') });
    });
  });
});
