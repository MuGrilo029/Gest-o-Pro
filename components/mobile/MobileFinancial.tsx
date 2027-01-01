import React, { useEffect, useMemo, useState } from 'react';
import { useAppStore } from '../../store';
import { useStore } from '../../contexts/StoreContext';
import { useHideBoleto } from '../../hooks/useHideBoleto';
import { formatDisplayDate, formatISO, isInRange as utilsIsInRange } from '../../lib/utils';
import { Transaction } from '../../types';
import { useBoletoAccess } from '../../hooks/useBoletoAccess';
import { PAYMENT_NOTES_MAX, duplicateBoletoDraft, isPayableBoleto, paymentNotesLabel } from '../../lib/boletoActions';
import { useBoletoUploads } from '../../hooks/useBoletoUploads';
import { useSingleRun } from '../../hooks/useSingleRun';
import { BoletoAttachmentField } from './BoletoAttachmentField';
import { useBillRepeat, type RepeatMode } from '../../hooks/useBillRepeat';
import { useBillRule } from '../../hooks/useBillRule';
import type { RecurringBill, RuleFields } from '../../lib/recurringBills';
import { RepeatFields } from '../recurring/RepeatFields';
import { RecurringBillsView } from '../recurring/RecurringBillsView';
import { RuleEditDialog, type OpenBill } from '../recurring/RuleEditDialog';
import { BillRuleNotice, typedFields } from '../recurring/BillRuleNotice';
import { RuleDeleteDialog } from '../recurring/RuleDeleteDialog';
import {
  AlertCircle,
  ArrowDownCircle,
  ArrowUpCircle,
  Calendar,
  CalendarCheck,
  CheckCircle,
  Clock,
  Copy,
  DollarSign,
  Plus,
  Search,
  Trash2,
  TrendingUp,
  X,
} from 'lucide-react';

interface MobileFinancialProps {
  type: 'PAYABLES' | 'RECEIVABLES';
}

type TimeRange = 'TODAY' | 'WEEK' | 'MONTH' | 'YEAR';

const money = (v: number) => `R$ ${v.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export const MobileFinancial: React.FC<MobileFinancialProps> = ({ type }) => {
  const {
    transactions,
    addTransaction,
    updateTransaction,
    deleteTransaction,
    splitTransactionPayment,
    payBoleto,
    categories,
    addNotification,
  } = useAppStore();
  const { canAccessView, activeStore } = useStore();
  const hideBoleto = useHideBoleto();
  const canOpenReports = canAccessView('REPORTS');

  const isPayable = type === 'PAYABLES';
  const [timeRange, setTimeRange] = useState<TimeRange>('MONTH');
  const [searchTerm, setSearchTerm] = useState('');
  const [filterStatus, setFilterStatus] = useState<string>('');
  const [filterCategory, setFilterCategory] = useState<string>('');
  const [showFilters, setShowFilters] = useState(false);

  const [showForm, setShowForm] = useState(false);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [formData, setFormData] = useState<Partial<Transaction>>({});
  // Formulário aberto por "Duplicar" (só boleto): nada é gravado antes de Salvar.
  const [isCopy, setIsCopy] = useState(false);
  // O lançamento como estava ao abrir o formulário: se o banco já mudou, a edição é recusada.
  const [opened, setOpened] = useState<Transaction>();
  const canBoletos = useBoletoAccess();
  const { isUploading, upload, finish } = useBoletoUploads(activeStore?.id, addNotification);

  const [showPaymentModal, setShowPaymentModal] = useState(false);
  const [openedTx, setSelectedTx] = useState<Transaction | null>(null);
  // Sempre a versão atual: se o boleto mudou em outro aparelho, o modal mostra o saldo novo e fecha se já foi pago.
  const selectedTx = openedTx && (transactions.find(t => t.id === openedTx.id) ?? null);
  const [paymentAmount, setPaymentAmount] = useState<number>(0);
  const [paymentMethod, setPaymentMethod] = useState('PIX');
  const [paymentNotes, setPaymentNotes] = useState('');
  const [paymentDate, setPaymentDate] = useState(formatISO(new Date()));
  // Pago ou excluído em outro aparelho: só esconder deixaria o modal voltar, com o texto antigo, se a conta reabrisse.
  const paymentGone = showPaymentModal && (!selectedTx || selectedTx.status === 'PAID');
  useEffect(() => {
    if (!paymentGone) return;
    setShowPaymentModal(false);
    setPaymentNotes('');
  }, [paymentGone]);
  const [isPaying, runPayment] = useSingleRun();
  const [isSaving, runSave, isSaveBusy] = useSingleRun();

  // Cadastro novo de despesa: só uma vez, conta fixa ou parcelada. A cópia é sempre uma conta só.
  const repeat = useBillRepeat(formData, false);
  const showRepeat = isPayable && !formData.id && !isCopy;
  const isRule = showRepeat && repeat.mode === 'RECURRING';
  const isInstallments = showRepeat && repeat.mode === 'INSTALLMENTS';
  const [showRecurring, setShowRecurring] = useState(false);
  const [ruleEdit, setRuleEdit] = useState<{ rule: RecurringBill; bill: OpenBill; initial: Partial<RuleFields> } | null>(null);
  const [ruleDelete, setRuleDelete] = useState<RecurringBill | null>(null);
  const billRule = useBillRule(showForm && isPayable ? formData.id : undefined, repeat.canRecur);
  useEffect(() => { setShowRecurring(false); }, [type]);

  const selectedMonth = new Date().getMonth();
  const selectedYear = new Date().getFullYear();

  const availableCategories = useMemo(() => {
    if (!isPayable) {
      return categories.filter(c => c.type === 'INCOME').map(c => ({ id: c.id, name: c.name }));
    }
    const sup = categories.filter(c => c.type === 'SUPPLIER').map(c => ({ id: c.id, name: c.name }));
    const exp = categories.filter(c => c.type === 'EXPENSE').map(c => ({ id: c.id, name: c.name }));
    return [...sup, ...exp].sort((a, b) => a.name.localeCompare(b.name));
  }, [categories, isPayable]);

  const filteredData = useMemo(() => {
    return transactions
      .filter(t => {
        if (isPayable) {
          if (t.type !== 'EXPENSE') return false;
          if (!hideBoleto && t.hasBoleto && t.status !== 'PAID') return false;
        } else {
          if (t.type !== 'INCOME') return false;
        }
        if (searchTerm && !t.description.toLowerCase().includes(searchTerm.toLowerCase())) return false;
        if (filterCategory && t.category !== filterCategory) return false;
        if (filterStatus && t.status !== filterStatus) return false;
        if (!utilsIsInRange(t.dueDate, timeRange, { customStart: '', customEnd: '', selectedMonth, selectedYear })) return false;
        return true;
      })
      .sort((a, b) => a.dueDate.localeCompare(b.dueDate));
  }, [transactions, isPayable, hideBoleto, searchTerm, filterCategory, filterStatus, timeRange, selectedMonth, selectedYear]);

  const totals = useMemo(() => ({
    total: filteredData.reduce((s, t) => s + t.amount, 0),
    paid: filteredData.filter(t => t.status === 'PAID').reduce((s, t) => s + t.amount, 0),
    pending: filteredData.filter(t => t.status === 'PENDING').reduce((s, t) => s + t.amount, 0),
    late: filteredData.filter(t => t.status === 'LATE').reduce((s, t) => s + t.amount, 0),
  }), [filteredData]);

  // Durante a gravação nenhum outro formulário abre: o fim dela o fecharia e perderia o que foi digitado.
  const openNewForm = (tx?: Transaction, mode?: RepeatMode) => {
    if (isSaveBusy()) return;
    repeat.reset(mode);
    setOpened(tx);
    const today = formatISO(new Date());
    if (tx) {
      setFormData({ ...tx });
    } else {
      setFormData({
        type: isPayable ? 'EXPENSE' : 'INCOME',
        status: isPayable ? 'PENDING' : 'PENDING',
        date: today,
        dueDate: today,
        category: '',
        amount: 0,
        description: '',
        accountType: 'VARIABLE',
      });
    }
    setIsCopy(false);
    setShowDeleteConfirm(false);
    setShowForm(true);
  };

  const openCopy = (tx: Transaction) => {
    if (isSaveBusy()) return;
    repeat.reset();
    setFormData(duplicateBoletoDraft(tx));
    setIsCopy(true);
    setShowDeleteConfirm(false);
    setShowForm(true);
  };

  // Durante a gravação não fecha: apagaria o anexo que o lançamento está gravando.
  const closeForm = () => { if (isSaveBusy()) return; finish(); setShowForm(false); };
  // Durante o pagamento também não: o fim dele fecharia o modal do próximo.
  const closePayment = () => { if (!isPaying) setShowPaymentModal(false); };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isUploading || isSaving) return;
    if (!formData.description?.trim() || !(Number(formData.amount) > 0)) {
      addNotification('Informe descrição e valor maior que zero.', 'error');
      return;
    }
    if (showRepeat) {
      const missing = repeat.problem();
      if (missing) return repeat.setError(missing);
    }
    if (isRule) {
      await runSave(async () => {
        if (!await repeat.saveRule()) return; // o motivo aparece no formulário, que fica aberto
        setShowForm(false);
        setShowRecurring(true);
      });
      return;
    }
    const todayStr = formatISO(new Date());
    const tx: Transaction = {
      // Mantém os campos que este formulário não mostra (anexo, forma de pagamento, fornecedor, parcelas).
      ...formData,
      // O mesmo id em toda tentativa: repetir sem resposta não cria outra conta.
      id: formData.id || repeat.draftId.current,
      description: formData.description.trim(),
      amount: Number(formData.amount),
      type: isPayable ? 'EXPENSE' : 'INCOME',
      category: formData.category || 'Geral',
      date: formData.date || todayStr,
      dueDate: formData.dueDate || todayStr,
      status: (formData.status as Transaction['status']) || 'PENDING',
      hasBoleto: formData.hasBoleto || false,
      accountType: formData.accountType || 'VARIABLE',
      ...(isInstallments ? repeat.fields() : {}),
    };
    await runSave(async () => {
      if (formData.id) {
        const saved = await updateTransaction(tx, opened);
        finish(tx.attachmentUrl);
        if (!saved) return; // a store já avisou; o formulário fica aberto
        addNotification('Lançamento atualizado!', 'success');
      } else {
        const saved = await addTransaction(tx);
        finish(tx.attachmentUrl);
        if (!saved) return; // a store já avisou; o formulário fica aberto
        // Parceladas: a store já disse quantas parcelas criou.
        if (!isInstallments) addNotification(isCopy
          ? `Cópia salva com vencimento em ${formatDisplayDate(tx.dueDate)}.${hideBoleto ? '' : ' Ela está na tela Boletos.'}`
          : 'Lançamento adicionado!', 'success');
      }
      finish(tx.attachmentUrl);
      setShowDeleteConfirm(false);
      setShowForm(false);
    });
  };

  const openPayment = (tx: Transaction) => {
    setSelectedTx(tx);
    setPaymentAmount(tx.amount);
    setPaymentMethod(tx.paymentMethod || 'PIX');
    setPaymentDate(formatISO(new Date()));
    setPaymentNotes('');
    setShowPaymentModal(true);
  };

  const handleConfirmPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedTx || isPaying) return;
    if (!(paymentAmount > 0) || paymentAmount > selectedTx.amount) {
      addNotification('Informe um valor maior que zero e até o valor em aberto.', 'error');
      return;
    }
    await runPayment(async () => {
      if (isPayableBoleto(selectedTx)) {
        // A data é sempre a de hoje, gravada pela store. Se não gravou, o modal continua aberto.
        if (!await payBoleto(selectedTx.id, paymentAmount, paymentMethod, paymentNotes)) return;
      } else {
        if (!await splitTransactionPayment(selectedTx.id, paymentAmount, paymentMethod, paymentNotes, paymentDate)) return;
      }
      setShowPaymentModal(false);
      setSelectedTx(null);
    });
  };

  const handleDelete = () => {
    if (!formData.id || isSaveBusy()) return;
    deleteTransaction(formData.id);
    addNotification('Lançamento excluído.', 'info');
    setShowDeleteConfirm(false);
    finish();
    setShowForm(false);
  };

  // Fecha o formulário da conta e leva o que já foi digitado para a mudança das próximas.
  const openRuleEdit = () => {
    if (!billRule || billRule === 'error' || !formData.id || isSaveBusy()) return;
    setRuleEdit({ rule: billRule.rule, bill: { transactionId: formData.id, month: billRule.month.month }, initial: typedFields(formData, opened) });
    closeForm();
  };
  const openRuleDelete = () => {
    if (!billRule || billRule === 'error' || isSaveBusy()) return;
    setRuleDelete(billRule.rule);
    closeForm();
  };

  const statusBadge = (status: string) => {
    if (status === 'PAID') {
      return <span className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">{isPayable ? 'Pago' : 'Recebido'}</span>;
    }
    if (status === 'LATE') {
      return <span className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-rose-500/15 text-rose-300 border border-rose-500/30">Atrasado</span>;
    }
    return <span className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-amber-500/15 text-amber-300 border border-amber-500/30">Pendente</span>;
  };

  const formTitle = formData.id ? 'Editar Lançamento' : !isCopy ? 'Novo Lançamento' : hideBoleto ? 'Duplicar Conta a Pagar' : 'Duplicar Boleto';

  const inputClass =
    'w-full min-h-[44px] px-3.5 py-2.5 rounded-xl bg-[#0B0F19] border border-white/10 text-sm text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-rose-500/50';

  const categoryNames = availableCategories.map(c => c.name);
  if (showRecurring) {
    return (
      <RecurringBillsView
        mobile
        categories={categoryNames}
        allowBoleto={!hideBoleto}
        onBack={() => setShowRecurring(false)}
        onNew={() => { setShowRecurring(false); openNewForm(undefined, 'RECURRING'); }}
      />
    );
  }

  return (
    <div className="space-y-4" data-testid="mobile-financial">
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0">
          <h2 className="text-lg font-bold text-white flex items-center gap-2">
            {isPayable ? <ArrowDownCircle size={20} className="text-rose-400 shrink-0" /> : <ArrowUpCircle size={20} className="text-emerald-400 shrink-0" />}
            <span className="truncate">{isPayable ? 'Contas a Pagar' : 'Contas a Receber'}</span>
          </h2>
          <p className="text-xs text-slate-400">Baixa rápida e lançamentos do período</p>
        </div>
        <button
          type="button"
          onClick={() => openNewForm()}
          className="min-h-[44px] min-w-[44px] px-4 rounded-xl bg-gradient-to-r from-red-900 via-wine-900 to-rose-900 text-white text-sm font-bold flex items-center gap-1.5 shrink-0 shadow-md"
        >
          <Plus size={18} aria-hidden="true" />
          <span>{isPayable ? 'Nova Despesa' : 'Nova Receita'}</span>
        </button>
      </div>

      {isPayable && repeat.canRecur && (
        <button type="button" onClick={() => setShowRecurring(true)} className="w-full min-h-[44px] px-4 rounded-xl border border-white/15 text-slate-100 text-sm font-bold flex items-center justify-center gap-1.5">
          <CalendarCheck size={18} aria-hidden="true" /> Contas fixas
        </button>
      )}

      {/* Resumo compacto 2x2 */}
      <div className="grid grid-cols-2 gap-2.5">
        <div className="p-3 rounded-2xl bg-[#111827] border border-white/10">
          <p className="text-[11px] uppercase tracking-wider text-slate-400 font-semibold flex items-center gap-1">
            <DollarSign size={12} /> Total
          </p>
          <p className="text-base font-bold text-white tabular-nums mt-1">{money(totals.total)}</p>
        </div>
        <div className="p-3 rounded-2xl bg-[#111827] border border-emerald-500/20">
          <p className="text-[11px] uppercase tracking-wider text-emerald-400 font-semibold flex items-center gap-1">
            <CheckCircle size={12} /> {isPayable ? 'Pago' : 'Recebido'}
          </p>
          <p className="text-base font-bold text-emerald-300 tabular-nums mt-1">{money(totals.paid)}</p>
        </div>
        <div className="p-3 rounded-2xl bg-[#111827] border border-amber-500/20">
          <p className="text-[11px] uppercase tracking-wider text-amber-400 font-semibold flex items-center gap-1">
            <Clock size={12} /> A Vencer
          </p>
          <p className="text-base font-bold text-amber-300 tabular-nums mt-1">{money(totals.pending)}</p>
        </div>
        <div className="p-3 rounded-2xl bg-[#111827] border border-rose-500/20">
          <p className="text-[11px] uppercase tracking-wider text-rose-400 font-semibold flex items-center gap-1">
            <AlertCircle size={12} /> Em Atraso
          </p>
          <p className="text-base font-bold text-rose-300 tabular-nums mt-1">{money(totals.late)}</p>
        </div>
      </div>

      {/* Período + Busca + Filtros */}
      <div className="flex flex-wrap items-center gap-1.5 pb-0.5">
        {([
          ['TODAY', 'Hoje'],
          ['WEEK', 'Semana'],
          ['MONTH', 'Mês'],
          ['YEAR', 'Ano'],
        ] as [TimeRange, string][]).map(([key, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => setTimeRange(key)}
            className={`min-h-[44px] min-w-[44px] px-3.5 rounded-xl text-xs font-bold whitespace-nowrap border transition-colors ${
              timeRange === key
                ? 'bg-rose-900/70 border-rose-500/40 text-white'
                : 'bg-[#111827] border-white/10 text-slate-300'
            }`}
          >
            {label}
          </button>
        ))}
        <button
          type="button"
          onClick={() => setShowFilters(f => !f)}
          className="min-h-[44px] min-w-[44px] px-3.5 rounded-xl text-xs font-bold whitespace-nowrap bg-[#111827] border border-white/10 text-slate-200 ml-auto"
        >
          Filtros
        </button>
      </div>

      <div className="relative">
        <Search size={18} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" />
        <input
          type="search"
          value={searchTerm}
          onChange={e => setSearchTerm(e.target.value)}
          placeholder="Buscar por descrição..."
          aria-label="Buscar por descrição"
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

      {showFilters && (
        <div className="p-3 rounded-2xl bg-[#111827] border border-white/10 grid grid-cols-1 gap-2.5">
          <select
            aria-label="Filtrar por status"
            value={filterStatus}
            onChange={e => setFilterStatus(e.target.value)}
            className={inputClass}
          >
            <option value="">Todos os status</option>
            <option value="PENDING">Pendente</option>
            <option value="LATE">Atrasado</option>
            <option value="PAID">{isPayable ? 'Pago' : 'Recebido'}</option>
          </select>
          <select
            aria-label="Filtrar por categoria"
            value={filterCategory}
            onChange={e => setFilterCategory(e.target.value)}
            className={inputClass}
          >
            <option value="">Todas as categorias</option>
            {availableCategories.map(c => (
              <option key={c.id} value={c.name}>{c.name}</option>
            ))}
          </select>
        </div>
      )}

      {canOpenReports && (
        <div className="p-3 rounded-xl bg-[#111827]/70 border border-white/10 flex items-center justify-between gap-2 text-xs text-slate-300">
          <span className="flex items-center gap-1.5"><TrendingUp size={14} className="text-rose-400" /> Resumo completo disponível em Relatórios.</span>
        </div>
      )}

      {/* Lista de lançamentos */}
      {filteredData.length === 0 ? (
        <div className="p-6 rounded-2xl bg-[#111827]/80 border border-white/10 text-center space-y-2">
          <p className="font-semibold text-white text-sm">Nenhum lançamento encontrado</p>
          <p className="text-xs text-slate-400">Ajuste o período ou crie um novo lançamento.</p>
        </div>
      ) : (
        <ul className="space-y-2.5">
          {filteredData.map(tx => (
            <li key={tx.id} className="rounded-2xl bg-[#111827]/90 border border-white/10 p-3.5 space-y-2.5">
              <div className="flex items-start justify-between gap-2">
                <button
                  type="button"
                  onClick={() => openNewForm(tx)}
                  className="flex-1 min-w-0 min-h-[44px] text-left space-y-1"
                >
                  <p className="font-bold text-white text-sm truncate">{tx.description}</p>
                  <p className="text-xs text-slate-400 flex items-center gap-2 flex-wrap">
                    <span>{tx.category || 'Geral'}</span>
                    <span className="flex items-center gap-1 tabular-nums">
                      <Calendar size={12} /> {formatDisplayDate(tx.dueDate)}
                    </span>
                  </p>
                </button>
                <div className="text-right shrink-0 space-y-1">
                  <p className="font-bold text-white text-sm tabular-nums">{money(tx.amount)}</p>
                  {statusBadge(tx.status)}
                </div>
              </div>

              {tx.status === 'PAID' && tx.paymentNotes && (
                <p className="text-xs text-slate-300 truncate">{paymentNotesLabel(tx)}: {tx.paymentNotes}</p>
              )}

              {(tx.status !== 'PAID' || isPayableBoleto(tx)) && (
              <div className="flex gap-2">
              {tx.status !== 'PAID' && (
                <button
                  type="button"
                  onClick={() => openPayment(tx)}
                  className="flex-1 min-h-[44px] rounded-xl bg-emerald-600/20 border border-emerald-500/30 text-emerald-300 text-sm font-bold flex items-center justify-center gap-1.5"
                >
                  <CheckCircle size={16} />
                  <span>{isPayable ? 'Dar Baixa (Pagar)' : 'Dar Baixa (Receber)'}</span>
                </button>
              )}
              {isPayableBoleto(tx) && (
                <button
                  type="button"
                  onClick={() => openCopy(tx)}
                  aria-label={`Duplicar ${tx.description}`}
                  className="flex-1 min-h-[44px] rounded-xl border border-white/15 text-slate-200 text-sm font-bold flex items-center justify-center gap-1.5"
                >
                  <Copy size={16} aria-hidden="true" />
                  <span>Duplicar</span>
                </button>
              )}
              </div>
              )}
            </li>
          ))}
        </ul>
      )}

      {/* Modal Novo / Editar Lançamento */}
      {showForm && (
        <div
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-end justify-center"
          onClick={closeForm}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label={formTitle}
            onClick={e => e.stopPropagation()}
            className="w-full max-w-md max-h-[90vh] overflow-y-auto bg-[#182234] border-t border-white/10 rounded-t-3xl p-5 space-y-4 text-slate-100"
          >
            <div className="flex items-center justify-between pb-2 border-b border-white/10">
              <h3 className="font-bold text-base text-white">{formTitle}</h3>
              <button
                type="button"
                onClick={closeForm}
                aria-label="Fechar"
                className="min-w-[44px] min-h-[44px] rounded-full bg-slate-800 flex items-center justify-center text-slate-300 hover:text-white"
              >
                <X size={18} />
              </button>
            </div>

            <form onSubmit={handleSave} className="space-y-3">
              <BillRuleNotice link={billRule} mobile disabled={isSaving || isUploading} onChangeNext={openRuleEdit} onDeleteFuture={openRuleDelete} />
              <label className="block text-xs text-slate-300 space-y-1">
                <span>Descrição *</span>
                <input
                  type="text"
                  value={formData.description || ''}
                  onChange={e => setFormData({ ...formData, description: e.target.value })}
                  className={inputClass}
                  autoFocus
                />
              </label>

              <label className="block text-xs text-slate-300 space-y-1">
                <span>Valor (R$) *</span>
                <input
                  type="number"
                  step="0.01"
                  min="0.01"
                  value={formData.amount || ''}
                  onChange={e => setFormData({ ...formData, amount: parseFloat(e.target.value) || 0 })}
                  className={inputClass}
                />
              </label>

              <label className="block text-xs text-slate-300 space-y-1">
                <span>Categoria</span>
                <select
                  value={formData.category || ''}
                  onChange={e => setFormData({ ...formData, category: e.target.value })}
                  className={inputClass}
                >
                  <option value="">Geral</option>
                  {availableCategories.map(c => (
                    <option key={c.id} value={c.name}>{c.name}</option>
                  ))}
                </select>
              </label>

              {!isRule && <label className="block text-xs text-slate-300 space-y-1">
                <span>{isInstallments ? 'Vencimento da 1ª parcela' : 'Vencimento'}</span>
                <input
                  type="date"
                  value={formData.dueDate ? formData.dueDate.slice(0, 10) : ''}
                  onChange={e => setFormData({ ...formData, dueDate: e.target.value })}
                  className={inputClass}
                />
              </label>}
              {showRepeat && <RepeatFields repeat={repeat} mobile disabled={isSaving} />}

              {isCopy && !hideBoleto && (
                <BoletoAttachmentField
                  attachment={formData.attachmentUrl}
                  canAccess={canBoletos}
                  isUploading={isUploading}
                  isSaving={isSaving}
                  onFile={file => upload(file, path => setFormData(prev => ({ ...prev, attachmentUrl: path })))}
                  onRemove={() => setFormData(prev => ({ ...prev, attachmentUrl: undefined }))}
                  onError={m => addNotification(m, 'error')}
                />
              )}

              {formData.id && opened?.status === 'PAID' && opened.paymentNotes && (
                <div className="text-xs text-slate-300 space-y-1">
                  <p>{paymentNotesLabel(opened)}</p>
                  <p className="text-sm text-white whitespace-pre-wrap break-words">{opened.paymentNotes}</p>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-white/10">
                {formData.id && (
                  <button
                    type="button"
                    onClick={() => setShowDeleteConfirm(true)}
                    disabled={isSaving}
                    className="disabled:opacity-50 min-h-[44px] min-w-[44px] px-4 rounded-xl bg-rose-500/15 border border-rose-500/30 text-rose-300 text-sm font-bold flex items-center gap-1.5"
                  >
                    <Trash2 size={16} /> Excluir
                  </button>
                )}
                <div className="flex gap-2 ml-auto">
                  <button
                    type="button"
                    onClick={closeForm}
                    className="min-h-[44px] min-w-[44px] px-4 rounded-xl border border-white/15 text-slate-200 text-sm font-semibold"
                  >
                    Cancelar
                  </button>
                  <button
                    type="submit"
                    disabled={isUploading || isSaving}
                    className="min-h-[44px] min-w-[44px] px-4 rounded-xl disabled:opacity-60 bg-gradient-to-r from-red-900 via-wine-900 to-rose-900 text-white text-sm font-bold"
                  >
                    Salvar
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal Baixa */}
      {showPaymentModal && selectedTx && selectedTx.status !== 'PAID' && (
        <div
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-end justify-center"
          onClick={closePayment}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label={isPayable ? 'Registrar Pagamento' : 'Registrar Recebimento'}
            onClick={e => e.stopPropagation()}
            className="w-full max-w-md max-h-[90vh] overflow-y-auto bg-[#182234] border-t border-white/10 rounded-t-3xl p-5 space-y-4 text-slate-100"
          >
            <div className="flex items-center justify-between pb-2 border-b border-white/10">
              <h3 className="font-bold text-base text-white">{isPayable ? 'Registrar Pagamento' : 'Registrar Recebimento'}</h3>
              <button
                type="button"
                onClick={closePayment}
                disabled={isPaying}
                aria-label="Fechar"
                className="disabled:opacity-60 min-w-[44px] min-h-[44px] rounded-full bg-slate-800 flex items-center justify-center text-slate-300"
              >
                <X size={18} />
              </button>
            </div>
            <p className="text-sm text-slate-300">{selectedTx.description}</p>
            <form onSubmit={handleConfirmPayment} className="space-y-3">
              <label className="block text-xs text-slate-300 space-y-1">
                <span>Valor (R$)</span>
                <input
                  type="number"
                  step="0.01"
                  max={selectedTx.amount}
                  value={paymentAmount}
                  onChange={e => setPaymentAmount(Math.min(parseFloat(e.target.value) || 0, selectedTx.amount))}
                  className={inputClass}
                />
              </label>
              <label className="block text-xs text-slate-300 space-y-1">
                <span>Forma</span>
                <select value={paymentMethod} onChange={e => setPaymentMethod(e.target.value)} className={inputClass}>
                  <option value="PIX">PIX</option>
                  <option value="DINHEIRO">Dinheiro</option>
                  <option value="CARTAO">Cartão</option>
                  <option value="BOLETO">Boleto</option>
                  <option value="TRANSFERENCIA">Transferência</option>
                </select>
              </label>
              {isPayableBoleto(selectedTx) ? (
                <p className="text-sm text-slate-300" data-testid="payment-date-today">Data do pagamento: <strong className="text-white">hoje, {formatDisplayDate(formatISO(new Date()))}</strong></p>
              ) : (
                <label className="block text-xs text-slate-300 space-y-1">
                  <span>Data</span>
                  <input
                    type="date"
                    value={paymentDate.slice(0, 10)}
                    onChange={e => setPaymentDate(e.target.value)}
                    className={inputClass}
                  />
                </label>
              )}
              <label className="block text-xs text-slate-300 space-y-1">
                <span>Observações</span>
                <input type="text" value={paymentNotes} onChange={e => setPaymentNotes(e.target.value)} maxLength={PAYMENT_NOTES_MAX} placeholder="Ex: Pago via app" className={inputClass} />
              </label>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={closePayment}
                  disabled={isPaying}
                  className="disabled:opacity-60 min-h-[44px] min-w-[44px] px-4 rounded-xl border border-white/15 text-slate-200 text-sm font-semibold"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={isPaying}
                  className="min-h-[44px] min-w-[44px] px-4 rounded-xl disabled:opacity-60 bg-emerald-600 text-white text-sm font-bold"
                >
                  Confirmar Baixa
                </button>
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
            <p className="text-sm text-slate-300">Excluir <strong>{formData.description}</strong>?</p>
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
                onClick={handleDelete}
                disabled={isSaving}
                className="disabled:opacity-50 min-h-[44px] min-w-[44px] px-4 rounded-xl bg-rose-600 text-white text-sm font-bold"
              >
                Excluir
              </button>
            </div>
          </div>
        </div>
      )}
      {ruleEdit && <RuleEditDialog {...ruleEdit} mobile categories={categoryNames} allowBoleto={!hideBoleto} onDone={() => setRuleEdit(null)} />}
      {ruleDelete && <RuleDeleteDialog rule={ruleDelete} mobile onDone={() => setRuleDelete(null)} />}
    </div>
  );
};
