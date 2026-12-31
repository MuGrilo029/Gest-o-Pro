import type { Page } from '@playwright/test';
import { test, expect, login } from './support/fixtures';
import { MockDb, uuid } from './support/supabaseMock';

/**
 * Totais com contas de meses futuros já gravadas (contas fixas do ano).
 * Total de despesas e "A Pagar" separam só o que vence depois do mês atual; ponto de equilíbrio, alerta e crescimento contam até hoje.
 */
const HOJE = '2026-03-10';
const mustMock = (db: MockDb | null): MockDb => { test.skip(!db, 'só no modo mock'); return db!; };

const conta = (db: MockDb, description: string, due: string, status: string, amount: number, over: Record<string, unknown> = {}) =>
  db.table('transactions').push({ id: uuid(), description, category: 'Aluguel', amount, type: 'EXPENSE', date: due, due_date: due, status, has_boleto: false, account_type: 'FIXED', ...over });

/** No ano: total 1.150 (pago 900 e em aberto 250) e 400 depois deste mês. Até hoje: 950, com a paga adiantada. */
const semear = (db: MockDb) => {
  db.stores[0].plan = 'avancado';
  conta(db, 'Atrasada', '2026-02-10', 'LATE', 50);
  conta(db, 'Paga no mês', '2026-03-05', 'PAID', 100);
  conta(db, 'Vence neste mês', '2026-03-25', 'PENDING', 200);
  conta(db, 'Vence em abril', '2026-04-20', 'PENDING', 400);
  conta(db, 'Paga adiantada', '2026-05-20', 'PAID', 800);
  db.table('sales').push({
    id: uuid(), date: '2026-03-05T12:00:00-03:00', total: 920, discount: 0, status: 'COMPLETED', payment_method: 'Dinheiro', payment_type: 'FULL',
    customer_name: 'Cliente', delivery_type: 'PICKUP', remaining_status: 'PAID', sale_items: [],
  });
};

test.beforeEach(async ({ page }) => { await page.clock.setFixedTime(new Date(`${HOJE}T15:00:00Z`)); });

test.describe('totais no computador', () => {
  test.use({ viewport: { width: 1280, height: 900 } });

  test('Início: A Pagar vai até o fim do mês, o resto fica à parte e a paga adiantada continua nas despesas', async ({ page, db }) => {
    semear(mustMock(db));
    await login(page, 'owner');
    await page.getByRole('button', { name: /^(este )?ano$/i }).first().click();
    const valor = (rotulo: string) => page.getByTitle(rotulo, { exact: true }).locator('xpath=../following-sibling::div');
    await expect(valor('A Pagar')).toHaveText(/R\$ 250,00/);
    await expect(valor('A Pagar depois deste mês')).toHaveText(/R\$ 400,00/);
    await expect(valor('Despesas')).toHaveText(/R\$ 900,00/);
  });

  const abrirRelatorios = async (page: Page) => {
    await login(page, 'owner');
    await page.getByRole('button', { name: /^relatórios$/i }).first().click();
    await expect(page.getByTestId('trend-chart')).toBeVisible();
    await page.getByRole('button', { name: 'Ano', exact: true }).first().click();
  };

  test('Relatórios: despesas do ano separam só o que vence depois deste mês', async ({ page, db }) => {
    semear(mustMock(db));
    await abrirRelatorios(page);
    await page.getByRole('button', { name: 'Despesas', exact: true }).click();
    const valor = (rotulo: string) => page.getByText(rotulo, { exact: true }).locator('xpath=following-sibling::h4');
    await expect(valor('Total Despesas')).toHaveText('R$ 1.150,00');
    await expect(valor('Pago')).toHaveText('R$ 900,00');
    await expect(valor('Pendente/Atrasado')).toHaveText('R$ 250,00');
    await expect(valor('Vence depois deste mês (fora do total)')).toHaveText('R$ 400,00');
  });

  test('Relatórios: ponto de equilíbrio, alerta e crescimento contam até hoje, com a despesa paga adiantada', async ({ page, db }) => {
    semear(mustMock(db));
    await abrirRelatorios(page);
    await expect.soft(page.getByTestId('break-even')).toHaveText('R$ 950,00');
    await expect.soft(page.getByTestId('maior-crescimento')).toContainText('+R$ 950,00');
    // Vendas de 920: só passam se a paga adiantada sumir (150).
    await expect.soft(page.getByText('Despesas superaram as receitas no período!')).toBeVisible();
  });

  test('Relatórios: conta em aberto que ainda vai vencer não dispara o alerta', async ({ page, db }) => {
    const mock = mustMock(db);
    semear(mock);
    mock.tables.transactions = mock.table('transactions').filter(t => t.description !== 'Paga adiantada');
    conta(mock, 'Vence amanhã', '2026-03-11', 'PENDING', 5000);
    await abrirRelatorios(page);
    await expect(page.getByTestId('break-even')).toHaveText('R$ 150,00');
    await expect(page.getByText('Despesas superaram as receitas no período!')).toHaveCount(0);
  });
});

test.describe('totais no celular', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  const abrir = async (page: Page, tela: RegExp) => {
    await page.addInitScript(() => localStorage.setItem('COM_STILLO_VIEW_MODE', 'mobile'));
    await login(page, 'owner');
    await page.getByRole('navigation', { name: /navegação principal/i }).getByRole('button', { name: 'Mais' }).click();
    await page.getByRole('button', { name: tela }).click();
  };

  test('Relatórios: os mesmos totais do computador', async ({ page, db }) => {
    semear(mustMock(db));
    await abrir(page, /^relatórios$/i);
    const view = page.getByTestId('mobile-reports');
    await view.getByRole('group', { name: 'Período', exact: true }).getByRole('button', { name: 'Ano' }).click();
    await view.getByRole('tab', { name: 'Despesas' }).click();
    const valor = (rotulo: string) => view.getByText(rotulo, { exact: true }).locator('xpath=following-sibling::p');
    await expect(valor('Total de despesas')).toHaveText(/1\.150,00/);
    await expect(valor('Pago')).toHaveText(/900,00/);
    await expect(valor('Pendente')).toHaveText(/250,00/);
    await expect(valor('Vence depois deste mês (fora do total)')).toHaveText(/400,00/);
  });

  const boleto = (db: MockDb, description: string, due: string, status: string, amount: number) => conta(db, description, due, status, amount, { has_boleto: true, account_type: 'VARIABLE' });
  const item = (page: Page, text: string) => page.getByRole('listitem').filter({ hasText: text });
  const card = (page: Page, rotulo: string) => page.getByTestId('mobile-boletos').getByRole('paragraph').filter({ hasText: new RegExp(`^\\s*${rotulo}$`) }).locator('xpath=following-sibling::p');

  test('Boletos em "Este mês": totais do mês, atrasados sempre e nada de pagos antigos no aviso', async ({ page, db }) => {
    const mock = mustMock(db);
    boleto(mock, 'Pago em janeiro', '2026-01-10', 'PAID', 70);
    boleto(mock, 'Atrasado de fevereiro', '2026-02-10', 'LATE', 50);
    boleto(mock, 'Deste mês', '2026-03-31', 'PENDING', 200);
    await abrir(page, /^boletos$/i);
    await expect(page.getByLabel('Período')).toHaveValue('MONTH');
    await expect(item(page, 'Deste mês')).toHaveCount(1);
    await expect(item(page, 'Atrasado de fevereiro')).toHaveCount(1);
    await expect(item(page, 'Pago em janeiro')).toHaveCount(0);
    await expect(card(page, 'A Vencer')).toHaveText('R$ 200,00');
    await expect(card(page, 'Vencidos')).toHaveText('R$ 50,00');
    await expect(card(page, 'Pagos')).toHaveText('R$ 0,00');
    await expect(page.getByRole('button', { name: /fora deste período/ })).toHaveCount(0);
  });

  test('Boletos: o aviso conta só o que está em aberto fora do mês', async ({ page, db }) => {
    const mock = mustMock(db);
    boleto(mock, 'Pago em janeiro', '2026-01-10', 'PAID', 70);
    boleto(mock, 'De abril', '2026-04-10', 'PENDING', 300);
    await abrir(page, /^boletos$/i);
    await page.getByRole('button', { name: /^1 boleto em aberto fora deste período/ }).click();
    await expect(item(page, 'De abril')).toHaveCount(1);
  });

  for (const [vence, periodo, rotulo] of [['2026-04-20', 'YEAR', 'Este ano'], ['2027-01-20', 'ALL', 'Todos os períodos']] as const) {
    test(`boleto salvo para ${vence} continua na lista, com aviso do período`, async ({ page, db }) => {
      mustMock(db);
      await abrir(page, /^boletos$/i);
      await page.getByRole('button', { name: 'Pagos', exact: true }).click();
      await page.getByRole('button', { name: /novo boleto/i }).click();
      const form = page.getByRole('dialog', { name: 'Novo Boleto' });
      await form.getByLabel(/descrição/i).fill('Fornecedor novo');
      await form.getByLabel(/valor/i).fill('90');
      await form.getByLabel('Vencimento').fill(vence);
      await form.getByRole('button', { name: 'Salvar Boleto' }).click();
      await expect(form).toHaveCount(0);
      await expect(page.getByText(`Boleto cadastrado! A lista agora mostra "${rotulo}".`)).toBeVisible();
      await expect(item(page, 'Fornecedor novo')).toHaveCount(1);
      await expect(page.getByLabel('Período')).toHaveValue(periodo);
    });
  }

  test('Boletos aberto na virada do mês passa a mostrar o mês novo e marca o de ontem como vencido', async ({ page, db }) => {
    const mock = mustMock(db);
    await page.clock.setFixedTime(new Date('2026-03-31T15:00:00Z'));
    boleto(mock, 'Vence hoje', '2026-03-31', 'PENDING', 200);
    boleto(mock, 'De abril', '2026-04-10', 'PENDING', 300);
    await abrir(page, /^boletos$/i);
    await expect(item(page, 'Vence hoje').getByText('A vencer')).toBeVisible();
    await expect(item(page, 'De abril')).toHaveCount(0);
    await page.clock.setFixedTime(new Date('2026-04-01T11:00:00Z'));
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await expect(item(page, 'De abril')).toHaveCount(1);
    await expect(item(page, 'Vence hoje').getByText('Vencido')).toBeVisible();
  });
});
