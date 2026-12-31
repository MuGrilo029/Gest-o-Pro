import { Page } from '@playwright/test';
import { test, expect, login } from './support/fixtures';
import { MockDb, uuid } from './support/supabaseMock';

/**
 * Orçamento antigo de Produção sob medida: JSON sem modelSnapshot, com modelo que não existe mais na loja.
 * Cobre os cliques: Confirmar sem edição (grava o mesmo JSON) e troca de "Por produção" para "Terceirizado".
 * O orçamento é semeado no banco falso, por isso só roda no modo mock.
 */
const CLIENTE = 'Cliente Legado E2E';
const SERVICO = 'Mesa sob medida E2E';
const LEGADO = JSON.stringify({
  custom: true,
  modelId: 'm-removido',
  modelName: 'Mesa antiga',
  modelVersion: 2,
  description: 'Modelo: Mesa antiga (v2)',
  measures: 'Largura: 80 cm',
  answers: { 'f-ref': 'Freijó' },
  observations: 'Entregar até sexta',
});

const semearOrcamento = (db: MockDb) => {
  db.stores[0].plan = 'avancado'; // plano com orçamentos e custom_production
  const productId = uuid();
  const quoteId = uuid();
  const item = {
    id: uuid(), quote_id: quoteId, product_id: productId, product_name: SERVICO, product_sku: 'E2E-LEG',
    quantity: 1, unit_price: 900, total: 900, category: 'Serviços', service_type: 'INTERNAL', service_specs: LEGADO,
  };
  db.table('products').push({ id: productId, name: SERVICO, sku: 'E2E-LEG', price: 900, cost: 0, quantity: 0, min_stock: 0, category: 'Serviços' });
  db.table('quote_items').push(item);
  // O mock não resolve o embed quote_items(*): os itens vão também dentro da linha do orçamento.
  db.table('quotes').push({
    id: quoteId, quote_number: 'ORC-LEG', status: 'rascunho', client_name: CLIENTE, client_phone: '', discount: 0,
    validity_days: 15, payment_method: 'Dinheiro', payment_type: 'FULL', subtotal: 900, total: 900, observations: '',
    date: new Date().toISOString(), quote_items: [item],
  });
  return { itemId: item.id, itens: () => db.table('quote_items').filter(i => i.quote_id === quoteId) };
};

/** Histórico > Editar > Voltar para Produtos > Continuar: abre a configuração do serviço salvo. */
const abrirServicoSalvo = async (page: Page) => {
  await login(page, 'owner');
  const busca = page.getByRole('searchbox', { name: /buscar tela no menu/i });
  await busca.fill('Orçamentos');
  await busca.press('Enter');
  await page.getByTitle('Ver Histórico').click();
  await expect(page.getByRole('heading', { name: CLIENTE })).toBeVisible();
  await page.getByRole('button', { name: 'Editar', exact: true }).click();
  await page.getByRole('button', { name: 'Voltar para Produtos' }).click();
  await page.getByRole('button', { name: /^continuar$/i }).click();
  const form = page.getByRole('dialog', { name: 'Configuração de Serviço (Orçamento)' });
  await expect(form.getByText('Dados do modelo anterior: Mesa antiga')).toBeVisible();
  return form;
};

const salvar = async (page: Page) => {
  await page.getByRole('button', { name: /salvar orçamento/i }).click();
  await expect(page.getByRole('button', { name: 'Ir para Histórico' })).toBeVisible();
};

test.describe('orçamento legado de Produção sob medida', () => {
  test('Confirmar sem edição grava o mesmo JSON e continua OS interna', async ({ page, db }) => {
    test.skip(!db, 'só no modo mock');
    const { itemId, itens } = semearOrcamento(db!);
    const form = await abrirServicoSalvo(page);

    await form.getByRole('button', { name: 'Confirmar Configuração' }).click();
    await expect(form).toHaveCount(0);
    await expect(page.getByText('OS INTERNA')).toBeVisible();
    const impresso = page.locator('#printable-quote');
    await expect(impresso).toContainText('Obs: Modelo: Mesa antiga (v2)\nMedidas: Largura: 80 cm\nObservações: Entregar até sexta');
    await expect(impresso).not.toContainText(/[{}]|modelId|f-ref/);
    await salvar(page);

    expect(itens()).toHaveLength(1);
    expect(itens()[0].id).not.toBe(itemId); // o item foi regravado, não é a linha semeada
    expect(itens()[0].service_type).toBe('INTERNAL');
    expect(itens()[0].service_specs).toBe(LEGADO);
  });

  test('troca para Terceirizado pede confirmação: cancelar mantém o legado, aceitar descarta e grava o texto novo', async ({ page, db }) => {
    test.skip(!db, 'só no modo mock');
    const { itemId, itens } = semearOrcamento(db!);
    const form = await abrirServicoSalvo(page);
    const terceirizado = form.getByRole('button', { name: 'Terceirizado', exact: true });
    const aviso = page.getByRole('alertdialog', { name: 'Trocar para terceirizado' });
    const texto = form.getByPlaceholder('Observações sobre a terceirização...');

    await terceirizado.click();
    await expect(aviso).toContainText('descarta os dados de produção preenchidos');
    await aviso.getByRole('button', { name: 'Cancelar' }).click();
    await expect(aviso).toHaveCount(0);
    await expect(form.getByText('Dados do modelo anterior: Mesa antiga')).toBeVisible();
    await expect(texto).toHaveCount(0);

    await terceirizado.click();
    await aviso.getByRole('button', { name: 'Trocar', exact: true }).click();
    await expect(texto).toHaveValue(''); // o JSON antigo não vaza para o texto
    await texto.fill('Marcenaria parceira, 80 cm');
    await form.getByRole('button', { name: 'Confirmar Configuração' }).click();
    await expect(page.getByText('TERCEIRIZADO', { exact: true })).toBeVisible();
    await expect(page.locator('#printable-quote')).toContainText('Obs: Marcenaria parceira, 80 cm');
    await salvar(page);

    expect(itens()).toHaveLength(1);
    expect(itens()[0].id).not.toBe(itemId);
    expect(itens()[0].service_type).toBe('OUTSOURCED');
    expect(itens()[0].service_specs).toBe('Marcenaria parceira, 80 cm');
  });
});
