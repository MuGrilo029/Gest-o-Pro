import { test, expect, login } from './support/fixtures';
import { assertNoHorizontalOverflow, assertTouchTargets44 } from './support/mobileAudit';

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

test.describe('mobile 390px — Relatórios', () => {
  test('abre pelo Mais, troca de relatório sem overflow e com alvos >= 44px', async ({ page, db }) => {
    // Relatórios é do plano Avançado (módulo reports).
    db!.stores[0].plan = 'avancado';
    await page.addInitScript(() => localStorage.setItem('COM_STILLO_VIEW_MODE', 'mobile'));
    await login(page, 'owner');

    const nav = page.getByRole('navigation', { name: /navegação principal/i });
    await nav.getByRole('button', { name: 'Mais' }).click();
    await page.getByRole('button', { name: /^relatórios$/i }).click();

    await expect(page.getByRole('button', { name: /voltar para mais/i })).toBeVisible();
    await expect(page.getByRole('button', { name: /^vendas$/i }).first()).toBeVisible();
    await assertNoHorizontalOverflow(page, 'Relatórios (início)');
    await assertTouchTargets44(page, 'Relatórios (início)', '.mobile-touch-44');

    await page.getByRole('button', { name: /^vendas$/i }).first().click();
    await assertNoHorizontalOverflow(page, 'Relatórios (vendas)');
    await assertTouchTargets44(page, 'Relatórios (vendas)', '.mobile-touch-44');
  });
});
