import { test, expect, login } from './support/fixtures';

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

test.describe('mobile 390px — Equipe: dono cria entregador (decisão 74)', () => {
  test('o dono oferece o papel Entregador no formulário e cria o acesso', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('COM_STILLO_VIEW_MODE', 'mobile'));
    await login(page, 'owner');

    const nav = page.getByRole('navigation', { name: /navegação principal/i });
    await nav.getByRole('button', { name: 'Mais' }).click();
    await page.getByRole('button', { name: /^equipe$/i }).click();

    const papel = page.getByLabel('Papel').last();
    await expect(papel).toBeVisible();
    await expect(papel.locator('option', { hasText: 'Entregador' })).toHaveCount(1);
    await papel.selectOption({ label: 'Entregador' });

    await page.getByLabel('Nome', { exact: true }).last().fill('Entregador Novo');
    await page.getByLabel('E-mail').last().fill('entregador.novo@e2e.test');
    await page.getByRole('button', { name: /^criar acesso$/i }).click();

    await expect(page.getByText('entregador.novo@e2e.test').first()).toBeVisible();
    await expect(page.getByText('Entregador', { exact: true }).first()).toBeVisible();
  });
});
