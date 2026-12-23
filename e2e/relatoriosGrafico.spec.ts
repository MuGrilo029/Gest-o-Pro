import { randomUUID } from 'node:crypto';
import type { Page } from '@playwright/test';
import { test, expect, login } from './support/fixtures';
import { assertNoHorizontalOverflow, assertTouchTargets44 } from './support/mobileAudit';

// Gráfico "Vendas, custos e lucro das vendas": valores ao passar o mouse ou tocar, período e séries.
const daysAgo = (n: number) => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth(), d.getDate() - n, 10).toISOString(); };

// Hoje: vende 1.000 (2 mesas de custo 300 = 600), paga 150 de aluguel. Lucro 250.
// Há 20 dias: vende 500, sem custo. Há 60 dias: vende 2.000 e paga 700. Cancelada e pendente não entram.
const seed = (db: any) => {
  db.stores[0].plan = 'avancado';
  const mesa = db.table('products')[1];
  const sale = (n: number, total: number, status = 'COMPLETED', items: any[] = []) => db.table('sales').push({
    id: randomUUID(), date: daysAgo(n), total, discount: 0, status, payment_method: 'PIX', payment_type: 'FULL',
    customer_name: 'Cliente', delivery_type: 'PICKUP', remaining_status: 'PAID', sale_items: items,
  });
  const expense = (n: number, amount: number, status = 'PAID') => db.table('transactions').push({
    id: randomUUID(), type: 'EXPENSE', amount, status, description: 'Aluguel', category: 'Aluguel', account_type: 'FIXED',
    date: daysAgo(n).slice(0, 10), due_date: daysAgo(n).slice(0, 10),
  });
  sale(0, 1000, 'COMPLETED', [{ id: randomUUID(), product_id: mesa.id, product_name: mesa.name, quantity: 2, unit_price: 500 }]);
  sale(20, 500); sale(60, 2000); sale(0, 999, 'CANCELLED'); sale(0, 50, 'PENDING');
  expense(0, 150); expense(60, 700); expense(0, 80, 'PENDING');
};

const period = (page: Page, name: string) => page.getByRole('group', { name: 'Período do gráfico' }).getByRole('button', { name, exact: true });
const total = (page: Page, id: string) => page.getByTestId(`trend-${id}`);
/** Ponto do último dia (hoje), na ponta direita da área do gráfico. */
const lastPoint = async (page: Page) => {
  const plot = page.getByTestId('trend-chart').locator('.recharts-cartesian-grid');
  await plot.scrollIntoViewIfNeeded();
  const b = (await plot.boundingBox())!;
  return { x: b.x + b.width - 6, y: b.y + b.height / 2 };
};

test.describe('desktop 1280', () => {
  test.use({ viewport: { width: 1280, height: 900 } });

  test('período troca os totais, o mouse mostra os valores e as séries ligam e desligam', async ({ page, db }) => {
    seed(db);
    await login(page, 'owner');
    await page.getByRole('button', { name: /^relatórios$/i }).first().click();

    await expect(period(page, '30 dias')).toHaveAttribute('aria-pressed', 'true');
    await expect(total(page, 'vendas')).toContainText('R$ 1.500,00');
    await expect(total(page, 'custos')).toContainText('R$ 600,00');
    await expect(total(page, 'despesas')).toContainText('R$ 150,00');
    await expect(total(page, 'lucro')).toContainText('R$ 750,00');

    await period(page, '7 dias').click();
    await expect(total(page, 'vendas')).toContainText('R$ 1.000,00');
    await expect(total(page, 'lucro')).toContainText('R$ 250,00');

    const tip = page.getByTestId('trend-tooltip');
    const p = await lastPoint(page);
    await page.mouse.move(p.x, p.y, { steps: 4 });
    await expect(tip).toContainText('Vendas');
    await expect(tip).toContainText('R$ 1.000,00');
    await expect(tip).toContainText('R$ 250,00');
    await expect(tip).not.toContainText('Custos');

    await total(page, 'custos').click();
    await total(page, 'lucro').click();
    await expect(total(page, 'lucro')).toHaveAttribute('aria-pressed', 'false');
    await expect(page.getByTestId('trend-chart').locator('.recharts-line')).toHaveCount(0);
    const q = await lastPoint(page);
    await page.mouse.move(q.x, q.y, { steps: 4 });
    await expect(tip).toContainText('R$ 600,00');
    await expect(tip).not.toContainText('Lucro');

    // A última série ligada não desliga.
    await total(page, 'custos').click();
    await total(page, 'despesas').click();
    await total(page, 'vendas').click();
    await expect(total(page, 'vendas')).toHaveAttribute('aria-pressed', 'true');

    await period(page, '90 dias').click();
    await expect(total(page, 'vendas')).toContainText('R$ 3.500,00');
    await expect(total(page, 'despesas')).toContainText('R$ 850,00');
    await expect(total(page, 'lucro')).toContainText('R$ 2.050,00');

    await page.getByText('Ver os números em tabela').click();
    await expect(page.getByTestId('trend-table').locator('tfoot')).toContainText('3.500,00');

    await period(page, 'Ano').click();
    await expect(page.getByTestId('trend-table').locator('tbody tr')).toHaveCount(12);
  });
});

test.describe('celular 390px', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test('mesmos totais, toque mostra os valores, sem rolagem lateral e alvos de 44px', async ({ page, db }) => {
    seed(db);
    await page.addInitScript(() => localStorage.setItem('COM_STILLO_VIEW_MODE', 'mobile'));
    await login(page, 'owner');
    await page.getByRole('navigation', { name: /navegação principal/i }).getByRole('button', { name: 'Mais' }).click();
    await page.getByRole('button', { name: /^relatórios$/i }).click();

    await expect(total(page, 'vendas')).toContainText('R$ 1.500,00');
    await expect(total(page, 'lucro')).toContainText('R$ 750,00');
    await period(page, '7 dias').click();
    const p = await lastPoint(page);
    await page.touchscreen.tap(p.x, p.y);
    await expect(page.getByTestId('trend-tooltip')).toContainText('R$ 1.000,00');

    for (const name of ['7 dias', '30 dias', '90 dias', 'Ano']) {
      await period(page, name).click();
      await assertNoHorizontalOverflow(page, `Gráfico ${name}`);
    }
    await page.getByText('Ver os números em tabela').click();
    await assertNoHorizontalOverflow(page, 'Gráfico com tabela');
    await assertTouchTargets44(page, 'Gráfico', '[data-testid="mobile-reports"]');
  });
});
