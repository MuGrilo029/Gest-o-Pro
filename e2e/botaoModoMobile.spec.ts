import { test, expect, login } from './support/fixtures';
import type { Page } from '@playwright/test';

/** O botão "Modo Mobile" não existe no computador; o modo mobile segue no celular. */
const botao = (page: Page) => page.getByTitle('Alternar para visualização Mobile-First');
const navMobile = (page: Page) => page.getByRole('navigation', { name: /navegação principal/i });
// A fixture grava 'desktop' a cada carga; estes scripts rodam depois e definem o que o teste precisa.
const gravar = (page: Page, mode: 'mobile' | null) =>
  page.addInitScript((m) => {
    if (m) localStorage.setItem('COM_STILLO_VIEW_MODE', m);
    else localStorage.removeItem('COM_STILLO_VIEW_MODE');
  }, mode);

test.describe('computador (mouse, tela larga)', () => {
  test('não mostra o botão Modo Mobile', async ({ page }) => {
    await login(page, 'owner');
    await expect(page.getByTitle('Sincronizar Dados')).toBeVisible();
    await expect(botao(page)).toBeHidden();
  });

  test('quem tinha "mobile" gravado abre no desktop', async ({ page }) => {
    await gravar(page, 'mobile');
    await login(page, 'owner');
    await expect(page.getByTitle('Sincronizar Dados')).toBeVisible();
    await expect(navMobile(page)).toHaveCount(0);
    await expect(botao(page)).toBeHidden();
  });

  test('janela estreita mostra o botão; alargar esconde', async ({ page }) => {
    await login(page, 'owner');
    await page.getByTitle('Sincronizar Dados').waitFor();
    await page.setViewportSize({ width: 700, height: 860 });
    await expect(botao(page)).toBeVisible();
    await page.setViewportSize({ width: 1366, height: 860 });
    await expect(botao(page)).toBeHidden();
  });
});

test.describe('celular', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test('sem escolha gravada abre no modo mobile', async ({ page }) => {
    await gravar(page, null);
    await login(page, 'owner');
    await expect(navMobile(page)).toBeVisible();
  });

  test('na versão desktop, o botão continua lá e volta ao mobile', async ({ page }) => {
    await login(page, 'owner');
    await botao(page).click();
    await expect(navMobile(page)).toBeVisible();
  });
});

test.describe('celular deitado (toque, mais de 768px)', () => {
  test.use({ viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true });

  test('"mobile" gravado continua valendo', async ({ page }) => {
    await gravar(page, 'mobile');
    await login(page, 'owner');
    await expect(navMobile(page)).toBeVisible();
  });
});

// Tablet com mouse/trackpad: tela larga e ponteiro fino, mas segue como antes.
const tablets = [
  { nome: 'Android', userAgent: 'Mozilla/5.0 (Linux; Android 14; SM-X710) AppleWebKit/537.36 Chrome/140.0 Safari/537.36' },
  { nome: 'iPadOS (Macintosh)', userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/18.0 Safari/605.1.15' },
];
for (const { nome, userAgent } of tablets) {
  test.describe(`tablet ${nome} com mouse`, () => {
    test.use({ userAgent, viewport: { width: 1180, height: 820 } });
    test.beforeEach(({ page }) =>
      page.addInitScript(() => Object.defineProperty(Navigator.prototype, 'maxTouchPoints', { get: () => 5 })));

    test('mostra o botão e ele leva ao mobile', async ({ page }) => {
      await login(page, 'owner');
      await botao(page).click();
      await expect(navMobile(page)).toBeVisible();
    });

    test('"mobile" gravado continua valendo', async ({ page }) => {
      await gravar(page, 'mobile');
      await login(page, 'owner');
      await expect(navMobile(page)).toBeVisible();
    });
  });
}

test.describe('notebook Windows com tela de toque', () => {
  test.beforeEach(({ page }) =>
    page.addInitScript(() => Object.defineProperty(Navigator.prototype, 'maxTouchPoints', { get: () => 10 })));

  test('continua sendo computador: sem botão, ignora "mobile" gravado', async ({ page }) => {
    await gravar(page, 'mobile');
    await login(page, 'owner');
    await expect(page.getByTitle('Sincronizar Dados')).toBeVisible();
    await expect(botao(page)).toHaveCount(0);
  });
});
