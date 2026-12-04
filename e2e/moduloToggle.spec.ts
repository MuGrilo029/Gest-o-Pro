import { test, expect, login } from './support/fixtures';

/**
 * Toggle por módulo no painel admin (aba Módulos da loja). Usa a loja de teste "Loja E2E Móveis".
 * Liga/desliga um módulo não essencial, recarrega e restaura o estado original.
 */
test.describe('toggle de módulos no painel admin', () => {
  const openModules = async (page: import('@playwright/test').Page) => {
    const row = page.getByTestId('admin-store-row').filter({ hasText: 'Loja E2E Móveis' });
    await row.getByRole('button', { name: /gerenciar/i }).click();
    const drawer = page.getByRole('dialog', { name: /gerenciar loja e2e móveis/i });
    await drawer.getByRole('tab', { name: 'Módulos' }).click();
    return drawer;
  };

  test('essenciais aparecem travados e marcados', async ({ page }) => {
    await login(page, 'admin');
    const drawer = await openModules(page);
    for (const key of ['dashboard', 'sales', 'customers', 'inventory', 'settings', 'financial']) {
      const sw = drawer.getByTestId(`module-toggle-${key}`);
      await expect(sw, key).toHaveAttribute('role', 'switch');
      await expect(sw, key).toHaveAttribute('aria-checked', 'true');
      await expect(sw, key).toBeDisabled();
    }
  });

  test('liga/desliga módulo não essencial, recarrega e restaura o original', async ({ page, db }) => {
    await login(page, 'admin');
    const drawer = await openModules(page);
    const sw = drawer.getByTestId('module-toggle-reports');
    await expect(sw).toBeEnabled();
    const original = (await sw.getAttribute('aria-checked')) === 'true';

    // Inverte.
    await sw.click();
    await expect(sw).toHaveAttribute('aria-checked', String(!original));
    if (db) {
      const store = db.stores.find(s => s.name === 'Loja E2E Móveis')!;
      const ov = db.overrides.find(o => o.storeId === store.id && o.module === 'reports');
      expect(ov, 'override gravado ao inverter').toBeTruthy();
      expect(ov!.enabled).toBe(!original);
    }

    // Recarrega: o estado tem que persistir.
    await page.reload();
    const drawer2 = await openModules(page);
    const sw2 = drawer2.getByTestId('module-toggle-reports');
    await expect(sw2).toHaveAttribute('aria-checked', String(!original));

    // Restaura: volta ao plano, então o override some.
    await sw2.click();
    await expect(sw2).toHaveAttribute('aria-checked', String(original));
    if (db) {
      const store = db.stores.find(s => s.name === 'Loja E2E Móveis')!;
      expect(db.overrides.some(o => o.storeId === store.id && o.module === 'reports')).toBe(false);
    }
  });
});
