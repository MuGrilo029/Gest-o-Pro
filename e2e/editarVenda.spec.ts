import { test, expect, login } from './support/fixtures';

/** Dono edita uma venda com variação e entrada paga, sem cancelar: o pago fica e a diferença vai para o saldo. */
test('editar venda com variação mantém a entrada paga', async ({ page, db }) => {
  test.skip(!db, 'só no modo mock');
  const hoje = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  const produto = db!.table('products').find(p => p.name === 'Mesa E2E')!;
  Object.assign(produto, { quantity: 1, has_variations: true, variants: [{ id: 'var-1', name: 'Nogueira', quantity: 1 }] });
  db!.table('sales').push({
    id: 'venda-e2e', customer_name: 'Cliente Edição', delivery_type: 'PICKUP', date: hoje, total: 200, discount: 0, status: 'COMPLETED',
    payment_method: 'Pix', payment_type: 'PARTIAL', down_payment: 80, remaining_amount: 120, remaining_status: 'PENDING', remaining_payment_method: 'Pix',
    sale_items: [{ id: 'it-1', product_id: produto.id, product_name: 'Mesa E2E', quantity: 2, unit_price: 100, category: 'Mesas', variant_id: 'var-1', variant_name: 'Nogueira' }],
  });
  db!.table('transactions').push(
    { id: 'tx-1', sale_id: 'venda-e2e', description: 'Entrada', amount: 80, type: 'INCOME', status: 'PAID', date: hoje, due_date: hoje },
    { id: 'tx-2', sale_id: 'venda-e2e', description: 'Restante', amount: 120, type: 'INCOME', status: 'PENDING', date: hoje, due_date: hoje },
  );
  await login(page, 'owner');
  await page.getByRole('navigation').getByRole('button', { name: 'Histórico de Vendas', exact: true }).click();
  const main = page.locator('main');
  await main.getByRole('button', { name: 'Editar venda' }).first().click();

  const pagamentos = main.getByTestId('edit-payments');
  await expect(pagamentos).toContainText('R$ 80,00');
  await expect(pagamentos).toContainText('R$ 120,00');
  await main.getByRole('button', { name: /voltar/i }).first().click();
  const mais = main.getByRole('button', { name: 'Aumentar quantidade de Mesa E2E' });
  await mais.click();
  await mais.click();
  await expect(main.getByText(/Máximo disponível: 3/)).toBeVisible();
  await main.getByRole('button', { name: /^continuar$/i }).click();
  await expect(pagamentos).toContainText('R$ 220,00');
  await page.screenshot({ path: test.info().outputPath('editar.png'), fullPage: true });
  await main.getByRole('button', { name: /salvar venda/i }).click();
  await main.getByRole('button', { name: 'Salvar Alterações' }).click();
  await expect(main.getByText('Venda atualizada com sucesso.')).toBeVisible();

  expect(produto.quantity).toBe(0);
  expect(produto.variants[0].quantity).toBe(0);
  expect(db!.table('transactions').filter(t => t.sale_id === 'venda-e2e').map(t => [t.status, t.amount])).toEqual([['PAID', 80], ['PENDING', 220]]);
});

/** Financeiro que não confere com a venda: o servidor só aceita mudar os dados do cliente. */
for (const caso of [
  { nome: 'lançamento faltando', lancado: 150, pago: 'R$ 200,00' },
  { nome: 'pago acima do total', lancado: 250, pago: 'R$ 250,00' },
]) {
  test(`editar venda com ${caso.nome}: avisa, trava itens e desconto e salva só o nome`, async ({ page, db }) => {
    test.skip(!db, 'só no modo mock');
    const hoje = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
    const itens = [{ id: 'it-1', product_id: null, product_name: 'Banco avulso', quantity: 2, unit_price: 100, category: 'Geral' }];
    db!.table('sales').push({
      id: 'venda-e2e', customer_name: 'Cliente Edição', delivery_type: 'PICKUP', date: hoje, total: 200, discount: 0, status: 'COMPLETED',
      payment_method: 'Pix', payment_type: 'FULL', remaining_status: 'PAID', sale_items: itens,
    });
    db!.table('transactions').push({ id: 'tx-1', sale_id: 'venda-e2e', description: 'Venda', amount: caso.lancado, type: 'INCOME', status: 'PAID', date: hoje, due_date: hoje });
    await login(page, 'owner');
    await page.getByRole('navigation').getByRole('button', { name: 'Histórico de Vendas', exact: true }).click();
    const main = page.locator('main');
    await main.getByRole('button', { name: 'Editar venda' }).first().click();

    await expect(main.getByTestId('sale-edit-warning')).toContainText('só nome e dados do cliente');
    await expect(main.getByTestId('edit-payments')).toContainText(caso.pago);
    await expect(main.getByLabel('Desconto')).toBeDisabled();
    await expect(main.getByRole('button', { name: 'Voltar para Produtos' })).toBeDisabled();
    await page.screenshot({ path: test.info().outputPath('travada.png'), fullPage: true });

    await main.getByLabel('Nome *').fill('Cliente Corrigido');
    await main.getByRole('button', { name: /salvar venda/i }).click();
    await main.getByRole('button', { name: 'Salvar Alterações' }).click();
    await expect(main.getByText('Venda atualizada com sucesso.')).toBeVisible();
    expect(db!.table('sales').find(s => s.id === 'venda-e2e')).toMatchObject({ customer_name: 'Cliente Corrigido', total: 200, payment_type: 'FULL' });
    expect(db!.table('transactions').filter(t => t.sale_id === 'venda-e2e').map(t => [t.status, t.amount])).toEqual([['PAID', caso.lancado]]);
  });
}

test('Financeiro deixa de conferir com a edição aberta: o servidor recusa o desconto e nada muda', async ({ page, db }) => {
  test.skip(!db, 'só no modo mock');
  const hoje = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  db!.table('sales').push({
    id: 'venda-e2e', customer_name: 'Cliente Edição', delivery_type: 'PICKUP', date: hoje, total: 200, discount: 0, status: 'COMPLETED',
    payment_method: 'Pix', payment_type: 'PARTIAL', down_payment: 80, remaining_amount: 120, remaining_status: 'PENDING', remaining_payment_method: 'Pix',
    sale_items: [{ id: 'it-1', product_id: null, product_name: 'Banco avulso', quantity: 2, unit_price: 100, category: 'Geral' }],
  });
  const aberta = { id: 'tx-2', sale_id: 'venda-e2e', description: 'Restante', amount: 120, type: 'INCOME', status: 'PENDING', date: hoje, due_date: hoje };
  db!.table('transactions').push({ id: 'tx-1', sale_id: 'venda-e2e', description: 'Entrada', amount: 80, type: 'INCOME', status: 'PAID', date: hoje, due_date: hoje }, aberta);
  await login(page, 'owner');
  await page.getByRole('navigation').getByRole('button', { name: 'Histórico de Vendas', exact: true }).click();
  const main = page.locator('main');
  await main.getByRole('button', { name: 'Editar venda' }).first().click();
  await expect(main.getByTestId('edit-payments')).toContainText('R$ 120,00');
  await expect(main.getByTestId('sale-edit-warning')).toHaveCount(0);
  await main.getByLabel('Desconto').fill('10');
  aberta.amount = 100;
  await main.getByRole('button', { name: /salvar venda/i }).click();
  await main.getByRole('button', { name: 'Salvar Alterações' }).click();
  await expect(main.getByTestId('sale-edit-error')).toContainText('O Financeiro desta venda não confere com ela');
  expect(db!.table('sales').find(s => s.id === 'venda-e2e')).toMatchObject({ total: 200, discount: 0 });
});
