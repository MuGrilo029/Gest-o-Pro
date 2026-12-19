import { Page } from '@playwright/test';
import { test, expect, login } from './support/fixtures';
import { MockDb, uuid } from './support/supabaseMock';

/** Fila de cadastros públicos (090): só o admin aprova (com plano) ou recusa. Só no modo mock. */
const mustMock = (db: MockDb | null): MockDb => { test.skip(!db, 'só no modo mock'); return db!; };

/** Cadastro público já com e-mail confirmado, esperando na fila. */
const pending = (db: MockDb, email: string, name: string, store: string, minutesAgo = 5) => {
  const u = { id: uuid(), email, password: 'senha-cadastro', name };
  db.users.push(u);
  const r = {
    id: uuid(), userId: u.id, email, fullName: name, storeName: store, status: 'pending' as const,
    createdAt: new Date(Date.now() - minutesAgo * 60000).toISOString(),
  };
  db.signupRequests.push(r);
  return { user: u, request: r };
};

const openQueue = async (page: Page) => {
  await login(page, 'admin');
  const fila = page.getByTestId('fila-cadastros');
  await expect(fila).toBeVisible();
  return fila;
};

const loginAs = async (page: Page, email: string, password: string) => {
  await page.goto('/');
  await page.getByLabel(/e-?mail/i).first().fill(email);
  await page.getByLabel(/senha/i).first().fill(password);
  await page.getByRole('button', { name: /^entrar no sistema$/i }).click();
};

for (const [nome, opts] of [
  ['desktop', {}],
  ['390px', { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }],
] as const) {
  test.describe(`Fila de cadastros (${nome})`, () => {
    test.use(opts as any);
    // No celular de verdade o app abre no modo mobile (sem a barra lateral por cima).
    if (nome === '390px') test.beforeEach(async ({ page }) => {
      await page.addInitScript(() => localStorage.setItem('COM_STILLO_VIEW_MODE', 'mobile'));
    });

    test('admin vê nome, e-mail e data dos pendentes', async ({ page, db }, testInfo) => {
      const mock = mustMock(db);
      pending(mock, 'ana@cadastro.test', 'Ana Souza', 'Móveis da Ana', 30);
      pending(mock, 'bruno@cadastro.test', 'Bruno Lima', 'Casa do Bruno', 5);
      const fila = await openQueue(page);
      await expect(fila.getByTestId('fila-contagem')).toHaveText('2');
      const itens = fila.getByTestId('fila-item');
      await expect(itens).toHaveCount(2);
      await expect(itens.nth(0)).toContainText('Ana Souza');
      await expect(itens.nth(0)).toContainText('ana@cadastro.test');
      await expect(itens.nth(0)).toContainText('Móveis da Ana');
      await expect(itens.nth(0)).toContainText(/\d{2}\/\d{2}\/\d{4}/);
      await fila.screenshot({ path: testInfo.outputPath(`fila-${nome}.png`) });
    });

    test('APROVAR: escolhe o plano, confirma e a loja nasce pronta', async ({ page, db }, testInfo) => {
      const mock = mustMock(db);
      const { user, request } = pending(mock, 'ana@cadastro.test', 'Ana Souza', 'Móveis da Ana');
      const fila = await openQueue(page);
      await fila.getByRole('button', { name: 'Aprovar cadastro de ana@cadastro.test' }).click();
      const form = fila.getByTestId('fila-form-aprovar');
      await form.getByRole('button', { name: /aprovar e criar loja/i }).click();

      const confirm = page.getByRole('alertdialog', { name: 'Aprovar cadastro' });
      await expect(confirm).toContainText('Ana Souza (ana@cadastro.test)');
      await expect(confirm).toContainText('"Móveis da Ana" no plano Teste, em teste');
      await page.screenshot({ path: testInfo.outputPath(`fila-confirmar-aprovar-${nome}.png`) });
      expect(mock.calls.filter(c => c.name === 'admin_approve_signup')).toHaveLength(0);
      await confirm.getByRole('button', { name: 'Aprovar' }).click();

      const pronto = page.getByRole('alertdialog', { name: 'Pronto' });
      await expect(pronto).toContainText('Cadastro aprovado');
      await pronto.getByRole('button', { name: 'OK' }).click();

      const call = mock.calls.find(c => c.name === 'admin_approve_signup')!;
      expect(call.args).toMatchObject({ p_request: request.id, p_plan: null, p_mode: 'trial', p_days: null, p_confirm_member: false });
      const store = mock.stores.find(s => s.name === 'Móveis da Ana')!;
      expect(store).toMatchObject({ status: 'trial' });
      expect(mock.members.find(m => m.storeId === store.id)).toMatchObject({ userId: user.id, role: 'OWNER' });
      expect(mock.table('admin_audit_logs').map(l => l.action)).toEqual(['signup_approved']);
      await expect(fila.getByTestId('fila-contagem')).toHaveText('0');
      await expect(fila).toContainText('Nenhum cadastro aguardando aprovação');
      await expect(page.getByTestId('admin-panel').getByText('Móveis da Ana').locator('visible=true').first()).toBeVisible();
    });

    test('cancelar a confirmação não aprova nada', async ({ page, db }) => {
      const mock = mustMock(db);
      pending(mock, 'ana@cadastro.test', 'Ana Souza', 'Móveis da Ana');
      const fila = await openQueue(page);
      await fila.getByRole('button', { name: 'Aprovar cadastro de ana@cadastro.test' }).click();
      await fila.getByRole('button', { name: /aprovar e criar loja/i }).click();
      await page.getByRole('alertdialog', { name: 'Aprovar cadastro' }).getByRole('button', { name: 'Cancelar' }).click();
      await expect(fila.getByTestId('fila-contagem')).toHaveText('1');
      expect(mock.calls.filter(c => c.name === 'admin_approve_signup')).toHaveLength(0);
      expect(mock.stores.find(s => s.name === 'Móveis da Ana')).toBeUndefined();
    });

    test('RECUSAR: confirma, sai da fila, apaga os dados pessoais do pedido e fica na auditoria', async ({ page, db }, testInfo) => {
      const mock = mustMock(db);
      const { user, request } = pending(mock, 'bruno@cadastro.test', 'Bruno Lima', 'Casa do Bruno');
      const fila = await openQueue(page);
      await fila.getByRole('button', { name: 'Recusar cadastro de bruno@cadastro.test' }).click();
      const confirm = page.getByRole('alertdialog', { name: 'Recusar cadastro' });
      await expect(confirm).toContainText('Os dados dela saem do pedido');
      await page.screenshot({ path: testInfo.outputPath(`fila-confirmar-recusar-${nome}.png`) });
      await confirm.getByRole('button', { name: 'Recusar' }).click();
      await expect(fila.getByTestId('fila-contagem')).toHaveText('0');
      expect(request.status).toBe('refused');
      expect(request).toMatchObject({ email: 'recusado', fullName: null, storeName: '' });
      expect(mock.users.find(u => u.id === user.id)).toBeTruthy();
      expect(mock.stores.find(s => s.name === 'Casa do Bruno')).toBeUndefined();
      expect(mock.table('admin_audit_logs').map(l => l.action)).toEqual(['signup_refused']);
    });

    test('pedido novo aparece na fila sem recarregar a página', async ({ page, db }) => {
      const mock = mustMock(db);
      const fila = await openQueue(page);
      await expect(fila.getByTestId('fila-contagem')).toHaveText('0');
      pending(mock, 'novo@cadastro.test', 'Novo Cliente', 'Loja Nova');
      // A fila consulta sozinha a cada 15 s.
      await expect(fila.getByTestId('fila-contagem')).toHaveText('1', { timeout: 25_000 });
    });

    test('recusado envia novo pedido e vê "em análise"', async ({ page, db }) => {
      const mock = mustMock(db);
      const refused = pending(mock, 'bruno@cadastro.test', 'Bruno Lima', 'Casa do Bruno');
      refused.request.status = 'refused' as any;
      await loginAs(page, 'bruno@cadastro.test', 'senha-cadastro');
      await expect(page.getByTestId('cadastro-recusado')).toContainText('não foi aprovado');
      await page.getByLabel('Nome da loja').fill('Casa Nova do Bruno');
      await page.getByRole('button', { name: 'Enviar novo pedido' }).click();
      await expect(page.getByTestId('cadastro-em-analise')).toBeVisible();
      const pendentes = mock.signupRequests.filter(r => r.userId === refused.user.id && r.status === 'pending');
      expect(pendentes).toHaveLength(1);
      expect(pendentes[0].storeName).toBe('Casa Nova do Bruno');
      expect(refused.request.userId).toBeNull();
    });

    test('conta que já é vendedora em outra loja: aviso e confirmação explícita', async ({ page, db }) => {
      const mock = mustMock(db);
      const vendedor = mock.users.find(u => u.email === 'vendedor1@e2e.test')!;
      mock.signupRequests.push({ id: uuid(), userId: vendedor.id, email: vendedor.email, fullName: 'Vendedor 1', storeName: 'Loja Própria', status: 'pending', createdAt: new Date().toISOString() });
      const fila = await openQueue(page);
      await fila.getByRole('button', { name: 'Aprovar cadastro de vendedor1@e2e.test' }).click();
      await expect(fila.getByTestId('fila-aviso-membro')).toBeVisible();
      await fila.getByRole('button', { name: /aprovar e criar loja/i }).click();
      const confirm = page.getByRole('alertdialog', { name: 'Aprovar cadastro' });
      await expect(confirm).toContainText('já participa de outra loja');
      await confirm.getByRole('button', { name: 'Aprovar' }).click();
      await page.getByRole('alertdialog', { name: 'Pronto' }).getByRole('button', { name: 'OK' }).click();
      expect(mock.calls.find(c => c.name === 'admin_approve_signup')!.args.p_confirm_member).toBe(true);
    });

    test('quem se cadastrou vê só "em análise", sem acesso à loja nem ao painel', async ({ page, db }, testInfo) => {
      const mock = mustMock(db);
      pending(mock, 'ana@cadastro.test', 'Ana Souza', 'Móveis da Ana');
      await loginAs(page, 'ana@cadastro.test', 'senha-cadastro');
      await expect(page.getByTestId('cadastro-em-analise')).toContainText('Móveis da Ana');
      await expect(page.getByTestId('cadastro-whatsapp')).toHaveAttribute('href', 'https://wa.me/5562994232948');
      await page.screenshot({ path: testInfo.outputPath(`fila-em-analise-${nome}.png`) });
      await expect(page.getByTestId('admin-panel')).toHaveCount(0);
      await expect(page.getByRole('button', { name: /^dashboard$/i })).toHaveCount(0);
    });

    test('aprovado enquanto espera: a tela entra sozinha, sem recarregar', async ({ page, db }) => {
      const mock = mustMock(db);
      const { user, request } = pending(mock, 'clara@cadastro.test', 'Clara Dias', 'Casa da Clara');
      await loginAs(page, 'clara@cadastro.test', 'senha-cadastro');
      await expect(page.getByTestId('cadastro-em-analise')).toContainText('Casa da Clara');
      // Admin aprova: cria a loja e o vínculo de dono, e o pedido vira approved (como a RPC faz).
      const store = { id: uuid(), name: 'Casa da Clara', status: 'trial' as const, plan: 'inicio', ownerEmail: user.email, endsAt: new Date(Date.now() + 3600000).toISOString(), createdAt: new Date().toISOString() };
      mock.stores.push(store as any);
      mock.members.push({ storeId: store.id, userId: user.id, email: user.email, name: user.name, role: 'OWNER', permissions: [] });
      request.status = 'approved' as any;
      // Sem recarregar: a consulta automática (5 s) faz a entrada.
      await expect(page.getByTestId('cadastro-em-analise')).toHaveCount(0, { timeout: 20000 });
      await expect(page.getByRole('main').getByRole('heading', { name: /Dashboard/ })).toBeVisible({ timeout: 10000 });
    });

    test('recusado vê "não aprovado" e continua sem acesso', async ({ page, db }, testInfo) => {
      const mock = mustMock(db);
      const refused = pending(mock, 'bruno@cadastro.test', 'Bruno Lima', 'Casa do Bruno');
      refused.request.status = 'refused' as any;
      await loginAs(page, 'bruno@cadastro.test', 'senha-cadastro');
      await expect(page.getByTestId('cadastro-recusado')).toContainText('não foi aprovado');
      await page.screenshot({ path: testInfo.outputPath(`fila-recusado-${nome}.png`) });
      await expect(page.getByTestId('admin-panel')).toHaveCount(0);
    });
  });
}
