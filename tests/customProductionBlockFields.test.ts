// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

const api = vi.hoisted(() => ({ models: [] as unknown[], save: vi.fn() }));

vi.mock('../contexts/StoreContext', () => {
  const activeStore = { id: 'store-1' };
  return { useStore: () => ({ activeStore, isModuleEnabled: () => true }) };
});
vi.mock('../lib/supabase', () => ({ supabase: { storage: { from: () => ({}) } } }));
vi.mock('../store', () => ({ useAppStore: () => ({}) }));
vi.mock('../lib/customProductionModels', async importOriginal => ({
  ...(await importOriginal<typeof import('../lib/customProductionModels')>()),
  loadCustomProductionModels: async () => JSON.parse(JSON.stringify(api.models)),
  deleteCustomProductionModels: async () => ({ ok: true }),
  saveCustomProductionModels: async (_db: unknown, _storeId: string, models: unknown) => api.save(JSON.parse(JSON.stringify(models))),
}));

import {
  ConfigModel,
  CustomProductionConfigurator,
  CustomProductionFlow,
  ModelAnswersDetails,
  buildModelAnswerSections,
  buildModelSnapshot,
  collectRequiredFields,
} from '../components/CustomProductionConfigurator';
import { buildCustomSpecs, parseCustomSpecs, resolveOrderDetailModel } from '../components/CustomProductionBoard';
import { DialogHost } from '../components/UI';

const modelo = (over: Partial<ConfigModel> = {}): ConfigModel => ({
  id: 'm1', name: 'Mesa', description: '', version: 1, status: 'RASCUNHO', blocks: [], ...over,
});
const altura = { id: 'f-alt', label: 'Altura', type: 'number' as const, required: true };
const blocoMedida = { id: 'b1', name: 'Medida', fields: [altura], categories: [] };
const blocoMisto = {
  id: 'b2',
  name: 'Acabamento',
  fields: [{ id: 'f-obs', label: 'Observação', type: 'text' as const, required: true }],
  categories: [{ id: 'c1', name: 'Pintura', fields: [{ id: 'f-cor', label: 'Cor', type: 'text' as const, required: true }], checklist: ['Lixado'] }],
};

beforeEach(() => {
  api.models = [];
  api.save.mockReset().mockResolvedValue({ ok: true });
});
afterEach(cleanup);

describe('bloco sem categoria: respostas e snapshot', () => {
  it('coleta obrigatórios direto do bloco e das categorias', () => {
    expect(collectRequiredFields(modelo({ blocks: [blocoMedida, blocoMisto] })).map(f => f.id)).toEqual(['f-alt', 'f-obs', 'f-cor']);
  });

  it('snapshot guarda a definição do campo e a OS mostra a resposta mesmo com o modelo excluído', () => {
    const answers = { 'f-alt': '75' };
    const parsed = parseCustomSpecs(JSON.stringify(buildCustomSpecs(modelo({ blocks: [blocoMedida] }), answers)));
    const detail = resolveOrderDetailModel(parsed, []);
    expect(detail?.blocks).toEqual([{ id: 'b1', name: 'Medida', fields: [altura], categories: [] }]);
    expect(parsed?.description).toContain('Altura: 75');

    render(React.createElement(ModelAnswersDetails, { model: detail, answers: parsed?.answers }));
    expect(screen.getByText('Medida')).toBeTruthy();
    expect(screen.getByText('Altura:').parentElement?.textContent).toBe('Altura: 75');
  });

  it('campo sem resposta fica fora do snapshot, e bloco antigo sem "fields" continua igual', () => {
    expect(buildModelSnapshot(modelo({ blocks: [blocoMedida] }), {}).blocks).toEqual([]);
    const { fields: _fields, ...antigo } = blocoMisto;
    const model = modelo({ blocks: [antigo] });
    const snapshot = buildModelSnapshot(model, { 'f-cor': 'Azul' });
    expect(snapshot.blocks[0]).not.toHaveProperty('fields');
    expect(buildModelAnswerSections(snapshot, { 'f-cor': 'Azul' })[0].categories[0].fields[0].value).toBe('Azul');
  });
});

describe('configurador: campos direto no bloco', () => {
  const abrir = async (models: ConfigModel[]) => {
    api.models = models;
    render(React.createElement(React.Fragment, null, React.createElement(CustomProductionConfigurator), React.createElement(DialogHost)));
    await screen.findByLabelText('Nome do modelo');
  };
  const gravado = (): ConfigModel => api.save.mock.calls.at(-1)![0][0];
  const campos = (nome: string) => within(screen.getByRole('group', { name: `Campos — ${nome}` }));
  const seta = (nome: RegExp) => screen.getAllByRole('button', { name: nome }).find(b => b.hasAttribute('aria-expanded'))!;
  const adicionarCampo = (secao: string, nome: string, tipo: string) => {
    const alvo = campos(secao);
    fireEvent.change(alvo.getByPlaceholderText('Nome do campo...'), { target: { value: nome } });
    fireEvent.change(alvo.getByLabelText('Tipo do novo campo'), { target: { value: tipo } });
    fireEvent.click(alvo.getByRole('button', { name: '+ Campo' }));
  };

  it('cria bloco, inclui campo numérico obrigatório sem categoria e publica', async () => {
    await abrir([modelo()]);
    fireEvent.change(screen.getByPlaceholderText(/Nome do novo bloco/), { target: { value: 'Medida' } });
    fireEvent.click(screen.getByRole('button', { name: 'Novo bloco' }));
    await screen.findByRole('group', { name: 'Campos — Medida' });
    // Bloco vazio ainda não publica.
    fireEvent.click(screen.getByRole('button', { name: 'Publicar versão' }));
    const aviso = await screen.findByText(/Inclua pelo menos um bloco com um campo/);
    expect(aviso).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'OK' }));

    adicionarCampo('Medida', 'Altura', 'number');
    fireEvent.click(await screen.findByLabelText('Obrig.'));
    fireEvent.click(screen.getByRole('button', { name: 'Publicar versão' }));
    await screen.findByText(/publicado com sucesso/);

    expect(gravado()).toMatchObject({ status: 'PUBLICADO', version: 1 });
    expect(gravado().blocks).toEqual([
      { id: expect.any(String), name: 'Medida', categories: [], fields: [expect.objectContaining({ label: 'Altura', type: 'number', required: true })] },
    ]);
  });

  it('editar campo do bloco em modelo publicado volta para rascunho com versão +1', async () => {
    await abrir([modelo({ status: 'PUBLICADO', version: 3, blocks: [blocoMedida] })]);
    fireEvent.change(screen.getByDisplayValue('Altura'), { target: { value: 'Altura total' } });
    fireEvent.click(await screen.findByRole('button', { name: 'Continuar' }));
    await waitFor(() => expect(api.save).toHaveBeenCalled());
    expect(gravado()).toMatchObject({ status: 'RASCUNHO', version: 4 });
    expect(gravado().blocks[0].fields![0].label).toBe('Altura total');
  });

  it('campos do bloco e da categoria abertos juntos não se misturam', async () => {
    await abrir([modelo({ blocks: [blocoMisto] })]);
    expect(campos('Pintura').getByDisplayValue('Cor')).toBeTruthy();
    expect(campos('Acabamento').getByDisplayValue('Observação')).toBeTruthy();

    adicionarCampo('Acabamento', 'Prazo', 'number');
    await waitFor(() => expect(api.save).toHaveBeenCalled());
    expect(gravado().blocks[0].fields!.map(f => f.label)).toEqual(['Observação', 'Prazo']);
    expect(gravado().blocks[0].categories).toEqual(blocoMisto.categories);
  });

  it('a seta recolhe e expande a categoria, com os campos dentro do próprio bloco e sem gravar nada', async () => {
    await abrir([modelo({ blocks: [blocoMedida, blocoMisto] })]);
    const bloco = within(screen.getByRole('region', { name: 'Bloco Acabamento' }));
    expect(bloco.getByDisplayValue('Cor')).toBeTruthy();
    expect(within(screen.getByRole('region', { name: 'Bloco Medida' })).queryByText('Pintura')).toBeNull();

    expect(seta(/^Pintura/).getAttribute('aria-expanded')).toBe('true');
    fireEvent.click(seta(/^Pintura/));
    expect(seta(/^Pintura/).getAttribute('aria-expanded')).toBe('false');
    expect(bloco.queryByDisplayValue('Cor')).toBeNull();
    expect(bloco.queryByText('Lixado')).toBeNull();
    // aria-controls aponta para um painel que existe também com a seção fechada.
    const painel = document.getElementById(seta(/^Pintura/).getAttribute('aria-controls')!)!;
    expect(painel.hidden).toBe(true);

    fireEvent.click(seta(/^Pintura/));
    expect(bloco.getByDisplayValue('Cor')).toBeTruthy();
    expect(bloco.getByText('Lixado')).toBeTruthy();
    expect(api.save).not.toHaveBeenCalled();
  });

  it('botão do topo vem antes da estrutura; sem nome só foca o campo, com nome cria o bloco no fim', async () => {
    await abrir([modelo({ blocks: [blocoMisto] })]);
    const botao = screen.getByRole('button', { name: 'Novo bloco' });
    const primeiro = screen.getByRole('region', { name: 'Bloco Acabamento' });
    expect(botao.compareDocumentPosition(primeiro) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    const nome = screen.getByPlaceholderText(/Nome do novo bloco/) as HTMLInputElement;
    fireEvent.click(botao);
    expect(document.activeElement).toBe(nome);
    expect(api.save).not.toHaveBeenCalled();

    fireEvent.change(nome, { target: { value: 'Entrega' } });
    fireEvent.click(botao);
    expect(await screen.findByRole('group', { name: 'Campos — Entrega' })).toBeTruthy();
    await waitFor(() => expect(api.save).toHaveBeenCalled());
    expect(gravado().blocks.map(b => b.name)).toEqual(['Acabamento', 'Entrega']);
    expect(nome.value).toBe('');
  });

  it('categoria e subcategoria novas abrem no lugar e gravam campo e checklist no nível certo', async () => {
    await abrir([modelo({ blocks: [blocoMedida, blocoMisto] })]);
    const bloco = within(screen.getByRole('region', { name: 'Bloco Medida' }));
    fireEvent.change(bloco.getByPlaceholderText(/Nova categoria/), { target: { value: 'Tampo' } });
    fireEvent.click(bloco.getByRole('button', { name: '+ Categoria' }));
    fireEvent.change(await bloco.findByPlaceholderText(/Nova subcategoria/), { target: { value: 'Borda' } });
    fireEvent.click(bloco.getByRole('button', { name: '+ Subcategoria' }));
    await bloco.findByRole('group', { name: 'Campos — Borda' });

    adicionarCampo('Borda', 'Raio', 'measure');
    const checklist = within(bloco.getByRole('group', { name: 'Checklist — Borda' }));
    fireEvent.change(checklist.getByPlaceholderText(/Novo item/), { target: { value: 'Lixada' } });
    fireEvent.click(checklist.getByRole('button', { name: '+ Item' }));

    await waitFor(() => expect(gravado().blocks[0].categories[0]?.subcategories?.[0]?.checklist).toEqual(['Lixada']));
    const tampo = gravado().blocks[0].categories[0];
    expect(tampo).toMatchObject({ name: 'Tampo', fields: [], checklist: [] });
    expect(tampo.subcategories![0]).toMatchObject({ name: 'Borda', fields: [{ label: 'Raio', type: 'measure', unit: 'cm' }] });
    expect(gravado().blocks[0].fields).toEqual([altura]);
    expect(gravado().blocks[1]).toEqual(blocoMisto);
  });
});

describe('modelo publicado: cancelar a confirmação mantém o texto digitado', () => {
  const publicado = modelo({
    status: 'PUBLICADO',
    blocks: [{ id: 'b1', name: 'Medida', fields: [], categories: [{ id: 'c1', name: 'Tampo', fields: [altura], checklist: [] }] }],
  });
  const casos: [string, RegExp, string][] = [
    ['bloco', /Nome do novo bloco/, 'Novo bloco'],
    ['categoria', /Nova categoria/, '+ Categoria'],
    ['subcategoria', /Nova subcategoria/, '+ Subcategoria'],
    ['campo', /Nome do campo\.\.\./, '+ Campo'],
    ['item do checklist', /Novo item/, '+ Item'],
  ];

  it.each(casos)('%s: cancelar não cria nada; continuar cria e limpa', async (_nome, placeholder, botao) => {
    const rolar = vi.fn();
    Element.prototype.scrollIntoView = rolar;
    try {
      api.models = [publicado];
      render(React.createElement(React.Fragment, null, React.createElement(CustomProductionConfigurator), React.createElement(DialogHost)));
      const input = (await screen.findAllByPlaceholderText(placeholder))[0] as HTMLInputElement;
      const enviar = within(input.closest('form')!).getByRole('button', { name: botao });
      const setas = () => screen.getAllByRole('button').filter(b => b.hasAttribute('aria-expanded')).length;
      const antes = setas();

      fireEvent.change(input, { target: { value: 'Texto novo' } });
      fireEvent.click(enviar);
      const dialogo = await screen.findByRole('button', { name: 'Continuar' });
      fireEvent.click(within(dialogo.parentElement!).getByRole('button', { name: 'Cancelar' }));
      await waitFor(() => expect(screen.queryByRole('button', { name: 'Continuar' })).toBeNull());
      await new Promise(resolve => setTimeout(resolve, 0));
      expect(input.value).toBe('Texto novo');
      expect(api.save).not.toHaveBeenCalled();
      expect(setas()).toBe(antes);
      expect(rolar).not.toHaveBeenCalled();

      fireEvent.click(enviar);
      fireEvent.click(await screen.findByRole('button', { name: 'Continuar' }));
      await waitFor(() => expect(input.value).toBe(''));
      await waitFor(() => expect(api.save).toHaveBeenCalledTimes(1));
      expect(JSON.stringify(api.save.mock.calls[0][0])).toContain('Texto novo');
      if (botao === 'Novo bloco') await waitFor(() => expect(rolar).toHaveBeenCalledTimes(1));
    } finally {
      delete (Element.prototype as Partial<Element>).scrollIntoView;
    }
  });
});

describe('nova produção com bloco sem categoria', () => {
  it('só cria a ordem depois de preencher o campo obrigatório do bloco', async () => {
    api.models = [modelo({ status: 'PUBLICADO', blocks: [blocoMedida] })];
    const onSubmit = vi.fn().mockResolvedValue(undefined);
    const { container } = render(React.createElement(CustomProductionFlow, { customers: [], onCancel: () => {}, onSubmit }));
    fireEvent.click(await screen.findByRole('button', { name: /Mesa/ }));
    const tela = within(container);
    fireEvent.change(tela.getByLabelText('Cliente *'), { target: { value: 'Ana' } });
    fireEvent.change(tela.getByLabelText('Item sob medida *'), { target: { value: 'Mesa de jantar' } });
    const criar = tela.getByRole('button', { name: 'Criar ordem' }) as HTMLButtonElement;
    expect(criar.disabled).toBe(true);
    fireEvent.change(tela.getByLabelText('Altura *'), { target: { value: '75' } });
    expect(criar.disabled).toBe(false);
    fireEvent.click(criar);
    expect(onSubmit.mock.calls[0][0].answers).toEqual({ 'f-alt': '75' });
  });
});
