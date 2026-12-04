import React, { useState } from 'react';
import { useAppStore } from '../../store';
import { alertDialog, formatCpfCnpj, formatPhone } from '../UI';
import { ManagerOnly } from '../ManagerOnly';
import { Customer } from '../../types';
import { getUUID } from '../../lib/utils';
import { docProblem, findDocOwner } from '../../lib/documents';
import {
  FileText,
  Mail,
  MapPin,
  MessageCircle,
  Phone,
  Plus,
  Search,
  Trash2,
  UserCheck,
  X,
} from 'lucide-react';

export const MobileCustomers: React.FC = () => {
  const { customers, addCustomer, updateCustomer, deleteCustomer } = useAppStore();
  const [searchTerm, setSearchTerm] = useState('');
  const [showForm, setShowForm] = useState(false);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [formData, setFormData] = useState<Partial<Customer>>({});

  const docError = (doc?: string, selfId?: string): string | null => {
    const problem = docProblem(doc || '');
    if (problem) return problem;
    const owner = findDocOwner(doc || '', customers || [], selfId);
    return owner ? `Este CPF/CNPJ já está cadastrado para ${owner.name}.` : null;
  };

  const handleOpenModal = (customer?: Customer) => {
    setFormData(customer ? { ...customer } : {});
    setShowDeleteConfirm(false);
    setShowForm(true);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!formData.name?.trim()) {
      alertDialog('Informe o nome do cliente.');
      return;
    }
    const problem = docError(formData.cpfCnpj, formData.id);
    if (problem) {
      alertDialog(problem);
      return;
    }

    const customerData: Customer = {
      id: formData.id || getUUID(),
      name: formData.name.trim(),
      phone: formData.phone || '',
      cpfCnpj: formData.cpfCnpj || '',
      email: formData.email || '',
      address: formData.address || '',
      notes: formData.notes || '',
    };

    if (formData.id) updateCustomer(customerData);
    else addCustomer(customerData);
    setShowForm(false);
  };

  const handleConfirmDelete = () => {
    if (formData.id) {
      deleteCustomer(formData.id);
      setShowDeleteConfirm(false);
      setShowForm(false);
    }
  };

  const q = searchTerm.toLowerCase();
  const filteredCustomers = (customers || []).filter(c =>
    c.name.toLowerCase().includes(q) ||
    (c.cpfCnpj || '').includes(searchTerm) ||
    (c.phone || '').includes(searchTerm)
  );

  const inputClass =
    'w-full min-h-[44px] px-3.5 py-2.5 rounded-xl bg-[#0B0F19] border border-white/10 text-sm text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-rose-500/50';

  return (
    <div className="space-y-4" data-testid="mobile-customers">
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0">
          <h2 className="text-lg font-bold text-white flex items-center gap-2">
            <UserCheck size={20} className="text-rose-400 shrink-0" />
            <span className="truncate">Clientes</span>
          </h2>
          <p className="text-xs text-slate-400">Cadastro usado nas vendas, orçamentos e entregas.</p>
        </div>
        <button
          type="button"
          onClick={() => handleOpenModal()}
          className="min-h-[44px] min-w-[44px] px-4 rounded-xl bg-gradient-to-r from-red-900 via-wine-900 to-rose-900 text-white text-sm font-bold flex items-center gap-1.5 shrink-0 shadow-md"
        >
          <Plus size={18} aria-hidden="true" />
          <span>Novo Cliente</span>
        </button>
      </div>

      <div className="relative">
        <Search size={18} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" />
        <input
          type="search"
          value={searchTerm}
          onChange={e => setSearchTerm(e.target.value)}
          placeholder="Buscar cliente por nome, CPF ou telefone..."
          aria-label="Buscar cliente por nome, CPF ou telefone"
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

      {filteredCustomers.length === 0 ? (
        <div className="p-6 rounded-2xl bg-[#111827]/80 border border-white/10 text-center space-y-3">
          <p className="font-semibold text-white text-sm">
            {searchTerm ? 'Nenhum cliente encontrado' : 'Nenhum cliente cadastrado'}
          </p>
          <p className="text-xs text-slate-400">
            {searchTerm
              ? `Nada corresponde a "${searchTerm}". Confira o nome, CPF ou telefone.`
              : 'Cadastre o primeiro cliente para usar nas vendas e orçamentos.'}
          </p>
          <button
            type="button"
            onClick={() => (searchTerm ? setSearchTerm('') : handleOpenModal())}
            className="min-h-[44px] min-w-[44px] px-4 rounded-xl bg-slate-800 hover:bg-slate-700 text-white text-sm font-semibold border border-white/10 inline-flex items-center justify-center"
          >
            {searchTerm ? 'Limpar busca' : 'Novo cliente'}
          </button>
        </div>
      ) : (
        <ul className="space-y-2.5">
          {filteredCustomers.map(c => (
            <li
              key={c.id}
              className="rounded-2xl bg-[#111827]/90 border border-white/10 p-3.5 flex items-center justify-between gap-2"
            >
              <button
                type="button"
                onClick={() => handleOpenModal(c)}
                className="flex-1 min-w-0 min-h-[44px] text-left space-y-1"
              >
                <p className="font-bold text-white text-sm truncate">{c.name}</p>
                {c.cpfCnpj && (
                  <p className="text-xs text-slate-400 flex items-center gap-1.5">
                    <FileText size={12} className="shrink-0" />
                    <span className="truncate">{c.cpfCnpj}</span>
                  </p>
                )}
                {c.phone && (
                  <p className="text-xs text-slate-300 flex items-center gap-1.5">
                    <Phone size={12} className="shrink-0" />
                    <span className="truncate">{c.phone}</span>
                  </p>
                )}
                {c.email && (
                  <p className="text-xs text-slate-400 flex items-center gap-1.5">
                    <Mail size={12} className="shrink-0" />
                    <span className="truncate">{c.email}</span>
                  </p>
                )}
                {c.address && (
                  <p className="text-xs text-slate-400 flex items-center gap-1.5">
                    <MapPin size={12} className="shrink-0" />
                    <span className="truncate">{c.address}</span>
                  </p>
                )}
              </button>

              {c.phone && (
                <a
                  href={`https://wa.me/55${c.phone.replace(/\D/g, '')}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label={`WhatsApp de ${c.name}`}
                  className="min-w-[44px] min-h-[44px] rounded-xl bg-emerald-500/15 border border-emerald-500/30 text-emerald-400 flex items-center justify-center shrink-0"
                >
                  <MessageCircle size={18} />
                </a>
              )}
            </li>
          ))}
        </ul>
      )}

      {showForm && (
        <div
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-end justify-center"
          onClick={() => setShowForm(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label={formData.id ? 'Editar Cliente' : 'Cadastrar Novo Cliente'}
            onClick={e => e.stopPropagation()}
            className="w-full max-w-md max-h-[90vh] overflow-y-auto bg-[#182234] border-t border-white/10 rounded-t-3xl p-5 space-y-4 text-slate-100"
          >
            <div className="flex items-center justify-between gap-2 pb-2 border-b border-white/10">
              <h3 className="font-bold text-base text-white">
                {formData.id ? 'Editar Cliente' : 'Cadastrar Novo Cliente'}
              </h3>
              <button
                type="button"
                onClick={() => setShowForm(false)}
                aria-label="Fechar"
                className="min-w-[44px] min-h-[44px] rounded-full bg-slate-800 flex items-center justify-center text-slate-300 hover:text-white"
              >
                <X size={18} />
              </button>
            </div>

            <form onSubmit={handleSubmit} className="space-y-3">
              <label className="block text-xs text-slate-300 space-y-1">
                <span>Nome Completo / Razão Social *</span>
                <input
                  type="text"
                  value={formData.name || ''}
                  onChange={e => setFormData({ ...formData, name: e.target.value })}
                  className={inputClass}
                  autoFocus
                />
              </label>

              <label className="block text-xs text-slate-300 space-y-1">
                <span>CPF / CNPJ</span>
                <input
                  type="text"
                  value={formData.cpfCnpj || ''}
                  onChange={e => setFormData({ ...formData, cpfCnpj: formatCpfCnpj(e.target.value) })}
                  maxLength={18}
                  placeholder="000.000.000-00"
                  className={inputClass}
                />
              </label>

              <label className="block text-xs text-slate-300 space-y-1">
                <span>Telefone / WhatsApp</span>
                <input
                  type="text"
                  value={formData.phone || ''}
                  onChange={e => setFormData({ ...formData, phone: formatPhone(e.target.value) })}
                  maxLength={15}
                  placeholder="(00) 00000-0000"
                  className={inputClass}
                />
              </label>

              <label className="block text-xs text-slate-300 space-y-1">
                <span>E-mail</span>
                <input
                  type="email"
                  value={formData.email || ''}
                  onChange={e => setFormData({ ...formData, email: e.target.value })}
                  className={inputClass}
                />
              </label>

              <label className="block text-xs text-slate-300 space-y-1">
                <span>Endereço</span>
                <input
                  type="text"
                  value={formData.address || ''}
                  onChange={e => setFormData({ ...formData, address: e.target.value })}
                  className={inputClass}
                />
              </label>

              <label className="block text-xs text-slate-300 space-y-1">
                <span>Observações</span>
                <input
                  type="text"
                  value={formData.notes || ''}
                  onChange={e => setFormData({ ...formData, notes: e.target.value })}
                  className={inputClass}
                />
              </label>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-white/10">
                {formData.id && (
                  <ManagerOnly>
                    <button
                      type="button"
                      onClick={() => setShowDeleteConfirm(true)}
                      className="min-h-[44px] min-w-[44px] px-4 rounded-xl bg-rose-500/15 border border-rose-500/30 text-rose-300 text-sm font-bold flex items-center gap-1.5"
                    >
                      <Trash2 size={16} /> Excluir
                    </button>
                  </ManagerOnly>
                )}
                <div className="flex gap-2 ml-auto">
                  <button
                    type="button"
                    onClick={() => setShowForm(false)}
                    className="min-h-[44px] min-w-[44px] px-4 rounded-xl border border-white/15 text-slate-200 text-sm font-semibold"
                  >
                    Cancelar
                  </button>
                  <button
                    type="submit"
                    className="min-h-[44px] min-w-[44px] px-4 rounded-xl bg-gradient-to-r from-red-900 via-wine-900 to-rose-900 text-white text-sm font-bold"
                  >
                    Salvar Cliente
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}

      {showDeleteConfirm && (
        <div
          className="fixed inset-0 z-[60] bg-black/80 flex items-center justify-center p-4"
          onClick={() => setShowDeleteConfirm(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Confirmar Exclusão"
            onClick={e => e.stopPropagation()}
            className="w-full max-w-sm bg-[#182234] border border-white/10 rounded-2xl p-5 space-y-4 text-slate-100"
          >
            <h3 className="font-bold text-base text-white">Confirmar Exclusão</h3>
            <p className="text-sm text-slate-300">
              Tem certeza que deseja excluir o cliente <strong>{formData.name}</strong>?
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowDeleteConfirm(false)}
                className="min-h-[44px] min-w-[44px] px-4 rounded-xl border border-white/15 text-slate-200 text-sm font-semibold"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={handleConfirmDelete}
                className="min-h-[44px] min-w-[44px] px-4 rounded-xl bg-rose-600 text-white text-sm font-bold"
              >
                Confirmar Exclusão
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
