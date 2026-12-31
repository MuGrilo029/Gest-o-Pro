import { Page } from '@playwright/test';
import { test, expect, login } from './support/fixtures';
import { uuid } from './support/supabaseMock';

/**
 * Gate do módulo "Produção sob medida": com o módulo desligado, as abas e a opção "Por produção" não aparecem.
 * Com o módulo ligado (plano avançado), aparecem. Só no modo mock.
 */
const goTo = async (page: Page, screen: string) => {
  const s = page.getByRole('searchbox', { name: /buscar tela no menu/i });
  await s.fill(screen);
  await s.press('Enter');
};
const ready = (page: Page) => expect(page.getByRole('searchbox', { name: /buscar tela no menu/i })).toBeVisible();

const openServiceForm = async (page: Page) => {
  await goTo(page, 'Vendas / PDV');
  await page.getByPlaceholder('Buscar produtos...').fill('Reforma E2E');
  await page.getByRole('heading', { name: 'Reforma E2E' }).click();
  await page.getByRole('button', { name: /^continuar$/i }).click();
};

test.describe('módulo Produção sob medida', () => {
  test('desligado: sem aba na Produção, sem aba em Configurações e sem "Por produção" no serviço', async ({ page, db }) => {
    test.skip(!db, 'só no modo mock');
    const mock = db!;
    mock.stores[0].plan = 'crescimento'; // plano sem custom_production
    mock.overrides.push({ storeId: mock.stores[0].id, module: 'production', enabled: true }); // Produção liberada, sem o sob medida
    mock.table('products').push({ id: uuid(), name: 'Reforma E2E', sku: 'E2E-SRV', price: 300, cost: 0, quantity: 0, min_stock: 0, category: 'Serviços' });
    await login(page, 'owner'); await ready(page);

    await goTo(page, 'Produção');
    await expect(page.getByRole('heading', { name: 'Produção', exact: true })).toBeVisible();
    await expect(page.getByRole('tab', { name: 'Sob medida' })).toHaveCount(0);

    await goTo(page, 'Configurações');
    await expect(page.getByRole('button', { name: 'Emissão de Pedido' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Produção sob medida', exact: true })).toHaveCount(0);

    await openServiceForm(page);
    await expect(page.getByText('Defina os detalhes da Ordem de Serviço:')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Por produção', exact: true })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Terceirizado', exact: true })).toHaveCount(0);
  });

  test('ligado: aparecem a aba na Produção, a aba em Configurações e "Por produção" no serviço', async ({ page, db }) => {
    test.skip(!db, 'só no modo mock');
    const mock = db!;
    mock.stores[0].plan = 'avancado';
    mock.table('products').push({ id: uuid(), name: 'Reforma E2E', sku: 'E2E-SRV', price: 300, cost: 0, quantity: 0, min_stock: 0, category: 'Serviços' });
    await login(page, 'owner'); await ready(page);

    await goTo(page, 'Produção');
    await expect(page.getByRole('tab', { name: 'Sob medida' })).toBeVisible();

    await goTo(page, 'Configurações');
    await expect(page.getByRole('button', { name: 'Produção sob medida', exact: true })).toBeVisible();

    await openServiceForm(page);
    await expect(page.getByRole('button', { name: 'Por produção', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Terceirizado', exact: true })).toBeVisible();
  });
});
