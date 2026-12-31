import { Page } from '@playwright/test';
import { test, expect, login } from './support/fixtures';
import { MockDb, uuid } from './support/supabaseMock';
import { assertNoHorizontalOverflow, assertTouchTargets44 } from './support/mobileAudit';

/** Observação da baixa: gravar, mostrar e pagar mesmo sem a coluna. Só no modo mock, que não prova o SQL. */
const mustMock = (db: MockDb | null): MockDb => { test.skip(!db, 'só no modo mock'); return db!; };
const spDay = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const seed = (db: MockDb, extra: Record<string, unknown> = {}) => {
  const row = { id: uuid(), description: 'Conta A', amount: 100, type: 'EXPENSE', category: 'Geral', date: spDay(), due_date: spDay(), status: 'PENDING', has_boleto: false, account_type: 'VARIABLE', ...extra };
  db.table('transactions').push(row);
  return row;
};
const rowsOf = (db: MockDb, description: string) => db.table('transactions').filter(t => t.description === description);
const LOST = /a observação não foi salva/i;
const SUCCESS = /pagamento de r\$ .* registrado/i;
const refuse = (page: Page) => page.route('**/rest/v1/transactions*', route => route.request().method() === 'PATCH'
  ? route.fulfill({ status: 403, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: '{"code":"42501","message":"falha simulada"}' }) : route.fallback());

test.describe('observação do pagamento no computador', () => {
  const open = async (page: Page, screen: string) => {
    const search = page.getByRole('searchbox', { name: /buscar tela no menu/i });
    await search.fill(screen);
    await search.press('Enter');
    await page.getByRole('button', { name: 'Personalizado' }).click();
  };
  const line = (page: Page, text: string) => page.getByRole('row').filter({ hasText: text });
  const modal = (page: Page) => page.getByRole('dialog', { name: 'Registrar Pagamento' });

  for (const [screen, extra, label] of [
    ['Boletos', { has_boleto: true }, 'Observação do pagamento'],
    ['Contas a Pagar', {}, 'Observação do pagamento'],
    ['Contas a Receber', { type: 'INCOME' }, 'Observação do recebimento'],
  ] as const) {
    test(`${screen}: grava, mostra após recarregar e mantém ao editar`, async ({ page, db }) => {
      const mock = mustMock(db);
      seed(mock, extra);
      await login(page, 'owner');
      await open(page, screen);
      await line(page, 'Conta A').getByTitle('Adicionar Pagamento').click();
      await modal(page).getByLabel('Observações').fill('Pago via app');
      await modal(page).getByRole('button', { name: 'Confirmar Pagamento' }).click();
      await expect(page.getByText(SUCCESS)).toHaveCount(1);
      expect(rowsOf(mock, 'Conta A')).toMatchObject([{ status: 'PAID', payment_notes: 'Pago via app' }]);

      await page.reload();
      await open(page, screen);
      await expect(line(page, 'Conta A')).toContainText(`${label}: Pago via app`);
      await line(page, 'Conta A').click();
      const edit = page.getByRole('dialog', { name: 'Editar Lançamento' });
      await expect(edit.getByText(label)).toBeVisible();
      await expect(edit.getByText('Pago via app')).toBeVisible();
      await edit.getByLabel(/descrição/i).fill('Conta editada');
      await edit.getByRole('button', { name: /^salvar$/i }).click();
      await expect(line(page, 'Conta editada')).toContainText('Pago via app');
      expect(rowsOf(mock, 'Conta editada')[0].payment_notes).toBe('Pago via app');
    });
  }

  test('parcial: só a parte paga leva o texto, e o campo abre vazio na próxima conta', async ({ page, db }) => {
    const mock = mustMock(db);
    const a = seed(mock, { has_boleto: true });
    seed(mock, { description: 'Conta B', has_boleto: true });
    await login(page, 'owner');
    await open(page, 'Boletos');
    await line(page, 'Conta A').getByTitle('Adicionar Pagamento').click();
    await modal(page).getByLabel('Observações').fill('desisti');
    await modal(page).getByRole('button', { name: 'Cancelar' }).click();
    await line(page, 'Conta B').getByTitle('Adicionar Pagamento').click();
    await expect(modal(page).getByLabel('Observações')).toHaveValue('');
    await modal(page).getByRole('button', { name: 'Cancelar' }).click();

    await line(page, 'Conta A').getByTitle('Adicionar Pagamento').click();
    await modal(page).getByLabel(/valor do pagamento/i).fill('40');
    await modal(page).getByLabel('Observações').fill('1ª parte');
    await modal(page).getByRole('button', { name: 'Confirmar Pagamento' }).click();
    await expect(page.getByText(SUCCESS)).toHaveCount(1);
    const [balance, paid] = [rowsOf(mock, 'Conta A').find(t => t.id === a.id)!, rowsOf(mock, 'Conta A').find(t => t.id !== a.id)!];
    expect(balance).toMatchObject({ amount: 60, status: 'PENDING' });
    expect(balance.payment_notes ?? null).toBeNull();
    expect(paid).toMatchObject({ amount: 40, status: 'PAID', payment_notes: '1ª parte' });
  });

  for (const screen of ['Boletos', 'Contas a Pagar'] as const) {
    test(`${screen}: banco sem a coluna paga uma vez e avisa que a observação não foi salva`, async ({ page, db }) => {
      const mock = mustMock(db);
      mock.missingColumns.transactions = ['payment_notes'];
      seed(mock, { has_boleto: screen === 'Boletos' });
      await login(page, 'owner');
      await open(page, screen);
      await line(page, 'Conta A').getByTitle('Adicionar Pagamento').click();
      await modal(page).getByLabel('Observações').fill('Pago via app');
      await modal(page).getByRole('button', { name: 'Confirmar Pagamento' }).click();
      await expect(page.getByText(LOST)).toHaveCount(1);
      await expect(page.getByText(SUCCESS)).toHaveCount(1);
      await expect(modal(page)).toHaveCount(0);
      expect(rowsOf(mock, 'Conta A')).toMatchObject([{ status: 'PAID', amount: 100 }]);
      expect(rowsOf(mock, 'Conta A')[0]).not.toHaveProperty('payment_notes');
    });

    test(`${screen}: falha ao gravar mantém o modal e o texto`, async ({ page, db }) => {
      const mock = mustMock(db);
      seed(mock, { has_boleto: screen === 'Boletos' });
      await refuse(page);
      await login(page, 'owner');
      await open(page, screen);
      await line(page, 'Conta A').getByTitle('Adicionar Pagamento').click();
      await modal(page).getByLabel('Observações').fill('Pago via app');
      await modal(page).getByRole('button', { name: 'Confirmar Pagamento' }).click();
      await expect(page.getByText(/erro ao registrar pagamento/i)).toBeVisible();
      await expect(modal(page).getByLabel('Observações')).toHaveValue('Pago via app');
      expect(rowsOf(mock, 'Conta A')).toMatchObject([{ status: 'PENDING', amount: 100 }]);
    });
  }

  test('duplicar um boleto pago não leva a observação', async ({ page, db }) => {
    const mock = mustMock(db);
    seed(mock, { has_boleto: true, status: 'PAID', payment_notes: 'Pago via app' });
    await login(page, 'owner');
    await open(page, 'Boletos');
    await line(page, 'Conta A').getByTitle('Duplicar').click();
    await page.getByRole('dialog', { name: 'Duplicar Boleto' }).getByRole('button', { name: /^salvar$/i }).click();
    await expect(page.getByText(/cópia salva/i)).toHaveCount(1);
    expect(rowsOf(mock, 'Conta A').map(t => t.payment_notes ?? null)).toEqual(['Pago via app', null]);
  });

  test('voltar para em aberto apaga a observação', async ({ page, db }) => {
    const mock = mustMock(db);
    seed(mock, { status: 'PAID', payment_notes: 'Pago via app' });
    await login(page, 'owner');
    await open(page, 'Contas a Pagar');
    await line(page, 'Conta A').click();
    const edit = page.getByRole('dialog', { name: 'Editar Lançamento' });
    await edit.getByLabel(/status/i).selectOption('PENDING');
    await edit.getByRole('button', { name: /^salvar$/i }).click();
    await expect(page.getByText(/lançamento atualizado/i)).toHaveCount(1);
    await expect(line(page, 'Conta A')).not.toContainText('Pago via app');
    expect(rowsOf(mock, 'Conta A')).toMatchObject([{ status: 'PENDING', payment_notes: null }]);
  });

  test('banco sem a coluna: editar, reabrir e duplicar continuam funcionando', async ({ page, db }) => {
    const mock = mustMock(db);
    mock.missingColumns.transactions = ['payment_notes'];
    seed(mock, { has_boleto: true, status: 'PAID' });
    await login(page, 'owner');
    await open(page, 'Boletos');
    await line(page, 'Conta A').getByTitle('Duplicar').click();
    await page.getByRole('dialog', { name: 'Duplicar Boleto' }).getByRole('button', { name: /^salvar$/i }).click();
    await expect(page.getByText(/cópia salva/i)).toHaveCount(1);
    expect(rowsOf(mock, 'Conta A')).toHaveLength(2);
    await line(page, 'Conta A').filter({ hasText: /pago/i }).click();
    const edit = page.getByRole('dialog', { name: 'Editar Lançamento' });
    await edit.getByLabel(/descrição/i).fill('Conta editada');
    await edit.getByLabel(/status/i).selectOption('PENDING');
    await edit.getByRole('button', { name: /^salvar$/i }).click();
    await expect(page.getByText(/lançamento atualizado/i)).toHaveCount(1);
    expect(rowsOf(mock, 'Conta editada')).toMatchObject([{ status: 'PENDING' }]);
    await expect(page.getByText(LOST)).toHaveCount(0);
  });
});

test.describe('observação do pagamento no celular', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  const open = async (page: Page, screen: RegExp) => {
    await page.getByRole('navigation', { name: /navegação principal/i }).getByRole('button', { name: 'Mais' }).click();
    await page.getByRole('button', { name: screen }).click();
  };
  const start = async (page: Page, screen: RegExp) => {
    await page.addInitScript(() => localStorage.setItem('COM_STILLO_VIEW_MODE', 'mobile'));
    await login(page, 'owner');
    await open(page, screen);
  };
  const item = (page: Page, text: string) => page.getByRole('listitem').filter({ hasText: text });

  for (const [name, screen, title, boleto] of [['Boletos', /^boletos$/i, 'Pagar Boleto', true], ['Financeiro', /contas a pagar/i, 'Registrar Pagamento', false]] as const) {
    const dialog = (page: Page) => page.getByRole('dialog', { name: title });

    test(`${name}: grava a observação da parte paga e mostra no cartão`, async ({ page, db }) => {
      const mock = mustMock(db);
      const a = seed(mock, { has_boleto: boleto });
      seed(mock, { description: 'Conta B', has_boleto: boleto });
      await start(page, screen);
      await item(page, 'Conta A').getByRole('button', { name: /dar baixa/i }).click();
      await dialog(page).getByLabel('Observações').fill('desisti');
      await dialog(page).getByRole('button', { name: 'Cancelar' }).click();
      await item(page, 'Conta B').getByRole('button', { name: /dar baixa/i }).click();
      await expect(dialog(page).getByLabel('Observações')).toHaveValue('');
      await assertTouchTargets44(page, `${name} (modal de baixa)`, '[role="dialog"]');
      await dialog(page).getByRole('button', { name: 'Cancelar' }).click();

      await item(page, 'Conta A').getByRole('button', { name: /dar baixa/i }).click();
      await dialog(page).getByLabel(/valor/i).fill('40');
      await dialog(page).getByLabel('Observações').fill('Pago via app, com um texto comprido para conferir que o cartão não estoura a largura da tela');
      await dialog(page).getByRole('button', { name: /confirmar/i }).click();
      await expect(page.getByText(SUCCESS)).toHaveCount(1);
      await expect(item(page, 'Observação do pagamento: Pago via app')).toHaveCount(1);
      await assertNoHorizontalOverflow(page, `${name} (cartão com observação)`);
      expect(rowsOf(mock, 'Conta A').find(t => t.id === a.id)!.payment_notes ?? null).toBeNull();
      expect(rowsOf(mock, 'Conta A').find(t => t.id !== a.id)).toMatchObject({ amount: 40, status: 'PAID', payment_notes: expect.stringContaining('Pago via app') });
    });

    test(`${name}: banco sem a coluna paga uma vez e avisa`, async ({ page, db }) => {
      const mock = mustMock(db);
      mock.missingColumns.transactions = ['payment_notes'];
      seed(mock, { has_boleto: boleto });
      await start(page, screen);
      await item(page, 'Conta A').getByRole('button', { name: /dar baixa/i }).click();
      await dialog(page).getByLabel('Observações').fill('Pago via app');
      await dialog(page).getByRole('button', { name: /confirmar/i }).click();
      await expect(page.getByText(LOST)).toHaveCount(1);
      await expect(dialog(page)).toHaveCount(0);
      expect(rowsOf(mock, 'Conta A')).toMatchObject([{ status: 'PAID', amount: 100 }]);
    });

    test(`${name}: falha ao gravar mantém o modal e o texto`, async ({ page, db }) => {
      const mock = mustMock(db);
      seed(mock, { has_boleto: boleto });
      await refuse(page);
      await start(page, screen);
      await item(page, 'Conta A').getByRole('button', { name: /dar baixa/i }).click();
      await dialog(page).getByLabel('Observações').fill('Pago via app');
      await dialog(page).getByRole('button', { name: /confirmar/i }).click();
      await expect(page.getByText(/erro ao registrar pagamento/i)).toBeVisible();
      await expect(dialog(page).getByLabel('Observações')).toHaveValue('Pago via app');
      expect(rowsOf(mock, 'Conta A')).toMatchObject([{ status: 'PENDING' }]);
    });
  }

  test('Financeiro: abrir o pago mostra o texto completo e editar o mantém', async ({ page, db }) => {
    const mock = mustMock(db);
    seed(mock, { status: 'PAID', payment_notes: 'Pago via app' });
    await start(page, /contas a pagar/i);
    await item(page, 'Conta A').getByRole('button', { name: /conta a/i }).first().click();
    const edit = page.getByRole('dialog', { name: 'Editar Lançamento' });
    await expect(edit.getByText('Pago via app')).toBeVisible();
    await edit.getByLabel(/valor/i).fill('90');
    await edit.getByRole('button', { name: /^salvar$/i }).click();
    await expect(page.getByText(/lançamento atualizado/i)).toHaveCount(1);
    expect(rowsOf(mock, 'Conta A')).toMatchObject([{ amount: 90, payment_notes: 'Pago via app' }]);
  });
});
