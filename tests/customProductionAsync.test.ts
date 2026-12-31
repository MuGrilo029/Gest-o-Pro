// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

const api = vi.hoisted(() => ({ storeId: 'loja-1', load: vi.fn(), save: vi.fn() }));

vi.mock('../contexts/StoreContext', () => ({
  useStore: () => ({ activeStore: { id: api.storeId }, isModuleEnabled: () => true }),
}));
vi.mock('../lib/supabase', () => ({ supabase: {} }));
vi.mock('../lib/customProductionModels', async importOriginal => ({
  ...(await importOriginal<typeof import('../lib/customProductionModels')>()),
  loadCustomProductionModels: (_db: unknown, storeId: string) => api.load(storeId),
  saveCustomProductionModels: (_db: unknown, storeId: string, models: unknown) => api.save(storeId, models),
}));

import { CustomProductionConfigurator } from '../components/CustomProductionConfigurator';
import { ServiceConfigForm } from '../components/ServiceConfigForm';
import { DialogHost } from '../components/UI';

const modelo = (over = {}) => ({
  id: 'm1', name: 'Mesa', description: '', version: 1, status: 'RASCUNHO',
  blocks: [{ id: 'b1', name: 'Briefing', categories: [{ id: 'c1', name: 'Medidas', checklist: [], fields: [{ id: 'f1', label: 'Largura', type: 'text' }] }] }],
  ...over,
});
const adiado = <T,>() => {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>(r => { resolve = r; });
  return { promise, resolve };
};
const tela = () => React.createElement(React.Fragment, null, React.createElement(CustomProductionConfigurator), React.createElement(DialogHost));
const nome = async () => (await screen.findByLabelText('Nome do modelo')) as HTMLInputElement;
const botao = (name: string) => screen.getByRole('button', { name }) as HTMLButtonElement;

beforeEach(() => {
  api.storeId = 'loja-1';
  api.load.mockReset().mockResolvedValue([modelo()]);
  api.save.mockReset().mockResolvedValue({ ok: true });
});
afterEach(cleanup);

describe('configurador com banco assíncrono', () => {
  it('mostra carregando, sem dizer que não há modelos, e depois a lista', async () => {
    render(tela());
    expect(screen.getByText('Carregando modelos...')).toBeTruthy();
    expect(screen.queryByText('Nenhum modelo cadastrado.')).toBeNull();
    expect((await nome()).value).toBe('Mesa');
  });

  it('falha na leitura bloqueia a criação de modelo; tentar novamente recupera', async () => {
    api.load.mockRejectedValueOnce(new Error('sem conexão'));
    render(tela());
    expect(await screen.findByText('sem conexão')).toBeTruthy();
    expect(botao('Novo modelo').disabled).toBe(true);
    fireEvent.click(botao('Tentar novamente'));
    expect((await nome()).value).toBe('Mesa');
    expect(api.save).not.toHaveBeenCalled();
  });

  it('digitação rápida grava em fila e termina com o texto mais recente', async () => {
    const primeira = adiado<{ ok: true }>();
    api.save.mockReturnValueOnce(primeira.promise);
    render(tela());
    const campo = await nome();
    for (const value of ['Mesa A', 'Mesa AB', 'Mesa ABC']) {
      fireEvent.change(campo, { target: { value } });
      expect(campo.value).toBe(value);
      await waitFor(() => expect(api.save).toHaveBeenCalledTimes(1));
    }
    primeira.resolve({ ok: true });
    await waitFor(() => expect(screen.queryByText('Salvando...')).toBeNull());
    expect(api.save.mock.calls.map(c => c[1][0].name)).toEqual(['Mesa A', 'Mesa ABC']);
  });

  it('falha ao gravar mantém o texto, avisa, e salvar de novo grava', async () => {
    api.save.mockResolvedValueOnce({ ok: false, error: 'sem permissão' });
    render(tela());
    const campo = await nome();
    fireEvent.change(campo, { target: { value: 'Mesa nova' } });
    expect(await screen.findByText('sem permissão')).toBeTruthy();
    expect(campo.value).toBe('Mesa nova');
    fireEvent.click(botao('Salvar de novo'));
    await waitFor(() => expect(screen.queryByText('sem permissão')).toBeNull());
    expect(api.save).toHaveBeenCalledTimes(2);
    expect(api.save.mock.calls[1][1][0].name).toBe('Mesa nova');
  });

  describe('descartar alterações', () => {
    const sofa = () => modelo({
      id: 'm2', name: 'Sofá',
      blocks: [{ id: 'b2', name: 'Estrutura', categories: [
        { id: 'c2', name: 'Madeira', checklist: [], fields: [] },
        { id: 'c3', name: 'Espuma', checklist: [], fields: [] },
      ] }],
    });
    const seta = (texto: RegExp) => screen.getAllByRole('button', { name: texto }).find(b => b.hasAttribute('aria-expanded'))!;
    const aberta = (texto: RegExp) => seta(texto).getAttribute('aria-expanded');
    const editarNome = async (value: string) => fireEvent.change(await nome(), { target: { value } });

    beforeEach(() => {
      api.load.mockImplementation(async () => [modelo(), sofa()]);
      api.save.mockResolvedValue({ ok: false, error: 'sem permissão' });
    });

    it('volta só o modelo aberto, mantendo a seleção e as seções', async () => {
      render(tela());
      await nome();
      fireEvent.click(screen.getByRole('button', { name: /^Sofá/ }));
      fireEvent.click(seta(/^Madeira/));
      fireEvent.click(seta(/^Espuma/));
      await editarNome('Sofá errado');
      await screen.findByText('sem permissão');

      fireEvent.click(botao('Descartar alterações'));
      await waitFor(async () => expect((await nome()).value).toBe('Sofá'));
      expect(aberta(/^Madeira/)).toBe('false');
      expect(aberta(/^Espuma/)).toBe('true');
      expect(screen.queryByRole('alert')).toBeNull();
    });

    it('mantém a edição não salva de outro modelo, com aviso', async () => {
      render(tela());
      await editarNome('Mesa nova');
      await screen.findByText('sem permissão');
      fireEvent.click(screen.getByRole('button', { name: /^Sofá/ }));
      await editarNome('Sofá errado');
      await waitFor(() => expect(botao('Descartar alterações').disabled).toBe(false));

      fireEvent.click(botao('Descartar alterações'));
      expect(await screen.findByText('Ainda há alterações não salvas em: Mesa nova.')).toBeTruthy();
      expect((await nome()).value).toBe('Sofá');
      api.save.mockClear().mockResolvedValue({ ok: true });
      fireEvent.click(botao('Salvar de novo'));
      await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
      expect(api.save.mock.calls[0][1].map((m: { name: string }) => m.name)).toEqual(['Mesa nova', 'Sofá']);
    });

    it('falha ao ler o banco mantém a edição na tela', async () => {
      render(tela());
      await editarNome('Mesa nova');
      await screen.findByText('sem permissão');
      api.load.mockRejectedValueOnce(new Error('sem conexão'));
      fireEvent.click(botao('Descartar alterações'));
      expect(await screen.findByText(/Não foi possível descartar as alterações. sem conexão/)).toBeTruthy();
      expect((await nome()).value).toBe('Mesa nova');
      expect(screen.getByText('sem permissão')).toBeTruthy();
    });

    it('modelo novo que nunca foi salvo sai da lista', async () => {
      render(tela());
      await nome();
      fireEvent.click(botao('Novo modelo'));
      fireEvent.change(screen.getByLabelText('Nome do novo modelo'), { target: { value: 'Rack' } });
      fireEvent.click(botao('Criar modelo'));
      await screen.findByText('sem permissão');
      expect((await nome()).value).toBe('Rack');
      fireEvent.click(botao('Descartar alterações'));
      await waitFor(async () => expect((await nome()).value).toBe('Mesa'));
      expect(screen.queryByText('Rack')).toBeNull();
    });
  });

  it('só anuncia a publicação depois de gravar', async () => {
    api.save.mockResolvedValueOnce({ ok: false, error: 'sem permissão' });
    render(tela());
    await nome();
    fireEvent.click(botao('Publicar versão'));
    expect(await screen.findByText('sem permissão')).toBeTruthy();
    expect(screen.queryByText(/publicado com sucesso/)).toBeNull();
  });

  it('troca de loja: resposta atrasada da loja anterior é ignorada', async () => {
    const antiga = adiado<unknown[]>();
    api.load.mockImplementation((id: string) => (id === 'loja-1' ? antiga.promise : Promise.resolve([modelo({ id: 'm2', name: 'Sofá' })])));
    const { rerender } = render(tela());
    await waitFor(() => expect(api.load).toHaveBeenCalledWith('loja-1'));
    api.storeId = 'loja-2';
    rerender(tela());
    const campo = await nome();
    antiga.resolve([modelo()]);
    await antiga.promise;
    await new Promise(r => setTimeout(r, 0));
    expect(campo.value).toBe('Sofá');
    fireEvent.change(campo, { target: { value: 'Sofá 2' } });
    await waitFor(() => expect(api.save).toHaveBeenCalledTimes(1));
    expect(api.save.mock.calls[0][0]).toBe('loja-2');
  });
});

describe('escolha de modelo com banco assíncrono', () => {
  const fluxo = () => React.createElement(ServiceConfigForm, { item: { name: 'Avulso' } as any, modelOnly: true, onConfirm: () => {} });

  it('mostra carregando e lista só os publicados', async () => {
    api.load.mockResolvedValue([modelo(), modelo({ id: 'm2', name: 'Sofá', status: 'PUBLICADO' })]);
    render(fluxo());
    expect(screen.getByText('Carregando modelos...')).toBeTruthy();
    expect(screen.queryByText('Ainda não há modelos disponíveis')).toBeNull();
    expect(await screen.findByText('Sofá')).toBeTruthy();
    expect(screen.queryByText('Mesa')).toBeNull();
  });

  it('erro não vira "sem modelos"', async () => {
    api.load.mockRejectedValueOnce(new Error('sem conexão'));
    render(fluxo());
    expect(await screen.findByText('sem conexão')).toBeTruthy();
    expect(screen.queryByText('Ainda não há modelos disponíveis')).toBeNull();
  });
});
