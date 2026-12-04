import React, { useMemo, useState } from 'react';
import { useAppStore } from '../../store';
import { alertDialog, confirmDialog } from '../UI';
import { ManagerOnly } from '../ManagerOnly';
import { MobileActionError, useMobileAction } from './mobileAction';
import { Order } from '../../types';
import { formatDisplayDate, formatISO, getUUID } from '../../lib/utils';
import {
  Calendar,
  CheckCircle,
  Clock,
  Package,
  PackageSearch,
  Plus,
  Search,
  Trash2,
  Truck,
  X,
  XCircle,
} from 'lucide-react';

interface OrderGroup {
  saleId: string;
  customerName: string;
  date: string;
  items: Order[];
  status: Order['status'];
  productNames: string;
  totalQuantity: number;
}

const STATUS_LABEL: Record<Order['status'], string> = {
  PENDING: 'A Pedir',
  ORDERED: 'Pedido Realizado',
  RECEIVED: 'Recebido / Estoque',
  CANCELLED: 'Cancelado',
};

const STATUS_BADGE: Record<Order['status'], string> = {
  PENDING: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
  ORDERED: 'bg-indigo-500/15 text-indigo-300 border-indigo-500/30',
  RECEIVED: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
  CANCELLED: 'bg-rose-500/15 text-rose-300 border-rose-500/30',
};

export const MobileOrders: React.FC = () => {
  const { orders, updateOrder, deleteOrder, addOrder, addNotification } = useAppStore();
  const [searchTerm, setSearchTerm] = useState('');
  const [filterStatus, setFilterStatus] = useState<'ALL' | Order['status']>('ALL');
  const action = useMobileAction();
  const [selectedSaleId, setSelectedSaleId] = useState<string | null>(null);
  const [showNewModal, setShowNewModal] = useState(false);
  const [manualForm, setManualForm] = useState({ customerName: '', productName: '', quantity: 1, notes: '' });

  const groupedOrders = useMemo(() => {
    const groups: Record<string, OrderGroup> = {};
    orders.forEach(o => {
      const sid = o.saleId || `MANUAL-${o.id}`;
      if (!groups[sid]) {
        groups[sid] = {
          saleId: sid,
          customerName: o.customerName,
          date: o.date,
          items: [],
          status: 'PENDING',
          productNames: '',
          totalQuantity: 0,
        };
      }
      groups[sid].items.push(o);
      groups[sid].totalQuantity += o.quantity;
    });

    Object.values(groups).forEach(g => {
      g.productNames = Array.from(new Set(g.items.map(i => i.productName))).join(', ');
      const allReceived = g.items.every(i => i.status === 'RECEIVED');
      const allCancelled = g.items.every(i => i.status === 'CANCELLED');
      const anyOrderedOrReceived = g.items.some(i => i.status === 'ORDERED' || i.status === 'RECEIVED');
      if (allCancelled) g.status = 'CANCELLED';
      else if (allReceived) g.status = 'RECEIVED';
      else if (anyOrderedOrReceived) g.status = 'ORDERED';
      else g.status = 'PENDING';
    });

    return Object.values(groups);
  }, [orders]);

  const activeGroup = useMemo(
    () => (selectedSaleId ? groupedOrders.find(g => g.saleId === selectedSaleId) || null : null),
    [selectedSaleId, groupedOrders],
  );

  const filteredGroups = useMemo(() => {
    const q = searchTerm.toLowerCase();
    return groupedOrders.filter(g => {
      const matchSearch =
        !q ||
        g.productNames.toLowerCase().includes(q) ||
        (g.customerName || '').toLowerCase().includes(q) ||
        g.saleId.toLowerCase().includes(q);
      const matchStatus = filterStatus === 'ALL' || g.status === filterStatus;
      return matchSearch && matchStatus;
    });
  }, [groupedOrders, searchTerm, filterStatus]);

  const setGroupStatus = (group: OrderGroup, status: Order['status']) => {
    group.items.forEach(order => {
      if (order.status !== status) updateOrder({ ...order, status });
    });
    addNotification(`Encomenda atualizada: ${STATUS_LABEL[status]}.`, 'success');
  };

  const handleDeleteGroup = async (group: OrderGroup) => {
    const ok = await confirmDialog('Tem certeza que deseja remover todas as encomendas deste pedido?', { title: 'Excluir encomenda' });
    if (!ok) return;
    const removed = await action.run(() => Promise.all(group.items.map(o => deleteOrder(o.id))), 'Não foi possível excluir a encomenda. Tente de novo.');
    if (!removed) return;
    setSelectedSaleId(null);
    addNotification('Encomenda excluída.', 'info');
  };

  const handleCreateManual = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!manualForm.customerName.trim() || !manualForm.productName.trim()) {
      alertDialog('Preencha o nome do cliente e o produto.');
      return;
    }
    const newOrder: Order = {
      id: getUUID(),
      customerName: manualForm.customerName.trim(),
      productName: manualForm.productName.trim(),
      quantity: Math.max(1, Number(manualForm.quantity) || 1),
      notes: manualForm.notes.trim(),
      status: 'PENDING',
      date: formatISO(new Date()),
    };
    const saved = await action.run(() => addOrder(newOrder), 'Não foi possível salvar a encomenda. Tente de novo.');
    if (!saved) return;
    addNotification('Encomenda manual criada!', 'success');
    setShowNewModal(false);
    setManualForm({ customerName: '', productName: '', quantity: 1, notes: '' });
  };

  return (
    <div className="space-y-4" data-testid="mobile-orders">
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0">
          <h2 className="text-lg font-bold text-white flex items-center gap-2">
            <PackageSearch size={20} className="text-rose-400 shrink-0" />
            <span className="truncate">Encomendas</span>
          </h2>
          <p className="text-xs text-slate-400">{filteredGroups.length} {filteredGroups.length === 1 ? 'pedido' : 'pedidos'}</p>
        </div>
        <button
          type="button"
          onClick={() => setShowNewModal(true)}
          className="min-h-[44px] min-w-[44px] px-3.5 rounded-xl bg-gradient-to-r from-red-900 via-wine-900 to-rose-900 text-white text-xs font-bold flex items-center gap-1.5 shrink-0 shadow-md shadow-red-950/50"
        >
          <Plus size={16} /> Nova
        </button>
      </div>

      <div className="flex flex-wrap items-center gap-1.5 pb-0.5">
        {([
          ['ALL', 'Todas'],
          ['PENDING', 'A Pedir'],
          ['ORDERED', 'Pedidas'],
          ['RECEIVED', 'Recebidas'],
          ['CANCELLED', 'Canceladas'],
        ] as ['ALL' | Order['status'], string][]).map(([key, label]) => (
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
          placeholder="Buscar por cliente, produto ou pedido..."
          aria-label="Buscar por cliente, produto ou pedido"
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

      {filteredGroups.length === 0 ? (
        <div className="p-6 rounded-2xl bg-[#111827]/80 border border-white/10 text-center space-y-2">
          <Package size={28} className="text-slate-500 mx-auto" />
          <p className="font-semibold text-white text-sm">Nenhuma encomenda encontrada</p>
          <p className="text-xs text-slate-400">Cadastre uma encomenda manual ou ajuste os filtros.</p>
        </div>
      ) : (
        <ul className="space-y-2.5">
          {filteredGroups.map(g => (
            <li key={g.saleId} className="rounded-2xl bg-[#111827]/90 border border-white/10 p-3.5 space-y-2.5">
              <button
                type="button"
                onClick={() => setSelectedSaleId(g.saleId)}
                className="w-full min-h-[44px] text-left space-y-1.5"
              >
                <div className="flex items-start justify-between gap-2">
                  <p className="font-bold text-white text-sm truncate">{g.customerName}</p>
                  <span className={`px-2 py-0.5 rounded-full text-[11px] font-bold border shrink-0 ${STATUS_BADGE[g.status]}`}>
                    {STATUS_LABEL[g.status]}
                  </span>
                </div>
                <p className="text-xs text-slate-300 line-clamp-2">{g.productNames}</p>
                <p className="text-xs text-slate-400 flex items-center gap-3 tabular-nums">
                  <span className="flex items-center gap-1"><Calendar size={12} /> {formatDisplayDate(g.date)}</span>
                  <span>{g.totalQuantity} un</span>
                </p>
              </button>

              {g.status === 'PENDING' && (
                <button
                  type="button"
                  onClick={() => setGroupStatus(g, 'ORDERED')}
                  className="w-full min-h-[44px] px-3 rounded-xl bg-indigo-600/20 border border-indigo-500/30 text-indigo-200 text-xs font-bold flex items-center justify-center gap-1.5"
                >
                  <Truck size={15} /> Marcar pedido realizado
                </button>
              )}
              {g.status === 'ORDERED' && (
                <button
                  type="button"
                  onClick={() => setGroupStatus(g, 'RECEIVED')}
                  className="w-full min-h-[44px] px-3 rounded-xl bg-emerald-600/20 border border-emerald-500/30 text-emerald-300 text-xs font-bold flex items-center justify-center gap-1.5"
                >
                  <CheckCircle size={15} /> Marcar recebido
                </button>
              )}
            </li>
          ))}
        </ul>
      )}

      {activeGroup && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-end justify-center" onClick={() => setSelectedSaleId(null)}>
          <div role="dialog" aria-modal="true" aria-label={`Encomenda ${activeGroup.customerName}`} onClick={e => e.stopPropagation()} className="w-full max-w-md max-h-[90vh] overflow-y-auto bg-[#182234] border-t border-white/10 rounded-t-3xl p-5 space-y-4 text-slate-100">
            <div className="flex items-center justify-between pb-2 border-b border-white/10">
              <div className="min-w-0">
                <h3 className="font-bold text-base text-white truncate">{activeGroup.customerName}</h3>
                <p className="text-xs text-slate-400 tabular-nums">{formatDisplayDate(activeGroup.date)}</p>
              </div>
              <button type="button" onClick={() => setSelectedSaleId(null)} aria-label="Fechar" className="min-w-[44px] min-h-[44px] rounded-full bg-slate-800 flex items-center justify-center text-slate-300">
                <X size={18} />
              </button>
            </div>

            <div className="space-y-2">
              <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400">Itens da encomenda</p>
              <ul className="space-y-1.5">
                {activeGroup.items.map(it => (
                  <li key={it.id} className="p-3 rounded-xl bg-[#0B0F19] border border-white/10 text-xs space-y-1">
                    <div className="flex justify-between gap-2">
                      <span className="font-bold text-white">{it.productName}</span>
                      <span className="text-slate-300 tabular-nums shrink-0">{it.quantity} un</span>
                    </div>
                    {it.notes && <p className="text-slate-400">{it.notes}</p>}
                  </li>
                ))}
              </ul>
            </div>

            <div className="space-y-2">
              <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400">Alterar status</p>
              <div className="grid grid-cols-2 gap-2">
                <button type="button" onClick={() => setGroupStatus(activeGroup, 'PENDING')} className="min-h-[44px] px-3 rounded-xl bg-amber-500/15 border border-amber-500/30 text-amber-300 text-xs font-bold flex items-center justify-center gap-1.5">
                  <Clock size={14} /> A Pedir
                </button>
                <button type="button" onClick={() => setGroupStatus(activeGroup, 'ORDERED')} className="min-h-[44px] px-3 rounded-xl bg-indigo-500/15 border border-indigo-500/30 text-indigo-300 text-xs font-bold flex items-center justify-center gap-1.5">
                  <Truck size={14} /> Pedido
                </button>
                <button type="button" onClick={() => setGroupStatus(activeGroup, 'RECEIVED')} className="min-h-[44px] px-3 rounded-xl bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 text-xs font-bold flex items-center justify-center gap-1.5">
                  <CheckCircle size={14} /> Recebido
                </button>
                <ManagerOnly>
                  <button type="button" onClick={() => setGroupStatus(activeGroup, 'CANCELLED')} className="min-h-[44px] px-3 rounded-xl bg-rose-500/15 border border-rose-500/30 text-rose-300 text-xs font-bold flex items-center justify-center gap-1.5">
                    <XCircle size={14} /> Cancelado
                  </button>
                </ManagerOnly>
              </div>
            </div>

            <MobileActionError message={action.error} />
            <div className="flex justify-between items-center pt-2 border-t border-white/10">
              <ManagerOnly>
                <button type="button" disabled={action.busy} onClick={() => handleDeleteGroup(activeGroup)} className="min-h-[44px] min-w-[44px] px-3 rounded-xl bg-rose-950/60 border border-rose-500/30 text-rose-300 text-xs font-bold flex items-center gap-1.5">
                  <Trash2 size={14} /> Excluir
                </button>
              </ManagerOnly>
              <button type="button" onClick={() => setSelectedSaleId(null)} className="min-h-[44px] min-w-[44px] px-4 rounded-xl border border-white/15 text-slate-200 text-sm font-semibold ml-auto">
                Fechar
              </button>
            </div>
          </div>
        </div>
      )}

      {showNewModal && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-end justify-center" onClick={() => setShowNewModal(false)}>
          <div role="dialog" aria-modal="true" aria-label="Nova Encomenda" onClick={e => e.stopPropagation()} className="w-full max-w-md max-h-[90vh] overflow-y-auto bg-[#182234] border-t border-white/10 rounded-t-3xl p-5 space-y-4 text-slate-100">
            <div className="flex items-center justify-between pb-2 border-b border-white/10">
              <h3 className="font-bold text-base text-white">Nova Encomenda</h3>
              <button type="button" onClick={() => setShowNewModal(false)} aria-label="Fechar" className="min-w-[44px] min-h-[44px] rounded-full bg-slate-800 flex items-center justify-center text-slate-300">
                <X size={18} />
              </button>
            </div>
            <form onSubmit={handleCreateManual} className="space-y-3">
              <label className="block text-xs text-slate-300 space-y-1">
                <span>Cliente *</span>
                <input
                  type="text"
                  required
                  value={manualForm.customerName}
                  onChange={e => setManualForm({ ...manualForm, customerName: e.target.value })}
                  className="w-full min-h-[44px] px-3 rounded-xl bg-[#0B0F19] border border-white/10 text-sm text-white"
                />
              </label>
              <label className="block text-xs text-slate-300 space-y-1">
                <span>Produto *</span>
                <input
                  type="text"
                  required
                  value={manualForm.productName}
                  onChange={e => setManualForm({ ...manualForm, productName: e.target.value })}
                  className="w-full min-h-[44px] px-3 rounded-xl bg-[#0B0F19] border border-white/10 text-sm text-white"
                />
              </label>
              <label className="block text-xs text-slate-300 space-y-1">
                <span>Quantidade</span>
                <input
                  type="number"
                  min={1}
                  value={manualForm.quantity}
                  onChange={e => setManualForm({ ...manualForm, quantity: Number(e.target.value) || 1 })}
                  className="w-full min-h-[44px] px-3 rounded-xl bg-[#0B0F19] border border-white/10 text-sm text-white"
                />
              </label>
              <label className="block text-xs text-slate-300 space-y-1">
                <span>Observações</span>
                <textarea
                  rows={2}
                  value={manualForm.notes}
                  onChange={e => setManualForm({ ...manualForm, notes: e.target.value })}
                  className="w-full p-3 rounded-xl bg-[#0B0F19] border border-white/10 text-sm text-white"
                />
              </label>
              <div className="flex justify-end gap-2 pt-1">
                <button type="button" onClick={() => setShowNewModal(false)} className="min-h-[44px] min-w-[44px] px-4 rounded-xl border border-white/15 text-slate-200 text-sm font-semibold">Cancelar</button>
                <button type="submit" disabled={action.busy} className="min-h-[44px] min-w-[44px] px-4 rounded-xl bg-gradient-to-r from-red-900 via-wine-900 to-rose-900 text-white text-sm font-bold disabled:opacity-60">{action.busy ? 'Salvando…' : 'Salvar Encomenda'}</button>
              </div>
              <MobileActionError message={action.error} />
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
