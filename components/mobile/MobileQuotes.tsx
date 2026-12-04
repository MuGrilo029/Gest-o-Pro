import React, { useMemo, useState } from 'react';
import { Search, X, Trash2, FileSpreadsheet } from 'lucide-react';
import { useAppStore } from '../../store';
import { confirmDialog } from '../UI';
import { getUUID } from '../../lib/utils';
import { ManagerOnly } from '../ManagerOnly';
import { Quote, QuoteStatus } from '../../types';
import { formatCurrency, formatDisplayDate } from '../../lib/utils';

const DAY_MS = 86400000;

const STATUS_LABEL: Record<QuoteStatus, string> = {
  rascunho: 'Rascunho',
  enviado: 'Enviado',
  aprovado: 'Aprovado',
  recusado: 'Recusado',
};

const STATUS_STYLE: Record<QuoteStatus, string> = {
  rascunho: 'bg-slate-500/15 text-slate-300 border-slate-500/30',
  enviado: 'bg-indigo-500/15 text-indigo-300 border-indigo-500/30',
  aprovado: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
  recusado: 'bg-rose-500/15 text-rose-300 border-rose-500/30',
};

const STATUSES: QuoteStatus[] = ['rascunho', 'enviado', 'aprovado', 'recusado'];

const statusOf = (q: Quote): QuoteStatus => q.status || 'rascunho';

/** Enviado com validade vencida aparece como Expirado (mesma regra do desktop). */
const isExpired = (q: Quote) =>
  statusOf(q) === 'enviado' && new Date(q.date).getTime() + q.validityDays * DAY_MS < Date.now();

type Filter = 'TODOS' | QuoteStatus;

export const MobileQuotes: React.FC = () => {
  const { quotes, updateQuote, deleteQuote, addQuote, setPendingSale, addNotification } = useAppStore();
  const [filter, setFilter] = useState<Filter>('TODOS');
  const [search, setSearch] = useState('');
  const [openId, setOpenId] = useState<string | null>(null);

  const list = useMemo(() => {
    const term = search.trim().toLowerCase();
    return [...(quotes || [])]
      .filter(q => filter === 'TODOS' || statusOf(q) === filter)
      .filter(q => !term || q.clientName.toLowerCase().includes(term) || q.quoteNumber.toLowerCase().includes(term))
      .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
  }, [quotes, filter, search]);

  const open = (quotes || []).find(q => q.id === openId) || null;

  const setStatus = (q: Quote, status: QuoteStatus) => updateQuote({ ...q, status });

  /** Converter: só orçamento aprovado e ainda não convertido. Com desconto, fica no PDV desktop (o PDV mobile ainda não aplica desconto do orçamento). */
  const convert = async (q: Quote) => {
    if (statusOf(q) !== 'aprovado') { addNotification('Só é possível converter orçamento aprovado.', 'error'); return; }
    if (q.convertedSaleId) { addNotification('Este orçamento já foi convertido em venda.', 'info'); return; }
    if (q.discount > 0) { addNotification('Orçamento com desconto: converta pelo PDV desktop.', 'error'); return; }
    if (!(await confirmDialog(`Converter o orçamento ${q.quoteNumber} em venda? Você vai para o PDV para conferir e finalizar.`, { confirmLabel: 'Converter' }))) return;
    setPendingSale({
      quoteId: q.id,
      customerName: q.clientName,
      customerPhone: q.clientPhone,
      deliveryType: 'PICKUP',
      discount: 0,
      observations: q.observations,
      items: q.items.map(i => ({
        productId: i.productId,
        variantId: i.variantId,
        variantName: i.variantName,
        productName: i.productName,
        quantity: i.quantity,
        unitPrice: i.unitPrice,
        category: i.category,
        id: getUUID(),
      })) as any,
    });
    setOpenId(null);
  };

  /** Duplicar: cópia em rascunho, com data e validade de hoje e sem vínculo com venda. */
  const duplicate = (q: Quote) => {
    const newId = getUUID();
    addQuote({
      ...q,
      id: newId,
      quoteNumber: `#${Date.now().toString().slice(-6)}`,
      status: 'rascunho',
      convertedSaleId: undefined,
      date: new Date().toISOString(),
      items: q.items.map(i => ({ ...i, id: getUUID(), quoteId: newId })),
    });
    addNotification('Orçamento duplicado como rascunho', 'success');
    setOpenId(null);
  };

  const remove = async (q: Quote) => {
    if (await confirmDialog(`Excluir o orçamento ${q.quoteNumber}?`, { danger: true, confirmLabel: 'Excluir' })) {
      deleteQuote(q.id);
      setOpenId(null);
    }
  };

  const filters: { value: Filter; label: string }[] = [
    { value: 'TODOS', label: 'Todos' },
    ...STATUSES.map(s => ({ value: s, label: STATUS_LABEL[s] })),
  ];

  return (
    <div className="space-y-4" data-testid="mobile-quotes">
      <div className="flex items-center gap-2">
        <FileSpreadsheet size={18} className="text-rose-400" />
        <h2 className="text-lg font-bold text-white">Orçamentos</h2>
        <span className="ml-auto text-xs text-slate-400">{list.length} de {(quotes || []).length}</span>
      </div>

      <label className="flex items-center gap-2 min-h-[44px] px-3 rounded-xl bg-[#111827]/80 border border-white/10">
        <Search size={16} className="text-slate-400 shrink-0" />
        <span className="sr-only">Buscar orçamento por cliente ou número</span>
        <input
          type="search"
          value={search}
          onChange={e => setSearch(e.target.value)}
          placeholder="Cliente ou número"
          className="flex-1 min-h-[44px] bg-transparent text-sm text-white outline-none placeholder:text-slate-500"
        />
      </label>

      <div className="flex gap-2 overflow-x-auto pb-1" role="group" aria-label="Filtrar por situação">
        {filters.map(f => (
          <button
            key={f.value}
            type="button"
            aria-pressed={filter === f.value}
            onClick={() => setFilter(f.value)}
            className={`min-h-[44px] shrink-0 px-4 rounded-full border text-xs font-bold ${filter === f.value ? 'bg-rose-600 border-rose-500 text-white' : 'bg-[#111827]/80 border-white/10 text-slate-300'}`}
          >
            {f.label}
          </button>
        ))}
      </div>

      {list.length === 0 && (
        <p className="text-sm text-slate-400 text-center py-8">Nenhum orçamento nesta situação.</p>
      )}

      <ul className="space-y-2">
        {list.map(q => {
          const s = statusOf(q);
          return (
            <li key={q.id}>
              <button
                type="button"
                onClick={() => setOpenId(q.id)}
                className="w-full min-h-[44px] text-left rounded-2xl bg-[#111827]/80 border border-white/10 p-3.5 active:bg-white/10"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-sm font-bold text-white truncate">{q.clientName || 'Cliente sem nome'}</p>
                    <p className="text-[11px] text-slate-400">{q.quoteNumber} · {formatDisplayDate(q.date)}</p>
                  </div>
                  <span className={`shrink-0 text-[11px] font-bold px-2 py-1 rounded-full border ${STATUS_STYLE[s]}`}>
                    {isExpired(q) ? 'Expirado' : STATUS_LABEL[s]}
                  </span>
                </div>
                <p className="mt-2 text-base font-black text-white tabular-nums">{formatCurrency(q.total)}</p>
              </button>
            </li>
          );
        })}
      </ul>

      {open && (
        <div role="dialog" aria-modal="true" aria-label={`Orçamento ${open.quoteNumber}`} className="fixed inset-0 z-50 bg-[#0B0E17] overflow-y-auto">
          <div className="max-w-md mx-auto px-4 pt-3 pb-8 space-y-4">
            <header className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <p className="text-[11px] font-bold uppercase tracking-wider text-rose-400">{open.quoteNumber}</p>
                <p className="text-base font-bold text-white truncate">{open.clientName || 'Cliente sem nome'}</p>
              </div>
              <button type="button" onClick={() => setOpenId(null)} aria-label="Fechar orçamento" className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl border border-white/15 text-slate-200">
                <X size={18} />
              </button>
            </header>

            <div className="rounded-2xl bg-[#111827]/80 border border-white/10 p-4 space-y-1 text-sm">
              <p className="text-slate-300">Data: {formatDisplayDate(open.date)}</p>
              <p className="text-slate-300">Validade: {open.validityDays} dias{isExpired(open) ? ' (vencido)' : ''}</p>
              {open.clientPhone && <p className="text-slate-300">Telefone: {open.clientPhone}</p>}
              <p className="text-slate-300">Pagamento: {open.paymentMethod}</p>
            </div>

            <div className="rounded-2xl bg-[#111827]/80 border border-white/10 divide-y divide-white/5 overflow-hidden">
              {open.items.map(item => (
                <div key={item.id} className="px-4 py-3">
                  <p className="text-sm font-semibold text-white">{item.productName}{item.variantName ? ` (${item.variantName})` : ''}</p>
                  <p className="text-xs text-slate-400 tabular-nums">{item.quantity} × {formatCurrency(item.unitPrice)} = {formatCurrency(item.total)}</p>
                </div>
              ))}
              {open.items.length === 0 && <p className="px-4 py-3 text-sm text-slate-400">Sem itens.</p>}
            </div>

            <div className="rounded-2xl bg-[#111827]/80 border border-white/10 p-4 space-y-1 text-sm tabular-nums">
              <p className="flex justify-between text-slate-300"><span>Subtotal</span><span>{formatCurrency(open.subtotal)}</span></p>
              <p className="flex justify-between text-slate-300"><span>Desconto</span><span>{formatCurrency(open.discount)}</span></p>
              <p className="flex justify-between text-base font-black text-white pt-1"><span>Total</span><span>{formatCurrency(open.total)}</span></p>
            </div>

            {open.observations && (
              <p className="text-sm text-slate-300 rounded-2xl bg-[#111827]/80 border border-white/10 p-4">{open.observations}</p>
            )}

            <section aria-label="Ações do orçamento" className="space-y-2">
              <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400">Ações</p>
              {open.convertedSaleId ? (
                <p className="text-sm text-emerald-300 rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3">Já convertido em venda.</p>
              ) : statusOf(open) === 'aprovado' && open.discount > 0 ? (
                <p className="text-sm text-amber-300 rounded-xl border border-amber-500/30 bg-amber-500/10 p-3">Orçamento com desconto: converta pelo PDV desktop.</p>
              ) : null}
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  disabled={statusOf(open) !== 'aprovado' || !!open.convertedSaleId || open.discount > 0}
                  onClick={() => convert(open)}
                  className="min-h-[44px] rounded-xl bg-emerald-600 text-white text-sm font-bold disabled:opacity-40"
                >
                  Converter em venda
                </button>
                <button type="button" onClick={() => duplicate(open)} className="min-h-[44px] rounded-xl border border-white/15 text-slate-100 text-sm font-bold">
                  Duplicar
                </button>
              </div>
            </section>

            <section aria-label="Situação do orçamento" className="space-y-2">
              <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400">Situação</p>
              <div className="grid grid-cols-2 gap-2">
                {STATUSES.map(s => (
                  <button
                    key={s}
                    type="button"
                    aria-pressed={statusOf(open) === s}
                    onClick={() => setStatus(open, s)}
                    className={`min-h-[44px] rounded-xl border text-xs font-bold ${statusOf(open) === s ? STATUS_STYLE[s] : 'border-white/10 text-slate-300 bg-[#111827]/80'}`}
                  >
                    {STATUS_LABEL[s]}
                  </button>
                ))}
              </div>
            </section>

            <ManagerOnly>
              <button
                type="button"
                onClick={() => remove(open)}
                className="w-full min-h-[44px] rounded-xl border border-rose-500/30 bg-rose-500/10 text-rose-300 text-sm font-bold flex items-center justify-center gap-2"
              >
                <Trash2 size={16} /> Excluir orçamento
              </button>
            </ManagerOnly>
          </div>
        </div>
      )}
    </div>
  );
};
