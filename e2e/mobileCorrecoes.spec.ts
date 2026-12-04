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
});
