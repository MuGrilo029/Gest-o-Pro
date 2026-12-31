import React, { useMemo, useState } from 'react';
import { useAppStore } from '../../store';
import { useStore } from '../../contexts/StoreContext';
import { alertDialog, confirmDialog } from '../UI';
import { MobileActionError, useMobileAction } from './mobileAction';
import { CustomSpecsDetails, OrderDetailExtras, modelLabel, parseCustomSpecs } from '../CustomProductionBoard';
import { ManagerOnly } from '../ManagerOnly';
import { FurnitureSpecs, ProductionOrder } from '../../types';
import { completedOrderNotice } from '../../lib/orderBalance';
import { formatBrazilDateTime, getUUID } from '../../lib/utils';
import {
  ArrowLeft,
  ArrowRight,
  Calendar,
  CheckCircle,
  Clock,
  Phone,
  PlayCircle,
  Plus,
  Search,
  Trash2,
  User,
  Wrench,
  X,
} from 'lucide-react';

const parseSpecs = (specsStr: string): FurnitureSpecs | null => {
  try {
    const parsed = JSON.parse(specsStr);
    if (typeof parsed === 'object' && parsed !== null && ('foam' in parsed || 'arm' in parsed || 'model' in parsed)) {
      return parsed as FurnitureSpecs;
    }
    return null;
  } catch {
    return null;
  }
};

type SpecPart = { types?: string[]; ponto?: boolean; berola?: { has: boolean; size?: string } };

const describePart = (part?: SpecPart): string =>
  [
    ...(part?.types || []),
    part?.ponto && 'Ponto',
    part?.berola?.has && `Berola: ${part.berola.size || '?'}cm`,
  ].filter(Boolean).join(', ') || '-';

/** Mesmos campos da OS de móvel no computador. */
const furnitureRows = (specs: FurnitureSpecs): [string, string][] => [
  ['Espuma', specs.foam?.join(', ') || '-'],
  ['Braço', describePart(specs.arm)],
  ['Assento', describePart(specs.seatConfig)],
  ['Encosto', describePart(specs.backrestConfig)],
  ['Módulos', specs.modules?.join(' + ') || '-'],
];

const STATUS_LABEL: Record<ProductionOrder['status'], string> = {
  PENDING: 'Pendente',
  IN_PROGRESS: 'Em produção',
  COMPLETED: 'Concluída',
};

const STATUS_BADGE: Record<ProductionOrder['status'], string> = {
  PENDING: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
  IN_PROGRESS: 'bg-indigo-500/15 text-indigo-300 border-indigo-500/30',
  COMPLETED: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
};

export const MobileProduction: React.FC = () => {
  const {
    productionOrders,
    updateProductionOrderStatus,
    addProductionOrder,
    deleteProductionOrder,
    addNotification,
  } = useAppStore();
  const completeOrder = async (o: ProductionOrder) => {
    if (!(await updateProductionOrderStatus(o.id, 'COMPLETED'))) return;
    const notice = o.status !== 'COMPLETED' && completedOrderNotice(o);
    if (notice) addNotification(notice, 'info');
  };

  // Mesma regra do computador: sem o módulo, a OS sob medida some da tela, mas continua no banco.
  const customProductionEnabled = useStore().isModuleEnabled('custom_production');
  const visibleOrders = useMemo(
    () => (customProductionEnabled ? productionOrders : productionOrders.filter(o => !parseCustomSpecs(o.specs))),
    [productionOrders, customProductionEnabled],
  );

  const [searchTerm, setSearchTerm] = useState('');
  const [filterStatus, setFilterStatus] = useState<'ALL' | ProductionOrder['status']>('ALL');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [showNewModal, setShowNewModal] = useState(false);
  const action = useMobileAction();
  const [form, setForm] = useState({ customerName: '', customerPhone: '', itemName: '', quantity: 1, deadline: '', specs: '' });

  const filtered = useMemo(() => {
    const q = searchTerm.toLowerCase();
    return visibleOrders
      .filter(o => filterStatus === 'ALL' || o.status === filterStatus)
      .filter(o => {
        if (!q) return true;
        return (
          o.itemName.toLowerCase().includes(q) ||
          o.customerName.toLowerCase().includes(q) ||
          o.id.toLowerCase().includes(q)
        );
      });
  }, [visibleOrders, filterStatus, searchTerm]);

  const activeOrder = useMemo(
    () => (selectedId ? visibleOrders.find(o => o.id === selectedId) || null : null),
    [selectedId, visibleOrders],
  );

  const handleDelete = async (order: ProductionOrder) => {
    const ok = await confirmDialog('Deseja excluir esta Ordem de Produção?', { title: 'Excluir OS' });
    if (!ok) return;
    const removed = await action.run(() => deleteProductionOrder(order.id), 'Não foi possível excluir a OS. Tente de novo.');
    if (!removed) return;
    setSelectedId(null);
    addNotification('Ordem de produção excluída.', 'info');
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.customerName.trim() || !form.itemName.trim()) {
      alertDialog('Preencha o cliente e o item/modelo da produção.');
      return;
    }
    if (!form.deadline) {
      alertDialog('Informe o prazo de entrega da produção.');
      return;
    }
    const newOrder: ProductionOrder = {
      id: getUUID(),
      customerName: form.customerName.trim(),
      customerPhone: form.customerPhone.trim(),
      itemName: form.itemName.trim(),
      quantity: Math.max(1, Number(form.quantity) || 1),
      specs: form.specs.trim() || `Produção manual: ${form.itemName.trim()}`,
      deadline: form.deadline,
      status: 'PENDING',
      date: formatBrazilDateTime(),
    };
    const saved = await action.run(async () => {
      const { error } = await addProductionOrder(newOrder);
      if (error) throw error;
    }, 'Não foi possível salvar a OS. Tente de novo.');
    if (!saved) return;
    addNotification('Ordem de produção manual criada!', 'success');
    setShowNewModal(false);
    setForm({ customerName: '', customerPhone: '', itemName: '', quantity: 1, deadline: '', specs: '' });
  };

  const activeSpecs = activeOrder ? parseSpecs(activeOrder.specs) : null;
  const activeCustomSpecs = activeOrder ? parseCustomSpecs(activeOrder.specs) : null;
  const activeReference = activeSpecs?.visualReference || activeCustomSpecs?.visualReference;

  return (
    <div className="space-y-4" data-testid="mobile-production">
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0">
          <h2 className="text-lg font-bold text-white flex items-center gap-2">
            <Wrench size={20} className="text-rose-400 shrink-0" />
            <span className="truncate">Produção</span>
          </h2>
          <p className="text-xs text-slate-400">{filtered.length} {filtered.length === 1 ? 'ordem' : 'ordens'}</p>
        </div>
        <button
          type="button"
          onClick={() => setShowNewModal(true)}
          className="min-h-[44px] min-w-[44px] px-3.5 rounded-xl bg-gradient-to-r from-red-900 via-wine-900 to-rose-900 text-white text-xs font-bold flex items-center gap-1.5 shrink-0 shadow-md shadow-red-950/50"
        >
          <Plus size={16} /> Nova OS
        </button>
      </div>

      <div className="flex flex-wrap items-center gap-1.5 pb-0.5">
        {([
          ['ALL', 'Todas'],
          ['PENDING', 'Pendentes'],
          ['IN_PROGRESS', 'Em produção'],
          ['COMPLETED', 'Concluídas'],
        ] as ['ALL' | ProductionOrder['status'], string][]).map(([key, label]) => (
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
          placeholder="Buscar por item, cliente ou #OS..."
          aria-label="Buscar por item, cliente ou OS"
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
          <p className="font-semibold text-white text-sm">Nenhuma ordem de produção</p>
          <p className="text-xs text-slate-400">Crie uma nova OS ou ajuste os filtros.</p>
        </div>
      ) : (
        <ul className="space-y-2.5">
          {filtered.map(order => {
            const specs = parseSpecs(order.specs);
            const customSpecs = parseCustomSpecs(order.specs);
            const customModel = customSpecs && modelLabel(customSpecs);
            return (
              <li key={order.id} className="rounded-2xl bg-[#111827]/90 border border-white/10 p-3.5 space-y-3">
                <button
                  type="button"
                  onClick={() => setSelectedId(order.id)}
                  className="w-full min-h-[44px] text-left space-y-1.5"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <span className="text-[10px] font-mono text-rose-300">#{order.id.slice(0, 4)}</span>
                      <p className="font-bold text-white text-sm truncate">{specs?.model || order.itemName}</p>
                    </div>
                    <span className={`px-2 py-0.5 rounded-full text-[11px] font-bold border shrink-0 ${STATUS_BADGE[order.status]}`}>
                      {STATUS_LABEL[order.status]}
                    </span>
                  </div>
                  <p className="text-xs text-slate-300 flex items-center gap-1.5">
                    <User size={12} className="text-rose-400 shrink-0" />
                    <span className="truncate">{order.customerName}</span>
                  </p>
                  {customModel && <p className="text-xs text-slate-300 truncate">Modelo: {customModel}</p>}
                  <p className="text-xs text-slate-400 flex items-center gap-3 tabular-nums">
                    <span>Qtd: {order.quantity}</span>
                    {order.deadline && <span className="flex items-center gap-1"><Calendar size={12} /> Prazo: {order.deadline}</span>}
                  </p>
                </button>

                <div className="flex flex-wrap gap-2">
                  {order.status === 'IN_PROGRESS' && (
                    <button
                      type="button"
                      onClick={() => updateProductionOrderStatus(order.id, 'PENDING')}
                      className="min-h-[44px] min-w-[44px] px-3 rounded-xl bg-slate-800 border border-white/10 text-slate-200 text-xs font-bold flex items-center gap-1"
                    >
                      <ArrowLeft size={14} /> Voltar
                    </button>
                  )}
                  {order.status === 'COMPLETED' && (
                    <button
                      type="button"
                      onClick={() => updateProductionOrderStatus(order.id, 'IN_PROGRESS')}
                      className="min-h-[44px] min-w-[44px] px-3 rounded-xl bg-slate-800 border border-white/10 text-slate-200 text-xs font-bold flex items-center gap-1"
                    >
                      <ArrowLeft size={14} /> Reabrir
                    </button>
                  )}
                  {order.status === 'PENDING' && (
                    <button
                      type="button"
                      onClick={() => updateProductionOrderStatus(order.id, 'IN_PROGRESS')}
                      className="flex-1 min-h-[44px] min-w-[44px] px-3 rounded-xl bg-indigo-600/20 border border-indigo-500/30 text-indigo-200 text-xs font-bold flex items-center justify-center gap-1.5"
                    >
                      <PlayCircle size={15} /> Iniciar produção <ArrowRight size={14} />
                    </button>
                  )}
                  {order.status === 'IN_PROGRESS' && (
                    <button
                      type="button"
                      onClick={() => completeOrder(order)}
                      className="flex-1 min-h-[44px] min-w-[44px] px-3 rounded-xl bg-emerald-600/20 border border-emerald-500/30 text-emerald-300 text-xs font-bold flex items-center justify-center gap-1.5"
                    >
                      <CheckCircle size={15} /> Concluir OS
                    </button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {activeOrder && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-end justify-center" onClick={() => setSelectedId(null)}>
          <div role="dialog" aria-modal="true" aria-label={`OS ${activeOrder.itemName}`} onClick={e => e.stopPropagation()} className="w-full max-w-md max-h-[90vh] overflow-y-auto bg-[#182234] border-t border-white/10 rounded-t-3xl p-5 space-y-4 text-slate-100">
            <div className="flex items-center justify-between pb-2 border-b border-white/10">
              <div className="min-w-0">
                <span className="text-[11px] font-mono text-rose-300">OS #{activeOrder.id.slice(0, 6)}</span>
                <h3 className="font-bold text-base text-white truncate">{activeSpecs?.model || activeOrder.itemName}</h3>
              </div>
              <button type="button" onClick={() => setSelectedId(null)} aria-label="Fechar" className="min-w-[44px] min-h-[44px] rounded-full bg-slate-800 flex items-center justify-center text-slate-300">
                <X size={18} />
              </button>
            </div>

            <div className="space-y-1.5 text-xs text-slate-300 bg-[#0B0F19] p-3.5 rounded-2xl border border-white/10">
              <p><strong>Status:</strong> {STATUS_LABEL[activeOrder.status]}</p>
              <p><strong>Cliente:</strong> {activeOrder.customerName}</p>
              {activeOrder.customerPhone && <p className="flex items-center gap-1"><Phone size={12} /> {activeOrder.customerPhone}</p>}
              <p><strong>Quantidade:</strong> {activeOrder.quantity}</p>
              {/* Com o módulo ligado, o prazo aparece junto dos valores (OrderDetailExtras). */}
              {!customProductionEnabled && activeOrder.deadline && <p><strong>Prazo:</strong> {activeOrder.deadline}</p>}
            </div>

            {activeReference && (
              <img src={activeReference} alt="Referência visual" className="w-full max-h-48 object-cover rounded-2xl border border-white/10" />
            )}

            <div className="bg-[#0B0F19] p-3.5 rounded-2xl border border-white/10 text-xs text-slate-300 space-y-1">
              <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400">Especificações</p>
              {activeSpecs ? (
                <div className="space-y-1">
                  {activeSpecs.model && <p><strong>Modelo:</strong> {activeSpecs.model}</p>}
                  {furnitureRows(activeSpecs).map(([label, value]) => <p key={label}><strong>{label}:</strong> {value}</p>)}
                  {activeSpecs.observations && <p className="whitespace-pre-wrap"><strong>Observações:</strong> {activeSpecs.observations}</p>}
                </div>
              ) : activeCustomSpecs ? (
                // O celular é sempre escuro: "dark" aqui mantém o contraste mesmo com o tema claro salvo.
                <div className="dark"><CustomSpecsDetails spec={activeCustomSpecs} /></div>
              ) : (
                <p className="whitespace-pre-wrap">{activeOrder.specs}</p>
              )}
              {customProductionEnabled && <div className="dark"><OrderDetailExtras order={activeOrder} /></div>}
            </div>

            <div className="grid grid-cols-3 gap-2">
              <button type="button" onClick={() => updateProductionOrderStatus(activeOrder.id, 'PENDING')} className="min-h-[44px] px-2 rounded-xl bg-amber-500/15 border border-amber-500/30 text-amber-300 text-xs font-bold flex items-center justify-center gap-1">
                <Clock size={13} /> Pendente
              </button>
              <button type="button" onClick={() => updateProductionOrderStatus(activeOrder.id, 'IN_PROGRESS')} className="min-h-[44px] px-2 rounded-xl bg-indigo-500/15 border border-indigo-500/30 text-indigo-300 text-xs font-bold flex items-center justify-center gap-1">
                <PlayCircle size={13} /> Produção
              </button>
              <button type="button" onClick={() => completeOrder(activeOrder)} className="min-h-[44px] px-2 rounded-xl bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 text-xs font-bold flex items-center justify-center gap-1">
                <CheckCircle size={13} /> Concluída
              </button>
            </div>

            <MobileActionError message={action.error} />
            <div className="flex justify-between items-center pt-2 border-t border-white/10">
              <ManagerOnly>
                <button type="button" disabled={action.busy} onClick={() => handleDelete(activeOrder)} className="min-h-[44px] min-w-[44px] px-3 rounded-xl bg-rose-950/60 border border-rose-500/30 text-rose-300 text-xs font-bold flex items-center gap-1.5">
                  <Trash2 size={14} /> Excluir
                </button>
              </ManagerOnly>
              <button type="button" onClick={() => setSelectedId(null)} className="min-h-[44px] min-w-[44px] px-4 rounded-xl border border-white/15 text-slate-200 text-sm font-semibold ml-auto">
                Fechar
              </button>
            </div>
          </div>
        </div>
      )}

      {showNewModal && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-end justify-center" onClick={() => setShowNewModal(false)}>
          <div role="dialog" aria-modal="true" aria-label="Nova Ordem de Produção" onClick={e => e.stopPropagation()} className="w-full max-w-md max-h-[90vh] overflow-y-auto bg-[#182234] border-t border-white/10 rounded-t-3xl p-5 space-y-4 text-slate-100">
            <div className="flex items-center justify-between pb-2 border-b border-white/10">
              <h3 className="font-bold text-base text-white">Nova Ordem de Produção</h3>
              <button type="button" onClick={() => setShowNewModal(false)} aria-label="Fechar" className="min-w-[44px] min-h-[44px] rounded-full bg-slate-800 flex items-center justify-center text-slate-300">
                <X size={18} />
              </button>
            </div>
            <form onSubmit={handleCreate} className="space-y-3">
              <label className="block text-xs text-slate-300 space-y-1">
                <span>Cliente *</span>
                <input
                  type="text"
                  required
                  value={form.customerName}
                  onChange={e => setForm({ ...form, customerName: e.target.value })}
                  className="w-full min-h-[44px] px-3 rounded-xl bg-[#0B0F19] border border-white/10 text-sm text-white"
                />
              </label>
              <label className="block text-xs text-slate-300 space-y-1">
                <span>Item / Modelo *</span>
                <input
                  type="text"
                  required
                  value={form.itemName}
                  onChange={e => setForm({ ...form, itemName: e.target.value })}
                  className="w-full min-h-[44px] px-3 rounded-xl bg-[#0B0F19] border border-white/10 text-sm text-white"
                />
              </label>
              <div className="grid grid-cols-2 gap-2">
                <label className="block text-xs text-slate-300 space-y-1">
                  <span>Quantidade</span>
                  <input
                    type="number"
                    min={1}
                    value={form.quantity}
                    onChange={e => setForm({ ...form, quantity: Number(e.target.value) || 1 })}
                    className="w-full min-h-[44px] px-3 rounded-xl bg-[#0B0F19] border border-white/10 text-sm text-white"
                  />
                </label>
                <label className="block text-xs text-slate-300 space-y-1">
                  <span>Prazo *</span>
                  <input
                    type="date"
                    required
                    value={form.deadline}
                    onChange={e => setForm({ ...form, deadline: e.target.value })}
                    className="w-full min-h-[44px] px-3 rounded-xl bg-[#0B0F19] border border-white/10 text-sm text-white"
                  />
                </label>
              </div>
              <label className="block text-xs text-slate-300 space-y-1">
                <span>Especificações</span>
                <textarea
                  rows={2}
                  value={form.specs}
                  onChange={e => setForm({ ...form, specs: e.target.value })}
                  className="w-full p-3 rounded-xl bg-[#0B0F19] border border-white/10 text-sm text-white"
                />
              </label>
              <div className="flex justify-end gap-2 pt-1">
                <button type="button" onClick={() => setShowNewModal(false)} className="min-h-[44px] min-w-[44px] px-4 rounded-xl border border-white/15 text-slate-200 text-sm font-semibold">Cancelar</button>
                <button type="submit" disabled={action.busy} className="min-h-[44px] min-w-[44px] px-4 rounded-xl bg-gradient-to-r from-red-900 via-wine-900 to-rose-900 text-white text-sm font-bold disabled:opacity-60">{action.busy ? 'Salvando…' : 'Salvar OS'}</button>
              </div>
              <MobileActionError message={action.error} />
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
