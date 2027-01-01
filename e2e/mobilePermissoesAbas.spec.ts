import { Page } from '@playwright/test';
import { test, expect, login } from './support/fixtures';
import { assertNoHorizontalOverflow } from './support/mobileAudit';
import { MockDb } from './support/supabaseMock';

/**
 * F01: no celular, as abas Início, PDV, Histórico e Estoque passam pela mesma checagem de
 * permissão do desktop (canAccessView). Aba sem acesso não aparece, e abrir direto cai numa
 * tela liberada. Só no modo mock (vendedor1@e2e.test).
 */
test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

const mustMock = (db: MockDb | null): MockDb => { test.skip(!db, 'só no modo mock'); return db!; };
const mobileOn = (page: Page) => page.addInitScript(() => localStorage.setItem('COM_STILLO_VIEW_MODE', 'mobile'));
const setSellerPermissions = (db: MockDb, permissions: string[]) => {
  const m = db.members.find(x => x.email === 'vendedor1@e2e.test');
  if (!m) throw new Error('vendedor1 não está semeado');
  m.permissions = permissions;
};
const nav = (page: Page) => page.getByRole('navigation', { name: /navegação principal/i });

test.describe('mobile 390px: abas seguem a permissão do vendedor (F01)', () => {
  test('vendedor sem Estoque: a aba não aparece e o atalho do Início some', async ({ page, db }) => {
    const mock = mustMock(db);
    setSellerPermissions(mock, ['DASHBOARD', 'SALES', 'SALES_HISTORY']);
    await mobileOn(page);
    await login(page, 'seller');

    await expect(nav(page)).toBeVisible();
    await expect(nav(page).getByRole('button', { name: 'Estoque' })).toHaveCount(0);
    await expect(nav(page).getByRole('button', { name: 'Início' })).toBeVisible();
    await expect(nav(page).getByRole('button', { name: 'PDV' })).toBeVisible();
    await expect(nav(page).getByRole('button', { name: 'Histórico' })).toBeVisible();
    await expect(nav(page).getByRole('button', { name: 'Mais' })).toBeVisible();

    await nav(page).getByRole('button', { name: 'Início' }).click(); // o vendedor entra no PDV
    // Início: o card "Valor do Estoque" e o atalho "Ver Estoque" não levam a uma tela sem acesso.
    await expect(page.getByRole('button', { name: /ver estoque/i })).toHaveCount(0);
    await expect(page.getByRole('button', { name: /nova venda/i })).toBeVisible();

    await assertNoHorizontalOverflow(page, 'Navegação do vendedor sem Estoque');
  });

  test('vendedor sem Início: abrir o app cai na primeira tela liberada (PDV), não no Início', async ({ page, db }) => {
    const mock = mustMock(db);
    setSellerPermissions(mock, ['SALES']);
    await mobileOn(page);
    await login(page, 'seller');

    await expect(nav(page)).toBeVisible();
    await expect(nav(page).getByRole('button', { name: 'Início' })).toHaveCount(0);
    await expect(nav(page).getByRole('button', { name: 'Estoque' })).toHaveCount(0);
    // A aba ativa é o PDV (destaque do layout em via-wine-900).
    await expect(nav(page).getByRole('button', { name: 'PDV' })).toHaveClass(/via-wine-900/);
    // Sem o Início renderizado: nenhum bloco do painel de Início aparece.
    await expect(page.getByText('Ações Rápidas')).toHaveCount(0);
    await expect(page.getByRole('button', { name: /ver estoque/i })).toHaveCount(0);
  });

  test('vendedor com tudo liberado continua vendo as quatro abas e o atalho de Estoque', async ({ page, db }) => {
    const mock = mustMock(db);
    setSellerPermissions(mock, ['DASHBOARD', 'SALES', 'SALES_HISTORY', 'INVENTORY']);
    await mobileOn(page);
    await login(page, 'seller');

    await expect(nav(page).getByRole('button', { name: 'Início' })).toBeVisible();
    await expect(nav(page).getByRole('button', { name: 'Estoque' })).toBeVisible();
    await nav(page).getByRole('button', { name: 'Início' }).click(); // o vendedor entra no PDV
    await expect(page.getByRole('button', { name: /ver estoque/i })).toBeVisible();
  });
});
