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
});
