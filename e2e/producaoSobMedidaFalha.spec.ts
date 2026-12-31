import { Page } from '@playwright/test';
import { test, expect, login } from './support/fixtures';
import { MockDb } from './support/supabaseMock';

/**
 * Falha ao criar a OS sob medida com anexo: os arquivos só podem ser apagados quando a OS comprovadamente
 * não existe no servidor. Só no modo mock.
 */
const png = { name: 'foto.png', mimeType: 'image/png', buffer: Buffer.from('iVBORw0KGgo=', 'base64') };

const submitWithAttachment = async (page: Page, mock: MockDb) => {
  mock.stores[0].plan = 'avancado';
  mock.table('custom_production_models').push({
    id: 'modelo-e2e-mesa', store_id: mock.stores[0].id, name: 'Mesa E2E', status: 'PUBLICADO', version: 1,
    content: {
      description: '',
      blocks: [{ id: 'b1', name: 'Briefing', categories: [{ id: 'c1', name: 'Dimensões', fields: [{ id: 'f1', label: 'Medida', type: 'text', required: false }], checklist: [] }] }],
    },
  });
  await login(page, 'owner');
  const search = page.getByRole('searchbox', { name: /buscar tela no menu/i });
  await search.fill('Produção');
  await search.press('Enter');
  await page.getByRole('button', { name: 'Nova Produção' }).click();
  const dialog = page.getByRole('dialog', { name: 'Nova Produção Independente' });
  await dialog.getByLabel('Cliente Selecionado *').fill('Cliente E2E');
  await dialog.getByLabel('Item / Modelo *').fill('Mesa da falha');
  await dialog.getByLabel('Prazo de entrega *').fill('2030-01-15');
  await dialog.getByLabel(/^Anexos/).setInputFiles(png);
  await dialog.getByRole('button', { name: 'Definir Especificações (OS)' }).click();
  await page.getByRole('button', { name: /^Mesa E2E/ }).click();
  await page.getByRole('button', { name: 'Confirmar Configuração' }).click();
  await dialog.getByRole('button', { name: 'Criar Ordem de Produção' }).click();
};

/** Derruba o insert da OS; `saved` grava antes de derrubar (resposta perdida). `lookupFails` derruba a consulta por id. */
const breakInsert = (page: Page, mock: MockDb, opts: { saved: boolean; lookupFails?: boolean }) =>
  page.route('**/rest/v1/production_orders*', async route => {
    const req = route.request();
    if (req.method() === 'POST') {
      if (opts.saved) mock.table('production_orders').push(...[req.postDataJSON()].flat());
      return route.abort('connectionreset');
    }
    if (opts.lookupFails && req.url().includes('id=eq.')) return route.abort('connectionreset');
    return route.fallback();
  });

test.describe('falha ao criar OS sob medida com anexo', () => {
  test('resposta perdida, mas OS gravada: mantém o anexo e mostra a ordem', async ({ page, db }) => {
    test.skip(!db, 'só no modo mock');
    await breakInsert(page, db!, { saved: true });
    await submitWithAttachment(page, db!);
    await expect(page.getByText(/a ordem foi registrada/)).toBeVisible();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(page.getByText('Mesa da falha').first()).toBeVisible();
    expect(db!.uploads).toHaveLength(1);
    expect(db!.removedFiles).toEqual([]);
  });

  test('sem como confirmar: mantém o anexo e avisa', async ({ page, db }) => {
    test.skip(!db, 'só no modo mock');
    await breakInsert(page, db!, { saved: true, lookupFails: true });
    await submitWithAttachment(page, db!);
    await expect(page.getByText(/Não foi possível confirmar se a ordem foi registrada/)).toBeVisible();
    expect(db!.uploads).toHaveLength(1);
    expect(db!.removedFiles).toEqual([]);
  });

  test('OS não gravada: remove o anexo e tira a OS da tela', async ({ page, db }) => {
    test.skip(!db, 'só no modo mock');
    await breakInsert(page, db!, { saved: false });
    await submitWithAttachment(page, db!);
    await expect(page.getByText(/Erro ao criar a ordem/)).toBeVisible();
    expect(db!.removedFiles).toEqual(db!.uploads);
    await expect(page.getByText('Mesa da falha')).toHaveCount(0);
  });
});
