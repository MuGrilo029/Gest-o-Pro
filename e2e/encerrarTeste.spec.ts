import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { Page } from '@playwright/test';
import { test, expect, login } from './support/fixtures';
import { MockDb, uuid } from './support/supabaseMock';

/**
 * "Encerrar teste e contratar" (pedido do dono de 09/12): só o admin da plataforma, em Assinaturas.
 * Só no modo mock: a RPC admin_end_trial é simulada em e2e/support/supabaseMock.ts.
 */
const CAPTURE_DIR = process.env.E2E_CAPTURE_DIR || 'C:/Users/muril/OpenBot/Shared/gestao-pro-analise/encerrar-teste';
const capture = async (page: Page, name: string) => {
  mkdirSync(CAPTURE_DIR, { recursive: true });
  await page.screenshot({ path: path.join(CAPTURE_DIR, `${name}.png`), fullPage: false });
};

const DAY = 86400000;
const VIGENTE = 'Loja Teste Vigente';
const VENCIDO = 'Loja Teste Vencido';
const ENCERRADA = 'Loja Encerrada';
const EXCLUIDA = 'Loja Excluída';
const PAGA = 'Loja E2E Móveis';
const LABEL = 'Encerrar teste e contratar';

const mustMock = (db: MockDb | null): MockDb => { test.skip(!db, 'só no modo mock'); return db!; };

/** Lojas extras: teste vigente, teste vencido, encerrada pelo admin e com exclusão pendente. A paga vem do seed. */
const seed = (db: MockDb) => {
  const now = Date.now();
  const base = { ownerEmail: 'outro@e2e.test', createdAt: new Date(now - 3 * DAY).toISOString() };
  db.stores.push(
    { id: uuid(), name: VIGENTE, status: 'trial', plan: null, endsAt: new Date(now + 5 * DAY).toISOString(), ...base },
    { id: uuid(), name: VENCIDO, status: 'trial', plan: null, endsAt: new Date(now - 2 * DAY).toISOString(), ...base },
    { id: uuid(), name: ENCERRADA, status: 'expired', plan: 'inicio', endsAt: new Date(now - DAY).toISOString(), ...base },
    { id: uuid(), name: EXCLUIDA, status: 'trial', plan: null, endsAt: new Date(now + DAY).toISOString(), deletedAt: new Date(now).toISOString(), ...base },
  );
};

const store = (db: MockDb, name: string) => db.stores.find(s => s.name === name)!;
const endTrialCalls = (db: MockDb) => db.calls.filter(c => c.name === 'admin_end_trial');

const openFromRow = async (page: Page, name: string) => {
  await page.getByTestId('admin-store-row').filter({ hasText: name }).getByRole('button', { name: `${LABEL}: ${name}` }).click();
  const drawer = page.getByRole('dialog', { name: `Gerenciar ${name}` });
  await expect(drawer.getByTestId('end-trial-form')).toBeVisible();
  return drawer;
};

const start = async (page: Page, db: MockDb) => {
  seed(db);
  await login(page, 'admin');
  await expect(page.getByTestId('admin-panel')).toBeVisible();
  await expect(page.getByTestId('admin-store-row').first()).toBeVisible();
};

test.describe('encerrar teste e contratar (admin)', () => {
  test('botão só aparece em loja em teste, vigente ou vencido', async ({ page, db }) => {
    const mock = mustMock(db);
    await start(page, mock);

    for (const name of [VIGENTE, VENCIDO]) {
      await expect(page.getByRole('button', { name: `${LABEL}: ${name}` })).toBeVisible();
    }
    for (const name of [PAGA, ENCERRADA, EXCLUIDA]) {
      await expect(page.getByTestId('admin-store-row').filter({ hasText: name })).toBeVisible();
      await expect(page.getByRole('button', { name: `${LABEL}: ${name}` })).toHaveCount(0);
    }
    await capture(page, '01-botao-lista-desktop');

    // Ficha da loja paga: nem seção, nem aba.
    await page.getByTestId('admin-store-row').filter({ hasText: PAGA }).getByRole('button', { name: /gerenciar/i }).click();
    const paga = page.getByRole('dialog', { name: `Gerenciar ${PAGA}` });
    await expect(paga.getByRole('tab', { name: 'Assinatura' })).toBeVisible();
    await expect(paga.getByRole('tab', { name: 'Encerrar teste' })).toHaveCount(0);
    await expect(paga.getByRole('button', { name: LABEL })).toHaveCount(0);
    await paga.getByRole('button', { name: 'Fechar' }).click();

    // Ficha da loja em teste vencido: seção na aba Assinatura leva ao formulário.
    await page.getByTestId('admin-store-row').filter({ hasText: VENCIDO }).getByRole('button', { name: /gerenciar/i }).click();
    const vencido = page.getByRole('dialog', { name: `Gerenciar ${VENCIDO}` });
    await expect(vencido.getByRole('button', { name: LABEL })).toBeVisible();
    await capture(page, '02-botao-ficha-desktop');
    await vencido.getByRole('button', { name: LABEL }).click();
    await expect(vencido.getByTestId('end-trial-form')).toBeVisible();
    expect(endTrialCalls(mock)).toHaveLength(0);
  });

  test('plano padrão no mensal: confirma, a loja vira paga e a lista recarrega', async ({ page, db }) => {
    const mock = mustMock(db);
    await start(page, mock);
    const drawer = await openFromRow(page, VIGENTE);

    await expect(drawer.getByRole('radio', { name: 'Mensal', exact: true })).toBeChecked();
    await expect(drawer.getByLabel(/^Crescimento/)).toBeChecked();
    await expect(drawer.getByTestId('end-trial-total')).toContainText('R$ 99,00/mês');
    await capture(page, '03-formulario-desktop');

    await drawer.getByRole('button', { name: 'Continuar' }).click();
    const confirm = drawer.getByTestId('end-trial-confirm');
    await expect(confirm).toContainText(VIGENTE);
    await expect(confirm).toContainText('Crescimento');
    await expect(confirm).toContainText('Mensal');
    await expect(confirm.getByTestId('end-trial-price')).toHaveText('R$ 99,00/mês');
    await expect(confirm.getByTestId('end-trial-warning')).toHaveText('Os dias de teste restantes serão perdidos e a cobrança começa hoje.');
    // Sem ajustes de módulo na loja: sem o aviso.
    await expect(confirm.getByTestId('end-trial-overrides')).toHaveCount(0);
    await capture(page, '04-confirmacao-desktop');
    expect(endTrialCalls(mock)).toHaveLength(0);

    await confirm.getByRole('button', { name: 'Confirmar e contratar' }).click();
    const done = page.getByRole('alertdialog');
    await expect(done).toContainText(/teste encerrado.*plano crescimento \(mensal\), r\$ 99,00\/mês\. a cobrança começa hoje/i);
    await capture(page, '05-resultado-desktop');
    await done.getByRole('button', { name: 'OK' }).click();

    const calls = endTrialCalls(mock);
    expect(calls).toHaveLength(1);
    // Plano padrão: só loja, plano e ciclo (o servidor recusa valor, limite ou módulos).
    expect(calls[0].args).toEqual({ p_store: store(mock, VIGENTE).id, p_plan: 'crescimento', p_cycle: 'monthly' });
    expect(store(mock, VIGENTE)).toMatchObject({ status: 'active', plan: 'crescimento' });

    // Ficha e lista recarregadas: paga no plano escolhido, sem a ação.
    await expect(drawer.getByRole('tab', { name: 'Encerrar teste' })).toHaveCount(0);
    await expect(drawer.getByText('Ativa').first()).toBeVisible();
    await drawer.getByRole('button', { name: 'Fechar' }).click();
    const row = page.getByTestId('admin-store-row').filter({ hasText: VIGENTE });
    await expect(row).toContainText('Crescimento');
    await expect(row).toContainText('Ativa');
    await expect(page.getByRole('button', { name: `${LABEL}: ${VIGENTE}` })).toHaveCount(0);
    await capture(page, '06-lista-depois-desktop');
  });

  test('anual cobra 10x o mensal e o botão de confirmar não envia duas vezes', async ({ page, db }) => {
    const mock = mustMock(db);
    await start(page, mock);
    const drawer = await openFromRow(page, VENCIDO);

    await drawer.getByLabel(/^Avançado/).check();
    await expect(drawer.getByTestId('end-trial-total')).toContainText('R$ 199,00/mês');
    await drawer.getByLabel(/^Anual/).check();
    await expect(drawer.getByTestId('end-trial-total')).toContainText('R$ 1990,00/ano (10 mensalidades, vale 12 meses)');
    await drawer.getByRole('button', { name: 'Continuar' }).click();

    const confirm = drawer.getByTestId('end-trial-confirm');
    await expect(confirm).toContainText('Anual');
    await expect(confirm.getByTestId('end-trial-price')).toContainText('R$ 1990,00/ano');

    mock.faults.endTrialDelayMs = 1500;
    const send = confirm.getByRole('button', { name: 'Confirmar e contratar' });
    await send.click();
    const sending = confirm.getByRole('button', { name: /contratando/i });
    await expect(sending).toBeDisabled();
    await sending.click({ force: true });
    await expect(confirm.getByRole('button', { name: 'Cancelar' })).toBeDisabled();

    await expect(page.getByRole('alertdialog')).toContainText(/plano avançado \(anual\), r\$ 1990,00\/ano/i);
    expect(endTrialCalls(mock)).toHaveLength(1);
    expect(endTrialCalls(mock)[0].args).toEqual({ p_store: store(mock, VENCIDO).id, p_plan: 'avancado', p_cycle: 'yearly' });
    const s = store(mock, VENCIDO);
    expect(s).toMatchObject({ status: 'active', plan: 'avancado' });
    // 12 meses a partir de hoje.
    const months = (new Date(s.endsAt!).getTime() - Date.now()) / (30.4 * DAY);
    expect(months).toBeGreaterThan(11.5);
  });

  test('Personalizado reaproveita valor, limite e módulos e é só mensal', async ({ page, db }) => {
    const mock = mustMock(db);
    await start(page, mock);
    const drawer = await openFromRow(page, VIGENTE);

    // Anual escolhido antes: ao trocar para o Personalizado, volta para Mensal e o Anual some.
    await drawer.getByLabel(/^Anual/).check();
    await drawer.getByLabel(/^Personalizado/).check();
    await expect(drawer.getByLabel(/^Anual/)).toHaveCount(0);
    await expect(drawer.getByRole('radio', { name: 'Mensal', exact: true })).toBeChecked();
    await expect(drawer.getByTestId('end-trial-custom-cycle')).toHaveText('O plano Personalizado é só mensal.');

    const form = drawer.getByTestId('end-trial-custom-form');
    await expect(form).toBeVisible();
    const next = drawer.getByRole('button', { name: 'Continuar' });
    await expect(next).toBeDisabled();

    await form.getByLabel(/valor mensal/i).fill('150,00');
    await expect(form.getByLabel(/limite de vendedores/i)).toHaveValue('');
    await expect(next).toBeDisabled();
    await form.getByLabel(/limite de vendedores/i).selectOption('3');
    // Boletos sozinho vale: Financeiro é essencial e não vai na lista.
    await form.getByLabel('Boletos', { exact: true }).check();
    await expect(form.getByLabel('Financeiro (essencial)', { exact: true })).toBeChecked();
    await expect(drawer.getByTestId('end-trial-total')).toContainText('R$ 150,00/mês');
    await capture(page, '07-formulario-personalizado-desktop');

    await next.click();
    const confirm = drawer.getByTestId('end-trial-confirm');
    await expect(confirm).toContainText('Personalizado');
    await expect(confirm).toContainText('Mensal');
    await expect(confirm).toContainText('Até 3 vendedor(es) · 1 módulo(s) extra');
    await confirm.getByRole('button', { name: 'Confirmar e contratar' }).click();
    await expect(page.getByRole('alertdialog')).toContainText(/plano personalizado \(mensal\), r\$ 150,00\/mês/i);

    expect(endTrialCalls(mock)[0].args).toEqual({
      p_store: store(mock, VIGENTE).id, p_plan: 'customizado', p_cycle: 'monthly',
      p_custom_monthly_cents: 15000, p_custom_seller_limit: 3, p_custom_modules: ['boletos'],
    });
    expect(store(mock, VIGENTE)).toMatchObject({ status: 'active', plan: 'customizado', customLimit: 3, customCents: 15000 });
  });

  test('Personalizado só com os essenciais manda lista de módulos vazia', async ({ page, db }) => {
    const mock = mustMock(db);
    await start(page, mock);
    const drawer = await openFromRow(page, VIGENTE);
    await drawer.getByLabel(/^Personalizado/).check();
    const form = drawer.getByTestId('end-trial-custom-form');
    await form.getByLabel(/valor mensal/i).fill('0');
    await form.getByLabel(/limite de vendedores/i).selectOption('1');
    await drawer.getByRole('button', { name: 'Continuar' }).click();
    await drawer.getByTestId('end-trial-confirm').getByRole('button', { name: 'Confirmar e contratar' }).click();
    await expect(page.getByRole('alertdialog')).toContainText(/r\$ 0,00\/mês/i);
    expect(endTrialCalls(mock)[0].args.p_custom_modules).toEqual([]);
  });

  test('loja com ajustes de módulo do teste mostra o aviso na confirmação', async ({ page, db }) => {
    const mock = mustMock(db);
    seed(mock);
    mock.overrides.push({ storeId: store(mock, VIGENTE).id, module: 'reports', enabled: true });
    await login(page, 'admin');
    await expect(page.getByTestId('admin-store-row').first()).toBeVisible();
    const drawer = await openFromRow(page, VIGENTE);
    await drawer.getByRole('button', { name: 'Continuar' }).click();
    await expect(drawer.getByTestId('end-trial-overrides')).toHaveText(
      'Esta loja tem ajustes de módulo feitos no teste. Nos planos Início, Crescimento e Avançado eles continuam valendo; no Personalizado são removidos.',
    );
    await capture(page, '09-confirmacao-ajustes-modulo-desktop');
    expect(endTrialCalls(mock)).toHaveLength(0);
  });

  test('cancelar na confirmação não chama a RPC', async ({ page, db }) => {
    const mock = mustMock(db);
    await start(page, mock);
    const drawer = await openFromRow(page, VIGENTE);
    await drawer.getByLabel(/^Início/).check();
    await drawer.getByRole('button', { name: 'Continuar' }).click();
    await drawer.getByTestId('end-trial-confirm').getByRole('button', { name: 'Cancelar' }).click();

    await expect(drawer.getByTestId('end-trial-form')).toBeVisible();
    await expect(drawer.getByLabel(/^Início/)).toBeChecked();
    expect(endTrialCalls(mock)).toHaveLength(0);
    expect(store(mock, VIGENTE)).toMatchObject({ status: 'trial', plan: null });
  });

  test('erro do servidor aparece e nada some', async ({ page, db }) => {
    const mock = mustMock(db);
    await start(page, mock);
    mock.faults.endTrialError = 'Não foi possível encerrar o teste: a loja já tem cobrança em andamento.';
    const drawer = await openFromRow(page, VIGENTE);
    await drawer.getByRole('button', { name: 'Continuar' }).click();
    const confirm = drawer.getByTestId('end-trial-confirm');
    await confirm.getByRole('button', { name: 'Confirmar e contratar' }).click();

    await expect(confirm.getByRole('alert')).toHaveText('Não foi possível encerrar o teste: a loja já tem cobrança em andamento.');
    await expect(confirm.getByTestId('end-trial-price')).toHaveText('R$ 99,00/mês');
    await expect(confirm.getByRole('button', { name: 'Confirmar e contratar' })).toBeEnabled();
    await capture(page, '08-erro-desktop');
    expect(store(mock, VIGENTE)).toMatchObject({ status: 'trial', plan: null });
    await drawer.getByRole('button', { name: 'Fechar' }).click();
    await expect(page.getByRole('button', { name: `${LABEL}: ${VIGENTE}` })).toBeVisible();
  });

  test('390px: botão no cartão, formulário, confirmação e resultado', async ({ page, db }) => {
    const mock = mustMock(db);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.addInitScript(() => localStorage.setItem('COM_STILLO_VIEW_MODE', 'mobile'));
    seed(mock);
    await login(page, 'admin');
    await expect(page.getByTestId('admin-store-card').first()).toBeVisible();

    await expect(page.getByRole('button', { name: `${LABEL}: ${PAGA}` })).toHaveCount(0);
    await expect(page.getByRole('button', { name: `${LABEL}: ${ENCERRADA}` })).toHaveCount(0);
    const open = page.getByRole('button', { name: `${LABEL}: ${VIGENTE}` });
    await open.scrollIntoViewIfNeeded();
    await capture(page, '11-botao-390');
    await open.click();

    const drawer = page.getByRole('dialog', { name: `Gerenciar ${VIGENTE}` });
    await expect(drawer.getByTestId('end-trial-form')).toBeVisible();
    await drawer.getByLabel(/^Anual/).check();
    await expect(drawer.getByTestId('end-trial-total')).toContainText('R$ 990,00/ano');
    const noOverflow = await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
    expect(noOverflow).toBe(true);
    await capture(page, '12-formulario-390');

    await drawer.getByRole('button', { name: 'Continuar' }).click();
    const confirm = drawer.getByTestId('end-trial-confirm');
    await expect(confirm.getByTestId('end-trial-warning')).toBeVisible();
    await capture(page, '13-confirmacao-390');
    await confirm.getByRole('button', { name: 'Confirmar e contratar' }).click();
    await expect(page.getByRole('alertdialog')).toContainText(/plano crescimento \(anual\), r\$ 990,00\/ano/i);
    await capture(page, '14-resultado-390');
    expect(store(mock, VIGENTE)).toMatchObject({ status: 'active', plan: 'crescimento' });
  });
});
