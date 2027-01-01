import { readFileSync } from 'node:fs';
import type { Page } from '@playwright/test';
import { test, expect, login } from './support/fixtures';
import { MockDb, MOCK_SUPABASE_URL, uuid } from './support/supabaseMock';

/**
 * Foto no orçamento impresso. O window.print é trocado por um registro do que estava no papel naquele instante:
 * a foto precisa já ter baixado, porque a impressão não espera imagem.
 */
const FOTO = readFileSync('public/gestao-pro-logo-grafico.png');
const url = (nome: string) => `${MOCK_SUPABASE_URL}/storage/v1/object/public/products/loja/${nome}.png`;
const PRODUTO = url('foto-produto');
const AVULSO = url('foto-avulso');
const REFERENCIA = url('os-ref-foto');

type Impressao = { fotos: { src: string; carregada: boolean }[]; texto: string };

const semear = (db: MockDb, itens: Record<string, unknown>[], produto: Record<string, unknown> = {}) => {
  db.stores[0].plan = 'avancado';
  Object.assign(db.table('products')[0], produto);
  const quoteId = uuid();
  const quote_items = itens.map(i => ({
    id: uuid(), quote_id: quoteId, product_id: null, product_name: 'Item', product_sku: 'E2E', quantity: 1, unit_price: 900, total: 900, category: 'Sofás', ...i,
  }));
  db.table('quote_items').push(...quote_items);
  db.table('quotes').push({
    id: quoteId, quote_number: 'ORC-FOTO', status: 'rascunho', client_name: 'Cliente Foto E2E', client_phone: '', discount: 0,
    validity_days: 15, payment_method: 'Dinheiro', payment_type: 'FULL', subtotal: 900, total: 900, observations: '',
    date: new Date().toISOString(), quote_items,
  });
};

const abrirHistorico = async (page: Page, servir: 'lenta' | 'falha') => {
  await page.addInitScript(() => {
    (window as any).impressoes = [];
    window.print = () => {
      const papel = document.querySelector('#printable-quote') as HTMLElement;
      (window as any).impressoes.push({
        fotos: [...papel.querySelectorAll<HTMLImageElement>('.item-row img')].map(i => ({ src: i.src, carregada: i.complete && i.naturalWidth > 0 })),
        texto: papel.textContent,
      });
    };
  });
  await page.route('**/storage/v1/object/public/products/**', async route => {
    if (servir === 'falha') return route.fulfill({ status: 404, body: '' });
    await new Promise(r => setTimeout(r, 1200)); // celular em rede comum, foto de alguns MB
    return route.fulfill({ status: 200, contentType: 'image/png', body: FOTO });
  });
  await login(page, 'owner');
  const menu = page.getByRole('button', { name: 'Alternar Menu' });
  await menu.waitFor();
  if (page.viewportSize()!.width < 768) await menu.click();
  await page.getByRole('button', { name: /^orçamentos$/i }).first().click();
  await page.getByTitle('Ver Histórico').click();
  await expect(page.getByRole('heading', { name: 'Cliente Foto E2E' })).toBeVisible();
};

const imprimir = async (page: Page): Promise<Impressao> => {
  await page.getByRole('button', { name: /imprimir \/ pdf/i }).click();
  await expect.poll(() => page.evaluate(() => (window as any).impressoes.length)).toBe(1);
  return page.evaluate(() => (window as any).impressoes[0]);
};

for (const [nome, opts] of [
  ['desktop', {}],
  ['390px', { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }],
] as const) {
  test.describe(`foto no orçamento impresso (${nome})`, () => {
    test.use(opts as any);

    test('a impressão espera a foto do item avulso e a do produto', async ({ page, db }, testInfo) => {
      test.skip(!db, 'só no modo mock');
      semear(db!, [
        { product_name: 'Avulso com foto', image: AVULSO },
        { product_name: 'Produto com foto', product_id: db!.table('products')[0].id, image: '' }, // orçamento sem foto gravada: vale a do cadastro
      ], { image: PRODUTO });
      await abrirHistorico(page, 'lenta');
      const { fotos } = await imprimir(page);
      expect(fotos).toEqual([{ src: AVULSO, carregada: true }, { src: PRODUTO, carregada: true }]);

      await page.emulateMedia({ media: 'print' });
      for (const foto of await page.locator('#printable-quote .item-row img').all()) await expect(foto).toBeVisible();
      await page.screenshot({ path: testInfo.outputPath(`papel-${nome}.png`) });
    });

    test('serviço imprime a foto de referência e a Obs do item', async ({ page, db }) => {
      test.skip(!db, 'só no modo mock');
      semear(db!, [{
        product_name: 'Sofá sob medida', category: 'Serviços', service_type: 'INTERNAL',
        service_specs: JSON.stringify({ custom: true, modelName: 'Sofá', measures: 'Largura: 80 cm', visualReference: REFERENCIA }),
      }]);
      await abrirHistorico(page, 'lenta');
      const { fotos, texto } = await imprimir(page);
      expect(fotos).toEqual([{ src: REFERENCIA, carregada: true }]);
      expect(texto).toContain('Medidas: Largura: 80 cm');
    });

    test('foto que não abre não trava a impressão e avisa', async ({ page, db }) => {
      test.skip(!db, 'só no modo mock');
      semear(db!, [{ product_name: 'Foto apagada', image: AVULSO }]);
      await abrirHistorico(page, 'falha');
      await imprimir(page);
      await expect(page.getByText(/foto.*não (abriu|abriram)/i)).toBeVisible();
    });
  });
}
