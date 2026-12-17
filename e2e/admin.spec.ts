import { test, expect, login } from './support/fixtures';

/**
 * Painel admin (só o dono do SaaS): criação de loja e downgrade com exclusão de vendedores.
 * No modo env, crie a conta admin de teste e uma loja de teste no Crescimento com 3 vendedores
 * chamada "Loja E2E Móveis" (ver e2e/README.md). Nunca rode contra lojas reais.
 */
test.describe('painel admin', () => {
  test('cria loja paga com senha provisória 12345678', async ({ page, db }) => {
    await login(page, 'admin');
    await expect(page.getByTestId('admin-panel')).toBeVisible();

    const suffix = Date.now().toString().slice(-6);
    const storeName = `Loja Nova E2E ${suffix}`;
    await page.getByRole('button', { name: /criar loja/i }).first().click();
    const dialog = page.getByRole('dialog', { name: 'Criar loja' });
    await dialog.getByLabel(/nome da loja/i).fill(storeName);
    await dialog.getByLabel(/nome do dono/i).fill('Dono Novo');
    await dialog.getByLabel(/e-mail do dono/i).fill(`novo-${suffix}@e2e.test`);
    await dialog.getByLabel('Paga').check();
    await dialog.getByLabel(/prazo pago/i).fill('30');
    await dialog.getByRole('button', { name: /^criar loja$/i }).click();

    await expect(dialog.getByTestId('create-store-done')).toBeVisible();
    await expect(dialog.getByText('12345678')).toBeVisible();
    await dialog.getByRole('button', { name: /^fechar$/i }).last().click();

    await expect(page.getByTestId('admin-store-row').filter({ hasText: storeName })).toBeVisible();
    if (db) {
      const created = db.stores.find(s => s.name === storeName)!;
      expect(created.plan).toBe('customizado');
      expect(created.status).toBe('active');
      // Uma chamada só (create_store), com a chave de repetição; a tela não chama mais admin_create_client.
      const calls = db.calls.filter(c => c.name === 'manage-users' && c.args.action === 'create_store');
      expect(calls).toHaveLength(1);
      expect(calls[0].args.request_id).toMatch(/^[0-9a-f-]{36}$/);
      expect(db.calls.some(c => c.name === 'admin_create_client')).toBe(false);
    }
  });

  test('limite menor avisa e obriga excluir os vendedores excedentes antes de salvar o Personalizado', async ({ page, db }) => {
    await login(page, 'admin');
    const row = page.getByTestId('admin-store-row').filter({ hasText: 'Loja E2E Móveis' });
    await row.getByRole('button', { name: /gerenciar/i }).click();
    const drawer = page.getByRole('dialog', { name: /gerenciar loja e2e móveis/i });
    await drawer.getByRole('tab', { name: 'Plano' }).click();

    await drawer.getByLabel(/valor mensal/i).fill('150,00');
    await drawer.getByLabel(/limite de vendedores/i).selectOption('1');
    const warning = drawer.getByTestId('downgrade-warning');
    await expect(warning).toBeVisible();
    await expect(warning).toContainText('Remova 2 vendedor(es)');
    const saveBtn = drawer.getByRole('button', { name: /^salvar personalizado$/i });
    await expect(saveBtn).toBeDisabled();

    // Exclui 1: ainda falta 1, botão segue bloqueado.
    await warning.getByRole('button', { name: /excluir vendedor/i }).first().click();
    await page.getByRole('alertdialog').getByRole('button', { name: /^excluir$/i }).click();
    await expect(warning).toContainText('Remova 1 vendedor(es)');
    await expect(saveBtn).toBeDisabled();

    // Exclui o segundo: a loja cabe no limite, o salvar libera.
    await warning.getByRole('button', { name: /excluir vendedor/i }).first().click();
    await page.getByRole('alertdialog').getByRole('button', { name: /^excluir$/i }).click();
    await expect(drawer.getByTestId('downgrade-warning')).toHaveCount(0);
    await expect(saveBtn).toBeEnabled();

    await saveBtn.click();
    await page.getByRole('alertdialog').getByRole('button', { name: /^salvar$/i }).click();
    await expect(drawer.getByTestId('custom-saved-value')).toHaveText('R$ 150,00/mês');
    if (db) {
      const s = db.stores.find(x => x.name === 'Loja E2E Móveis')!;
      expect(s).toMatchObject({ plan: 'customizado', customLimit: 1, customCents: 15000 });
      expect(db.sellers(s.id)).toHaveLength(1);
    }
  });

  test('limite de vendedores bloqueia criar vendedor na equipe', async ({ page }) => {
    await login(page, 'admin');
    const row = page.getByTestId('admin-store-row').filter({ hasText: 'Loja E2E Móveis' });
    await row.getByRole('button', { name: /gerenciar/i }).click();
    const drawer = page.getByRole('dialog', { name: /gerenciar loja e2e móveis/i });
    await drawer.getByRole('tab', { name: 'Equipe' }).click();
    await expect(drawer.getByTestId('seller-count')).toContainText('3 de 3');
    await expect(drawer.getByRole('alert').filter({ hasText: /limite de 3 vendedor/i })).toBeVisible();
    await expect(drawer.getByRole('button', { name: /criar acesso/i })).toBeDisabled();
  });
});
