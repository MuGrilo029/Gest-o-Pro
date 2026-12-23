import { test, expect, login } from './support/fixtures';
import { assertNoHorizontalOverflow, findLowContrastPlaceholders } from './support/mobileAudit';

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

const openMais = async (page: import('@playwright/test').Page, item: RegExp) => {
  const nav = page.getByRole('navigation', { name: /navegação principal/i });
  await nav.getByRole('button', { name: 'Mais' }).click();
  await page.getByRole('button', { name: item }).click();
};

test.describe('mobile 390px — correções da revisão visual', () => {
  test('placeholders de busca com contraste >= 4,5:1 em Entregas, Encomendas, Fornecedores e no PDV', async ({ page, db }) => {
    db!.stores[0].plan = 'avancado';
    await page.addInitScript(() => localStorage.setItem('COM_STILLO_VIEW_MODE', 'mobile'));
    await login(page, 'owner');
    for (const item of [/^entregas$/i, /^encomendas$/i, /^fornecedores$/i]) {
      await openMais(page, item);
      await expect(page.getByRole('searchbox').or(page.locator('input[placeholder]')).first()).toBeVisible();
      await assertNoHorizontalOverflow(page, `placeholder ${item}`);
      expect(await findLowContrastPlaceholders(page, 'main'), `Placeholder com contraste baixo em ${item}`).toEqual([]);
      await page.getByRole('navigation', { name: /navegação principal/i }).getByRole('button', { name: 'Mais' }).click();
      await page.getByRole('button', { name: /voltar para mais/i }).click();
    }
    await page.getByRole('navigation', { name: /navegação principal/i }).getByRole('button', { name: 'PDV', exact: true }).click();
    expect(await findLowContrastPlaceholders(page, 'main')).toEqual([]);
  });

  test('salvar fornecedor mostra estado ocupado (botão desabilitado, "Salvando…") enquanto o pedido está em andamento', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('COM_STILLO_VIEW_MODE', 'mobile'));
    await login(page, 'owner');
    await openMais(page, /^fornecedores$/i);
    const view = page.getByTestId('mobile-suppliers');
    await view.getByRole('button', { name: /novo/i }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel(/nome fantasia/i).fill('Fornecedor Ocupado E2E');
    await page.route('**/rest/v1/suppliers**', async route => {
      if (route.request().method() === 'GET') return route.fallback();
      await new Promise(r => setTimeout(r, 1500));
      return route.fallback();
    });
    await dialog.getByRole('button', { name: /salvar/i }).click();
    const busy = dialog.getByRole('button', { name: 'Salvando…' });
    await expect(busy).toBeDisabled();
    await expect(dialog).toBeHidden({ timeout: 10000 });
    await assertNoHorizontalOverflow(page, 'Fornecedores (após salvar ocupado)');
  });

  test('falha ao salvar taxa de cartão mostra erro visível (Configurações > Taxas)', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('COM_STILLO_VIEW_MODE', 'mobile'));
    await login(page, 'owner');
    await openMais(page, /^configurações$/i);
    const view = page.getByTestId('mobile-settings');
    await view.getByRole('tab', { name: /^taxas$/i }).click();
    const taxa = view.getByRole('form', { name: /taxa de cartão/i });
    await taxa.getByLabel(/parcelas/i).fill('5');
    await taxa.getByLabel(/taxa \(%\)/i).fill('4.2');
    await page.route('**/rest/v1/card_fees**', route =>
      route.request().method() === 'POST'
        ? route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ message: 'falha simulada' }) })
        : route.fallback(),
    );
    await taxa.getByRole('button', { name: /salvar taxa/i }).click();
    await expect(taxa.getByRole('alert')).toHaveText(/não foi possível salvar a taxa/i);
    await assertNoHorizontalOverflow(page, 'Configurações (erro de taxa)');
  });

  test('erro de renderização em uma tela mostra o limite de erro mobile com "Tentar de novo"', async ({ page, db }) => {
    db!.stores[0].plan = 'avancado';
    db!.table('deliveries').push({ id: 'd-quebra-e2e', customer_name: null, address: 'Rua sem nome, 0', date: '2026-12-04', status: 'PENDING' });
    await page.addInitScript(() => localStorage.setItem('COM_STILLO_VIEW_MODE', 'mobile'));
    await login(page, 'owner');
    const nav = page.getByRole('navigation', { name: /navegação principal/i });
    await nav.getByRole('button', { name: 'Mais' }).click();
    await page.getByRole('button', { name: /^entregas$/i }).click();
    await page.getByPlaceholder(/buscar/i).first().fill('a');
    // Só o conteúdo da tela é trocado pelo aviso: o menu de baixo e o "Voltar" continuam funcionando.
    const boundary = page.getByRole('alert').filter({ hasText: 'Esta tela não abriu.' });
    await expect(boundary).toBeVisible();
    await expect(nav).toBeVisible();
    await expect(page.getByRole('button', { name: 'Voltar para Mais' })).toBeVisible();
    await expect(boundary.getByRole('button', { name: 'Tentar de novo' })).toBeVisible();
    await assertNoHorizontalOverflow(page, 'limite de erro mobile');
  });

  test('falha ao trocar de loja no menu Mais mostra erro visível', async ({ page, db }) => {
    const dono = db!.members.find(m => m.storeId === db!.stores[0].id && m.role === 'OWNER')!;
    db!.members.push({ ...dono, storeId: 'loja-2-e2e' });
    db!.stores.push({ id: 'loja-2-e2e', name: 'Outra Loja E2E', status: 'active', plan: 'inicio', ownerEmail: 'o@e2e.test', endsAt: null, createdAt: new Date().toISOString() });
    await page.addInitScript(() => localStorage.setItem('COM_STILLO_VIEW_MODE', 'mobile'));
    await login(page, 'owner');
    await page.getByRole('navigation', { name: /navegação principal/i }).getByRole('button', { name: 'Mais' }).click();
    await page.route('**/rest/v1/rpc/set_active_store**', route =>
      route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ message: 'falha simulada' }) }),
    );
    await page.getByRole('combobox').first().selectOption('loja-2-e2e');
    await expect(page.getByRole('alert')).toHaveText(/não foi possível trocar de loja/i);
    await assertNoHorizontalOverflow(page, 'Mais (erro ao trocar loja)');
  });

  test('mobile 390: "Minha senha" é a última aba, fora de Empresa', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('COM_STILLO_VIEW_MODE', 'mobile'));
    await login(page, 'owner');
    await openMais(page, /^configurações$/i);
    const view = page.getByTestId('mobile-settings');
    const tabs = view.getByRole('tab');
    await expect(tabs.last()).toHaveText(/minha senha/i);
    await expect(view.getByLabel(/nova senha/i)).toHaveCount(0);
    await tabs.last().click();
    await expect(view.getByLabel(/nova senha/i).first()).toBeVisible();
    await assertNoHorizontalOverflow(page, 'Configurações (Minha senha)');
  });
});
