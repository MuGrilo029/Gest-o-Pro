import React, { useMemo, useState } from 'react';
import { useAppStore } from '../../store';
import { confirmDialog } from '../UI';
import { ManagerOnly } from '../ManagerOnly';
import { MobileActionError, useMobileAction } from './mobileAction';
import { useStore } from '../../contexts/StoreContext';
import { Delivery } from '../../types';
import { formatCurrency, formatDisplayDate } from '../../lib/utils';
import {
  Calendar,
  CheckCircle,
  Clock,
  MapPin,
  MessageCircle,
  Navigation,
  RotateCcw,
  Search,
  Trash2,
  Truck,
  X,
} from 'lucide-react';

const getWhatsAppLink = (notes?: string) => {
  const phoneMatch = notes?.match(/\(\d{2}\)\s\d{4,5}-\d{4}/);
  if (!phoneMatch) return null;
  return `https://wa.me/55${phoneMatch[0].replace(/\D/g, '')}`;
};

const STATUS_LABEL: Record<Delivery['status'], string> = {
  PENDING: 'Pendente',
  IN_ROUTE: 'Em rota',
  DELIVERED: 'Entregue',
  CANCELED: 'Cancelada',
};

export const MobileDeliveries: React.FC = () => {
  const { deliveries, updateDeliveryStatus, updateDelivery, deleteDelivery, sales, transactions, addNotification } = useAppStore();
  const [searchTerm, setSearchTerm] = useState('');
  const [filterStatus, setFilterStatus] = useState<'ALL' | Delivery['status']>('ALL');
  const [detail, setDetail] = useState<Delivery | null>(null);
  const [editDate, setEditDate] = useState('');
  const [editTime, setEditTime] = useState('');
  const [problemNote, setProblemNote] = useState('');
  const action = useMobileAction();

  const filtered = useMemo(() => {
    const q = searchTerm.toLowerCase();
    return deliveries
      .filter(d => filterStatus === 'ALL' || d.status === filterStatus)
      .filter(d => !q || d.customerName.toLowerCase().includes(q) || d.address.toLowerCase().includes(q))
      .sort((a, b) => (a.date || '').localeCompare(b.date || ''));
  }, [deliveries, filterStatus, searchTerm]);

  // Entregador não lê vendas nem lançamentos da loja (decisão 74): a tela funciona sem o saldo.
  const { role } = useStore();
  const canSeeBalance = role !== 'ENTREGADOR';

  const pendingBalanceFor = (d: Delivery) => {
    if (!canSeeBalance) return 0;
    const linkedSale = d.saleId ? sales.find(s => s.id === d.saleId) : undefined;
    if (!linkedSale) return 0;
    const paid = transactions
      .filter(t => t.type === 'INCOME' && t.status === 'PAID' && t.saleId === linkedSale.id)
      .reduce((acc, t) => acc + t.amount, 0);
    return Math.max(0, linkedSale.total - paid);
  };

  const handleMarkDelivered = async (d: Delivery) => {
    const balance = pendingBalanceFor(d);
    if (balance > 0) {
      const ok = await confirmDialog(
        `Esta entrega tem saldo em aberto de R$ ${formatCurrency(balance)}. Confirmar a entrega mesmo assim?`,
        { title: 'Saldo em aberto' },
      );
      if (!ok) return;
    }
    const done = await action.run(() => updateDeliveryStatus(d.id, 'DELIVERED'), 'Não foi possível marcar a entrega como concluída. Tente de novo.');
    if (!done) return;
    addNotification('Entrega concluída!', 'success');
    if (detail?.id === d.id) setDetail({ ...d, status: 'DELIVERED' });
  };

  const handleSaveDetail = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!detail || action.busy) return;
    const updated: Delivery = {
      ...detail,
      date: editDate || detail.date,
      scheduledTime: editTime.trim() || undefined,
      notes: problemNote,
    };
    const saved = await action.run(() => updateDelivery(updated), 'Não foi possível salvar a entrega. Tente de novo.');
    if (!saved) return;
    setDetail(updated);
    addNotification('Entrega atualizada!', 'success');
  };

  const handleDelete = async (d: Delivery) => {
    const ok = await confirmDialog(`Deseja excluir a entrega de ${d.customerName}?`, { title: 'Excluir entrega' });
    if (!ok) return;
    const removed = await action.run(() => deleteDelivery(d.id), 'Não foi possível excluir a entrega. Tente de novo.');
    if (!removed) return;
    setDetail(null);
    addNotification('Entrega excluída.', 'info');
  };

  const openDetail = (d: Delivery) => {
    setDetail(d);
    setEditDate(d.date || '');
    setEditTime(d.scheduledTime || '');
    setProblemNote(d.notes || '');
  };

  return (
    <div className="space-y-4" data-testid="mobile-deliveries">
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0">
          <h2 className="text-lg font-bold text-white flex items-center gap-2">
            <Truck size={20} className="text-rose-400 shrink-0" />
            <span className="truncate">Entregas</span>
          </h2>
          <p className="text-xs text-slate-400">{filtered.length} {filtered.length === 1 ? 'entrega' : 'entregas'}</p>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-1.5 pb-0.5">
        {([
          ['ALL', 'Todas'],
          ['PENDING', 'Pendentes'],
          ['IN_ROUTE', 'Em rota'],
          ['DELIVERED', 'Entregues'],
          ['CANCELED', 'Canceladas'],
        ] as ['ALL' | Delivery['status'], string][]).map(([key, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => setFilterStatus(key)}
            className={`min-h-[44px] min-w-[44px] px-3.5 rounded-xl text-xs font-bold whitespace-nowrap border ${
              filterStatus === key ? 'bg-rose-900/70 border-rose-500/40 text-white' : 'bg-[#111827] border-white/10 text-slate-300'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      <div className="relative">
        <Search size={18} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" />
        <input
          type="search"
          value={searchTerm}
          onChange={e => setSearchTerm(e.target.value)}
          placeholder="Buscar por cliente ou endereço..."
          aria-label="Buscar por cliente ou endereço"
          className="w-full min-h-[44px] pl-10 pr-11 py-2.5 rounded-xl bg-[#111827] border border-white/10 text-sm text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-rose-500/50"
        />
        {searchTerm && (
          <button
            type="button"
            onClick={() => setSearchTerm('')}
            aria-label="Limpar busca"
            className="absolute right-0 top-1/2 -translate-y-1/2 min-w-[44px] min-h-[44px] flex items-center justify-center text-slate-400 hover:text-white"
          >
            <X size={16} />
          </button>
        )}
      </div>

      {filtered.length === 0 ? (
        <div className="p-6 rounded-2xl bg-[#111827]/80 border border-white/10 text-center space-y-2">
          <p className="font-semibold text-white text-sm">Nenhuma entrega encontrada</p>
          <p className="text-xs text-slate-400">Tente outro filtro de status ou busca.</p>
        </div>
      ) : (
        <ul className="space-y-2.5">
          {filtered.map(d => {
            const wa = getWhatsAppLink(d.notes);
            const mapUrl = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(d.address)}`;
            const pendingBalance = pendingBalanceFor(d);
            return (
              <li key={d.id} className="rounded-2xl bg-[#111827]/90 border border-white/10 p-3.5 space-y-3">
                <button
                  type="button"
                  onClick={() => openDetail(d)}
                  className="w-full min-h-[44px] text-left space-y-1.5"
                >
                  <div className="flex items-start justify-between gap-2">
                    <p className="font-bold text-white text-sm truncate">{d.customerName}</p>
                    <span className={`px-2 py-0.5 rounded-full text-[11px] font-bold border shrink-0 ${
                      d.status === 'DELIVERED'
                        ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                        : d.status === 'IN_ROUTE'
                          ? 'bg-indigo-500/15 text-indigo-300 border-indigo-500/30'
                          : d.status === 'CANCELED'
                            ? 'bg-rose-500/15 text-rose-300 border-rose-500/30'
                            : 'bg-amber-500/15 text-amber-300 border-amber-500/30'
                    }`}>
                      {STATUS_LABEL[d.status]}
                    </span>
                  </div>
                  {pendingBalance > 0 && (
                    <p className="text-[11px] font-bold text-amber-300">
                      Saldo em aberto: R$ {formatCurrency(pendingBalance)}
                    </p>
                  )}
                  <p className="text-xs text-slate-300 flex items-start gap-1.5">
                    <MapPin size={13} className="shrink-0 mt-0.5 text-rose-400" />
                    <span className="line-clamp-2">{d.address}</span>
                  </p>
                  <p className="text-xs text-slate-400 flex items-center gap-2">
                    <span className="flex items-center gap-1 tabular-nums"><Calendar size={12} /> {formatDisplayDate(d.date)}</span>
                    {d.scheduledTime && <span className="flex items-center gap-1 tabular-nums"><Clock size={12} /> {d.scheduledTime}</span>}
                  </p>
                </button>

                <div className="flex flex-wrap gap-2">
                  {d.status === 'PENDING' && (
                    <button
                      type="button"
                      onClick={() => { updateDeliveryStatus(d.id, 'IN_ROUTE'); addNotification('Saiu para entrega!', 'info'); }}
                      className="flex-1 min-h-[44px] min-w-[44px] px-3 rounded-xl bg-indigo-600/20 border border-indigo-500/30 text-indigo-200 text-xs font-bold flex items-center justify-center gap-1.5"
                    >
                      <Truck size={15} /> Iniciar rota
                    </button>
                  )}
                  {d.status === 'IN_ROUTE' && (
                    <button
                      type="button"
                      onClick={() => { updateDeliveryStatus(d.id, 'PENDING'); addNotification('Voltou para pendente.', 'info'); }}
                      aria-label={`Voltar entrega de ${d.customerName} para pendente`}
                      className="min-w-[44px] min-h-[44px] px-3 rounded-xl bg-slate-800 border border-white/10 text-slate-300 flex items-center justify-center"
                    >
                      <RotateCcw size={15} />
                    </button>
                  )}
                  {d.status !== 'DELIVERED' && d.status !== 'CANCELED' && (
                    <button
                      type="button"
                      onClick={() => handleMarkDelivered(d)}
                      className="flex-1 min-h-[44px] min-w-[44px] px-3 rounded-xl bg-emerald-600/20 border border-emerald-500/30 text-emerald-300 text-xs font-bold flex items-center justify-center gap-1.5"
                    >
                      <CheckCircle size={15} /> Entregue
                    </button>
                  )}
                  {d.status === 'DELIVERED' && (
                    <button
                      type="button"
                      onClick={() => { updateDeliveryStatus(d.id, 'IN_ROUTE'); addNotification('Voltou para rota.', 'info'); }}
                      className="flex-1 min-h-[44px] min-w-[44px] px-3 rounded-xl bg-amber-500/15 border border-amber-500/30 text-amber-300 text-xs font-bold flex items-center justify-center gap-1.5"
                    >
                      <RotateCcw size={15} /> Voltar para rota
                    </button>
                  )}
                  <a
                    href={mapUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-label={`Abrir mapa para ${d.customerName}`}
                    className="min-w-[44px] min-h-[44px] px-3 rounded-xl bg-slate-800 border border-white/10 text-slate-200 flex items-center justify-center"
                  >
                    <Navigation size={16} />
                  </a>
                  {wa && (
                    <a
                      href={wa}
                      target="_blank"
                      rel="noopener noreferrer"
                      aria-label={`WhatsApp de ${d.customerName}`}
                      className="min-w-[44px] min-h-[44px] px-3 rounded-xl bg-emerald-500/15 border border-emerald-500/30 text-emerald-400 flex items-center justify-center"
                    >
                      <MessageCircle size={16} />
                    </a>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {detail && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-end justify-center" onClick={() => setDetail(null)}>
          <div role="dialog" aria-modal="true" aria-label={`Detalhe da entrega ${detail.customerName}`} onClick={e => e.stopPropagation()} className="w-full max-w-md max-h-[90vh] overflow-y-auto bg-[#182234] border-t border-white/10 rounded-t-3xl p-5 space-y-4 text-slate-100">
            <div className="flex items-center justify-between pb-2 border-b border-white/10">
              <h3 className="font-bold text-base text-white truncate">{detail.customerName}</h3>
              <button type="button" onClick={() => setDetail(null)} aria-label="Fechar" className="min-w-[44px] min-h-[44px] rounded-full bg-slate-800 flex items-center justify-center text-slate-300">
                <X size={18} />
              </button>
            </div>
            <div className="space-y-1 text-xs text-slate-300">
              <p><strong>Status:</strong> {STATUS_LABEL[detail.status]}</p>
              <p><strong>Endereço:</strong> {detail.address}</p>
              <p><strong>Origem:</strong> {detail.origin === 'PRODUCTION' ? 'Produção' : 'Venda Direta'}</p>
            </div>
            <form onSubmit={handleSaveDetail} className="space-y-3">
              <div className="grid grid-cols-2 gap-2">
                <label className="block text-xs text-slate-300 space-y-1">
                  <span>Data</span>
                  <input
                    type="date"
                    value={editDate}
                    onChange={e => setEditDate(e.target.value)}
                    className="w-full min-h-[44px] px-3 rounded-xl bg-[#0B0F19] border border-white/10 text-sm text-white"
                  />
                </label>
                <label className="block text-xs text-slate-300 space-y-1">
                  <span>Horário</span>
                  <input
                    type="time"
                    value={editTime}
                    onChange={e => setEditTime(e.target.value)}
                    className="w-full min-h-[44px] px-3 rounded-xl bg-[#0B0F19] border border-white/10 text-sm text-white"
                  />
                </label>
              </div>
              <label className="block text-xs text-slate-300 space-y-1">
                <span>Observação / Problema na entrega</span>
                <textarea
                  rows={3}
                  value={problemNote}
                  onChange={e => setProblemNote(e.target.value)}
                  className="w-full p-3 rounded-xl bg-[#0B0F19] border border-white/10 text-sm text-white focus:outline-none focus:ring-2 focus:ring-rose-500/50"
                />
              </label>
              <div className="flex flex-wrap justify-between items-center gap-2 pt-1">
                <ManagerOnly>
                  <button type="button" disabled={action.busy} onClick={() => handleDelete(detail)} className="min-h-[44px] min-w-[44px] px-3 rounded-xl bg-rose-950/60 border border-rose-500/30 text-rose-300 text-xs font-bold flex items-center gap-1.5">
                    <Trash2 size={14} /> Excluir
                  </button>
                </ManagerOnly>
                <div className="flex gap-2 ml-auto">
                  <button type="button" onClick={() => setDetail(null)} className="min-h-[44px] min-w-[44px] px-4 rounded-xl border border-white/15 text-slate-200 text-sm font-semibold">Fechar</button>
                  <button type="submit" disabled={action.busy} className="min-h-[44px] min-w-[44px] px-4 rounded-xl bg-gradient-to-r from-red-900 via-wine-900 to-rose-900 text-white text-sm font-bold disabled:opacity-60">{action.busy ? 'Salvando…' : 'Salvar'}</button>
                </div>
              </div>
              <MobileActionError message={action.error} />
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
