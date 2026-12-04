import React, { useState } from 'react';
import { Building, KeyRound, Settings as SettingsIcon } from 'lucide-react';
import { useAppStore } from '../../store';
import { alertDialog } from '../UI';
import { ChangeOwnPassword } from '../ChangeOwnPassword';
import { CompanySettings } from '../../types';

type Section = 'EMPRESA' | 'SENHA';

const SECTIONS: { id: Section; label: string; icon: React.ReactNode }[] = [
  { id: 'EMPRESA', label: 'Empresa', icon: <Building size={16} /> },
  { id: 'SENHA', label: 'Minha senha', icon: <KeyRound size={16} /> },
];

const inputClass =
  'w-full min-h-[44px] bg-slate-800 text-white text-sm rounded-xl px-3 py-2 border border-white/10 outline-none focus:ring-2 focus:ring-rose-500';

/**
 * Configurações no celular. Dados da empresa (edição) e troca da própria senha (decisão 67).
 * Categorias, taxas de cartão, emissão de pedido e exportação: versão desktop, por enquanto.
 */
export const MobileSettings: React.FC = () => {
  const { companySettings, updateCompanySettings } = useAppStore();
  const [section, setSection] = useState<Section>('EMPRESA');
  const [form, setForm] = useState<CompanySettings>(companySettings);

  const save = (e: React.FormEvent) => {
    e.preventDefault();
    updateCompanySettings({ ...companySettings, ...form });
    alertDialog('Configurações salvas com sucesso!');
  };

  return (
    <div className="space-y-4" data-testid="mobile-settings">
      <div className="flex items-center gap-2">
        <SettingsIcon size={18} className="text-rose-400" />
        <h2 className="text-lg font-bold text-white">Configurações</h2>
      </div>

      <div className="grid grid-cols-2 gap-2" role="tablist" aria-label="Seções de configurações">
        {SECTIONS.map(s => (
          <button
            key={s.id}
            type="button"
            role="tab"
            aria-selected={section === s.id}
            onClick={() => setSection(s.id)}
            className={`min-h-[44px] rounded-xl border text-xs font-bold flex items-center justify-center gap-1.5 ${section === s.id ? 'bg-rose-600 border-rose-500 text-white' : 'bg-[#111827]/80 border-white/10 text-slate-300'}`}
          >
            {s.icon} {s.label}
          </button>
        ))}
      </div>

      {section === 'EMPRESA' && (
        <form onSubmit={save} className="space-y-3 rounded-2xl bg-[#111827]/80 border border-white/10 p-4" aria-label="Dados da empresa">
          <label className="block space-y-1">
            <span className="text-xs font-semibold text-slate-300">Nome da empresa / fantasia</span>
            <input className={inputClass} value={form.name || ''} onChange={e => setForm({ ...form, name: e.target.value })} />
          </label>
          <label className="block space-y-1">
            <span className="text-xs font-semibold text-slate-300">CNPJ</span>
            <input className={inputClass} value={form.cnpj || ''} onChange={e => setForm({ ...form, cnpj: e.target.value })} />
          </label>
          <label className="block space-y-1">
            <span className="text-xs font-semibold text-slate-300">Telefone</span>
            <input className={inputClass} inputMode="tel" value={form.phone || ''} onChange={e => setForm({ ...form, phone: e.target.value })} />
          </label>
          <label className="block space-y-1">
            <span className="text-xs font-semibold text-slate-300">Endereço completo</span>
            <input className={inputClass} value={form.address || ''} onChange={e => setForm({ ...form, address: e.target.value })} />
          </label>
          <button type="submit" className="w-full min-h-[44px] rounded-xl bg-rose-600 text-white text-sm font-bold">
            Salvar alterações
          </button>
        </form>
      )}

      {section === 'SENHA' && (
        <div className="rounded-2xl bg-[#111827]/80 border border-white/10 p-4">
          <ChangeOwnPassword />
        </div>
      )}

      <p className="text-[11px] text-slate-500">
        Categorias, taxas de cartão, emissão de pedido e exportação continuam na versão desktop.
      </p>
    </div>
  );
};
