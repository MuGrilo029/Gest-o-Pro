import React, { useState } from 'react';
import { Building, KeyRound, Settings as SettingsIcon, Tag, CreditCard, FileText, Download, Pencil, Trash2 } from 'lucide-react';
import { useAppStore } from '../../store';
import { alertDialog, confirmDialog } from '../UI';
import { ChangeOwnPassword } from '../ChangeOwnPassword';
import { getUUID, formatISO } from '../../lib/utils';
import { Category, CategoryType, CompanySettings, CardFee } from '../../types';

type Section = 'EMPRESA' | 'SENHA' | 'CATEGORIAS' | 'TAXAS' | 'PEDIDO' | 'EXPORTAR';

const SECTIONS: { id: Section; label: string; icon: React.ReactNode }[] = [
  { id: 'EMPRESA', label: 'Empresa', icon: <Building size={14} /> },
  { id: 'CATEGORIAS', label: 'Categorias', icon: <Tag size={14} /> },
  { id: 'TAXAS', label: 'Taxas', icon: <CreditCard size={14} /> },
  { id: 'PEDIDO', label: 'Pedido', icon: <FileText size={14} /> },
  { id: 'EXPORTAR', label: 'Exportar', icon: <Download size={14} /> },
  { id: 'SENHA', label: 'Minha senha', icon: <KeyRound size={14} /> },
];

const CATEGORY_TYPES: { id: CategoryType; label: string }[] = [
  { id: 'PRODUCT', label: 'Produtos' },
  { id: 'EXPENSE', label: 'Despesas' },
  { id: 'INCOME', label: 'Receitas' },
  { id: 'SUPPLIER', label: 'Fornecedores' },
  { id: 'USER', label: 'Departamentos' },
];

const ORDER_MODELS = [
  { id: 'SIMPLE', label: 'Simples', desc: 'Apenas itens' },
  { id: 'DETAILED', label: 'Detalhado', desc: 'Com specs' },
  { id: 'WARRANTY', label: 'Com garantia', desc: 'Inclui termos' },
] as const;

const inputClass =
  'w-full min-h-[44px] bg-slate-800 text-white text-sm rounded-xl px-3 py-2 border border-white/10 outline-none focus:ring-2 focus:ring-rose-500';
const btnPrimary = 'w-full min-h-[44px] rounded-xl bg-rose-600 text-white text-sm font-bold';
const btnGhost = 'min-h-[44px] px-3 rounded-xl border border-white/15 text-slate-200 text-xs font-bold';
const card = 'rounded-2xl bg-[#111827]/80 border border-white/10 p-4';

const feeLabel = (n: number) => (n === 0 ? 'Débito' : n === 1 ? 'Crédito à vista' : `Crédito ${n}x`);

/**
 * Configurações no celular, com as mesmas gravações do desktop (pages/Settings.tsx).
 * Logotipo (upload) e edição de grupos de categoria continuam no desktop.
 */
export const MobileSettings: React.FC = () => {
  const store = useAppStore();
  const { companySettings, updateCompanySettings, categories, categoryGroups, addCategory, updateCategory, deleteCategory, addCategoryGroup, cardFees, addCardFee, updateCardFee, deleteCardFee, transactions, sales, products, customers, suppliers } = store;
  const [section, setSection] = useState<Section>('EMPRESA');

  // Empresa
  const [form, setForm] = useState<CompanySettings>(companySettings);
  const saveCompany = (e: React.FormEvent) => {
    e.preventDefault();
    updateCompanySettings({ ...companySettings, ...form });
    alertDialog('Configurações salvas com sucesso!');
  };

  // Pedido
  const [orderForm, setOrderForm] = useState({
    receiptMessage: companySettings.receiptMessage || '',
    termsAndConditions: companySettings.termsAndConditions || '',
    orderIssuanceConfig: (companySettings.orderIssuanceConfig || 'SIMPLE') as string,
  });
  const saveOrder = (e: React.FormEvent) => {
    e.preventDefault();
    updateCompanySettings({ ...companySettings, ...orderForm, orderIssuanceConfig: orderForm.orderIssuanceConfig as any });
    alertDialog('Configurações salvas com sucesso!');
  };

  // Categorias
  const [catType, setCatType] = useState<CategoryType>('PRODUCT');
  const [newCat, setNewCat] = useState({ name: '', groupId: '', isCmv: false });
  const [editCat, setEditCat] = useState<{ id: string; name: string; groupId: string; isCmv: boolean } | null>(null);
  const [newGroupName, setNewGroupName] = useState('');
  const listedCats = (categories || []).filter(c => c.type === catType);
  const groupName = (id?: string) => (categoryGroups || []).find(g => g.id === id)?.name;

  const addCat = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newCat.name.trim()) return;
    addCategory({ id: getUUID(), name: newCat.name.trim(), type: catType, groupId: newCat.groupId || undefined, isCmv: catType === 'EXPENSE' ? newCat.isCmv : false } as Category);
    setNewCat({ name: '', groupId: '', isCmv: false });
  };
  const saveCat = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editCat) return;
    const cat = (categories || []).find(c => c.id === editCat.id);
    if (cat) updateCategory({ ...cat, name: editCat.name.trim(), groupId: editCat.groupId || undefined, isCmv: editCat.isCmv });
    setEditCat(null);
  };
  const removeCat = async (c: Category) => {
    if (await confirmDialog(`Excluir a categoria "${c.name}"?`, { danger: true, confirmLabel: 'Excluir' })) deleteCategory(c.id);
  };
  const addGroup = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newGroupName.trim()) return;
    addCategoryGroup({ id: getUUID(), name: newGroupName.trim(), description: '', createdAt: new Date().toISOString() });
    setNewGroupName('');
  };

  // Taxas de cartão
  const [feeForm, setFeeForm] = useState({ installments: 0, percentage: '' as string });
  const [savingFee, setSavingFee] = useState(false);
  const [feeError, setFeeError] = useState<string | null>(null);
  const saveFee = async (e: React.FormEvent) => {
    e.preventDefault();
    if (feeForm.percentage === '') return;
    const pct = Number(feeForm.percentage);
    const installments = Number(feeForm.installments) || 0;
    setSavingFee(true);
    setFeeError(null);
    try {
      const existing = (cardFees || []).find(f => f.installments === installments);
      const ok = existing
        ? await updateCardFee({ ...existing, percentage: pct })
        : await addCardFee({ id: getUUID(), installments, percentage: pct } as CardFee);
      if (ok === false) throw new Error('card_fees: gravação recusada');
      setFeeForm({ installments: 0, percentage: '' });
    } catch (err) {
      console.error(err instanceof Error ? err.message : 'erro desconhecido');
      setFeeError('Não foi possível salvar a taxa. Tente de novo.');
    } finally {
      setSavingFee(false);
    }
  };
  const removeFee = async (f: CardFee) => {
    const ok = await confirmDialog(`Excluir a taxa de ${feeLabel(f.installments)}?`, { danger: true, confirmLabel: 'Excluir' });
    if (!ok) return;
    setFeeError(null);
    try {
      const ok = await deleteCardFee(f.id);
      if (ok === false) throw new Error('card_fees: exclusão recusada');
    } catch (err) {
      console.error(err instanceof Error ? err.message : 'erro desconhecido');
      setFeeError('Não foi possível excluir a taxa. Tente de novo.');
    }
  };

  // Exportar (mesma origem de dados do desktop)
  const modules = [
    { id: 'products', name: 'Produtos (Estoque)' },
    { id: 'customers', name: 'Clientes' },
    { id: 'suppliers', name: 'Fornecedores' },
    { id: 'payables', name: 'Contas a Pagar (Financeiro)' },
    { id: 'receivables', name: 'Contas a Receber (Financeiro)' },
    { id: 'sales', name: 'Histórico de Vendas' },
  ];
  const exportModule = async (moduleId: string, type: 'xlsx' | 'csv') => {
    let rows: any[] = [];
    if (moduleId === 'payables') rows = (transactions || []).filter(t => t.type === 'EXPENSE');
    else if (moduleId === 'receivables') rows = (transactions || []).filter(t => t.type === 'INCOME');
    else if (moduleId === 'products') rows = products || [];
    else if (moduleId === 'customers') rows = customers || [];
    else if (moduleId === 'suppliers') rows = suppliers || [];
    else if (moduleId === 'sales') rows = sales || [];
    if (rows.length === 0) { alertDialog('Sem dados para exportar neste módulo.'); return; }
    const XLSX = await import('xlsx');
    const ws = XLSX.utils.json_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Dados');
    XLSX.writeFile(wb, `${moduleId.toUpperCase()}_${formatISO(new Date())}.${type}`);
  };

  return (
    <div className="space-y-4" data-testid="mobile-settings">
      <div className="flex items-center gap-2">
        <SettingsIcon size={18} className="text-rose-400" />
        <h2 className="text-lg font-bold text-white">Configurações</h2>
      </div>

      <div className="flex flex-wrap gap-2 pb-1" role="tablist" aria-label="Seções de configurações">
        {SECTIONS.map(s => (
          <button key={s.id} type="button" role="tab" aria-selected={section === s.id} onClick={() => setSection(s.id)}
            className={`min-h-[44px] shrink-0 px-3.5 rounded-full border text-xs font-bold flex items-center gap-1.5 ${section === s.id ? 'bg-rose-600 border-rose-500 text-white' : 'bg-[#111827]/80 border-white/10 text-slate-300'}`}>
            {s.icon} {s.label}
          </button>
        ))}
      </div>

      {section === 'EMPRESA' && (
        <form onSubmit={saveCompany} className={`${card} space-y-3`} aria-label="Dados da empresa">
          <label className="block space-y-1"><span className="text-xs font-semibold text-slate-300">Nome da empresa / fantasia</span>
            <input className={inputClass} value={form.name || ''} onChange={e => setForm({ ...form, name: e.target.value })} /></label>
          <label className="block space-y-1"><span className="text-xs font-semibold text-slate-300">CNPJ</span>
            <input className={inputClass} value={form.cnpj || ''} onChange={e => setForm({ ...form, cnpj: e.target.value })} /></label>
          <label className="block space-y-1"><span className="text-xs font-semibold text-slate-300">Telefone</span>
            <input className={inputClass} inputMode="tel" value={form.phone || ''} onChange={e => setForm({ ...form, phone: e.target.value })} /></label>
          <label className="block space-y-1"><span className="text-xs font-semibold text-slate-300">Endereço completo</span>
            <input className={inputClass} value={form.address || ''} onChange={e => setForm({ ...form, address: e.target.value })} /></label>
          <button type="submit" className={btnPrimary}>Salvar alterações</button>
        </form>
      )}

      {section === 'SENHA' && (
        <div className={`dark ${card}`}><ChangeOwnPassword /></div>
      )}

      {section === 'CATEGORIAS' && (
        <div className="space-y-3">
          <div className="flex flex-wrap gap-2 pb-1" role="group" aria-label="Tipo de categoria">
            {CATEGORY_TYPES.map(t => (
              <button key={t.id} type="button" aria-pressed={catType === t.id} onClick={() => { setCatType(t.id); setEditCat(null); }}
                className={`min-h-[44px] shrink-0 px-3.5 rounded-full border text-xs font-bold ${catType === t.id ? 'bg-rose-600 border-rose-500 text-white' : 'bg-[#111827]/80 border-white/10 text-slate-300'}`}>
                {t.label}
              </button>
            ))}
          </div>

          {listedCats.length === 0 ? (
            <p className="text-sm text-slate-400 rounded-2xl bg-[#111827]/80 border border-white/10 p-4">Nenhuma categoria cadastrada.</p>
          ) : (
            <ul className="rounded-2xl bg-[#111827]/80 border border-white/10 divide-y divide-white/5 overflow-hidden">
              {listedCats.map(c => (
                <li key={c.id} className="px-4 py-3">
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-white truncate">{c.name}{c.isCmv ? ' · CMV' : ''}</p>
                      <p className="text-xs text-slate-400 truncate">{groupName(c.groupId) || 'Sem grupo'}</p>
                    </div>
                    <div className="flex gap-2 shrink-0">
                      <button type="button" aria-label={`Editar ${c.name}`} onClick={() => setEditCat({ id: c.id, name: c.name, groupId: c.groupId || '', isCmv: !!c.isCmv })} className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl border border-white/15 text-slate-200"><Pencil size={16} /></button>
                      <button type="button" aria-label={`Excluir ${c.name}`} onClick={() => removeCat(c)} className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl border border-rose-500/30 text-rose-300"><Trash2 size={16} /></button>
                    </div>
                  </div>
                  {editCat?.id === c.id && (
                    <form onSubmit={saveCat} className="mt-3 space-y-2" aria-label={`Editar ${c.name}`}>
                      <input className={inputClass} aria-label="Nome da categoria" value={editCat.name} onChange={e => setEditCat({ ...editCat, name: e.target.value })} />
                      <select className={inputClass} aria-label="Grupo da categoria" value={editCat.groupId} onChange={e => setEditCat({ ...editCat, groupId: e.target.value })}>
                        <option value="">Sem grupo</option>
                        {(categoryGroups || []).map(g => <option key={g.id} value={g.id}>{g.name}</option>)}
                      </select>
                      {catType === 'EXPENSE' && (
                        <label className="flex items-center gap-2 min-h-[44px] text-sm text-slate-200"><input type="checkbox" checked={editCat.isCmv} onChange={e => setEditCat({ ...editCat, isCmv: e.target.checked })} /> Custo direto (CMV)</label>
                      )}
                      <div className="flex gap-2">
                        <button type="submit" className={`${btnPrimary} flex-1`}>Salvar</button>
                        <button type="button" onClick={() => setEditCat(null)} className={btnGhost}>Cancelar</button>
                      </div>
                    </form>
                  )}
                </li>
              ))}
            </ul>
          )}

          <form onSubmit={addCat} className={`${card} space-y-2`} aria-label="Nova categoria">
            <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400">Nova categoria</p>
            <input className={inputClass} aria-label="Nome da nova categoria" placeholder="Nome" value={newCat.name} onChange={e => setNewCat({ ...newCat, name: e.target.value })} />
            <select className={inputClass} aria-label="Grupo da nova categoria" value={newCat.groupId} onChange={e => setNewCat({ ...newCat, groupId: e.target.value })}>
              <option value="">Sem grupo</option>
              {(categoryGroups || []).map(g => <option key={g.id} value={g.id}>{g.name}</option>)}
            </select>
            {catType === 'EXPENSE' && (
              <label className="flex items-center gap-2 min-h-[44px] text-sm text-slate-200"><input type="checkbox" checked={newCat.isCmv} onChange={e => setNewCat({ ...newCat, isCmv: e.target.checked })} /> Custo direto (CMV)</label>
            )}
            <button type="submit" className={btnPrimary}>Adicionar categoria</button>
          </form>

          <form onSubmit={addGroup} className={`${card} space-y-2`} aria-label="Novo grupo">
            <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400">Novo grupo</p>
            <input className={inputClass} aria-label="Nome do grupo" placeholder="Nome do grupo" value={newGroupName} onChange={e => setNewGroupName(e.target.value)} />
            <button type="submit" className={btnPrimary}>Criar grupo</button>
          </form>
        </div>
      )}

      {section === 'TAXAS' && (
        <div className="space-y-3">
          <form onSubmit={saveFee} className={`${card} space-y-2`} aria-label="Taxa de cartão">
            <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400">Taxa por parcelas</p>
            <label className="block space-y-1"><span className="text-xs font-semibold text-slate-300">Parcelas (0 = débito)</span>
              <input type="number" min={0} className={inputClass} value={feeForm.installments} onChange={e => setFeeForm({ ...feeForm, installments: Number(e.target.value) })} /></label>
            <label className="block space-y-1"><span className="text-xs font-semibold text-slate-300">Taxa (%)</span>
              <input type="number" step="0.01" min={0} className={inputClass} value={feeForm.percentage} onChange={e => setFeeForm({ ...feeForm, percentage: e.target.value })} /></label>
            <button type="submit" disabled={savingFee || feeForm.percentage === ''} className={`${btnPrimary} disabled:opacity-40`}>
              {savingFee ? 'Salvando…' : (cardFees || []).some(f => f.installments === Number(feeForm.installments)) ? 'Atualizar taxa' : 'Salvar taxa'}
            </button>
            {feeError && <p role="alert" className="text-xs font-semibold text-rose-200 bg-rose-950/60 border border-rose-500/40 rounded-xl p-2.5">{feeError}</p>}
          </form>

          {(cardFees || []).length === 0 ? (
            <p className="text-sm text-slate-400 rounded-2xl bg-[#111827]/80 border border-white/10 p-4">Nenhuma taxa cadastrada.</p>
          ) : (
            <ul className="rounded-2xl bg-[#111827]/80 border border-white/10 divide-y divide-white/5 overflow-hidden">
              {[...(cardFees || [])].sort((a, b) => a.installments - b.installments).map(f => (
                <li key={f.id} className="px-4 py-3 flex items-center justify-between gap-2">
                  <div className="min-w-0"><p className="text-sm font-semibold text-white">{feeLabel(f.installments)}</p><p className="text-xs text-slate-400 tabular-nums">{f.percentage}%</p></div>
                  <div className="flex gap-2 shrink-0">
                    <button type="button" aria-label={`Editar taxa de ${feeLabel(f.installments)}`} onClick={() => setFeeForm({ installments: f.installments, percentage: String(f.percentage) })} className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl border border-white/15 text-slate-200"><Pencil size={16} /></button>
                    <button type="button" aria-label={`Excluir taxa de ${feeLabel(f.installments)}`} onClick={() => removeFee(f)} className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl border border-rose-500/30 text-rose-300"><Trash2 size={16} /></button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {section === 'PEDIDO' && (
        <form onSubmit={saveOrder} className={`${card} space-y-3`} aria-label="Pedido e recibo">
          <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400">Modelo de impressão</p>
          <div className="grid grid-cols-1 gap-2" role="radiogroup" aria-label="Modelo de impressão">
            {ORDER_MODELS.map(m => (
              <button key={m.id} type="button" role="radio" aria-checked={orderForm.orderIssuanceConfig === m.id}
                onClick={() => setOrderForm({ ...orderForm, orderIssuanceConfig: m.id })}
                className={`min-h-[44px] text-left rounded-xl border p-3 ${orderForm.orderIssuanceConfig === m.id ? 'border-rose-500 bg-rose-500/10' : 'border-white/10'}`}>
                <p className="text-sm font-bold text-white">{m.label}</p>
                <p className="text-xs text-slate-400">{m.desc}</p>
              </button>
            ))}
          </div>
          <label className="block space-y-1"><span className="text-xs font-semibold text-slate-300">Mensagem no recibo</span>
            <textarea rows={3} className={inputClass} value={orderForm.receiptMessage} onChange={e => setOrderForm({ ...orderForm, receiptMessage: e.target.value })} /></label>
          <label className="block space-y-1"><span className="text-xs font-semibold text-slate-300">Termos e condições</span>
            <textarea rows={4} className={inputClass} value={orderForm.termsAndConditions} onChange={e => setOrderForm({ ...orderForm, termsAndConditions: e.target.value })} /></label>
          <button type="submit" className={btnPrimary}>Salvar pedido e recibo</button>
        </form>
      )}

      {section === 'EXPORTAR' && (
        <div className="space-y-3">
          <p className="text-sm text-slate-300">Escolha um módulo para baixar todos os registros cadastrados.</p>
          <ul className="rounded-2xl bg-[#111827]/80 border border-white/10 divide-y divide-white/5 overflow-hidden">
            {modules.map(m => (
              <li key={m.id} className="px-4 py-3 flex items-center justify-between gap-2">
                <span className="text-sm font-semibold text-white min-w-0 break-words">{m.name}</span>
                <div className="flex gap-2 shrink-0">
                  <button type="button" onClick={() => exportModule(m.id, 'csv')} className={btnGhost}>CSV</button>
                  <button type="button" onClick={() => exportModule(m.id, 'xlsx')} className="min-h-[44px] px-3 rounded-xl bg-emerald-700 text-white text-xs font-bold flex items-center gap-1"><Download size={14} /> Excel</button>
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
};
