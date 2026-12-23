import { test, expect, login } from './support/fixtures';
import type { Page } from '@playwright/test';

// Carrinho do orçamento. Regra do dono: a quantidade vai até o estoque disponível; produto sem
// estoque cadastrado (0) segue como encomenda e não tem limite fixo. Total = preço x quantidade.

const SOFA = 'Sofá E2E 3 lugares'; // preço 1500, estoque 5 (seed)
const MESA = 'Mesa E2E'; // preço 800, estoque 2 (seed)
const CADEIRAS = 'Conjunto Cadeira E2E'; // preço 560, estoque 12
const SOB_ENCOMENDA = 'Poltrona sob encomenda E2E'; // preço 300, sem estoque cadastrado

async function abrirNovoOrcamento(page: Page, db: any) {
  // Orçamentos é do plano Avançado.
  db.stores[0].plan = 'avancado';
  const base = db.table('products')[0];
  db.table('products').push(
    { ...base, id: '11111111-1111-4111-8111-111111111112', name: CADEIRAS, sku: 'E2E-CAD', price: 560, cost: 200, quantity: 12, category: 'Cadeiras' },
    { ...base, id: '11111111-1111-4111-8111-111111111113', name: SOB_ENCOMENDA, sku: 'E2E-POL', price: 300, cost: 100, quantity: 0, category: 'Poltronas' },
  );
  await login(page, 'owner');
  // Em 390px o menu começa fechado: abre pelo botão do topo.
  const menu = page.getByRole('button', { name: 'Alternar Menu' });
  await menu.waitFor();
  if (page.viewportSize()!.width < 768) await menu.click();
  await page.getByRole('button', { name: /^orçamentos$/i }).first().click();
  // O PDV de orçamento novo já abre com a lista de produtos.
  await expect(page.getByText(SOFA).first()).toBeVisible();
}

const linha = (page: Page, nome: string) =>
  page.getByTestId('orc-carrinho').locator('div.p-3, div[class*="rounded"]').filter({ has: page.getByTestId('orc-qtd-valor') }).filter({ hasText: nome }).last();

async function adicionar(page: Page, nome: string) {
  await page.getByText(nome, { exact: true }).first().click();
  await expect(linha(page, nome).getByTestId('orc-qtd-valor')).toBeVisible();
}

async function clicarMais(page: Page, nome: string, vezes: number) {
  const mais = page.getByRole('button', { name: `Aumentar quantidade de ${nome}` });
  for (let i = 0; i < vezes; i++) await mais.click();
}

for (const [nome, opts] of [
  ['desktop', {}],
  ['390px', { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }],
] as const) {
  test.describe(`Orçamento — quantidade no carrinho (${nome})`, () => {
    test.use(opts as any);

    test('conjunto de 12 cadeiras chega a 12 (R$ 560 x 12) e para no estoque com aviso', async ({ page, db }, testInfo) => {
      await abrirNovoOrcamento(page, db);
      await adicionar(page, CADEIRAS);
      const item = linha(page, CADEIRAS);
      await clicarMais(page, CADEIRAS, 11);
      await expect(item.getByTestId('orc-qtd-valor')).toHaveText('12');
      await expect(item.getByTestId('orc-item-total')).toHaveText('R$ 6.720,00');
      await expect(item.getByTestId('orc-aviso-estoque')).toContainText('12');
      await page.getByTestId('orc-carrinho').screenshot({ path: testInfo.outputPath(`orcamento-12-${nome}.png`) });

      // Mais um clique não passa do estoque
      await clicarMais(page, CADEIRAS, 1);
      await expect(item.getByTestId('orc-qtd-valor')).toHaveText('12');
    });

    test('produto sem controle de estoque passa de 3 sem limite', async ({ page, db }) => {
      await abrirNovoOrcamento(page, db);
      await adicionar(page, SOB_ENCOMENDA);
      const item = linha(page, SOB_ENCOMENDA);
      await clicarMais(page, SOB_ENCOMENDA, 7);
      await expect(item.getByTestId('orc-qtd-valor')).toHaveText('8');
      await expect(item.getByTestId('orc-item-total')).toHaveText('R$ 2.400,00');
      await expect(item.getByTestId('orc-aviso-estoque')).toHaveCount(0);
    });

    test('estoque menor que o pedido trava no estoque e avisa (+ e adicionar pela lista)', async ({ page, db }) => {
      await abrirNovoOrcamento(page, db);
      await adicionar(page, MESA);
      const item = linha(page, MESA);
      await clicarMais(page, MESA, 3); // pede 4, estoque 2
      await expect(item.getByTestId('orc-qtd-valor')).toHaveText('2');
      await expect(item.getByTestId('orc-item-total')).toHaveText('R$ 1.600,00');
      await expect(item.getByTestId('orc-aviso-estoque')).toContainText('2');
      // Adicionar de novo pela lista também respeita o estoque
      await page.getByText(MESA, { exact: true }).first().click();
      await expect(item.getByTestId('orc-qtd-valor')).toHaveText('2');
    });

    test('adicionar o mesmo produto de novo pela lista soma', async ({ page, db }) => {
      await abrirNovoOrcamento(page, db);
      await adicionar(page, SOFA);
      const item = linha(page, SOFA);
      await clicarMais(page, SOFA, 2);
      await expect(item.getByTestId('orc-qtd-valor')).toHaveText('3');
      await page.getByText(SOFA, { exact: true }).first().click();
      await expect(item.getByTestId('orc-qtd-valor')).toHaveText('4');
      await expect(item.getByTestId('orc-item-total')).toHaveText('R$ 6.000,00');
    });
  });
}
