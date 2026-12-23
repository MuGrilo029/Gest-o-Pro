import { test, expect, login } from './support/fixtures';
import type { Page } from '@playwright/test';

// Aviso "Receber Notificações de Vendas?" deve aparecer só uma vez por pessoa.
// Como o Playwright bloqueia service worker, simulamos o suporte a push no navegador antes da página carregar.

const TITULO = 'Receber Notificações de Vendas?';

async function simularSuportePush(page: Page) {
  await page.addInitScript(() => {
    let permissao = 'default';
    class FakeNotification {
      static get permission() { return permissao; }
      static requestPermission() { permissao = 'granted'; return Promise.resolve('granted'); }
    }
    // @ts-expect-error simulação para o teste
    window.Notification = FakeNotification;
    // @ts-expect-error simulação para o teste
    window.PushManager = class {};
    const subscricao = {
      endpoint: 'https://push.example.test/e2e',
      toJSON() { return { endpoint: this.endpoint, keys: { auth: 'YXV0aA', p256dh: 'cDI1Ng' } }; },
      unsubscribe: async () => true,
    };
    const registro = {
      pushManager: { getSubscription: async () => null, subscribe: async () => subscricao },
      showNotification() {},
    };
    Object.defineProperty(navigator, 'serviceWorker', {
      configurable: true,
      value: { register: async () => registro, ready: Promise.resolve(registro), getRegistration: async () => registro },
    });
  });
}

async function limparEscolhaNoNavegador(page: Page) {
  await page.evaluate(() => {
    Object.keys(localStorage)
      .filter((k) => k.startsWith('gp_push_prompt_resposta:'))
      .forEach((k) => localStorage.removeItem(k));
  });
}

const aviso = (page: Page) => page.getByText(TITULO);

for (const [nome, viewport] of [
  ['desktop', { width: 1366, height: 860 }],
  ['390px', { width: 390, height: 844 }],
] as const) {
  test.describe(`aviso de notificações uma vez — ${nome}`, () => {
    test.use({ viewport });

    test('"Agora não" fica guardado: some e não volta ao recarregar', async ({ page, db }, testInfo) => {
      db!.stores[0].plan = 'avancado';
      await simularSuportePush(page);
      await login(page, 'owner');

      await expect(aviso(page)).toBeVisible();
      await page.getByText(TITULO).locator('..').locator('..').screenshot({ path: testInfo.outputPath(`aviso-${nome}.png`) });
      await page.getByRole('button', { name: 'Agora não' }).click();
      await expect(aviso(page)).toHaveCount(0);

      await page.reload();
      await expect(page.getByRole('heading', { name: 'Dashboard', exact: true })).toBeVisible();
      await expect(aviso(page)).toHaveCount(0);
    });

    test('fechar com o X também guarda a escolha', async ({ page, db }) => {
      db!.stores[0].plan = 'avancado';
      await simularSuportePush(page);
      await login(page, 'owner');

      await expect(aviso(page)).toBeVisible();
      await page.getByRole('button', { name: 'Fechar aviso de notificações' }).click();
      await expect(aviso(page)).toHaveCount(0);

      await page.reload();
      await expect(page.getByRole('heading', { name: 'Dashboard', exact: true })).toBeVisible();
      await expect(aviso(page)).toHaveCount(0);
    });

    test('limpar a escolha faz o aviso voltar uma vez', async ({ page, db }) => {
      db!.stores[0].plan = 'avancado';
      await simularSuportePush(page);
      await login(page, 'owner');

      await expect(aviso(page)).toBeVisible();
      await page.getByRole('button', { name: 'Agora não' }).click();
      await expect(aviso(page)).toHaveCount(0);

      await limparEscolhaNoNavegador(page);
      await page.reload();
      await expect(aviso(page)).toBeVisible();

      await page.getByRole('button', { name: 'Agora não' }).click();
      await page.reload();
      await expect(page.getByRole('heading', { name: 'Dashboard', exact: true })).toBeVisible();
      await expect(aviso(page)).toHaveCount(0);
    });
  });
}
