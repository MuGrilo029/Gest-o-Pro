import { test, expect, login } from './support/fixtures';
import { assertNoHorizontalOverflow, assertTouchTargets44 } from './support/mobileAudit';

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

test.describe('mobile 390px — Dashboard', () => {
  test('exibe métricas, filtra período e navega por atalhos sem overflow e com alvos >= 44px', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('COM_STILLO_VIEW_MODE', 'mobile'));
    await login(page, 'owner');

    await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible();
    await expect(page.getByText('Resultado de caixa')).toBeVisible();
    await expect(page.getByText('Faturamento')).toBeVisible();
    await expect(page.getByText('Estoque Total')).toBeVisible();
    await expect(page.getByText('Itens Críticos')).toBeVisible();
    await expect(page.getByText('Meta Mensal de Vendas')).toBeVisible();

    await assertNoHorizontalOverflow(page, 'Dashboard');
    await assertTouchTargets44(page, 'Dashboard');

    await page.getByRole('button', { name: /este mês/i }).click();
    await page.waitForTimeout(250);
    await assertTouchTargets44(page, 'Dashboard (dropdown período)');
    await page.getByRole('button', { name: 'Hoje' }).click();
    await expect(page.getByRole('button', { name: 'Hoje' })).toBeVisible();
    await assertNoHorizontalOverflow(page, 'Dashboard (Hoje)');
  });
});
