import { test, expect, login } from './support/fixtures';
import type { MockDb } from './support/supabaseMock';

/**
 * Plano Personalizado no painel admin (074; desde a 094 é o único plano: não há plano fixo para escolher).
 * Loja de teste "Loja E2E Móveis", com 3 vendedores (seed do mock). Só no modo mock.
 */
test.describe('plano Personalizado (admin)', () => {
  const lojaDoTeste = (db: MockDb) => db.stores.find(x => x.name === 'Loja E2E Móveis')!;

  // O seed ainda traz um plano fixo, que o banco não aceita mais (094): cada teste começa com a loja sem plano.
  test.beforeEach(({ db }) => {
    test.skip(!db, 'só no modo mock: prepara o plano da loja');
    lojaDoTeste(db!).plan = null;
  });

  const openPlanTab = async (page: import('@playwright/test').Page) => {
    await login(page, 'admin');
    const row = page.getByTestId('admin-store-row').filter({ hasText: 'Loja E2E Móveis' });
    await row.getByRole('button', { name: /gerenciar/i }).click();
    const drawer = page.getByRole('dialog', { name: /gerenciar loja e2e móveis/i });
    await drawer.getByRole('tab', { name: 'Plano' }).click();
    return drawer;
  };

  test('sem limite escolhido, o limite não vem pré-selecionado e Salvar fica bloqueado com aviso', async ({ page, db }) => {
    const drawer = await openPlanTab(page);
    const form = drawer.getByTestId('custom-plan-form');
    await form.getByLabel(/valor mensal/i).fill('150,00');
    const limit = form.getByLabel(/limite de vendedores/i);
    await expect(limit).toHaveValue('');
    await expect(form.getByText('Escolha o limite de vendedores para salvar.')).toBeVisible();
    await expect(drawer.getByRole('button', { name: /salvar personalizado/i })).toBeDisabled();

    // A loja do seed tem 3 vendedores: limite 3 cabe; limite 2 seria bloqueado pelo excedente.
    await limit.selectOption('3');
    await expect(form.getByText('Limite de 3 vendedor(es) para esta loja.')).toBeVisible();
    await expect(drawer.getByRole('button', { name: /salvar personalizado/i })).toBeEnabled();
  });

  test('entra no Personalizado com valor, limite e módulos; Boletos marca Financeiro', async ({ page, db }) => {
    const drawer = await openPlanTab(page);
    const form = drawer.getByTestId('custom-plan-form');
    await expect(form).toBeVisible();
    const save = drawer.getByRole('button', { name: /salvar personalizado/i });
    await expect(save).toBeDisabled();

    await form.getByLabel(/valor mensal/i).fill('199,90');
    await form.getByLabel(/limite de vendedores/i).selectOption('3');
    await form.getByLabel('Boletos', { exact: true }).check();
    await expect(form.getByLabel('Financeiro (essencial)', { exact: true })).toBeChecked();

    // Financeiro é essencial: marcado e travado (não dá para desmarcar).
    await expect(form.getByLabel('Financeiro (essencial)', { exact: true })).toBeChecked();
    await expect(form.getByLabel('Financeiro (essencial)', { exact: true })).toBeDisabled();
    await expect(form.getByLabel('Boletos', { exact: true })).toBeChecked();

    await expect(save).toBeEnabled();
    await save.click();
    await page.getByRole('alertdialog').getByRole('button', { name: /^salvar$/i }).click();
    await expect(page.getByText(/plano de "loja e2e móveis": personalizado, r\$ 199,90\/mês/i)).toBeVisible();

    if (db) {
      const s = db.stores.find(x => x.name === 'Loja E2E Móveis')!;
      expect(s.plan).toBe('customizado');
      expect(s.customLimit).toBe(3);
      expect(s.customCents).toBe(19990);
      expect(db.moduleEnabled(s.id, 'boletos')).toBe(true);
      expect(db.moduleEnabled(s.id, 'financial')).toBe(true);
      expect(db.moduleEnabled(s.id, 'reports')).toBe(false);
    }
  });

  test('loja pagante mostra o valor e o limite salvos, altera e a aba Equipe mostra o mesmo limite', async ({ page, db }) => {
    // 1) Vira Personalizado (150,00, limite 3) e salva.
    let drawer = await openPlanTab(page);
    let form = drawer.getByTestId('custom-plan-form');
    await form.getByLabel(/valor mensal/i).fill('150,00');
    await form.getByLabel(/limite de vendedores/i).selectOption('3');
    await drawer.getByRole('button', { name: /salvar personalizado/i }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: /^salvar$/i }).click();
    await expect(page.getByText(/plano de "loja e2e móveis": personalizado, r\$ 150,00\/mês/i)).toBeVisible();
    await page.getByRole('alertdialog').getByRole('button').first().click();

    // 2) Reabre a loja: os valores salvos aparecem na própria tela, sem campo vazio.
    // Sai da aba Plano e volta: o painel remonta e lê os valores salvos do servidor de novo.
    await drawer.getByRole('tab', { name: 'Equipe' }).click();
    await drawer.getByRole('tab', { name: 'Plano' }).click();
    const saved = drawer.getByTestId('custom-saved-values');
    await expect(saved).toContainText('R$ 150,00/mês');
    await expect(saved).toContainText('Limite de vendedores: 3');
    form = drawer.getByTestId('custom-plan-form');
    await expect(form.getByLabel(/valor mensal/i)).toHaveValue('150,00');
    await expect(form.getByLabel(/limite de vendedores/i)).toHaveValue('3');
    await drawer.screenshot({ path: test.info().outputPath('plano-pagante-valores-salvos.png') });

    // 3) Altera para 200,00 e limite 4: a confirmação mostra o atual contra o novo.
    await form.getByLabel(/valor mensal/i).fill('200,00');
    await form.getByLabel(/limite de vendedores/i).selectOption('4');
    await drawer.getByRole('button', { name: /salvar personalizado/i }).click();
    await expect(page.getByRole('alertdialog')).toContainText('Hoje: R$ 150,00/mês, até 3 vendedor(es). Novo: R$ 200,00/mês, até 4 vendedor(es).');
    await page.getByRole('alertdialog').getByRole('button', { name: /^salvar$/i }).click();
    await expect(page.getByText(/plano de "loja e2e móveis": personalizado, r\$ 200,00\/mês/i)).toBeVisible();
    await page.getByRole('alertdialog').getByRole('button').first().click();
    if (db) {
      const s = db.stores.find(x => x.name === 'Loja E2E Móveis')!;
      expect(s.customLimit).toBe(4);
      expect(s.customCents).toBe(20000);
    }

    // 4) Aba Equipe: mesmo limite da aba Plano.
    await drawer.getByRole('tab', { name: 'Equipe' }).click();
    await expect(drawer.getByText(/vendedores: 3 de 4/i)).toBeVisible();
    await drawer.screenshot({ path: test.info().outputPath('equipe-limite-coerente.png') });
  });

  test('limite menor que os vendedores da loja mostra os excedentes e bloqueia o botão', async ({ page, db }) => {
    const drawer = await openPlanTab(page);
    const form = drawer.getByTestId('custom-plan-form');
    await form.getByLabel(/valor mensal/i).fill('0');
    await form.getByLabel(/limite de vendedores/i).selectOption('1');

    const warning = drawer.getByTestId('downgrade-warning');
    await expect(warning).toContainText('Remova 2 vendedor(es) antes de salvar. Nada é apagado automaticamente.');
    await expect(drawer.getByRole('button', { name: /salvar personalizado/i })).toBeDisabled();

    if (db) expect(db.stores.find(x => x.name === 'Loja E2E Móveis')!.plan).toBeNull();
  });

  test('valor zero é aceito', async ({ page, db }) => {
    const drawer = await openPlanTab(page);
    const form = drawer.getByTestId('custom-plan-form');
    await form.getByLabel(/valor mensal/i).fill('0');
    await form.getByLabel(/limite de vendedores/i).selectOption('3');
    await drawer.getByRole('button', { name: /salvar personalizado/i }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: /^salvar$/i }).click();
    await expect(page.getByText(/plano de "loja e2e móveis": personalizado, r\$ 0,00\/mês/i)).toBeVisible();
    if (db) expect(db.stores.find(x => x.name === 'Loja E2E Móveis')!.customCents).toBe(0);
  });

  test('só o Personalizado é oferecido: sem plano fixo para escolher, e salvar de novo mantém limite e módulos', async ({ page, db }) => {
    const s = lojaDoTeste(db!);
    s.plan = 'customizado';
    s.customLimit = 3;
    s.customCents = 19900;
    db!.overrides.push({ storeId: s.id, module: 'boletos', enabled: true });

    const drawer = await openPlanTab(page);
    const panel = drawer.getByTestId('plan-change');
    await expect(panel.getByText(/plano atual: personalizado/i)).toBeVisible();
    await expect(panel.getByTestId('custom-saved-value')).toHaveText('R$ 199,00/mês');

    // Nenhum caminho de volta para plano fixo.
    await expect(panel.getByRole('radio')).toHaveCount(0);
    await expect(panel.getByText(/início|crescimento|avançado/i)).toHaveCount(0);
    await expect(panel.getByRole('button', { name: /trocar plano/i })).toHaveCount(0);

    // Muda só o valor: o limite e os módulos salvos já vêm preenchidos e continuam iguais.
    const form = panel.getByTestId('custom-plan-form');
    await expect(form.getByLabel(/limite de vendedores/i)).toHaveValue('3');
    await expect(form.getByLabel('Boletos', { exact: true })).toBeChecked();
    await form.getByLabel(/valor mensal/i).fill('210,00');
    await panel.getByRole('button', { name: /salvar personalizado/i }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: /^salvar$/i }).click();
    await expect(page.getByText(/plano de "loja e2e móveis": personalizado, r\$ 210,00\/mês/i)).toBeVisible();

    expect(s).toMatchObject({ plan: 'customizado', customLimit: 3, customCents: 21000 });
    expect(db!.moduleEnabled(s.id, 'boletos')).toBe(true);
  });

  test.describe('celular 390px', () => {
    test.use({ viewport: { width: 390, height: 844 } });

    test('loja pagante mostra valor, limite e Equipe no celular sem campo vazio', async ({ page, db }) => {
      await login(page, 'admin');
      // No celular a lista vira cards: o próprio card abre a loja. O menu lateral começa aberto e cobre a lista.
      // O botão "Alternar Menu" fica sob a barra lateral aberta no celular: disparo o clique no elemento.
      await page.getByRole('button', { name: 'Alternar Menu' }).evaluate((el: HTMLElement) => el.click());
      await page.getByRole('list').getByRole('button', { name: /Loja E2E Móveis/ }).click();
      const drawer = page.getByRole('dialog', { name: /gerenciar loja e2e móveis/i });
      await drawer.getByRole('tab', { name: 'Plano' }).click();
      const form = drawer.getByTestId('custom-plan-form');
      await form.getByLabel(/valor mensal/i).fill('150,00');
      await form.getByLabel(/limite de vendedores/i).selectOption('3');
      await drawer.getByRole('button', { name: /salvar personalizado/i }).click();
      await page.getByRole('alertdialog').getByRole('button', { name: /^salvar$/i }).click();
      await expect(page.getByText(/plano de "loja e2e móveis": personalizado, r\$ 150,00\/mês/i)).toBeVisible();
      await page.getByRole('alertdialog').getByRole('button').first().click();

      await drawer.getByRole('tab', { name: 'Equipe' }).click();
      await drawer.getByRole('tab', { name: 'Plano' }).click();
      const saved = drawer.getByTestId('custom-saved-values');
      await expect(saved).toContainText('R$ 150,00/mês');
      await expect(saved).toContainText('Limite de vendedores: 3');
      await drawer.screenshot({ path: test.info().outputPath('plano-celular-390.png') });

      // Sem rolagem horizontal: a largura do conteúdo não passa da tela.
      const overflow = await drawer.evaluate(el => el.scrollWidth - el.clientWidth);
      expect(overflow).toBeLessThanOrEqual(1);

      await drawer.getByRole('tab', { name: 'Equipe' }).click();
      await expect(drawer.getByText(/vendedores: 3 de 3/i)).toBeVisible();
      await drawer.screenshot({ path: test.info().outputPath('equipe-celular-390.png') });
    });
  });
});
