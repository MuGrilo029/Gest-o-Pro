// @vitest-environment jsdom
// Editar venda sem cancelar: tela de Vendas e store de verdade, com um edit_sale falso em memória.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

type Row = Record<string, any>;
const db = vi.hoisted(() => ({
  tables: {} as Record<string, any[]>, calls: [] as [string, any][], writes: [] as string[], rpc: null as any, previews: [] as any[], preview: null as any, manager: true,
}));

vi.mock('../lib/supabase', () => {
  const query = (table: string) => {
    const filters: [string, any][] = [];
    const write = (op: string) => () => { db.writes.push(`${table}.${op}`); return q; };
    const exec = async () => {
      return { data: (db.tables[table] || []).filter(r => filters.every(([k, v]) => r[k] === v)).map(r => structuredClone(r)), error: null };
    };
    const q: any = {
      select: () => q,
      eq: (k: string, v: any) => { filters.push([k, v]); return q; },
      single: () => Promise.resolve({ data: null, error: null }), maybeSingle: () => Promise.resolve({ data: null, error: null }),
      insert: write('insert'), update: write('update'), delete: write('delete'), upsert: write('upsert'),
      then: (ok: any, ko: any) => exec().then(ok, ko),
    };
    for (const m of ['order', 'limit', 'neq', 'or', 'in', 'is', 'gte', 'lte', 'range', 'not']) q[m] = () => q;
    return q;
  };
  const channel: any = { on: () => channel, subscribe: () => channel };
  return { supabase: {
    from: query, channel: () => channel, removeChannel: () => {},
    rpc: async (name: string, args: any) => {
      if (args.p_dry_run) { db.previews.push(args); return db.preview(args); }
      db.calls.push([name, args]);
      return db.rpc(args);
    },
  } };
});
const loja = { id: 'loja-1' };
vi.mock('../contexts/StoreContext', () => ({
  useStore: () => ({
    activeStore: loja, status: 'ready', role: db.manager ? 'OWNER' : 'SELLER', isManager: db.manager, isPlatformAdmin: false, sellerDiscountLimit: 10,
    isModuleEnabled: () => true,
  }),
}));
vi.mock('../hooks/useHideBoleto', () => ({ useHideBoleto: () => false }));

import { AppProvider, useAppStore } from '../store';
import { Sales } from '../pages/Sales';
import { editQuantityLimit, nextEditQuantity } from '../lib/saleEdit';
import { getToasts, removeToast } from '../lib/toasts';

let store: ReturnType<typeof useAppStore>;
const Tela = () => { store = useAppStore(); return React.createElement(Sales); };

const item = (over: Row = {}): Row => ({
  id: 'i1', product_id: 'p1', product_name: 'Cadeira', description: 'Assento com costura dupla', quantity: 2, unit_price: 100, category: 'Cadeiras',
  color: 'Azul', by_order: false, variant_id: 'v1', variant_name: 'Azul', service_type: null, service_specs: null, ...over,
});
const receita = (over: Row = {}): Row => ({ id: 't1', sale_id: 's1', type: 'INCOME', status: 'PAID', amount: 200, due_date: '2026-12-20', date: '2026-12-20', ...over });
const venda = (over: Row = {}): Row => ({
  id: 's1', customer_name: 'Bia', customer_phone: '11999990000', customer_address: 'Rua A, 1', delivery_type: 'PICKUP', date: '2026-12-20',
  total: 200, discount: 0, payment_method: 'Pix', payment_type: 'FULL', remaining_status: 'PAID', status: 'COMPLETED', sale_items: [item()], ...over,
});
/** Entrada de 80 paga e 120 em aberto. */
const comEntrada = () => {
  db.tables.sales = [venda({ payment_type: 'PARTIAL', down_payment: 80, remaining_amount: 120, remaining_status: 'PENDING', remaining_payment_method: 'Pix' })];
  db.tables.transactions = [receita({ amount: 80 }), receita({ id: 't2', amount: 120, status: 'PENDING', due_date: '2027-02-10' }), receita({ id: 't3', type: 'EXPENSE', amount: 5 })];
};

const abrir = async () => {
  render(React.createElement(AppProvider, null, React.createElement(Tela)));
  await waitFor(() => expect(store.sales).toHaveLength(db.tables.sales.length));
  await act(async () => { store.setEditingSaleId('s1'); store.navigateTo('SALES'); });
  await waitFor(() => expect(screen.queryByText('Conferindo…')).toBeNull());
};
const botao = (name: string | RegExp) => screen.getByRole('button', { name });
const pagamentos = () => within(screen.getByTestId('edit-payments')).getAllByText(/^R\$/).map(e => e.textContent!.replace(/\s/g, ' '));
const quantidade = (acao: 'Aumentar' | 'Diminuir', vezes = 1, nome = 'Cadeira') => {
  for (let i = 0; i < vezes; i++) fireEvent.click(botao(`${acao} quantidade de ${nome}`));
};
const voltarAoCarrinho = () => fireEvent.click(screen.getAllByRole('button', { name: /voltar/i })[0]);
const continuar = () => fireEvent.click(botao(/^continuar$/i));
const revisar = () => fireEvent.click(botao(/salvar venda/i));
const salvar = async () => {
  revisar();
  await act(async () => { fireEvent.click(botao('Salvar Alterações')); });
};
const AVISO = 'Nesta venda só nome e dados do cliente podem ser editados.';
/** O aviso aparece e não há como mudar itens nem desconto. */
const esperaTravada = () => {
  expect(screen.getByTestId('sale-edit-warning').textContent).toContain(AVISO);
  expect((screen.getByLabelText('Desconto') as HTMLInputElement).disabled).toBe(true);
  expect((botao(/voltar para produtos/i) as HTMLButtonElement).disabled).toBe(true);
  expect((botao(/salvar venda/i) as HTMLButtonElement).disabled).toBe(false);
};
const enviado = () => db.calls.filter(c => c[0] === 'edit_sale').at(-1)![1];
const erro = (hint: string | null, message = 'x', code = 'P0001') => () => ({ data: null, error: { code, hint, message } });

beforeEach(() => {
  db.tables = {
    products: [{ id: 'p1', name: 'Cadeira', description: 'Descrição do cadastro', price: 100, cost: 50, quantity: 1, category: 'Cadeiras', has_variations: true,
      variants: [{ id: 'v1', name: 'Azul', quantity: 1 }, { id: 'v2', name: 'Verde', quantity: 0 }] }],
    sales: [venda()], transactions: [receita()],
  };
  db.calls = [];
  db.writes = [];
  db.previews = [];
  // Mesma regra do servidor: pago = o maior entre PAID e o cabeçalho; valores só mudam se o Financeiro confere.
  db.preview = (a: any) => {
    const s = db.tables.sales.find(x => x.id === a.p_sale)!;
    const income = db.tables.transactions.filter(t => t.sale_id === s.id && t.type === 'INCOME');
    const paidRows = income.filter(t => t.status === 'PAID').reduce((acc, t) => acc + t.amount, 0);
    const header = s.payment_type === 'PARTIAL' ? (s.down_payment || 0) + (s.remaining_status === 'PAID' ? s.remaining_amount || 0 : 0)
      : s.remaining_status === 'PENDING' ? 0 : s.total;
    const paid = Math.max(paidRows, header);
    const confere = income.length > 0 && income.reduce((acc, t) => acc + t.amount, 0) === s.total && header <= paidRows;
    return { data: { sale_id: s.id, total: s.total, paid, open: s.total - paid, stock: [], warnings: confere ? [] : [AVISO] }, error: null };
  };
  db.manager = true;
  db.rpc = (a: any) => {
    const paid = a.p_expected.paid, total = a.p_sale_data.total;
    return { data: { sale_id: a.p_sale, total, paid, open: total - paid, stock: [], warnings: [] }, error: null };
  };
  getToasts().forEach(t => removeToast(t.id));
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'log').mockImplementation(() => {});
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('editar venda', () => {
  it('só o nome: uma chamada, com todos os dados do item (variação, cor, descrição) e o pago esperado', async () => {
    await abrir();
    fireEvent.change(screen.getByDisplayValue('Bia'), { target: { value: 'Bianca' } });
    await salvar();
    expect(await screen.findByText('Venda atualizada com sucesso.')).toBeTruthy();
    expect(db.calls.map(c => c[0])).toEqual(['edit_sale']);
    expect(db.writes).toEqual([]);
    // A abertura fez só a prévia, com os itens originais.
    expect(db.previews[0]).toMatchObject({ p_sale: 's1', p_dry_run: true, p_items: [{ product_id: 'p1', variant_id: 'v1', quantity: 2 }] });
    expect(enviado()).toMatchObject({
      p_sale: 's1', p_expected: { total: 200, paid: 200 },
      p_sale_data: { customer_name: 'Bianca', customer_address: 'Rua A, 1', total: 200, discount: 0, due_date: null },
      p_items: [{ product_id: 'p1', variant_id: 'v1', variant_name: 'Azul', quantity: 2, unit_price: 100, color: 'Azul', description: 'Assento com costura dupla', by_order: false }],
    });
    // Não mudou: as chaves nem vão, para o banco manter o que está gravado.
    expect(Object.keys(JSON.parse(JSON.stringify(enviado().p_sale_data)))).not.toEqual(expect.arrayContaining(['payment_method']));
    expect(JSON.parse(JSON.stringify(enviado().p_sale_data))).not.toHaveProperty('remaining_payment_method');
  });

  it('quantidade sobe até estoque + o que já está na venda, e a diferença vira saldo com vencimento', async () => {
    await abrir();
    voltarAoCarrinho();
    quantidade('Aumentar', 3);
    expect(screen.getByText(/Máximo disponível: 3/)).toBeTruthy();
    continuar();
    expect(pagamentos()).toEqual(['R$ 200,00', 'R$ 100,00']);
    fireEvent.change(screen.getByLabelText('Vencimento do saldo'), { target: { value: '2027-03-01' } });
    await salvar();
    expect(enviado()).toMatchObject({ p_items: [{ quantity: 3 }], p_sale_data: { total: 300, due_date: '2027-03-01', remaining_payment_method: 'Dinheiro' }, p_expected: { total: 200, paid: 200 } });
  });

  it('quantidade desce com entrada paga: o pago fica e o saldo diminui, sem mexer no vencimento da parcela', async () => {
    comEntrada();
    await abrir();
    expect(pagamentos()).toEqual(['R$ 80,00', 'R$ 120,00']);
    expect(screen.queryByLabelText('Vencimento do saldo')).toBeNull();
    expect(screen.getByText(/10\/02\/2027/)).toBeTruthy();
    voltarAoCarrinho();
    quantidade('Diminuir');
    continuar();
    expect(pagamentos()).toEqual(['R$ 80,00', 'R$ 20,00']);
    await salvar();
    expect(enviado()).toMatchObject({ p_items: [{ quantity: 1 }], p_sale_data: { total: 100, due_date: null }, p_expected: { total: 200, paid: 80 } });
  });

  it('várias parcelas em aberto: mostra a última, que recebe a diferença, e o comprovante não fixa uma data', async () => {
    comEntrada();
    db.tables.transactions[1].amount = 60;
    db.tables.transactions.push(receita({ id: 't4', amount: 60, status: 'PENDING', due_date: '2027-03-10' }));
    await abrir();
    expect(screen.getByText(/2 parcelas em aberto, a última com vencimento em 10\/03\/2027\. A diferença é ajustada a partir da última/)).toBeTruthy();
    revisar();
    expect(screen.queryByText(/Vencimento do saldo:/)).toBeNull();
  });

  it('seletor de variação desconta o que já está no carrinho: sem saldo, não deixa adicionar', async () => {
    await abrir();
    voltarAoCarrinho();
    fireEvent.click(screen.getByText('Cadeira', { selector: 'h3' }));
    expect(screen.getByText(/Azul — 1 disponível/)).toBeTruthy();
    fireEvent.click(botao('Adicionar'));
    fireEvent.click(screen.getByText('Cadeira', { selector: 'h3' }));
    expect(screen.getByText(/Azul — 0 disponível/)).toBeTruthy();
    expect((botao('Adicionar') as HTMLButtonElement).disabled).toBe(true);
  });

  it('saldo em aberto sem data nem forma gravada: nada é inventado; mudar a forma envia só ela', async () => {
    comEntrada();
    db.tables.sales[0].remaining_payment_method = null;
    db.tables.transactions[1].due_date = null;
    await abrir();
    expect(screen.queryByLabelText('Vencimento do saldo')).toBeNull();
    expect(screen.queryByText(/Vencimento do saldo:/)).toBeNull();
    revisar();
    expect(screen.queryByText(/Vencimento do saldo:/)).toBeNull();
    fireEvent.click(botao('Corrigir'));
    expect((screen.getByLabelText('Método do saldo') as HTMLSelectElement).selectedOptions[0].text).toBe('Não informado');
    fireEvent.change(screen.getByLabelText('Método do saldo'), { target: { value: 'Dinheiro' } });
    await salvar();
    expect(enviado().p_sale_data).toMatchObject({ remaining_payment_method: 'Dinheiro', due_date: null });
    expect(enviado().p_sale_data.payment_method).toBeUndefined();
  });

  it('desconto muda o valor; total abaixo do pago não deixa revisar', async () => {
    comEntrada();
    await abrir();
    fireEvent.change(screen.getByLabelText('Desconto'), { target: { value: '50' } });
    expect(pagamentos()).toEqual(['R$ 80,00', 'R$ 70,00']);
    fireEvent.change(screen.getByLabelText('Desconto'), { target: { value: '130' } });
    expect(screen.getByRole('alert').textContent).toMatch(/não pode ficar menor que o valor já pago/);
    expect((botao(/salvar venda/i) as HTMLButtonElement).disabled).toBe(true);
  });

  it('variação sem estoque no cadastro, mas presente na venda, continua disponível', async () => {
    db.tables.products[0].quantity = 0;
    db.tables.products[0].variants[0].quantity = 0;
    await abrir();
    voltarAoCarrinho();
    quantidade('Diminuir');
    quantidade('Aumentar', 3);
    expect(screen.getByText(/Máximo disponível: 2/)).toBeTruthy();
    continuar();
    await salvar();
    expect(enviado().p_items[0].quantity).toBe(2);
  });

  it('encomenda da venda não tem limite e segue como encomenda', async () => {
    db.tables.sales = [venda({ sale_items: [item({ by_order: true })] })];
    await abrir();
    voltarAoCarrinho();
    quantidade('Aumentar', 4);
    continuar();
    await salvar();
    expect(enviado().p_items[0]).toMatchObject({ quantity: 6, by_order: true });
  });

  it('serviço que já estava na venda não pede a configuração de novo e mantém a especificação', async () => {
    db.tables.sales = [venda({ sale_items: [item({ product_id: null, variant_id: null, variant_name: null, product_name: 'Reforma', category: 'Serviços', service_type: 'INTERNAL', service_specs: '{"a":1}' })] })];
    await abrir();
    voltarAoCarrinho();
    continuar();
    expect(screen.queryByText('Configuração de Serviço')).toBeNull();
    await salvar();
    expect(enviado().p_items[0]).toMatchObject({ service_type: 'INTERNAL', service_specs: '{"a":1}', product_id: null });
  });

  it('venda sem lançamento: o pago vem da própria venda e vai como esperado', async () => {
    db.tables.transactions = [];
    await abrir();
    expect(pagamentos()).toEqual(['R$ 200,00', 'R$ 0,00']);
    esperaTravada();
    fireEvent.change(screen.getByDisplayValue('Bia'), { target: { value: 'Bianca' } });
    await salvar();
    expect(enviado()).toMatchObject({ p_expected: { total: 200, paid: 200 }, p_sale_data: { customer_name: 'Bianca', due_date: null } });
  });

  it('entrada sem lançamento e com a situação do restante vazia: usa o pago do servidor, não o da tela', async () => {
    db.tables.sales = [venda({ payment_type: 'PARTIAL', down_payment: 80, remaining_amount: 120, remaining_status: null })];
    db.tables.transactions = [];
    await abrir();
    expect(store.sales[0].remainingStatus).toBe('PAID'); // a store lê vazio como pago
    expect(pagamentos()).toEqual(['R$ 80,00', 'R$ 120,00']);
    esperaTravada();
    await salvar();
    expect(enviado().p_expected).toEqual({ total: 200, paid: 80 });
  });

  it('produto com variações e a marca desligada: na edição pede a variação', async () => {
    db.tables.products.push({ id: 'p2', name: 'Banco', price: 50, quantity: 2, category: 'Cadeiras', has_variations: false, variants: [{ id: 'v9', name: 'Alto', quantity: 2 }] });
    await abrir();
    voltarAoCarrinho();
    fireEvent.click(screen.getByText('Banco'));
    expect(screen.getByText(/Alto — 2 disponível/)).toBeTruthy();
  });

  it('Financeiro não confere: a forma de pagamento ainda pode mudar', async () => {
    db.tables.transactions = [receita({ amount: 150 })];
    await abrir();
    esperaTravada();
    fireEvent.change(screen.getByLabelText('Método de Pagamento'), { target: { value: 'Dinheiro' } });
    await salvar();
    expect(enviado().p_sale_data).toMatchObject({ payment_method: 'Dinheiro', total: 200, discount: 0 });
  });

  it('pago acima do total: mudar só o nome é permitido', async () => {
    db.tables.transactions = [receita({ amount: 250 })];
    await abrir();
    expect(pagamentos()).toEqual(['R$ 250,00', 'R$ 0,00']);
    expect(screen.queryByRole('alert')).toBeNull();
    esperaTravada();
    fireEvent.change(screen.getByDisplayValue('Bia'), { target: { value: 'Bianca' } });
    await salvar();
    expect(enviado()).toMatchObject({ p_expected: { total: 200, paid: 250 }, p_sale_data: { customer_name: 'Bianca' } });
    expect(await screen.findByText('Venda atualizada com sucesso.')).toBeTruthy();
  });

  it('total gravado diferente da soma dos itens: sem mudança, mostra o gravado e não cria saldo', async () => {
    db.tables.sales = [venda({ total: 180 })];
    db.tables.transactions = [receita({ amount: 180 })];
    await abrir();
    expect(pagamentos()).toEqual(['R$ 180,00', 'R$ 0,00']);
    expect(screen.queryByLabelText('Vencimento do saldo')).toBeNull();
    await salvar();
    // O servidor confere o total enviado com os itens; sem mudança, mantém o gravado.
    expect(enviado()).toMatchObject({ p_expected: { total: 180, paid: 180 }, p_sale_data: { total: 200, due_date: null } });
  });

  it('outro aviso do servidor aparece, mas não trava os itens', async () => {
    const ok = db.preview;
    db.preview = (a: any) => { const r = ok(a); r.data.warnings = ['Confira o boleto.']; return r; };
    await abrir();
    expect(screen.getByTestId('sale-edit-warning').textContent).toBe('Confira o boleto.');
    expect((botao(/voltar para produtos/i) as HTMLButtonElement).disabled).toBe(false);
  });

  it('não leu os pagamentos: bloqueia, e "Conferir de novo" libera', async () => {
    const ok = db.preview;
    db.preview = () => { throw new TypeError('Failed to fetch'); };
    await abrir();
    expect(screen.getByRole('alert').textContent).toMatch(/conferir o que já foi pago/);
    expect((botao(/salvar venda/i) as HTMLButtonElement).disabled).toBe(true);
    db.preview = ok;
    await act(async () => { fireEvent.click(botao('Conferir de novo')); });
    expect(pagamentos()).toEqual(['R$ 200,00', 'R$ 0,00']);
    expect((botao(/salvar venda/i) as HTMLButtonElement).disabled).toBe(false);
  });

  it('depois de editar, "Nova venda" abre o PDV limpo', async () => {
    await abrir();
    await salvar();
    await act(async () => { fireEvent.click(botao(/nova venda/i)); });
    expect(screen.queryByText('Venda atualizada com sucesso.')).toBeNull();
    expect(screen.getByText('Carrinho vazio')).toBeTruthy();
  });
});

describe('teto de quantidade na edição', () => {
  const produtos = [{ id: 'p1', quantity: 5, variants: [{ id: 'v1', quantity: 3 }, { id: 'v2', quantity: 2 }] }] as any;
  const linha = (id: string, cartQty: number, over: Row = {}): any => ({ id, productId: 'p1', variantId: 'v1', cartQty, ...over });
  const original = [{ productId: 'p1', variantId: 'v1', quantity: 1 }, { productId: 'p1', variantId: 'v1', quantity: 2 }] as any;

  it('itens repetidos: as linhas do mesmo produto e variação dividem estoque + o que já estava na venda', () => {
    const a = linha('a', 1), b = linha('b', 2);
    expect(editQuantityLimit(a, [a, b], original, produtos)).toBe(4); // 3 + 3 - 2
    expect(editQuantityLimit(b, [a, b], original, produtos)).toBe(5); // 3 + 3 - 1
    const cheia = linha('b', 6);
    expect(editQuantityLimit(a, [a, cheia], original, produtos)).toBe(0);
  });

  it('outra variação, encomenda e serviço não entram na conta', () => {
    const a = linha('a', 1);
    const outras = [linha('b', 2, { variantId: 'v2' }), linha('c', 9, { byOrder: true }), linha('d', 9, { category: 'Serviços' })];
    expect(editQuantityLimit(a, [a, ...outras], original, produtos)).toBe(6);
    expect(outras.slice(1).map(l => editQuantityLimit(l, [a, ...outras], original, produtos))).toEqual([null, null]);
  });

  it('o + para no teto, o − para em 1, e a linha que já passou do teto não é reduzida sozinha', () => {
    expect([nextEditQuantity(3, 1, 4), nextEditQuantity(4, 1, 4), nextEditQuantity(6, 1, 4)]).toEqual([4, 4, 6]);
    expect([nextEditQuantity(6, -1, 4), nextEditQuantity(1, -1, 4), nextEditQuantity(9, 1, null)]).toEqual([5, 1, 10]);
  });
});

describe('erros do edit_sale', () => {
  it.each([
    ['TOTAL_BELOW_PAID', erro('TOTAL_BELOW_PAID'), /menor que o valor já pago/],
    ['NO_STOCK', erro('NO_STOCK', 'Estoque insuficiente para Cadeira (Azul): disponível 1, necessário 2.'), /Estoque insuficiente para Cadeira \(Azul\).*Nada foi salvo/],
    ['LOCKED', erro('LOCKED', 'Há itens já entregues: não é possível remover nem reduzir.'), /itens já entregues/],
    ['sem permissão', erro(null, 'permission denied', '42501'), /Só o dono ou o gerente/],
    ['função ainda não aplicada', erro(null, 'Could not find the function', 'PGRST202'), /ainda não foi liberada/],
    ['rede', () => { throw new TypeError('Failed to fetch'); }, /Confira a venda no Histórico/],
    ['variação obrigatória', erro(null, 'Escolha a variação de Cadeira.'), /Escolha a variação de Cadeira\. Nada foi salvo/],
    ['outro', erro(null, 'Informe ao menos um item.'), /Informe ao menos um item/],
  ])('%s: mensagem clara e a edição continua aberta', async (_nome, rpc, texto) => {
    db.rpc = rpc;
    await abrir();
    fireEvent.change(screen.getByDisplayValue('Bia'), { target: { value: 'Bianca' } });
    await salvar();
    expect(screen.getByRole('alert').textContent).toMatch(texto);
    expect(screen.queryByText('Venda atualizada com sucesso.')).toBeNull();
    expect(store.editingSaleId).toBe('s1');
    expect(store.sales[0].customerName).toBe('Bia');
  });

  it('SALE_CHANGED: recarrega a venda e os pagamentos atuais, e a nova tentativa usa os valores novos', async () => {
    comEntrada();
    await abrir();
    const ok = db.rpc;
    db.rpc = () => {
      db.tables.transactions.push(receita({ id: 't4', amount: 20 }));
      db.tables.transactions[1].amount = 100;
      return erro('SALE_CHANGED')();
    };
    await salvar();
    await waitFor(() => expect(pagamentos()).toEqual(['R$ 100,00', 'R$ 100,00']));
    expect(screen.getByRole('alert').textContent).toMatch(/mudou ou recebeu um pagamento/);
    db.rpc = ok;
    await salvar();
    expect(enviado().p_expected).toEqual({ total: 200, paid: 100 });
    expect(await screen.findByText('Venda atualizada com sucesso.')).toBeTruthy();
  });

  it('vendedor é recusado antes de chamar o servidor', async () => {
    db.manager = false;
    await abrir();
    expect(screen.getByRole('alert').textContent).toMatch(/Só o dono ou o gerente/);
    expect((botao(/salvar venda/i) as HTMLButtonElement).disabled).toBe(true);
    expect([...db.calls, ...db.previews]).toEqual([]);
  });
});
