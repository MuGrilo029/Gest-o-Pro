import { test, expect, login } from './support/fixtures';
import { assertNoHorizontalOverflow, assertTouchTargets44 } from './support/mobileAudit';

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

test.describe('mobile 390px — Configurações', () => {
  test('abre pelo Mais com troca de senha própria (decisão 67), sem overflow e com alvos >= 44px', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('COM_STILLO_VIEW_MODE', 'mobile'));
    await login(page, 'owner');

    const nav = page.getByRole('navigation', { name: /navegação principal/i });
    await nav.getByRole('button', { name: 'Mais' }).click();
    await page.getByRole('button', { name: /^configurações$/i }).click();

    await expect(page.getByRole('button', { name: /voltar para mais/i })).toBeVisible();
    await expect(page.getByText('Minha senha', { exact: true })).toBeVisible();
    await expect(page.getByLabel(/nova senha/i).first()).toBeVisible();
    await expect(page.getByLabel(/confirmar nova senha/i).first()).toBeVisible();
    await assertNoHorizontalOverflow(page, 'Configurações');
    await assertTouchTargets44(page, 'Configurações', '.mobile-touch-44');
  });
});
