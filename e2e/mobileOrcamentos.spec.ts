import { test, expect, login } from './support/fixtures';
import { assertNoHorizontalOverflow, assertTouchTargets44 } from './support/mobileAudit';

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

const quoteRow = (id: string, number: string, status: string, client: string, total: number, product: string) => ({
  id,
  quote_number: number,
  status,
  client_name: client,
  client_phone: '',
  discount: 0,
  validity_days: 15,
  payment_method: 'Dinheiro',
  payment_type: 'FULL',
  subtotal: total,
  total,
  observations: '',
  date: new Date().toISOString(),
  quote_items: [{ id: `${id}-i1`, quote_id: id, product_name: product, product_sku: '', quantity: 1, unit_price: total, total }],
});

test.describe('mobile 390px — Orçamentos (redesenho)', () => {
  test('lista, filtra por situação, abre detalhe, troca situação e exclui (gestão) sem overflow e com alvos >= 44px', async ({ page, db }) => {
    // Orçamentos é do plano Avançado (módulo quotes).
    db!.stores[0].plan = 'avancado';
    db!.table('quotes').push(
      quoteRow('q-a', 'ORC-001', 'enviado', 'Cliente Orçamento A', 300, 'Sofá sob medida'),
      quoteRow('q-b', 'ORC-002', 'aprovado', 'Cliente Orçamento B', 150, 'Poltrona reclinável'),
    );
    await page.addInitScript(() => localStorage.setItem('COM_STILLO_VIEW_MODE', 'mobile'));
    await login(page, 'owner');

    const nav = page.getByRole('navigation', { name: /navegação principal/i });
    await nav.getByRole('button', { name: 'Mais' }).click();
    await page.getByRole('button', { name: /^orçamentos$/i }).click();

    const view = page.getByTestId('mobile-quotes');
    await expect(view).toBeVisible();
    await expect(view.getByText('Cliente Orçamento A')).toBeVisible();
    await expect(view.getByText('Cliente Orçamento B')).toBeVisible();
    await assertNoHorizontalOverflow(page, 'Orçamentos (lista)');
    await assertTouchTargets44(page, 'Orçamentos (lista)', '[data-testid="mobile-quotes"]');

    // Filtro por situação
    await view.getByRole('button', { name: /^aprovado$/i }).click();
    await expect(view.getByText('Cliente Orçamento A')).toHaveCount(0);
    await expect(view.getByText('Cliente Orçamento B')).toBeVisible();

    // Detalhe e troca de situação
    await view.getByText('Cliente Orçamento B').click();
    const dialog = page.getByRole('dialog', { name: /orçamento ORC-002/i });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByText('Poltrona reclinável')).toBeVisible();
    await assertNoHorizontalOverflow(page, 'Orçamentos (detalhe)');
    await assertTouchTargets44(page, 'Orçamentos (detalhe)', '[role="dialog"]');
    await dialog.getByRole('button', { name: /^recusado$/i }).click();
    await expect(dialog.getByRole('button', { name: /^recusado$/i })).toHaveAttribute('aria-pressed', 'true');

    // Exclusão (só gestão)
    await dialog.getByRole('button', { name: /excluir orçamento/i }).click();
    await page.getByRole('button', { name: /^excluir$/i }).last().click();
    await expect(dialog).toBeHidden();
    await page.getByRole('button', { name: /^todos$/i }).click();
    await expect(view.getByText('Cliente Orçamento B')).toHaveCount(0);
    await expect(view.getByText('Cliente Orçamento A')).toBeVisible();
  });

  test('converter orçamento aprovado leva o item ao PDV; duplicar cria cópia em rascunho; 390px', async ({ page, db }) => {
    db!.stores[0].plan = 'avancado';
    db!.table('quotes').push(
      quoteRow('q-a', 'ORC-010', 'enviado', 'Cliente Duplica', 300, 'Mesa de jantar'),
      quoteRow('q-b', 'ORC-011', 'aprovado', 'Cliente Converte', 150, 'Cadeira estofada'),
    );
    await page.addInitScript(() => localStorage.setItem('COM_STILLO_VIEW_MODE', 'mobile'));
    await login(page, 'owner');

    const nav = page.getByRole('navigation', { name: /navegação principal/i });
    await nav.getByRole('button', { name: 'Mais' }).click();
    await page.getByRole('button', { name: /^orçamentos$/i }).click();
    const view = page.getByTestId('mobile-quotes');

    // Duplicar: o orçamento enviado vira cópia em rascunho.
    await view.getByText('Cliente Duplica').click();
    const dialogA = page.getByRole('dialog', { name: /orçamento ORC-010/i });
    await dialogA.getByRole('button', { name: /^duplicar$/i }).click();
    await expect(dialogA).toBeHidden();
    await expect(view.getByText('Cliente Duplica')).toHaveCount(2);
    await assertTouchTargets44(page, 'Orçamentos (duplicar)', '[data-testid="mobile-quotes"]');

    // Converter: o aprovado vai para o PDV com o item no carrinho.
    await view.getByRole('button', { name: /^aprovado$/i }).click();
    await view.getByText('Cliente Converte').click();
    const dialogB = page.getByRole('dialog', { name: /orçamento ORC-011/i });
    await dialogB.getByRole('button', { name: /converter em venda/i }).click();
    await page.getByRole('button', { name: /^converter$/i }).last().click();

    await expect(page.getByText('Cadeira estofada').first()).toBeVisible();
    await assertNoHorizontalOverflow(page, 'PDV (orçamento convertido)');
    await assertTouchTargets44(page, 'PDV (orçamento convertido)', 'main');
  });
});
