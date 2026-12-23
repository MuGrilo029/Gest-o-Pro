import { Page } from '@playwright/test';
import { test, expect, login } from './support/fixtures';
import type { MockDb } from './support/supabaseMock';

/** Criar loja escolhendo o plano Personalizado: mostra o aviso e envia 'customizado'. Só no modo mock. */
const mustMock = (db: MockDb | null): MockDb => { test.skip(!db, 'só no modo mock'); return db!; };

const openForm = async (page: Page) => {
  await login(page, 'admin');
  await expect(page.getByTestId('admin-panel')).toBeVisible();
  await page.getByRole('button', { name: /criar loja/i }).first().click();
  return page.getByRole('dialog', { name: 'Criar loja' });
};

const creations = (db: MockDb) => db.calls.filter(c => c.name === 'manage-users' && c.args.action === 'create_store');

test.describe('criar loja: plano Personalizado', () => {
  test('escolher Personalizado mostra o aviso e cria a loja com plan customizado', async ({ page, db }) => {
    const mock = mustMock(db);
    const dialog = await openForm(page);

    // Sem seletor de plano: loja paga entra no Personalizado sozinha.
    await dialog.getByLabel('Paga').check();
    await expect(dialog.getByRole('note')).toContainText(/valor mensal.*módulos.*definidos depois, pelo admin, na ficha da loja/i);

    await dialog.getByLabel(/nome da loja/i).fill('Loja Personalizada E2E');
    await dialog.getByLabel(/nome do dono/i).fill('Dono Personalizado');
    await dialog.getByLabel(/e-mail do dono/i).fill('personalizado@e2e.test');
    await dialog.getByRole('button', { name: /^criar loja$/i }).click();

    await expect(dialog.getByTestId('create-store-done')).toBeVisible();
    expect(creations(mock)[0].args.plan).toBe('customizado');
    expect(mock.stores.filter(s => s.name === 'Loja Personalizada E2E')).toHaveLength(1);
  });

  test('outros planos não mostram o aviso do Personalizado', async ({ page, db }) => {
    mustMock(db);
    const dialog = await openForm(page);
    await expect(dialog.getByRole('note')).toHaveCount(0);
    await dialog.getByLabel('Paga').check();
    await expect(dialog.getByRole('note')).toContainText(/valor mensal.*módulos.*definidos depois, pelo admin, na ficha da loja/i);
  });
});
