import { Locator, Page } from '@playwright/test';
import { test, expect, login } from './support/fixtures';
import { MockDb, uuid } from './support/supabaseMock';
import { assertNoHorizontalOverflow, assertTouchTargets44 } from './support/mobileAudit';

/** Pagar grava a data de hoje (Brasília) e Duplicar abre o formulário com +30 dias. Só no modo mock. */
const mustMock = (db: MockDb | null): MockDb => { test.skip(!db, 'só no modo mock'); return db!; };
const spDay = (d = new Date()) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
const plus = (iso: string, days: number) => { const [y, m, d] = iso.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10); };
const br = (iso: string) => iso.split('-').reverse().join('/');
const pdf = { name: 'novo.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4') };

const seed = (db: MockDb, extra: Record<string, unknown>) => {
  const row = { id: uuid(), description: 'Boleto E2E', amount: 300, type: 'EXPENSE', category: 'Geral', date: spDay(), due_date: spDay(), status: 'PENDING', has_boleto: true, account_type: 'VARIABLE', ...extra };
  db.table('transactions').push(row);
  return row;
};
const rowsOf = (db: MockDb, description: string) => db.table('transactions').filter(t => t.description === description);
const one = (db: MockDb, id: string) => db.table('transactions').find(t => t.id === id)!;
/** Prints para a revisão: só com E2E_SHOTS=<pasta>. */
const shot = async (page: Page, name: string) => { if (process.env.E2E_SHOTS) await page.screenshot({ path: `${process.env.E2E_SHOTS}/${name}.png` }); };
/** O banco recusa as gravações desse tipo em transactions. */
const refuseWrites = (page: Page, method: 'PATCH' | 'POST') => page.route('**/rest/v1/transactions*', route =>
  route.request().method() === method ? route.fulfill({ status: 500, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: '{"code":"42501","message":"falha simulada"}' }) : route.fallback());
const SUCCESS = /pagamento de r\$ .* registrado/i;

test.describe('boletos no desktop', () => {
  const goTo = async (page: Page, screen: string) => {
    const s = page.getByRole('searchbox', { name: /buscar tela no menu/i });
    await expect(s).toBeVisible();
    await s.fill(screen);
    await s.press('Enter');
  };
  /** Abre a tela com período livre, para ver vencimentos de qualquer mês. */
  const open = async (page: Page, screen: string) => {
    await goTo(page, screen);
    await page.getByRole('button', { name: 'Personalizado' }).click();
  };
  const line = (page: Page, text: string | RegExp) => page.getByRole('row').filter({ hasText: text });
  const payModal = (page: Page) => page.getByRole('dialog', { name: 'Registrar Pagamento' });
  const copyModal = (page: Page) => page.getByRole('dialog', { name: 'Duplicar Boleto' });

  for (const [when, offset, status] of [['antes do vencimento', 12, 'PENDING'], ['depois de vencido', -40, 'LATE']] as const) {
    test(`pagar ${when} grava a data de hoje e aparece em Contas a Pagar`, async ({ page, db }) => {
      const mock = mustMock(db);
      const today = spDay();
      const b = seed(mock, { due_date: plus(today, offset), status });
      await login(page, 'owner');
      await open(page, 'Boletos');
      await line(page, 'Boleto E2E').getByTitle('Adicionar Pagamento').click();
      await expect(payModal(page).getByTestId('payment-date-today')).toHaveText(`Hoje, ${br(today)}`);
      await expect(payModal(page).locator('input[type="date"]')).toHaveCount(0);
      await shot(page, `desktop-pagar-${status}`);
      await payModal(page).getByRole('button', { name: 'Confirmar Pagamento' }).click();
      await expect(page.getByText(SUCCESS)).toHaveCount(1);
      await expect(payModal(page)).toHaveCount(0);
      expect(one(mock, b.id)).toMatchObject({ status: 'PAID', due_date: today, amount: 300, payment_method: 'PIX' });
      expect(rowsOf(mock, 'Boleto E2E')).toHaveLength(1);

      await goTo(page, 'Contas a Pagar');
      await expect(line(page, 'Boleto E2E')).toContainText(br(today));
      await expect(line(page, 'Boleto E2E')).toContainText('Pago');
      await shot(page, `desktop-contas-a-pagar-${status}`);
    });

    test(`"Marcar como concluído" ${when} também grava a data de hoje`, async ({ page, db }) => {
      const mock = mustMock(db);
      const b = seed(mock, { due_date: plus(spDay(), offset), status });
      await login(page, 'owner');
      await open(page, 'Boletos');
      await line(page, 'Boleto E2E').getByTitle('Marcar como concluído').click();
      await expect(page.getByText(SUCCESS)).toHaveCount(1);
      expect(one(mock, b.id)).toMatchObject({ status: 'PAID', due_date: spDay() });
    });
  }

  test('à noite, quando o UTC já virou o dia, vale a data de Brasília', async ({ page, db }) => {
    const mock = mustMock(db);
    const night = new Date('2026-03-10T23:30:00-03:00');
    await page.clock.setFixedTime(night);
    const b = seed(mock, { date: '2026-03-01', due_date: '2026-03-20' });
    await login(page, 'owner');
    await open(page, 'Boletos');
    await line(page, 'Boleto E2E').getByTitle('Marcar como concluído').click();
    await expect(page.getByText(SUCCESS)).toBeVisible();
    expect(one(mock, b.id).due_date).toBe('2026-03-10');
  });

  test('pagamento parcial: parte paga com a data de hoje e saldo no vencimento original', async ({ page, db }) => {
    const mock = mustMock(db);
    const due = plus(spDay(), -5);
    const b = seed(mock, { due_date: due, status: 'LATE' });
    await login(page, 'owner');
    await open(page, 'Boletos');
    await line(page, 'Boleto E2E').getByTitle('Adicionar Pagamento').click();
    await payModal(page).getByLabel(/valor do pagamento/i).fill('100');
    await payModal(page).getByRole('button', { name: 'Confirmar Pagamento' }).click();
    await expect(page.getByText(SUCCESS)).toHaveCount(1);
    expect(one(mock, b.id)).toMatchObject({ amount: 200, due_date: due });
    expect(one(mock, b.id).status).not.toBe('PAID');
    const paid = rowsOf(mock, 'Boleto E2E').filter(t => t.id !== b.id);
    expect(paid).toHaveLength(1);
    expect(paid[0]).toMatchObject({ amount: 100, status: 'PAID', due_date: spDay(), payment_method: 'PIX', has_boleto: true });
  });

  test('banco recusa o pagamento: sem aviso de sucesso e o modal continua aberto', async ({ page, db }) => {
    const mock = mustMock(db);
    const b = seed(mock, {});
    await refuseWrites(page, 'PATCH');
    await login(page, 'owner');
    await open(page, 'Boletos');
    await line(page, 'Boleto E2E').getByTitle('Adicionar Pagamento').click();
    await payModal(page).getByRole('button', { name: 'Confirmar Pagamento' }).click();
    await expect(page.getByText(/erro ao registrar pagamento/i)).toBeVisible();
    await expect(payModal(page)).toBeVisible();
    await expect(page.getByText(SUCCESS)).toHaveCount(0);
    expect(one(mock, b.id).status).toBe('PENDING');
  });

  test('boleto pago em outro aparelho: avisa, não paga de novo e fecha o modal', async ({ page, db }) => {
    const mock = mustMock(db);
    const b = seed(mock, {});
    await login(page, 'owner');
    await open(page, 'Boletos');
    await line(page, 'Boleto E2E').getByTitle('Adicionar Pagamento').click();
    await expect(payModal(page)).toBeVisible();
    Object.assign(one(mock, b.id), { status: 'PAID', due_date: plus(spDay(), -1), payment_method: 'DINHEIRO' });
    await payModal(page).getByRole('button', { name: /confirmar pagamento/i }).click();
    await expect(page.getByText(/mudou em outra aba ou aparelho/i)).toBeVisible();
    await expect(payModal(page)).toHaveCount(0);
    await expect(page.getByText(SUCCESS)).toHaveCount(0);
    expect(one(mock, b.id)).toMatchObject({ due_date: plus(spDay(), -1), payment_method: 'DINHEIRO' });
    expect(rowsOf(mock, 'Boleto E2E')).toHaveLength(1);
  });

  test('banco recusa a cópia: sem aviso de salva, nada na lista e o formulário continua aberto', async ({ page, db }) => {
    const mock = mustMock(db);
    seed(mock, {});
    const total = mock.table('transactions').length;
    await refuseWrites(page, 'POST');
    await login(page, 'owner');
    await open(page, 'Boletos');
    await line(page, 'Boleto E2E').getByTitle('Duplicar').click();
    await copyModal(page).getByRole('button', { name: /^salvar$/i }).click();
    await expect(page.getByText('Erro ao salvar transação.')).toBeVisible();
    await expect(copyModal(page)).toBeVisible();
    await expect(copyModal(page).getByLabel(/descrição/i)).toHaveValue('Boleto E2E');
    await expect(page.getByText(/cópia salva/i)).toHaveCount(0);
    expect(mock.table('transactions')).toHaveLength(total);
  });

  test('boleto em aberto não vira pago pela edição; conta comum mantém a data editável', async ({ page, db }) => {
    const mock = mustMock(db);
    seed(mock, {});
    const plain = seed(mock, { description: 'Aluguel E2E', has_boleto: false });
    await login(page, 'owner');
    await open(page, 'Boletos');
    await line(page, 'Boleto E2E').click();
    const edit = page.getByRole('dialog', { name: 'Editar Lançamento' });
    await expect(edit.getByLabel('Status').locator('option')).toHaveText(['Pendente', 'Atrasado']);
    await edit.getByRole('button', { name: 'Cancelar' }).click();

    await open(page, 'Contas a Pagar');
    await expect(line(page, 'Aluguel E2E').getByTitle('Duplicar')).toHaveCount(0);
    await line(page, 'Aluguel E2E').getByTitle('Adicionar Pagamento').click();
    const chosen = plus(spDay(), -3);
    await payModal(page).getByLabel(/valor do pagamento/i).fill('50');
    await payModal(page).getByLabel('Data do Pagamento').fill(chosen);
    await payModal(page).getByRole('button', { name: 'Confirmar Pagamento' }).click();
    await expect(page.getByText(SUCCESS)).toBeVisible();
    expect(rowsOf(mock, 'Aluguel E2E').find(t => t.id !== plain.id)).toMatchObject({ amount: 50, due_date: chosen, status: 'PAID' });
  });

  test('duplicar: abre preenchido, edita valor e data, preserva os dados e monta 4 parcelas', async ({ page, db }) => {
    const mock = mustMock(db);
    const due = plus(spDay(), 3);
    const attachment = `${mock.stores[0].id}/original.pdf`;
    const supplier = uuid();
    const b = seed(mock, { due_date: due, attachment_url: attachment, supplier_id: supplier, account_type: 'FIXED', payment_method: 'BOLETO', installments_total: 1, current_installment: 1 });
    const before = { ...b };
    await login(page, 'owner');
    await open(page, 'Boletos');
    await line(page, 'Boleto E2E').getByTitle('Duplicar').click();
    const modal = copyModal(page);
    await expect(modal.getByLabel(/descrição/i)).toHaveValue('Boleto E2E');
    await expect(modal.getByLabel(/^valor \(r\$\)/i)).toHaveValue('300');
    await expect(modal.getByLabel('Data de Vencimento')).toHaveValue(plus(due, 30));
    await expect(modal.getByLabel('Status')).toHaveValue('PENDING');
    await expect(modal.getByText(/arquivo anexado/i)).toBeVisible();
    await shot(page, 'desktop-duplicar');
    expect(rowsOf(mock, 'Boleto E2E')).toHaveLength(1);

    const second = plus(due, 33);
    await modal.getByLabel(/^valor \(r\$\)/i).fill('310.5');
    await modal.getByLabel('Data de Vencimento').fill(second);
    await modal.getByRole('button', { name: /^salvar$/i }).click();
    await expect(page.getByText(`Cópia salva com vencimento em ${br(second)}.`)).toBeVisible();
    await expect.poll(() => rowsOf(mock, 'Boleto E2E').length).toBe(2);
    const copy = rowsOf(mock, 'Boleto E2E').find(t => t.id !== b.id)!;
    expect(copy).toMatchObject({ amount: 310.5, due_date: second, status: 'PENDING', type: 'EXPENSE', category: 'Geral', has_boleto: true, attachment_url: attachment, supplier_id: supplier, account_type: 'FIXED', payment_method: 'BOLETO' });

    for (const next of [plus(second, 30), plus(second, 60)]) {
      await line(page, br(plus(next, -30))).getByTitle('Duplicar').click();
      await expect(copyModal(page).getByLabel('Data de Vencimento')).toHaveValue(next);
      await copyModal(page).getByRole('button', { name: /^salvar$/i }).click();
      await expect(line(page, br(next))).toHaveCount(1);
    }
    await expect.poll(() => rowsOf(mock, 'Boleto E2E').length).toBe(4);
    await shot(page, 'desktop-4-parcelas');
    expect(one(mock, b.id)).toEqual(before);
    expect(mock.removedFiles).toEqual([]);
  });

  test('duplicar uma parcela fixa cria só um boleto, não a série', async ({ page, db }) => {
    const mock = mustMock(db);
    const due = plus(spDay(), 4);
    const total = mock.table('transactions').length;
    const b = seed(mock, { description: 'Parcela (2/5)', due_date: due, account_type: 'FIXED', installments_total: 5, current_installment: 2 });
    await login(page, 'owner');
    await open(page, 'Boletos');
    await line(page, 'Parcela (2/5)').getByTitle('Duplicar').click();
    await copyModal(page).getByRole('button', { name: /^salvar$/i }).click();
    await expect(line(page, 'Parcela')).toHaveCount(2);
    await expect.poll(() => mock.table('transactions').length).toBe(total + 2);
    expect(rowsOf(mock, 'Parcela (2/5)').find(t => t.id !== b.id)).toMatchObject({ due_date: plus(due, 30), account_type: 'FIXED', current_installment: 2, installments_total: 5 });
  });

  test('duplicar um boleto pago e cancelar: nada é criado e o arquivo do original fica', async ({ page, db }) => {
    const mock = mustMock(db);
    const attachment = `${mock.stores[0].id}/original.pdf`;
    const b = seed(mock, { status: 'PAID', attachment_url: attachment });
    const before = { ...b };
    const total = mock.table('transactions').length;
    await login(page, 'owner');
    await open(page, 'Boletos');
    await line(page, 'Boleto E2E').getByTitle('Duplicar').click();
    await expect(copyModal(page).getByLabel('Status')).toHaveValue('PENDING');
    await copyModal(page).locator('#boleto-upload').setInputFiles(pdf);
    await expect(page.getByText('Boleto enviado com sucesso!')).toBeVisible();
    await copyModal(page).getByRole('button', { name: /^cancelar$/i }).click();
    // Só o arquivo enviado nesta cópia sai.
    await expect.poll(() => mock.removedFiles).toEqual([mock.uploads[0]]);
    expect(mock.table('transactions')).toHaveLength(total);
    expect(one(mock, b.id)).toEqual(before);
  });

  test('duplicar a partir de Contas a Pagar avisa a data e onde está a cópia', async ({ page, db }) => {
    const mock = mustMock(db);
    seed(mock, { status: 'PAID' });
    await login(page, 'owner');
    await goTo(page, 'Contas a Pagar');
    await line(page, 'Boleto E2E').getByTitle('Duplicar').click();
    await copyModal(page).getByRole('button', { name: /^salvar$/i }).click();
    await expect(page.getByText(`Cópia salva com vencimento em ${br(plus(spDay(), 30))}. Ela está na tela Boletos.`)).toBeVisible();
    await expect.poll(() => rowsOf(mock, 'Boleto E2E').length).toBe(2);
  });

  test('criação individual continua criando um boleto só', async ({ page, db }) => {
    const mock = mustMock(db);
    await login(page, 'owner');
    await open(page, 'Boletos');
    await page.getByRole('button', { name: /novo lançamento/i }).click();
    const modal = page.getByRole('dialog', { name: 'Novo Boleto' });
    await modal.getByLabel(/descrição/i).fill('Boleto avulso');
    await modal.getByLabel(/^valor \(r\$\)/i).fill('80');
    await modal.getByLabel('Forma de Pagamento').selectOption('BOLETO');
    await modal.getByRole('button', { name: /^salvar$/i }).click();
    await expect(page.getByText('Novo lançamento adicionado!')).toBeVisible();
    await expect.poll(() => rowsOf(mock, 'Boleto avulso').length).toBe(1);
    expect(rowsOf(mock, 'Boleto avulso')[0]).toMatchObject({ amount: 80, status: 'PENDING', has_boleto: true, due_date: spDay(), payment_method: 'BOLETO' });
  });

  test('plano Início: boleto em aberto é pago por Contas a Pagar com a data de hoje', async ({ page, db }) => {
    const mock = mustMock(db);
    mock.stores[0].plan = 'inicio';
    const b = seed(mock, { description: 'Conta antiga', due_date: plus(spDay(), -40), status: 'LATE' });
    await login(page, 'owner');
    await open(page, 'Contas a Pagar');
    await line(page, 'Conta antiga').getByTitle('Adicionar Pagamento').click();
    await expect(payModal(page).locator('input[type="date"]')).toHaveCount(0);
    await payModal(page).getByRole('button', { name: 'Confirmar Pagamento' }).click();
    await expect(page.getByText(SUCCESS)).toBeVisible();
    expect(one(mock, b.id)).toMatchObject({ status: 'PAID', due_date: spDay() });
  });
});

test.describe('boletos no celular', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  const open = async (page: Page, screen: RegExp) => {
    await page.addInitScript(() => localStorage.setItem('COM_STILLO_VIEW_MODE', 'mobile'));
    await login(page, 'owner');
    await go(page, screen);
  };
  const go = async (page: Page, screen: RegExp) => {
    await page.getByRole('navigation', { name: /navegação principal/i }).getByRole('button', { name: 'Mais' }).click();
    await page.getByRole('button', { name: screen }).click();
  };
  const back = (page: Page) => page.getByRole('button', { name: /voltar para mais/i }).click();
  const item = (scope: Page | Locator, text: string | RegExp) => scope.getByRole('listitem').filter({ hasText: text });
  const payDialog = (page: Page) => page.getByRole('dialog', { name: 'Pagar Boleto' });
  const copyDialog = (page: Page) => page.getByRole('dialog', { name: 'Duplicar Boleto' });

  for (const [when, offset, status] of [['antes do vencimento', 12, 'PENDING'], ['depois de vencido', -40, 'LATE']] as const) {
    test(`pagar ${when} grava a data de hoje e aparece em Contas a Pagar`, async ({ page, db }) => {
      const mock = mustMock(db);
      const today = spDay();
      const b = seed(mock, { due_date: plus(today, offset), status });
      await open(page, /^boletos$/i);
      await item(page, 'Boleto E2E').getByRole('button', { name: /dar baixa/i }).click();
      await expect(payDialog(page).getByTestId('payment-date-today')).toContainText(`hoje, ${br(today)}`);
      await expect(payDialog(page).locator('input[type="date"]')).toHaveCount(0);
      await shot(page, `celular-pagar-${status}`);
      await payDialog(page).getByRole('button', { name: /confirmar pagamento/i }).click();
      await expect(page.getByText(SUCCESS)).toHaveCount(1);
      await expect(payDialog(page)).toHaveCount(0);
      expect(one(mock, b.id)).toMatchObject({ status: 'PAID', due_date: today, payment_method: 'BOLETO' });
      await back(page);
      await go(page, /contas a pagar/i);
      await expect(item(page, 'Boleto E2E')).toContainText(br(today));
      await shot(page, `celular-contas-a-pagar-${status}`);
    });
  }

  test('parcial de boleto; valor zero não paga e o campo para no saldo', async ({ page, db }) => {
    const mock = mustMock(db);
    const due = plus(spDay(), 9);
    const b = seed(mock, { due_date: due });
    await open(page, /^boletos$/i);
    await item(page, 'Boleto E2E').getByRole('button', { name: /dar baixa/i }).click();
    await payDialog(page).getByLabel(/valor/i).fill('301');
    await expect(payDialog(page).getByLabel(/valor/i)).toHaveValue('300');
    await payDialog(page).getByLabel(/valor/i).fill('0');
    await payDialog(page).getByRole('button', { name: /confirmar pagamento/i }).click();
    await expect(page.getByText(/informe um valor maior que zero/i)).toBeVisible();
    expect(one(mock, b.id)).toMatchObject({ amount: 300, status: 'PENDING' });
    await payDialog(page).getByLabel(/valor/i).fill('120');
    await payDialog(page).getByRole('button', { name: /confirmar pagamento/i }).click();
    await expect(page.getByText(SUCCESS)).toHaveCount(1);
    expect(one(mock, b.id)).toMatchObject({ amount: 180, due_date: due, status: 'PENDING' });
    expect(rowsOf(mock, 'Boleto E2E').find(t => t.id !== b.id)).toMatchObject({ amount: 120, status: 'PAID', due_date: spDay(), payment_method: 'BOLETO' });
  });

  test('parcial de conta comum grava a data e a forma escolhidas nos campos certos', async ({ page, db }) => {
    const mock = mustMock(db);
    const plain = seed(mock, { description: 'Aluguel E2E', has_boleto: false });
    await open(page, /contas a pagar/i);
    await expect(item(page, 'Aluguel E2E').getByRole('button', { name: /duplicar/i })).toHaveCount(0);
    await item(page, 'Aluguel E2E').getByRole('button', { name: /dar baixa/i }).click();
    const dialog = page.getByRole('dialog', { name: 'Registrar Pagamento' });
    const chosen = plus(spDay(), -2);
    await dialog.getByLabel(/valor/i).fill('75');
    await dialog.getByLabel('Forma').selectOption('DINHEIRO');
    await dialog.getByLabel('Data').fill(chosen);
    await dialog.getByRole('button', { name: /confirmar baixa/i }).click();
    await expect(page.getByText(SUCCESS)).toHaveCount(1);
    expect(one(mock, plain.id)).toMatchObject({ amount: 225, due_date: spDay() });
    expect(rowsOf(mock, 'Aluguel E2E').find(t => t.id !== plain.id)).toMatchObject({ amount: 75, status: 'PAID', due_date: chosen, payment_method: 'DINHEIRO' });
  });

  test('banco recusa o pagamento: sem aviso de sucesso e o modal continua aberto', async ({ page, db }) => {
    const mock = mustMock(db);
    const b = seed(mock, {});
    await refuseWrites(page, 'PATCH');
    await open(page, /^boletos$/i);
    await item(page, 'Boleto E2E').getByRole('button', { name: /dar baixa/i }).click();
    await payDialog(page).getByRole('button', { name: /confirmar pagamento/i }).click();
    await expect(page.getByText(/erro ao registrar pagamento/i)).toBeVisible();
    await expect(payDialog(page)).toBeVisible();
    await expect(page.getByText(SUCCESS)).toHaveCount(0);
    expect(one(mock, b.id).status).toBe('PENDING');
  });

  test('boleto pago em outro aparelho: avisa, não paga de novo e fecha o modal', async ({ page, db }) => {
    const mock = mustMock(db);
    const b = seed(mock, {});
    await open(page, /^boletos$/i);
    await item(page, 'Boleto E2E').getByRole('button', { name: /dar baixa/i }).click();
    await expect(payDialog(page)).toBeVisible();
    Object.assign(one(mock, b.id), { status: 'PAID', due_date: plus(spDay(), -1), payment_method: 'DINHEIRO' });
    await payDialog(page).getByRole('button', { name: /confirmar pagamento/i }).click();
    await expect(page.getByText(/mudou em outra aba ou aparelho/i)).toBeVisible();
    await expect(payDialog(page)).toHaveCount(0);
    await expect(page.getByText(SUCCESS)).toHaveCount(0);
    expect(one(mock, b.id)).toMatchObject({ due_date: plus(spDay(), -1), payment_method: 'DINHEIRO' });
    expect(rowsOf(mock, 'Boleto E2E')).toHaveLength(1);
  });

  test('banco recusa a cópia: sem aviso de salva, nada na lista e o formulário continua aberto', async ({ page, db }) => {
    const mock = mustMock(db);
    seed(mock, {});
    const total = mock.table('transactions').length;
    await refuseWrites(page, 'POST');
    await open(page, /^boletos$/i);
    await item(page, 'Boleto E2E').getByRole('button', { name: /duplicar/i }).click();
    await copyDialog(page).getByRole('button', { name: /salvar boleto/i }).click();
    await expect(page.getByText('Erro ao salvar transação.')).toBeVisible();
    await expect(copyDialog(page)).toBeVisible();
    await expect(copyDialog(page).getByLabel(/descrição/i)).toHaveValue('Boleto E2E');
    await expect(page.getByText(/cópia salva/i)).toHaveCount(0);
    expect(mock.table('transactions')).toHaveLength(total);
  });

  test('duplicar boleto pago: preenchido, edita valor e data, preserva os dados e monta a sequência', async ({ page, db }) => {
    const mock = mustMock(db);
    const due = spDay();
    const attachment = `${mock.stores[0].id}/original.pdf`;
    const supplier = uuid();
    const b = seed(mock, { status: 'PAID', attachment_url: attachment, supplier_id: supplier, payment_method: 'BOLETO', account_type: 'FIXED', installments_total: 1, current_installment: 1 });
    const before = { ...b };
    await open(page, /^boletos$/i);
    await expect(item(page, 'Boleto E2E').getByRole('button', { name: /duplicar/i })).toBeVisible();
    await shot(page, 'celular-lista');
    await assertNoHorizontalOverflow(page, 'Boletos (lista com Duplicar)');
    await assertTouchTargets44(page, 'Boletos (lista com Duplicar)');
    await item(page, 'Boleto E2E').getByRole('button', { name: /duplicar/i }).click();
    const dialog = copyDialog(page);
    await expect(dialog.getByLabel(/descrição/i)).toHaveValue('Boleto E2E');
    await expect(dialog.getByLabel(/^valor/i)).toHaveValue('300');
    await expect(dialog.getByLabel('Vencimento')).toHaveValue(plus(due, 30));
    await expect(dialog.getByText('Arquivo anexado')).toBeVisible();
    await assertTouchTargets44(page, 'Boletos (modal duplicar)', '[role="dialog"]');
    await shot(page, 'celular-duplicar');

    const second = plus(due, 35);
    await dialog.getByLabel(/^valor/i).fill('250');
    await dialog.getByLabel('Vencimento').fill(second);
    await dialog.getByRole('button', { name: /salvar boleto/i }).click();
    await expect(page.getByText(`Cópia salva com vencimento em ${br(second)}.`)).toBeVisible();
    await expect.poll(() => rowsOf(mock, 'Boleto E2E').length).toBe(2);
    expect(rowsOf(mock, 'Boleto E2E').find(t => t.id !== b.id)).toMatchObject({ amount: 250, due_date: second, status: 'PENDING', has_boleto: true, attachment_url: attachment, supplier_id: supplier, account_type: 'FIXED', payment_method: 'BOLETO' });

    await item(page, br(second)).getByRole('button', { name: /duplicar/i }).click();
    await expect(dialog.getByLabel('Vencimento')).toHaveValue(plus(second, 30));
    await dialog.getByRole('button', { name: /salvar boleto/i }).click();
    await expect.poll(() => rowsOf(mock, 'Boleto E2E').length).toBe(3);
    expect(one(mock, b.id)).toEqual(before);
    expect(mock.removedFiles).toEqual([]);
  });

  test('duplicar uma parcela fixa cria só um boleto, em Boletos e em Contas a Pagar', async ({ page, db }) => {
    const mock = mustMock(db);
    const due = spDay();
    const total = mock.table('transactions').length;
    seed(mock, { ...{ description: 'Parcela (2/5)', due_date: due, account_type: 'FIXED', installments_total: 5, current_installment: 2 }, status: 'PAID' });
    await open(page, /^boletos$/i);
    await item(page, 'Parcela (2/5)').getByRole('button', { name: /duplicar/i }).click();
    await copyDialog(page).getByRole('button', { name: /salvar boleto/i }).click();
    await expect(item(page, 'Parcela')).toHaveCount(2);
    await back(page);
    await go(page, /contas a pagar/i);
    await item(page, 'Parcela (2/5)').getByRole('button', { name: /duplicar/i }).click();
    await copyDialog(page).getByRole('button', { name: /^salvar$/i }).click();
    await expect(copyDialog(page)).toHaveCount(0);
    await expect.poll(() => mock.table('transactions').length).toBe(total + 3);
    for (const row of rowsOf(mock, 'Parcela (2/5)')) expect(row).toMatchObject({ current_installment: 2, installments_total: 5 });
  });

  test('trocar o anexo da cópia e cancelar não cria nada nem apaga o arquivo do original', async ({ page, db }) => {
    const mock = mustMock(db);
    seed(mock, { attachment_url: `${mock.stores[0].id}/original.pdf` });
    const total = mock.table('transactions').length;
    await open(page, /^boletos$/i);
    await item(page, 'Boleto E2E').getByRole('button', { name: /duplicar/i }).click();
    await copyDialog(page).locator('input[type="file"]').setInputFiles(pdf);
    await expect(page.getByText('Boleto enviado com sucesso!')).toBeVisible();
    await copyDialog(page).getByRole('button', { name: 'Cancelar' }).click();
    await expect.poll(() => mock.removedFiles).toEqual([mock.uploads[0]]);
    expect(mock.table('transactions')).toHaveLength(total);
  });

  test('editar em Contas a Pagar mantém anexo, fornecedor e forma de pagamento', async ({ page, db }) => {
    const mock = mustMock(db);
    const attachment = `${mock.stores[0].id}/original.pdf`;
    const b = seed(mock, { status: 'PAID', attachment_url: attachment, payment_method: 'PIX' });
    await open(page, /contas a pagar/i);
    await item(page, 'Boleto E2E').getByRole('button', { name: /boleto e2e/i }).first().click();
    const dialog = page.getByRole('dialog', { name: 'Editar Lançamento' });
    await dialog.getByLabel(/valor/i).fill('290');
    await dialog.getByRole('button', { name: /^salvar$/i }).click();
    await expect.poll(() => one(mock, b.id).amount).toBe(290);
    expect(one(mock, b.id)).toMatchObject({ attachment_url: attachment, payment_method: 'PIX' });
    expect(mock.removedFiles).toEqual([]);
  });

  test('plano Início: boleto em aberto é pago e duplicado em Contas a Pagar', async ({ page, db }) => {
    const mock = mustMock(db);
    mock.stores[0].plan = 'inicio';
    const b = seed(mock, { description: 'Conta antiga' });
    await open(page, /contas a pagar/i);
    await item(page, 'Conta antiga').getByRole('button', { name: /dar baixa/i }).click();
    const dialog = page.getByRole('dialog', { name: 'Registrar Pagamento' });
    await expect(dialog.locator('input[type="date"]')).toHaveCount(0);
    await dialog.getByRole('button', { name: /confirmar baixa/i }).click();
    await expect(page.getByText(SUCCESS)).toHaveCount(1);
    expect(one(mock, b.id)).toMatchObject({ status: 'PAID', due_date: spDay() });
    await item(page, 'Conta antiga').getByRole('button', { name: /duplicar/i }).click();
    await page.getByRole('dialog', { name: 'Duplicar Conta a Pagar' }).getByRole('button', { name: /^salvar$/i }).click();
    await expect(page.getByText(`Cópia salva com vencimento em ${br(plus(spDay(), 30))}.`)).toBeVisible();
    await expect.poll(() => rowsOf(mock, 'Conta antiga').length).toBe(2);
  });
});
