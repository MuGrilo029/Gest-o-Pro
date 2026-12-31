import { test, expect, login } from './support/fixtures';

/** Digitação real, tecla a tecla, dos itens do checklist no configurador. Só no modo mock. */
test('itens do checklist: aceita prefixo igual a outro item e recusa duplicado ao sair do campo', async ({ page, db }) => {
  test.skip(!db, 'só no modo mock');
  const mock = db!;
  mock.stores[0].plan = 'avancado';
  await page.addInitScript(({ key, models }) => localStorage.setItem(key, JSON.stringify(models)), {
    key: `gestao-pro:custom-production-models:${mock.stores[0].id}`,
    models: [{
      id: 'm1', name: 'Mesa E2E', description: '', version: 1, status: 'RASCUNHO',
      blocks: [{ id: 'b1', name: 'Briefing', categories: [{ id: 'c1', name: 'Acessórios', checklist: [], fields: [{ id: 'f1', label: 'Itens', type: 'checklist', checklistItems: ['Item 1'] }] }] }],
    }],
  });
  await login(page, 'owner');
  const busca = page.getByRole('searchbox', { name: /buscar tela no menu/i });
  await busca.fill('Configurações');
  await busca.press('Enter');
  await page.getByRole('button', { name: 'Produção sob medida', exact: true }).click();

  const campo = page.getByRole('textbox', { name: 'Itens do checklist (separados por vírgula):' });
  await expect(campo).toHaveValue('Item 1');
  await campo.press('End');
  await campo.pressSequentially(', Item 10');
  await campo.blur();
  await expect(campo).toHaveValue('Item 1, Item 10');
  await expect(page.getByText(/não podem se repetir/)).toHaveCount(0);

  await campo.press('End');
  await campo.pressSequentially(', item 1');
  await campo.blur();
  await expect(page.getByText(/não podem se repetir/)).toBeVisible();
  await page.getByRole('button', { name: 'OK', exact: true }).click();
  // A lista válida anterior volta ao campo.
  await expect(campo).toHaveValue('Item 1, Item 10');
});
