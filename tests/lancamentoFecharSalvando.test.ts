// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import React from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';

const state = vi.hoisted(() => ({ add: vi.fn(), notify: vi.fn() }));

vi.mock('../contexts/StoreContext', () => ({
  useStore: () => ({
    activeStore: { id: 'loja-1' }, role: 'OWNER', isPlatformAdmin: false,
    isModuleEnabled: () => true, canAccessView: () => true, hasPermission: () => true,
  }),
}));
vi.mock('../lib/supabase', () => ({ supabase: { rpc: () => Promise.resolve({ data: true, error: null }) } }));
vi.mock('../store', () => ({
  useAppStore: () => ({
    transactions: [], categories: [], categoryGroups: [], sales: [], customers: [], companySettings: { name: 'Loja' },
    addTransaction: state.add, payBoleto: vi.fn(), addNotification: state.notify,
  }),
}));

import { Financial } from '../pages/Financial';
import { MobileBoletos } from '../components/mobile/MobileBoletos';
import { MobileFinancial } from '../components/mobile/MobileFinancial';

afterEach(() => { cleanup(); vi.clearAllMocks(); });

const telas: [string, () => React.ReactElement][] = [
  ['computador', () => React.createElement(Financial as React.FC<any>, { type: 'PAYABLES' })],
  ['Boletos no celular', () => React.createElement(MobileBoletos)],
  ['Contas a Pagar no celular', () => React.createElement(MobileFinancial, { type: 'PAYABLES' })],
];

// Fechar no meio da gravação apagaria o anexo que o lançamento está gravando.
describe.each(telas)('fechar o formulário durante a gravação (%s)', (_nome, tela) => {
  it.each([true, false])('continua aberto e salva uma vez só (gravou: %s)', async gravou => {
    let responder!: (ok: boolean) => void;
    state.add.mockReturnValue(new Promise<boolean>(resolve => { responder = resolve; }));
    render(tela());
    await act(async () => { fireEvent.click(screen.getAllByRole('button', { name: /Nov[oa]|Adicionar/ })[0]); });

    const form = () => Array.from(document.querySelectorAll('form')).find(f => f.querySelector('input[type=number]'));
    const texto = form()!.querySelector('input:not([type=number]):not([type=date]):not([type=file]):not([type=checkbox]):not([type=radio])')!;
    fireEvent.change(texto, { target: { value: 'Conta de luz' } });
    fireEvent.change(form()!.querySelector('input[type=number]')!, { target: { value: '10' } });
    fireEvent.submit(form()!);
    fireEvent.submit(form()!);
    expect(state.add).toHaveBeenCalledTimes(1);

    const fechar = () => screen.getAllByRole('button', { name: /^(Fechar|Close)/ })[0];
    fireEvent.click(fechar());
    expect(form()).toBeTruthy();
    expect(state.notify).not.toHaveBeenCalled();

    await act(async () => { responder(gravou); });
    if (gravou) {
      expect(form()).toBeUndefined();
      expect(state.notify).toHaveBeenCalledWith(expect.any(String), 'success');
    } else {
      expect(form()).toBeTruthy();
      expect(state.notify).not.toHaveBeenCalled();
      fireEvent.click(fechar());
      expect(form()).toBeUndefined();
    }
  });
});
