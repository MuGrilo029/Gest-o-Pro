import React, { useMemo, useState } from 'react';
import { useAppStore } from '../../store';
import { confirmDialog, formatCpfCnpj, formatPhone } from '../UI';
import { ManagerOnly } from '../ManagerOnly';
import { MobileActionError, useMobileAction } from './mobileAction';
import { Supplier } from '../../types';
import { getUUID } from '../../lib/utils';
import {
  Boxes,
  Building2,
  MapPin,
  Phone,
  Plus,
  Search,
  Tag,
  Trash2,
  X,
} from 'lucide-react';

export const MobileSuppliers: React.FC = () => {
  const { suppliers, categories, addSupplier, updateSupplier, deleteSupplier, addNotification } = useAppStore();
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedCategory, setSelectedCategory] = useState('TODOS');
  const [editing, setEditing] = useState<Partial<Supplier> | null>(null);

  const supplierCategories = (categories || []).filter(c => c.type === 'SUPPLIER');
  const categoryOptions = supplierCategories.length > 0
    ? supplierCategories.map(c => c.name)
    : ['Matéria Prima', 'Transporte', 'Serviços', 'Utilidades'];

  const filterCategories = useMemo(() => {
    const set = new Set<string>();
    (suppliers || []).forEach(s => { if (s.category) set.add(s.category); });
    return ['TODOS', ...Array.from(set)];
  }, [suppliers]);

  const filtered = useMemo(() => {
    const q = searchTerm.toLowerCase();
    return (suppliers || []).filter(s => {
      const matchSearch =
        !q ||
        s.name.toLowerCase().includes(q) ||
        (s.companyName || '').toLowerCase().includes(q) ||
        (s.cpfCnpj || '').includes(searchTerm);
      const matchCat = selectedCategory === 'TODOS' || s.category === selectedCategory;
      return matchSearch && matchCat;
    });
  }, [suppliers, searchTerm, selectedCategory]);

  const action = useMobileAction();

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editing?.name?.trim() || action.busy) return;
    const data: Supplier = {
      id: editing.id || getUUID(),
      name: editing.name.trim(),
      companyName: editing.companyName?.trim() || '',
      cpfCnpj: editing.cpfCnpj?.trim() || '',
      contact: editing.contact?.trim() || '',
      address: editing.address?.trim() || '',
      category: editing.category || 'Geral',
    };
    const saved = await action.run(
      () => (editing.id ? updateSupplier(data) : addSupplier(data)),
      'Não foi possível salvar o fornecedor. Tente de novo.',
    );
    if (!saved) return;
    addNotification(editing.id ? 'Fornecedor atualizado!' : 'Fornecedor cadastrado!', 'success');
    setEditing(null);
  };

  const handleDelete = async (s: Partial<Supplier>) => {
    if (!s.id) return;
    const ok = await confirmDialog(`Tem certeza que deseja excluir o fornecedor ${s.name}?`, { title: 'Excluir fornecedor' });
    if (!ok) return;
    const removed = await action.run(() => deleteSupplier(s.id), 'Não foi possível excluir o fornecedor. Tente de novo.');
    if (!removed) return;
    setEditing(null);
    addNotification('Fornecedor excluído.', 'info');
  };

  return (
    <div className="space-y-4" data-testid="mobile-suppliers">
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0">
          <h2 className="text-lg font-bold text-white flex items-center gap-2">
            <Boxes size={20} className="text-rose-400 shrink-0" />
            <span className="truncate">Fornecedores</span>
          </h2>
          <p className="text-xs text-slate-400">{filtered.length} {filtered.length === 1 ? 'fornecedor' : 'fornecedores'}</p>
        </div>
        <button
          type="button"
          onClick={() => setEditing({})}
          className="min-h-[44px] min-w-[44px] px-3.5 rounded-xl bg-gradient-to-r from-red-900 via-wine-900 to-rose-900 text-white text-xs font-bold flex items-center gap-1.5 shrink-0 shadow-md shadow-red-950/50"
        >
          <Plus size={16} /> Novo
        </button>
      </div>

      {filterCategories.length > 1 && (
        <div className="flex flex-wrap items-center gap-1.5 pb-0.5">
          {filterCategories.map(cat => (
            <button
              key={cat}
              type="button"
              onClick={() => setSelectedCategory(cat)}
              className={`min-h-[44px] min-w-[44px] px-3.5 rounded-xl text-xs font-bold whitespace-nowrap border ${
                selectedCategory === cat ? 'bg-rose-900/70 border-rose-500/40 text-white' : 'bg-[#111827] border-white/10 text-slate-300'
              }`}
            >
              {cat}
            </button>
          ))}
        </div>
      )}

      <div className="relative">
        <Search size={18} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" />
        <input
          type="search"
          value={searchTerm}
          onChange={e => setSearchTerm(e.target.value)}
          placeholder="Buscar por nome, razão social ou CNPJ..."
          aria-label="Buscar por nome, razão social ou CNPJ"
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
          <p className="font-semibold text-white text-sm">Nenhum fornecedor encontrado</p>
          <p className="text-xs text-slate-400">Cadastre um novo fornecedor ou ajuste a busca.</p>
        </div>
      ) : (
        <ul className="space-y-2.5">
          {filtered.map(s => (
            <li key={s.id}>
              <button
                type="button"
                onClick={() => setEditing({ ...s })}
                className="w-full min-h-[44px] text-left rounded-2xl bg-[#111827]/90 border border-white/10 p-3.5 space-y-1.5"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="font-bold text-white text-sm truncate">{s.name}</p>
                    {s.companyName && <p className="text-xs text-slate-400 truncate flex items-center gap-1"><Building2 size={12} /> {s.companyName}</p>}
                  </div>
                  {s.category && (
                    <span className="px-2 py-0.5 rounded-full text-[11px] font-bold border bg-rose-500/15 text-rose-300 border-rose-500/30 shrink-0 flex items-center gap-1">
                      <Tag size={10} /> {s.category}
                    </span>
                  )}
                </div>
                <div className="flex flex-wrap gap-3 text-xs text-slate-300">
                  {s.contact && <span className="flex items-center gap-1 tabular-nums"><Phone size={12} className="text-rose-400" /> {s.contact}</span>}
                  {s.cpfCnpj && <span className="font-mono text-slate-400">{s.cpfCnpj}</span>}
                </div>
                {s.address && (
                  <p className="text-xs text-slate-400 flex items-start gap-1">
                    <MapPin size={12} className="shrink-0 mt-0.5" />
                    <span className="line-clamp-1">{s.address}</span>
                  </p>
                )}
              </button>
            </li>
          ))}
        </ul>
      )}

      {editing && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-end justify-center" onClick={() => setEditing(null)}>
          <div role="dialog" aria-modal="true" aria-label={editing.id ? `Editar ${editing.name}` : 'Novo Fornecedor'} onClick={e => e.stopPropagation()} className="w-full max-w-md max-h-[90vh] overflow-y-auto bg-[#182234] border-t border-white/10 rounded-t-3xl p-5 space-y-4 text-slate-100">
            <div className="flex items-center justify-between pb-2 border-b border-white/10">
              <h3 className="font-bold text-base text-white">{editing.id ? 'Editar Fornecedor' : 'Novo Fornecedor'}</h3>
              <button type="button" onClick={() => setEditing(null)} aria-label="Fechar" className="min-w-[44px] min-h-[44px] rounded-full bg-slate-800 flex items-center justify-center text-slate-300">
                <X size={18} />
              </button>
            </div>
            <form onSubmit={handleSave} className="space-y-3">
              <label className="block text-xs text-slate-300 space-y-1">
                <span>Nome Fantasia *</span>
                <input
                  type="text"
                  required
                  value={editing.name || ''}
                  onChange={e => setEditing({ ...editing, name: e.target.value })}
                  className="w-full min-h-[44px] px-3 rounded-xl bg-[#0B0F19] border border-white/10 text-sm text-white"
                />
              </label>
              <label className="block text-xs text-slate-300 space-y-1">
                <span>Razão Social</span>
                <input
                  type="text"
                  value={editing.companyName || ''}
                  onChange={e => setEditing({ ...editing, companyName: e.target.value })}
                  className="w-full min-h-[44px] px-3 rounded-xl bg-[#0B0F19] border border-white/10 text-sm text-white"
                />
              </label>
              <div className="grid grid-cols-2 gap-2">
                <label className="block text-xs text-slate-300 space-y-1">
                  <span>CPF / CNPJ</span>
                  <input
                    type="text"
                    maxLength={18}
                    value={editing.cpfCnpj || ''}
                    onChange={e => setEditing({ ...editing, cpfCnpj: formatCpfCnpj(e.target.value) })}
                    className="w-full min-h-[44px] px-3 rounded-xl bg-[#0B0F19] border border-white/10 text-sm text-white"
                  />
                </label>
                <label className="block text-xs text-slate-300 space-y-1">
                  <span>Contato</span>
                  <input
                    type="text"
                    value={editing.contact || ''}
                    onChange={e => setEditing({ ...editing, contact: formatPhone(e.target.value) })}
                    className="w-full min-h-[44px] px-3 rounded-xl bg-[#0B0F19] border border-white/10 text-sm text-white"
                  />
                </label>
              </div>
              <label className="block text-xs text-slate-300 space-y-1">
                <span>Endereço</span>
                <input
                  type="text"
                  value={editing.address || ''}
                  onChange={e => setEditing({ ...editing, address: e.target.value })}
                  className="w-full min-h-[44px] px-3 rounded-xl bg-[#0B0F19] border border-white/10 text-sm text-white"
                />
              </label>
              <label className="block text-xs text-slate-300 space-y-1">
                <span>Categoria</span>
                <select
                  value={editing.category || ''}
                  onChange={e => setEditing({ ...editing, category: e.target.value })}
                  className="w-full min-h-[44px] px-3 rounded-xl bg-[#0B0F19] border border-white/10 text-sm text-white"
                >
                  <option value="">Selecione uma categoria...</option>
                  {categoryOptions.map((cat, idx) => (
                    <option key={idx} value={cat}>{cat}</option>
                  ))}
                </select>
              </label>
              <div className="flex flex-wrap justify-between items-center gap-2 pt-2">
                {editing.id && (
                  <ManagerOnly>
                    <button type="button" disabled={action.busy} onClick={() => handleDelete(editing)} className="min-h-[44px] min-w-[44px] px-3 rounded-xl bg-rose-950/60 border border-rose-500/30 text-rose-300 text-xs font-bold flex items-center gap-1.5">
                      <Trash2 size={14} /> Excluir
                    </button>
                  </ManagerOnly>
                )}
                <div className="flex gap-2 ml-auto">
                  <button type="button" onClick={() => setEditing(null)} className="min-h-[44px] min-w-[44px] px-4 rounded-xl border border-white/15 text-slate-200 text-sm font-semibold">Cancelar</button>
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
