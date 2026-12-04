import { Page } from '@playwright/test';
import { test, expect, login } from './support/fixtures';

/** Desktop: a troca da própria senha fica em aba própria, depois de "Exportar", fora da aba Empresa. */
const goTo = async (page: Page, screen: string) => {
  const s = page.getByRole('searchbox', { name: /buscar tela no menu/i });
  await s.fill(screen);
  await s.press('Enter');
};

test.describe('desktop — Configurações: aba Minha senha', () => {
  test('Empresa não mostra a troca de senha; "Minha senha" fica depois de "Exportar"', async ({ page }) => {
    await login(page, 'owner');
    await expect(page.getByRole('searchbox', { name: /buscar tela no menu/i })).toBeVisible();
    await goTo(page, 'Configurações');

    const tabs = page.getByRole('button', { name: /^(Empresa|Categorias|Emissão de Pedido|Taxas de Cartão|Exportar|Minha senha)$/ });
    await expect(tabs.last()).toHaveText('Minha senha');

    await expect(page.getByText('Dados da Empresa')).toBeVisible();
    await expect(page.getByLabel(/nova senha/i)).toHaveCount(0);

    await page.getByRole('button', { name: 'Minha senha', exact: true }).click();
    await expect(page.getByLabel(/nova senha/i).first()).toBeVisible();
    await expect(page.getByLabel(/confirmar nova senha/i).first()).toBeVisible();
    await expect(page.getByRole('button', { name: /trocar senha/i })).toBeVisible();
    await expect(page.getByText('Dados da Empresa')).toHaveCount(0);
  });
});
