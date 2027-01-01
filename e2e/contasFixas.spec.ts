import { Page } from '@playwright/test';
import { test, expect, login } from './support/fixtures';
import { MockDb, uuid } from './support/supabaseMock';
import { ligarContasFixas } from './support/contasFixasMock';
import { assertNoHorizontalOverflow, assertTouchTargets44 } from './support/mobileAudit';

/** Contas fixas por regra (migração 099). Só no modo mock, que segue o contrato e não prova o SQL. */
const HOJE = '2026-03-10';
const mustMock = (db: MockDb | null): MockDb => { test.skip(!db, 'só no modo mock'); return db!; };
const ligar = (db: MockDb | null) => { const mock = mustMock(db); ligarContasFixas(mock, HOJE); return mock; };
const chamadas = (db: MockDb, name: string) => db.calls.filter(c => c.name === name);
const contas = (db: MockDb, description: string) => db.table('transactions').filter(t => t.description === description).sort((a, b) => String(a.due_date).localeCompare(String(b.due_date)));

/** Regra já gravada, com as contas de janeiro a dezembro do ano. */
const semear = (db: MockDb, over: Record<string, unknown> = {}) => {
  const rule = { id: uuid(), description: 'Aluguel', category: 'Fixas', amount: 1500, due_day: 20, has_boleto: false, start_month: '2026-01-01', end_month: null, version: 1, last_request_id: null, ...over };
  const loja = 'store_id' in rule ? { store_id: rule.store_id } : {};
  db.table('recurring_bills').push(rule);
  for (let m = Number(String(rule.start_month).slice(5, 7)); m <= 12; m++) {
    const month = `2026-${String(m).padStart(2, '0')}-01`;
    const due = `${month.slice(0, 7)}-${rule.due_day}`;
    const id = uuid();
    db.table('transactions').push({ id, description: rule.description, category: rule.category, amount: rule.amount, type: 'EXPENSE', date: due, due_date: due, status: m < 3 ? 'PAID' : 'PENDING', has_boleto: rule.has_boleto, account_type: 'FIXED', ...loja });
    db.table('recurring_bill_months').push({ recurring_bill_id: rule.id, month, transaction_id: id, generated_amount: rule.amount, generated_due_date: due, generated_description: rule.description, generated_category: rule.category, generated_has_boleto: rule.has_boleto, ...loja });
  }
  return rule;
};

test.beforeEach(async ({ page }) => { await page.clock.setFixedTime(new Date(`${HOJE}T15:00:00Z`)); });

test.describe('contas fixas no computador', () => {
  const abrir = async (page: Page, screen = 'Contas a Pagar') => {
    await login(page, 'owner');
    const search = page.getByRole('searchbox', { name: /buscar tela no menu/i });
    await search.fill(screen);
    await search.press('Enter');
  };
  const nova = async (page: Page) => {
    await page.getByRole('button', { name: /novo lançamento/i }).click();
    return page.getByRole('dialog', { name: /nova conta a pagar/i });
  };
  const visao = (page: Page) => page.getByTestId('recurring-view');
  const linha = (page: Page, text: string) => page.getByTestId('recurring-rule').filter({ hasText: text });

  test('cadastra com prévia: aviso de atraso, começar no mês seguinte e contas até dezembro', async ({ page, db }) => {
    const mock = ligar(db);
    await abrir(page);
    const form = await nova(page);
    await form.getByLabel(/descrição/i).fill('Internet');
    await form.getByLabel(/valor/i).first().fill('120.5');
    await form.getByRole('radio', { name: 'Conta fixa' }).click();
    await form.getByLabel('Dia do vencimento').fill('5');
    await expect(form.getByText('Serão criadas 10 contas agora, total de R$ 1.205,00.')).toBeVisible();
    await expect(form.getByText('As contas de 2027 serão criadas em janeiro.')).toBeVisible();
    await form.getByRole('button', { name: 'Começar em abril de 2026' }).click();
    await expect(form.getByText('Serão criadas 9 contas agora, total de R$ 1.084,50.')).toBeVisible();
    await expect(form.getByText(/nasce atrasada/)).toHaveCount(0);
    await form.getByRole('button', { name: /^salvar/i }).click();
    await expect(page.getByText('Conta fixa salva: 9 contas criadas.')).toHaveCount(1);
    await expect(form).toHaveCount(0);
    expect(contas(mock, 'Internet').map(t => t.due_date)).toEqual(['04', '05', '06', '07', '08', '09', '10', '11', '12'].map(m => `2026-${m}-05`));
    expect(mock.table('recurring_bills')).toMatchObject([{ description: 'Internet', amount: 120.5, due_day: 5, start_month: '2026-04-01', end_month: null }]);
  });

  test('resposta perdida duas vezes: a tela não fecha, e salvar de novo não cria em dobro', async ({ page, db }) => {
    const mock = ligar(db);
    mock.contasFixas!.semResposta.create_recurring_bill = 2;
    await abrir(page);
    const form = await nova(page);
    await form.getByLabel(/descrição/i).fill('Internet');
    await form.getByLabel(/valor/i).first().fill('100');
    await form.getByRole('radio', { name: 'Conta fixa' }).click();
    await form.getByLabel('Dia do vencimento').fill('20');
    await form.getByRole('button', { name: /^salvar/i }).click();
    await expect(form.getByRole('alert')).toContainText('a repetição não cria nada em dobro');
    await form.getByRole('button', { name: /^salvar/i }).click();
    await expect(form).toHaveCount(0);
    const ids = chamadas(mock, 'create_recurring_bill').map(c => c.args.p_id);
    expect([ids.length, new Set(ids).size]).toEqual([3, 1]);
    expect(mock.table('recurring_bills')).toHaveLength(1);
    expect(contas(mock, 'Internet')).toHaveLength(10);
  });

  test('parcelada: datas pelo dia original, todas em aberto', async ({ page, db }) => {
    const mock = ligar(db);
    await abrir(page);
    const form = await nova(page);
    await form.getByLabel(/descrição/i).fill('Forno');
    await form.getByLabel(/valor/i).first().fill('50');
    await form.getByLabel(/data de vencimento|vencimento/i).first().fill('2026-03-31');
    await form.getByRole('radio', { name: 'Parcelada' }).click();
    await form.getByRole('button', { name: /^salvar/i }).click();
    await expect(form.getByRole('alert')).toContainText('Informe o número de parcelas');
    await form.getByLabel('Número de parcelas').fill('3');
    await expect(form.getByText('3 parcelas de R$ 50,00, total de R$ 150,00.')).toBeVisible();
    await form.getByRole('button', { name: /^salvar/i }).click();
    await expect(form).toHaveCount(0);
    expect(mock.table('transactions').filter(t => String(t.description).startsWith('Forno')).map(t => [t.description, t.due_date, t.status]).sort())
      .toEqual([['Forno (1/3)', '2026-03-31', 'PENDING'], ['Forno (2/3)', '2026-04-30', 'PENDING'], ['Forno (3/3)', '2026-05-31', 'PENDING']]);
  });

  test('visão do ano: situações, edição das próximas com prévia e versão mudada em outro aparelho', async ({ page, db }) => {
    const mock = ligar(db);
    const rule = semear(mock);
    contas(mock, 'Aluguel')[4].amount = 1400; // maio ajustado à mão
    await abrir(page);
    await page.getByRole('button', { name: 'Contas fixas' }).click();
    await expect(visao(page).getByText('1 ativa, R$ 1.500,00 por mês')).toBeVisible();
    await expect(linha(page, 'Aluguel').getByText('Pago', { exact: true })).toHaveCount(2);
    await expect(linha(page, 'Aluguel').getByText('A vencer')).toHaveCount(9);
    await expect(linha(page, 'Aluguel').getByText('Valor alterado')).toHaveCount(1);
    await page.screenshot({ path: test.info().outputPath('ano-desktop.png') });

    await linha(page, 'Aluguel').getByRole('button', { name: 'Editar Aluguel' }).click();
    const edit = page.getByRole('dialog', { name: 'Editar conta fixa' });
    await edit.getByLabel(/valor/i).fill('1600');
    await edit.getByRole('button', { name: 'Ver o que muda' }).click();
    await expect(edit.getByText('9 contas em aberto mudam, a partir de 03/2026.')).toBeVisible();
    await expect(edit.getByText('05/2026, vencimento 20/05/2026: valor, dados ou anexo alterados')).toBeVisible();
    await page.screenshot({ path: test.info().outputPath('previa-desktop.png') });
    expect(rule.amount).toBe(1500); // a prévia não grava
    rule.version = 2;
    await edit.getByRole('button', { name: 'Confirmar mudança' }).click();
    await expect(page.getByText(/mudou em outra aba ou aparelho/i)).toHaveCount(1);
    await expect(edit).toHaveCount(0);
    expect(rule.amount).toBe(1500);

    mock.contasFixas!.semResposta.update_recurring_bill = 1;
    await linha(page, 'Aluguel').getByRole('button', { name: 'Editar Aluguel' }).click();
    await edit.getByLabel(/valor/i).fill('1600');
    await edit.getByRole('button', { name: 'Ver o que muda' }).click();
    await edit.getByRole('button', { name: 'Confirmar mudança' }).click();
    await expect(page.getByText('Conta fixa atualizada.')).toHaveCount(1);
    expect(rule).toMatchObject({ amount: 1600, version: 3 }); // resposta perdida foi repetida sem mudar duas vezes
    expect(contas(mock, 'Aluguel').map(t => t.amount)).toEqual([1500, 1500, 1600, 1600, 1400, 1600, 1600, 1600, 1600, 1600, 1600, 1600]);
    await expect(linha(page, 'Aluguel').getByText('1.600,00', { exact: true })).toHaveCount(9);
  });

  test('logo depois de editar, a lista antiga não abre outra edição nem acusa mudança em outro aparelho', async ({ page, db }) => {
    const mock = ligar(db);
    const rule = semear(mock);
    await abrir(page);
    await page.getByRole('button', { name: 'Contas fixas' }).click();
    const encerrar = linha(page, 'Aluguel').getByRole('button', { name: /encerrar ou mudar o fim/i });
    await linha(page, 'Aluguel').getByRole('button', { name: 'Editar Aluguel' }).click();
    const edit = page.getByRole('dialog', { name: 'Editar conta fixa' });
    await edit.getByLabel(/valor/i).fill('1600');
    await edit.getByRole('button', { name: 'Ver o que muda' }).click();
    // Recarga da lista lenta: a regra na tela ainda é a versão anterior.
    await page.route(/\/rest\/v1\/recurring_bills\?/, async route => {
      await new Promise(r => setTimeout(r, 1500));
      await route.fallback();
    });
    await edit.getByRole('button', { name: 'Confirmar mudança' }).click();
    await expect(edit).toHaveCount(0);
    expect(rule.version).toBe(2);
    await encerrar.click();
    const fim = page.getByRole('dialog', { name: 'Encerrar ou mudar o fim' });
    await fim.getByRole('button', { name: 'Ver o que muda' }).click();
    await expect(fim.getByRole('button', { name: 'Confirmar' })).toBeVisible({ timeout: 5000 });
    await expect(page.getByText(/mudou em outra aba ou aparelho/i)).toHaveCount(0);
  });

  test('encerrar remove só as em aberto depois do fim; cancelar a que não começou', async ({ page, db }) => {
    const mock = ligar(db);
    semear(mock);
    semear(mock, { description: 'Seguro', start_month: '2026-06-01' });
    await abrir(page);
    await page.getByRole('button', { name: 'Contas fixas' }).click();
    await linha(page, 'Aluguel').getByRole('button', { name: /encerrar ou mudar o fim/i }).click();
    const fim = page.getByRole('dialog', { name: 'Encerrar ou mudar o fim' });
    await fim.getByLabel('Último mês com conta').selectOption('2026-06-01');
    await fim.getByRole('button', { name: 'Ver o que muda' }).click();
    await expect(fim.getByText('6 contas em aberto serão removidas.')).toBeVisible();
    expect(contas(mock, 'Aluguel')).toHaveLength(12);
    await fim.getByRole('button', { name: 'Confirmar' }).click();
    await expect(page.getByText('Último mês da conta fixa: junho de 2026.')).toHaveCount(1);
    expect(contas(mock, 'Aluguel')).toHaveLength(6);
    await expect(linha(page, 'Aluguel').getByText('Vai até 06/2026')).toBeVisible();

    await linha(page, 'Seguro').getByRole('button', { name: 'Cancelar Seguro' }).click();
    const cancelar = page.getByRole('dialog', { name: 'Cancelar conta fixa' });
    await cancelar.getByRole('button', { name: 'Ver o que muda' }).click();
    await expect(cancelar.getByText('7 contas em aberto serão removidas.')).toBeVisible();
    await cancelar.getByRole('button', { name: 'Cancelar conta fixa' }).click();
    await expect(linha(page, 'Seguro')).toHaveCount(0);
    expect(contas(mock, 'Seguro')).toHaveLength(0);
  });

  const pedirApagar = async (page: Page, text: string) => {
    await linha(page, text).getByRole('button', { name: `Apagar conta fixa ${text}` }).click();
    const apagar = page.getByRole('dialog', { name: 'Apagar conta fixa' });
    await expect(apagar.getByText(/O que some:.*futuros ainda não pagos/)).toBeVisible();
    await expect(apagar.getByText(/só sai da lista se a exclusão definitiva já estiver ativada/)).toBeVisible();
    await expect(apagar.getByText(/O que fica:.*pagos, os vencidos, os que vencem hoje e os alterados ou pagos em parte/)).toBeVisible();
    return apagar;
  };

  test('apagar conta fixa: diz o que sai e o que fica, apaga e some da lista', async ({ page, db }) => {
    const mock = ligar(db);
    semear(mock);
    contas(mock, 'Aluguel')[5].status = 'PAID';
    contas(mock, 'Aluguel')[6].amount = 99;
    await abrir(page);
    await page.getByRole('button', { name: 'Contas fixas' }).click();
    const apagar = await pedirApagar(page, 'Aluguel');
    await expect(apagar.getByText('8 contas em aberto serão removidas.')).toBeVisible();
    await expect(apagar.getByText('06/2026, vencimento 20/06/2026: paga')).toBeVisible();
    await expect(apagar.getByText('07/2026, vencimento 20/07/2026: valor, dados ou anexo alterados')).toBeVisible();
    expect(contas(mock, 'Aluguel')).toHaveLength(12);
    await page.screenshot({ path: test.info().outputPath('apagar-computador.png') });
    await apagar.getByRole('button', { name: 'Apagar conta fixa' }).click();
    await expect(page.getByText(/^Conta fixa apagada\. 8 lançamentos apagados\./)).toHaveCount(1);
    await expect(apagar).toHaveCount(0);
    await expect(linha(page, 'Aluguel')).toHaveCount(0);
    expect(contas(mock, 'Aluguel').map(t => t.due_date.slice(5, 7))).toEqual(['01', '02', '06', '07']);
    expect(mock.table('recurring_bills')).toHaveLength(0);
    expect(chamadas(mock, 'end_recurring_bill')).toHaveLength(0);
  });

  test('apagar a já encerrada: some da lista e os pagos ficam', async ({ page, db }) => {
    const mock = ligar(db);
    semear(mock, { end_month: '2026-02-01' });
    mock.tables.transactions = mock.table('transactions').filter(t => t.description !== 'Aluguel' || t.status === 'PAID');
    await abrir(page);
    await page.getByRole('button', { name: 'Contas fixas' }).click();
    await expect(linha(page, 'Aluguel').getByText('Encerrada em 02/2026')).toBeVisible();
    await expect(linha(page, 'Aluguel').getByRole('button', { name: /editar|encerrar/i })).toHaveCount(0);
    const apagar = await pedirApagar(page, 'Aluguel');
    await apagar.getByRole('button', { name: 'Apagar conta fixa' }).click();
    await expect(page.getByText(/^Conta fixa apagada\./)).toHaveCount(1);
    await expect(linha(page, 'Aluguel')).toHaveCount(0);
    expect(contas(mock, 'Aluguel')).toHaveLength(2);
  });

  test('banco sem a 101: apagar só cancela e avisa; na já cancelada, nada muda', async ({ page, db }) => {
    const mock = ligar(db);
    mock.contasFixas!.semExcluir = true;
    const rule = semear(mock);
    await abrir(page);
    await page.getByRole('button', { name: 'Contas fixas' }).click();
    const ativa = await pedirApagar(page, 'Aluguel');
    await expect(ativa.getByText(/ela é só cancelada e continua na lista, como encerrada ou cancelada\./)).toBeVisible();
    expect(chamadas(mock, 'delete_recurring_bill')).toHaveLength(0); // o aviso vem antes, sem tentar apagar
    await ativa.getByRole('button', { name: 'Apagar conta fixa' }).click();
    await expect(page.getByText(/foi só cancelada, porque a exclusão definitiva ainda não está ativada\. 10 lançamentos apagados\./)).toHaveCount(1);
    expect(rule.end_month).toBe('2026-02-01');
    await expect(linha(page, 'Aluguel').getByText('Encerrada em 02/2026')).toBeVisible();

    const encerrada = await pedirApagar(page, 'Aluguel');
    await expect(encerrada.getByText(/Se não estiver, nada muda e ela continua na lista\./)).toBeVisible();
    await encerrada.getByRole('button', { name: 'Apagar conta fixa' }).click();
    await expect(page.getByText(/^Nada mudou: esta conta fixa já estava encerrada ou cancelada/)).toHaveCount(1);
    await expect(linha(page, 'Aluguel')).toHaveCount(1);
    expect(chamadas(mock, 'end_recurring_bill')).toHaveLength(1);
  });

  test('outro erro ao apagar: a janela mostra o erro e nada é cancelado', async ({ page, db }) => {
    const mock = ligar(db);
    mock.contasFixas!.erroExcluir = '42883';
    const rule = semear(mock);
    await abrir(page);
    await page.getByRole('button', { name: 'Contas fixas' }).click();
    const apagar = await pedirApagar(page, 'Aluguel');
    await apagar.getByRole('button', { name: 'Apagar conta fixa' }).click();
    await expect(apagar.getByText('As contas fixas ainda não estão disponíveis nesta loja.')).toBeVisible();
    expect(rule.end_month).toBeNull();
    expect(contas(mock, 'Aluguel')).toHaveLength(12);
    expect(chamadas(mock, 'end_recurring_bill')).toHaveLength(0);
  });

  test('ao abrir uma conta da regra: salvar vale só para ela, e o valor digitado segue para as próximas', async ({ page, db }) => {
    const mock = ligar(db);
    const rule = semear(mock);
    await abrir(page);
    await page.getByRole('button', { name: 'Personalizado' }).click();
    await page.getByRole('row').filter({ hasText: 'Aluguel' }).filter({ hasText: '20/03/2026' }).click();
    const form = page.getByRole('dialog', { name: 'Editar Lançamento' });
    await expect(form.getByText(/vale só para esta/)).toBeVisible();
    await form.getByLabel(/valor/i).first().fill('1700');
    await form.getByRole('button', { name: 'Mudar esta e as próximas' }).click();
    const edit = page.getByRole('dialog', { name: 'Mudar esta e as próximas' });
    await expect(edit.getByLabel(/valor/i)).toHaveValue('1700');
    await edit.getByRole('button', { name: 'Ver o que muda' }).click();
    await expect(edit.getByText('10 contas em aberto mudam, a partir de 03/2026.')).toBeVisible();
    await edit.getByRole('button', { name: 'Confirmar mudança' }).click();
    await expect(edit).toHaveCount(0);
    expect(rule.amount).toBe(1700);
    expect(contas(mock, 'Aluguel').map(t => t.amount).slice(0, 4)).toEqual([1500, 1500, 1700, 1700]);
  });

  test('conta excluída aparece como excluída e não volta; mês não gerado é criado a pedido', async ({ page, db }) => {
    const mock = ligar(db);
    semear(mock);
    const [jan, , , abr] = mock.table('recurring_bill_months');
    mock.tables.transactions = mock.table('transactions').filter(t => t.id !== abr.transaction_id && t.id !== jan.transaction_id);
    abr.transaction_id = null;
    mock.tables.recurring_bill_months = mock.table('recurring_bill_months').filter(m => m !== jan);
    await abrir(page);
    await page.getByRole('button', { name: 'Contas fixas' }).click();
    await expect(linha(page, 'Aluguel').getByText('Excluída')).toHaveCount(1);
    await linha(page, 'Aluguel').getByRole('button', { name: 'Criar conta de janeiro de 2026' }).click();
    await page.getByRole('button', { name: 'Criar conta', exact: true }).click();
    await expect(page.getByText('Conta de janeiro de 2026 criada.')).toHaveCount(1);
    await expect(linha(page, 'Aluguel').getByText('Atrasado')).toHaveCount(1);
    expect(contas(mock, 'Aluguel')).toHaveLength(11);
  });

  test('A Pagar do Início e despesas dos Relatórios deixam os próximos meses à parte', async ({ page, db }) => {
    semear(ligar(db));
    await login(page, 'owner');
    await page.getByRole('button', { name: /^(este )?ano$/i }).first().click();
    await expect(page.getByText('A Pagar depois deste mês')).toBeVisible();
    await expect(page.getByText(/13\.500,00/).first()).toBeVisible();
  });

  test('geração do dia: uma vez por dia, e as contas novas aparecem', async ({ page, db }) => {
    const mock = ligar(db);
    mock.table('recurring_bills').push({ id: uuid(), description: 'Luz', category: 'Fixas', amount: 90, due_day: 12, has_boleto: false, start_month: '2026-01-01', end_month: null, version: 1 });
    await abrir(page);
    await expect(page.getByRole('row').filter({ hasText: 'Luz' })).toHaveCount(1);
    expect(contas(mock, 'Luz')).toHaveLength(10);
    await page.reload();
    await expect(page.getByRole('searchbox', { name: /buscar tela no menu/i })).toBeVisible();
    await page.waitForTimeout(500);
    expect(chamadas(mock, 'generate_my_recurring_bills')).toHaveLength(1);
  });

  test('banco sem a 099: nada de conta fixa na tela, e parcelada e avulsa continuam', async ({ page, db }) => {
    const mock = mustMock(db);
    await abrir(page);
    const form = await nova(page);
    await expect(form.getByRole('radio')).toHaveText(['Só uma vez', 'Parcelada']);
    await expect(page.getByRole('button', { name: 'Contas fixas' })).toHaveCount(0);
    await form.getByLabel(/descrição/i).fill('Avulsa');
    await form.getByLabel(/valor/i).first().fill('10');
    await form.getByRole('button', { name: /^salvar/i }).click();
    await expect(form).toHaveCount(0);
    expect(contas(mock, 'Avulsa')).toHaveLength(1);
    expect(chamadas(mock, 'generate_my_recurring_bills')).toHaveLength(0);
  });
});

test.describe('contas fixas no celular', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  const abrir = async (page: Page, screen: RegExp) => {
    await page.addInitScript(() => localStorage.setItem('COM_STILLO_VIEW_MODE', 'mobile'));
    await login(page, 'owner');
    await page.getByRole('navigation', { name: /navegação principal/i }).getByRole('button', { name: 'Mais' }).click();
    await page.getByRole('button', { name: screen }).click();
  };

  for (const [name, screen, botao, titulo, boleto] of [
    ['Contas a Pagar', /contas a pagar/i, /nova despesa/i, /novo lançamento/i, false],
    ['Boletos', /^boletos$/i, /novo boleto/i, /novo boleto/i, true],
  ] as const) {
    test(`${name}: cadastra, vê o ano, edita e encerra`, async ({ page, db }) => {
      const mock = ligar(db);
      await abrir(page, screen);
      await page.getByRole('button', { name: botao }).click();
      const form = page.getByRole('dialog', { name: titulo });
      await form.getByLabel(/descrição/i).fill('Aluguel');
      await form.getByLabel(/valor/i).fill('1500');
      await form.getByRole('radio', { name: 'Conta fixa' }).click();
      await form.getByLabel('Dia do vencimento').fill('5');
      await expect(form.getByText('Serão criadas 10 contas agora, total de R$ 15.000,00.')).toBeVisible();
      await assertTouchTargets44(page, `${name} (conta fixa)`, '[role="dialog"]');
      await assertNoHorizontalOverflow(page, `${name} (conta fixa)`);
      await page.waitForTimeout(400);
      await page.screenshot({ path: test.info().outputPath('cadastro-celular.png') });
      await form.getByRole('button', { name: /salvar/i }).click();
      await expect(form).toHaveCount(0);
      expect(contas(mock, 'Aluguel')).toHaveLength(10);
      expect(contas(mock, 'Aluguel').every(t => t.has_boleto === boleto)).toBe(true);

      // Depois de salvar, a visão do ano abre sozinha.
      const regra = page.getByTestId('recurring-rule');
      await expect(regra.getByText('Atrasado')).toHaveCount(1);
      await expect(regra.getByText('Fora do período')).toHaveCount(2);
      await assertTouchTargets44(page, `${name} (ano)`);
      await assertNoHorizontalOverflow(page, `${name} (ano)`);
      await page.screenshot({ path: test.info().outputPath('ano-celular.png') });

      await regra.getByRole('button', { name: 'Editar Aluguel' }).click();
      const edit = page.getByRole('dialog', { name: 'Editar conta fixa' });
      await edit.getByLabel(/valor/i).fill('1600');
      await assertTouchTargets44(page, `${name} (editar)`, '[role="dialog"]');
      await edit.getByRole('button', { name: 'Ver o que muda' }).click();
      await expect(edit.getByText('03/2026, vencimento 05/03/2026: já venceu')).toBeVisible();
      await page.screenshot({ path: test.info().outputPath('previa-celular.png') });
      await edit.getByRole('button', { name: 'Confirmar mudança' }).click();
      await expect(edit).toHaveCount(0);
      expect(contas(mock, 'Aluguel').map(t => t.amount).slice(0, 3)).toEqual([1500, 1600, 1600]);

      await regra.getByRole('button', { name: /encerrar ou mudar o fim/i }).click();
      const fim = page.getByRole('dialog', { name: 'Encerrar ou mudar o fim' });
      await fim.getByRole('button', { name: 'Ver o que muda' }).click();
      await fim.getByRole('button', { name: 'Confirmar' }).click();
      await expect(fim).toHaveCount(0);
      expect(contas(mock, 'Aluguel')).toHaveLength(1);
    });
  }

  test('abrir a conta no celular oferece mudar as próximas', async ({ page, db }) => {
    const mock = ligar(db);
    const rule = semear(mock);
    await abrir(page, /contas a pagar/i);
    await page.getByRole('listitem').filter({ hasText: 'Aluguel' }).getByRole('button', { name: /aluguel/i }).first().click();
    const form = page.getByRole('dialog', { name: 'Editar Lançamento' });
    await form.getByRole('button', { name: 'Mudar esta e as próximas' }).click();
    const edit = page.getByRole('dialog', { name: 'Mudar esta e as próximas' });
    await edit.getByLabel('Dia do vencimento').fill('25');
    await edit.getByRole('button', { name: 'Ver o que muda' }).click();
    await edit.getByRole('button', { name: 'Confirmar mudança' }).click();
    await expect(edit).toHaveCount(0);
    expect(rule.due_day).toBe(25);
    expect(contas(mock, 'Aluguel').slice(1, 4).map(t => t.due_date)).toEqual(['2026-02-20', '2026-03-25', '2026-04-25']);
  });

  test('abrir a conta no celular oferece apagar a conta fixa', async ({ page, db }) => {
    const mock = ligar(db);
    semear(mock);
    await abrir(page, /contas a pagar/i);
    await page.getByRole('listitem').filter({ hasText: 'Aluguel' }).getByRole('button', { name: /aluguel/i }).first().click();
    const form = page.getByRole('dialog', { name: 'Editar Lançamento' });
    await form.getByRole('button', { name: 'Apagar conta fixa' }).click();
    const apagar = page.getByRole('dialog', { name: 'Apagar conta fixa' });
    await expect(apagar.getByText('10 contas em aberto serão removidas.')).toBeVisible();
    await assertTouchTargets44(page, 'apagar conta fixa', '[role="dialog"]');
    await assertNoHorizontalOverflow(page, 'apagar conta fixa');
    await page.waitForTimeout(400);
    await page.screenshot({ path: test.info().outputPath('apagar-celular.png') });
    await apagar.getByRole('button', { name: 'Apagar conta fixa' }).click();
    await expect(apagar).toHaveCount(0);
    expect(contas(mock, 'Aluguel')).toHaveLength(2);
    expect(mock.table('recurring_bills')).toHaveLength(0);
  });

  test('Boletos abre no mês atual, mostra os atrasados e avisa dos outros meses', async ({ page, db }) => {
    semear(ligar(db), { has_boleto: true });
    await abrir(page, /^boletos$/i);
    await expect(page.getByRole('listitem').filter({ hasText: 'Aluguel' })).toHaveCount(1);
    await page.getByRole('button', { name: /ver todos/i }).click();
    await expect(page.getByRole('listitem').filter({ hasText: 'Aluguel' })).toHaveCount(12);
  });
});

/** Trocar de loja com a leitura da loja anterior ainda a caminho não pode levar as contas fixas dela para a outra. */
test.describe('troca de loja', () => {
  const LOJA_B = 'loja-2-e2e';

  const duasLojas = (db: MockDb | null) => {
    const mock = ligar(db);
    const lojaA = mock.stores[0];
    const dono = mock.members.find(m => m.storeId === lojaA.id && m.role === 'OWNER')!;
    mock.members.push({ ...dono, storeId: LOJA_B });
    mock.stores.push({ ...lojaA, id: LOJA_B, name: 'Outra Loja E2E' });
    semear(mock, { description: 'Aluguel da loja A', store_id: lojaA.id });
    semear(mock, { description: 'Internet da loja B', amount: 120, store_id: LOJA_B });
    return { mock, lojaA };
  };

  /** Prende a lista de regras pedida com a loja A ativa. O conteúdo é o da A, mesmo entregue depois da troca. */
  const prenderLeitura = async (page: Page, mock: MockDb, lojaA: string) => {
    let soltar!: () => void;
    const liberada = new Promise<void>(resolve => { soltar = resolve; });
    const estado = { presas: 0, entregues: 0 };
    await page.route(/\/rest\/v1\/recurring_bills\?.*select=\*/, async route => {
      if (mock.activeStore[mock.currentUserId!] !== lojaA) return route.fallback();
      const body = JSON.stringify(mock.table('recurring_bills').filter(r => r.store_id === lojaA));
      estado.presas++;
      await liberada;
      await route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body });
      estado.entregues++;
    });
    const entregar = async () => {
      expect(estado).toEqual({ presas: estado.presas, entregues: 0 });
      soltar();
      await expect.poll(() => estado.entregues).toBe(estado.presas);
      await page.waitForTimeout(500); // tempo para a tela usar a resposta, se fosse usar
    };
    return { estado, entregar };
  };

  for (const celular of [false, true]) {
    const abrirContasFixas = async (page: Page) => {
      if (celular) {
        await page.getByRole('navigation', { name: /navegação principal/i }).getByRole('button', { name: 'Mais' }).click();
        await page.getByRole('button', { name: /contas a pagar/i }).click();
      } else {
        const search = page.getByRole('searchbox', { name: /buscar tela no menu/i });
        await search.fill('Contas a Pagar');
        await search.press('Enter');
      }
      await page.getByRole('button', { name: 'Contas fixas', exact: true }).click();
      await expect(page.getByTestId('recurring-view')).toBeVisible();
    };
    const irParaLojaB = async (page: Page, mock: MockDb) => {
      if (celular) await page.getByRole('button', { name: 'Voltar para Mais' }).click();
      await page.getByRole('combobox', { name: 'Loja ativa' }).selectOption(LOJA_B);
      await expect.poll(() => mock.activeStore[mock.currentUserId!]).toBe(LOJA_B);
      await expect(page.getByTestId('recurring-view')).toHaveCount(0);
    };

    test.describe(celular ? 'celular' : 'computador', () => {
      if (celular) test.use({ viewport: { width: 390, height: 844 } });

      for (const antes of [true, false]) {
        test(`resposta da loja A chega ${antes ? 'antes' : 'depois'} de abrir a tela na loja B: só aparece a conta da B`, async ({ page, db }) => {
          const { mock, lojaA } = duasLojas(db);
          if (celular) await page.addInitScript(() => localStorage.setItem('COM_STILLO_VIEW_MODE', 'mobile'));
          await login(page, 'owner');
          const { estado, entregar } = await prenderLeitura(page, mock, lojaA.id);
          await abrirContasFixas(page);
          await expect.poll(() => estado.presas).toBeGreaterThan(0);

          await irParaLojaB(page, mock);
          if (antes) await entregar();
          await abrirContasFixas(page);
          const regras = page.getByTestId('recurring-rule');
          await expect(regras.filter({ hasText: 'Internet da loja B' })).toHaveCount(1);
          if (!antes) await entregar();

          await expect(regras).toHaveCount(1);
          await expect(regras).toContainText('Internet da loja B');
          await expect(page.getByText('Aluguel da loja A')).toHaveCount(0);
        });
      }
    });
  }
});
