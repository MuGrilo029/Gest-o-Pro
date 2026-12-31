import React, { useEffect, useMemo, useState } from 'react';
import { useAppStore } from '../../store';
import { AttachmentLink } from '../AttachmentLink';
import { formatDisplayDate } from '../../lib/utils';
import { Transaction } from '../../types';
import { useStore } from '../../contexts/StoreContext';
import { useBoletoAccess } from '../../hooks/useBoletoAccess';
import { PAYMENT_NOTES_MAX, duplicateBoletoDraft, isPayableBoleto, paymentNotesLabel } from '../../lib/boletoActions';
import { useBoletoUploads } from '../../hooks/useBoletoUploads';
import { useSingleRun } from '../../hooks/useSingleRun';
import { BoletoAttachmentField } from './BoletoAttachmentField';
import { useBillRepeat, type RepeatMode } from '../../hooks/useBillRepeat';
import { useToday } from '../../hooks/useToday';
import { BOLETO_PERIODS, boletoStatus, inBoletoPeriod, periodShowing, type BoletoPeriod } from '../../lib/boletoPeriod';
import { RepeatFields } from '../recurring/RepeatFields';
import { RecurringBillsView } from '../recurring/RecurringBillsView';
import {
  AlertCircle,
  Calendar,
  CalendarCheck,
  CheckCircle,
  Clock,
  Copy,
  FileText,
  Plus,
  Search,
  X,
} from 'lucide-react';

const money = (v: number) => `R$ ${v.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const matchesSearch = (t: { description: string; category?: string }, term: string) =>
  t.description.toLowerCase().includes(term.toLowerCase()) || (t.category || '').toLowerCase().includes(term.toLowerCase());

export const MobileBoletos: React.FC = () => {
  const { transactions, addTransaction, payBoleto, categories, addNotification } = useAppStore();
  const [searchTerm, setSearchTerm] = useState('');
  const [filterStatus, setFilterStatus] = useState<'ALL' | 'PENDING' | 'LATE' | 'PAID'>('ALL');
  // Sem limite, as contas do ano inteiro entrariam na lista e nos totais.
  const [period, setPeriod] = useState<BoletoPeriod>('MONTH');
  const [showForm, setShowForm] = useState(false);
  const [formData, setFormData] = useState<Partial<Transaction>>({});
  // Formulário aberto por "Duplicar": nada é gravado antes de Salvar.
  const [isCopy, setIsCopy] = useState(false);
  const canBoletos = useBoletoAccess();
  const { isUploading, upload, finish } = useBoletoUploads(useStore().activeStore?.id, addNotification);

  const [openedTx, setPayingTx] = useState<Transaction | null>(null);
  // Sempre a versão atual: se o boleto mudou em outro aparelho, o modal mostra o saldo novo e fecha se já foi pago.
  const payingTx = openedTx && (transactions.find(t => t.id === openedTx.id) ?? null);
  const [paymentAmount, setPaymentAmount] = useState<number>(0);
  const [paymentNotes, setPaymentNotes] = useState('');
  // Pago ou excluído em outro aparelho: só esconder deixaria o modal voltar, com o texto antigo, se a conta reabrisse.
  const paymentGone = !!openedTx && (!payingTx || payingTx.status === 'PAID');
  useEffect(() => {
    if (!paymentGone) return;
    setPayingTx(null);
    setPaymentNotes('');
  }, [paymentGone]);
  const [isPaying, runPayment] = useSingleRun();
  const [isSaving, runSave, isSaveBusy] = useSingleRun();

  // Cadastro novo: só uma vez, conta fixa ou parcelada. A cópia é sempre um boleto só.
  const repeat = useBillRepeat(formData, true);
  const isRule = !isCopy && repeat.mode === 'RECURRING';
  const isInstallments = !isCopy && repeat.mode === 'INSTALLMENTS';
  const [showRecurring, setShowRecurring] = useState(false);

  const supplierCategories = useMemo(
    () => categories.filter(c => c.type === 'SUPPLIER' || c.type === 'EXPENSE').sort((a, b) => a.name.localeCompare(b.name)),
    [categories],
  );

  const today = useToday();
  const matching = useMemo(() => {
    return transactions
      .filter(isPayableBoleto)
      .map(t => ({ ...t, status: boletoStatus(t.status, t.dueDate, today) }))
      .filter(t => matchesSearch(t, searchTerm))
      .filter(t => filterStatus === 'ALL' || t.status === filterStatus)
      .sort((a, b) => a.dueDate.localeCompare(b.dueDate));
  }, [transactions, searchTerm, filterStatus, today]);
  const boletos = useMemo(
    () => matching.filter(t => inBoletoPeriod(t, period, today)),
    [matching, period, today],
  );
  // Só o que falta pagar: os pagos antigos se acumulam e não pedem ação.
  const outsidePeriod = matching.filter(t => t.status !== 'PAID' && !inBoletoPeriod(t, period, today)).length;

  /** O boleto recém-salvo não pode sumir atrás dos filtros. Devolve o aviso quando o período da lista muda. */
  const revealSaved = (saved: { description: string; category: string; dueDate: string }) => {
    const status = boletoStatus('PENDING', saved.dueDate, today);
    if (filterStatus !== 'ALL' && filterStatus !== status) setFilterStatus('ALL');
    if (!matchesSearch(saved, searchTerm)) setSearchTerm('');
    const next = periodShowing({ status, dueDate: saved.dueDate }, period, today);
    if (next === period) return '';
    setPeriod(next);
    return `A lista agora mostra "${BOLETO_PERIODS[next]}".`;
  };

  const totals = useMemo(() => ({
    pending: boletos.filter(b => b.status === 'PENDING').reduce((s, b) => s + b.amount, 0),
    late: boletos.filter(b => b.status === 'LATE').reduce((s, b) => s + b.amount, 0),
    paid: boletos.filter(b => b.status === 'PAID').reduce((s, b) => s + b.amount, 0),
  }), [boletos]);

  // Durante a gravação nenhum outro formulário abre: o fim dela o fecharia e perderia o que foi digitado.
  const openNew = (mode?: RepeatMode) => {
    if (isSaveBusy()) return;
    repeat.reset(mode);
    setFormData({
      type: 'EXPENSE',
      status: 'PENDING',
      hasBoleto: true,
      date: today,
      dueDate: today,
      category: '',
      description: '',
      amount: 0,
    });
    setIsCopy(false);
    setShowForm(true);
  };

  const openCopy = (tx: Transaction) => {
    if (isSaveBusy()) return;
    repeat.reset();
    setFormData(duplicateBoletoDraft(tx));
    setIsCopy(true);
    setShowForm(true);
  };

  // Durante a gravação não fecha: apagaria o anexo que o boleto está gravando.
  const closeForm = () => { if (isSaveBusy()) return; finish(); setShowForm(false); };
  // Durante o pagamento também não: o fim dele fecharia o modal do próximo.
  const closePayment = () => { if (!isPaying) setPayingTx(null); };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isUploading || isSaving) return;
    if (!formData.description?.trim() || !(Number(formData.amount) > 0)) {
      addNotification('Informe descrição e valor do boleto.', 'error');
      return;
    }
    if (!isCopy) {
      const missing = repeat.problem();
      if (missing) return repeat.setError(missing);
    }
    const dueDate = formData.dueDate || today;
    await runSave(async () => {
      if (isRule) {
        if (!await repeat.saveRule()) return; // o motivo aparece no formulário, que fica aberto
        setShowForm(false);
        setShowRecurring(true);
        return;
      }
      const description = formData.description!.trim();
      const category = formData.category || 'Geral';
      const saved = await addTransaction({
        ...formData,
        // O mesmo id em toda tentativa: repetir sem resposta não cria outro boleto.
        id: repeat.draftId.current,
        description,
        amount: Number(formData.amount),
        type: 'EXPENSE',
        category,
        date: formData.date || today,
        dueDate,
        status: 'PENDING',
        hasBoleto: true,
        accountType: formData.accountType || 'VARIABLE',
        ...(isInstallments ? repeat.fields() : {}),
      });
      finish(formData.attachmentUrl);
      if (!saved) return; // a store já avisou; o formulário fica aberto
      // Parcelados: a store já disse quantas parcelas criou.
      const done = isInstallments ? '' : isCopy ? `Cópia salva com vencimento em ${formatDisplayDate(dueDate)}.` : 'Boleto cadastrado!';
      const message = [done, revealSaved({ description, category, dueDate })].filter(Boolean).join(' ');
      if (message) addNotification(message, 'success');
      setShowForm(false);
    });
  };

  const openPay = (tx: Transaction) => {
    setPayingTx(tx);
    setPaymentAmount(tx.amount);
    setPaymentNotes('');
  };

  const confirmPay = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!payingTx || isPaying) return;
    if (!(paymentAmount > 0) || paymentAmount > payingTx.amount) {
      addNotification('Informe um valor maior que zero e até o valor em aberto.', 'error');
      return;
    }
    await runPayment(async () => {
      // A data é sempre a de hoje, gravada pela store. Se não gravou, o modal continua aberto.
      if (await payBoleto(payingTx.id, paymentAmount, 'BOLETO', paymentNotes)) setPayingTx(null);
    });
  };

  const inputClass =
    'w-full min-h-[44px] px-3.5 py-2.5 rounded-xl bg-[#0B0F19] border border-white/10 text-sm text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-rose-500/50';

  if (showRecurring) {
    return (
      <RecurringBillsView
        mobile
        categories={supplierCategories.map(c => c.name)}
        allowBoleto
        onBack={() => setShowRecurring(false)}
        onNew={() => { setShowRecurring(false); openNew('RECURRING'); }}
      />
    );
  }

  return (
    <div className="space-y-4" data-testid="mobile-boletos">
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0">
          <h2 className="text-lg font-bold text-white flex items-center gap-2">
            <FileText size={20} className="text-rose-400 shrink-0" />
            <span className="truncate">Boletos</span>
          </h2>
          <p className="text-xs text-slate-400">Anexo de PDF disponível no desktop.</p>
        </div>
        <button
          type="button"
          onClick={() => openNew()}
          className="min-h-[44px] min-w-[44px] px-4 rounded-xl bg-gradient-to-r from-red-900 via-wine-900 to-rose-900 text-white text-sm font-bold flex items-center gap-1.5 shrink-0"
        >
          <Plus size={18} aria-hidden="true" />
          <span>Novo Boleto</span>
        </button>
      </div>

      {repeat.canRecur && (
        <button type="button" onClick={() => setShowRecurring(true)} className="w-full min-h-[44px] px-4 rounded-xl border border-white/15 text-slate-100 text-sm font-bold flex items-center justify-center gap-1.5">
          <CalendarCheck size={18} aria-hidden="true" /> Contas fixas
        </button>
      )}

      <select aria-label="Período" value={period} onChange={e => setPeriod(e.target.value as BoletoPeriod)} className={inputClass}>
        {Object.entries(BOLETO_PERIODS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </select>

      <div className="grid grid-cols-3 gap-2">
        <div className="p-3 rounded-2xl bg-[#111827] border border-amber-500/20">
          <p className="text-[10px] uppercase text-amber-400 font-bold flex items-center gap-1"><Clock size={11} /> A Vencer</p>
          <p className="text-sm font-bold text-amber-300 tabular-nums mt-1">{money(totals.pending)}</p>
        </div>
        <div className="p-3 rounded-2xl bg-[#111827] border border-rose-500/20">
          <p className="text-[10px] uppercase text-rose-400 font-bold flex items-center gap-1"><AlertCircle size={11} /> Vencidos</p>
          <p className="text-sm font-bold text-rose-300 tabular-nums mt-1">{money(totals.late)}</p>
        </div>
        <div className="p-3 rounded-2xl bg-[#111827] border border-emerald-500/20">
          <p className="text-[10px] uppercase text-emerald-400 font-bold flex items-center gap-1"><CheckCircle size={11} /> Pagos</p>
          <p className="text-sm font-bold text-emerald-300 tabular-nums mt-1">{money(totals.paid)}</p>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-1.5 pb-0.5">
        {([
          ['ALL', 'Todos'],
          ['LATE', 'Vencidos'],
          ['PENDING', 'A vencer'],
          ['PAID', 'Pagos'],
        ] as ['ALL' | 'PENDING' | 'LATE' | 'PAID', string][]).map(([key, label]) => (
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
          placeholder="Buscar boleto ou fornecedor..."
          aria-label="Buscar boleto ou fornecedor"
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

      {outsidePeriod > 0 && (
        <button type="button" onClick={() => setPeriod('ALL')} className="min-h-[44px] text-xs text-slate-300 underline text-left">
          {`${outsidePeriod === 1 ? '1 boleto em aberto fora deste período' : `${outsidePeriod} boletos em aberto fora deste período`}. Ver todos`}
        </button>
      )}

      {boletos.length === 0 ? (
        <div className="p-6 rounded-2xl bg-[#111827]/80 border border-white/10 text-center space-y-2">
          <p className="font-semibold text-white text-sm">Nenhum boleto encontrado</p>
          <p className="text-xs text-slate-400">Tente outro filtro ou cadastre um boleto.</p>
        </div>
      ) : (
        <ul className="space-y-2.5">
          {boletos.map(b => (
            <li key={b.id} className="rounded-2xl bg-[#111827]/90 border border-white/10 p-3.5 space-y-2.5">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0 space-y-1">
                  <p className="font-bold text-white text-sm truncate">{b.description}</p>
                  <p className="text-xs text-slate-400 flex items-center gap-2 flex-wrap">
                    <span>{b.category || 'Geral'}</span>
                    <span className="flex items-center gap-1 tabular-nums"><Calendar size={12} /> {formatDisplayDate(b.dueDate)}</span>
                  </p>
                  {b.attachmentUrl && (
                    <div className="pt-1">
                      <AttachmentLink
                        attachment={b.attachmentUrl}
                        canAccess={canBoletos}
                        title="Abrir boleto"
                        onError={m => addNotification(m, 'error')}
                        className="min-h-[44px] min-w-[44px] text-xs font-bold text-rose-300 flex items-center gap-1.5"
                      >
                        <FileText size={14} aria-hidden="true" /> Abrir boleto
                      </AttachmentLink>
                    </div>
                  )}
                </div>
                <div className="text-right shrink-0 space-y-1">
                  <p className="font-bold text-white text-sm tabular-nums">{money(b.amount)}</p>
                  <span className={`inline-block px-2 py-0.5 rounded-full text-[11px] font-bold border ${
                    b.status === 'PAID'
                      ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                      : b.status === 'LATE'
                        ? 'bg-rose-500/15 text-rose-300 border-rose-500/30'
                        : 'bg-amber-500/15 text-amber-300 border-amber-500/30'
                  }`}>
                    {b.status === 'PAID' ? 'Pago' : b.status === 'LATE' ? 'Vencido' : 'A vencer'}
                  </span>
                </div>
              </div>

              {b.status === 'PAID' && b.paymentNotes && (
                <p className="text-xs text-slate-300 break-words">{paymentNotesLabel(b)}: {b.paymentNotes}</p>
              )}

              <div className="flex gap-2">
              {b.status !== 'PAID' && (
                <button
                  type="button"
                  onClick={() => openPay(b)}
                  className="flex-1 min-h-[44px] rounded-xl bg-emerald-600/20 border border-emerald-500/30 text-emerald-300 text-sm font-bold flex items-center justify-center gap-1.5"
                >
                  <CheckCircle size={16} />
                  <span>Dar Baixa</span>
                </button>
              )}
                <button
                  type="button"
                  onClick={() => openCopy(b)}
                  aria-label={`Duplicar ${b.description}`}
                  className="flex-1 min-h-[44px] rounded-xl border border-white/15 text-slate-200 text-sm font-bold flex items-center justify-center gap-1.5"
                >
                  <Copy size={16} aria-hidden="true" />
                  <span>Duplicar</span>
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}

      {showForm && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-end justify-center" onClick={closeForm}>
          <div role="dialog" aria-modal="true" aria-label={isCopy ? 'Duplicar Boleto' : 'Novo Boleto'} onClick={e => e.stopPropagation()} className="w-full max-w-md max-h-[90vh] overflow-y-auto bg-[#182234] border-t border-white/10 rounded-t-3xl p-5 space-y-4 text-slate-100">
            <div className="flex items-center justify-between pb-2 border-b border-white/10">
              <h3 className="font-bold text-base text-white">{isCopy ? 'Duplicar Boleto' : 'Novo Boleto'}</h3>
              <button type="button" onClick={closeForm} aria-label="Fechar" className="min-w-[44px] min-h-[44px] rounded-full bg-slate-800 flex items-center justify-center text-slate-300">
                <X size={18} />
              </button>
            </div>
            <form onSubmit={handleSave} className="space-y-3">
              <label className="block text-xs text-slate-300 space-y-1">
                <span>Descrição *</span>
                <input type="text" value={formData.description || ''} onChange={e => setFormData({ ...formData, description: e.target.value })} className={inputClass} autoFocus />
              </label>
              <label className="block text-xs text-slate-300 space-y-1">
                <span>Valor (R$) *</span>
                <input type="number" step="0.01" min="0.01" value={formData.amount || ''} onChange={e => setFormData({ ...formData, amount: parseFloat(e.target.value) || 0 })} className={inputClass} />
              </label>
              <label className="block text-xs text-slate-300 space-y-1">
                <span>Fornecedor / Categoria</span>
                <select value={formData.category || ''} onChange={e => setFormData({ ...formData, category: e.target.value })} className={inputClass}>
                  <option value="">Geral</option>
                  {supplierCategories.map(c => <option key={c.id} value={c.name}>{c.name}</option>)}
                </select>
              </label>
              {!isRule && <label className="block text-xs text-slate-300 space-y-1">
                <span>{isInstallments ? 'Vencimento da 1ª parcela' : 'Vencimento'}</span>
                <input type="date" value={formData.dueDate ? formData.dueDate.slice(0, 10) : ''} onChange={e => setFormData({ ...formData, dueDate: e.target.value })} className={inputClass} />
              </label>}
              {!isCopy && <RepeatFields repeat={repeat} mobile disabled={isSaving} />}
              {isCopy ? (
                <BoletoAttachmentField
                  attachment={formData.attachmentUrl}
                  canAccess={canBoletos}
                  isUploading={isUploading}
                  isSaving={isSaving}
                  onFile={file => upload(file, path => setFormData(prev => ({ ...prev, attachmentUrl: path })))}
                  onRemove={() => setFormData(prev => ({ ...prev, attachmentUrl: undefined }))}
                  onError={m => addNotification(m, 'error')}
                />
              ) : !isRule && (
                <p className="text-[11px] text-slate-400">Anexo de arquivo PDF/imagem do boleto é feito no desktop.</p>
              )}
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={closeForm} className="min-h-[44px] min-w-[44px] px-4 rounded-xl border border-white/15 text-slate-200 text-sm font-semibold">Cancelar</button>
                <button type="submit" disabled={isUploading || isSaving} className="min-h-[44px] min-w-[44px] px-4 rounded-xl disabled:opacity-60 bg-gradient-to-r from-red-900 via-wine-900 to-rose-900 text-white text-sm font-bold">Salvar Boleto</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {payingTx && payingTx.status !== 'PAID' && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-end justify-center" onClick={closePayment}>
          <div role="dialog" aria-modal="true" aria-label="Pagar Boleto" onClick={e => e.stopPropagation()} className="w-full max-w-md bg-[#182234] border-t border-white/10 rounded-t-3xl p-5 space-y-4 text-slate-100">
            <div className="flex items-center justify-between pb-2 border-b border-white/10">
              <h3 className="font-bold text-base text-white">Pagar Boleto</h3>
              <button type="button" onClick={closePayment} disabled={isPaying} aria-label="Fechar" className="disabled:opacity-60 min-w-[44px] min-h-[44px] rounded-full bg-slate-800 flex items-center justify-center text-slate-300">
                <X size={18} />
              </button>
            </div>
            <p className="text-sm text-slate-300">{payingTx.description}</p>
            <form onSubmit={confirmPay} className="space-y-3">
              <label className="block text-xs text-slate-300 space-y-1">
                <span>Valor (R$)</span>
                <input type="number" step="0.01" max={payingTx.amount} value={paymentAmount} onChange={e => setPaymentAmount(Math.min(parseFloat(e.target.value) || 0, payingTx.amount))} className={inputClass} />
              </label>
              <p className="text-sm text-slate-300" data-testid="payment-date-today">Data do pagamento: <strong className="text-white">hoje, {formatDisplayDate(today)}</strong></p>
              <label className="block text-xs text-slate-300 space-y-1">
                <span>Observações</span>
                <input type="text" value={paymentNotes} onChange={e => setPaymentNotes(e.target.value)} maxLength={PAYMENT_NOTES_MAX} placeholder="Ex: Pago via app" className={inputClass} />
              </label>
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={closePayment} disabled={isPaying} className="disabled:opacity-60 min-h-[44px] min-w-[44px] px-4 rounded-xl border border-white/15 text-slate-200 text-sm font-semibold">Cancelar</button>
                <button type="submit" disabled={isPaying} className="min-h-[44px] min-w-[44px] px-4 rounded-xl disabled:opacity-60 bg-emerald-600 text-white text-sm font-bold">Confirmar Pagamento</button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
