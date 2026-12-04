import { test, expect, login } from './support/fixtures';
import { assertNoHorizontalOverflow, assertTouchTargets44 } from './support/mobileAudit';

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

test.describe('mobile 390px — Orçamentos', () => {
  test('abre pelo Mais, mostra a lista sem overflow e com alvos >= 44px', async ({ page, db }) => {
    // Orçamentos é do plano Avançado (módulo quotes).
    db!.stores[0].plan = 'avancado';
    await page.addInitScript(() => localStorage.setItem('COM_STILLO_VIEW_MODE', 'mobile'));
    await login(page, 'owner');

    const nav = page.getByRole('navigation', { name: /navegação principal/i });
    await nav.getByRole('button', { name: 'Mais' }).click();
    await page.getByRole('button', { name: /^orçamentos$/i }).click();

    await expect(page.getByRole('button', { name: /voltar para mais/i })).toBeVisible();
    await expect(page.getByRole('button', { name: /^todos$/i }).first()).toBeVisible();
    await assertNoHorizontalOverflow(page, 'Orçamentos (lista)');
    await assertTouchTargets44(page, 'Orçamentos (lista)', '.mobile-touch-44');
  });
});
