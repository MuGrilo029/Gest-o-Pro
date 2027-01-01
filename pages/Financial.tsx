
import React, { useState, useMemo, useEffect } from 'react';
import { useAppStore } from '../store';
import { supabase } from '../lib/supabase';
import { Card, Button, Input, Select, SearchableSelect, Table, Badge, Modal, EmptyState } from '../components/UI';
import { useStore } from '../contexts/StoreContext';
import { useHideBoleto } from '../hooks/useHideBoleto';
import { useBoletoAccess } from '../hooks/useBoletoAccess';
import { AttachmentLink } from '../components/AttachmentLink';
import { useBoletoUploads } from '../hooks/useBoletoUploads';
import { useSingleRun } from '../hooks/useSingleRun';
import { BOLETO_ACCEPT } from '../lib/boletoStorage';
import { Plus, CheckCircle, Trash2, Filter, X, Calendar, DollarSign, AlertCircle, Clock, TrendingUp, Sparkles, CalendarCheck, Search, BellRing, PieChart, FileText, Receipt, ArrowUpDown, ArrowUp, ArrowDown, Eye, Copy } from 'lucide-react';
import { parseISO, formatISO, formatDisplayDate, getUUID, isInRange as utilsIsInRange } from '../lib/utils';
import { Transaction, Sale } from '../types';
import { SaleSummaryModal } from '../components/SaleSummaryModal';
import { PAYMENT_NOTES_MAX, duplicateBoletoDraft, isPayableBoleto, paymentNotesLabel } from '../lib/boletoActions';
import { enderecoParaImpressao } from '../lib/receiptAddress';
import { dueWithinDays, monthLabel, monthOf, todayInBrazil, yearOf } from '../lib/recurringDates';
import type { RecurringBill, RuleFields } from '../lib/recurringBills';
import { useBillRepeat, type RepeatMode } from '../hooks/useBillRepeat';
import { useBillRule } from '../hooks/useBillRule';
import { RepeatFields } from '../components/recurring/RepeatFields';
import { RecurringBillsView } from '../components/recurring/RecurringBillsView';
import { RuleEditDialog, type OpenBill } from '../components/recurring/RuleEditDialog';
import { BillRuleNotice, typedFields } from '../components/recurring/BillRuleNotice';
import { RuleDeleteDialog } from '../components/recurring/RuleDeleteDialog';

const isBoleto = (t?: Partial<Transaction> | null): boolean => !!t && isPayableBoleto(t as Transaction);

export const Financial: React.FC<{ type: 'PAYABLES' | 'RECEIVABLES' | 'BOLETOS' }> = ({ type }) => {
  const { transactions, addTransaction, updateTransaction, deleteTransaction, splitTransactionPayment, payBoleto, categories, categoryGroups, addCategory, addCategoryGroup, navigateTo, addNotification, setEditingSaleId } = useAppStore();
  const [showForm, setShowForm] = useState(false);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [isSaving, runSave, isSaveBusy] = useSingleRun();
  // Formulário aberto por "Duplicar": nada é gravado antes de Salvar.
  const [isCopy, setIsCopy] = useState(false);
  // Visão "Contas fixas" no lugar da lista, e a mudança de "esta e as próximas".
  const [showRecurring, setShowRecurring] = useState(false);
  const [ruleEdit, setRuleEdit] = useState<{ rule: RecurringBill; bill: OpenBill; initial: Partial<RuleFields> } | null>(null);
  const [ruleDelete, setRuleDelete] = useState<RecurringBill | null>(null);
  // O lançamento como estava ao abrir o formulário: se o banco já mudou, a edição é recusada.
  const [opened, setOpened] = useState<Transaction>();
  const [isPaying, runPayment] = useSingleRun();
  const [showPaymentModal, setShowPaymentModal] = useState(false);
  const [openedTransaction, setSelectedTransaction] = useState<Transaction | null>(null);
  // Sempre a versão atual: se o boleto mudou em outro aparelho, o modal mostra o saldo novo e fecha se já foi pago.
  const selectedTransaction = openedTransaction && (transactions.find(t => t.id === openedTransaction.id) ?? null);
  const [paymentAmount, setPaymentAmount] = useState<number>(0);
  const [paymentMethod, setPaymentMethod] = useState('PIX');
  const [paymentDate, setPaymentDate] = useState(formatISO(new Date()));
  const [paymentNotes, setPaymentNotes] = useState('');
  // Pago ou excluído em outro aparelho: só esconder deixaria o modal voltar, com o texto antigo, se a conta reabrisse.
  const paymentGone = showPaymentModal && (!selectedTransaction || selectedTransaction.status === 'PAID');
  useEffect(() => {
    if (!paymentGone) return;
    setShowPaymentModal(false);
    setPaymentNotes('');
  }, [paymentGone]);
  const [printingReceipt, setPrintingReceipt] = useState<{ transaction: Transaction; sale?: Sale | null } | null>(null);
  const [viewingSale, setViewingSale] = useState<Sale | null>(null);

  const findSaleForTransaction = (t: Transaction): Sale | null => {
    if (t.saleId) {
      const found = sales.find(s => s.id === t.saleId);
      if (found) return found;
    }
    if (t.description) {
      const match = t.description.match(/Venda #([a-fA-F0-9]+)/);
      if (match && match[1]) {
        const prefix = match[1].toLowerCase();
        const found = sales.find(s => s.id.toLowerCase().startsWith(prefix));
        if (found) return found;
      }
    }
    return null;
  };
  const [showCategoryForm, setShowCategoryForm] = useState(false);
  const [newCategoryName, setNewCategoryName] = useState('');
  const [newGroupId, setNewGroupId] = useState('');
  const [showGroupForm, setShowGroupForm] = useState(false);
  const [newGroupName, setNewGroupName] = useState('');
  const [isSavingCategory, setIsSavingCategory] = useState(false);

  // Estado para controlar a visibilidade do filtro
  const [isFilterExpanded, setIsFilterExpanded] = useState(false);
  // Celular: período recolhível e duas seções (Resumo | Lançamentos). No desktop tudo aparece junto.
  const [showPeriod, setShowPeriod] = useState(false);
  const [mobileSection, setMobileSection] = useState<'SUMMARY' | 'LIST'>('LIST');

  // Date Filter State
  type TimeRange = 'TODAY' | 'WEEK' | 'MONTH' | 'YEAR' | 'CUSTOM';
  const [timeRange, setTimeRange] = useState<TimeRange>('MONTH');
  const [customStart, setCustomStart] = useState('');
  const [customEnd, setCustomEnd] = useState('');
  const [selectedMonth, setSelectedMonth] = useState(new Date().getMonth());
  const [selectedYear, setSelectedYear] = useState(new Date().getFullYear());

  // Estados dos Filtros e Ordenação
  const [searchTerm, setSearchTerm] = useState('');
  const [filterCategory, setFilterCategory] = useState('');
  const [filterStatus, setFilterStatus] = useState(''); // Status Filter
  const [filterAccountType, setFilterAccountType] = useState<'ALL' | 'FIXED' | 'VARIABLE'>('ALL');

  type SortField = 'description' | 'category' | 'paymentMethod' | 'dueDate' | 'amount' | 'status';
  type SortOrder = 'asc' | 'desc';

  const [sortField, setSortField] = useState<SortField>('dueDate');
  const [sortOrder, setSortOrder] = useState<SortOrder>('asc');

  const handleSort = (field: SortField) => {
    if (sortField === field) {
      setSortOrder(prev => (prev === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortField(field);
      setSortOrder('asc');
    }
  };

  const isInRange = (dateString: string) => {
    return utilsIsInRange(dateString, timeRange, {
      customStart,
      customEnd,
      selectedMonth,
      selectedYear
    });
  };

  // Logic identifying the view
  const isPayable = type === 'PAYABLES';
  const isBoletoView = type === 'BOLETOS';
  const hideBoleto = useHideBoleto();
  // O botão "Relatórios" só aparece para quem abre a tela (no Início, Relatórios não faz parte do plano).
  const canOpenReports = useStore().canAccessView('REPORTS');
  const activeStoreId = useStore().activeStore?.id;
  const canBoletos = useBoletoAccess();
  // Arquivos enviados com o formulário aberto: os que não forem salvos são apagados.
  const { isUploading, upload, finish } = useBoletoUploads(activeStoreId, addNotification);
  const isReceivable = type === 'RECEIVABLES';

  const [formData, setFormData] = useState<Partial<Transaction>>({});
  // Boleto pago ou cópia abertos em Contas a Pagar também mostram o anexo.
  const showAttachment = isBoletoView || (isBoleto(formData) && !hideBoleto);
  // Boleto em aberto só vira pago pelo botão de pagar, que grava a data de hoje.
  const isOpenBoleto = isBoleto(formData) && !!formData.id && transactions.find(t => t.id === formData.id)?.status !== 'PAID';

  // Cadastro novo de conta a pagar ou boleto: só uma vez, conta fixa ou parcelada. A cópia é sempre uma conta só.
  const repeat = useBillRepeat(formData, isBoletoView);
  const showRepeat = !isReceivable && !formData.id && !isCopy;
  const isRule = showRepeat && repeat.mode === 'RECURRING';
  const isInstallments = showRepeat && repeat.mode === 'INSTALLMENTS';
  const billRule = useBillRule(showForm && !isReceivable ? formData.id : undefined, repeat.canRecur);
  useEffect(() => { setShowRecurring(false); }, [type]);

  // Contar filtros ativos para mostrar badge
  const activeFiltersCount = [filterCategory, filterStatus, filterAccountType !== 'ALL'].filter(Boolean).length;

  // --- HELPER: VERIFICAR URGÊNCIA (7 DIAS) ---
  const checkUrgency = (dateStr: string, status: string) => {
    if (status !== 'PENDING' || isReceivable) return { isUrgent: false, days: 0 };

    const today = new Date();
    today.setHours(0, 0, 0, 0);

    // Adiciona T00:00:00 para garantir parse correto no fuso local/UTC basico
    const due = new Date(dateStr.includes('T') ? dateStr : `${dateStr}T00:00:00`);
    due.setHours(0, 0, 0, 0);

    const diffTime = due.getTime() - today.getTime();
    const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));

    // Urgente se for hoje (0) até daqui a 7 dias. Atrasado (negativo) é tratado como 'LATE' pelo status, mas podemos destacar aqui também se quisermos.
    // Aqui focamos no "Vai vencer"
    const isUrgent = diffDays >= 0 && diffDays <= 7;

    return { isUrgent, days: diffDays };
  };

  // --- FILTRAGEM AVANÇADA ---
  const filteredData = useMemo(() => {
    return transactions.filter(t => {
      // 0. Filtro de Tipo de Conta (Fixo/Variável)
      if (filterAccountType !== 'ALL') {
        const type = t.accountType || 'VARIABLE';
        if (filterAccountType === 'FIXED' && type !== 'FIXED') return false;
        if (filterAccountType === 'VARIABLE' && type === 'FIXED') return false;
      }
      // 1. Filtro de Tipo (Aba)
      if (isBoletoView) {
        if (!t.hasBoleto || t.type !== 'EXPENSE') return false;
      } else if (isPayable) {
        if (t.type !== 'EXPENSE') return false;
        // Boletos em aberto ficam na tela Boletos; sem ela (Início) aparecem aqui para não sumirem.
        if (!hideBoleto && t.hasBoleto && t.status !== 'PAID') return false; // Show paid boletos in Accounts Payable
      } else {
        // Receivables
        if (t.type !== 'INCOME') return false;
      }

      // 2. Filtro de Texto (Busca por Descrição)
      if (searchTerm && !t.description.toLowerCase().includes(searchTerm.toLowerCase())) return false;

      // 3. Filtro de Categoria
      if (filterCategory && t.category !== filterCategory) return false;

      // 4. Filtro de Status
      if (filterStatus) {
        if (filterStatus === 'UPCOMING') {
          // "A Vencer (7 dias)": de hoje até daqui a 7 dias, mesmo que o mês vire no meio
          if (t.status !== 'PENDING' || !dueWithinDays(t.dueDate, 7)) return false;
        } else if (t.status !== filterStatus) {
          return false;
        }
      }

      // 5. Filtro de Data
      if (filterStatus !== 'UPCOMING' && !isInRange(t.dueDate)) return false;

      return true;
    });
  }, [transactions, isPayable, isBoletoView, searchTerm, filterCategory, filterStatus, timeRange, selectedMonth, selectedYear, customStart, customEnd, filterAccountType, hideBoleto]);

  // Data ordenada por coluna
  const sortedData = useMemo(() => {
    return [...filteredData].sort((a, b) => {
      let aVal: any;
      let bVal: any;

      if (sortField === 'description') {
        aVal = a.description?.toLowerCase() || '';
        bVal = b.description?.toLowerCase() || '';
      } else if (sortField === 'category') {
        aVal = a.category?.toLowerCase() || '';
        bVal = b.category?.toLowerCase() || '';
      } else if (sortField === 'paymentMethod') {
        aVal = a.paymentMethod?.toLowerCase() || '';
        bVal = b.paymentMethod?.toLowerCase() || '';
      } else if (sortField === 'dueDate') {
        aVal = new Date(a.dueDate.includes('T') ? a.dueDate : `${a.dueDate}T00:00:00`).getTime() || 0;
        bVal = new Date(b.dueDate.includes('T') ? b.dueDate : `${b.dueDate}T00:00:00`).getTime() || 0;
      } else if (sortField === 'amount') {
        aVal = a.amount || 0;
        bVal = b.amount || 0;
      } else if (sortField === 'status') {
        aVal = a.status || '';
        bVal = b.status || '';
      }

      if (aVal < bVal) return sortOrder === 'asc' ? -1 : 1;
      if (aVal > bVal) return sortOrder === 'asc' ? 1 : -1;
      return 0;
    });
  }, [filteredData, sortField, sortOrder]);

  const renderHeader = (label: string, field: SortField) => {
    const isActive = sortField === field;
    return (
      <div
        onClick={() => handleSort(field)}
        className="flex items-center gap-1.5 cursor-pointer select-none hover:text-wine-900 dark:hover:text-white transition-colors"
      >
        <span>{label}</span>
        {isActive ? (
          sortOrder === 'asc' ? <ArrowUp size={14} className="text-wine-700 dark:text-wine-300" /> : <ArrowDown size={14} className="text-wine-700 dark:text-wine-300" />
        ) : (
          <ArrowUpDown size={12} className="opacity-40 hover:opacity-100" />
        )}
      </div>
    );
  };

  // Filtrar categorias com base na tela
  // Mescla Fornecedores e Categorias de Despesa para Boletos e Contas a Pagar
  // Se for Receber -> INCOME das Categorias
  const availableCategories = useMemo(() => {
    if (isReceivable) {
      return categories.filter(c => c.type === 'INCOME').map(c => ({ id: c.id, name: c.name, type: 'Receita' }));
    }
    
    const supplierCats = categories.filter(c => c.type === 'SUPPLIER').map(c => ({ id: c.id, name: c.name, type: 'Fornecedor' }));
    const expenseCats = categories.filter(c => c.type === 'EXPENSE').map(c => ({ id: c.id, name: c.name, type: 'Despesa' }));
    
    return [...supplierCats, ...expenseCats].sort((a, b) => a.name.localeCompare(b.name));
  }, [categories, isReceivable]);

  // --- CÁLCULOS DE TOTAIS (Baseados nos dados filtrados) ---
  const totals = useMemo(() => {
    return {
      total: filteredData.reduce((acc, t) => acc + t.amount, 0),
      paid: filteredData.filter(t => t.status === 'PAID').reduce((acc, t) => acc + t.amount, 0),
      // A Vencer = pendente não vencido; Em Atraso = pendente vencido (status LATE). Sem sobreposição.
      pending: filteredData.filter(t => t.status === 'PENDING').reduce((acc, t) => acc + t.amount, 0),
      late: filteredData.filter(t => t.status === 'LATE').reduce((acc, t) => acc + t.amount, 0),
    };
  }, [filteredData]);

  // --- CONTAS FIXAS TOTAL ---
  // No filtro "Ano", o custo é de um mês só: o atual, ou dezembro dos outros anos.
  const fixedMonth = selectedYear === yearOf(todayInBrazil()) ? monthOf(todayInBrazil()) : `${selectedYear}-12-01`;
  const fixedExpensesTotal = useMemo(() => {
    if (!isPayable) return 0;
    const fixed = filteredData.filter(t => t.accountType === 'FIXED');
    return (timeRange === 'YEAR' ? fixed.filter(t => monthOf(t.dueDate) === fixedMonth) : fixed)
      .reduce((acc, t) => acc + t.amount, 0);
  }, [filteredData, isPayable, timeRange, fixedMonth]);

  // --- CONTAGEM DE URGÊNCIAS PARA O BANNER ---
  const urgentCount = useMemo(() => {
    if (isReceivable) return 0;
    return filteredData.filter(t => checkUrgency(t.dueDate, t.status).isUrgent).length;
  }, [filteredData, isReceivable]);

  // --- INTELIGÊNCIA DE BOLETOS (Melhor Data e IA) ---
  const boletoInsights = useMemo(() => {
    if (!isBoletoView) return null;

    // 1. Melhor Data de Compra (Lógica: Fugir do dia com maior volume de pagamentos)
    const expensesByDay: Record<number, number> = {};
    // Só os próximos 30 dias: as contas fixas do ano inteiro caem no mesmo dia e decidiriam sozinhas.
    const pendingExpenses = transactions.filter(t => t.type === 'EXPENSE' && t.status === 'PENDING' && dueWithinDays(t.dueDate, 30));

    pendingExpenses.forEach(t => {
      const day = Number(t.dueDate.slice(8, 10));
      expensesByDay[day] = (expensesByDay[day] || 0) + t.amount;
    });

    let heaviestDay = 1;
    let maxVal = 0;
    Object.entries(expensesByDay).forEach(([day, val]) => {
      if (val > maxVal) { maxVal = val; heaviestDay = Number(day); }
    });

    // Sugere 15 dias após o dia mais pesado (ciclo de cartão/fluxo)
    let bestDay = heaviestDay + 15;
    if (bestDay > 30) bestDay = bestDay - 30;
    if (bestDay <= 0) bestDay = 1;

    // 2. Dica da IA
    let aiTip = {
      title: "Fluxo sob Controle",
      text: "Seus pagamentos estão em dia. Aproveite para negociar descontos em antecipações.",
      color: "bg-emerald-100 text-emerald-800 border-emerald-200"
    };

    // Atrasos de todo o histórico deste tipo (não só do mês filtrado)
    const lateAllCount = transactions.filter(t => t.type === (isPayable ? 'EXPENSE' : 'INCOME') && t.status === 'LATE').reduce((acc, t) => acc + t.amount, 0);
    if (lateAllCount > 0 || totals.late > 0) {
      aiTip = {
        title: "Atenção aos Juros",
        text: `Você possui R$ ${Math.max(lateAllCount, totals.late).toLocaleString('pt-BR')} em atraso. Priorize estes pagamentos para estancar perdas com multas.`,
        color: "bg-red-100 text-red-800 border-red-200"
      };
    } else if (totals.pending > (totals.paid * 2) && totals.paid > 0) {
      aiTip = {
        title: "Alerta de Acúmulo",
        text: "O valor a vencer é o dobro do que já foi pago. Verifique sua previsão de recebimentos para não faltar caixa.",
        color: "bg-amber-100 text-amber-800 border-amber-200"
      };
    }

    return { bestDay, aiTip };
  }, [transactions, isBoletoView, totals]);

  // --- CRUD HANDLERS ---
  // Durante a gravação nenhum outro formulário abre: o fim dela o fecharia e perderia o que foi digitado.
  const handleOpenModal = (transaction?: Transaction, mode?: RepeatMode) => {
    if (isSaveBusy()) return;
    repeat.reset(mode);
    setOpened(transaction);
    if (transaction) {
      setFormData({ ...transaction });
    } else {
      const today = formatISO(new Date());
      setFormData({
        type: isPayable ? 'EXPENSE' : 'INCOME',
        status: isPayable ? 'PAID' : 'PENDING',
        date: today,
        dueDate: today,
        category: '',
        amount: 0,
        description: '',
        accountType: 'VARIABLE'
      });
    }
    setIsCopy(false);
    setShowForm(true);
  };

  const handleDuplicate = (t: Transaction) => {
    if (isSaveBusy()) return;
    repeat.reset();
    setFormData(duplicateBoletoDraft(t));
    setIsCopy(true);
    setShowForm(true);
  };

  // Durante a gravação não fecha: apagaria o anexo que o lançamento está gravando.
  const closeForm = () => { if (isSaveBusy()) return; finish(); setShowForm(false); };
  // Durante o pagamento também não: o fim dele fecharia o modal do próximo boleto.
  const closePayment = () => { if (!isPaying) setShowPaymentModal(false); };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSaving || isUploading || !formData.description || !formData.amount) return;
    if (showRepeat) {
      const missing = repeat.problem();
      if (missing) return repeat.setError(missing);
    }

    await runSave(async () => {
      if (isRule) {
        if (!await repeat.saveRule()) return; // o motivo aparece no formulário, que fica aberto
        finish(); // conta fixa não leva anexo
        setShowForm(false);
        setShowRecurring(true);
        return;
      }
      const todayStr = formatISO(new Date());
      const transactionData: Partial<Transaction> = {
        ...formData,
        // O mesmo id em toda tentativa: repetir sem resposta não cria outra conta.
        id: formData.id || repeat.draftId.current,
        description: formData.description!,
        amount: Number(formData.amount),
        type: 'EXPENSE',
        category: formData.category || 'Geral',
        date: formData.date || todayStr,
        dueDate: formData.dueDate || todayStr,
        status: isCopy ? 'PENDING' : (formData.status as any) || (isPayable ? 'PAID' : 'PENDING'),
        hasBoleto: isBoletoView ? true : (formData.hasBoleto || false),
        accountType: formData.accountType || 'VARIABLE',
        ...(isInstallments ? repeat.fields() : {})
      };

      if (!isBoletoView) {
        transactionData.type = isPayable ? 'EXPENSE' : 'INCOME';
      }

      if (formData.id) {
        const saved = await updateTransaction(transactionData as Transaction, opened);
        finish(transactionData.attachmentUrl);
        if (!saved) return; // a store já avisou; o formulário fica aberto
        addNotification('Lançamento atualizado com sucesso!', 'success');
      } else {
        const saved = await addTransaction(transactionData as Transaction);
        // Depois da tentativa o anexo não é mais descartável: sem resposta do banco, o lançamento pode ter sido gravado com ele.
        finish(transactionData.attachmentUrl);
        if (!saved) return; // a store já avisou; o formulário fica aberto
        // Parceladas: a store já disse quantas parcelas criou.
        if (!isInstallments) addNotification(isCopy
          ? `Cópia salva com vencimento em ${formatDisplayDate(transactionData.dueDate!)}.${isPayable && !hideBoleto ? ' Ela está na tela Boletos.' : ''}`
          : 'Novo lançamento adicionado!', 'success');
      }
      finish(transactionData.attachmentUrl);
      setShowDeleteConfirm(false);
      setShowForm(false);
    });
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

  const { sales, companySettings, customers } = useAppStore();

  const handlePrintReceipt = (transaction: Transaction, sale?: Sale) => {
    setPrintingReceipt({ transaction, sale: sale ?? findSaleForTransaction(transaction) });
    setTimeout(() => window.print(), 100);
  };

  const handleConfirmDelete = () => {
    if (formData.id && !isSaveBusy()) {
      deleteTransaction(formData.id);
      addNotification('Lançamento excluído.', 'info');
      setShowDeleteConfirm(false);
      finish();
      setShowForm(false);
    }
  };

  const clearFilters = () => {
    setFilterCategory('');
    setFilterStatus('');
    setSearchTerm('');
    setFilterAccountType('ALL');
  };

  const getStatusBadge = (status: string) => {
    switch (status) {
      case 'PAID': return <Badge color="green">{isPayable || isBoletoView ? 'Pago' : 'Recebido'}</Badge>;
      case 'PENDING': return <Badge color="yellow">Pendente</Badge>;
      case 'LATE': return <Badge color="red">Atrasado</Badge>;
      default: return <Badge color="gray">{status}</Badge>;
    }
  };

  // Bucket privado: grava o caminho (na pasta da loja ativa), nunca um endereço público.
  const handleFileUpload = (file: File) =>
    upload(file, path => setFormData(prev => ({ ...prev, attachmentUrl: path })));

  useEffect(() => {
    // Só cola arquivo quem pode anexar, e nunca durante outro envio ou a gravação.
    if (!showForm || !showAttachment || !canBoletos || isRule || isUploading || isSaving) return;

    const handlePaste = async (e: ClipboardEvent) => {
      const items = e.clipboardData?.items;
      if (!items) return;

      for (let i = 0; i < items.length; i++) {
        if (items[i].type.indexOf('image') !== -1 || items[i].type === 'application/pdf') {
          const file = items[i].getAsFile();
          if (file) {
            e.preventDefault();
            await handleFileUpload(file);
            break;
          }
        }
      }
    };

    window.addEventListener('paste', handlePaste as EventListener);
    return () => window.removeEventListener('paste', handlePaste as EventListener);
  }, [showForm, showAttachment, canBoletos, isRule, isUploading, isSaving, activeStoreId]);



  const categoryNames = availableCategories.map(c => c.name);
  if (showRecurring) {
    return (
      <div className="animate-fade-in pb-10">
        <RecurringBillsView
          categories={categoryNames}
          allowBoleto={!hideBoleto}
          onBack={() => setShowRecurring(false)}
          onNew={() => { setShowRecurring(false); handleOpenModal(undefined, 'RECURRING'); }}
        />
      </div>
    );
  }

  return (
    <div className="space-y-6 animate-fade-in pb-10">
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 bg-white dark:bg-slate-800 p-4 rounded-2xl border border-wine-100 dark:border-slate-700 shadow-sm">
        <div className="flex items-center gap-3">
          <div className="p-2 bg-wine-50 dark:bg-wine-900/40 rounded-xl text-wine-ink dark:text-wine-400">
            <TrendingUp size={24} />
          </div>
          <div>
            <h2 className="text-2xl font-bold text-wine-900 dark:text-white leading-tight">
              {isBoletoView ? 'Boletos' : (isPayable ? 'Contas a Pagar' : 'Contas a Receber')}
            </h2>
            <p className="text-xs text-wine-ink dark:text-wine-500 font-medium">Gestão de fluxo e lançamentos</p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {/* Date Filters Group */}
          <button
            type="button"
            onClick={() => setShowPeriod(v => !v)}
            aria-expanded={showPeriod}
            className="lg:hidden h-9 px-3 rounded-lg border border-wine-200 dark:border-slate-600 text-xs font-bold text-wine-700 dark:text-wine-100 flex items-center gap-2"
          >
            <Filter size={14} /> Período {showPeriod ? '▲' : '▼'}
          </button>
          <div className={`${showPeriod ? 'flex' : 'hidden'} lg:flex flex-wrap items-center gap-2 bg-wine-50/50 dark:bg-slate-900/50 p-1.5 rounded-xl border border-wine-100 dark:border-slate-700`}>
            <div className="flex bg-white dark:bg-slate-800 p-0.5 rounded-lg border border-wine-100/50 dark:border-slate-700/50">
              {[
                { id: 'TODAY', label: 'Hoje' },
                { id: 'WEEK', label: '7 Dias' },
                { id: 'MONTH', label: 'Mês' },
                { id: 'YEAR', label: 'Ano' },
                { id: 'CUSTOM', label: 'Personalizado' }
              ].map((opt) => (
                <button
                  key={opt.id}
                  onClick={() => setTimeRange(opt.id as TimeRange)}
                  className={`px-3 py-1.5 rounded-md text-[10px] font-black uppercase transition-all ${timeRange === opt.id
                    ? 'bg-wine-900 text-white shadow-sm'
                    : 'text-wine-ink dark:text-wine-400 hover:bg-wine-50 dark:hover:bg-slate-700'
                    }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-2">
              {timeRange === 'MONTH' && (
                <select
                  value={selectedMonth}
                  onChange={(e) => setSelectedMonth(Number(e.target.value))}
                  className="bg-white dark:bg-slate-800 border border-wine-100/50 dark:border-slate-700/50 rounded-lg px-2 py-1.5 text-[10px] font-bold text-wine-800 dark:text-wine-200 outline-none"
                >
                  {['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'].map((m, i) => (
                    <option key={i} value={i}>{m}</option>
                  ))}
                </select>
              )}

              {(timeRange === 'MONTH' || timeRange === 'YEAR') && (
                <select
                  value={selectedYear}
                  onChange={(e) => setSelectedYear(Number(e.target.value))}
                  className="bg-white dark:bg-slate-800 border border-wine-100/50 dark:border-slate-700/50 rounded-lg px-2 py-1.5 text-[10px] font-bold text-wine-800 dark:text-wine-200 outline-none"
                >
                  {[new Date().getFullYear() - 1, new Date().getFullYear(), new Date().getFullYear() + 1].map(y => (
                    <option key={y} value={y}>{y}</option>
                  ))}
                </select>
              )}

              {timeRange === 'CUSTOM' && (
                <div className="flex items-center gap-1">
                  <input
                    type="date"
                    value={customStart}
                    onChange={(e) => setCustomStart(e.target.value)}
                    className="bg-white dark:bg-slate-800 border border-wine-100/50 dark:border-slate-700/50 rounded-lg px-2 py-1.5 text-[10px] font-bold text-wine-800 dark:text-wine-200 outline-none"
                  />
                  <span className="text-wine-ink dark:text-wine-300">-</span>
                  <input
                    type="date"
                    value={customEnd}
                    onChange={(e) => setCustomEnd(e.target.value)}
                    className="bg-white dark:bg-slate-800 border border-wine-100/50 dark:border-slate-700/50 rounded-lg px-2 py-1.5 text-[10px] font-bold text-wine-800 dark:text-wine-200 outline-none"
                  />
                </div>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2">
            {isPayable && canOpenReports && (
              <Button variant="secondary" onClick={() => {
                localStorage.setItem('REPORTS_DEFAULT_TAB', 'EXPENSES');
                navigateTo('REPORTS');
              }} className="h-9 px-3">
                <PieChart size={16} /> <span className="hidden sm:inline ml-1">Relatórios</span>
              </Button>
            )}
            {!isReceivable && repeat.canRecur && (
              <Button variant="secondary" onClick={() => setShowRecurring(true)} className="h-9 px-3">
                <CalendarCheck size={16} /> <span className="ml-1">Contas fixas</span>
              </Button>
            )}
            <Button onClick={() => handleOpenModal()} className="h-9 px-3">
              <Plus size={16} /> <span className="hidden sm:inline ml-1">Novo Lançamento</span>
            </Button>
          </div>
        </div>
      </div>

      {/* ALERT BANNER (VENCIMENTO PRÓXIMO) */}
      {!isReceivable && urgentCount > 0 && (
        <div className="bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-900/40 rounded-lg p-4 flex items-center gap-4 shadow-sm animate-scale-in">
          <div className="p-2 bg-amber-100 dark:bg-amber-900/40 rounded-full text-amber-700 dark:text-amber-400">
            <BellRing size={24} className="animate-pulse" />
          </div>
          <div>
            <h4 className="font-bold text-amber-800 dark:text-amber-200">Atenção! Vencimentos Próximos</h4>
            <p className="text-sm text-amber-700 dark:text-amber-300">
              Você tem <span className="font-bold">{urgentCount} contas</span> vencendo nos próximos 7 dias. Verifique a lista abaixo.
            </p>
          </div>
        </div>
      )}

      {/* Seções (só no celular) */}
      <div className="lg:hidden grid grid-cols-2 gap-1 bg-wine-50 dark:bg-slate-700 p-1 rounded-xl" role="tablist">
        {([['LIST', 'Lançamentos'], ['SUMMARY', 'Resumo']] as const).map(([id, label]) => (
          <button key={id} role="tab" aria-selected={mobileSection === id} onClick={() => setMobileSection(id)}
            className={`py-2 rounded-lg text-xs font-bold ${mobileSection === id ? 'bg-wine-900 text-white shadow' : 'text-wine-ink dark:text-wine-100'}`}>{label}</button>
        ))}
      </div>

      {/* SUMMARY CARDS */}
      <div className={`${mobileSection === 'SUMMARY' ? '' : 'hidden'} lg:block space-y-6`}>
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
        {/* TOTAL GERAL */}
        <Card className="border-l-4 border-l-wine-600">
          <div className="flex justify-between items-start">
            <div>
              <p className="text-xs font-bold text-wine-ink dark:text-wine-300 uppercase">Total Filtrado</p>
              <h3 className="text-xl font-bold text-wine-900 dark:text-white mt-1">
                R$ {totals.total.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}
              </h3>
            </div>
            <div className="p-2 bg-wine-50 dark:bg-wine-900/30 rounded text-wine-ink dark:text-wine-200">
              <DollarSign size={18} />
            </div>
          </div>
        </Card>

        {/* PAGO / RECEBIDO */}
        <Card className="border-l-4 border-l-emerald-500">
          <div className="flex justify-between items-start">
            <div>
              <p className="text-xs font-bold text-emerald-700 dark:text-emerald-400 uppercase">{isPayable || isBoletoView ? 'Total Pago' : 'Total Recebido'}</p>
              <h3 className="text-xl font-bold text-emerald-700 dark:text-emerald-300 mt-1">
                R$ {totals.paid.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}
              </h3>
            </div>
            <div className="p-2 bg-emerald-50 dark:bg-emerald-900/30 rounded text-emerald-700 dark:text-emerald-300">
              <CheckCircle size={18} />
            </div>
          </div>
        </Card>

        {/* PENDENTE */}
        <Card className="border-l-4 border-l-amber-500">
          <div className="flex justify-between items-start">
            <div>
              <p className="text-xs font-bold text-amber-700 dark:text-amber-400 uppercase">A Vencer (Pendente)</p>
              <h3 className="text-xl font-bold text-amber-700 dark:text-amber-300 mt-1">
                R$ {totals.pending.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}
              </h3>
            </div>
            <div className="p-2 bg-amber-50 dark:bg-amber-900/30 rounded text-amber-700 dark:text-amber-300">
              <Clock size={18} />
            </div>
          </div>
        </Card>

        {/* ATRASADO */}
        <Card className="border-l-4 border-l-red-500">
          <div className="flex justify-between items-start">
            <div>
              <p className="text-xs font-bold text-red-600 dark:text-red-400 uppercase">Em Atraso</p>
              <h3 className="text-xl font-bold text-red-700 dark:text-red-300 mt-1">
                R$ {totals.late.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}
              </h3>
            </div>
            <div className="p-2 bg-red-50 dark:bg-red-900/30 rounded text-red-700 dark:text-red-300">
              <AlertCircle size={18} />
            </div>
          </div>
        </Card>
      </div>

      {/* PAINEL CONTAS FIXAS (Apenas Payables e se Filtro FIXO estiver ativo ou usuário quiser ver resumo) */}
      {isPayable && (filterAccountType === 'FIXED' || fixedExpensesTotal > 0) && (
        <div className="bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl p-4 animate-scale-in">
          <div className="flex items-center justify-between mb-2">
            <div className="flex items-center gap-2 text-wine-900 dark:text-wine-100">
              <div className="p-2 bg-white dark:bg-slate-800 rounded-lg shadow-sm">
                <CalendarCheck size={20} className="text-wine-600 dark:text-wine-400" />
              </div>
              <div>
                <h3 className="font-bold text-lg">Custo Fixo Mensal</h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">{timeRange === 'YEAR' ? `Total de contas fixas em ${monthLabel(fixedMonth)}` : 'Total de contas fixas no período'}</p>
              </div>
            </div>
            <div className="text-right">
              <h2 className="text-2xl font-bold text-wine-900 dark:text-white">
                R$ {fixedExpensesTotal.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}
              </h2>
            </div>
          </div>
        </div>
      )}

      {/* PAINEL INTELIGENTE (Somente Boletos) */}
      {isBoletoView && boletoInsights && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 animate-scale-in">
          {/* Dica de Melhor Data */}
          <div className="bg-gradient-to-r from-wine-800 to-wine-900 rounded-xl p-4 text-white shadow-lg flex items-center justify-between border border-wine-700">
            <div>
              <div className="flex items-center gap-2 mb-1 text-wine-200">
                <CalendarCheck size={18} />
                <span className="text-xs font-bold uppercase tracking-wider">Sugestão de Compra</span>
              </div>
              <h4 className="font-bold text-lg">Melhor dia: {boletoInsights.bestDay}</h4>
              <p className="text-xs text-wine-100 opacity-80 mt-1">Baseado nos seus picos de vencimento.</p>
            </div>
            <div className="h-10 w-10 bg-white/10 rounded-full flex items-center justify-center backdrop-blur-sm">
              <TrendingUp size={20} className="text-emerald-300" />
            </div>
          </div>

          {/* IA Insights */}
          <div className={`rounded-xl p-4 shadow-sm border flex items-start gap-3 ${boletoInsights.aiTip.color} dark:bg-slate-800 dark:border-slate-700 dark:text-slate-200`}>
            <div className="mt-1">
              <Sparkles size={20} />
            </div>
            <div>
              <h4 className="font-bold text-sm mb-1">Dica IA: {boletoInsights.aiTip.title}</h4>
              <p className="text-xs opacity-90 leading-relaxed">
                {boletoInsights.aiTip.text}
              </p>
            </div>
          </div>
        </div>
      )}

      </div>

      {/* CONTROLE DE FILTROS & TABELA */}
      <div className={`${mobileSection === 'LIST' ? '' : 'hidden'} lg:block space-y-4`}>
        {/* Barra de Ferramentas / Busca e Filtro */}
        <div className="flex flex-col md:flex-row justify-between items-center gap-4">
          {/* Barra de Pesquisa */}
          <div className="relative w-full md:w-96">
            <Search className="absolute left-3 top-2.5 text-wine-400 dark:text-slate-400" size={18} />
            <input
              type="text"
              placeholder="Pesquisar na descrição..."
              className="w-full pl-10 pr-4 py-2 border border-wine-200 dark:border-slate-600 rounded-lg outline-none focus:ring-2 focus:ring-wine-500 bg-white dark:bg-slate-800 text-wine-900 dark:text-white placeholder-wine-400 dark:placeholder-slate-400 transition-all shadow-sm"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
            />
          </div>

          {/* QUICK STATUS FILTERS (Middle Bar) */}
          <div className="flex-1 flex justify-center">
            <div className="flex bg-white dark:bg-slate-800 p-1 rounded-xl border border-wine-100 dark:border-slate-700 shadow-sm overflow-x-auto">
              <button
                onClick={() => setFilterStatus(filterStatus === 'PENDING' ? '' : 'PENDING')}
                className={`px-4 py-2 rounded-lg text-xs font-bold transition-all flex items-center gap-2 whitespace-nowrap ${filterStatus === 'PENDING' ? 'bg-amber-100 text-amber-800 border-amber-200 shadow-sm' : 'text-slate-500 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700'}`}
              >
                <div className={`w-2 h-2 rounded-full ${filterStatus === 'PENDING' ? 'bg-amber-500' : 'bg-amber-400'}`} />
                Pendentes
              </button>

              <button
                onClick={() => setFilterStatus(filterStatus === 'UPCOMING' ? '' : 'UPCOMING')}
                className={`px-4 py-2 rounded-lg text-xs font-bold transition-all flex items-center gap-2 whitespace-nowrap ${filterStatus === 'UPCOMING' ? 'bg-blue-100 text-blue-800 border-blue-200 shadow-sm' : 'text-slate-500 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700'}`}
              >
                <div className={`w-2 h-2 rounded-full ${filterStatus === 'UPCOMING' ? 'bg-blue-500' : 'bg-blue-400'}`} />
                A Vencer (7 dias)
              </button>

              <button
                onClick={() => setFilterStatus(filterStatus === 'LATE' ? '' : 'LATE')}
                className={`px-4 py-2 rounded-lg text-xs font-bold transition-all flex items-center gap-2 whitespace-nowrap ${filterStatus === 'LATE' ? 'bg-red-100 text-red-800 border-red-200 shadow-sm' : 'text-slate-500 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700'}`}
              >
                <div className={`w-2 h-2 rounded-full ${filterStatus === 'LATE' ? 'bg-red-500' : 'bg-red-400'}`} />
                Atrasados
              </button>

              <div className="w-px h-6 bg-slate-200 dark:bg-slate-700 mx-1 self-center" />

              <button
                onClick={() => setFilterStatus(filterStatus === 'PAID' ? '' : 'PAID')}
                className={`px-4 py-2 rounded-lg text-xs font-bold transition-all flex items-center gap-2 whitespace-nowrap ${filterStatus === 'PAID' ? 'bg-emerald-100 text-emerald-800 border-emerald-200 shadow-sm' : 'text-slate-500 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700'}`}
              >
                <div className={`w-2 h-2 rounded-full ${filterStatus === 'PAID' ? 'bg-emerald-500' : 'bg-emerald-400'}`} />
                Pagos
              </button>
            </div>
          </div>

          {/* Botão Toggle de Filtros Avançados */}
          <button
            onClick={() => setIsFilterExpanded(!isFilterExpanded)}
            className={`flex items-center gap-2 px-4 py-2 rounded-lg border transition-all text-sm font-medium whitespace-nowrap w-full md:w-auto justify-center
               ${isFilterExpanded
                ? 'bg-wine-100 border-wine-200 text-wine-800 dark:bg-slate-700 dark:border-slate-600 dark:text-white'
                : 'bg-white border-wine-100 text-wine-ink hover:bg-wine-50 dark:bg-slate-800 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-700'
              }`}
          >
            <Filter size={16} />
            Filtros Avançados
            {activeFiltersCount > 0 && (
              <span className="ml-1 bg-wine-solid text-white text-[10px] font-bold px-1.5 py-0.5 rounded-full">
                {activeFiltersCount}
              </span>
            )}
          </button>
        </div>

        {/* Painel de Filtros (Expansível) */}
        {isFilterExpanded && (
          <div className="bg-white dark:bg-slate-800 p-4 rounded-xl border border-wine-100 dark:border-slate-700 shadow-sm animate-fade-in-down">
            <div className="grid grid-cols-1 md:grid-cols-4 gap-4 items-end">
              <SearchableSelect
                label="Categoria / Fornecedor"
                value={filterCategory}
                onChange={val => setFilterCategory(val)}
                className="bg-white dark:bg-slate-900 h-[42px]"
                options={[
                  { value: '', label: 'Todos' },
                  ...availableCategories.map(c => ({ value: c.name, label: `${c.name} (${c.type})` }))
                ]}
              />

              <Select
                label="Status"
                value={filterStatus}
                onChange={e => setFilterStatus(e.target.value)}
                className="bg-white dark:bg-slate-900"
              >
                <option value="">Todos os Status</option>
                <option value="PENDING">Pendente</option>
                <option value="PAID">{isPayable || isBoletoView ? 'Pago' : 'Recebido'}</option>
                <option value="LATE">Atrasado</option>
              </Select>

              {isPayable && (
                <Select
                  label="Tipo de Conta"
                  value={filterAccountType}
                  onChange={e => setFilterAccountType(e.target.value as any)}
                  className="bg-white dark:bg-slate-900"
                >
                  <option value="ALL">Todas</option>
                  <option value="FIXED">Fixas (Recorrentes)</option>
                  <option value="VARIABLE">Variáveis</option>
                </Select>
              )}

              <Button
                variant="secondary"
                onClick={clearFilters}
                disabled={activeFiltersCount === 0 && !searchTerm}
                className="h-[42px]" // Alinhamento visual com inputs
              >
                <X size={16} /> Limpar
              </Button>
            </div>
          </div>
        )}

        {/* TABLE */}
        <Card>
          <Table headers={[
            renderHeader('Descrição', 'description'),
            renderHeader('Categoria', 'category'),
            renderHeader('Forma Pgto.', 'paymentMethod'),
            renderHeader('Vencimento', 'dueDate'),
            renderHeader('Valor', 'amount'),
            renderHeader('Status', 'status'),
            'Ações'
          ]}>
            {sortedData.map(t => {
              const urgency = checkUrgency(t.dueDate, t.status);

              return (
                <tr
                  key={t.id}
                  className={`hover:bg-wine-50 dark:hover:bg-slate-700/50 transition-colors cursor-pointer group ${urgency.isUrgent ? 'bg-amber-50/50 dark:bg-amber-900/10' : ''}`}
                  onClick={() => handleOpenModal(t)}
                >
                  <td className="py-3 px-4 font-medium text-wine-900 dark:text-wine-100">
                    {t.description}
                    {t.status === 'PAID' && t.paymentNotes && (
                      <p className="max-w-xs truncate text-xs font-normal text-wine-ink dark:text-slate-400">{paymentNotesLabel(t)}: {t.paymentNotes}</p>
                    )}
                  </td>
                  <td className="py-3 px-4 text-wine-ink dark:text-slate-400">{t.category}</td>
                  <td className="py-3 px-4 font-bold text-wine-700 dark:text-wine-300">
                    {t.paymentMethod || '-'}
                  </td>
                  <td className="py-3 px-4 text-wine-700 dark:text-wine-200">
                    <div className="flex flex-col">
                      <span>{formatDisplayDate(t.dueDate)}</span>
                      {urgency.isUrgent && (
                        <span className="flex items-center gap-1 text-[10px] font-bold text-amber-700 dark:text-amber-400 animate-pulse">
                          <AlertCircle size={10} />
                          {urgency.days === 0 ? 'Vence Hoje!' : `Vence em ${urgency.days} dias`}
                        </span>
                      )}
                    </div>
                  </td>
                  <td className="py-3 px-4 font-mono font-bold text-wine-800 dark:text-wine-100">
                    R$ {t.amount.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}
                  </td>
                  <td className="py-3 px-4">{getStatusBadge(t.status)}</td>
                  <td className="py-3 px-4 flex gap-2">
                    {t.status !== 'PAID' && (
                      <button
                        title="Adicionar Pagamento"
                        onClick={(e) => {
                          e.stopPropagation();
                          setSelectedTransaction(t);
                          setPaymentAmount(t.amount);
                          setPaymentDate(formatISO(new Date()));
                          setPaymentNotes('');
                          setShowPaymentModal(true);
                        }}
                        className="p-1 text-wine-ink hover:bg-wine-50 dark:text-wine-400 dark:hover:bg-wine-900/30 rounded"
                      >
                        <Plus size={18} />
                      </button>
                    )}
                    {(t.status === 'PENDING' || (isBoleto(t) && t.status === 'LATE')) && (
                      <button
                        title="Marcar como concluído"
                        disabled={isPaying}
                        onClick={(e) => {
                          e.stopPropagation();
                          if (isBoleto(t)) runPayment(() => payBoleto(t.id, t.amount, t.paymentMethod || 'BOLETO'));
                          else runPayment(() => updateTransaction({ ...t, status: 'PAID' }, t));
                        }}
                        className="p-1 text-emerald-700 hover:bg-emerald-50 dark:text-emerald-400 dark:hover:bg-emerald-900/30 rounded"
                      >
                        <CheckCircle size={18} />
                      </button>
                    )}

                    {isBoleto(t) && (
                      <button
                        title="Duplicar"
                        aria-label={`Duplicar ${t.description}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          handleDuplicate(t);
                        }}
                        className="p-1 text-wine-ink hover:bg-wine-50 dark:text-wine-400 dark:hover:bg-wine-900/30 rounded"
                      >
                        <Copy size={18} />
                      </button>
                    )}

                    {(() => {
                      const saleAssociated = findSaleForTransaction(t);
                      if (!saleAssociated) return null;
                      return (
                        <button
                          title="Resumo da Venda"
                          onClick={(e) => {
                            e.stopPropagation();
                            setViewingSale(saleAssociated);
                          }}
                          className="p-1 text-wine-ink hover:bg-wine-50 dark:text-wine-400 dark:hover:bg-wine-900/30 rounded"
                        >
                          <Eye size={18} />
                        </button>
                      );
                    })()}

                    {t.saleId && t.status === 'PAID' && (
                      <button
                        title="Imprimir Recibo"
                        onClick={(e) => {
                          e.stopPropagation();
                          handlePrintReceipt(t);
                        }}
                        className="p-1 text-wine-ink hover:bg-wine-50 dark:text-wine-400 dark:hover:bg-wine-900/30 rounded"
                      >
                        <Receipt size={18} />
                      </button>
                    )}

                    {t.attachmentUrl && (
                      <AttachmentLink
                        attachment={t.attachmentUrl}
                        canAccess={canBoletos}
                        title={hideBoleto ? 'Ver Anexo' : 'Ver Boleto/Anexo'}
                        onError={m => addNotification(m, 'error')}
                        className="p-1 text-blue-600 hover:bg-blue-50 dark:text-blue-400 dark:hover:bg-blue-900/30 rounded flex items-center justify-center"
                      >
                        <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M14.5 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7.5L14.5 2z" /><polyline points="14 2 14 8 20 8" /></svg>
                      </AttachmentLink>
                    )}
                  </td>
                </tr>
              );
            })}
            {filteredData.length === 0 && (
              <tr>
                <td colSpan={6}>
                  {searchTerm || filterCategory || filterStatus || filterAccountType !== 'ALL' ? (
                    <EmptyState
                      title="Nada encontrado com esses filtros"
                      description="Tire os filtros para ver tudo do período escolhido."
                      actionLabel="Limpar filtros"
                      onAction={() => { setSearchTerm(''); setFilterCategory(''); setFilterStatus(''); setFilterAccountType('ALL'); }}
                    />
                  ) : (
                    <EmptyState
                      title={isBoletoView ? 'Nenhum boleto neste período' : isPayable ? 'Nenhuma conta a pagar neste período' : 'Nenhuma conta a receber neste período'}
                      description="Escolha outro período no topo da tela ou adicione um lançamento."
                      actionLabel="Adicionar lançamento"
                      onAction={() => handleOpenModal()}
                    />
                  )}
                </td>
              </tr>
            )}
          </Table>
        </Card>
      </div>

      {/* MODAL RESUMO DA VENDA */}
      <SaleSummaryModal
        isOpen={!!viewingSale}
        sale={viewingSale}
        onClose={() => setViewingSale(null)}
        transactions={transactions}
        onPrintReceipt={(sale, trans) => handlePrintReceipt(trans, sale)}
        onEditSale={(sale) => {
          setEditingSaleId(sale.id);
          navigateTo('SALES');
        }}
      />

      {/* MODAL PAGAMENTO PARCIAL */}
      <Modal
        isOpen={showPaymentModal && !!selectedTransaction && selectedTransaction.status !== 'PAID'}
        onClose={closePayment}
        title="Registrar Pagamento"
      >
        <div className="space-y-4">
          <div className="bg-wine-50 dark:bg-wine-900/20 p-4 rounded-lg border border-wine-100 dark:border-wine-800">
            <p className="text-xs text-wine-ink dark:text-wine-400 font-bold uppercase mb-1">Conta: {selectedTransaction?.description}</p>
            <div className="flex justify-between items-center">
              <span className="text-sm text-wine-800 dark:text-wine-200">Valor em Aberto:</span>
              <span className="text-xl font-bold text-wine-900 dark:text-white">
                R$ {(selectedTransaction ? selectedTransaction.amount : 0).toLocaleString('pt-BR', { minimumFractionDigits: 2 })}
              </span>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <Input
              label="Valor do Pagamento (R$) *"
              type="number"
              value={paymentAmount}
              onChange={e => {
                const val = Number(e.target.value);
                const max = selectedTransaction ? selectedTransaction.amount : 0;
                setPaymentAmount(Math.min(val, max));
              }}
              max={selectedTransaction ? selectedTransaction.amount : 0}
            />

            <Select
              label="Forma de Pagamento"
              value={paymentMethod}
              onChange={e => setPaymentMethod(e.target.value)}
            >
              <option value="PIX">PIX</option>
              <option value="DINHEIRO">Dinheiro</option>
              <option value="CARTAO_CREDITO">Cartão de Crédito</option>
              <option value="CARTAO_DEBITO">Cartão de Débito</option>
              <option value="TRANSFERENCIA">Transferência</option>
            </Select>

            {isBoleto(selectedTransaction) ? (
              <div className="flex flex-col gap-1 w-full">
                <span className="text-xs font-semibold text-wine-ink dark:text-wine-300 uppercase tracking-wider">Data do Pagamento</span>
                <p data-testid="payment-date-today" className="py-2 text-wine-900 dark:text-white">Hoje, {formatDisplayDate(formatISO(new Date()))}</p>
              </div>
            ) : (
              <Input
                label="Data do Pagamento"
                type="date"
                value={paymentDate}
                onChange={e => setPaymentDate(e.target.value)}
              />
            )}

            <Input
              label="Observações"
              placeholder="Ex: Pago via app"
              maxLength={PAYMENT_NOTES_MAX}
              value={paymentNotes}
              onChange={e => setPaymentNotes(e.target.value)}
            />
          </div>

          <div className="flex gap-3 mt-6">
            <Button variant="secondary" className="flex-1" disabled={isPaying} onClick={closePayment}>
              Cancelar
            </Button>
            <Button
              className="flex-1"
              disabled={paymentAmount <= 0 || isPaying}
              onClick={() => runPayment(async () => {
                if (!selectedTransaction || paymentAmount <= 0) return;
                if (isBoleto(selectedTransaction)) {
                  // Se não gravou, o modal continua aberto para tentar de novo.
                  if (!await payBoleto(selectedTransaction.id, paymentAmount, paymentMethod, paymentNotes)) return;
                } else {
                  if (!await splitTransactionPayment(
                    selectedTransaction.id,
                    paymentAmount,
                    paymentMethod,
                    paymentNotes,
                    paymentDate
                  )) return;
                }
                setShowPaymentModal(false);
                setPaymentAmount(0);
                setPaymentNotes('');
              })}
            >
              Confirmar Pagamento
            </Button>
          </div>
        </div>
      </Modal>

      {/* MODAL FORM */}
      <Modal
        isOpen={showForm}
        onClose={closeForm}
        title={formData.id ? "Editar Lançamento" : isCopy ? (hideBoleto ? "Duplicar Conta a Pagar" : "Duplicar Boleto") : (isBoletoView ? "Novo Boleto" : (isPayable ? "Nova Conta a Pagar" : "Nova Conta a Receber"))}
      >
        <form onSubmit={handleSubmit} className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <Input
            label="Descrição *"
            placeholder="Ex: Aluguel"
            value={formData.description || ''}
            onChange={e => setFormData({ ...formData, description: e.target.value })}
            autoFocus
          />

          {billRule && (
            <div className="md:col-span-2">
              <BillRuleNotice link={billRule} disabled={isSaving || isUploading} onChangeNext={openRuleEdit} onDeleteFuture={openRuleDelete} />
            </div>
          )}

          {showAttachment && !isRule && !canBoletos && (
            <p className="md:col-span-2 text-xs text-wine-ink dark:text-slate-400">
              Anexo disponível para o dono ou gerente, com os módulos Financeiro e Boletos ligados.
            </p>
          )}
          {showAttachment && !isRule && canBoletos && (
            <div className="md:col-span-2">
              <label className="block text-xs font-bold text-wine-800 dark:text-wine-200 uppercase mb-1">
                Arquivo do Boleto (PDF/Imagem)
              </label>
              <div className="flex items-center gap-2">
                <input
                  type="file"
                  accept={BOLETO_ACCEPT}
                  disabled={isUploading || isSaving}
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) handleFileUpload(file);
                    e.target.value = '';
                  }}
                  className="hidden"
                  id="boleto-upload"
                />
                <label
                  htmlFor="boleto-upload"
                  className={`flex cursor-pointer items-center gap-2 px-4 py-2 rounded-lg border border-dashed border-wine-300 text-wine-700 hover:bg-wine-50 dark:border-slate-600 dark:text-slate-300 dark:hover:bg-slate-800 transition-colors ${isUploading ? 'opacity-50 cursor-not-allowed' : ''
                    }`}
                >
                  {isUploading ? (
                    'Enviando...'
                  ) : (
                    <>
                      <FileText size={18} />
                      {formData.attachmentUrl ? 'Arquivo Anexado (Clique para alterar)' : 'Selecionar Arquivo'}
                    </>
                  )}
                </label>

                {formData.attachmentUrl && (
                  <div className="flex items-center gap-2">
                    <AttachmentLink
                      attachment={formData.attachmentUrl}
                      canAccess={canBoletos}
                      title="Visualizar anexo"
                      onError={m => addNotification(m, 'error')}
                      className="flex items-center gap-1 text-xs text-blue-600 hover:text-blue-800 underline bg-blue-50 px-2 py-1 rounded"
                    >
                      <FileText size={14} />
                      Visualizar
                    </AttachmentLink>
                    <button
                      type="button"
                      disabled={isUploading || isSaving}
                      onClick={() => setFormData({ ...formData, attachmentUrl: undefined })}
                      className="disabled:opacity-50 flex items-center gap-1 text-xs text-red-700 dark:text-red-600 hover:text-red-800 underline bg-red-50 px-2 py-1 rounded"
                    >
                      <Trash2 size={14} />
                      Remover
                    </button>
                  </div>
                )}
              </div>
            </div>
          )}

          <Input
            label="Valor (R$) *"
            type="number"
            value={formData.amount || ''}
            onChange={e => setFormData({ ...formData, amount: Number(e.target.value) })}
          />
          {!isRule && <Input
            label="Data de Emissão"
            type="date"
            value={formData.date || ''}
            onChange={e => setFormData({ ...formData, date: e.target.value })}
          />}
          {!isRule && <Input
            label={isInstallments ? 'Vencimento da 1ª parcela' : 'Data de Vencimento'}
            type="date"
            value={formData.dueDate || ''}
            onChange={e => setFormData({ ...formData, dueDate: e.target.value })}
          />}
          <div className="space-y-1">
            <div className="flex items-end gap-2">
              <div className="flex-1">
                <SearchableSelect
                  label={isReceivable ? "Categoria" : "Categoria / Fornecedor"}
                  value={formData.category || ''}
                  onChange={val => setFormData({ ...formData, category: val })}
                  options={[
                    { value: '', label: 'Selecione...' },
                    ...availableCategories.map(c => ({ value: c.name, label: `${c.name} (${c.type})` }))
                  ]}
                />
              </div>
              {!isBoletoView && (
                <button
                  type="button"
                  onClick={() => setShowCategoryForm(!showCategoryForm)}
                  className="mb-1 p-2 h-10 border border-wine-200 dark:border-slate-600 rounded-lg text-wine-ink dark:text-wine-400 hover:bg-wine-50 dark:hover:bg-slate-700 transition-colors"
                  title="Nova Categoria"
                >
                  <Plus size={20} />
                </button>
              )}
            </div>

            {/* FORMULÁRIO RÁPIDO DE CATEGORIA */}
            {showCategoryForm && !isBoletoView && (
              <div className="p-3 bg-wine-50/50 dark:bg-slate-900/50 rounded-lg border border-wine-100 dark:border-slate-700 animate-fade-in-down space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-[10px] font-black uppercase text-wine-800 dark:text-wine-200">Nova Categoria</span>
                  <button type="button" onClick={() => setShowCategoryForm(false)} className="text-wine-ink dark:text-wine-400 hover:text-wine-600"><X size={14} /></button>
                </div>

                <Input
                  placeholder="Nome da Categoria"
                  value={newCategoryName}
                  onChange={e => setNewCategoryName(e.target.value)}
                  className="h-8 text-xs"
                />

                <div className="flex items-end gap-2">
                  <div className="flex-1">
                    <Select
                      label="Grupo"
                      value={newGroupId}
                      onChange={e => setNewGroupId(e.target.value)}
                      className="h-8 text-xs"
                    >
                      <option value="">Sem Grupo</option>
                      {categoryGroups.map(g => (
                        <option key={g.id} value={g.id}>{g.name}</option>
                      ))}
                    </Select>
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowGroupForm(!showGroupForm)}
                    className="mb-1 p-1 h-8 border border-wine-200 dark:border-slate-600 rounded text-wine-ink dark:text-wine-400"
                    title="Novo Grupo"
                  >
                    <Plus size={16} />
                  </button>
                </div>

                {showGroupForm && (
                  <div className="flex gap-1 animate-fade-in">
                    <Input
                      placeholder="Nome do Grupo"
                      value={newGroupName}
                      onChange={e => setNewGroupName(e.target.value)}
                      className="h-8 text-xs flex-1"
                    />
                    <Button
                      type="button"
                      size="sm"
                      onClick={async () => {
                        if (!newGroupName) return;
                        const group = { id: getUUID(), name: newGroupName, createdAt: new Date().toISOString() };
                        await addCategoryGroup(group);
                        setNewGroupId(group.id);
                        setNewGroupName('');
                        setShowGroupForm(false);
                      }}
                      className="h-8 px-2"
                    >
                      OK
                    </Button>
                  </div>
                )}

                <Button
                  type="button"
                  size="sm"
                  className="w-full h-8 text-xs bg-wine-800"
                  disabled={!newCategoryName || isSavingCategory}
                  onClick={async () => {
                    if (!newCategoryName) return;
                    setIsSavingCategory(true);
                    try {
                      const cat = {
                        id: getUUID(),
                        name: newCategoryName,
                        type: isReceivable ? 'INCOME' : 'EXPENSE',
                        groupId: newGroupId || undefined
                      };
                      await addCategory(cat);
                      setFormData({ ...formData, category: cat.name });
                      setNewCategoryName('');
                      setShowCategoryForm(false);
                    } finally {
                      setIsSavingCategory(false);
                    }
                  }}
                >
                  Salvar Categoria
                </Button>
              </div>
            )}
          </div>

          {showRepeat && (
            <div className="md:col-span-2"><RepeatFields repeat={repeat} disabled={isSaving} /></div>
          )}

          {/* Conta fixa e parcelas nascem em aberto: a baixa é feita em cada conta. */}
          {!isRule && !isInstallments && <Select
            label="Status"
            value={formData.status || 'PENDING'}
            onChange={e => setFormData({ ...formData, status: e.target.value as any })}
          >
            <option value="PENDING">Pendente</option>
            {/* A cópia sempre nasce pendente: só o botão de pagar dá baixa. */}
            {!isOpenBoleto && !isCopy && <option value="PAID">{isPayable || isBoletoView ? 'Pago' : 'Recebido'}</option>}
            {!isCopy && <option value="LATE">Atrasado</option>}
          </Select>}

          {!isRule && !isInstallments && <Select
            label="Forma de Pagamento"
            value={formData.paymentMethod || ''}
            onChange={e => setFormData({ ...formData, paymentMethod: e.target.value })}
          >
            <option value="">Não especificada</option>
            <option value="DINHEIRO">Dinheiro</option>
            <option value="PIX">PIX</option>
            <option value="CARTÃO">Cartão</option>
            <option value="CARTAO_DEBITO">Cartão de Débito</option>
            <option value="CARTAO_CREDITO">Cartão de Crédito</option>
            <option value="TRANSFERENCIA">Transferência</option>
            {(!hideBoleto || formData.paymentMethod === 'BOLETO') && <option value="BOLETO">Boleto</option>}
          </Select>}

          {/* Só a classificação da conta já salva (ou da cópia); repetir é no cadastro. */}
          {isPayable && !showRepeat && (
            <div className="animate-fade-in-up">
              <label className="block text-xs font-bold text-wine-800 dark:text-wine-200 uppercase mb-1">
                Tipo de Despesa
              </label>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setFormData({ ...formData, accountType: 'VARIABLE' })}
                  className={`flex-1 py-2 px-4 rounded-lg border transition-all text-sm font-medium flex items-center justify-center gap-2
                      ${formData.accountType !== 'FIXED'
                      ? 'bg-wine-100 border-wine-300 text-wine-900 dark:bg-wine-900/40 dark:border-wine-700 dark:text-white shadow-sm'
                      : 'bg-white border-wine-100 text-gray-600 hover:bg-gray-50 dark:bg-slate-800 dark:border-slate-700 dark:text-slate-500'}`}
                >
                  <span>Variável</span>
                </button>

                <button
                  type="button"
                  onClick={() => setFormData({ ...formData, accountType: 'FIXED' })}
                  className={`flex-1 py-2 px-4 rounded-lg border transition-all text-sm font-medium flex items-center justify-center gap-2
                      ${formData.accountType === 'FIXED'
                      ? 'bg-wine-100 border-wine-300 text-wine-900 dark:bg-wine-900/40 dark:border-wine-700 dark:text-white shadow-sm'
                      : 'bg-white border-wine-100 text-gray-600 hover:bg-gray-50 dark:bg-slate-800 dark:border-slate-700 dark:text-slate-500'}`}
                >
                  <Sparkles size={14} className={formData.accountType === 'FIXED' ? 'text-wine-600 dark:text-wine-400' : 'grayscale'} />
                  <span>Fixa</span>
                </button>
              </div>
            </div>
          )}

          {formData.id && opened?.status === 'PAID' && opened.paymentNotes && (
            <div className="md:col-span-2 text-sm text-wine-900 dark:text-white">
              <p className="text-xs font-semibold text-wine-ink dark:text-wine-300 uppercase tracking-wider">{paymentNotesLabel(opened)}</p>
              <p className="whitespace-pre-wrap break-words">{opened.paymentNotes}</p>
            </div>
          )}

          <div className="md:col-span-2 flex justify-between items-center mt-4 pt-4 border-t border-wine-100 dark:border-slate-700">
            {formData.id && (
              <Button type="button" variant="danger" onClick={() => setShowDeleteConfirm(true)} disabled={isSaving} className="disabled:opacity-50">
                <Trash2 size={18} /> Excluir
              </Button>
            )}
            <div className="flex gap-2 ml-auto">
              <Button type="button" variant="outline" onClick={closeForm} disabled={isSaving}>Cancelar</Button>
              <Button type="submit" disabled={isSaving || isUploading}>
                {isSaving ? 'Salvando...' : 'Salvar'}
              </Button>
            </div>
          </div>
        </form>
      </Modal>

      <Modal
        isOpen={showDeleteConfirm}
        onClose={() => setShowDeleteConfirm(false)}
        title="Confirmar Exclusão"
      >
        <div className="space-y-4">
          <p className="text-wine-800 dark:text-wine-200">
            Tem certeza que deseja excluir o lançamento <strong>{formData.description}</strong>?
          </p>
          <div className="flex justify-end gap-3">
            <Button type="button" variant="outline" onClick={() => setShowDeleteConfirm(false)}>
              Cancelar
            </Button>
            <Button type="button" variant="danger" onClick={handleConfirmDelete} disabled={isSaving} className="disabled:opacity-50">
              Confirmar Exclusão
            </Button>
          </div>
        </div>
      </Modal>

      {/* PAYMENT RECEIPT TEMPLATE (Adapted for Financial) */}
      <div id="printable-receipt" className="hidden print:block text-black">
        {printingReceipt && (
          <div className="w-full max-w-[150mm] mx-auto border-2 border-black p-8">
            <style>{`
              @media print {
                @page { margin: 0; size: auto; }
                body * { visibility: hidden !important; height: 0; overflow: hidden; }
                #printable-receipt, #printable-receipt * { visibility: visible !important; height: auto !important; overflow: visible !important; }
                #printable-receipt { 
                  position: absolute !important; 
                  left: 0 !important; 
                  top: 0 !important; 
                  width: 100vw !important; 
                  min-height: 100vh !important; 
                  z-index: 9999 !important; 
                  background: white !important; 
                  padding: 15mm !important; 
                  box-sizing: border-box !important;
                }
              }
            `}</style>
            <div className="flex justify-between items-start mb-6 border-b-2 border-black pb-4">
              <div>
                <h1 className="text-2xl font-black uppercase tracking-widest">{companySettings.name}</h1>
                <p className="text-sm">RECIBO DE PAGAMENTO</p>
              </div>
              <div className="text-right text-sm">
                <p className="font-bold">Nº {printingReceipt.transaction.id.slice(0, 8)}</p>
                <p>{new Date().toLocaleDateString()}</p>
              </div>
            </div>

            <div className="space-y-4 mb-8">
              <p className="text-lg"> Recebemos de </p>
              <p className="text-xl font-bold uppercase"> {printingReceipt.transaction.description.split('-')[1] || 'Cliente'} </p>
              <p className="text-lg"> a quantia de: </p>
              <p className="text-2xl font-black"> R$ {printingReceipt.transaction.amount.toLocaleString('pt-BR', { minimumFractionDigits: 2 })} </p>
              <p className="text-sm text-gray-600 italic mt-4"> {printingReceipt.transaction.description} </p>
              {enderecoParaImpressao(printingReceipt.sale, customers) && (
                <p className="text-sm" data-testid="recibo-endereco"><span className="font-bold">Endereço de entrega:</span> {enderecoParaImpressao(printingReceipt.sale, customers)}</p>
              )}
            </div>

            <div className="mt-20 flex flex-col items-center">
              <div className="border-t border-black w-64 text-center pt-2">
                <p className="font-bold text-xs">{companySettings.name}</p>
              </div>
            </div>
          </div>
        )}
      </div>
      {ruleEdit && <RuleEditDialog {...ruleEdit} categories={categoryNames} allowBoleto={!hideBoleto} onDone={() => setRuleEdit(null)} />}
      {ruleDelete && <RuleDeleteDialog rule={ruleDelete} onDone={() => setRuleDelete(null)} />}
    </div>
  );
};

// Simple Icons for Header
const ArrowDownIcon = () => (
  <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="text-red-600 dark:text-red-500"><circle cx="12" cy="12" r="10" /><path d="M12 8v8" /><path d="m8 12 4 4 4-4" /></svg>
);
const ArrowUpIcon = () => (
  <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="text-emerald-700 dark:text-emerald-500"><circle cx="12" cy="12" r="10" /><path d="m16 12-4-4-4 4" /><path d="M12 16V8" /></svg>
);
const FileTextIcon = () => (
  <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="text-blue-600 dark:text-blue-500"><path d="M14.5 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7.5L14.5 2z" /><polyline points="14 2 14 8 20 8" /><line x1="16" x2="8" y1="13" y2="13" /><line x1="16" x2="8" y1="17" y2="17" /><line x1="10" x2="8" y1="9" y2="9" /></svg>
);
