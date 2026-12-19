import { randomUUID } from 'node:crypto';
import type { Page } from '@playwright/test';
import { test, expect, login } from './support/fixtures';

// Regressão do cruzamento de Relatórios (itens a, b e c): alertas, comparativos, dependência de
// crédito e gráfico mensal usam a mesma base do KPI "Total vendido" (só vendas concluídas).

const now = new Date();
const at = (year: number, month: number, day: number, hour = 10) => new Date(year, month, day, hour).toISOString();

const pushSale = (db: any, date: string, total: number, status: string, method: string) => {
  db.table('sales').push({
    id: randomUUID(), date, total, discount: 0, status, payment_method: method, payment_type: 'FULL',
    customer_name: 'Cliente', delivery_type: 'PICKUP', remaining_status: 'PAID', sale_items: [],
  });
};

const openReports = async (page: Page) => {
  await login(page, 'owner');
  await page.getByRole('button', { name: /^relatórios$/i }).first().click();
  await expect(page.getByText(/Performance Mensal/)).toBeVisible();
};

test.describe('Relatórios: cruzamento com as vendas concluídas (desktop 1280)', () => {
  test.use({ viewport: { width: 1280, height: 900 } });

  test.beforeEach(async ({ db }) => {
    db!.stores[0].plan = 'avancado';
  });

  const seedMixed = (db: any) => {
    const today = at(now.getFullYear(), now.getMonth(), now.getDate());
    pushSale(db, today, 100, 'COMPLETED', 'Dinheiro');
    pushSale(db, today, 300, 'COMPLETED', 'Cartão de Crédito');
    pushSale(db, today, 999, 'CANCELLED', 'Cartão de Crédito');
    pushSale(db, today, 50, 'PENDING', 'Dinheiro');
  };

  test('a) alertas e comparativos somam só vendas concluídas', async ({ page, db }) => {
    seedMixed(db);
    // Mês anterior: 200 concluídos + 600 cancelados. Mesmo mês do ano anterior: 100 concluídos + 300 cancelados.
    pushSale(db, at(now.getFullYear(), now.getMonth() - 1, 15), 200, 'COMPLETED', 'Dinheiro');
    pushSale(db, at(now.getFullYear(), now.getMonth() - 1, 15), 600, 'CANCELLED', 'Dinheiro');
    pushSale(db, at(now.getFullYear() - 1, now.getMonth(), 15), 100, 'COMPLETED', 'Dinheiro');
    pushSale(db, at(now.getFullYear() - 1, now.getMonth(), 15), 300, 'CANCELLED', 'Dinheiro');
    // Despesa de 500: acima dos 400 concluídos, abaixo dos 1.449 da base errada.
    const today = at(now.getFullYear(), now.getMonth(), now.getDate());
    db!.table('transactions').push({
      id: randomUUID(), type: 'EXPENSE', amount: 500, status: 'PAID', description: 'Aluguel', category: 'Aluguel',
      account_type: 'FIXED', date: today, due_date: today,
    });
    await openReports(page);

    await expect.soft(page.getByText(/vs Mês Ant:/)).toHaveText(/\+100\.0%/);
    await expect.soft(page.getByText(/vs Ano Ant:/)).toHaveText(/\+300\.0%/);
    await expect.soft(page.getByText('Despesas superaram as receitas no período!')).toBeVisible();
    await expect.soft(page.getByText('Faturamento abaixo do ponto de equilíbrio.')).toBeVisible();
  });

  test('b) dependência de crédito usa a base de vendas concluídas', async ({ page, db }) => {
    seedMixed(db);
    await openReports(page);
    // 300 no cartão de 400 concluídos.
    await expect(page.getByText('Dependência de Crédito', { exact: true }).locator('xpath=following-sibling::h3')).toHaveText('75.0%');
  });

  test('c) gráfico mensal inclui a venda da tarde do último dia do mês', async ({ page, db }) => {
    pushSale(db, at(now.getFullYear(), now.getMonth() + 1, 0, 15), 700, 'COMPLETED', 'Dinheiro');
    await openReports(page);

    const chart = page.locator('.recharts-wrapper').first();
    const month = new Date(0, now.getMonth()).toLocaleString('pt-BR', { month: 'short' });
    const tick = chart.locator('.recharts-xAxis-tick-labels').getByText(month, { exact: true });
    await expect(tick).toBeVisible();
    await chart.scrollIntoViewIfNeeded();
    const tickBox = (await tick.boundingBox())!;
    const box = (await chart.boundingBox())!;
    await page.mouse.move(tickBox.x + tickBox.width / 2, box.y + box.height / 2, { steps: 4 });
    await expect(chart.getByText(`${month} / ${now.getFullYear()}`)).toBeVisible();
    await expect(chart.getByText('R$ 700,00')).toBeVisible();
  });
});
