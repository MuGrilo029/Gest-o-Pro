import React, { useState, useMemo, useEffect } from 'react';
import { useAppStore } from '../store';
import { useStore } from '../contexts/StoreContext';
import { sellerDiscountProblem } from '../lib/discount';
import { Card, Button, Input, Select, Badge, formatCpfCnpj, formatPhone, Modal, alertDialog, EmptyState, Toggle, onEnterOrSpace } from '../components/UI';
import { useHideBoleto } from '../hooks/useHideBoleto';
import { withoutBoleto } from '../lib/boletos';
import { belowPaidProblem, editQuantityLimit, money, nextEditQuantity, openBalance, saleValuesChanged, type SalePayments } from '../lib/saleEdit';
import {
  ShoppingCart, Trash2, Plus, Minus, Check, Search, User, MapPin, Phone, FileText, Send,
  Building, Package, CreditCard, DollarSign, X, UserCheck, Truck, Store, Printer,
  AlertCircle, ArrowLeft, ArrowRight, Trash, Edit2, ChevronLeft, ChevronRight, Filter
} from 'lucide-react';
import { Product, Customer, FurnitureSpecs, CardFee, Sale } from '../types';
import { formatBrazilDateTime, formatISO, formatDisplayDate, getUUID, formatCurrency } from '../lib/utils';
import { docProblem, findDocOwner } from '../lib/documents';
import { modelLabel, parseCustomSpecs } from '../components/CustomProductionBoard';

interface CartItem extends Product {
  cartQty: number;
  serviceType?: 'INTERNAL' | 'OUTSOURCED';
  serviceSpecs?: string;
  // Optional database record id for editing
  recordId?: string;
  productId?: string; // Optional for custom items (Avulso)
  variantId?: string;
  variantName?: string;
  color?: string;
  byOrder?: boolean;
}

/** "Mesa v2" quando o item foi configurado a partir de um modelo da loja; vazio nos demais. */
const itemModelLabel = (serviceSpecs?: string): string => {
  const spec = serviceSpecs ? parseCustomSpecs(serviceSpecs) : null;
  return spec ? modelLabel(spec) : '';
};

/** Linha do carrinho no formato do item da venda. */
const toSaleItem = (item: CartItem) => ({
  // Item avulso não tem produto: o id da linha do carrinho não pode ir como produto (o create_sale recusa a venda).
  productId: item.productId,
  productName: item.name,
  description: item.description,
  quantity: item.cartQty,
  unitPrice: item.price,
  category: item.category,
  variantId: item.variantId,
  variantName: item.variantName,
  serviceType: item.serviceType,
  serviceSpecs: item.serviceSpecs,
  color: item.color,
  byOrder: item.byOrder, // item novo sem estoque vira encomenda no servidor
  id: item.recordId // If editing, preserve the original sale item ID (optional, but good for reference)
});

type SalesStep = 'POS' | 'CHECKOUT' | 'CONFIRM';

// --- SUB-COMPONENT: SERVICE CONFIG FORM ---
import { ServiceConfigForm } from '../components/ServiceConfigForm';

// --- SUB-COMPONENT: CONFIRMATION VIEW ---
interface ConfirmItem { cartQty: number; name: string; description?: string; price: number }
interface ConfirmPayment { method: string; downMethod?: string; remainingMethod?: string; type: string; discount: number; downPayment: number; total: number; remainingAmount: number; edit?: { paid: number; open: number; dueDate: string } }
interface ConfirmView { customer: { name: string; phone: string; address: string; doc: string }; items: ConfirmItem[]; payment: ConfirmPayment; deliveryType: string }

/**
 * Resumo da venda já gravada (lastSale). A tela de sucesso usa isto, não o carrinho:
 * o carrinho é limpado logo após gravar, e a revisão antes zerava o total.
 */
const summaryFromSale = (sale: any, doc: string): ConfirmView => ({
  customer: { name: sale.customerName ?? '', phone: sale.customerPhone ?? '', address: sale.customerAddress ?? '', doc },
  items: (sale.items ?? []).map((i: any): ConfirmItem => ({ cartQty: Number(i.quantity), name: i.productName ?? '', description: i.description, price: Number(i.unitPrice) || 0 })),
  payment: {
    method: sale.paymentMethod ?? '',
    downMethod: sale.downPaymentMethod,
    remainingMethod: sale.remainingPaymentMethod,
    type: sale.paymentType === 'PARTIAL' ? 'PARTIAL' : 'FULL',
    discount: Number(sale.discount) || 0,
    downPayment: Number(sale.downPayment) || 0,
    total: Number(sale.total) || 0,
    remainingAmount: Number(sale.remainingAmount) || 0,
    edit: sale.edit,
  },
  deliveryType: sale.deliveryType ?? 'PICKUP',
});

const EditError: React.FC<{ message: string }> = ({ message }) => (
  <p role="alert" data-testid="sale-edit-error" className="flex items-start gap-2 text-sm font-semibold text-red-800 dark:text-red-200 bg-red-50 dark:bg-red-900/40 border border-red-200 dark:border-red-800 rounded-lg p-3">
    <AlertCircle size={18} className="shrink-0 mt-0.5" /> <span>{message}</span>
  </p>
);

const ConfirmationView: React.FC<{
  customer: { name: string; phone: string; address: string; doc: string };
  items: ConfirmItem[];
  payment: ConfirmPayment;
  deliveryType: string;
  observations: string;
  isSuccess: boolean;
  isLoading: boolean;
  onBack: () => void;
  onConfirm: () => void;
  onReset: () => void;
  error?: string;
}> = ({ customer, items, payment, deliveryType, observations, isSuccess, isLoading, onBack, onConfirm, onReset, error }) => {
  return (
    <div className="pb-20">
      <Card className="max-w-4xl mx-auto border-2 border-wine-100 dark:border-slate-700 shadow-2xl overflow-hidden animate-fade-in">
        <div className="bg-wine-900 px-6 py-4 flex justify-between items-center text-white">
          <div className="flex items-center gap-3">
            <div className="p-2 bg-white/10 rounded-lg"><FileText size={24} /></div>
            <div>
              <h2 className="text-xl font-bold uppercase tracking-tight">Revisão do Pedido</h2>
              <p className="text-xs text-wine-200">Confirme todos os dados antes de finalizar o lançamento</p>
            </div>
          </div>
          <button onClick={onBack} disabled={isLoading || isSuccess} className="p-2 hover:bg-white/10 rounded-full transition-colors disabled:opacity-50"><X size={20} /></button>
        </div>

        <div className="p-6 space-y-8">
          {/* ... (existing fields) ... */}

          {/* Only show details if NOT success yet, or keep showing them? User asked for Success BELOW. 
                Common pattern: Hide details or keep them. 
                User said: "appearing below as it was success green"
            */}

          <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
            {/* ... (keeping structure) ... */}
            <div className="space-y-4">
              <h3 className="text-sm font-bold text-wine-900 dark:text-wine-400 uppercase tracking-widest flex items-center gap-2"><UserCheck size={16} /> Dados do Cliente</h3>
              <div className="bg-wine-50 dark:bg-slate-700/50 p-4 rounded-xl space-y-2 border border-wine-100 dark:border-slate-700">
                <p className="font-bold text-lg text-wine-900 dark:text-white">{customer.name}</p>
                {/* ... (rest of customer details) ... */}
                <div className="flex flex-col gap-1 text-sm text-wine-ink dark:text-slate-400">
                  <span className="flex items-center gap-2"><Phone size={14} /> {customer.phone || 'N/A'}</span>
                  <span className="flex items-center gap-2 font-mono"><FileText size={14} /> {customer.doc || 'N/A'}</span>
                </div>
                <div className="pt-2 border-t border-wine-100 dark:border-slate-600 mt-2">
                  <p className="text-[10px] uppercase font-bold text-wine-ink dark:text-wine-400 mb-1">Logística</p>
                  <p className="text-sm font-medium flex items-center gap-2">
                    {deliveryType === 'DELIVERY' ? <Truck size={16} className="text-emerald-600" /> : <Store size={16} className="text-blue-600" />}
                    {deliveryType === 'DELIVERY' ? 'Entrega no Endereço' : 'Retirada na Loja'}
                  </p>
                  {deliveryType === 'DELIVERY' && <p className="text-sm mt-1 text-wine-ink dark:text-wine-500 italic">{customer.address}</p>}
                </div>
              </div>
            </div>

            <div className="space-y-4">
              <h3 className="text-sm font-bold text-wine-900 dark:text-wine-400 uppercase tracking-widest flex items-center gap-2"><DollarSign size={16} /> Condição de Pagamento</h3>
              <div className="bg-wine-50 dark:bg-slate-700/50 p-4 rounded-xl space-y-3 border border-wine-100 dark:border-slate-700">
                {payment.edit ? (
                  <>
                    <div className="flex justify-between items-center text-sm"><span>Já pago:</span><span className="font-black text-emerald-700 dark:text-emerald-500">R$ {formatCurrency(payment.edit.paid)}</span></div>
                    <div className="flex justify-between items-center text-sm"><span>A receber:</span><span className="font-black text-amber-800 dark:text-amber-400">R$ {formatCurrency(payment.edit.open)}</span></div>
                    {payment.edit.open > 0 && payment.edit.dueDate && <div className="flex justify-between items-center text-sm"><span>Vencimento do saldo:</span><span className="font-bold">{formatDisplayDate(payment.edit.dueDate)}</span></div>}
                  </>
                ) : payment.type === 'FULL' ? (
                  <div className="flex justify-between items-center text-sm"><span>Método:</span><span className="font-bold">{payment.method}</span></div>
                ) : (
                  <>
                    <div className="flex justify-between items-center text-sm border-b border-wine-100 pb-2">
                      <div className="flex flex-col">
                        <span className="text-[10px] font-bold text-wine-ink dark:text-wine-400 uppercase">Entrada</span>
                        <span className="font-bold">{payment.downMethod}</span>
                      </div>
                      <span className="font-black text-emerald-700 dark:text-emerald-600">R$ {formatCurrency(payment.downPayment)}</span>
                    </div>
                    <div className="flex justify-between items-center text-sm border-b border-wine-100 pb-2">
                      <div className="flex flex-col">
                        <span className="text-[10px] font-bold text-wine-ink dark:text-wine-400 uppercase">Restante</span>
                        <span className="font-bold">{payment.remainingMethod}</span>
                      </div>
                      <span className="font-black text-wine-900">R$ {formatCurrency(payment.remainingAmount)}</span>
                    </div>
                    <div className="flex justify-between items-center text-sm"><span>Status Restante:</span><span className="font-bold">{payment.remainingStatus === 'PAID' ? 'Pago Agora' : 'Pendente'}</span></div>
                  </>
                )}
                {!payment.edit && <div className="flex justify-between items-center text-sm"><span>Tipo:</span><span>{payment.type === 'PARTIAL' ? 'Entrada + Restante' : 'Integral'}</span></div>}
                <div className="pt-2 border-t border-wine-100 flex justify-between items-end"><span className="text-xs font-bold uppercase">Total Final</span><span className="text-2xl font-black">R$ {formatCurrency(payment.total)}</span></div>
              </div>
            </div>
          </div>

          <div className="space-y-4">
            <h3 className="text-sm font-bold text-wine-900 dark:text-wine-400 uppercase tracking-widest flex items-center gap-2"><ShoppingCart size={16} /> Itens</h3>
            <div className="border border-wine-100 rounded-xl overflow-hidden">
              <table className="w-full text-sm">
                <thead className="bg-wine-50"><tr><th className="px-4 py-3 text-left">Qtd</th><th className="px-4 py-3 text-left">Produto</th><th className="px-4 py-3 text-right">Subtotal</th></tr></thead>
                <tbody className="divide-y divide-wine-50">
                  {items.map((item, idx) => (
                    <tr key={idx} className="bg-white">
                      <td className="px-4 py-3 font-bold">{item.cartQty}</td>
                      <td className="px-4 py-3">
                        <div className="font-bold">{item.name}</div>
                        {item.description && <div className="text-[10px] text-slate-500 italic">{item.description}</div>}
                      </td>
                      <td className="px-4 py-3 text-right font-bold">R$ {formatCurrency(item.price * item.cartQty)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {error && !isSuccess && <EditError message={error} />}
          {!isSuccess ? (
            <div className="flex gap-4 pt-6">
              <Button onClick={onBack} variant="outline" className="flex-1" disabled={isLoading}>Corrigir</Button>
              <Button onClick={() => onConfirm()} className="flex-[2] text-xl h-14 relative" disabled={isLoading}>
                {isLoading ? (
                  <span className="flex items-center gap-2">
                    <span className="animate-spin h-5 w-5 border-2 border-white border-t-transparent rounded-full"></span>
                    Processando...
                  </span>
                ) : (
                  payment.edit ? "Salvar Alterações" : "Confirmar Lançamento"
                )}
              </Button>
            </div>
          ) : (
            <div className="space-y-6 pt-6 animate-fade-in text-center">
              <div className="p-8 bg-emerald-50 rounded-2xl border-2 border-emerald-200">
                <div className="w-16 h-16 bg-emerald-500 text-white rounded-full flex items-center justify-center mx-auto mb-4 animat-bounce"><Check size={32} /></div>
                <h4 className="text-2xl font-black text-emerald-900">SUCESSO!</h4>
                <p className="text-emerald-700">{payment.edit ? 'Venda atualizada com sucesso.' : 'Venda realizada com sucesso.'}</p>
              </div>
              <div className="grid grid-cols-2 gap-4">
                <Button onClick={() => window.print()} className="h-14 bg-blue-600 flex items-center justify-center gap-2"><Printer size={20} /> Imprimir Pedido</Button>
                <Button onClick={onReset} variant="outline" className="h-14">Nova Venda</Button>
              </div>
            </div>
          )}
        </div>
      </Card>
    </div>
  );
};

// --- MAIN COMPONENT: SALES ---
export const Sales: React.FC = () => {
  const { products, addSale, updateSale, loadSalePayments, sales, editingSaleId, setEditingSaleId, pendingSale, setPendingSale, customers, addCustomer, navigateTo, categories: allCategories, companySettings, currentView, cardFees, linkQuoteToSale } = useAppStore();
  const [step, setStep] = useState<SalesStep>('POS');
  const [cart, setCart] = useState<CartItem[]>([]);
  const [selectedCategory, setSelectedCategory] = useState('Todos');
  const [searchTerm, setSearchTerm] = useState('');
  const [onlyInStock, setOnlyInStock] = useState(false);
  const [showServiceModal, setShowServiceModal] = useState(false);
  const [currentServiceIndex, setCurrentServiceIndex] = useState(0);
  const [tempCartWithServices, setTempCartWithServices] = useState<CartItem[]>([]);
  const [customerSearch, setCustomerSearch] = useState('');
  const [showCustomerResults, setShowCustomerResults] = useState(false);
  const [customerName, setCustomerName] = useState('');
  const [customerDoc, setCustomerDoc] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [customerAddress, setCustomerAddress] = useState('');
  const [deliveryType, setDeliveryType] = useState<'PICKUP' | 'DELIVERY'>('PICKUP');
  // Sem o módulo de Entregas, a venda é sempre retirada na loja.
  const deliveriesEnabled = useStore().isModuleEnabled('deliveries');
  const hideBoleto = useHideBoleto();
  const [deliveryDate, setDeliveryDate] = useState<string>('');
  const [discount, setDiscount] = useState<number>(0);
  const [paymentMethod, setPaymentMethod] = useState('Dinheiro');
  const [downPaymentMethod, setDownPaymentMethod] = useState('PIX');
  const [remainingPaymentMethod, setRemainingPaymentMethod] = useState('Cartão Crédito');
  const [isPartialPayment, setIsPartialPayment] = useState(false);
  const [isRemainingPaidNow, setIsRemainingPaidNow] = useState(true); // Default: Paid Now (Split Payment)
  const [downPayment, setDownPayment] = useState<number>(0);
  const [observations, setObservations] = useState('');
  const [installments, setInstallments] = useState(1);
  const [installmentsDown, setInstallmentsDown] = useState(1);
  const [installmentsRemaining, setInstallmentsRemaining] = useState(1);
  const [isSuccess, setIsSuccess] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const savingRef = React.useRef(false); // trava síncrona contra duplo envio da venda
  // Orçamento de origem (quando a venda veio de "Vender" em Orçamentos); fica só neste PDV
  const [sourceQuoteId, setSourceQuoteId] = useState<string | null>(null);
  const [lastSale, setLastSale] = useState<any>(null); // To store the last sale for printing
  const [variantProduct, setVariantProduct] = useState<Product | null>(null);
  const [selectedVariantId, setSelectedVariantId] = useState('');

  // Track loaded ID to prevent re-running useEffect and overwriting user changes
  const loadedSaleIdRef = React.useRef<string | null>(null);

  // Edição: a venda como foi aberta e os pagamentos lidos. O servidor recusa se um dos dois mudou.
  const [editedSale, setEditedSale] = useState<Sale | null>(null);
  const [payments, setPayments] = useState<SalePayments | null>(null);
  const [balanceDueDate, setBalanceDueDate] = useState('');
  const [editError, setEditError] = useState('');
  const [editReload, setEditReload] = useState(0);
  const [paymentsError, setPaymentsError] = useState('');
  const readPayments = async (sale: Sale) => {
    setPayments(null);
    setPaymentsError('');
    const read = await loadSalePayments(sale);
    if (loadedSaleIdRef.current !== sale.id) return; // outra venda foi aberta enquanto lia
    if (read.ok === true) setPayments(read.payments);
    else setPaymentsError(read.message);
  };

  // --- RESET FLOW WHEN NAVIGATING TO SALES FROM SIDEBAR ---
  useEffect(() => {
    // If user clicks "Vendas / PDV" in sidebar and we are NOT editing, 
    // or if we are already in SALES and they click it again, reset to POS.
    // A edição salva fica na tela de sucesso até "Nova Venda".
    if (currentView === 'SALES' && !editingSaleId && !isSuccess) {
      setStep('POS');
    }
  }, [currentView, editingSaleId]);

  // --- AUTO-LOAD SALE FOR EDITING ---
  useEffect(() => {
    // If we have an ID and it's different from the one we last loaded...
    if (editingSaleId && editingSaleId !== loadedSaleIdRef.current) {
      const sale = sales.find(s => s.id === editingSaleId);
      if (sale) {
        loadedSaleIdRef.current = editingSaleId; // Mark as loaded
        setEditedSale(sale);
        setIsSuccess(false);
        setLastSale(null);
        setBalanceDueDate('');
        readPayments(sale);

        // Populate Customer
        setCustomerName(sale.customerName);
        setCustomerPhone(sale.customerPhone || '');
        setCustomerAddress(sale.customerAddress || '');
        // A venda não guarda o CPF: busca no cadastro do cliente pelo nome (e telefone, se houver)
        const sameName = (customers || []).filter(c => c.name === sale.customerName);
        const savedCustomer = sameName.find(c => c.phone === sale.customerPhone) || sameName[0];
        setCustomerDoc(savedCustomer?.cpfCnpj || '');
        setDeliveryType(sale.deliveryType as any);
        setDeliveryDate(sale.deliveryDate || '');

        // Populate Financials
        setDiscount(sale.discount || 0);
        setIsPartialPayment(sale.paymentType === 'PARTIAL');
        setPaymentMethod(sale.paymentMethod || 'Dinheiro');
        setDownPayment(sale.downPayment || 0);
        setDownPaymentMethod(sale.downPaymentMethod || 'Dinheiro');
        setRemainingPaymentMethod(sale.remainingPaymentMethod || ''); // vazio = não informado
        setIsRemainingPaidNow(sale.remainingStatus === 'PAID');
        setInstallments(sale.cardInstallments || 1);
        setInstallmentsRemaining(sale.cardInstallments || 1);
        setObservations(sale.observations || '');

        // Populate Cart
        const loadedCart: CartItem[] = sale.items.map(item => {
          const originalProduct = products.find(p => p.id === item.productId);
          return {
            ...originalProduct, // Spread original product properties
            id: item.id || getUUID(), // Unique ID for the cart row (cartId)
            productId: item.productId, // Explicitly keep productId
            name: item.productName, // Override with sale item name
            sku: originalProduct?.sku || '',
            price: item.unitPrice, // Use unitPrice from sale item
            cost: originalProduct?.cost || 0,
            quantity: originalProduct?.quantity || 0, // This is stock quantity
            cartQty: item.quantity, // This is the quantity in the cart
            minStock: originalProduct?.minStock || 0,
            category: item.category, // Override with sale item category
            image: originalProduct?.image,
            serviceType: item.serviceType,
            serviceSpecs: item.serviceSpecs,
            description: item.description, // a do item da venda, não a do cadastro
            color: item.color,
            variantId: item.variantId || undefined,
            variantName: item.variantName || undefined,
            recordId: item.id, // Store the original sale item ID as recordId
            byOrder: item.byOrder // Persist byOrder flag
          } as CartItem;
        });
        setCart(loadedCart);
        setStep('CHECKOUT');
      }
    } else if (!editingSaleId) {
      // If editingSaleId is cleared, reset the ref so we can load again later
      loadedSaleIdRef.current = null;
    }
  }, [editingSaleId, sales, products, customers, editReload]);



  // --- HANDLE PENDING SALE (FROM QUOTE CONVERSION) ---
  useEffect(() => {
    if (pendingSale) {
      if (pendingSale.quoteId) setSourceQuoteId(pendingSale.quoteId);

      // Populate Customer
      if (pendingSale.customerName) setCustomerName(pendingSale.customerName);
      if (pendingSale.customerPhone) setCustomerPhone(pendingSale.customerPhone);
      // Phone is usually not in generic Partial<Sale> but we added it in Quote conversion logic

      // Populate Cart
      if (pendingSale.items) {
        const loadedCart: CartItem[] = pendingSale.items.map(item => {
          const originalProduct = products.find(p => p.id === item.productId);
          return {
            ...originalProduct,
            id: item.id || getUUID(), // New Cart ID
            productId: item.productId,
            name: item.productName,
            sku: originalProduct?.sku || '',
            price: item.unitPrice,
            cost: originalProduct?.cost || 0,
            quantity: originalProduct?.quantity || 0,
            cartQty: item.quantity,
            minStock: originalProduct?.minStock || 0,
            category: item.category,
            image: originalProduct?.image,
            serviceType: item.serviceType,
            serviceSpecs: item.serviceSpecs,
            variantId: item.variantId,
            variantName: item.variantName,
            // No recordId since it's a new sale
          } as CartItem;
        });
        setCart(loadedCart);
      }

      // Populate Other Fields
      if (pendingSale.discount) setDiscount(pendingSale.discount);
      if (pendingSale.observations) setObservations(pendingSale.observations);

      setStep('CHECKOUT');
      setPendingSale(null); // Clear after loading
    }
  }, [pendingSale, products, setPendingSale]);


  // New Customer Modal State
  const [showNewCustomerModal, setShowNewCustomerModal] = useState(false);
  const [newCustomerForm, setNewCustomerForm] = useState({ name: '', doc: '', phone: '', address: '' });

  // Custom Item Modal State
  const [showCustomItemModal, setShowCustomItemModal] = useState(false);
  const [customItemForm, setCustomItemForm] = useState({ name: '', price: '', observations: '' });

  // Modelo publicado da loja no item avulso: só com o módulo Produção sob medida.
  const customProductionEnabled = useStore().isModuleEnabled('custom_production');
  const [customItemSpecs, setCustomItemSpecs] = useState('');
  const [showCustomItemModel, setShowCustomItemModel] = useState(false);

  // Todo avulso começa e termina limpo: um modelo esquecido geraria uma OS que ninguém pediu.
  const toggleCustomItemModal = (open: boolean) => {
    setCustomItemForm({ name: '', price: '', observations: '' });
    setCustomItemSpecs('');
    setShowCustomItemModel(false);
    setShowCustomItemModal(open);
  };

  const confirmCustomItemModel = (_type: 'INTERNAL' | 'OUTSOURCED', specs: string) => {
    setCustomItemSpecs(specs);
    setCustomItemForm(prev => ({ ...prev, name: prev.name || parseCustomSpecs(specs)?.modelName || '' }));
    setShowCustomItemModel(false);
  };

  const handleAddCustomItem = () => {
    if (!customItemForm.name || !customItemForm.price) return alertDialog('Nome e Valor são obrigatórios');

    const price = parseFloat(customItemForm.price.toString().replace(',', '.'));
    if (isNaN(price) || price <= 0) return alertDialog('Valor inválido');

    const newItem: CartItem = {
      id: getUUID(),
      // productId is undefined for custom items
      name: customItemForm.name,
      price: price,
      cartQty: 1,
      // Dummy values to satisfy Product interface
      cost: 0,
      quantity: 999, // Infinite stock
      minStock: 0,
      sku: 'AVULSO',
      category: 'Personalizado',
      image: '',
      description: customItemForm.observations,
      entryDate: formatISO(new Date()),
      // INTERNAL faz o servidor gerar a OS com o snapshot do modelo (create_sale), como nos serviços.
      ...(customProductionEnabled && customItemSpecs ? { serviceType: 'INTERNAL' as const, serviceSpecs: customItemSpecs } : {})
    };

    setCart(prev => [...prev, newItem]);
    toggleCustomItemModal(false);
  };

  const categories = useMemo(() => ['Todos', ...Array.from(new Set(allCategories?.filter(c => c.type === 'PRODUCT').map(c => c.name) || []))], [allCategories]);
  // Início sem o módulo Boletos: sem a opção (a forma já gravada numa venda em edição continua visível).
  const paymentOptions = (current: string) =>
    withoutBoleto(['Dinheiro', 'Cartão Crédito', 'Cartão Débito', 'PIX', 'Boleto'], hideBoleto, editingSaleId ? current : null);

  /** Na edição a forma gravada sempre aparece, mesmo fora da lista atual (venda antiga). */
  const editPaymentOptions = (current: string) => {
    const options = paymentOptions(current);
    return current && !options.includes(current) ? [current, ...options] : options;
  };

  const filteredProducts = useMemo(() => products.filter(p => (selectedCategory === 'Todos' || p.category === selectedCategory) && (p.name.toLowerCase().includes(searchTerm.toLowerCase()) || p.sku.toLowerCase().includes(searchTerm.toLowerCase())) && (!onlyInStock || p.quantity > 0)), [products, selectedCategory, searchTerm, onlyInStock]);
  const filteredCustomers = useMemo(() => customerSearch ? (customers || []).filter(c => c.name.toLowerCase().includes(customerSearch.toLowerCase()) || c.cpfCnpj?.includes(customerSearch) || c.phone?.includes(customerSearch)).slice(0, 5) : [], [customers, customerSearch]);

  const subtotal = cart.reduce((acc, item) => acc + (item.price * item.cartQty), 0);
  // Desconto sempre entre 0 e o subtotal (valor negativo aumentaria o total).
  const effectiveDiscount = Math.min(Math.max(0, Number(discount) || 0), subtotal);
  const cartTotal = Math.max(0, subtotal - effectiveDiscount);
  const isEditing = !!editingSaleId && !!editedSale;
  // Edição sem mudar itens nem desconto: vale o total gravado, mesmo que ele não bata com os itens (o servidor faz igual).
  const valuesChanged = isEditing && saleValuesChanged(editedSale!, cart.map(toSaleItem), discount);
  const total = isEditing && !valuesChanged ? money(editedSale!.total) : cartTotal;
  // Limite do vendedor (D4): avisa e bloqueia antes do envio (edição de venda é só de dono/gerente).
  const { role, isPlatformAdmin, sellerDiscountLimit } = useStore();
  const discountProblem = sellerDiscountProblem({ role, isPlatformAdmin, subtotal, discount: effectiveDiscount, limitPercent: sellerDiscountLimit });
  const discountAlert = discountProblem
    ? <p role="alert" data-testid="discount-limit" className="text-sm font-semibold text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-900/30 rounded-lg p-3">{discountProblem}</p>
    : null;
  // Entrada sempre entre 0 e o total (valor negativo ou acima do total distorce o restante)
  const effectiveDownPayment = Math.min(Math.max(0, Number(downPayment) || 0), total);
  const remainingAmount = Math.max(0, total - effectiveDownPayment);

  // Edição: o pago vem do servidor e não muda; a diferença vai para o saldo.
  const paidAmount = payments?.paid ?? 0;
  const openAmount = openBalance(total, paidAmount);
  // Cobrança nova (o total subiu e não há parcela em aberto): o vencimento é escolhido aqui. Parcela que já existe mantém o dela.
  const newBalance = isEditing && !!payments && !payments.itemsLocked && !payments.openCount && openAmount > 0 && money(total) > money(editedSale!.total);
  const dueDate = openAmount <= 0 ? '' : newBalance ? balanceDueDate || deliveryDate || formatISO(new Date()) : payments?.dueDate || '';
  // Com várias parcelas, uma data só não vale para o saldo todo: a revisão e o comprovante ficam sem ela.
  const receiptDueDate = payments && payments.openCount > 1 ? '' : dueDate;
  const balanceMethod = remainingPaymentMethod || (newBalance ? 'Dinheiro' : '');
  const editProblem = valuesChanged && payments ? belowPaidProblem(total, paidAmount) : null;
  const editBlocked = isEditing && (!payments || !!editProblem || cart.length === 0);
  /** Até o servidor responder, e quando o Financeiro não confere, itens e desconto ficam como estão. */
  const valuesLocked = isEditing && (!payments || payments.itemsLocked);
  const editLimit = (line: CartItem, lines: CartItem[] = cart) => editQuantityLimit(line, lines, editedSale?.items || [], products);
  /** Variação disponível no seletor: na edição conta o que já está na venda e desconta o que está no carrinho. */
  const variantAvailable = (productId: string, variant: { id: string; quantity: number }) =>
    isEditing ? editQuantityLimit({ productId, variantId: variant.id }, cart, editedSale!.items, products) ?? 0 : Math.max(0, variant.quantity);

  const calculateFeeAmount = (amount: number, method: string, inst: number) => {
    if (!method.toLowerCase().includes('cartão')) return 0;
    const actualInst = method === 'Cartão Débito' ? 0 : inst;
    const fee = cardFees.find(f => f.installments === actualInst);
    if (!fee) return 0;
    return Math.round(amount * fee.percentage) / 100; // centavos, como o servidor (060)
  };

  const addProductToCart = (product: Product, variantId?: string) => {
    const variant = product.variants?.find(v => v.id === variantId);
    setCart(prev => {
      // If it's a service, always add as a new row to allow different configs
      if (product.category === 'Serviços') {
        return [...prev, { ...product, cartQty: 1, productId: product.id, id: `${product.id} -${getUUID()} ` }];
      }

      const exists = prev.find(item => item.productId === product.id && item.variantId === variantId && !item.serviceType);
      // Respeita o estoque disponível (mesma regra do botão +); sem estoque cadastrado, segue como encomenda
      const stock = variant ? variant.quantity : product.quantity;
      if (exists && isEditing) return prev.map(item => item.id === exists.id ? { ...item, cartQty: nextEditQuantity(item.cartQty, 1, editLimit(item, prev)) } : item);
      if (exists) return prev.map(item => item.productId === product.id && item.variantId === variantId && !item.serviceType ? { ...item, cartQty: stock > 0 ? Math.min(item.cartQty + 1, stock) : item.cartQty + 1 } : item);
      return [...prev, { ...product, price: variant?.price ?? product.price, cartQty: 1, productId: product.id, id: getUUID(), variantId, variantName: variant?.name }];
    });
  };

  const addToCart = (product: Product) => {
    // Na edição o servidor exige a variação sempre que o produto tem alguma cadastrada.
    if ((product.hasVariations || isEditing) && product.variants?.length) {
      setVariantProduct(product);
      setSelectedVariantId(product.variants.find(v => variantAvailable(product.id, v) > 0)?.id || product.variants[0].id);
      return;
    }
    addProductToCart(product);
  };

  const removeFromCart = (id: string) => setCart(prev => prev.filter(item => item.id !== id));
  const updateQuantity = (id: string, delta: number) => setCart(prev => prev.map(item => {
    if (item.id !== id) return item;
    if (isEditing) return { ...item, cartQty: nextEditQuantity(item.cartQty, delta, editLimit(item, prev)) };
    const available = item.variantId ? item.variants?.find(v => v.id === item.variantId)?.quantity : item.quantity;
    return { ...item, cartQty: Math.min(available && available > 0 ? available : item.cartQty + delta, Math.max(1, item.cartQty + delta)) };
  }));
  const updatePrice = (id: string, newPrice: number) => setCart(prev => prev.map(item => item.id === id ? { ...item, price: newPrice } : item));

  const selectCustomer = (c: Customer) => {
    setCustomerName(c.name);
    setCustomerDoc(c.cpfCnpj || '');
    setCustomerPhone(c.phone || '');
    if (c.address) { setCustomerAddress(c.address); if (deliveriesEnabled) setDeliveryType('DELIVERY'); }
    setCustomerSearch(''); setShowCustomerResults(false);
  };

  // Fluxo único: carrinho (só produtos) → dados, entrega e pagamento → revisão → finalizar.
  // O carrinho não tem atalho para a revisão: todo pedido passa pela tela de preenchimento.
  const afterServicesStep = React.useRef<SalesStep>('CHECKOUT');
  // Serviço que já estava na venda em edição mantém a configuração: só os novos passam pelo formulário.
  const needsServiceConfig = (i: CartItem) => i.category === 'Serviços' && !(isEditing && i.recordId);
  const startFinalize = () => {
    const services = cart.filter(needsServiceConfig);
    if (!customerName && deliveryType === 'PICKUP') setCustomerName('Cliente Balcão');
    afterServicesStep.current = 'CHECKOUT';
    if (services.length > 0) { setTempCartWithServices(cart); setCurrentServiceIndex(0); setShowServiceModal(true); } else setStep('CHECKOUT');
  };

  const goToConfirmation = () => {
    if (discountProblem) return alertDialog(discountProblem);
    if (!customerName || (deliveryType === 'DELIVERY' && !customerAddress)) return alertDialog('Preencha os dados do cliente.');
    setStep('CONFIRM');
  };

  const updateServiceDetails = (type: 'INTERNAL' | 'OUTSOURCED', specs: string) => {
    const serviceItemsIndices = tempCartWithServices.map((item, index) => needsServiceConfig(item) ? index : -1).filter(i => i !== -1);
    const updatedCart = [...tempCartWithServices];
    updatedCart[serviceItemsIndices[currentServiceIndex]] = { ...updatedCart[serviceItemsIndices[currentServiceIndex]], serviceType: type, serviceSpecs: specs };
    setTempCartWithServices(updatedCart);
    if (currentServiceIndex < serviceItemsIndices.length - 1) setCurrentServiceIndex(prev => prev + 1);
    else { setShowServiceModal(false); setCart(updatedCart); setStep(afterServicesStep.current); }
  };

  const processSale = async (finalCart: CartItem[]) => {
    if (savingRef.current) return;
    // Edição sem a venda ou os pagamentos lidos não grava (nem vira uma venda nova).
    if (editingSaleId && (!editedSale || !payments)) return;
    savingRef.current = true;
    setIsLoading(true);
    setEditError('');

    const saleData = {
      id: getUUID(),
      customerName: customerName || 'Cliente Balcão',
      customerPhone,
      // Na edição o endereço já gravado não se perde quando a venda é para retirada.
      customerAddress: deliveryType === 'DELIVERY' || isEditing ? customerAddress : undefined,
      deliveryType,
      date: formatBrazilDateTime(),
      items: finalCart.map(toSaleItem),
      total,
      discount: effectiveDiscount,
      paymentMethod,
      downPaymentMethod: isPartialPayment ? downPaymentMethod : undefined,
      remainingPaymentMethod: isPartialPayment ? remainingPaymentMethod : undefined,
      paymentType: isPartialPayment ? 'PARTIAL' : 'FULL',
      downPayment: isPartialPayment ? effectiveDownPayment : undefined,
      remainingAmount: isPartialPayment ? remainingAmount : undefined,
      remainingStatus: isPartialPayment ? (isRemainingPaidNow ? 'PAID' : 'PENDING') : undefined,
      status: 'COMPLETED' as const,
      observations,
      deliveryDate: deliveryDate || undefined,
      cardFeeAmount: isPartialPayment
        ? (calculateFeeAmount(effectiveDownPayment, downPaymentMethod, installmentsDown) + calculateFeeAmount(remainingAmount, remainingPaymentMethod, installmentsRemaining))
        : calculateFeeAmount(total, paymentMethod, installments),
      cardInstallments: isPartialPayment ? installmentsRemaining : installments,
      cardFeePercentage: isPartialPayment
        ? undefined // Complex for partial
        : (cardFees.find(f => f.installments === (paymentMethod === 'Cartão Débito' ? 0 : installments))?.percentage)
    };

    let success = false;
    try {
      if (isEditing) {
        const edited: Sale = {
          ...editedSale!,
          customerName: saleData.customerName, customerPhone, customerAddress, deliveryType, deliveryDate: saleData.deliveryDate,
          items: saleData.items, total: money(cartTotal), discount: money(effectiveDiscount), paymentMethod, observations,
          remainingPaymentMethod: openAmount > 0 ? balanceMethod : editedSale!.remainingPaymentMethod,
        };
        // Forma de pagamento só vai quando mudou ou quando o saldo está sendo criado agora.
        const methodChanged = paymentMethod !== (editedSale!.paymentMethod || 'Dinheiro');
        const balanceMethodChanged = openAmount > 0 && balanceMethod !== (editedSale!.remainingPaymentMethod || '');
        const outcome = await updateSale({
          ...edited,
          paymentMethod: methodChanged ? paymentMethod : undefined,
          remainingPaymentMethod: newBalance || balanceMethodChanged ? balanceMethod : undefined,
        }, { total: editedSale!.total, paid: paidAmount }, newBalance ? dueDate : null);
        if (outcome.ok === false) {
          setEditError(outcome.message);
          if (outcome.code === 'SALE_CHANGED') {
            // Recarrega o formulário com a venda atual (a store já buscou os dados).
            loadedSaleIdRef.current = null;
            setEditReload(n => n + 1);
          }
          return;
        }
        // O comprovante usa os valores que o servidor gravou.
        const paid = Number(outcome.result?.paid ?? paidAmount);
        const open = Math.max(0, Number(outcome.result?.open ?? openAmount));
        setLastSale({
          ...edited,
          total: Number(outcome.result?.total ?? total),
          paymentType: open > 0 ? 'PARTIAL' : edited.paymentType,
          downPayment: paid, remainingAmount: open, remainingStatus: open > 0 ? 'PENDING' : 'PAID',
          downPaymentMethod: edited.downPaymentMethod || edited.paymentMethod,
          edit: { paid, open, dueDate: receiptDueDate },
        });
        setIsSuccess(true);
        setCart([]);
        setEditedSale(null);
        setEditingSaleId(null);
        return;
      } else {
        success = await addSale(saleData);
      }

      if (success) {
        // Venda criada a partir de um orçamento: grava o vínculo orçamento → venda
        if (sourceQuoteId) {
          await linkQuoteToSale(sourceQuoteId, saleData.id);
          setSourceQuoteId(null);
        }
        setLastSale(saleData);
        setIsSuccess(true);
        setCart([]); // limpa o carrinho: evita que o PDV volte com a venda já salva
      }
    } catch (err) {
      console.error('Erro ao processar venda:', err);
    } finally {
      savingRef.current = false;
      setIsLoading(false);
    }
  };

  const resetSalesFlow = () => {
    setStep('POS'); setCart([]); setDiscount(0); setCustomerName(''); setCustomerDoc(''); setCustomerPhone(''); setCustomerAddress(''); setDeliveryType('PICKUP'); setDeliveryDate(''); setIsPartialPayment(false); setDownPayment(0); setObservations(''); setIsSuccess(false); setLastSale(null);
    setEditingSaleId(null); setSourceQuoteId(null); setEditedSale(null); setPayments(null); setPaymentsError(''); setBalanceDueDate(''); setRemainingPaymentMethod('Cartão Crédito'); setEditError('');
  };

  const handleSaveNewCustomer = () => {
    if (!newCustomerForm.name) return alertDialog('Nome é obrigatório');
    const docProblemFound = docProblem(newCustomerForm.doc);
    if (docProblemFound) return alertDialog(docProblemFound);
    const docOwner = findDocOwner(newCustomerForm.doc, customers || []);
    if (docOwner) return alertDialog(`Este CPF/CNPJ já está cadastrado para ${docOwner.name}.`);

    const newCustomer: Customer = {
      id: getUUID(),
      name: newCustomerForm.name,
      cpfCnpj: newCustomerForm.doc,
      phone: newCustomerForm.phone,
      address: newCustomerForm.address
    };

    addCustomer(newCustomer);
    selectCustomer(newCustomer);
    setShowNewCustomerModal(false);
    setNewCustomerForm({ name: '', doc: '', phone: '', address: '' });
  };

  const serviceItems = tempCartWithServices.filter(needsServiceConfig);

  // Revisão: carrinho ao vivo. Sucesso: a venda gravada (o carrinho já foi limpado).
  const liveView: ConfirmView = {
    customer: { name: customerName, phone: customerPhone, address: customerAddress, doc: customerDoc },
    items: cart,
    payment: { method: paymentMethod, downMethod: downPaymentMethod, remainingMethod: remainingPaymentMethod, type: isPartialPayment ? 'PARTIAL' : 'FULL', discount: effectiveDiscount, downPayment, total, remainingAmount, edit: isEditing ? { paid: paidAmount, open: openAmount, dueDate: receiptDueDate } : undefined },
    deliveryType,
  };
  const confirmView = isSuccess && lastSale ? summaryFromSale(lastSale, customerDoc) : liveView;

  return (
    <>
      <Modal isOpen={!!variantProduct} onClose={() => setVariantProduct(null)} title="Selecionar variação">
        {variantProduct && (
          <div className="space-y-4">
            <p className="font-bold text-wine-900 dark:text-white">{variantProduct.name}</p>
            <Select label="Variação" value={selectedVariantId} onChange={e => setSelectedVariantId(e.target.value)}>
              {variantProduct.variants?.map(v => <option key={v.id} value={v.id} disabled={variantAvailable(variantProduct.id, v) <= 0}>{v.name} — {variantAvailable(variantProduct.id, v)} disponível(is)</option>)}
            </Select>
            <p className="text-sm text-wine-ink dark:text-wine-300">Estoque disponível: {variantProduct.variants?.filter(v => v.id === selectedVariantId).map(v => variantAvailable(variantProduct.id, v))[0] || 0} unidade(s)</p>
            <div className="flex justify-end gap-2"><Button variant="outline" onClick={() => setVariantProduct(null)}>Cancelar</Button><Button disabled={!variantProduct.variants?.find(v => v.id === selectedVariantId && variantAvailable(variantProduct.id, v) > 0)} onClick={() => { addProductToCart(variantProduct, selectedVariantId); setVariantProduct(null); }}>Adicionar</Button></div>
          </div>
        )}
      </Modal>

      {showServiceModal && serviceItems[currentServiceIndex] && (
        <Modal isOpen={showServiceModal} onClose={() => setShowServiceModal(false)} title="Configuração de Serviço">
          {/* key por posição: cada serviço começa com o próprio estado, sem herdar o anterior */}
          <ServiceConfigForm key={currentServiceIndex} item={serviceItems[currentServiceIndex]} onConfirm={updateServiceDetails} />
        </Modal>
      )}

      {/* QUICK CUSTOMER MODAL */}
      <Modal isOpen={showNewCustomerModal} onClose={() => setShowNewCustomerModal(false)} title="Novo Cliente Rápido">
        <div className="space-y-4">
          <Input label="Nome *" value={newCustomerForm.name} onChange={e => setNewCustomerForm({ ...newCustomerForm, name: e.target.value })} autoFocus />
          <Input label="CPF/CNPJ" value={newCustomerForm.doc} onChange={e => setNewCustomerForm({ ...newCustomerForm, doc: formatCpfCnpj(e.target.value) })} />
          <Input label="Telefone" value={newCustomerForm.phone} onChange={e => setNewCustomerForm({ ...newCustomerForm, phone: formatPhone(e.target.value) })} maxLength={15} />
          <Input label="Endereço Completo" value={newCustomerForm.address} onChange={e => setNewCustomerForm({ ...newCustomerForm, address: e.target.value })} />
          <div className="flex justify-end gap-2 pt-4">
            <Button variant="outline" onClick={() => setShowNewCustomerModal(false)}>Cancelar</Button>
            <Button onClick={handleSaveNewCustomer}>Salvar e Selecionar</Button>
          </div>
        </div>
      </Modal>

      {/* CUSTOM ITEM MODAL */}
      <Modal isOpen={showCustomItemModal} onClose={() => toggleCustomItemModal(false)} title="Adicionar Item Avulso">
        <div className="space-y-4">
          <div className="bg-amber-50 text-amber-800 p-3 rounded-lg text-sm border border-amber-200 flex items-center gap-2">
            <AlertCircle size={16} />
            Este item não será descontado do estoque.
          </div>
          <Input
            label="Descrição do Item / Serviço *"
            value={customItemForm.name}
            onChange={e => setCustomItemForm({ ...customItemForm, name: e.target.value })}
            autoFocus
          />
          <Input
            label="Valor Unitário (R$) *"
            type="number"
            value={customItemForm.price}
            onChange={e => setCustomItemForm({ ...customItemForm, price: e.target.value })}
          />
          <Input
            label="Detalhes / Observações"
            value={customItemForm.observations}
            onChange={e => setCustomItemForm({ ...customItemForm, observations: e.target.value })}
          />
          {customProductionEnabled && (
            <div className="p-3 rounded-lg border border-dashed border-wine-300 dark:border-slate-600 flex flex-wrap items-center justify-between gap-2">
              <div className="text-sm">
                <p className="font-bold text-wine-900 dark:text-white">Modelo da loja (opcional)</p>
                <p className="text-xs text-wine-ink dark:text-slate-300">{itemModelLabel(customItemSpecs) || 'Com um modelo, a venda gera a ordem de produção.'}</p>
              </div>
              <div className="flex gap-2">
                {customItemSpecs && <Button variant="ghost" size="sm" onClick={() => setCustomItemSpecs('')}>Remover modelo</Button>}
                <Button variant="outline" size="sm" onClick={() => setShowCustomItemModel(true)}>{customItemSpecs ? 'Alterar modelo' : 'Escolher modelo'}</Button>
              </div>
            </div>
          )}
          <div className="flex justify-end gap-2 pt-4">
            <Button variant="outline" onClick={() => toggleCustomItemModal(false)}>Cancelar</Button>
            <Button onClick={handleAddCustomItem}>Adicionar ao Carrinho</Button>
          </div>
        </div>
      </Modal>

      <Modal isOpen={customProductionEnabled && showCustomItemModal && showCustomItemModel} onClose={() => setShowCustomItemModel(false)} title="Modelo do Item Avulso">
        <ServiceConfigForm
          item={{ name: customItemForm.name || 'Item avulso', category: 'Personalizado' } as Product}
          initialSpecs={customItemSpecs || undefined}
          modelOnly
          onConfirm={confirmCustomItemModel}
        />
      </Modal>

      {step === 'CONFIRM' ? (
        <ConfirmationView customer={confirmView.customer} items={confirmView.items} payment={confirmView.payment} deliveryType={confirmView.deliveryType} observations={observations} isSuccess={isSuccess} isLoading={isLoading} onBack={() => setStep('CHECKOUT')} onConfirm={() => processSale(cart)} onReset={resetSalesFlow} error={editError} />
      ) : step === 'CHECKOUT' ? (
        <div className="max-w-5xl mx-auto space-y-6 pb-20 animate-fade-in text-black dark:text-white">
          <div className="flex justify-between items-center">
            <button disabled={valuesLocked} onClick={() => setStep('POS')} className="flex items-center gap-2 text-wine-ink dark:text-wine-300 hover:underline disabled:opacity-50 disabled:no-underline disabled:cursor-not-allowed">
              <ArrowLeft size={20} /> Voltar para Produtos
            </button>
            {editingSaleId && (
              <Button variant="ghost" className="text-red-600 dark:text-red-500 hover:bg-red-50 flex items-center gap-2" onClick={resetSalesFlow}>
                <X size={18} /> Cancelar Edição
              </Button>
            )}
          </div>
          {editError && <EditError message={editError} />}
          {isEditing && !!payments?.warnings.length && (
            <div role="status" data-testid="sale-edit-warning" className="text-sm font-semibold text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-900/30 rounded-lg p-3">
              {payments.warnings.map(w => <p key={w}>{w}</p>)}
              {payments.itemsLocked && <p className="font-normal">O Financeiro não confere com a venda, por isso os itens e o desconto estão bloqueados.</p>}
            </div>
          )}
          <div className="grid grid-cols-1 md:grid-cols-12 gap-6">
            <div className="md:col-span-7 space-y-6">
              <Card title="1. Dados do Cliente">
                <div className="space-y-4">
                  <div className="relative">
                    <div className="flex gap-2">
                      <input className="w-full p-2 border rounded" placeholder="Buscar cliente..." value={customerSearch} onChange={e => { setCustomerSearch(e.target.value); setShowCustomerResults(true); }} />
                      <Button onClick={() => setShowNewCustomerModal(true)} title="Novo Cliente" className="px-3"><Plus size={20} /></Button>
                    </div>
                    {showCustomerResults && filteredCustomers.length > 0 && (
                      <div className="absolute w-full bg-white dark:bg-slate-800 border rounded mt-1 z-50">
                        {filteredCustomers.map(c => <div key={c.id} onClick={() => selectCustomer(c)} className="p-2 hover:bg-wine-50 cursor-pointer">{c.name}</div>)}
                      </div>
                    )}
                  </div>
                  <Input label="Nome *" value={customerName} onChange={e => setCustomerName(e.target.value)} />
                  <Input label="Doc (CPF/CNPJ)" value={customerDoc} onChange={e => setCustomerDoc(formatCpfCnpj(e.target.value))} />
                  <Input label="Telefone" value={customerPhone} onChange={e => setCustomerPhone(formatPhone(e.target.value))} maxLength={15} />
                  {deliveriesEnabled && (
                    <div className="grid grid-cols-2 gap-4">
                      <Button variant={deliveryType === 'PICKUP' ? 'primary' : 'outline'} onClick={() => setDeliveryType('PICKUP')}>Retirada</Button>
                      <Button variant={deliveryType === 'DELIVERY' ? 'primary' : 'outline'} onClick={() => setDeliveryType('DELIVERY')}>Entrega</Button>
                    </div>
                  )}
                  <div className="grid grid-cols-2 gap-4">
                    <Input
                      label="Data de Entrega / Retirada"
                      type="date"
                      value={deliveryDate}
                      onChange={e => setDeliveryDate(e.target.value)}
                    />
                    {deliveryType === 'DELIVERY' && <Input label="Endereço" value={customerAddress} onChange={e => setCustomerAddress(e.target.value)} />}
                  </div>
                </div>
              </Card>
              <Card title="2. Pagamento & Obs">
                <div className="space-y-4">
                  {isEditing ? (
                    <>
                        <div className="grid grid-cols-2 gap-4 p-4 bg-wine-50 dark:bg-slate-700/50 rounded-lg border border-wine-100 dark:border-slate-600" data-testid="edit-payments">
                          <div><p className="text-xs font-bold text-wine-ink dark:text-slate-300">Já pago</p><p className="text-lg font-black text-emerald-700 dark:text-emerald-400">{payments ? `R$ ${formatCurrency(paidAmount)}` : paymentsError ? '—' : 'Conferindo…'}</p></div>
                          <div><p className="text-xs font-bold text-wine-ink dark:text-slate-300">A receber</p><p className="text-lg font-black text-amber-800 dark:text-amber-300">{payments ? `R$ ${formatCurrency(openAmount)}` : paymentsError ? '—' : 'Conferindo…'}</p></div>
                          <p className="col-span-2 text-xs text-wine-ink dark:text-slate-300">O valor já pago não muda. A diferença vai para o saldo a receber.</p>
                          {paymentsError && (
                            <div className="col-span-2 space-y-2">
                              <EditError message={paymentsError} />
                              <Button variant="outline" onClick={() => readPayments(editedSale!)}>Conferir de novo</Button>
                            </div>
                          )}
                        </div>
                      {editedSale!.paymentType !== 'PARTIAL' && (
                        <Select label="Método de Pagamento" value={paymentMethod} onChange={e => setPaymentMethod(e.target.value)}>
                          {editPaymentOptions(paymentMethod).map(m => <option key={m} value={m}>{m}</option>)}
                        </Select>
                      )}
                      {payments && openAmount > 0 && (
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                          <Select label="Método do saldo" value={balanceMethod} onChange={e => setRemainingPaymentMethod(e.target.value)}>
                            {!balanceMethod && <option value="">Não informado</option>}
                            {editPaymentOptions(balanceMethod).map(m => <option key={m} value={m}>{m}</option>)}
                          </Select>
                          {newBalance && <Input label="Vencimento do saldo" type="date" value={dueDate} onChange={e => setBalanceDueDate(e.target.value)} />}
                          {payments.openCount > 0 && <p className="text-sm text-wine-ink dark:text-slate-300 self-end">{payments.openCount > 1
                            ? `${payments.openCount} parcelas em aberto${dueDate ? `, a última com vencimento em ${formatDisplayDate(dueDate)}` : ''}. ${payments.itemsLocked ? '' : 'A diferença é ajustada a partir da última. '}`
                            : dueDate ? `Vencimento do saldo: ${formatDisplayDate(dueDate)}. ` : ''}Para mudar a data, use o Financeiro.</p>}
                        </div>
                      )}
                    </>
                  ) : (<>
                  <div className="flex items-center gap-4 mb-2">
                    <label className="flex items-center gap-2 cursor-pointer text-sm font-bold text-wine-700">
                      <input type="checkbox" className="rounded text-wine-900" checked={isPartialPayment} onChange={e => setIsPartialPayment(e.target.checked)} />
                      Pagamento Parcial (Entrada + Saldo)
                    </label>
                  </div>

                  {isPartialPayment ? (
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4 animate-fade-in p-4 bg-wine-50 dark:bg-slate-700/50 rounded-lg border border-wine-100 dark:border-slate-600">
                      <div className="space-y-4">
                        <Select label="Método da Entrada" value={downPaymentMethod} onChange={e => setDownPaymentMethod(e.target.value)}>
                          {paymentOptions(downPaymentMethod).map(m => <option key={m} value={m}>{m}</option>)}
                        </Select>
                        {downPaymentMethod === 'Cartão Crédito' && (
                          <Select label="Parcelas (Entrada)" value={installmentsDown} onChange={e => setInstallmentsDown(Number(e.target.value))}>
                            {[...Array(12)].map((_, i) => (
                              <option key={i + 1} value={i + 1}>{i + 1}x</option>
                            ))}
                          </Select>
                        )}
                        <Input label="Valor da Entrada" type="number" min={0} max={total} value={downPayment} onChange={e => setDownPayment(Math.min(Math.max(0, Number(e.target.value) || 0), total))} />
                        {downPaymentMethod.toLowerCase().includes('cartão') && (
                          <div className="p-2 bg-white dark:bg-slate-800 rounded border border-wine-100 text-xs text-wine-ink dark:text-wine-600">
                            Taxa estimada: R$ {formatCurrency(calculateFeeAmount(downPayment, downPaymentMethod, installmentsDown))}
                          </div>
                        )}
                      </div>
                      <div className="space-y-4">
                        <Select label="Método do Restante" value={remainingPaymentMethod} onChange={e => setRemainingPaymentMethod(e.target.value)}>
                          {paymentOptions(remainingPaymentMethod).map(m => <option key={m} value={m}>{m}</option>)}
                        </Select>
                        {remainingPaymentMethod === 'Cartão Crédito' && (
                          <Select label="Parcelas (Restante)" value={installmentsRemaining} onChange={e => setInstallmentsRemaining(Number(e.target.value))}>
                            {[...Array(12)].map((_, i) => (
                              <option key={i + 1} value={i + 1}>{i + 1}x</option>
                            ))}
                          </Select>
                        )}
                        <Input label="Valor Restante" type="number" value={remainingAmount} disabled />
                        {remainingPaymentMethod.toLowerCase().includes('cartão') && (
                          <div className="p-2 bg-white dark:bg-slate-800 rounded border border-wine-100 text-xs text-wine-ink dark:text-wine-600">
                            Taxa estimada: R$ {formatCurrency(calculateFeeAmount(remainingAmount, remainingPaymentMethod, installmentsRemaining))}
                          </div>
                        )}
                      </div>
                      <div className="md:col-span-2 flex gap-4 p-2 bg-white dark:bg-slate-800 rounded border border-wine-100 dark:border-slate-600">
                        <label className="flex items-center gap-2 cursor-pointer">
                          <input type="radio" name="remainingStatus" checked={isRemainingPaidNow} onChange={() => setIsRemainingPaidNow(true)} className="text-wine-900" />
                          <span className="text-sm font-bold">Pago Agora (Divisão de Pagamento)</span>
                        </label>
                        <label className="flex items-center gap-2 cursor-pointer">
                          <input type="radio" name="remainingStatus" checked={!isRemainingPaidNow} onChange={() => setIsRemainingPaidNow(false)} className="text-wine-900" />
                          <span className="text-sm font-bold text-wine-ink dark:text-wine-600">Pagar na Entrega/Futuro</span>
                        </label>
                      </div>
                    </div>
                  ) : (
                    <div className="space-y-4">
                      <Select label="Método de Pagamento" value={paymentMethod} onChange={e => setPaymentMethod(e.target.value)}>
                        {paymentOptions(paymentMethod).map(m => <option key={m} value={m}>{m}</option>)}
                      </Select>
                      {paymentMethod === 'Cartão Crédito' && (
                        <Select label="Parcelas" value={installments} onChange={e => setInstallments(Number(e.target.value))}>
                          {[...Array(24)].map((_, i) => (
                            <option key={i + 1} value={i + 1}>{i + 1}x</option>
                          ))}
                        </Select>
                      )}
                      {paymentMethod.toLowerCase().includes('cartão') && (
                        <div className="p-3 bg-wine-50 dark:bg-slate-700/50 rounded-lg border border-wine-100 text-sm text-wine-900 dark:text-white flex justify-between">
                          <span>Taxa de Cartão Estimada:</span>
                          <span className="font-bold">R$ {formatCurrency(calculateFeeAmount(total, paymentMethod, installments))}</span>
                        </div>
                      )}
                    </div>
                  )}
                  </>)}
                  <Input label="Desconto" type="number" disabled={valuesLocked} min={0} max={subtotal} value={discount} onChange={e => setDiscount(Math.min(Math.max(0, Number(e.target.value) || 0), subtotal))} />
                  {discountAlert}
                  {editProblem && <EditError message={editProblem} />}
                  <textarea className="w-full p-2 border rounded h-24" placeholder="Obs..." value={observations} onChange={e => setObservations(e.target.value)} />
                </div>
              </Card>
            </div>
            <div className="md:col-span-5">
              <Card title="Resumo">
                <div className="space-y-4">
                  {cart.map(item => (
                    <div key={item.id} className="flex justify-between border-b pb-2">
                      <span>{item.cartQty}x {item.name}{item.variantName && !item.name.includes(item.variantName) ? ` (${item.variantName})` : ''}</span>
                      <span>R$ {formatCurrency(item.price * item.cartQty)}</span>
                    </div>
                  ))}
                  <div className="flex justify-between font-bold text-xl pt-4"><span>Total</span><span>R$ {formatCurrency(total)}</span></div>
                  <Button className="w-full h-14 text-lg font-bold" disabled={!!discountProblem || editBlocked} onClick={() => {
                    setEditError('');
                    if (editingSaleId) {
                      if (!customerName || (deliveryType === 'DELIVERY' && !customerAddress)) return alertDialog('Preencha os dados do cliente.');
                      // A venda é gravada só na confirmação (evita processar duas vezes)
                      setStep('CONFIRM');
                    } else {
                      goToConfirmation();
                    }
                  }}>
                    {editingSaleId ? (
                      <span className="flex items-center gap-2">
                        <Check size={24} /> SALVAR VENDA
                      </span>
                    ) : (
                      'Revisar Pedido'
                    )}
                  </Button>
                </div>
              </Card>
            </div>
          </div>
        </div>
      ) : (
        <div className="flex flex-col lg:flex-row gap-6 lg:h-[calc(100vh-140px)]">
          <div className="lg:flex-1 flex flex-col gap-4 lg:overflow-hidden">
            {/* SEARCH & FILTERS */}
            <div className="flex justify-between items-center mb-2 px-1">
              <h2 className="text-xl font-bold text-wine-900 dark:text-white uppercase tracking-tight">Seleção de Produtos</h2>
              {editingSaleId && (
                <Button variant="ghost" size="sm" className="text-red-600 dark:text-red-500 hover:bg-red-50 flex items-center gap-1" onClick={resetSalesFlow}>
                  <X size={14} /> Cancelar Edição
                </Button>
              )}
            </div>
            <Card className="p-4 lg:sticky top-0 z-10 bg-white/95 backdrop-blur">
              <div className="flex flex-col gap-4 w-full max-w-6xl mx-auto">
                <div className="relative w-full max-w-5xl mx-auto">
                  <Search className="absolute left-3 top-2.5 text-gray-400" size={20} />
                  <input
                    className="w-full pl-10 p-2 border rounded bg-white dark:bg-slate-700 dark:border-slate-600 dark:text-white outline-none focus:ring-2 focus:ring-wine-500"
                    placeholder="Buscar produtos..."
                    aria-label="Buscar produtos"
                    value={searchTerm}
                    onChange={e => setSearchTerm(e.target.value)}
                  />
                </div>



                <div className="flex items-center justify-center">
                  <Toggle checked={onlyInStock} onChange={setOnlyInStock} label="Apenas em estoque" />
                </div>

                <div className="flex justify-center gap-2 overflow-x-auto pb-2 custom-scrollbar">
                  {categories.map(cat => (
                    <button
                      key={cat}
                      onClick={() => setSelectedCategory(cat)}
                      className={`px-4 py-2 rounded-full text-sm font-medium whitespace-nowrap transition-colors ${selectedCategory === cat ? 'bg-wine-900 text-white' : 'bg-gray-100 dark:bg-slate-700 text-gray-700 dark:text-gray-300 hover:bg-gray-200 dark:hover:bg-slate-600'}`}
                    >
                      {cat}
                    </button>
                  ))}
                </div>
              </div>
            </Card>
            <div className="lg:flex-1 lg:overflow-y-auto lg:pr-2 grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
              {/* ITEM AVULSO CARD */}
              <div
                role="button" tabIndex={0} aria-label="Adicionar item avulso"
                onKeyDown={onEnterOrSpace(() => toggleCustomItemModal(true))}
                onClick={() => toggleCustomItemModal(true)}
                className="outline-none focus-visible:ring-2 focus-visible:ring-wine-500 bg-white dark:bg-slate-800 p-4 rounded-xl border-2 border-dashed border-wine-300 hover:bg-wine-50 dark:hover:bg-slate-700 cursor-pointer flex flex-col items-center justify-center gap-4 min-h-[200px] group transition-all"
              >
                <div className="w-16 h-16 bg-wine-100 rounded-full flex items-center justify-center text-wine-ink dark:text-wine-600 group-hover:scale-110 transition-transform">
                  <Plus size={32} />
                </div>
                <div className="text-center">
                  <h3 className="font-bold text-lg text-wine-700 dark:text-wine-300">Item Avulso</h3>
                  <p className="text-sm text-gray-600 dark:text-gray-400">Adicionar produto sem estoque</p>
                </div>
                <div className="mt-2 text-wine-ink dark:text-wine-300 font-bold">
                  R$ 0,00
                </div>
              </div>

              {filteredProducts.map(p => (
                <div key={p.id} role="button" tabIndex={0} aria-label={`Adicionar ${p.name} ao carrinho, R$ ${formatCurrency(p.price)}`} onKeyDown={onEnterOrSpace(() => addToCart(p))} onClick={() => addToCart(p)} className="outline-none focus-visible:ring-2 focus-visible:ring-wine-500 bg-white dark:bg-slate-800 p-4 rounded-xl border hover:shadow-md cursor-pointer flex flex-col h-fit gap-4">
                  <div>
                    {p.image && <img src={p.image} alt={p.name} className="w-full h-32 object-cover rounded-lg mb-2" />}
                    <h3 className="font-bold line-clamp-2">{p.name}</h3>
                    <p className="text-sm text-gray-600 dark:text-gray-400">{p.category}</p>
                  </div>
                  <div className="flex justify-between items-center"><span className="font-bold text-lg">R$ {formatCurrency(p.price)}</span><Plus size={20} className="text-wine-900" /></div>
                </div>
              ))}
            </div>
          </div >
          <div className="w-full lg:w-[400px] flex flex-col bg-white dark:bg-slate-800 border-l shadow-xl">
            <div className="p-4 bg-wine-900 text-white flex justify-between font-bold"><div className="flex items-center gap-2"><ShoppingCart /> Carrinho</div><span>{cart.length} itens</span></div>
            <div className="flex-1 overflow-y-auto p-4 space-y-3">
              {cart.length === 0 ? <EmptyState icon={<ShoppingCart size={36} />} title="Carrinho vazio" description="Clique em um produto para começar a venda." /> : cart.map(item => (
                <div key={item.id} className="p-3 border rounded-lg space-y-2">
                  <div className="flex justify-between items-center">
                    <div className="flex-1">
                      <p className="font-bold text-sm truncate">{item.name}</p>
                      {itemModelLabel(item.serviceSpecs) && <p className="text-xs text-wine-ink dark:text-slate-300 truncate">Modelo: {itemModelLabel(item.serviceSpecs)}</p>}
                      {isEditing && item.variantName && <p className="text-xs text-wine-ink dark:text-slate-300 truncate">{item.variantName}</p>}
                      <div className="flex items-center gap-1 mt-1">
                        <span className="text-xs text-gray-500">R$</span>
                        <input
                          type="number"
                          className="w-20 text-xs border rounded p-1"
                          aria-label={`Preço de ${item.name}`}
                          value={item.price}
                          onChange={e => updatePrice(item.id, Number(e.target.value))}
                        />
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <button aria-label={`Diminuir quantidade de ${item.name}`} title="Diminuir quantidade" onClick={() => updateQuantity(item.id, -1)} className="inline-flex items-center justify-center w-8 h-8 border rounded"><Minus size={12} /></button>
                      <span className="w-4 text-center">{item.cartQty}</span>
                      <button aria-label={`Aumentar quantidade de ${item.name}`} title="Aumentar quantidade" onClick={() => updateQuantity(item.id, 1)} className="inline-flex items-center justify-center w-8 h-8 border rounded"><Plus size={12} /></button>
                      <button aria-label={`Remover ${item.name} do carrinho`} title="Remover do carrinho" onClick={() => removeFromCart(item.id)} className="inline-flex items-center justify-center w-8 h-8 text-red-600 dark:text-red-500"><Trash size={16} /></button>
                    </div>
                  </div>
                  {isEditing && editLimit(item) !== null && item.cartQty >= editLimit(item)! && (
                    <p role="status" className="text-xs text-amber-800 dark:text-amber-300">Máximo disponível: {editLimit(item)} (estoque + o que já está nesta venda).</p>
                  )}
                </div>
              ))}
            </div>
            <div className="p-4 border-t space-y-3 max-h-[60%] overflow-y-auto">
              {discountAlert}
              {effectiveDiscount > 0 && <div className="flex justify-between text-sm text-gray-500"><span>Subtotal</span><span>R$ {formatCurrency(subtotal)}</span></div>}
              <div className="flex justify-between font-bold text-xl"><span>Total</span><span>R$ {formatCurrency(total)}</span></div>
              <Button className="w-full h-12" disabled={cart.length === 0 || !!discountProblem} onClick={() => startFinalize()}>
                Continuar <ArrowRight className="ml-2" />
              </Button>
            </div>
          </div>
        </div >
      )}

      {/* Printable Order - Optimized for Single Page */}
      <div id="printable-order" className="hidden print:block text-black">
        {lastSale && (
          <div className="w-full h-full font-sans leading-tight p-4 max-w-[210mm] mx-auto">
            <style>{`
              @media print {
                @page { margin: 0; size: auto; }
                body * { visibility: hidden !important; height: 0 !important; overflow: hidden !important; }
                #printable-order, #printable-order * { visibility: visible !important; height: auto !important; overflow: visible !important; }
                #printable-order {
                  position: absolute !important;
                  left: 0 !important;
                  top: 0 !important;
                  width: 100vw !important;
                  min-height: 100vh !important;
                  z-index: 9999 !important;
                  background: white !important;
                  padding: 20mm !important;
                  box-sizing: border-box !important;
                }
              }
            `}</style>
            {/* Header Compacto */}
            <div className="flex justify-between items-start mb-2 border-b-2 border-black pb-2">
              <div>
                <h1 className="text-xl font-bold uppercase tracking-widest mb-1">{companySettings.name}</h1>
                <p>{companySettings.address} | {companySettings.phone}</p>
                <p>CNPJ: {companySettings.cnpj}</p>
              </div>
              <div className="text-right">
                <h2 className="text-lg font-bold">PEDIDO #{lastSale.id.slice(0, 6)}</h2>
                <p>{new Date(lastSale.date).toLocaleDateString()} {new Date().toLocaleTimeString().slice(0, 5)}</p>
              </div>
            </div>

            {/* Customer Compacto */}
            <div className="mb-2 p-2 border border-black rounded-md flex justify-between bg-gray-50">
              <div>
                <p><span className="font-bold">Cliente:</span> {lastSale.customerName}</p>
                <p><span className="font-bold">Doc:</span> {customerDoc || 'N/A'}</p>
              </div>
              <div className="text-right">
                <p><span className="font-bold">Tel:</span> {lastSale.customerPhone}</p>
                <p><span className="font-bold">Entrega:</span> {lastSale.deliveryType === 'DELIVERY' ? 'Domicílio' : 'Retirada'}</p>
                {lastSale.deliveryDate && (
                  <p><span className="font-bold">Data Prevista:</span> {new Date(lastSale.deliveryDate).toLocaleDateString()}</p>
                )}
              </div>
            </div>
            {lastSale.deliveryType === 'DELIVERY' && (
              <div className="mb-2 px-2 italic text-[10px]">End: {lastSale.customerAddress}</div>
            )}

            {/* Items Table Compacta */}
            <div className="flex-1 mb-2">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-black text-[10px] uppercase">
                    <th className="py-1">Qtd</th>
                    <th className="py-1">Item / Detalhes</th>
                    <th className="py-1 text-right">Unit.</th>
                    <th className="py-1 text-right">Total</th>
                  </tr>
                </thead>
                <tbody className="text-[10px]">
                  {lastSale.items.map((item: any, i: number) => (
                    <tr key={i} className="border-b border-gray-200">
                      <td className="py-1 w-8 align-top font-bold">{item.quantity}x</td>
                      <td className="py-1 align-top">
                        <div className="font-bold">{item.productName}</div>
                        {item.description && <div className="text-[9px] text-gray-600 italic leading-tight mb-1">{item.description}</div>}
                        {(item.category === 'Serviços' || item.serviceType === 'INTERNAL') && item.serviceSpecs && (() => {
                          try {
                            const s = JSON.parse(item.serviceSpecs);
                            return (
                              <div className="ml-2 text-[9px] text-gray-600 grid grid-cols-2 gap-x-2">
                                {itemModelLabel(item.serviceSpecs) && <span>MODELO: {itemModelLabel(item.serviceSpecs)}</span>}
                                {s.foam && <span>ESP: {s.foam.join(', ')}</span>}
                                {s.arm?.types && <span>BRÇ: {s.arm.types.join(', ')}</span>}
                                {s.seatConfig?.types && <span>ASS: {s.seatConfig.types.join(', ')}</span>}
                                {s.backrestConfig?.types && <span>ENC: {s.backrestConfig.types.join(', ')}</span>}
                                {s.modules && <span>MOD: {s.modules.join('+')}</span>}
                                {s.observations && <div className="col-span-2 italic">Obs: {s.observations}</div>}
                              </div>
                            );
                          } catch (e) { return null; }
                        })()}
                      </td>
                      <td className="py-1 text-right align-top">{formatCurrency(item.unitPrice)}</td>
                      <td className="py-1 text-right align-top font-bold">{formatCurrency(item.quantity * item.unitPrice)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Financial Summary Footer */}
            <div className="border-t-2 border-black pt-2 mb-4">
              <div className="flex justify-end gap-8 text-sm">
                <div className="text-right">
                  <p>Subtotal: R$ {formatCurrency(lastSale.items.reduce((a: number, b: any) => a + (b.quantity * b.unitPrice), 0))}</p>
                  <p>Desconto: - R$ {formatCurrency(lastSale.discount)}</p>
                  <p className="font-bold text-lg border-t border-black mt-1">TOTAL: R$ {formatCurrency(lastSale.total)}</p>
                </div>
              </div>
              <div className="mt-2 text-[10px] flex gap-4 bg-gray-100 p-2 rounded">
                <div>
                  <span className="font-bold">Forma de Pagamento:</span> {lastSale.paymentType === 'PARTIAL' ? 'Parcial / Entrada + Resto' : 'Integral / À Vista'}
                </div>
                {lastSale.paymentType === 'PARTIAL' && (
                  <>
                    <div><span className="font-bold">Entrada:</span> R$ {formatCurrency(lastSale.downPayment || 0)} ({lastSale.downPaymentMethod})</div>
                    <div>
                      <span className="font-bold">Restante:</span> R$ {formatCurrency(lastSale.remainingAmount || 0)}{lastSale.remainingPaymentMethod ? ` (${lastSale.remainingPaymentMethod})` : ''}
                      <span className="ml-1 font-bold italic">[{lastSale.remainingStatus === 'PAID' ? 'PAGO' : 'PENDENTE'}]</span>
                    </div>
                  </>
                )}
                {lastSale.paymentType === 'FULL' && (
                  <div>Meio: {lastSale.paymentMethod}</div>
                )}
              </div>
            </div>

            <div className="grid grid-cols-2 gap-8 mt-auto pt-8">
              <div className="border-t border-black text-center pt-1">
                <p className="font-bold uppercase tracking-widest text-[10px]">{companySettings.name}</p>
                <p className="text-[9px]">Assinatura do Responsável</p>
              </div>
              <div className="border-t border-black text-center pt-1">
                <p className="font-bold uppercase tracking-widest text-[10px]">{lastSale.customerName}</p>
                <p className="text-[9px]">Assinatura do Cliente</p>
              </div>
            </div>

            <div className="text-center text-[8px] text-gray-600 dark:text-gray-400 mt-2">
              Emitido por {companySettings.name} em {new Date().toLocaleString()}
            </div>
          </div>
        )}
      </div>
    </>
  );
};