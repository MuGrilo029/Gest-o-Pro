import { test, expect, login } from './support/fixtures';

// Carrinho do orçamento: o botão + precisa aumentar a quantidade e o total acompanhar (preço x quantidade).
// Produto de teste: "Sofá E2E 3 lugares", preço 1500, estoque 5.

const SOFA = 'Sofá E2E 3 lugares';

async function abrirNovoOrcamento(page: import('@playwright/test').Page, db: any) {
  // Orçamentos é do plano Avançado.
  db.stores[0].plan = 'avancado';
  await login(page, 'owner');
  // Em 390px a barra lateral abre sobre a tela: o botão Orçamentos fica disponível do mesmo jeito.
  await page.getByRole('button', { name: /^orçamentos$/i }).first().click();
  // O PDV de orçamento novo já abre com a lista de produtos.
  await expect(page.getByText(SOFA).first()).toBeVisible();
}

test.describe('Orçamento — quantidade no carrinho (desktop)', () => {
  test('+ sobe de 1 até 3, total acompanha, e adicionar de novo pela lista soma', async ({ page, db }, testInfo) => {
    await abrirNovoOrcamento(page, db);

    // Adiciona o produto pela lista
    await page.getByText(SOFA, { exact: false }).first().click();
    const carrinho = page.getByTestId('orc-carrinho');
    await expect(carrinho.getByText(SOFA)).toBeVisible();

    // Clica + até 3 (o 3º botão de + do carrinho é o da linha do sofá)
    const mais = carrinho.getByTestId('orc-qtd-mais');
    await mais.click();
    await mais.click();
    await expect(carrinho.getByTestId('orc-qtd-valor')).toHaveText('3');
    await expect(carrinho.getByTestId('orc-item-total')).toHaveText('R$ 4500.00');
    await carrinho.screenshot({ path: testInfo.outputPath('orcamento-desktop-qtd-3.png') });

    // Adiciona o mesmo produto de novo pela lista: soma (3 + 1 = 4)
    await page.getByText(SOFA, { exact: false }).first().click();
    await expect(carrinho.getByTestId('orc-qtd-valor')).toHaveText('4');
    await expect(carrinho.getByTestId('orc-item-total')).toHaveText('R$ 6000.00');
    await testInfo.attach('orcamento-desktop-soma', {
      body: await carrinho.screenshot(),
      contentType: 'image/png',
    });
  });
});

test.describe('Orçamento — quantidade no carrinho (390px)', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test('+ sobe de 1 até 3 e o total acompanha no celular', async ({ page, db }, testInfo) => {
    await abrirNovoOrcamento(page, db);

    await page.getByText(SOFA, { exact: false }).first().click();
    const carrinho = page.getByTestId('orc-carrinho');
    await expect(carrinho.getByText(SOFA)).toBeVisible();

    const mais = carrinho.getByTestId('orc-qtd-mais');
    await mais.click();
    await mais.click();
    await expect(carrinho.getByTestId('orc-qtd-valor')).toHaveText('3');
    await expect(carrinho.getByTestId('orc-item-total')).toHaveText('R$ 4500.00');
    await testInfo.attach('orcamento-390-qtd-3', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
  });
});
