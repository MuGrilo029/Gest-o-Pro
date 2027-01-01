import { Page } from '@playwright/test';
import { test, expect, login } from './support/fixtures';

/**
 * Cor da marca e Notificações no dispositivo só aparecem quando a loja tem o módulo efetivo
 * (store_module_enabled). Cor da marca é da loja: o vendedor vê a cor da loja. Só contas do mock.
 */
const goTo = async (page: Page, screen: string) => {
  const s = page.getByRole('searchbox', { name: /buscar tela no menu/i });
  await s.fill(screen);
  await s.press('Enter');
};
const mobileOn = (page: Page) => page.addInitScript(() => localStorage.setItem('COM_STILLO_VIEW_MODE', 'mobile'));

test.describe('módulos de marca e push nas Configurações', () => {
  test('(a) loja sem brand/push: não mostra Cor da marca nem Notificações (desktop)', async ({ page, db }) => {
    db!.stores[0].plan = 'crescimento';
    await login(page, 'owner');
    await expect(page.getByRole('searchbox', { name: /buscar tela no menu/i })).toBeVisible();
    await goTo(page, 'Configurações');
    await expect(page.getByText('Dados da Empresa')).toBeVisible();
    await expect(page.getByText('Cor da marca da loja')).toHaveCount(0);
    await expect(page.getByText(/notificações no dispositivo/i)).toHaveCount(0);
  });

  test('(a) loja sem brand/push: 390px não mostra as duas opções', async ({ page, db }) => {
    db!.stores[0].plan = 'crescimento';
    await page.setViewportSize({ width: 390, height: 844 });
    await mobileOn(page);
    await login(page, 'owner');
    await page.getByRole('navigation', { name: /navegação principal/i }).getByRole('button', { name: 'Mais' }).click();
    await page.getByRole('button', { name: /^configurações$/i }).click();
    const view = page.getByTestId('mobile-settings');
    await expect(view).toBeVisible();
    await expect(view.getByText(/cor da marca/i)).toHaveCount(0);
    await expect(view.getByText(/notificações no dispositivo/i)).toHaveCount(0);
  });

  test('(b) loja com brand e push (avançado): mostra as duas opções (desktop)', async ({ page, db }) => {
    db!.stores[0].plan = 'avancado';
    await login(page, 'owner');
    await expect(page.getByRole('searchbox', { name: /buscar tela no menu/i })).toBeVisible();
    await goTo(page, 'Configurações');
    await expect(page.getByText('Cor da marca da loja')).toBeVisible();
    await expect(page.getByText(/notificações no dispositivo/i)).toBeVisible();
  });

  test('(c) vendedor em loja com cor definida vê a cor da loja', async ({ page, db }) => {
    db!.stores[0].plan = 'avancado';
    await page.route('**/rest/v1/rpc/store_brand_color**', route =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify('#0f766e') }),
    );
    await login(page, 'seller');
    await expect.poll(() => page.evaluate(() => document.documentElement.style.getPropertyValue('--brand-500').trim())).not.toBe('');
    const cor = await page.evaluate(() => document.documentElement.style.getPropertyValue('--brand-500').trim());
    expect(cor).toMatch(/^#|^rgb|^\d/);
  });
});
