import { test, expect, login } from './support/fixtures';
import { assertNoHorizontalOverflow } from './support/mobileAudit';

/**
 * Decisão 73: módulo de plano pago some do menu quando o plano da loja não o tem (desktop e mobile).
 * Loja do cenário E2E: plano Crescimento (sem Relatórios, Produção, Orçamentos e Entregas).
 */
const SEM_NO_PLANO = [/^relatórios$/i, /^produção$/i, /^orçamentos$/i, /^entregas$/i];

test.describe('menu por plano (decisão 73)', () => {
  test('desktop: módulos que o plano não tem não aparecem; os do plano aparecem', async ({ page }) => {
    await login(page, 'owner');
    await expect(page.getByRole('button', { name: /^contas a pagar$/i }).first()).toBeVisible();
    for (const label of SEM_NO_PLANO) {
      await expect(page.getByRole('button', { name: label })).toHaveCount(0);
    }
  });

  test.describe('mobile 390px', () => {
    test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

    test('menu Mais não lista módulos que o plano não tem', async ({ page }) => {
      await page.addInitScript(() => localStorage.setItem('COM_STILLO_VIEW_MODE', 'mobile'));
      await login(page, 'owner');

      const nav = page.getByRole('navigation', { name: /navegação principal/i });
      await nav.getByRole('button', { name: 'Mais' }).click();
      await expect(page.getByRole('heading', { name: 'Mais' })).toBeVisible();
      await expect(page.getByRole('button', { name: /^contas a pagar$/i })).toBeVisible();
      for (const label of SEM_NO_PLANO) {
        await expect(page.getByRole('button', { name: label })).toHaveCount(0);
      }
      await assertNoHorizontalOverflow(page, 'Menu Mais (plano Crescimento)');
    });
  });
});
