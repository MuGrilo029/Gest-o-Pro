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
// Editar: o aviso de sucesso e o fechamento do formulário esperam a resposta do banco.
const failedEdits = [
  ['banco recusa', /erro ao atualizar transação/i, async (page: Page) => { await refuseWrites(page, 'PATCH'); }],
  ['outro aparelho pagou tudo', /mudou em outra aba ou aparelho/i, async (_page: Page, row: any) => { Object.assign(row, { status: 'PAID', due_date: plus(spDay(), -1) }); }],
  ['outro aparelho pagou uma parte', /mudou em outra aba ou aparelho/i, async (_page: Page, row: any) => { row.amount = 120; }],
] as const;
/** Segura as gravações desse tipo até chamar a função devolvida. */
const holdWrites = async (page: Page, method: 'PATCH' | 'POST' | 'DELETE') => {
  let release = () => {};
  const gate = new Promise<void>(done => { release = done; });
  await page.route('**/rest/v1/transactions*', async route => { if (route.request().method() === method) await gate; await route.fallback(); });
  return () => release();
};
/** Clique que chega mesmo com outra janela por cima (teclado, leitor de tela); botão travado o ignora. */
const forceClick = (target: Locator) => target.evaluate(b => (b as HTMLElement).click());
/** Excluir durante a gravação da edição: travado; e o fim da gravação só fecha o formulário que foi salvo. */
const deleteWhileSaving = async (page: Page, db: MockDb, id: string, dialog: Locator, confirm: Locator, openOther: Locator) => {
  const release = await holdWrites(page, 'PATCH');
  await holdWrites(page, 'DELETE'); // a edição chega ao banco antes da exclusão
  const remove = dialog.getByRole('button', { name: 'Excluir' });
  const description = dialog.getByLabel(/descrição/i);
  await description.fill('Conta A editada');
  await dialog.getByRole('button', { name: /^salvar$/i }).click();
  await expect.soft(remove).toBeDisabled({ timeout: 2000 });
  await forceClick(remove);
  if (await confirm.isVisible()) await confirm.click(); // sem a trava, a exclusão passava
  await forceClick(openOther);
  if (await description.inputValue() === 'Conta B') await description.fill('Conta B digitada');
  const typed = await description.inputValue();
  expect.soft(typed, 'outro formulário não abre durante a gravação').toBe('Conta A editada');
  release();
  await expect(page.getByText(/lançamento atualizado/i)).toHaveCount(1);
  if (typed === 'Conta B digitada') await expect(description, 'o segundo formulário não pode fechar').toHaveValue(typed);
  await expect(dialog).toHaveCount(0);
  expect(one(db, id)?.description).toBe('Conta A editada');
  // Depois da gravação, o outro abre e continua aberto.
  await openOther.click();
  await expect(description).toHaveValue('Conta B');
  await description.fill('Conta B digitada');
  await expect(remove).toBeEnabled();
  await expect(description).toHaveValue('Conta B digitada');
};
/** Gravação recusada com a confirmação de exclusão já aberta: trava só enquanto grava e depois exclui. */
const deleteAfterRefusedSave = async (page: Page, db: MockDb, id: string, dialog: Locator, confirm: Locator) => {
  await refuseWrites(page, 'PATCH');
  const release = await holdWrites(page, 'PATCH');
  await dialog.getByRole('button', { name: 'Excluir' }).click();
  await expect(confirm).toBeEnabled();
  await dialog.locator('form').evaluate(f => (f as HTMLFormElement).requestSubmit());
  await expect(confirm).toBeDisabled();
  release();
  await expect(page.getByText(/erro ao atualizar transação/i)).toHaveCount(1);
  await expect(dialog.getByRole('button', { name: 'Excluir' })).toBeEnabled();
  expect(one(db, id)).toBeTruthy();
  await confirm.click();
  await expect(dialog).toHaveCount(0);
  await expect.poll(() => one(db, id)).toBeUndefined();
};
/** Segura o envio de anexos até chamar a função devolvida. */
const holdUploads = async (page: Page) => {
  let release = () => {};
  const gate = new Promise<void>(done => { release = done; });
  await page.route('**/storage/v1/object/boletos/**', async route => { if (route.request().method() === 'POST') await gate; await route.fallback(); });
  return () => release();
};
/** Dois cliques antes de a tela poder redesenhar: o pior caso do clique duplo. */
const doubleClick = (button: Locator) => button.evaluate(b => { (b as HTMLElement).click(); (b as HTMLElement).click(); });
const changeAttachment = async (page: Page, dialog: Locator, mode: 'remover' | 'trocar') => {
  if (mode === 'remover') return dialog.getByRole('button', { name: 'Remover' }).click();
  await dialog.locator('input[type="file"]').setInputFiles(pdf);
  await expect(page.getByText('Boleto enviado com sucesso!')).toBeVisible();
};
/** O original mantém o arquivo; a cópia fica sem anexo ou com o novo; nada é apagado. */
const expectAttachments = (db: MockDb, originalId: string, attachment: string, mode: 'remover' | 'trocar') => {
  const rows = rowsOf(db, 'Boleto E2E');
  expect(rows).toHaveLength(2);
  expect(one(db, originalId).attachment_url).toBe(attachment);
  const copy = rows.find(t => t.id !== originalId)!;
  if (mode === 'remover') expect(copy.attachment_url ?? null).toBeNull();
  else expect(`boletos/${copy.attachment_url}`).toBe(db.uploads[0]);
  expect(db.removedFiles).toEqual([]);
};
/** Todo aviso de baixa feita, inclusive o antigo "Boleto baixado como pago!": tem que aparecer um só. */
const SUCCESS = /pagamento de r\$ .* registrado|baixado como pago/i;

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

  test('cópia nasce pendente e não oferece Pago; Novo Boleto continua oferecendo', async ({ page, db }) => {
    const mock = mustMock(db);
    seed(mock, { status: 'PAID' });
    await login(page, 'owner');
    await open(page, 'Boletos');
    await line(page, 'Boleto E2E').getByTitle('Duplicar').click();
    await expect(copyModal(page).getByLabel('Status').locator('option')).toHaveText(['Pendente']);
    await copyModal(page).getByRole('button', { name: 'Cancelar' }).click();
    await page.getByRole('button', { name: /novo lançamento/i }).click();
    await expect(page.getByRole('dialog', { name: 'Novo Boleto' }).getByLabel('Status').locator('option')).toHaveText(['Pendente', 'Pago', 'Atrasado']);
  });

  for (const mode of ['remover', 'trocar'] as const) {
    test(`${mode} o anexo da cópia e salvar não mexe no arquivo do original`, async ({ page, db }) => {
      const mock = mustMock(db);
      const attachment = `${mock.stores[0].id}/original.pdf`;
      const b = seed(mock, { attachment_url: attachment });
      await login(page, 'owner');
      await open(page, 'Boletos');
      await line(page, 'Boleto E2E').getByTitle('Duplicar').click();
      await changeAttachment(page, copyModal(page), mode);
      await copyModal(page).getByRole('button', { name: /^salvar$/i }).click();
      await expect(page.getByText(/cópia salva/i)).toHaveCount(1);
      expectAttachments(mock, b.id, attachment, mode);
    });
  }

  test('dois cliques em Salvar criam uma cópia só; Salvar e Cancelar travam enquanto grava', async ({ page, db }) => {
    const mock = mustMock(db);
    seed(mock, {});
    const release = await holdWrites(page, 'POST');
    await login(page, 'owner');
    await open(page, 'Boletos');
    await line(page, 'Boleto E2E').getByTitle('Duplicar').click();
    await doubleClick(copyModal(page).getByRole('button', { name: /^salvar$/i }));
    await expect(copyModal(page).getByRole('button', { name: 'Salvando...' })).toBeDisabled();
    await expect(copyModal(page).getByRole('button', { name: 'Cancelar' })).toBeDisabled();
    release();
    await expect(copyModal(page)).toHaveCount(0);
    await expect(page.getByText(/cópia salva/i)).toHaveCount(1);
    expect(rowsOf(mock, 'Boleto E2E')).toHaveLength(2);
  });

  for (const [name, warning, fail] of failedEdits) {
    test(`editar e ${name}: avisa, mantém o formulário e não diz que atualizou`, async ({ page, db }) => {
      const mock = mustMock(db);
      const b = seed(mock, {});
      await login(page, 'owner');
      await open(page, 'Boletos');
      await line(page, 'Boleto E2E').click();
      const dialog = page.getByRole('dialog', { name: 'Editar Lançamento' });
      await dialog.getByLabel(/descrição/i).fill('Descrição nova');
      await fail(page, one(mock, b.id));
      const saved = { ...one(mock, b.id) };
      await dialog.getByRole('button', { name: /^salvar$/i }).click();
      await expect(page.getByText(warning)).toHaveCount(1);
      await expect(dialog.getByLabel(/descrição/i)).toHaveValue('Descrição nova');
      await expect(page.getByText(/lançamento atualizado/i)).toHaveCount(0);
      expect(one(mock, b.id)).toEqual(saved);
      // A tela já recarregou; salvar de novo com os valores antigos continua recusado.
      const retry = page.waitForResponse(r => r.request().method() === 'PATCH' && r.url().includes('/rest/v1/transactions'));
      await dialog.getByRole('button', { name: /^salvar$/i }).click();
      await retry;
      await expect(dialog.getByRole('button', { name: /^salvar$/i })).toBeEnabled();
      await expect(page.getByText(warning)).toBeVisible();
      await expect(page.getByText(/lançamento atualizado/i)).toHaveCount(0);
      expect(one(mock, b.id)).toEqual(saved);
    });
  }

  for (const screen of ['Boletos', 'Contas a Pagar'] as const) {
    const start = async (page: Page, mock: MockDb) => {
      const extra = { has_boleto: screen === 'Boletos' };
      const a = seed(mock, { description: 'Conta A', ...extra });
      seed(mock, { description: 'Conta B', ...extra });
      await login(page, 'owner');
      await open(page, screen);
      await line(page, 'Conta A').click();
      return { id: a.id, dialog: page.getByRole('dialog', { name: 'Editar Lançamento' }), confirm: page.getByRole('dialog', { name: 'Confirmar Exclusão' }).getByRole('button', { name: 'Confirmar Exclusão' }) };
    };

    test(`${screen}: Excluir trava enquanto a edição grava e outro formulário não é fechado`, async ({ page, db }) => {
      const mock = mustMock(db);
      const { id, dialog, confirm } = await start(page, mock);
      await deleteWhileSaving(page, mock, id, dialog, confirm, line(page, 'Conta B'));
    });

    test(`${screen}: gravação recusada devolve o Excluir`, async ({ page, db }) => {
      const mock = mustMock(db);
      const { id, dialog, confirm } = await start(page, mock);
      await deleteAfterRefusedSave(page, mock, id, dialog, confirm);
    });
  }

  test('cancelar durante o envio e abrir outro boleto: o arquivo não entra no outro', async ({ page, db }) => {
    const mock = mustMock(db);
    seed(mock, {});
    const attachment = `${mock.stores[0].id}/outro.pdf`;
    const other = seed(mock, { description: 'Outro boleto', attachment_url: attachment });
    const release = await holdUploads(page);
    await login(page, 'owner');
    await open(page, 'Boletos');
    await line(page, 'Boleto E2E').getByTitle('Duplicar').click();
    await copyModal(page).locator('#boleto-upload').setInputFiles(pdf);
    await expect(copyModal(page).getByText('Enviando...')).toBeVisible();
    await copyModal(page).getByRole('button', { name: 'Cancelar' }).click();
    await line(page, 'Outro boleto').click();
    const edit = page.getByRole('dialog', { name: 'Editar Lançamento' });
    await expect(edit).toBeVisible();
    release();
    // O envio que chegou tarde é apagado, sem tocar no formulário aberto.
    await expect.poll(() => mock.removedFiles).toHaveLength(1);
    expect(mock.removedFiles).toEqual(mock.uploads);
    await expect(page.getByText('Boleto enviado com sucesso!')).toHaveCount(0);
    await edit.getByLabel(/^valor \(r\$\)/i).fill('301');
    await edit.getByRole('button', { name: /^salvar$/i }).click();
    await expect.poll(() => one(mock, other.id).amount).toBe(301);
    expect(one(mock, other.id).attachment_url).toBe(attachment);
    expect(mock.removedFiles).toEqual(mock.uploads);
  });

  for (const screen of ['Boletos', 'Contas a Pagar']) {
    test(`${screen}: Cancelar e Fechar travam durante o pagamento`, async ({ page, db }) => {
      const mock = mustMock(db);
      seed(mock, { description: 'Conta A', has_boleto: screen === 'Boletos' });
      seed(mock, { description: 'Conta B', has_boleto: screen === 'Boletos' });
      const release = await holdWrites(page, 'PATCH');
      await login(page, 'owner');
      await open(page, screen);
      await line(page, 'Conta A').getByTitle('Adicionar Pagamento').click();
      await payModal(page).getByRole('button', { name: 'Confirmar Pagamento' }).click();
      await expect(payModal(page).getByRole('button', { name: 'Cancelar' })).toBeDisabled();
      await payModal(page).getByRole('button', { name: 'Fechar' }).click();
      await expect(payModal(page)).toContainText('Conta A');
      release();
      await expect(payModal(page)).toHaveCount(0);
      await expect(page.getByText(SUCCESS)).toHaveCount(1);
      await line(page, 'Conta B').getByTitle('Adicionar Pagamento').click();
      await expect(payModal(page)).toContainText('Conta B');
      await payModal(page).getByRole('button', { name: 'Cancelar' }).click();
      await expect(payModal(page)).toHaveCount(0);
    });
  }

  for (const allowed of [true, false]) {
    test(`colar arquivo ${allowed ? 'anexa para quem tem' : 'é ignorado para quem não tem'} acesso a boletos`, async ({ page, db }) => {
      const mock = mustMock(db);
      seed(mock, {});
      if (!allowed) await page.route('**/rest/v1/rpc/can_access_boletos', r => r.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: 'false' }));
      await login(page, 'owner');
      await open(page, 'Boletos');
      await line(page, 'Boleto E2E').getByTitle('Duplicar').click();
      if (allowed) await expect(copyModal(page).getByText('Selecionar Arquivo')).toBeVisible();
      else await expect(copyModal(page).getByText(/anexo disponível para o dono ou gerente/i)).toBeVisible();
      await page.evaluate(() => {
        const data = new DataTransfer();
        data.items.add(new File(['%PDF-1.4'], 'colado.pdf', { type: 'application/pdf' }));
        document.body.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
      });
      if (allowed) {
        await expect(page.getByText('Boleto enviado com sucesso!')).toBeVisible();
        expect(mock.uploads).toHaveLength(1);
      } else {
        await page.waitForTimeout(700); // tempo para um envio indevido aparecer
        expect([...mock.uploads, ...mock.refusedUploads]).toEqual([]);
      }
    });
  }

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
    const b = seed(mock, { description: 'Parcela (2/4)', due_date: due, account_type: 'FIXED', installments_total: 4, current_installment: 2 });
    await login(page, 'owner');
    await open(page, 'Boletos');
    await line(page, 'Parcela (2/4)').getByTitle('Duplicar').click();
    await copyModal(page).getByRole('button', { name: /^salvar$/i }).click();
    await expect(line(page, 'Parcela')).toHaveCount(2);
    await expect.poll(() => mock.table('transactions').length).toBe(total + 2);
    expect(one(mock, b.id).description).toBe('Parcela (2/4)');
    // O número da parcela não vai para a descrição da cópia.
    expect(rowsOf(mock, 'Parcela')).toHaveLength(1);
    expect(rowsOf(mock, 'Parcela')[0]).toMatchObject({ due_date: plus(due, 30), account_type: 'FIXED', current_installment: 2, installments_total: 4 });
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
      await page.getByLabel('Período').selectOption('ALL'); // o vencimento pode cair no mês seguinte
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
    await page.getByLabel('Período').selectOption('ALL');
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
    await page.getByLabel('Período').selectOption('ALL');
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
    seed(mock, { ...{ description: 'Parcela (2/4)', due_date: due, account_type: 'FIXED', installments_total: 4, current_installment: 2 }, status: 'PAID' });
    await open(page, /^boletos$/i);
    await page.getByLabel('Período').selectOption('ALL');
    await item(page, 'Parcela (2/4)').getByRole('button', { name: /duplicar/i }).click();
    await copyDialog(page).getByRole('button', { name: /salvar boleto/i }).click();
    await expect(item(page, 'Parcela')).toHaveCount(2);
    await back(page);
    await go(page, /contas a pagar/i);
    await item(page, 'Parcela (2/4)').getByRole('button', { name: /duplicar/i }).click();
    await copyDialog(page).getByRole('button', { name: /^salvar$/i }).click();
    await expect(copyDialog(page)).toHaveCount(0);
    await expect.poll(() => mock.table('transactions').length).toBe(total + 3);
    expect(rowsOf(mock, 'Parcela (2/4)')).toHaveLength(1);
    expect(rowsOf(mock, 'Parcela')).toHaveLength(2);
    for (const row of rowsOf(mock, 'Parcela')) expect(row).toMatchObject({ current_installment: 2, installments_total: 4 });
  });

  // Em Contas a Pagar aparecem os boletos já pagos; em Boletos, os em aberto.
  for (const [name, screen, status] of [['Boletos', /^boletos$/i, 'PENDING'], ['Contas a Pagar', /contas a pagar/i, 'PAID']] as const) {
    const openCopy = async (page: Page) => {
      await open(page, screen);
      await item(page, 'Boleto E2E').getByRole('button', { name: /duplicar/i }).click();
      await expect(copyDialog(page)).toBeVisible();
    };
    const save = (page: Page) => copyDialog(page).getByRole('button', { name: /^salvar/i });

    for (const mode of ['remover', 'trocar'] as const) {
      test(`${name}: ${mode} o anexo da cópia e salvar não mexe no arquivo do original`, async ({ page, db }) => {
        const mock = mustMock(db);
        const attachment = `${mock.stores[0].id}/original.pdf`;
        const b = seed(mock, { status, attachment_url: attachment });
        await openCopy(page);
        await changeAttachment(page, copyDialog(page), mode);
        await save(page).click();
        await expect(page.getByText(/cópia salva/i)).toHaveCount(1);
        expectAttachments(mock, b.id, attachment, mode);
      });
    }

    test(`${name}: dois cliques em Salvar criam uma cópia só`, async ({ page, db }) => {
      const mock = mustMock(db);
      seed(mock, { status });
      const release = await holdWrites(page, 'POST');
      await openCopy(page);
      await doubleClick(save(page));
      await expect(save(page)).toBeDisabled();
      await copyDialog(page).getByRole('button', { name: 'Cancelar' }).click();
      await expect(copyDialog(page)).toBeVisible();
      release();
      await expect(copyDialog(page)).toHaveCount(0);
      await expect(page.getByText(/cópia salva/i)).toHaveCount(1);
      expect(rowsOf(mock, 'Boleto E2E')).toHaveLength(2);
      expect(rowsOf(mock, 'Boleto E2E')[1].status).toBe('PENDING');
    });

    test(`${name}: trocar o anexo durante a gravação recusada não deixa a cópia com arquivo apagado`, async ({ page, db }) => {
      const mock = mustMock(db);
      const b = seed(mock, { status });
      let release = () => {};
      const gate = new Promise<void>(done => { release = done; });
      let refused = false;
      await page.route('**/rest/v1/transactions*', async route => {
        if (route.request().method() !== 'POST' || refused) return route.fallback();
        refused = true;
        await gate;
        await route.fulfill({ status: 500, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: '{"code":"42501","message":"falha simulada"}' });
      });
      await openCopy(page);
      await changeAttachment(page, copyDialog(page), 'trocar');
      await save(page).click();
      await expect(save(page)).toBeDisabled();
      const input = copyDialog(page).locator('input[type="file"]');
      await expect.soft(input).toBeDisabled({ timeout: 2000 });
      await expect.soft(copyDialog(page).getByRole('button', { name: 'Remover' })).toBeDisabled({ timeout: 2000 });
      // Arquivo que chega mesmo assim (seletor aberto antes de salvar): não pode ser enviado.
      const sent = page.waitForResponse(r => r.request().method() === 'POST' && r.url().includes('/storage/v1/object/boletos/'), { timeout: 3000 }).catch(() => null);
      await input.setInputFiles({ ...pdf, name: 'segundo.pdf' });
      expect.soft(await sent).toBeNull();
      release();
      await expect(page.getByText('Erro ao salvar transação.')).toBeVisible();
      await expect(input).toBeEnabled();
      await save(page).click();
      await expect(copyDialog(page)).toHaveCount(0);
      const copy = rowsOf(mock, 'Boleto E2E').find(t => t.id !== b.id)!;
      expect(mock.uploads).toContain(`boletos/${copy.attachment_url}`);
      expect(mock.removedFiles).not.toContain(`boletos/${copy.attachment_url}`);
      expect(mock.removedFiles).toEqual([]);
    });

    test(`${name}: cancelar durante o envio e abrir outra cópia não leva o arquivo junto`, async ({ page, db }) => {
      const mock = mustMock(db);
      seed(mock, { status });
      const attachment = `${mock.stores[0].id}/outro.pdf`;
      const other = seed(mock, { description: 'Outro boleto', status, attachment_url: attachment });
      const release = await holdUploads(page);
      await openCopy(page);
      await copyDialog(page).locator('input[type="file"]').setInputFiles(pdf);
      await expect(copyDialog(page).getByText('Enviando...')).toBeVisible();
      await copyDialog(page).getByRole('button', { name: 'Cancelar' }).click();
      await item(page, 'Outro boleto').getByRole('button', { name: /duplicar/i }).click();
      release();
      await expect.poll(() => mock.removedFiles).toHaveLength(1);
      expect(mock.removedFiles).toEqual(mock.uploads);
      await save(page).click();
      await expect.poll(() => rowsOf(mock, 'Outro boleto').length).toBe(2);
      for (const row of rowsOf(mock, 'Outro boleto')) expect(row.attachment_url).toBe(attachment);
      expect(one(mock, other.id).status).toBe(status);
      expect(mock.removedFiles).toEqual(mock.uploads);
    });
  }

  test('Contas a Pagar: banco recusa a cópia, sem aviso de salva e com o formulário e o anexo mantidos', async ({ page, db }) => {
    const mock = mustMock(db);
    seed(mock, { status: 'PAID' });
    const total = mock.table('transactions').length;
    await refuseWrites(page, 'POST');
    await open(page, /contas a pagar/i);
    await item(page, 'Boleto E2E').getByRole('button', { name: /duplicar/i }).click();
    await changeAttachment(page, copyDialog(page), 'trocar');
    await copyDialog(page).getByRole('button', { name: /^salvar$/i }).click();
    await expect(page.getByText('Erro ao salvar transação.')).toBeVisible();
    await expect(copyDialog(page).getByLabel(/descrição/i)).toHaveValue('Boleto E2E');
    await expect(copyDialog(page).getByText('Arquivo anexado')).toBeVisible();
    await expect(page.getByText(/cópia salva/i)).toHaveCount(0);
    expect(mock.table('transactions')).toHaveLength(total);
    expect(mock.removedFiles).toEqual([]);
  });

  for (const [name, screen, title] of [['Boletos', /^boletos$/i, 'Pagar Boleto'], ['Contas a Pagar', /contas a pagar/i, 'Registrar Pagamento']] as const) {
    test(`${name}: Cancelar e Fechar travam durante o pagamento`, async ({ page, db }) => {
      const mock = mustMock(db);
      seed(mock, { description: 'Conta A', has_boleto: name === 'Boletos' });
      seed(mock, { description: 'Conta B', has_boleto: name === 'Boletos' });
      const release = await holdWrites(page, 'PATCH');
      await open(page, screen);
      const dialog = page.getByRole('dialog', { name: title });
      await item(page, 'Conta A').getByRole('button', { name: /dar baixa/i }).click();
      await dialog.getByRole('button', { name: /confirmar/i }).click();
      await expect(dialog.getByRole('button', { name: 'Cancelar' })).toBeDisabled();
      await expect(dialog.getByRole('button', { name: 'Fechar' })).toBeDisabled();
      await page.mouse.click(195, 20); // fora do modal
      await expect(dialog).toContainText('Conta A');
      release();
      await expect(dialog).toHaveCount(0);
      await expect(page.getByText(SUCCESS)).toHaveCount(1);
      await item(page, 'Conta B').getByRole('button', { name: /dar baixa/i }).click();
      await expect(dialog).toContainText('Conta B');
      await dialog.getByRole('button', { name: 'Cancelar' }).click();
      await expect(dialog).toHaveCount(0);
    });
  }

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

  for (const [name, warning, fail] of failedEdits) {
    test(`Contas a Pagar: editar e ${name}: avisa, mantém o formulário e não diz que atualizou`, async ({ page, db }) => {
      const mock = mustMock(db);
      mock.stores[0].plan = 'inicio'; // neste plano o boleto em aberto aparece em Contas a Pagar
      const b = seed(mock, {});
      await open(page, /contas a pagar/i);
      await item(page, 'Boleto E2E').getByRole('button', { name: /boleto e2e/i }).first().click();
      const dialog = page.getByRole('dialog', { name: 'Editar Lançamento' });
      await dialog.getByLabel(/descrição/i).fill('Descrição nova');
      await fail(page, one(mock, b.id));
      const saved = { ...one(mock, b.id) };
      await dialog.getByRole('button', { name: /^salvar$/i }).click();
      await expect(page.getByText(warning)).toHaveCount(1);
      await expect(dialog.getByLabel(/descrição/i)).toHaveValue('Descrição nova');
      await expect(page.getByText(/lançamento atualizado/i)).toHaveCount(0);
      expect(one(mock, b.id)).toEqual(saved);
      // A tela já recarregou; salvar de novo com os valores antigos continua recusado.
      const retry = page.waitForResponse(r => r.request().method() === 'PATCH' && r.url().includes('/rest/v1/transactions'));
      await dialog.getByRole('button', { name: /^salvar$/i }).click();
      await retry;
      await expect(dialog.getByRole('button', { name: /^salvar$/i })).toBeEnabled();
      await expect(page.getByText(warning)).toBeVisible();
      await expect(page.getByText(/lançamento atualizado/i)).toHaveCount(0);
      expect(one(mock, b.id)).toEqual(saved);
    });
  }

  const editA = async (page: Page, mock: MockDb) => {
    const a = seed(mock, { description: 'Conta A', has_boleto: false });
    seed(mock, { description: 'Conta B', has_boleto: false });
    await open(page, /contas a pagar/i);
    await item(page, 'Conta A').getByRole('button', { name: /conta a/i }).first().click();
    return { id: a.id, dialog: page.getByRole('dialog', { name: 'Editar Lançamento' }), confirm: page.getByRole('dialog', { name: 'Confirmar Exclusão' }).getByRole('button', { name: 'Excluir' }) };
  };

  test('Contas a Pagar: Excluir trava enquanto a edição grava e outro formulário não é fechado', async ({ page, db }) => {
    const mock = mustMock(db);
    const { id, dialog, confirm } = await editA(page, mock);
    await deleteWhileSaving(page, mock, id, dialog, confirm, item(page, 'Conta B').getByRole('button', { name: /conta b/i }).first());
  });

  test('Contas a Pagar: gravação recusada devolve o Excluir', async ({ page, db }) => {
    const mock = mustMock(db);
    const { id, dialog, confirm } = await editA(page, mock);
    await deleteAfterRefusedSave(page, mock, id, dialog, confirm);
  });

  test('editar em Contas a Pagar mantém anexo, fornecedor e forma de pagamento', async ({ page, db }) => {
    const mock = mustMock(db);
    const attachment = `${mock.stores[0].id}/original.pdf`;
    const supplier = uuid();
    const b = seed(mock, { status: 'PAID', attachment_url: attachment, payment_method: 'PIX', supplier_id: supplier });
    await open(page, /contas a pagar/i);
    await item(page, 'Boleto E2E').getByRole('button', { name: /boleto e2e/i }).first().click();
    const dialog = page.getByRole('dialog', { name: 'Editar Lançamento' });
    await dialog.getByLabel(/valor/i).fill('290');
    await dialog.getByRole('button', { name: /^salvar$/i }).click();
    await expect.poll(() => one(mock, b.id).amount).toBe(290);
    expect(one(mock, b.id)).toMatchObject({ attachment_url: attachment, payment_method: 'PIX', supplier_id: supplier });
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
