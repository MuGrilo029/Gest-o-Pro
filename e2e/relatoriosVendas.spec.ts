import { randomUUID } from 'node:crypto';
import * as path from 'path';
import { test, expect, login } from './support/fixtures';
import { assertNoHorizontalOverflow, assertTouchTargets44 } from './support/mobileAudit';

const SHOTS_DIR = 'C:/Users/muril/OpenBot/Shared/mobile-ux-screens/relatorios';
const shot = (name: string) => path.join(SHOTS_DIR, `${name}.png`);

// Vendas de hoje: duas concluídas (100 + 300), uma cancelada e uma pendente, que não entram em nada.
// Esperado: total 400,00 · quantidade 2 · ticket 200,00 · gráfico = tabela = KPI.
const seedSales = (db: any) => {
  const now = new Date();
  const day = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 10).toISOString();
  const rows = [
    { total: 100, status: 'COMPLETED', name: 'Venda A' },
    { total: 300, status: 'COMPLETED', name: 'Venda B' },
    { total: 999, status: 'CANCELLED', name: 'Cancelada' },
    { total: 50, status: 'PENDING', name: 'Pendente' },
  ];
  for (const r of rows) {
    const id = randomUUID();
    db.table('sales').push({
      id, date: day, total: r.total, discount: 0, status: r.status, payment_method: 'CASH', payment_type: 'FULL',
      customer_name: r.name, delivery_type: 'PICKUP', remaining_status: 'PAID', sale_items: [],
    });
  }
};

test.describe('Relatórios: gráfico de vendas (desktop 1280)', () => {
  test.use({ viewport: { width: 1280, height: 900 } });

  test('KPIs, gráfico e tabela batem com as vendas concluídas; troca Dia/Semana/Mês mantém o total', async ({ page, db }) => {
    db!.stores[0].plan = 'avancado';
    seedSales(db);
    await login(page, 'owner');

    await page.getByRole('button', { name: /^relatórios$/i }).first().click();
    await page.getByRole('button', { name: 'Vendas', exact: true }).first().click();

    const chart = page.getByTestId('sales-period-chart');
    await expect(chart).toBeVisible();
    await expect(chart.getByRole('img', { name: /Vendas por dia/ })).toBeVisible();
    await expect(page.getByText('Total vendido')).toBeVisible();
    await expect(page.getByText('R$ 400,00').first()).toBeVisible();
    await expect(page.getByText('Ticket médio')).toBeVisible();

    // Passar o mouse na barra mostra o valor dela.
    await chart.getByRole('img').locator('> div').last().hover();
    await expect(chart.getByTestId('sales-series-picked')).toContainText('R$ 400,00 em 2 venda(s)');

    const totalRow = chart.getByTestId('sales-series-total');
    await expect(totalRow).toContainText('400,00');
    await expect(totalRow).toContainText('2');

    const group = chart.getByRole('group', { name: 'Agrupar vendas por' });
    await group.getByRole('button', { name: 'Mês' }).click();
    await expect(group.getByRole('button', { name: 'Mês' })).toHaveAttribute('aria-pressed', 'true');
    await expect(chart.getByTestId('sales-series-total')).toContainText('400,00');
    await group.getByRole('button', { name: 'Semana' }).click();
    await expect(chart.getByTestId('sales-series-total')).toContainText('400,00');

    await group.getByRole('button', { name: 'Dia' }).click();
    await page.screenshot({ path: shot('desktop-vendas'), fullPage: true });
  });
});

test.describe('Relatórios: gráfico de vendas (celular 390px)', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test('mesmos números no celular, sem overflow, alvos de 44px e sem tabela com rolagem', async ({ page, db }) => {
    db!.stores[0].plan = 'avancado';
    seedSales(db);
    await page.addInitScript(() => localStorage.setItem('COM_STILLO_VIEW_MODE', 'mobile'));
    await login(page, 'owner');

    const nav = page.getByRole('navigation', { name: /navegação principal/i });
    await nav.getByRole('button', { name: 'Mais' }).click();
    await page.getByRole('button', { name: /^relatórios$/i }).click();
    const view = page.getByTestId('mobile-reports');
    await view.getByRole('tab', { name: 'Vendas' }).click();

    const chart = view.getByTestId('sales-period-chart');
    await expect(chart).toBeVisible();
    await expect(view.getByRole('group', { name: 'Resumo de vendas' })).toContainText('400,00');
    await expect(view.getByRole('group', { name: 'Resumo de vendas' })).toContainText('Quantidade de vendas');
    await expect(chart.getByTestId('sales-series-total')).toContainText('400,00');
    await expect(chart.locator('table')).toHaveCount(0);

    await assertNoHorizontalOverflow(page, 'Relatórios (vendas)');
    await assertTouchTargets44(page, 'Relatórios (vendas)', '[data-testid="mobile-reports"]');

    await chart.getByRole('group', { name: 'Agrupar vendas por' }).getByRole('button', { name: 'Mês' }).click();
    await expect(chart.getByTestId('sales-series-total')).toContainText('400,00');
    await page.screenshot({ path: shot('mobile-390-vendas'), fullPage: true });
  });
});
