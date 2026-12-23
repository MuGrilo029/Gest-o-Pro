import { test, expect, login } from './support/fixtures';
import { assertNoHorizontalOverflow, assertTouchTargets44 } from './support/mobileAudit';
import * as path from 'path';

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

const SHOTS_DIR = 'C:/Users/muril/OpenBot/Shared/mobile-ux-screens';
const shot = (name: string) => path.join(SHOTS_DIR, `${name}.png`);

test.describe('mobile 390px — personalização da barra e do Dashboard', () => {
  test('barra com até 5 atalhos, menu sempre disponível e cards reordenáveis que persistem', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('COM_STILLO_VIEW_MODE', 'mobile'));
    await login(page, 'owner');

    const nav = page.getByRole('navigation', { name: 'Navegação Principal' });
    const menuBtn = page.getByRole('button', { name: 'Abrir menu com todos os módulos' });

    // Padrão: Início, PDV, Histórico, Estoque, Mais, e o botão de menu no topo.
    await expect(nav.getByRole('button', { name: 'Início' })).toBeVisible();
    await expect(nav.getByRole('button', { name: 'Mais' })).toBeVisible();
    await expect(menuBtn).toBeVisible();
    await assertTouchTargets44(page, 'Barra padrão');
    await assertNoHorizontalOverflow(page, 'Barra padrão');
    await page.screenshot({ path: shot('01-dashboard-padrao'), fullPage: false });

    // Abre Mais e personaliza a barra: troca Histórico por Clientes.
    await nav.getByRole('button', { name: 'Mais' }).click();
    await expect(page.getByText('Barra inferior')).toBeVisible();
    await assertTouchTargets44(page, 'Mais (personalizar)');
    await assertNoHorizontalOverflow(page, 'Mais (personalizar)');

    await page.getByTestId('bar-HISTORY').uncheck();
    await page.getByTestId('bar-CUSTOMERS').check();
    await expect(nav.getByRole('button', { name: 'Clientes' })).toBeVisible();
    await expect(nav.getByRole('button', { name: 'Histórico' })).toHaveCount(0);

    // Com 5 atalhos marcados, os outros ficam bloqueados.
    await expect(page.getByTestId('bar-SETTINGS')).toBeDisabled();
    await expect(page.getByTestId('bar-HISTORY')).toBeDisabled();

    // Menu do topo continua levando a Mais (todos os módulos), mesmo com Histórico fora da barra.
    await menuBtn.click();
    await expect(page.getByText('Barra inferior')).toBeVisible();

    // Dashboard: abre o painel de ajustes, esconde Estoque Total e sobe Meta para o topo.
    await nav.getByRole('button', { name: 'Início' }).click();
    await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible();
    await page.getByRole('button', { name: 'Personalizar cards do Dashboard' }).click();
    const sheet = page.getByRole('dialog', { name: 'Personalizar Dashboard' });
    await expect(sheet).toBeVisible();
    await assertTouchTargets44(page, 'Painel de ajustes do Dashboard');
    await assertNoHorizontalOverflow(page, 'Painel de ajustes do Dashboard');
    await page.screenshot({ path: shot('07-dashboard-painel-ajustes'), fullPage: false });

    await page.getByTestId('card-estoque').click();
    await expect(page.getByTestId('card-estoque')).toHaveAttribute('aria-checked', 'false');
    for (let i = 0; i < 5; i++) {
      await page.getByRole('button', { name: 'Subir Meta Mensal de Vendas' }).click();
    }
    await sheet.getByRole('button', { name: 'Concluir' }).click();
    await expect(sheet).toBeHidden();

    await expect(page.getByText('Estoque Total')).toBeHidden();

    // Mede de novo até a tela assentar: logo após fechar o painel os cards ainda estão se movendo.
    const top = async (label: string) => (await page.getByText(label).boundingBox())?.y ?? NaN;
    await expect.poll(async () => (await top('Meta Mensal de Vendas')) < (await top('Resultado de caixa'))).toBe(true);

    await assertNoHorizontalOverflow(page, 'Dashboard personalizado');
    await assertTouchTargets44(page, 'Dashboard personalizado');
    await page.screenshot({ path: shot('02-dashboard-personalizado'), fullPage: false });

    // Persiste após recarregar.
    await page.reload();
    await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible();
    await expect(page.getByText('Estoque Total')).toBeHidden();
    await expect(nav.getByRole('button', { name: 'Clientes' })).toBeVisible();

    // Telas core em tamanho de celular.
    await nav.getByRole('button', { name: 'PDV' }).click();
    await page.waitForTimeout(300);
    await assertNoHorizontalOverflow(page, 'PDV');
    await page.screenshot({ path: shot('03-pdv'), fullPage: false });

    await nav.getByRole('button', { name: 'Clientes' }).click();
    await page.waitForTimeout(300);
    await assertNoHorizontalOverflow(page, 'Clientes');
    await page.screenshot({ path: shot('04-clientes'), fullPage: false });

    await nav.getByRole('button', { name: 'Estoque' }).click();
    await page.waitForTimeout(300);
    await assertNoHorizontalOverflow(page, 'Estoque');
    await page.screenshot({ path: shot('05-estoque'), fullPage: false });

    // Configurações não está na barra: abre pelo menu do topo.
    await menuBtn.click();
    await page.getByRole('button', { name: /^Configurações$/ }).first().click();
    await page.waitForTimeout(300);
    await assertNoHorizontalOverflow(page, 'Configurações');
    await page.screenshot({ path: shot('06-configuracoes'), fullPage: false });
  });

  test('painel de ajustes: não zera o Dashboard, restaura o padrão e não deixa buraco na grade', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('COM_STILLO_VIEW_MODE', 'mobile'));
    await login(page, 'owner');
    await page.getByRole('button', { name: 'Personalizar cards do Dashboard' }).click();
    const sheet = page.getByRole('dialog', { name: 'Personalizar Dashboard' });

    // Esconde todos menos um: o último visível fica bloqueado e aparece o aviso.
    for (const id of ['lucro', 'faturamento', 'criticos', 'acoes', 'meta']) {
      await page.getByTestId(`card-${id}`).click();
    }
    await expect(sheet.getByRole('status')).toBeVisible();
    await expect(page.getByTestId('card-estoque')).toBeDisabled();
    await page.screenshot({ path: shot('08-dashboard-um-card-aviso'), fullPage: false });

    // Restaura o padrão: todos voltam.
    await sheet.getByRole('button', { name: 'Restaurar', exact: true }).click();
    await expect(sheet.getByRole('status')).toHaveCount(0);
    await sheet.getByRole('button', { name: 'Concluir' }).click();
    await expect(page.getByText('Estoque Total')).toBeVisible();

    // Esconde Estoque: 3 cards de meia largura sobram; o último (Itens Críticos) ocupa a linha toda.
    await page.getByRole('button', { name: 'Personalizar cards do Dashboard' }).click();
    await page.getByTestId('card-estoque').click();
    await sheet.getByRole('button', { name: 'Concluir' }).click();
    await expect(page.getByText('Estoque Total')).toBeHidden();

    // O card de Itens Críticos é o que sobra sozinho: ocupa a linha toda (grid-column 1 / -1).
    const criticosCard = page.locator('div[style*="grid-column"]').filter({ hasText: 'Itens Críticos' });
    await expect(criticosCard).toHaveCount(1);
    const criticosBox = await criticosCard.boundingBox();
    const gridBox = await criticosCard.locator('xpath=..').boundingBox();
    expect(criticosBox && gridBox).toBeTruthy();
    expect(criticosBox!.width).toBeGreaterThan(gridBox!.width * 0.95);
    await assertNoHorizontalOverflow(page, 'Dashboard com 3 cards de meia largura');
  });
});
