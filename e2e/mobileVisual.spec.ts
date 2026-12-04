import { test, expect, login } from './support/fixtures';
import { assertNoHorizontalOverflow, assertTouchTargets44, assertNoHiddenHorizontalScroll, findLowContrastText } from './support/mobileAudit';

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

/** Padrão visual 390px (SeniorDev, 04/12): escuro, sem texto invisível, filtros visíveis, alvo >= 44px. */
const checkVisual = async (page: import('@playwright/test').Page, label: string, scope = 'main') => {
  await assertNoHorizontalOverflow(page, label);
  await assertTouchTargets44(page, label, scope);
  await assertNoHiddenHorizontalScroll(page, label);
  expect(await findLowContrastText(page, scope), `Texto com contraste baixo em ${label}`).toEqual([]);
};

const openMais = async (page: import('@playwright/test').Page, item: RegExp) => {
  const nav = page.getByRole('navigation', { name: /navegação principal/i });
  await nav.getByRole('button', { name: 'Mais' }).click();
  await page.getByRole('button', { name: item }).click();
};

test.describe('mobile 390px — padrão visual', () => {
  test('Orçamentos: fundo escuro, título legível, filtros quebram em linha, estado vazio compacto', async ({ page, db }) => {
    db!.stores[0].plan = 'avancado';
    await page.addInitScript(() => localStorage.setItem('COM_STILLO_VIEW_MODE', 'mobile'));
    await login(page, 'owner');
    await openMais(page, /^orçamentos$/i);

    const view = page.getByTestId('mobile-quotes');
    await expect(view).toBeVisible();
    await expect(view.getByRole('heading', { name: 'Orçamentos' })).toBeVisible();
    for (const f of ['Todos', 'Rascunho', 'Enviado', 'Aprovado', 'Recusado']) {
      await expect(view.getByRole('button', { name: f, exact: true })).toBeVisible();
    }
    await checkVisual(page, 'Orçamentos');
  });
  test('PDV: fundo escuro, categorias quebram em linha, botão desabilitado legível (390px)', async ({ page, db }) => {
    await page.addInitScript(() => localStorage.setItem('COM_STILLO_VIEW_MODE', 'mobile'));
    await login(page, 'owner');
    const nav = page.getByRole('navigation', { name: /navegação principal/i });
    await nav.getByRole('button', { name: 'PDV', exact: true }).click();
    await expect(page.getByRole('button', { name: /finalizar venda/i })).toBeVisible();
    await checkVisual(page, 'PDV');

  });
  test('visual 390: Histórico', async ({ page, db }) => {
    await page.addInitScript(() => localStorage.setItem('COM_STILLO_VIEW_MODE', 'mobile'));
    db!.stores[0].plan = 'avancado';
    await login(page, 'owner');
    await page.getByRole('navigation', { name: /navegação principal/i }).getByRole('button', { name: 'Histórico', exact: true }).click();
    await checkVisual(page, 'Histórico');

  });
  test('visual 390: Estoque', async ({ page, db }) => {
    await page.addInitScript(() => localStorage.setItem('COM_STILLO_VIEW_MODE', 'mobile'));
    db!.stores[0].plan = 'avancado';
    await login(page, 'owner');
    await page.getByRole('navigation', { name: /navegação principal/i }).getByRole('button', { name: 'Estoque', exact: true }).click();
    await checkVisual(page, 'Estoque');

  });
  test('visual 390: Início', async ({ page, db }) => {
    await page.addInitScript(() => localStorage.setItem('COM_STILLO_VIEW_MODE', 'mobile'));
    db!.stores[0].plan = 'avancado';
    await login(page, 'owner');
    await page.getByRole('navigation', { name: /navegação principal/i }).getByRole('button', { name: 'Início', exact: true }).click();
    await checkVisual(page, 'Início');

  });
  test('visual 390: Clientes', async ({ page, db }) => {
    await page.addInitScript(() => localStorage.setItem('COM_STILLO_VIEW_MODE', 'mobile'));
    db!.stores[0].plan = 'avancado';
    await login(page, 'owner');
    await openMais(page, /^clientes$/i);
    await checkVisual(page, 'Clientes');

  });
  test('visual 390: Financeiro pagar e receber', async ({ page, db }) => {
    await page.addInitScript(() => localStorage.setItem('COM_STILLO_VIEW_MODE', 'mobile'));
    db!.stores[0].plan = 'avancado';
    await login(page, 'owner');
    await openMais(page, /^contas a pagar$/i);
    await expect(page.getByTestId('mobile-financial')).toBeVisible();
    await checkVisual(page, 'Financeiro (pagar)');
    await page.getByRole('navigation', { name: /navegação principal/i }).getByRole('button', { name: 'Mais' }).click();
    await page.getByRole('button', { name: /voltar para mais/i }).click();
    await openMais(page, /^contas a receber$/i);
    await checkVisual(page, 'Financeiro-receber');

  });
  test('visual 390: Boletos', async ({ page, db }) => {
    await page.addInitScript(() => localStorage.setItem('COM_STILLO_VIEW_MODE', 'mobile'));
    db!.stores[0].plan = 'avancado';
    await login(page, 'owner');
    await openMais(page, /^boletos$/i);
    await checkVisual(page, 'Boletos');

  });
  test('visual 390: Entregas', async ({ page, db }) => {
    await page.addInitScript(() => localStorage.setItem('COM_STILLO_VIEW_MODE', 'mobile'));
    db!.stores[0].plan = 'avancado';
    await login(page, 'owner');
    await openMais(page, /^entregas$/i);
    await checkVisual(page, 'Entregas');

  });
  test('visual 390: Encomendas', async ({ page, db }) => {
    await page.addInitScript(() => localStorage.setItem('COM_STILLO_VIEW_MODE', 'mobile'));
    db!.stores[0].plan = 'avancado';
    await login(page, 'owner');
    await openMais(page, /^encomendas$/i);
    await checkVisual(page, 'Encomendas');

  });
  test('visual 390: Fornecedores', async ({ page, db }) => {
    await page.addInitScript(() => localStorage.setItem('COM_STILLO_VIEW_MODE', 'mobile'));
    db!.stores[0].plan = 'avancado';
    await login(page, 'owner');
    await openMais(page, /^fornecedores$/i);
    await checkVisual(page, 'Fornecedores');

  });
  test('visual 390: Produção', async ({ page, db }) => {
    await page.addInitScript(() => localStorage.setItem('COM_STILLO_VIEW_MODE', 'mobile'));
    db!.stores[0].plan = 'avancado';
    await login(page, 'owner');
    await openMais(page, /^produção$/i);
    await checkVisual(page, 'Produção');

  });
  test('visual 390: Relatórios', async ({ page, db }) => {
    await page.addInitScript(() => localStorage.setItem('COM_STILLO_VIEW_MODE', 'mobile'));
    db!.stores[0].plan = 'avancado';
    await login(page, 'owner');
    await openMais(page, /^relatórios$/i);
    await checkVisual(page, 'Relatórios');

  });
  test('visual 390: Configurações', async ({ page, db }) => {
    await page.addInitScript(() => localStorage.setItem('COM_STILLO_VIEW_MODE', 'mobile'));
    db!.stores[0].plan = 'avancado';
    await login(page, 'owner');
    await openMais(page, /^configurações$/i);
    await checkVisual(page, 'Configurações');

  });
  test('visual 390: Mais', async ({ page, db }) => {
    await page.addInitScript(() => localStorage.setItem('COM_STILLO_VIEW_MODE', 'mobile'));
    db!.stores[0].plan = 'avancado';
    await login(page, 'owner');
    await page.getByRole('navigation', { name: /navegação principal/i }).getByRole('button', { name: 'Mais' }).click();
    await expect(page.getByRole('heading', { name: 'Mais' })).toBeVisible();
    await checkVisual(page, 'Mais');

  });
});
