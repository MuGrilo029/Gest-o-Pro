import { test, expect, login } from './support/fixtures';
import { assertNoHorizontalOverflow, assertTouchTargets44 } from './support/mobileAudit';

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

test.describe('mobile 390px — Configurações (redesenho)', () => {
  test('edita os dados da empresa e abre a troca de senha própria (decisão 67), sem overflow e com alvos >= 44px', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('COM_STILLO_VIEW_MODE', 'mobile'));
    await login(page, 'owner');

    const nav = page.getByRole('navigation', { name: /navegação principal/i });
    await nav.getByRole('button', { name: 'Mais' }).click();
    await page.getByRole('button', { name: /^configurações$/i }).click();

    const view = page.getByTestId('mobile-settings');
    await expect(view).toBeVisible();
    await assertNoHorizontalOverflow(page, 'Configurações (empresa)');
    await assertTouchTargets44(page, 'Configurações (empresa)', '[data-testid="mobile-settings"]');

    const empresa = view.getByRole('form', { name: /dados da empresa/i });
    await empresa.getByLabel(/nome da empresa/i).fill('Loja Mobile Teste');
    await empresa.getByRole('button', { name: /salvar alterações/i }).click();
    await expect(page.getByText(/configurações salvas com sucesso/i)).toBeVisible();
    await page.getByRole('button', { name: 'OK', exact: true }).click();
    await expect(page.getByText(/configurações salvas com sucesso/i)).toBeHidden();

    await view.getByRole('tab', { name: /minha senha/i }).click();
    await expect(view.getByRole('tab', { name: /minha senha/i })).toHaveAttribute('aria-selected', 'true');
    await expect(view.getByLabel(/nova senha/i).first()).toBeVisible();
    await expect(view.getByLabel(/confirmar nova senha/i).first()).toBeVisible();
    await assertNoHorizontalOverflow(page, 'Configurações (senha)');
    await assertTouchTargets44(page, 'Configurações (senha)', '[data-testid="mobile-settings"]');
  });
});
