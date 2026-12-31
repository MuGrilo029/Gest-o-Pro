// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

const storeState = vi.hoisted(() => ({ detailed: true }));

vi.mock('../contexts/StoreContext', () => ({
  useStore: () => ({ activeStore: { id: 'store-1' }, isModuleEnabled: () => storeState.detailed }),
}));

vi.mock('../lib/supabase', () => ({ supabase: { storage: { from: () => ({}) } } }));

// Loja sem modelo publicado: o modelo do orçamento antigo não existe mais.
vi.mock('../lib/customProductionModels', async importOriginal => ({
  ...(await importOriginal<typeof import('../lib/customProductionModels')>()),
  loadCustomProductionModels: async () => [],
}));

import { ServiceConfigForm } from '../components/ServiceConfigForm';
import { DialogHost } from '../components/UI';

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

const item = { id: 'svc-1', name: 'Mesa sob medida', category: 'Serviços', price: 0, stock: 0, cartQty: 1 } as never;
const RESUMO = 'Dados do modelo anterior: Mesa antiga';
const TEXTO = 'Observações sobre a terceirização...';

const abrir = (initialSpecs?: string) => {
  const onConfirm = vi.fn();
  render(
    React.createElement(
      React.Fragment,
      null,
      React.createElement(ServiceConfigForm, { item, initialSpecs, onConfirm }),
      React.createElement(DialogHost)
    )
  );
  return onConfirm;
};

const botao = (name: string) => screen.getByRole('button', { name }) as HTMLButtonElement;
const confirmar = () => fireEvent.click(botao('Confirmar Configuração'));
const pedirTroca = async () => {
  fireEvent.click(botao('Terceirizado'));
  return within(await screen.findByRole('alertdialog', { name: 'Trocar para terceirizado' }));
};

beforeEach(() => {
  storeState.detailed = true;
});
afterEach(cleanup);

describe('cliques no orçamento legado de Produção sob medida', () => {
  it('Confirmar sem edição regrava o mesmo JSON como produção interna', () => {
    const onConfirm = abrir(LEGADO);
    expect(screen.getByText(RESUMO)).toBeTruthy();
    confirmar();
    expect(onConfirm.mock.calls).toEqual([['INTERNAL', LEGADO]]);
  });

  it('Cancelar a troca para Terceirizado mantém o legado e o JSON original', async () => {
    const onConfirm = abrir(LEGADO);
    const aviso = await pedirTroca();
    expect(aviso.getByText(/descarta os dados de produção preenchidos/)).toBeTruthy();
    fireEvent.click(aviso.getByRole('button', { name: 'Cancelar' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());

    expect(screen.getByText(RESUMO)).toBeTruthy();
    expect(screen.queryByPlaceholderText(TEXTO)).toBeNull();
    confirmar();
    expect(onConfirm.mock.calls).toEqual([['INTERNAL', LEGADO]]);
  });

  it('Trocar descarta o legado e grava só o texto novo', async () => {
    const onConfirm = abrir(LEGADO);
    const aviso = await pedirTroca();
    // Enquanto o aviso está aberto, nada muda.
    expect(screen.getByText(RESUMO)).toBeTruthy();
    fireEvent.click(aviso.getByRole('button', { name: 'Trocar' }));

    const texto = (await screen.findByPlaceholderText(TEXTO)) as HTMLTextAreaElement;
    expect(texto.value).toBe('');
    expect(screen.queryByText(RESUMO)).toBeNull();
    fireEvent.change(texto, { target: { value: 'Marcenaria parceira, 80 cm' } });
    confirmar();
    expect(onConfirm.mock.calls).toEqual([['OUTSOURCED', 'Marcenaria parceira, 80 cm']]);
  });
});

describe('limites dos gates', () => {
  it('serviço novo sem modelo: Confirmar fica travado e não grava', () => {
    const onConfirm = abrir();
    expect(botao('Confirmar Configuração').disabled).toBe(true);
    confirmar();
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it('serviço novo sem dados: troca para Terceirizado sem pedir confirmação', async () => {
    abrir();
    fireEvent.click(botao('Terceirizado'));
    expect(await screen.findByPlaceholderText(TEXTO)).toBeTruthy();
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });

  it('módulo desligado: sem seletor de tipo, e Confirmar sem edição preserva o JSON', () => {
    storeState.detailed = false;
    const onConfirm = abrir(LEGADO);
    expect(screen.queryByRole('button', { name: 'Terceirizado' })).toBeNull();
    confirmar();
    expect(onConfirm.mock.calls).toEqual([['OUTSOURCED', LEGADO]]);
  });
});
