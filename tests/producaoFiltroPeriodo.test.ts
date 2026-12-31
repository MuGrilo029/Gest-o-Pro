// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';

const state = vi.hoisted(() => ({ orders: [] as any[] }));

vi.mock('../contexts/StoreContext', () => ({
  useStore: () => ({ activeStore: { id: 'loja-1' }, role: 'owner', isPlatformAdmin: false, isModuleEnabled: () => true }),
}));
vi.mock('../lib/supabase', () => ({ supabase: {} }));
vi.mock('../store', () => ({
  useAppStore: () => ({
    productionOrders: state.orders, deliveries: [], customers: [], companySettings: { name: 'Loja' },
    addProductionOrder: vi.fn(), addNotification: vi.fn(), addCustomer: vi.fn(), refreshData: vi.fn(),
    updateProductionOrderStatus: vi.fn(), deleteProductionOrder: vi.fn(),
  }),
}));

import { Production } from '../pages/Production';

const tzOriginal = process.env.TZ;
const relogio = (agora: string) => vi.setSystemTime(new Date(agora));
const os = (nome: string, date: string) => ({
  id: nome, customerName: 'Ana', itemName: nome, specs: 'Trocar tecido', quantity: 1, status: 'PENDING', date,
});
/** Abre a Produção (o filtro inicial é o mês atual) e devolve o container. */
const abrir = (...orders: ReturnType<typeof os>[]) => {
  state.orders = orders;
  return render(React.createElement(Production)).container;
};
const visiveis = () => state.orders.map(o => o.itemName).filter(nome => screen.queryByText(nome));
const periodo = (nome: string) => fireEvent.click(screen.getByRole('button', { name: nome }));
const escolherMes = (mes: number, ano: number) => {
  const [seletorMes, seletorAno] = screen.getAllByRole('combobox');
  fireEvent.change(seletorMes, { target: { value: String(mes - 1) } });
  fireEvent.change(seletorAno, { target: { value: String(ano) } });
};

// O dia que vale é o de Brasília, seja qual for o fuso da máquina.
describe.each(['America/Sao_Paulo', 'UTC'])('filtro de período da Produção (máquina em %s)', tz => {
  beforeEach(() => {
    process.env.TZ = tz;
    expect(new Date(2026, 0, 1).getTimezoneOffset()).toBe(tz === 'UTC' ? 0 : 180);
    vi.useFakeTimers({ toFake: ['Date'] });
    relogio('2026-12-31T23:59:30-03:00');
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    if (tzOriginal === undefined) delete process.env.TZ;
    else process.env.TZ = tzOriginal;
  });

  // A tela recebe -03:00 logo ao criar e UTC depois de recarregar do banco.
  it.each([
    ['20h59', '2026-12-31T20:59:00-03:00'],
    ['20h59 vinda do banco', '2026-12-31T23:59:00+00:00'],
    ['21h00', '2026-12-31T21:00:00-03:00'],
    ['21h00 vinda do banco', '2027-01-01T00:00:00+00:00'],
    ['23h59', '2026-12-31T23:59:00-03:00'],
    ['23h59 vinda do banco', '2027-01-01T02:59:00+00:00'],
  ])('OS de 31/12 às %s: aparece em Hoje e em dezembro, não em janeiro', (_nome, date) => {
    abrir(os('Mesa', date));
    expect(visiveis()).toEqual(['Mesa']); // mês atual
    periodo('Hoje');
    expect(visiveis()).toEqual(['Mesa']);
    cleanup();

    relogio('2027-01-02T10:00:00-03:00');
    abrir(os('Mesa', date));
    expect(visiveis()).toEqual([]); // janeiro
    escolherMes(12, 2026);
    expect(visiveis()).toEqual(['Mesa']);
  });

  it('OS só com data fica no dia certo', () => {
    abrir(os('Ontem', '2026-12-30'), os('Hoje mesmo', '2026-12-31'), os('Amanhã', '2027-01-01'));
    expect(visiveis()).toEqual(['Ontem', 'Hoje mesmo']);
    periodo('Hoje');
    expect(visiveis()).toEqual(['Hoje mesmo']);
  });

  it('OS antiga gravada só com data, devolvida pelo banco como meia-noite UTC, fica no dia certo', () => {
    relogio('2026-07-01T10:00:00-03:00');
    abrir(os('Junho', '2026-06-30T00:00:00+00:00'), os('Julho', '2026-07-01T00:00:00+00:00'));
    expect(visiveis()).toEqual(['Julho']);
    periodo('Hoje');
    expect(visiveis()).toEqual(['Julho']);
  });

  it('7 Dias é hoje e os 6 dias anteriores', () => {
    abrir(
      os('Oitavo dia', '2026-12-24T23:59:00-03:00'),
      os('Sétimo dia', '2026-12-25T00:00:00-03:00'),
      os('Agora', '2026-12-31T23:59:00-03:00'),
      os('Amanhã', '2027-01-01T00:00:00-03:00'),
    );
    periodo('7 Dias');
    expect(visiveis()).toEqual(['Sétimo dia', 'Agora']);
  });

  it('período personalizado inclui o primeiro e o último dia e exclui os vizinhos', () => {
    const container = abrir(
      os('Véspera', '2026-12-09T23:59:00-03:00'),
      os('Início', '2026-12-10T00:00:00-03:00'),
      os('Início sem hora', '2026-12-10'),
      os('Fim sem hora', '2026-12-15'),
      os('Fim', '2026-12-15T23:59:00-03:00'),
      os('Seguinte', '2026-12-16T00:00:00-03:00'),
    );
    periodo('Personalizado');
    const [inicio, fim] = container.querySelectorAll('input[type="date"]');
    fireEvent.change(inicio, { target: { value: '2026-12-10' } });
    fireEvent.change(fim, { target: { value: '2026-12-15' } });
    expect(visiveis()).toEqual(['Início', 'Início sem hora', 'Fim sem hora', 'Fim']);
  });
});
