import { randomUUID } from 'node:crypto';
import { Page } from '@playwright/test';
import { test, expect, login } from './support/fixtures';
import { e2eMode } from './support/env';
import { MockDb } from './support/supabaseMock';

/** Ao entrar, cada pessoa cai direto numa tela liberada (permissão dela e módulo da loja). */
const menuItem = (page: Page, name: string) => page.getByRole('navigation').getByRole('button', { name, exact: true });
const mobileNav = (page: Page) => page.getByRole('navigation', { name: /navegação principal/i });

const sellerCan = (db: MockDb, permissions: string[]) => {
  db.members.find(m => m.email === 'vendedor1@e2e.test')!.permissions = permissions;
};
const moduleOff = (db: MockDb, module: string) => db.overrides.push({ storeId: db.stores[0].id, module, enabled: false });
const moduleOn = (db: MockDb, module: string) => db.overrides.push({ storeId: db.stores[0].id, module, enabled: true });

const addCourier = (db: MockDb) => {
  const userId = randomUUID();
  const email = 'entregador@e2e.test';
  db.users.push({ id: userId, email, password: 'x', name: 'Entregador E2E' });
  db.members.push({ storeId: db.stores[0].id, userId, email, name: 'Entregador E2E', role: 'ENTREGADOR', permissions: [] });
  return email;
};
const signIn = async (page: Page, email: string, password: string) => {
  await page.getByLabel(/e-?mail/i).first().fill(email);
  await page.getByLabel(/senha/i).first().fill(password);
  await page.getByRole('button', { name: /^entrar no sistema$/i }).click();
};

/** Anota qualquer aparição, mesmo por um instante, das telas de bloqueio. */
const watchBlocked = (page: Page) => page.addInitScript(() => {
  (window as any).__blocked = [];
  new MutationObserver(() => {
    const text = document.body?.textContent || '';
    for (const t of ['Tela indisponível', 'Nenhuma tela liberada']) if (text.includes(t)) (window as any).__blocked.push(t);
  }).observe(document, { childList: true, subtree: true, characterData: true });
});
const expectNeverBlocked = async (page: Page) => expect(await page.evaluate(() => (window as any).__blocked)).toEqual([]);

test.beforeEach(async ({ page }) => {
  test.skip(e2eMode() !== 'mock', 'Permissões e módulos são mudados no banco falso.');
  await watchBlocked(page);
});

test.describe('tela inicial no desktop', () => {
  test('vendedor com PDV e sem Dashboard cai no PDV; recarregar mantém a tela aberta', async ({ page, db }) => {
    sellerCan(db!, ['SALES', 'SALES_HISTORY', 'QUOTES', 'CUSTOMERS']);
    await login(page, 'seller');
    await expect(menuItem(page, 'Vendas / PDV')).toHaveAttribute('aria-current', 'page');
    await expect(page.getByText('Carrinho vazio')).toBeVisible();

    await page.reload();
    await expect(menuItem(page, 'Vendas / PDV')).toHaveAttribute('aria-current', 'page');

    await menuItem(page, 'Clientes').click();
    await page.reload();
    await expect(menuItem(page, 'Clientes')).toHaveAttribute('aria-current', 'page');

    // A tela salva foi desligada entre uma visita e outra: volta para a inicial.
    sellerCan(db!, ['SALES']);
    await page.reload();
    await expect(menuItem(page, 'Vendas / PDV')).toHaveAttribute('aria-current', 'page');

    // O logo também leva só a tela liberada.
    await page.locator('aside > button').first().click();
    await expect(menuItem(page, 'Vendas / PDV')).toHaveAttribute('aria-current', 'page');
    await expectNeverBlocked(page);
  });

  test('vendedor sem PDV cai na primeira liberada, pulando módulo desligado', async ({ page, db }) => {
    sellerCan(db!, ['QUOTES', 'CUSTOMERS']);
    moduleOff(db!, 'quotes');
    await login(page, 'seller');
    await expect(menuItem(page, 'Clientes')).toHaveAttribute('aria-current', 'page');
    await expect(menuItem(page, 'Orçamentos')).toHaveCount(0);
    await expectNeverBlocked(page);
  });

  test('troca de usuário no mesmo navegador não herda a última tela', async ({ page, db }) => {
    sellerCan(db!, ['SALES', 'CUSTOMERS']);
    await login(page, 'owner');
    await expect(menuItem(page, 'Dashboard')).toHaveAttribute('aria-current', 'page');
    await menuItem(page, 'Clientes').click();
    await expect(menuItem(page, 'Clientes')).toHaveAttribute('aria-current', 'page');

    await page.getByRole('button', { name: 'Sair', exact: true }).click();
    await signIn(page, 'vendedor1@e2e.test', 'x');
    await expect(menuItem(page, 'Vendas / PDV')).toHaveAttribute('aria-current', 'page');

    await page.getByRole('button', { name: 'Sair', exact: true }).click();
    await signIn(page, 'dono@e2e.test', 'senha-dono');
    await expect(menuItem(page, 'Dashboard')).toHaveAttribute('aria-current', 'page');
    await expectNeverBlocked(page);
  });

  test('permissão tirada com a tela aberta: "Voltar" leva a uma tela liberada', async ({ page, db }) => {
    sellerCan(db!, ['SALES', 'SALES_HISTORY']);
    await login(page, 'seller');
    await menuItem(page, 'Histórico de Vendas').click();
    await expect(menuItem(page, 'Histórico de Vendas')).toHaveAttribute('aria-current', 'page');

    // A sessão renovada relê as permissões sem recarregar a página.
    sellerCan(db!, ['CUSTOMERS']);
    await page.evaluate(() => {
      const key = Object.keys(localStorage).find(k => /^sb-.*-auth-token$/.test(k))!;
      const ch = new BroadcastChannel(key);
      ch.postMessage({ event: 'TOKEN_REFRESHED', session: JSON.parse(localStorage.getItem(key)!) });
      ch.close();
    });
    await expect(page.getByRole('heading', { name: 'Tela indisponível' })).toBeVisible();
    await page.getByRole('button', { name: 'Voltar', exact: true }).click();
    await expect(menuItem(page, 'Clientes')).toHaveAttribute('aria-current', 'page');
    await expect(page.getByRole('heading', { name: 'Tela indisponível' })).toHaveCount(0);
  });

  test('nenhuma tela liberada: explica, e "Verificar de novo" entra quando o dono libera', async ({ page, db }) => {
    sellerCan(db!, ['QUOTES']);
    moduleOff(db!, 'quotes');
    await login(page, 'seller');
    await expect(page.getByRole('heading', { name: 'Nenhuma tela liberada' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Sair' })).toBeVisible();

    sellerCan(db!, ['SALES']);
    await page.getByRole('button', { name: 'Verificar de novo' }).click();
    await expect(menuItem(page, 'Vendas / PDV')).toHaveAttribute('aria-current', 'page');
  });

  test('entregador cai em Entregas', async ({ page, db }) => {
    moduleOn(db!, 'deliveries');
    const email = addCourier(db!);
    await page.goto('/');
    await signIn(page, email, 'x');
    await expect(page.getByTestId('mobile-deliveries')).toBeVisible();
    await page.reload();
    await expect(page.getByTestId('mobile-deliveries')).toBeVisible();
    await expectNeverBlocked(page);
  });

  test('entregador com o módulo Entregas desligado não abre Entregas', async ({ page, db }) => {
    moduleOff(db!, 'deliveries');
    const email = addCourier(db!);
    await page.goto('/');
    await signIn(page, email, 'x');
    await expect(page.getByRole('heading', { name: 'Nenhuma tela liberada' })).toBeVisible();
    await expect(page.getByTestId('mobile-deliveries')).toHaveCount(0);
  });
});

test.describe('tela inicial no celular (390px)', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  test.beforeEach(({ page }) => page.addInitScript(() => localStorage.setItem('COM_STILLO_VIEW_MODE', 'mobile')));

  test('vendedor cai no PDV, também ao recarregar', async ({ page, db }) => {
    sellerCan(db!, ['DASHBOARD', 'SALES', 'CUSTOMERS']);
    await login(page, 'seller');
    await expect(page.getByRole('textbox', { name: 'Buscar produto ou SKU' })).toBeVisible();
    await page.reload();
    await expect(page.getByRole('textbox', { name: 'Buscar produto ou SKU' })).toBeVisible();
    await expectNeverBlocked(page);
  });

  test('vendedor só com Orçamentos cai em Orçamentos e consegue voltar para Mais', async ({ page, db }) => {
    sellerCan(db!, ['QUOTES']);
    moduleOn(db!, 'quotes');
    await login(page, 'seller');
    const back = page.getByRole('button', { name: 'Voltar para Mais' });
    await expect(back).toContainText('Orçamentos');
    await back.click();
    await expect(page.getByRole('heading', { name: 'Mais' })).toBeVisible();
    await expectNeverBlocked(page);
  });

  test('dono continua no Início', async ({ page }) => {
    await login(page, 'owner');
    await expect(mobileNav(page).getByRole('button', { name: 'Início' })).toHaveClass(/via-wine-900/);
    await expectNeverBlocked(page);
  });
});
