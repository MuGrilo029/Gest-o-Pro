import { test, expect, login } from './support/fixtures';
import { assertNoHorizontalOverflow, assertTouchTargets44 } from './support/mobileAudit';

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

test.describe('mobile 390px — Dashboard sem dado', () => {
  test('falha na consulta de vendas mostra erro com "Tentar de novo", sem zeros; ao tentar de novo, o painel volta', async ({ page }) => {
    let failing = true;
    // Falha simulada só na tabela de vendas; o restante do banco falso responde normalmente.
    await page.route(url => url.pathname.endsWith('/rest/v1/sales'), async route => {
      if (!failing) return route.fallback();
      await route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ message: 'falha simulada', code: 'XX000' }) });
    });

    await page.addInitScript(() => localStorage.setItem('COM_STILLO_VIEW_MODE', 'mobile'));
    await login(page, 'owner');

    const erro = page.getByTestId('mobile-dashboard-error');
    await expect(erro).toBeVisible();
    await expect(erro.getByText('Não foi possível carregar o painel')).toBeVisible();
    await expect(page.getByText(/R\$\s?0,00/)).toHaveCount(0);
    await assertNoHorizontalOverflow(page, 'Dashboard (erro)');
    await assertTouchTargets44(page, 'Dashboard (erro)', '[data-testid="mobile-dashboard-error"]');

    failing = false;
    await erro.getByRole('button', { name: /tentar de novo/i }).click();

    await expect(page.getByTestId('mobile-dashboard-error')).toHaveCount(0);
    await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible();
    await assertNoHorizontalOverflow(page, 'Dashboard (após tentar de novo)');
  });
});
