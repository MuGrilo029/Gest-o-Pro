import { randomUUID } from 'node:crypto';
import { test, expect } from './support/fixtures';
import { assertNoHorizontalOverflow, assertTouchTargets44 } from './support/mobileAudit';
import { e2eMode } from './support/env';

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

/** Decisão 71: o papel ENTREGADOR vê só a tela de entregas no celular. Roda no mock (usuário criado no teste). */
test.describe('mobile 390px — Entregador (decisão 71)', () => {
  test.skip(e2eMode() !== 'mock', 'O usuário entregador é criado no banco falso.');

  test('entregador abre direto em Entregas, sem menu Mais, sem abas de venda e sem versão desktop', async ({ page, db }) => {
    const store = db!.stores[0];
    const userId = randomUUID();
    const email = 'entregador@e2e.test';
    const password = 'senha-entregador';
    db!.users.push({ id: userId, email, password, name: 'Entregador E2E' });
    db!.members.push({ storeId: store.id, userId, email, name: 'Entregador E2E', role: 'ENTREGADOR', permissions: [] });
    db!.overrides.push({ storeId: store.id, module: 'deliveries', enabled: true });
    db!.activeStore[userId] = store.id;

    await page.addInitScript(() => localStorage.setItem('COM_STILLO_VIEW_MODE', 'mobile'));
    await page.goto('/');
    await page.getByLabel(/e-?mail/i).first().fill(email);
    await page.getByLabel(/senha/i).first().fill(password);
    await page.getByRole('button', { name: /^entrar no sistema$/i }).click();

    await expect(page.getByTestId('mobile-deliveries')).toBeVisible();
    await expect(page.getByText('Entregador', { exact: true })).toBeVisible();
    await expect(page.getByRole('navigation', { name: /navegação principal/i })).toHaveCount(0);
    await expect(page.getByRole('button', { name: /^mais$/i })).toHaveCount(0);
    await expect(page.getByRole('button', { name: /usar versão desktop/i })).toHaveCount(0);

    await assertNoHorizontalOverflow(page, 'Entregador (entregas)');
    await assertTouchTargets44(page, 'Entregador (entregas)');
  });

  test('entregador marca em rota e entregue sem aviso de saldo, sem cancelar e sem excluir; 390px e alvos >= 44px', async ({ page, db }) => {
    const store = db!.stores[0];
    const userId = randomUUID();
    const email = 'entregador2@e2e.test';
    const password = 'senha-entregador';
    db!.users.push({ id: userId, email, password, name: 'Entregador E2E 2' });
    db!.members.push({ storeId: store.id, userId, email, name: 'Entregador E2E 2', role: 'ENTREGADOR', permissions: [] });
    db!.overrides.push({ storeId: store.id, module: 'deliveries', enabled: true });
    db!.activeStore[userId] = store.id;

    // Entrega ligada a uma venda com saldo em aberto: o entregador não deve ver nem ser avisado do saldo.
    const saleId = randomUUID();
    const today = new Date().toISOString().slice(0, 10);
    db!.table('sales').push({ id: saleId, date: new Date().toISOString(), total: 500, discount: 0, status: 'COMPLETED', payment_method: 'CASH', payment_type: 'FULL', customer_name: 'Cliente Entrega Courier', delivery_type: 'DELIVERY', remaining_status: 'PENDING', sale_items: [] });
    db!.table('deliveries').push({ id: randomUUID(), customer_name: 'Cliente Entrega Courier', address: 'Rua do Entregador, 10', date: today, status: 'PENDING', sale_id: saleId });

    await page.addInitScript(() => localStorage.setItem('COM_STILLO_VIEW_MODE', 'mobile'));
    await page.goto('/');
    await page.getByLabel(/e-?mail/i).first().fill(email);
    await page.getByLabel(/senha/i).first().fill(password);
    await page.getByRole('button', { name: /^entrar no sistema$/i }).click();

    const view = page.getByTestId('mobile-deliveries');
    await expect(view.getByText('Cliente Entrega Courier')).toBeVisible();
    await expect(view.getByText(/saldo em aberto/i)).toHaveCount(0);
    await assertNoHorizontalOverflow(page, 'Entregador (lista)');
    await assertTouchTargets44(page, 'Entregador (lista)');

    await view.getByRole('button', { name: /iniciar rota/i }).click();
    await expect(view.getByText('Em rota').first()).toBeVisible();

    await view.getByRole('button', { name: /^entregue$/i }).click();
    await expect(view.getByRole('dialog', { name: /saldo/i })).toHaveCount(0);
    await expect(view.getByText('Entregue').first()).toBeVisible();

    // Sem cancelar e sem excluir (decisões 69, 74 e 75 do dono: só gestão).
    await expect(page.getByRole('button', { name: /cancelar entrega/i })).toHaveCount(0);
    await expect(page.getByRole('button', { name: /^excluir$/i })).toHaveCount(0);
  });
});
