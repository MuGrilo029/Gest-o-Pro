
import React, { createContext, useContext, useEffect, useRef, useState } from 'react';
import { Transaction, TransactionStatus, Product, ProductVariant, Supplier, Sale, SaleItem, Delivery, User, Customer, AppView, CompanySettings, Category, CategoryGroup, ProductionOrder, FurnitureSpecs, Quote, Order, StockMovement, CardFee, PendingSale } from './types';
import { supabase } from './lib/supabase';
import type { PostgrestError } from '@supabase/supabase-js';
import { insertOrRollback } from './lib/optimisticInsert';
import { deliveryFromRow, deliveryToRow, ensureOrderDelivery, readOrderStatus, removePendingOrderDelivery, saveOrderStatus } from './lib/productionDelivery';
import { parseISO, formatISO, formatBrazilDateTime, isSameMonth, getUUID } from './lib/utils';
import { useStore } from './contexts/StoreContext';
import { addToast } from './lib/toasts';
import { sellerDiscountProblem } from './lib/discount';
import { orphanedAttachment, removeUnusedBoletoFile } from './lib/boletoStorage';
import { cleanPaymentNotes, isPayableBoleto } from './lib/boletoActions';
import { WriteResult, insertTransactionOnce, isPaidRow, isStillOpen, readTransactionRow, removeTransactionRow, sameMoney, updateOpenBoleto, updateTransactionRow, writeWithNotes } from './lib/boletoPayment';
import { LOAD_LIMITS } from './lib/loadLimits';

interface AppState {
  currentView: AppView;
  navigateTo: (view: AppView) => void;

  // Theme
  darkMode: boolean;
  toggleDarkMode: () => void;

  transactions: Transaction[];
  products: Product[];
  suppliers: Supplier[];
  customers: Customer[];
  sales: Sale[];
  deliveries: Delivery[];
  users: User[];
  productionOrders: ProductionOrder[];
  quotes: Quote[];
  orders: Order[];
  stockMovements: StockMovement[];
  simulations: any[];

  // New Settings State
  companySettings: CompanySettings;
  categories: Category[];
  categoryGroups: CategoryGroup[];

  /** true só com a gravação confirmada no banco; em falha, avisa e tira da tela o que não foi gravado. */
  addTransaction: (t: Transaction) => Promise<boolean>;
  /**
   * true só com a gravação confirmada; em falha, avisa e a tela fica com o que está no banco.
   * `expected`: valor e status de quando o formulário abriu. Se o banco já mudou, nada é gravado.
   */
  updateTransaction: (t: Transaction, expected?: Pick<Transaction, 'amount' | 'status'>) => Promise<boolean>;
  deleteTransaction: (id: string) => void;
  splitTransactionPayment: (originalId: string, paidAmount: number, method: string, notes: string, date: string) => Promise<boolean>;
  /** Baixa de boleto (total ou parcial) com a data de hoje em Brasília. false = pagamento não confirmado (o motivo já foi avisado). */
  payBoleto: (id: string, amount: number, method: string, notes?: string) => Promise<boolean>;

  addProduct: (p: Product) => void;
  updateProduct: (p: Product) => void;
  deleteProduct: (id: string) => void;

  addSale: (s: Sale, onError?: (message: string) => void) => void;
  updateSale: (s: Sale) => void;
  deleteSale: (id: string) => void;

  addOrder: (o: Order) => void;
  updateOrder: (o: Order) => void;
  deleteOrder: (id: string) => void;

  addSupplier: (s: Supplier) => void;
  updateSupplier: (s: Supplier) => void;
  deleteSupplier: (id: string) => void;

  addCustomer: (c: Customer) => void;
  updateCustomer: (c: Customer) => void;
  deleteCustomer: (id: string) => void;

  addDelivery: (d: Delivery) => void;
  updateDeliveryStatus: (id: string, status: Delivery['status']) => void;
  updateDelivery: (d: Delivery) => void; // New function
  deleteDelivery: (id: string) => void;

  // Production Actions
  addProductionOrder: (p: ProductionOrder) => Promise<{ error: PostgrestError | null }>;
  /** false = nada mudou de etapa (o motivo já foi avisado). */
  updateProductionOrderStatus: (id: string, status: ProductionOrder['status']) => Promise<boolean>;
  deleteProductionOrder: (id: string) => void;

  // Settings Actions
  updateCompanySettings: (s: CompanySettings) => void;
  addCategory: (c: Category) => void;
  updateCategory: (c: Category) => void;
  deleteCategory: (id: string) => void;
  addCategoryGroup: (g: CategoryGroup) => void;
  updateCategoryGroup: (g: CategoryGroup) => void;
  deleteCategoryGroup: (id: string) => void;
  addUser: (u: User) => void;
  updateUser: (u: User) => void; // Added update
  deleteUser: (id: string) => void;

  // Quotes Actions
  addQuote: (q: Quote) => void;
  updateQuote: (q: Quote) => void;
  deleteQuote: (id: string) => void;
  linkQuoteToSale: (quoteId: string, saleId: string) => Promise<void>;

  addStockMovement: (m: StockMovement) => void;
  registerStockEntry: (productId: string, quantity: number, cost: number, date: string, observations?: string, variantId?: string) => Promise<void>;

  // Generic import function
  importData: (module: string, data: any[]) => void;

  // Notifications
  addNotification: (message: string, type: 'success' | 'error' | 'info') => void;

  isLoading: boolean;
  editingSaleId: string | null;
  setEditingSaleId: (id: string | null) => void;
  cardFees: CardFee[];
  addCardFee: (f: CardFee) => Promise<boolean>;
  updateCardFee: (f: CardFee) => Promise<boolean>;
  deleteCardFee: (id: string) => Promise<boolean>;
  
  // Simulation Actions
  addSimulations: (sims: any[]) => Promise<void>;
  deleteSimulationGroup: (groupId: string) => Promise<void>;
  clearSimulations: () => Promise<void>;
  // Pending Sale (from Quote Conversion)
  pendingSale: PendingSale | null;
  setPendingSale: (sale: PendingSale | null) => void;
  isInitialized: boolean;
  /** Tabelas que falharam na última carga ("load" = falha geral). Vazio = carga completa. */
  loadFailures: string[];
  refreshData: (silent?: boolean) => Promise<void>;
}

const AppContext = createContext<AppState | undefined>(undefined);

/** Arredonda para centavos (o servidor confere valores com tolerância de 1 centavo). */
const roundMoney = (v: number) => Math.round((Number(v) || 0) * 100) / 100;

const STORAGE_KEY = 'COM_STILLO_DB_V1';
const THEME_KEY = 'COM_STILLO_THEME';

const MOCK_DATA = {
  transactions: [
    { id: '1', description: 'Venda Consultoria', amount: 5000, type: 'INCOME', category: 'Serviços', date: '2023-10-25', dueDate: '2023-10-25', status: 'PAID' },
    { id: '2', description: 'Conta de Luz', amount: 350, type: 'EXPENSE', category: 'Energia', date: '2023-10-20', dueDate: '2023-10-28', status: 'PENDING', hasBoleto: true },
    { id: '3', description: 'Fornecedor A', amount: 1200, type: 'EXPENSE', category: 'Matéria Prima', date: '2023-10-15', dueDate: '2023-10-15', status: 'LATE' },
  ],
  products: [
    { id: '11111111-1111-1111-1111-111111111111', name: 'Cadeira Escritório Ergo', sku: 'CAD-001', price: 450, cost: 200, quantity: 15, minStock: 5, category: 'Cadeiras' },
    { id: '22222222-2222-2222-2222-222222222222', name: 'Mesa de Reunião Vidro', sku: 'MES-002', price: 1200, cost: 600, quantity: 5, minStock: 2, category: 'Mesas' },
    { id: '33333333-3333-3333-3333-333333333333', name: 'Sofá Retrátil 3L', sku: 'SOF-001', price: 2500, cost: 1200, quantity: 3, minStock: 2, category: 'Sofás', image: 'https://images.unsplash.com/photo-1555041469-a586c61ea9bc?q=80&w=800&auto=format&fit=crop', description: 'Sofá de alto padrão com design contemporâneo, revestido em linho importado.' },
    { id: '44444444-4444-4444-4444-444444444444', name: 'Reforma de Sofá (Mão de Obra)', sku: 'SERV-001', price: 800, cost: 0, quantity: 0, minStock: 0, category: 'Serviços' },
  ],
  suppliers: [
    { id: '55555555-5555-5555-5555-555555555555', name: 'Móveis & Cia', companyName: 'Indústria Móveis LTDA', cpfCnpj: '12.345.678/0001-99', contact: 'Carlos (11) 9999-9999', address: 'Rua das Indústrias, 100', category: 'Matéria Prima' }
  ],
  customers: [
    { id: '66666666-6666-6666-6666-666666666666', name: 'João da Silva', phone: '(11) 98765-4321', cpfCnpj: '123.456.789-00', email: 'joao@email.com', address: 'Rua das Flores, 123, São Paulo - SP' },
  ],
  sales: [],
  deliveries: [],
  productionOrders: [],
  users: [],
  companySettings: {
    name: 'Gestão Pro',
    cnpj: '00.000.000/0001-00',
    phone: '(11) 9999-9999',
    address: 'Rua Principal, 100 - Centro',
    receiptMessage: 'Obrigado pela preferência! Volte sempre.',
    logo: '',
    primaryColor: '#722F37', // Wine
    secondaryColor: '#E5E7EB', // Gray-200
    termsAndConditions: ''
  },
  categories: [
    // Produtos
    { id: 'c111c111-1111-1111-1111-111111111111', name: 'Sofás', type: 'PRODUCT', groupId: 'g444g444-4444-4444-4444-444444444444' },
    { id: 'c222c222-2222-2222-2222-222222222222', name: 'Mesas', type: 'PRODUCT', groupId: 'g444g444-4444-4444-4444-444444444444' },
    { id: 'c333c333-3333-3333-3333-333333333333', name: 'Poltronas', type: 'PRODUCT', groupId: 'g444g444-4444-4444-4444-444444444444' },
    { id: 'c444c444-4444-4444-4444-444444444444', name: 'Cadeiras', type: 'PRODUCT', groupId: 'g444g444-4444-4444-4444-444444444444' },
    { id: 'c555c555-5555-5555-5555-555555555555', name: 'Serviços', type: 'PRODUCT' },
    // Despesas
    { id: 'e777e777-7777-7777-7777-777777777777', name: 'Operacional', type: 'EXPENSE', groupId: 'g111g111-1111-1111-1111-111111111111' },
    { id: 'e888e888-8888-8888-8888-888888888888', name: 'Matéria Prima', type: 'EXPENSE', groupId: 'g444g444-4444-4444-4444-444444444444' },
    { id: 'e999e999-9999-9999-9999-999977777777', name: 'Impostos', type: 'EXPENSE', groupId: 'g111g111-1111-1111-1111-111111111111' },
    { id: 'e12e1212-1212-1212-1212-121212121212', name: 'Energia', type: 'EXPENSE', groupId: 'g444g444-4444-4444-4444-444444444444' },
    { id: 'e13e1313-1313-1313-1313-131313131313', name: 'Água', type: 'EXPENSE', groupId: 'g444g444-4444-4444-4444-444444444444' },
    { id: 'e14e1414-1414-1414-1414-141414141414', name: 'Pessoal', type: 'EXPENSE', groupId: 'g333g333-3333-3333-3333-333333333333' },
    // Receitas
    { id: 'i10i1010-1010-1010-1010-101010101010', name: 'Vendas', type: 'INCOME' },
    { id: 'i11i1111-1111-1111-1111-111111111111', name: 'Serviços', type: 'INCOME' },
    { id: 'i15i1515-1515-1515-1515-151515151515', name: 'Rendimentos', type: 'INCOME' },
    // Fornecedores
    { id: 's16s1616-1616-1616-1616-161616161616', name: 'Tecidos', type: 'SUPPLIER' },
    { id: 's17s1717-1717-1717-1717-171717171717', name: 'Madeiras', type: 'SUPPLIER' },
    { id: 's18s1818-1818-1818-1818-181818181818', name: 'Transporte', type: 'SUPPLIER' },
    // Usuários/Departamentos
    { id: 'u19u1919-1919-1919-1919-191919191919', name: 'Diretoria', type: 'USER' },
    { id: 'u20u2020-2020-2020-2020-202020202020', name: 'Comercial', type: 'USER' },
    { id: 'u21u2121-2121-2121-2121-212121212121', name: 'Financeiro', type: 'USER' },
    { id: 'u22u2222-2222-2222-2222-222222222222', name: 'Produção', type: 'USER' },
  ],
  quotes: [],
  orders: [],
  stockMovements: [],
  categoryGroups: [
    { id: 'g111g111-1111-1111-1111-111111111111', name: 'Logística', createdAt: new Date().toISOString() },
    { id: 'g222g222-2222-2222-2222-222222222222', name: 'Alimentação', createdAt: new Date().toISOString() },
    { id: 'g333g333-3333-3333-3333-333333333333', name: 'Pessoal', createdAt: new Date().toISOString() },
    { id: 'g444g444-4444-4444-4444-444444444444', name: 'Insumos', createdAt: new Date().toISOString() }
  ],
  cardFees: []
} as any;

export const AppProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  // Loja ativa e módulos ligados. As automações abaixo só rodam se o módulo
  // de destino estiver ligado, para que uma venda nunca dependa de um módulo
  // que a loja não usa (ex.: venda com entrega sem o módulo de Entregas).
  const { activeStore, status: storeStatus, isModuleEnabled, isManager, role, isPlatformAdmin, sellerDiscountLimit } = useStore();

  const [data, setData] = useState<any>({
    ...MOCK_DATA,
    transactions: [],
    products: [],
    suppliers: [],
    customers: [],
    sales: [],
    deliveries: [],
    productionOrders: [],
    users: [],
    quotes: [],
    orders: [],
    stockMovements: [],
    categories: [],
    categoryGroups: [],
    cardFees: []
  });
  const [isLoading, setIsLoading] = useState(false);
  const [isInitialized, setIsInitialized] = useState(false);
  const [loadFailures, setLoadFailures] = useState<string[]>([]);
  const [simulations, setSimulations] = useState<any[]>([]);

  // Identifica a loja cuja carga está valendo; carga de loja anterior é descartada.
  const loadGeneration = useRef(0);

  const refreshData = async (silent = false) => {
    const generation = loadGeneration.current;
    if (!silent) setIsLoading(true);
    const failedTables: string[] = [];
    try {
      console.log(`🚀 STORE: Iniciando carregamento de dados${silent ? ' (SILENCIO)' : ''}...`);

      const safeQuery = async (query: any, tableName: string) => {
        try {
          const { data, error } = await query;
          if (error) {
            console.error(`⚠️ STORE: Erro ao carregar ${tableName}:`, error);
            failedTables.push(tableName);
            return null;
          }
          return data;
        } catch (err) {
          console.error(`❌ STORE: Falha crítica na query ${tableName}:`, err);
          failedTables.push(tableName);
          return null;
        }
      };

      const [
        productsData,
        suppliersData,
        customersData,
        categoriesData,
        groupsData,
        usersData,
        settingsData,
        transData,
        salesData,
        prodData,
        delData,
        quotesData,
        oData,
        stockMovementsData,
        cardFeesData,
        simulationsData
      ] = await Promise.all([
        safeQuery(supabase.from('products').select('*').order('name'), 'products'),
        safeQuery(supabase.from('suppliers').select('*').order('name'), 'suppliers'),
        safeQuery(supabase.from('customers').select('*').order('name'), 'customers'),
        safeQuery(supabase.from('categories').select('*'), 'categories'),
        safeQuery(supabase.from('category_groups').select('*'), 'category_groups'),
        safeQuery(supabase.from('profiles').select('*'), 'profiles'),
        supabase.from('company_settings').select('*').single().then(res => res.data),
        safeQuery(supabase.from('transactions').select('*').order('date', { ascending: false }).limit(LOAD_LIMITS.transactions), 'transactions'),
        safeQuery(supabase.from('sales').select('*, sale_items(*)').order('date', { ascending: false }).limit(LOAD_LIMITS.sales), 'sales'),
        safeQuery(supabase.from('production_orders').select('*').order('date', { ascending: false }), 'production_orders'),
        safeQuery(supabase.from('deliveries').select('*').order('date', { ascending: false }), 'deliveries'),
        safeQuery(supabase.from('quotes').select('*, quote_items(*)').order('date', { ascending: false }).limit(500), 'quotes'),
        safeQuery(supabase.from('orders').select('*').order('date', { ascending: false }), 'orders'),
        safeQuery(supabase.from('stock_movements').select('*').order('date', { ascending: false }).limit(LOAD_LIMITS.stockMovements), 'stock_movements'),
        safeQuery(supabase.from('card_fees').select('*').order('installments'), 'card_fees'),
        safeQuery(supabase.from('simulations').select('*'), 'simulations')
      ]);

      setLoadFailures(failedTables);

      const todayStr = formatISO(new Date());

      const formattedProducts = (productsData || []).map((p: any) => ({
        id: p.id || getUUID(),
        name: p.name || 'Produto sem nome',
        price: Number(p.price) || 0,
        cost: Number(p.cost) || 0,
        quantity: Number(p.quantity) || 0,
        minStock: Number(p.min_stock) || 0,
        sku: p.sku || '',
        category: p.category || 'Geral',
        image: p.image || '',
        description: p.description || '',
        observations: p.observations || '',
        // Sem data de entrada fica sem data (antes virava "hoje" e escondia o produto parado).
        entryDate: p.entry_date || undefined,
        // A tabela products ainda não tem a coluna unit; quando tiver, a unidade aparece nos Relatórios.
        unit: p.unit || undefined,
        hasVariations: !!p.has_variations || (Array.isArray(p.variants) && p.variants.length > 0),
        variants: Array.isArray(p.variants) ? p.variants : []
      }));

      const formattedSuppliers = (suppliersData || []).map((s: any) => ({
        id: s.id, name: s.name, companyName: s.company_name, cpfCnpj: s.cpf_cnpj, contact: s.contact, address: s.address, category: s.category
      }));

      const formattedCustomers = (customersData || []).map((c: any) => ({
        id: c.id || getUUID(), name: c.name || 'Cliente sem nome', cpfCnpj: c.cpf_cnpj || '', phone: c.phone || '', email: c.email || '', address: c.address || '', notes: c.notes || ''
      }));

      const formattedCategories = (categoriesData || []).map((c: any) => ({
        id: c.id, name: c.name, type: c.type, groupId: c.group_id, isCmv: c.is_cmv
      }));

      const formattedGroups = (groupsData || []).map((g: any) => ({
        id: g.id, name: g.name, description: g.description, createdAt: g.created_at
      }));

      const formattedUsers = (usersData || []).map((u: any) => ({
        id: u.id, name: u.name || 'Usuário', email: u.email || '', department: u.department, roles: u.roles || []
      }));

      let formattedSettings = MOCK_DATA.companySettings;
      if (settingsData) {
        formattedSettings = {
          name: settingsData.name,
          cnpj: settingsData.cnpj,
          phone: settingsData.phone,
          address: settingsData.address,
          receiptMessage: settingsData.receipt_message,
          logo: settingsData.logo,
          primaryColor: settingsData.primary_color,
          secondaryColor: settingsData.secondary_color,
          termsAndConditions: settingsData.terms_and_conditions
        };
      }

      // "Hoje" no fuso de Brasília: à noite o UTC já virou o dia e marcava conta como atrasada antes da hora.
      const todayDateOnly = todayStr;
      const formattedTransactions = (transData || []).map((t: any) => {
        // Status gravado fora do app pode vir em minúsculo ('paid'); normaliza para os valores do app
        let status = String(t.status || 'PENDING').toUpperCase();
        const dueDate = t.due_date || t.date || todayStr.split('T')[0];
        
        // Auto-detect LATE status
        if (status === 'PENDING' && dueDate < todayDateOnly) {
          status = 'LATE';
        }

        return {
          id: t.id, 
          description: t.description || 'Sem descrição', 
          amount: Number(t.amount) || 0, 
          type: t.type || 'EXPENSE', 
          category: t.category || 'Geral', 
          date: t.date || todayStr, 
          dueDate: dueDate, 
          status: status, 
          supplierId: t.supplier_id, 
          hasBoleto: !!t.has_boleto, 
          attachmentUrl: t.attachment_url || '', 
          accountType: t.account_type || 'VARIABLE', 
          installmentsTotal: t.installments_total || 1, 
          currentInstallment: t.current_installment || 1, 
          saleId: t.sale_id,
          paymentMethod: t.payment_method || undefined,
          paymentNotes: t.payment_notes || undefined
        };
      });

      const formattedSales = (salesData || []).map((s: any) => ({
        id: s.id, customerName: s.customer_name || 'Cliente Final', customerPhone: s.customer_phone || '', customerAddress: s.customer_address || '', deliveryType: s.delivery_type || 'PICKUP', deliveryDate: s.delivery_date, date: s.date || todayStr, total: Number(s.total) || 0, discount: Number(s.discount) || 0, paymentMethod: s.payment_method || 'CASH', paymentType: s.payment_type || 'FULL', downPayment: Number(s.down_payment) || 0, remainingAmount: Number(s.remaining_amount) || 0, status: s.status || 'COMPLETED', observations: s.observations || '', remainingStatus: s.remaining_status || 'PAID',
        cardFeeAmount: Number(s.card_fee_amount) || 0,
        cardFeePercentage: Number(s.card_fee_percentage) || 0,
        cardInstallments: Number(s.card_installments) || 0,
        downPaymentMethod: s.down_payment_method || '', remainingPaymentMethod: s.remaining_payment_method || '',
        items: s.sale_items?.map((i: any) => ({
          id: i.id, productId: i.product_id, productName: i.product_name, description: i.description, quantity: i.quantity, unitPrice: i.unit_price, category: i.category, color: i.color, byOrder: i.by_order, variantId: i.variant_id, variantName: i.variant_name, serviceType: i.service_type, serviceSpecs: i.service_specs
        })) || []
      }));

      const formattedProd = (prodData || []).map((p: any) => ({
        id: p.id, saleId: p.sale_id, customerName: p.customer_name, customerPhone: p.customer_phone, customerAddress: p.customer_address, itemName: p.item_name, specs: p.specs, quantity: p.quantity, date: p.date, status: p.status,
        deadline: p.deadline || undefined, totalValue: Number(p.total_value) || 0, downPayment: Number(p.down_payment) || 0, attachments: Array.isArray(p.attachments) ? p.attachments : []
      }));

      const formattedDel = (delData || []).map(deliveryFromRow);

      const formattedQuotes = (quotesData || []).map((q: any) => ({
        id: q.id,
        quoteNumber: q.quote_number,
        status: q.status || 'rascunho',
        convertedSaleId: q.converted_sale_id || undefined,
        clientName: q.client_name,
        clientPhone: q.client_phone,
        discount: Number(q.discount) || 0,
        validityDays: Number(q.validity_days) || 15,
        paymentMethod: q.payment_method || 'Dinheiro',
        paymentType: q.payment_type || 'FULL',
        downPayment: Number(q.down_payment) || 0,
        remainingAmount: Number(q.remaining_amount) || 0,
        remainingStatus: q.remaining_status || 'PENDING',
        remainingPaymentMethod: q.remaining_payment_method || '',
        observations: q.observations || '',
        subtotal: Number(q.subtotal) || 0,
        total: Number(q.total) || 0,
        date: q.date || todayStr,
        items: q.quote_items?.map((i: any) => ({
            id: i.id, quoteId: i.quote_id, productId: i.product_id, variantId: i.variant_id, variantName: i.variant_name, productName: i.product_name, productSku: i.product_sku || '', quantity: Number(i.quantity) || 0, unitPrice: Number(i.unit_price) || 0, total: Number(i.total) || 0, category: i.category || '', image: i.image || '', description: i.description || '', serviceType: i.service_type, serviceSpecs: i.service_specs
        })) || []
      }));

      const formattedOrders = (oData || []).map((o: any) => ({
        id: o.id, saleId: o.sale_id, productId: o.product_id, customerName: o.customer_name, productName: o.product_name, quantity: o.quantity, date: o.date, status: o.status, notes: o.notes
      }));

      const formattedStockMovements = (stockMovementsData || []).map((m: any) => ({
        id: m.id, productId: m.product_id, productName: m.product_name, quantity: m.quantity, type: m.type, date: m.date, observations: m.observations, userId: m.user_id, variantId: m.variant_id, variantName: m.variant_name, unitCost: Number(m.unit_cost) || undefined
      }));

      const formattedCardFees = (cardFeesData || []).map((f: any) => ({
        id: f.id, installments: f.installments, percentage: Number(f.percentage) || 0
      }));

      if (generation !== loadGeneration.current) return; // trocou de loja durante a carga

      setData((previous: any) => ({
        ...previous,
        products: productsData === null ? previous.products : formattedProducts,
        suppliers: suppliersData === null ? previous.suppliers : formattedSuppliers,
        customers: customersData === null ? previous.customers : formattedCustomers,
        categories: categoriesData === null ? previous.categories : formattedCategories,
        categoryGroups: groupsData === null ? previous.categoryGroups : formattedGroups,
        users: usersData === null ? previous.users : formattedUsers,
        companySettings: settingsData === null ? previous.companySettings : formattedSettings,
        transactions: transData === null ? previous.transactions : formattedTransactions,
        sales: salesData === null ? previous.sales : formattedSales,
        productionOrders: prodData === null ? previous.productionOrders : formattedProd,
        deliveries: delData === null ? previous.deliveries : formattedDel,
        quotes: quotesData === null ? previous.quotes : formattedQuotes,
        orders: oData === null ? previous.orders : formattedOrders,
        stockMovements: stockMovementsData === null ? previous.stockMovements : formattedStockMovements,
        cardFees: cardFeesData === null ? previous.cardFees : formattedCardFees
      }));

      if (simulationsData !== null) {
        setSimulations(simulationsData.map((s: any) => ({
          id: s.id, description: s.description, amount: Number(s.amount), dueDate: s.due_date, groupId: s.group_id
        })));
      }

    } catch (error: any) {
      console.error('Error fetching data:', error);
      setLoadFailures(['load']);
      addNotification(`Erro de conexão: ${error.message || 'Verifique suas credenciais Supabase'}`, 'error');
    } finally {
      setIsLoading(false);
      setIsInitialized(true);
    }
  };

  // Carrega (ou recarrega) os dados sempre que a loja ativa muda.
  // O RLS do banco devolve apenas os registros da loja ativa.
  useEffect(() => {
    if (storeStatus !== 'ready' || !activeStore) return;
    // Limpa os dados da loja anterior antes de carregar a nova e invalida cargas em andamento.
    loadGeneration.current += 1;
    setIsInitialized(false);
    setEditingSaleId(null);
    setPendingSale(null);
    setData((prev: any) => ({
      ...prev,
      transactions: [], products: [], suppliers: [], customers: [], sales: [], deliveries: [],
      productionOrders: [], users: [], quotes: [], orders: [], stockMovements: [],
      categories: [], categoryGroups: [], cardFees: [], companySettings: MOCK_DATA.companySettings,
    }));
    setSimulations([]);
    refreshData();
  }, [storeStatus, activeStore?.id]);

  useEffect(() => {
    // --- REALTIME SUBSCRIPTIONS ---
    const channel = supabase
      .channel('schema-db-changes')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'transactions' }, () => refreshData(true))
      .on('postgres_changes', { event: '*', schema: 'public', table: 'sales' }, () => refreshData(true))
      .on('postgres_changes', { event: '*', schema: 'public', table: 'sale_items' }, () => refreshData(true))
      .on('postgres_changes', { event: '*', schema: 'public', table: 'products' }, () => refreshData(true))
      .on('postgres_changes', { event: '*', schema: 'public', table: 'deliveries' }, () => refreshData(true))
      .on('postgres_changes', { event: '*', schema: 'public', table: 'categories' }, () => refreshData(true))
      .on('postgres_changes', { event: '*', schema: 'public', table: 'production_orders' }, () => refreshData(true))
      .on('postgres_changes', { event: '*', schema: 'public', table: 'orders' }, () => refreshData(true))
      .on('postgres_changes', { event: '*', schema: 'public', table: 'profiles' }, () => refreshData(true))
      .on('postgres_changes', { event: '*', schema: 'public', table: 'company_settings' }, () => refreshData(true))
      .on('postgres_changes', { event: '*', schema: 'public', table: 'card_fees' }, () => refreshData(true))
      .on('postgres_changes', { event: '*', schema: 'public', table: 'simulations' }, () => refreshData(true))
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, []);

  // --- RECURRENCE CHECK FOR FIXED ACCOUNTS ---
  useEffect(() => {
    // isManager entra na dependência: se o papel chegar depois da carga, a recorrência roda para o dono/gerente.
    if (isInitialized && isManager && data.transactions.length > 0) {
      checkRecurringFixedAccounts(data.transactions);
    }
  }, [isInitialized, isManager]);

  const checkRecurringFixedAccounts = async (currentTransactions: Transaction[]) => {
    // Lançamentos recorrentes são do dono/gerente: o vendedor não insere em transactions (059).
    if (!isManager) return;
    const today = new Date();
    const currentMonth = today.getMonth();
    const currentYear = today.getFullYear();
    const todayStr = formatISO(today);

    // 1. Identificar Contas Fixas (Apenas as "Infinitas", sem parcelas definidas)
    const fixedAccounts = currentTransactions.filter((t: Transaction) =>
      t.accountType === 'FIXED' &&
      t.type === 'EXPENSE' &&
      (!t.installmentsTotal || t.installmentsTotal === 0)
    );

    // 2. Agrupar por "Assinatura" (Descrição + Valor + Categoria) para evitar duplicatas erradas
    // Mas a lógica mais segura é verificar se JÁ EXISTE uma conta fixa com a mesma descrição E mesmo mês de vencimento.

    const transactionsToCreate: Transaction[] = [];

    // Para cada conta fixa existente...
    fixedAccounts.forEach((fixed: Transaction) => {
      // Ignorar se já for do mês atual (pois ela é a própria referência)
      const fixedDate = new Date(fixed.dueDate);
      if (fixedDate.getMonth() === currentMonth && fixedDate.getFullYear() === currentYear) {
        return;
      }

      // SAFETY CHECK: Prevent processing if the fixed account is from a future date
      if (fixedDate > today) return;

      // Verificar se já existe cópia no mês atual
      const alreadyExists = currentTransactions.some((t: Transaction) =>
        t.description === fixed.description &&
        t.category === fixed.category &&
        t.amount === fixed.amount &&
        isSameMonth(t.dueDate, todayStr)
      );

      if (!alreadyExists) {
        const newDueDate = parseISO(fixed.dueDate);
        newDueDate.setMonth(today.getMonth());
        newDueDate.setFullYear(today.getFullYear());

        const dueDateStr = formatISO(newDueDate);
        const newTransaction: Transaction = {
          id: getUUID(),
          description: fixed.description,
          amount: fixed.amount,
          type: 'EXPENSE',
          category: fixed.category,
          date: todayStr,
          dueDate: dueDateStr,
          status: (dueDateStr < todayStr) ? 'LATE' : 'PENDING',
          accountType: 'FIXED',
          hasBoleto: fixed.hasBoleto
        };

        transactionsToCreate.push(newTransaction);
      }
    });

    if (transactionsToCreate.length > 0) {
      console.log(`🔄 Gerando ${transactionsToCreate.length} contas fixas para o mês atual...`);

      // Adicionar ao Estado Local
      setData((prev: any) => ({
        ...prev,
        transactions: [...prev.transactions, ...transactionsToCreate]
      }));

      // Salvar no Supabase
      const dbTransactions = transactionsToCreate.map(t => ({
        id: t.id,
        description: t.description,
        amount: t.amount,
        type: t.type,
        category: t.category,
        date: t.date,
        due_date: t.dueDate,
        status: t.status,
        has_boleto: t.hasBoleto,
        account_type: 'FIXED',
        sale_id: t.saleId || null
      }));

      const { error } = await supabase.from('transactions').insert(dbTransactions);
      if (error) console.error('Error generating recurring fixed accounts:', error);
      else addNotification(`${transactionsToCreate.length} contas fixas geradas para este mês.`, 'info');
    }
  };

  const [currentView, setCurrentView] = useState<AppView>(() => {
    const storedView = localStorage.getItem('COM_STILLO_CURRENT_VIEW');
    return (storedView as AppView) || 'DASHBOARD';
  });

  // Dark Mode State
  const [darkMode, setDarkMode] = useState(() => {
    const storedTheme = localStorage.getItem(THEME_KEY);
    return storedTheme === 'dark';
  });

  // Avisos rápidos ficam em lib/toasts.ts: mostrar um aviso não redesenha a tela aberta.
  const addNotification = addToast;

  useEffect(() => {
    if (darkMode) {
      document.documentElement.classList.add('dark');
      localStorage.setItem(THEME_KEY, 'dark');
    } else {
      document.documentElement.classList.remove('dark');
      localStorage.setItem(THEME_KEY, 'light');
    }
  }, [darkMode]);

  const toggleDarkMode = () => setDarkMode(!darkMode);

  useEffect(() => {
    let changed = false;
    const newData = { ...data };

    if (!newData.companySettings) {
      newData.companySettings = MOCK_DATA.companySettings;
      changed = true;
    }
    if (!newData.categories || (newData.categories.length > 0 && newData.categories[0].type === 'FINANCIAL')) {
      newData.categories = MOCK_DATA.categories;
      changed = true;
    }
    if (!newData.productionOrders) {
      newData.productionOrders = [];
      changed = true;
    }
    if (!newData.stockMovements) {
      newData.stockMovements = [];
      changed = true;
    }

    // Ensure admin has roles array if migrating from old version
    if (newData.users && newData.users.length > 0 && !Array.isArray(newData.users[0].roles)) {
      newData.users = MOCK_DATA.users;
      changed = true;
    }

    if (changed) setData(newData);
  }, []);

  // Os dados da loja ficam só em memória: não são gravados no navegador, para não
  // vazar entre lojas/usuários no mesmo computador. Remove cópia antiga, se houver.
  useEffect(() => {
    localStorage.removeItem(STORAGE_KEY);
  }, []);

  const [editingSaleId, setEditingSaleId] = useState<string | null>(null);
  const [pendingSale, setPendingSale] = useState<PendingSale | null>(null);

  const navigateTo = (view: AppView) => {
    setCurrentView(view);
    localStorage.setItem('COM_STILLO_CURRENT_VIEW', view);
    // Auto-clear editing state when navigating AWAY from Sales if needed, 
    // but better to handle it inside Sales.tsx or explicitly.
  };


  /** Tira da tela o que não foi gravado e recarrega: se a resposta se perdeu, o que estiver no banco volta. */
  const transactionsNotSaved = async (ids: string[], result: WriteResult, refusedMessage: string): Promise<false> => {
    setData((prev: any) => ({ ...prev, transactions: prev.transactions.filter((t: Transaction) => !ids.includes(t.id)) }));
    await refreshData(true);
    addNotification(result === 'unknown'
      ? 'Não foi possível confirmar se foi salvo. Confira a lista antes de salvar de novo.'
      : refusedMessage, 'error');
    return false;
  };

  // Lançamento novo nasce sem observação de pagamento, mesmo que venha copiado de um pago.
  const addTransaction = async ({ paymentNotes: _paymentNotes, ...t }: Transaction): Promise<boolean> => {
    // LOGICA DE PARCELAMENTO FIXO
    // Com currentInstallment, é a cópia de uma parcela só: não gera a série de novo.
    if (t.accountType === 'FIXED' && t.installmentsTotal && t.installmentsTotal > 1 && !t.currentInstallment) {
      const transactionsToInsert: Transaction[] = [];

      for (let i = 0; i < t.installmentsTotal; i++) {
        // Calculate new month/year
        const newDate = parseISO(t.date);
        newDate.setMonth(newDate.getMonth() + i);

        const newDueDate = parseISO(t.dueDate);
        newDueDate.setMonth(newDueDate.getMonth() + i);

        // Adjust for month overflow (e.g. 31/01 -> 28/02)
        const originalDay = Number(t.dueDate.split('-')[2]);
        if (newDueDate.getDate() !== originalDay) {
          newDueDate.setDate(0);
        }

        const originalStartDay = Number(t.date.split('-')[2]);
        if (newDate.getDate() !== originalStartDay) {
          newDate.setDate(0);
        }

        const dateStr = formatISO(newDate);
        const dueDateStr = formatISO(newDueDate);
        const todayStr = formatISO(new Date());

        transactionsToInsert.push({
          ...t,
          id: i === 0 ? t.id : getUUID(),
          description: `${t.description} (${i + 1}/${t.installmentsTotal})`,
          date: dateStr,
          dueDate: dueDateStr,
          status: (t.status === 'PENDING' && dueDateStr < todayStr) ? 'LATE' : t.status,
          currentInstallment: i + 1,
          installmentsTotal: t.installmentsTotal
        });
      }

      // Optimistic
      setData((prev: any) => ({ ...prev, transactions: [...prev.transactions, ...transactionsToInsert] }));

      // Supabase Batch Insert
      const dbTransactions = transactionsToInsert.map(tx => ({
        id: tx.id,
        description: tx.description,
        amount: tx.amount,
        type: tx.type,
        category: tx.category,
        date: tx.date,
        due_date: tx.dueDate,
        status: tx.status,
        supplier_id: tx.supplierId,
        has_boleto: tx.hasBoleto,
        attachment_url: tx.attachmentUrl,
        account_type: 'FIXED',
        payment_method: tx.paymentMethod,
        sale_id: tx.saleId || null
      }));

      const result = await insertTransactionOnce(dbTransactions, message => console.error('Error adding fixed installments:', message));
      if (result !== 'ok') return await transactionsNotSaved(transactionsToInsert.map(tx => tx.id), result, 'Erro ao salvar parcelas.');

      addNotification(`${t.installmentsTotal} parcelas agendadas com sucesso!`, 'success');
      return true;
    }

    const todayStr = formatISO(new Date());
    const finalStatus = (t.status === 'PENDING' && t.dueDate < todayStr) ? 'LATE' : t.status;
    const finalTransaction = { ...t, status: finalStatus };

    setData((prev: any) => ({ ...prev, transactions: [...prev.transactions, finalTransaction] }));

    // A mensagem do banco decide se vale tentar sem o account_type
    let refusal = '';
    let result = await insertTransactionOnce({
      id: finalTransaction.id,
      description: finalTransaction.description,
      amount: finalTransaction.amount,
      type: finalTransaction.type,
      category: finalTransaction.category,
      date: finalTransaction.date,
      due_date: finalTransaction.dueDate,
      status: finalTransaction.status,
      supplier_id: finalTransaction.supplierId,
      has_boleto: finalTransaction.hasBoleto,
      attachment_url: finalTransaction.attachmentUrl,
      account_type: finalTransaction.accountType || 'VARIABLE',
      installments_total: finalTransaction.installmentsTotal,
      current_installment: finalTransaction.currentInstallment,
      payment_method: finalTransaction.paymentMethod,
      sale_id: finalTransaction.saleId || null
    }, message => { refusal = message; });

    // Fallback: Se der erro de coluna inexistente, tenta salvar sem o account_type
    if (result === 'refused' && refusal.includes('account_type')) {
      console.warn('Column account_type missing. Saving without it.');
      result = await insertTransactionOnce({
        id: finalTransaction.id,
        description: finalTransaction.description,
        amount: finalTransaction.amount,
        type: finalTransaction.type,
        category: finalTransaction.category,
        date: finalTransaction.date,
        due_date: finalTransaction.dueDate,
        status: finalTransaction.status,
        has_boleto: finalTransaction.hasBoleto,
        attachment_url: finalTransaction.attachmentUrl,
        payment_method: finalTransaction.paymentMethod,
        sale_id: finalTransaction.saleId || null
      }, message => { refusal = message; });
      if (result === 'ok') addNotification('Aviso: Funcionalidade de conta fixa indisponível (Banco desatualizado).', 'info');
    }
    if (result === 'ok') return true;
    console.error('Error adding transaction:', refusal || result);
    return await transactionsNotSaved([finalTransaction.id], result, 'Erro ao salvar transação.');
  };

  // Lançamentos com baixa em andamento: clique duplo não paga duas vezes.
  const payingBoletos = useRef(new Set<string>());

  /**
   * Parciais sem confirmação: por conta, o id da parte paga e o saldo antes dela. A próxima baixa confere essa parte
   * antes de gravar e, se ela não chegou ao banco, reaproveita o id: uma chegada atrasada conflita em vez de duplicar.
   */
  const partialInDoubt = useRef(new Map<string, { paidId: string; balances: number[] }>());

  /**
   * undefined = não há parcial pendente; 'unread' = não deu para conferir. `balances` são os saldos conhecidos sem o
   * desconto da parte, o visto por último no fim. `balance` diz como está o saldo de agora:
   * - open: é um dos conhecidos, a parte não foi descontada;
   * - raised: o valor foi aumentado depois da parcial, e a parte também não foi descontada;
   * - altered: outro valor no meio, não dá para saber;
   * - reduced: já descontado, ou a conta foi paga, excluída ou não tem a parte gravada.
   * `keep`: a pendência continua valendo, por mais vezes que a pessoa clique, com a parte paga ou reaberta.
   */
  const readPartialInDoubt = async (id: string) => {
    const doubt = partialInDoubt.current.get(id);
    if (!doubt) return undefined;
    const [part, current] = await Promise.all([readTransactionRow(doubt.paidId), readTransactionRow(id)]);
    if (part === undefined || current === undefined) return 'unread' as const;
    const { balances } = doubt;
    const now = Number(current?.amount);
    let balance: 'open' | 'raised' | 'altered' | 'reduced' = 'reduced';
    if (balances.some(known => isStillOpen(current, known))) balance = 'open';
    else if (part && isStillOpen(current, now) && !balances.some(known => sameMoney(now, known - part.amount))) {
      if (now > balances[balances.length - 1]) balance = 'raised';
      else if (now > Math.min(...balances) - part.amount) balance = 'altered';
    }
    const notDeducted = balance === 'open' || balance === 'raised';
    if (part && isPaidRow(part) && notDeducted && partialInDoubt.current.get(id) === doubt) {
      partialInDoubt.current.set(id, { ...doubt, balances: [...balances.filter(known => !sameMoney(known, now)), now] });
    }
    return { ...doubt, part, current, balance, keep: notDeducted };
  };

  const formatReais = (value: number) => `R$ ${Number(value).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

  /** O que dizer de uma parte já gravada, conforme o saldo de agora. */
  const partialInDoubtNotice = ({ balance, balances, current }: { balance: string; balances: number[]; current: Record<string, any> | null }, part: Record<string, any>, name: string) => {
    const value = formatReais(part.amount);
    if (!isPaidRow(part)) {
      if (balance === 'altered') return `A parte de ${value} deste ${name} foi reaberta e está em aberto, mas o valor foi alterado e não dá para saber se ela já foi descontada do saldo. Nada foi pago agora: confira o saldo e confirme de novo só se ele estiver certo.`;
      return balance === 'reduced'
        ? `A parte de ${value} deste ${name} foi reaberta e está em aberto na lista, separada do saldo. Nada foi pago agora: confira antes de pagar de novo.`
        : `A parte de ${value} deste ${name} foi reaberta e está em aberto, mas não foi descontada do saldo. Nada foi pago agora: exclua o lançamento em aberto de ${value} antes de pagar de novo.`;
    }
    if (balance === 'reduced') return `A baixa anterior de ${value} já estava gravada. Nada foi pago agora: confira o saldo e confirme de novo só se quiser fazer outro pagamento.`;
    if (balance === 'altered') return `A parte paga de ${value} deste ${name} está gravada, mas o valor foi alterado e não dá para saber se ela já foi descontada do saldo. Nada foi pago agora: confira o saldo e confirme de novo só se ele estiver certo.`;
    if (balance === 'open' && balances.length === 1) return `Uma baixa anterior de ${value} deste ${name} foi gravada, mas o saldo não foi reduzido. Nada foi pago agora: repita a baixa parcial com os mesmos dados para concluir, ou exclua o lançamento pago de ${value}.`;
    // Se o valor com o desconto for igual a um saldo conhecido sem ele, corrigir não resolveria a dúvida: sobra excluir.
    const target = Math.round((Number(current?.amount) - part.amount) * 100) / 100;
    const fix = target > 0 && !balances.some(known => sameMoney(known, target)) ? ` corrija para ${formatReais(target)}, já com o desconto,` : '';
    return `A parte paga de ${value} deste ${name} está gravada, mas não foi descontada do saldo. Nada foi pago agora: repita a baixa parcial com os mesmos dados para concluir,${fix} ou exclua o lançamento pago de ${value}.`;
  };

  /** Avisa por que a baixa não foi confirmada e, se o banco pode estar diferente da tela, recarrega. */
  const boletoNotPaid = async (result: Exclude<WriteResult, 'ok'>, name = 'boleto'): Promise<false> => {
    if (result !== 'refused') await refreshData(true);
    addNotification({
      refused: `Erro ao registrar pagamento. O ${name} continua em aberto.`,
      changed: `Este ${name} mudou em outra aba ou aparelho. Nada foi pago agora: confira os dados atualizados.`,
      unknown: `Não foi possível confirmar o pagamento, e parte dele pode ter sido gravada. Confira o ${name} e as ${name === 'boleto' ? 'Contas a Pagar' : 'contas'} antes de pagar de novo.`,
    }[result], 'error');
    return false;
  };

  /**
   * Baixa total ou parcial, de boleto ou de conta comum, com a mesma proteção contra pagar duas vezes.
   * Boleto usa sempre a data do clique. Na conta comum, `date` vale para a parte paga; a baixa total não muda o vencimento.
   */
  const registerPayment = async (original: Transaction, amount: number, method: string, notesText: string | undefined, date: string): Promise<boolean> => {
    const { id } = original;
    const boleto = isPayableBoleto(original);
    const name = boleto ? 'boleto' : 'lançamento';
    const paidOn = boleto ? formatISO(new Date()) : date;
    const notes = cleanPaymentNotes(notesText);
    const paid = Math.round(amount * 100) / 100;
    if (!(paid > 0)) {
      addNotification(`Não foi possível registrar o pagamento deste ${name}.`, 'error');
      return false;
    }
    if (original.status === 'PAID') {
      addNotification(`Este ${name} já está pago.`, 'info');
      return false;
    }
    if (payingBoletos.current.has(id)) return false;
    payingBoletos.current.add(id);
    let notesSaved = true;
    // A data do boleto é a do clique, então não conta como mudança. Sem a coluna, não há observação para comparar.
    const isThisPayment = (row: Record<string, any>) => isPaidRow(row) && sameMoney(row.amount, paid) && row.payment_method === method
      && (boleto || row.due_date === paidOn) && (!('payment_notes' in row) || (row.payment_notes ?? null) === notes);

    try {
      const doubt = await readPartialInDoubt(id);
      if (doubt === 'unread') return await boletoNotPaid('unknown', name);
      const part = doubt?.part;
      if (doubt && part) {
        // Só dá para concluir a anterior se for a mesma baixa e o saldo ainda não tiver sido reduzido.
        if (doubt.balance !== 'open' || !isThisPayment(part)) {
          if (!doubt.keep) partialInDoubt.current.delete(id);
          await refreshData(true);
          addNotification(partialInDoubtNotice(doubt, part, name), 'error');
          return false;
        }
      }

      // Diferença menor que 1 centavo é baixa total. O arredondamento só tira o ruído da subtração.
      const diff = Math.round((original.amount - amount) * 1e6) / 1e6;
      const remaining = Math.round((original.amount - paid) * 100) / 100;
      if (diff <= -0.01) {
        addNotification(`O valor passa do saldo do ${name} (R$ ${original.amount.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}).`, 'error');
        return false;
      }
      if (diff < 0.01 || remaining <= 0) {
        const newDate = boleto ? { due_date: paidOn } : {};
        // A linha é reaproveitada: sem texto, o nulo só vai para limpar uma observação anterior.
        const written = await writeWithNotes(notes || original.paymentNotes ? notes : undefined, (notesField, onRefused) =>
          updateOpenBoleto(id, original.amount, { status: 'PAID', payment_method: method, ...newDate, ...notesField },
            row => isPaidRow(row) && row.payment_method === method && sameMoney(row.amount, original.amount)
              && Object.entries({ ...newDate, ...notesField }).every(([key, value]) => (row[key] ?? null) === value), onRefused));
        if (written.result !== 'ok') return await boletoNotPaid(written.result, name);
        notesSaved = written.notesSaved;
        setData((prev: any) => ({
          ...prev,
          transactions: prev.transactions.map((t: Transaction) =>
            t.id === id ? { ...t, status: 'PAID', dueDate: boleto ? paidOn : t.dueDate, paymentMethod: method, paymentNotes: (notesSaved && notes) || undefined } : t
          )
        }));
      } else {
        // Tela desatualizada é barrada antes de gravar qualquer coisa.
        const current = await readTransactionRow(id);
        if (current === undefined) return await boletoNotPaid('refused', name);
        if (!isStillOpen(current, original.amount)) return await boletoNotPaid('changed', name);

        // Parcial: a parte paga vira outra linha com a data do pagamento e a observação; o saldo fica no vencimento original.
        const paidTrans: Transaction = { ...original, id: doubt?.paidId ?? getUUID(), amount: paid, status: 'PAID', dueDate: part?.due_date ?? paidOn, paymentMethod: method };
        if (!part) partialInDoubt.current.set(id, { paidId: paidTrans.id, balances: [original.amount] });
        // A parte paga já está no banco com estes mesmos dados: só falta reduzir o saldo.
        const inserted = part ? { result: 'ok' as const, notesSaved: !notes || 'payment_notes' in part } : await writeWithNotes(notes ?? undefined, (notesField, onRefused) => insertTransactionOnce({
          id: paidTrans.id,
          description: paidTrans.description,
          amount: paidTrans.amount,
          type: paidTrans.type,
          category: paidTrans.category,
          date: paidTrans.date,
          due_date: paidTrans.dueDate,
          status: paidTrans.status,
          has_boleto: paidTrans.hasBoleto,
          ...(boleto ? { supplier_id: paidTrans.supplierId, attachment_url: paidTrans.attachmentUrl } : {}),
          account_type: paidTrans.accountType || 'VARIABLE',
          installments_total: paidTrans.installmentsTotal,
          current_installment: paidTrans.currentInstallment,
          payment_method: paidTrans.paymentMethod,
          sale_id: paidTrans.saleId || null,
          ...notesField
        }, onRefused));
        if (inserted.result !== 'ok') {
          // Recusa na primeira vez garante que nada foi gravado; depois de uma dúvida, pode ser a anterior que chegou.
          if (inserted.result === 'refused' && !doubt) partialInDoubt.current.delete(id);
          return await boletoNotPaid(inserted.result === 'refused' && doubt ? 'unknown' : inserted.result, name);
        }
        if (doubt && !part) {
          // Com o id reaproveitado, o "já existe" pode ser a tentativa anterior, com outros dados.
          const written = await readTransactionRow(paidTrans.id);
          if (!written || !isThisPayment(written)) return await boletoNotPaid('unknown', name);
        }
        notesSaved = inserted.notesSaved;
        paidTrans.paymentNotes = (notesSaved && notes) || undefined;

        // Reduzir o saldo é o último passo: se gravou, o pagamento está completo e não há o que restaurar.
        const reduced = await updateOpenBoleto(id, original.amount, { amount: remaining },
          row => !isPaidRow(row) && sameMoney(row.amount, remaining));
        if (reduced !== 'ok') {
          // A linha paga só sai se o saldo comprovadamente não foi reduzido; na dúvida ela fica, para a dívida não sumir.
          // Ao retomar, "mudou" pode ser a redução da tentativa anterior chegando agora: a linha paga também fica.
          const undone = reduced !== 'unknown' && !(part && reduced === 'changed') && await removeTransactionRow(paidTrans.id);
          if (undone) partialInDoubt.current.delete(id);
          // A parte retomada já estava na tela: recarrega para ela sair da lista.
          if (undone && part && reduced === 'refused') await refreshData(true);
          return await boletoNotPaid(undone ? reduced : 'unknown', name);
        }

        partialInDoubt.current.delete(id);
        setData((prev: any) => ({
          ...prev,
          transactions: [
            paidTrans,
            // A recarga em tempo real pode ter trazido as duas linhas antes daqui.
            ...prev.transactions.filter((t: Transaction) => t.id !== paidTrans.id)
              .map((t: Transaction) => t.id === id && t.amount === original.amount ? { ...t, amount: remaining } : t)
          ]
        }));
      }

      addNotification(`Pagamento de R$ ${paid.toLocaleString('pt-BR')} registrado!`, 'success');
      if (!notesSaved) addNotification('A observação não foi salva: o sistema ainda não guarda esse texto. A baixa foi feita normalmente, não pague de novo.', 'error');
      return true;
    } finally {
      payingBoletos.current.delete(id);
    }
  };

  const payBoleto = async (id: string, amount: number, method: string, notes?: string): Promise<boolean> => {
    const original: Transaction | undefined = data.transactions.find((t: Transaction) => t.id === id);
    if (!original || !isPayableBoleto(original)) {
      addNotification('Não foi possível registrar o pagamento deste boleto.', 'error');
      return false;
    }
    return registerPayment(original, amount, method, notes, '');
  };

  /** Responde se a baixa foi gravada: em falha, a tela mantém o modal aberto com o que foi digitado. */
  const splitTransactionPayment = async (originalId: string, paidAmount: number, method: string, notes: string, date: string): Promise<boolean> => {
    const original: Transaction | undefined = data.transactions.find((t: Transaction) => t.id === originalId);
    if (!original) {
      addNotification('Este lançamento não está mais na lista. Nada foi pago.', 'error');
      return false;
    }
    return registerPayment(original, paidAmount, method, notes, date);
  };

  const updateTransaction = async (t: Transaction, expected?: Pick<Transaction, 'amount' | 'status'>): Promise<boolean> => {
    const todayStr = formatISO(new Date());
    const finalStatus = (t.status === 'PENDING' && t.dueDate < todayStr) ? 'LATE' : t.status;
    const previous = data.transactions.find((i: Transaction) => i.id === t.id);
    // `previous` acompanha a recarga da tela; o que o usuário viu ao abrir o formulário é `expected`.
    const seen = expected ?? previous;
    const payingNow = finalStatus === 'PAID' && !!seen && seen.status !== 'PAID';
    // A edição não envia a observação do pagamento: vale a que está gravada. Voltar para em aberto a apaga, e pagar por aqui
    // também: o texto que estava na linha em aberto é de outra baixa.
    const clearNotes = !!previous?.paymentNotes && (finalStatus !== 'PAID' || payingNow);
    // Marcar um boleto como pago por aqui também é baixa: vale a data do clique.
    const paidNow = payingNow && isPayableBoleto(t);
    const ut = { ...t, status: finalStatus, dueDate: paidNow ? todayStr : t.dueDate, paymentNotes: clearNotes ? undefined : previous?.paymentNotes };
    const orphan = orphanedAttachment(previous?.attachmentUrl, ut.attachmentUrl, ut.id, data.transactions);

    const showUpdated = () => setData((prev: any) => ({ ...prev, transactions: prev.transactions.map((i: Transaction) => i.id === ut.id ? ut : i) }));
    const fields = {
      description: ut.description,
      amount: ut.amount,
      type: ut.type,
      category: ut.category,
      date: ut.date,
      due_date: ut.dueDate,
      status: ut.status,
      // null limpa o anexo removido na tela (undefined não seria enviado).
      attachment_url: ut.attachmentUrl || null,
      account_type: ut.accountType || 'VARIABLE',
      installments_total: ut.installmentsTotal,
      current_installment: ut.currentInstallment,
      payment_method: ut.paymentMethod,
      ...(clearNotes ? { payment_notes: null } : {})
    };

    // Uma parcial sem confirmação pode já ter gravado a parte paga: quitar o valor cheio por cima pagaria duas vezes.
    if (payingNow) {
      const name = isPayableBoleto(t) ? 'boleto' : 'lançamento';
      const doubt = await readPartialInDoubt(ut.id);
      if (doubt === 'unread') return await boletoNotPaid('unknown', name);
      if (doubt?.part && doubt.balance !== 'reduced') {
        if (!doubt.keep) partialInDoubt.current.delete(ut.id);
        await refreshData(true);
        addNotification(partialInDoubtNotice(doubt, doubt.part, name), 'error');
        return false;
      }
      if (doubt?.balance === 'reduced') {
        partialInDoubt.current.delete(ut.id);
        if (!isStillOpen(doubt.current, seen.amount)) return await boletoNotPaid('changed', name);
      }
    }

    // Baixa de boleto: a tela só mostra como pago depois que o banco confirma.
    if (paidNow) {
      if (payingBoletos.current.has(ut.id)) return false;
      payingBoletos.current.add(ut.id);
      try {
        const result = await updateOpenBoleto(ut.id, seen.amount, fields,
          row => isPaidRow(row) && row.due_date === ut.dueDate && sameMoney(row.amount, ut.amount));
        if (result !== 'ok') return await boletoNotPaid(result);
        showUpdated();
        if (orphan) await removeUnusedBoletoFile(orphan);
        return true;
      } finally {
        payingBoletos.current.delete(ut.id);
      }
    }

    // A tela só muda depois que o banco confirma: em falha, ela fica com o que está gravado.
    const condition = expected && { amount: expected.amount, paid: expected.status === 'PAID' };
    let refusal = '';
    const onRefused = (message: string) => { refusal = message; };
    let result = await updateTransactionRow(ut.id, fields, { expected: condition, onRefused });

    if (result === 'refused' && refusal.includes('account_type')) {
      console.warn('Column account_type missing. Updating without it.');
      result = await updateTransactionRow(ut.id, {
        description: ut.description,
        amount: ut.amount,
        type: ut.type,
        category: ut.category,
        date: ut.date,
        due_date: ut.dueDate,
        status: ut.status,
        supplier_id: ut.supplierId,
        has_boleto: ut.hasBoleto,
        attachment_url: ut.attachmentUrl || null,
        installments_total: ut.installmentsTotal,
        current_installment: ut.currentInstallment,
        ...(clearNotes ? { payment_notes: null } : {})
      }, { expected: condition, onRefused });
      if (result === 'ok') addNotification('Aviso: Funcionalidade de conta fixa indisponível (Banco desatualizado).', 'info');
    }

    if (result !== 'ok') {
      console.error('Error updating transaction:', refusal || result);
      await refreshData(true);
      addNotification({
        refused: 'Erro ao atualizar transação. Nada foi alterado.',
        changed: 'Este lançamento mudou em outra aba ou aparelho. Nada foi salvo: confira os dados atualizados.',
        unknown: 'Não foi possível confirmar se a alteração foi salva. Confira o lançamento antes de tentar de novo.',
      }[result], 'error');
      return false;
    }
    showUpdated();
    if (orphan) await removeUnusedBoletoFile(orphan);
    return true;
  };

  const deleteTransaction = async (id: string) => {
    const removed = data.transactions.find((t: Transaction) => t.id === id);
    const orphan = orphanedAttachment(removed?.attachmentUrl, null, id, data.transactions);
    setData((prev: any) => ({ ...prev, transactions: prev.transactions.filter((t: Transaction) => t.id !== id) }));
    const { error } = await supabase.from('transactions').delete().eq('id', id);
    if (error) {
      addNotification('Erro ao excluir transação.', 'error');
      await refreshData(true);
    } else if (orphan) {
      await removeUnusedBoletoFile(orphan);
    }
  };

  const addProduct = async (p: Product) => {
    // Optimistic Update
    setData((prev: any) => ({ ...prev, products: [...prev.products, p] }));

    // Supabase Insert
    const payload: any = {
      id: p.id,
      name: p.name,
      price: p.price,
      cost: p.cost,
      quantity: p.quantity,
      min_stock: p.minStock,
      sku: p.sku,
      category: p.category,
      image: p.image,
      description: p.description,
      entry_date: p.entryDate,
      has_variations: p.hasVariations || false,
      variants: p.variants || []
    };

    const { error } = await supabase.from('products').insert(payload);

    if (error) {
      // Fallback if DB columns has_variations/variants don't exist yet
      if (error.code === 'PGRST204' || error.message?.includes('has_variations') || error.message?.includes('variants')) {
        delete payload.has_variations;
        delete payload.variants;
        await supabase.from('products').insert(payload);
      } else {
        console.error('Error adding product:', error);
        addNotification('Erro ao salvar produto no banco de dados', 'error');
        return;
      }
    }
    addNotification('Produto salvo com sucesso', 'success');
  };

  const updateProduct = async (p: Product) => {
    // Audit check: log adjustment if quantity changed manually
    const oldProduct = data.products.find((prod: Product) => prod.id === p.id);
    if (oldProduct && oldProduct.quantity !== p.quantity) {
      const diff = p.quantity - oldProduct.quantity;
      if (Math.abs(diff) > 0) {
        await addStockMovement({
          id: getUUID(),
          productId: p.id,
          productName: p.name,
          quantity: diff,
          type: 'ADJUSTMENT',
          date: formatBrazilDateTime(),
          observations: 'Ajuste manual de estoque via painel'
        });
      }
    }

    setData((prev: any) => ({ ...prev, products: prev.products.map((i: Product) => i.id === p.id ? p : i) }));

    const payload: any = {
      name: p.name,
      price: p.price,
      cost: p.cost,
      quantity: p.quantity,
      min_stock: p.minStock,
      sku: p.sku,
      category: p.category,
      image: p.image,
      description: p.description,
      entry_date: p.entryDate,
      has_variations: p.hasVariations || false,
      variants: p.variants || []
    };

    const { error } = await supabase.from('products').update(payload).eq('id', p.id);

    if (error) {
      if (error.code === 'PGRST204' || error.message?.includes('has_variations') || error.message?.includes('variants')) {
        delete payload.has_variations;
        delete payload.variants;
        await supabase.from('products').update(payload).eq('id', p.id);
      } else {
        addNotification('Erro ao atualizar produto', 'error');
      }
    }
  };

  const deleteProduct = async (id: string) => {
    setData((prev: any) => ({ ...prev, products: prev.products.filter((i: Product) => i.id !== id) }));
    const { error } = await supabase.from('products').delete().eq('id', id);
    if (error) addNotification('Erro ao deletar produto', 'error');
  };

  const registerStockEntry = async (productId: string, quantity: number, cost: number, date: string, observations?: string, variantId?: string) => {
    const product = data.products.find(p => p.id === productId);
    if (!product) return;

    const newQuantity = product.quantity + quantity;
    const selectedVariant = product.variants?.find(v => v.id === variantId);
    const updatedVariants = variantId && product.variants
      ? product.variants.map(v => v.id === variantId ? { ...v, quantity: v.quantity + quantity, cost } : v)
      : product.variants;

    // 1. Update local state
    setData((prev: any) => ({
      ...prev,
      products: prev.products.map((p: Product) => p.id === productId ? { ...p, quantity: newQuantity, cost, entryDate: date, variants: updatedVariants } : p)
    }));

    // 2. Update DB
    const { error: productError } = await supabase.from('products').update({
      quantity: newQuantity,
      cost,
      entry_date: date,
      variants: updatedVariants || []
    }).eq('id', productId);

    if (productError) {
      console.error('Error updating stock entry:', productError);
      addNotification('Erro ao atualizar estoque', 'error');
      return;
    }

    // 3. Log Stock Movement
    await addStockMovement({
      id: getUUID(),
      productId,
      productName: product.name,
      quantity,
      type: 'PURCHASE',
      date: date,
      variantId,
      variantName: selectedVariant?.name,
      unitCost: cost,
      observations: observations || `Entrada manual de estoque${selectedVariant ? ` - ${selectedVariant.name}` : ''}`
    });

    addNotification(`Entrada de ${quantity} unidades${selectedVariant ? ` da variação ${selectedVariant.name}` : ''} registrada com sucesso`, 'success');
  };

  /**
   * Venda nova numa única transação no banco (RPC create_sale, migração 059 do Backend).
   * O servidor faz estoque, encomendas, OS, entregas e lançamentos conforme os módulos ligados;
   * o front não repete nada disso. Vale para todos os papéis (o vendedor não tem mais INSERT direto).
   */
  /** `onError` recebe a mensagem (o PDV mobile não mostra as notificações do desktop). */
  const addSale = async (s: Sale, onError?: (message: string) => void) => {
    const fail = (message: string) => {
      addNotification(message, 'error');
      onError?.(message);
      return false;
    };
    if (!s.items || s.items.length === 0) {
      return fail('Erro: Não é possível salvar uma venda sem itens.');
    }

    // Sem o módulo de Entregas, toda venda é retirada na loja.
    if (!isModuleEnabled('deliveries') && s.deliveryType === 'DELIVERY') {
      s = { ...s, deliveryType: 'PICKUP' };
    }

    // Valores no formato que o create_sale (060) confere: centavos, quantidade inteira > 0,
    // total = subtotal − desconto, à vista sem entrada/restante, dividido com restante = total − entrada.
    const qty = (i: SaleItem) => Number(i.quantity);
    if (s.items.some(i => !Number.isInteger(qty(i)) || qty(i) <= 0)) {
      return fail('A quantidade de cada item deve ser maior que zero.');
    }
    const subtotal = s.items.reduce((acc, i) => acc + qty(i) * (Number(i.unitPrice) || 0), 0);
    const discount = roundMoney(Number(s.discount) || 0);
    if (discount < 0 || discount > roundMoney(subtotal)) {
      return fail(`O desconto deve ficar entre 0 e o subtotal (${roundMoney(subtotal).toFixed(2)}).`);
    }
    // Limite do vendedor (D4): bloqueia antes do envio; o create_sale confere de novo.
    const discountProblem = sellerDiscountProblem({ role, isPlatformAdmin, subtotal, discount, limitPercent: sellerDiscountLimit });
    if (discountProblem) return fail(discountProblem);
    const total = roundMoney(subtotal - discount);
    // A tela calcula o total; se divergir dos itens, mostra o erro em vez de corrigir em silêncio.
    if (Math.abs((Number(s.total) || 0) - total) > 0.01) {
      return fail(`O total da venda não confere com os itens (calculado: ${total.toFixed(2)}).`);
    }
    const partial = s.paymentType === 'PARTIAL';
    const downPayment = partial ? roundMoney(Math.min(Math.max(0, Number(s.downPayment) || 0), total)) : 0;
    s = {
      ...s,
      discount,
      total,
      downPayment: partial ? downPayment : s.downPayment,
      remainingAmount: partial ? roundMoney(total - downPayment) : 0,
      cardFeeAmount: roundMoney(Number(s.cardFeeAmount) || 0),
    };

    setData((prev: any) => ({ ...prev, sales: [...prev.sales, s] }));

    const pSale = {
      id: s.id,
      customer_name: s.customerName,
      customer_phone: s.customerPhone,
      customer_address: s.customerAddress,
      delivery_type: s.deliveryType,
      delivery_date: s.deliveryDate || null,
      date: s.date,
      total: s.total,
      discount: s.discount,
      payment_method: s.paymentMethod,
      down_payment_method: s.downPaymentMethod,
      remaining_payment_method: s.remainingPaymentMethod,
      payment_type: partial ? 'PARTIAL' : 'FULL',
      down_payment: partial ? downPayment : 0,
      remaining_amount: s.remainingAmount,
      remaining_status: s.remainingStatus,
      status: s.status,
      observations: s.observations,
      card_fee_amount: s.cardFeeAmount || 0,
      card_fee_percentage: s.cardFeePercentage || 0,
      card_installments: s.cardInstallments || 0,
    };

    const pItems = s.items.map(i => {
      // Item avulso não tem produto; produto do catálogo vai sempre com o id e o servidor confere a loja.
      return {
        product_id: i.productId || null,
        product_name: i.productName || 'Item sem nome',
        description: i.description,
        quantity: qty(i),
        unit_price: Number(i.unitPrice) || 0,
        category: i.category || 'Geral',
        service_type: i.serviceType,
        service_specs: typeof i.serviceSpecs === 'object' ? JSON.stringify(i.serviceSpecs) : i.serviceSpecs,
        color: i.color,
        variant_id: i.variantId || null,
        variant_name: i.variantName || null,
        by_order: !!i.byOrder,
      };
    });

    const { error } = await supabase.rpc('create_sale', { p_sale: pSale, p_items: pItems });
    if (error) {
      console.error('❌ STORE: Erro ao criar venda (create_sale):', error);
      setData((prev: any) => ({ ...prev, sales: prev.sales.filter((sale: Sale) => sale.id !== s.id) }));
      return fail(`Erro ao criar venda: ${error.message}`);
    }

    addNotification('Venda finalizada com sucesso', 'success');
    // Estoque, encomendas, OS, entregas e lançamentos foram gerados no servidor: recarrega sem tela de carga.
    await refreshData(true);
    return true;
  };

  const updateSale = async (s: Sale) => {
    // Edição de venda é do dono/gerente: edit_sale_items (058) e o gatilho da 059 recusam o vendedor.
    if (!isManager) {
      addNotification('Só o dono ou o gerente altera uma venda.', 'error');
      return false;
    }
    if (!s.items || s.items.length === 0) {
      addNotification('Erro: Não é possível atualizar uma venda removendo todos os itens.', 'error');
      return false;
    }

    const previousSale = data.sales.find((item: Sale) => item.id === s.id);
    if (!previousSale) {
      addNotification('Erro: Venda não encontrada para edição.', 'error');
      return false;
    }

    const updatedSale: Sale = { ...previousSale, ...s };
    setData((prev: any) => ({ ...prev, sales: prev.sales.map((item: Sale) => item.id === s.id ? updatedSale : item) }));

    const rollback = () => {
      setData((prev: any) => ({ ...prev, sales: prev.sales.map((item: Sale) => item.id === s.id ? previousSale : item) }));
    };

    // Itens de produto, estoque e total gravados em uma única transação no banco (migração 020: edit_sale_items).
    // Itens com variante ainda não passam por essa função: o banco exige ajuste manual de estoque.
    if (updatedSale.items.some(i => i.variantId)) {
      addNotification('Venda com variação: cancele e refaça', 'error');
      rollback();
      return false;
    }

    const itemsPayload = updatedSale.items.map(i => {
      // FK Safety: só envia product_id se o produto existir na loja
      const productExists = data.products.some((p: Product) => p.id === i.productId);
      return {
        product_id: (i.productId && productExists) ? i.productId : null,
        product_name: i.productName || 'Item sem nome',
        description: i.description,
        quantity: i.quantity || 1,
        unit_price: i.unitPrice || 0,
        category: i.category || 'Geral',
        service_type: i.serviceType,
        service_specs: typeof i.serviceSpecs === 'object' ? JSON.stringify(i.serviceSpecs) : i.serviceSpecs,
        color: i.color,
        by_order: i.byOrder
      };
    });

    const { error: itemsRpcError } = await supabase.rpc('edit_sale_items', {
      p_sale: s.id,
      p_items: itemsPayload,
      p_total: updatedSale.total,
      p_discount: updatedSale.discount || 0
    });

    if (itemsRpcError) {
      console.error('❌ STORE: Erro ao salvar itens da venda (edit_sale_items):', itemsRpcError);
      addNotification(`Erro ao salvar venda: ${itemsRpcError.message}`, 'error');
      rollback();
      return false;
    }

    const { error } = await supabase.from('sales').update({
      customer_name: updatedSale.customerName,
      customer_phone: updatedSale.customerPhone,
      customer_address: updatedSale.customerAddress,
      delivery_type: updatedSale.deliveryType,
      date: updatedSale.date,
      total: updatedSale.total,
      discount: updatedSale.discount,
      payment_method: updatedSale.paymentMethod,
      down_payment_method: updatedSale.downPaymentMethod,
      remaining_payment_method: updatedSale.remainingPaymentMethod,
      payment_type: updatedSale.paymentType,
      down_payment: updatedSale.downPayment,
      remaining_amount: updatedSale.remainingAmount,
      remaining_status: updatedSale.remainingStatus,
      status: updatedSale.status,
      observations: updatedSale.observations,
      delivery_date: updatedSale.deliveryDate || null,
      card_fee_amount: updatedSale.cardFeeAmount || 0,
      card_fee_percentage: updatedSale.cardFeePercentage || 0,
      card_installments: updatedSale.cardInstallments || 0
    }).eq('id', s.id);

    if (error) {
      console.error('❌ STORE: Itens salvos, mas erro ao atualizar cabeçalho da venda:', error);
      addNotification(`Itens salvos, mas o cabeçalho da venda falhou: ${error.message}`, 'error');
      await refreshData(true);
      return false;
    }

    // Recarrega do banco para pegar os novos IDs dos itens
    await refreshData(true);
    addNotification('Venda e produtos atualizados com sucesso!', 'success');
    return true;
  };

  /**
   * Exclusão de venda numa transação só no servidor (RPC delete_sale, migração 063):
   * devolve o estoque, grava o estorno e apaga lançamentos, itens, OS, entregas, encomendas e a venda.
   * Nada é apagado nem devolvido no cliente; o estado local só muda depois do sucesso (recarga).
   */
  const deleteSale = async (id: string) => {
    if (!isManager) {
      addNotification('Apenas dono ou gerente pode excluir vendas.', 'error');
      return;
    }
    const { error } = await supabase.rpc('delete_sale', { p_sale_id: id });
    if (error) {
      console.error('❌ STORE: Erro ao excluir venda (delete_sale):', error);
      addNotification(`Erro ao excluir venda: ${error.message}`, 'error');
      return;
    }
    await refreshData(true);
    addNotification('Venda excluída e produtos devolvidos ao estoque (se aplicável).', 'info');
  };

  const addStockMovement = async (m: StockMovement) => {
    setData((prev: any) => ({ ...prev, stockMovements: [m, ...(prev.stockMovements || [])] }));
    const { error } = await supabase.from('stock_movements').insert({
      id: m.id,
      product_id: m.productId,
      product_name: m.productName,
      quantity: m.quantity,
      type: m.type,
      date: m.date,
      observations: m.observations,
      user_id: m.userId,
      variant_id: m.variantId || null,
      variant_name: m.variantName || null,
      unit_cost: m.unitCost ?? null
    });
    if (error) console.error('Erro ao salvar log de estoque:', error);
  };

  const addSupplier = async (s: Supplier) => {
    setData((prev: any) => ({ ...prev, suppliers: [...prev.suppliers, s] }));

    const { error } = await supabase.from('suppliers').insert({
      id: s.id,
      name: s.name,
      company_name: s.companyName,
      cpf_cnpj: s.cpfCnpj,
      contact: s.contact,
      address: s.address,
      category: s.category
    });

    if (error) addNotification('Erro ao salvar fornecedor', 'error');
  };

  const updateSupplier = async (s: Supplier) => {
    setData((prev: any) => ({ ...prev, suppliers: prev.suppliers.map((i: Supplier) => i.id === s.id ? s : i) }));

    const { error } = await supabase.from('suppliers').update({
      name: s.name,
      company_name: s.companyName,
      cpf_cnpj: s.cpfCnpj,
      contact: s.contact,
      address: s.address,
      category: s.category
    }).eq('id', s.id);

    if (error) addNotification('Erro ao atualizar fornecedor', 'error');
  };

  const deleteSupplier = async (id: string) => {
    setData((prev: any) => ({ ...prev, suppliers: prev.suppliers.filter((i: Supplier) => i.id !== id) }));
    const { error } = await supabase.from('suppliers').delete().eq('id', id);
    if (error) addNotification('Erro ao deletar fornecedor', 'error');
  };

  const addCustomer = async (c: Customer) => {
    setData((prev: any) => ({ ...prev, customers: [...prev.customers, c] }));

    const { error } = await supabase.from('customers').insert({
      id: c.id,
      name: c.name,
      cpf_cnpj: c.cpfCnpj,
      phone: c.phone,
      email: c.email,
      address: c.address,
      notes: c.notes
    });

    if (error) addNotification('Erro ao salvar cliente', 'error');
  };

  const updateCustomer = async (c: Customer) => {
    setData((prev: any) => ({ ...prev, customers: prev.customers.map((i: Customer) => i.id === c.id ? c : i) }));

    const { error } = await supabase.from('customers').update({
      name: c.name,
      cpf_cnpj: c.cpfCnpj,
      phone: c.phone,
      email: c.email,
      address: c.address,
      notes: c.notes
    }).eq('id', c.id);

    if (error) addNotification('Erro ao atualizar cliente', 'error');
  };

  const deleteCustomer = async (id: string) => {
    setData((prev: any) => ({ ...prev, customers: prev.customers.filter((i: Customer) => i.id !== id) }));
    const { error } = await supabase.from('customers').delete().eq('id', id);
    if (error) addNotification('Erro ao deletar cliente', 'error');
  };

  const addDelivery = async (d: Delivery) => {
    setData((prev: any) => ({ ...prev, deliveries: [...prev.deliveries, d] }));
    await supabase.from('deliveries').insert(deliveryToRow(d));
  };

  const updateDeliveryStatus = async (id: string, status: Delivery['status']) => {
    setData((prev: any) => ({ ...prev, deliveries: prev.deliveries.map((d: Delivery) => d.id === id ? { ...d, status } : d) }));
    await supabase.from('deliveries').update({ status }).eq('id', id);
  };

  const updateDelivery = async (d: Delivery) => {
    setData((prev: any) => ({ ...prev, deliveries: prev.deliveries.map((i: Delivery) => i.id === d.id ? d : i) }));
    await supabase.from('deliveries').update({
      date: d.date,
      scheduled_time: d.scheduledTime,
      status: d.status,
      notes: d.notes
    }).eq('id', d.id);
  };

  const deleteDelivery = async (id: string) => {
    setData((prev: any) => ({ ...prev, deliveries: prev.deliveries.filter((d: Delivery) => d.id !== id) }));
    await supabase.from('deliveries').delete().eq('id', id);
  };

  // Helper to format specs for delivery notes (Detailed for Driver)
  const formatSpecsForDelivery = (specsStr: string): string => {
    try {
      const s: FurnitureSpecs = JSON.parse(specsStr);
      let desc = [];

      if (s.model) desc.push(`Modelo: ${s.model}`);
      if (s.modules && s.modules.length > 0) desc.push(`Módulos: ${s.modules.join('+')}`);
      if (s.seatsCount && s.seatsCount.length > 0) desc.push(`Assentos: ${s.seatsCount.join(',')}`);

      // Detalhes técnicos importantes para transporte
      if (s.arm?.types?.length) desc.push(`Braço: ${s.arm.types.join('/')}`);
      if (s.backrestConfig?.types?.includes('Solta')) desc.push('Almofada Solta (Cuidado)');

      if (s.observations) desc.push(`Obs: ${s.observations}`);

      return desc.join('. ');
    } catch {
      return specsStr; // Fallback se for texto simples
    }
  };

  // Devolve { error } ao chamador. Se o Supabase recusar ou a rede cair, a OS otimista é removida do estado local.
  const addProductionOrder = async (p: ProductionOrder): Promise<{ error: PostgrestError | null }> => {
    setData((prev: any) => ({ ...prev, productionOrders: [...prev.productionOrders, p] }));
    return insertOrRollback(() => supabase.from('production_orders').insert({
      id: p.id,
      sale_id: p.saleId,
      customer_name: p.customerName,
      customer_phone: p.customerPhone,
      customer_address: p.customerAddress,
      item_name: p.itemName,
      specs: p.specs,
      quantity: p.quantity,
      date: p.date,
      status: p.status,
      // Só vão no insert quando preenchidos (produção padrão não envia)
      ...(p.deadline ? { deadline: p.deadline } : {}),
      ...(p.totalValue !== undefined ? { total_value: p.totalValue } : {}),
      ...(p.downPayment !== undefined ? { down_payment: p.downPayment } : {}),
      ...(p.attachments?.length ? { attachments: p.attachments } : {})
    }), () => {
      setData((prev: any) => ({ ...prev, productionOrders: prev.productionOrders.filter((o: ProductionOrder) => o.id !== p.id) }));
    });
  };

  const deleteProductionOrder = async (id: string) => {
    setData((prev: any) => ({ ...prev, productionOrders: prev.productionOrders.filter((o: ProductionOrder) => o.id !== id) }));
    await supabase.from('production_orders').delete().eq('id', id);
  };

  // Monta a entrega da OS concluída com o que o motorista precisa saber
  const buildOrderDelivery = (order: ProductionOrder) => ({
    id: order.id, // mesmo id da OS: impede entrega duplicada (ver ensureOrderDelivery)
    customerName: order.customerName,
    address: order.customerAddress && order.customerAddress.length > 5
      ? order.customerAddress
      : 'Retirada na Loja / Endereço não informado',
    date: new Date().toISOString().split('T')[0],
    status: 'PENDING' as const,
    saleId: order.saleId,
    productionOrderId: order.id,
    // Telefone no formato que o link de WhatsApp do Deliveries.tsx reconhece: /\(\d{2}\)\s\d{4,5}-\d{4}/
    notes: `Item: ${order.itemName}. Detalhes: ${formatSpecsForDelivery(order.specs)}. ${order.customerPhone ? `Contato: ${order.customerPhone}` : 'Contato não informado'}.`,
    origin: 'PRODUCTION' as const
  });

  const savingOrders = useRef(new Set<string>()); // trava síncrona contra duplo clique

  // Grava primeiro e só depois muda a tela: o que aparece é o que está no banco.
  const changeOrderStatus = async (order: ProductionOrder, status: ProductionOrder['status']): Promise<boolean> => {
    const generation = loadGeneration.current;
    const apply = (change: (prev: any) => any) => {
      if (generation === loadGeneration.current) setData((prev: any) => ({ ...prev, ...change(prev) }));
    };
    const showDelivery = (delivery: Delivery) => apply(prev => ({
      deliveries: [delivery, ...prev.deliveries.filter((d: Delivery) => d.id !== delivery.id)]
    }));
    const hideDelivery = () => apply(prev => ({ deliveries: prev.deliveries.filter((d: Delivery) => d.id !== order.id) }));

    // --- AUTOMAÇÃO: CRIAR ENTREGA QUANDO CONCLUIR PRODUÇÃO (só com o módulo Entregas) ---
    // A entrega vai antes da OS: se ela falhar, a OS continua na etapa em que estava.
    let ensured: { delivery: Delivery; created: boolean } | null = null;
    if (status === 'COMPLETED' && isModuleEnabled('deliveries')) {
      const { data: result, error } = await ensureOrderDelivery(buildOrderDelivery(order));
      if (error) {
        console.error('Error creating delivery for production order:', error);
        addNotification(error.code === '42501'
          ? 'A OS não foi concluída: seu usuário não tem permissão para criar a entrega. Peça ao dono ou ao gerente.'
          : 'A OS não foi concluída: não foi possível gravar a entrega. Tente de novo.', 'error');
        return false;
      }
      ensured = result;
    }

    const orderError = await saveOrderStatus(order.id, status);
    if (orderError) {
      console.error('Error updating production order:', orderError);
      // A resposta pode ter se perdido depois de gravar, ou outro aparelho já mudou a etapa: vale o que está no banco.
      const current = await readOrderStatus(order.id);
      if (current.error || current.data.status !== status) {
        let next = 'Tente de novo.';
        if (ensured?.created && current.error) {
          showDelivery(ensured.delivery);
          next = 'Não deu para conferir a OS, então a entrega criada foi mantida. Confira a OS e conclua de novo se precisar.';
        } else if (ensured?.created) {
          const undo = await removePendingOrderDelivery(order.id);
          if (undo.error || undo.data.left) {
            showDelivery(undo.data?.left || ensured.delivery);
            next = 'A entrega já foi criada e será aproveitada quando você concluir de novo.';
          } else {
            hideDelivery();
          }
        }
        addNotification(`Não foi possível mudar a etapa da OS. ${next}`, 'error');
        return false;
      }
    }

    apply(prev => ({
      productionOrders: prev.productionOrders.map((o: ProductionOrder) => o.id === order.id ? { ...o, status } : o)
    }));
    if (ensured) {
      showDelivery(ensured.delivery);
      const closed = ({ DELIVERED: 'entregue', CANCELED: 'cancelada' } as Record<string, string>)[ensured.delivery.status];
      if (closed) addNotification(`OS concluída, mas a entrega dela já está ${closed}. Nenhuma entrega nova foi criada.`, 'error');
    }

    // --- REMOVER ENTREGA SE VOLTAR STATUS (só a criada ao concluir e ainda PENDING) ---
    if (status !== 'COMPLETED') {
      const { data: result, error } = await removePendingOrderDelivery(order.id);
      if (error) {
        console.error('Error removing delivery of production order:', error);
        addNotification('A OS mudou de etapa, mas não foi possível apagar a entrega pendente. Confira em Entregas.', 'error');
      } else if (result.left) {
        showDelivery(result.left); // pode ter saído para entrega em outro aparelho
        if (result.left.status === 'PENDING') {
          addNotification('A OS mudou de etapa, mas a entrega pendente continua em Entregas: só o dono ou o gerente pode apagar.', 'error');
        }
      } else {
        hideDelivery();
      }
    }
    return true;
  };

  const updateProductionOrderStatus = async (id: string, status: ProductionOrder['status']): Promise<boolean> => {
    const order = data.productionOrders.find((o: ProductionOrder) => o.id === id);
    if (!order || savingOrders.current.has(id)) return false;
    savingOrders.current.add(id);
    try {
      return await changeOrderStatus(order, status);
    } finally {
      savingOrders.current.delete(id);
    }
  };

  const updateCompanySettings = async (s: CompanySettings) => {
    setData((prev: any) => ({ ...prev, companySettings: s }));

    // Upsert logic for single row settings
    const { data: existing } = await supabase.from('company_settings').select('id').limit(1).single();

    const payload = {
      name: s.name,
      cnpj: s.cnpj,
      phone: s.phone,
      address: s.address,
      receipt_message: s.receiptMessage,
      logo: s.logo,
      primary_color: s.primaryColor,
      secondary_color: s.secondaryColor,
      terms_and_conditions: s.termsAndConditions
    };

    if (existing?.id) {
      await supabase.from('company_settings').update(payload).eq('id', existing.id);
    } else {
      await supabase.from('company_settings').insert(payload);
    }
  };

  const addCategory = async (c: Category) => {
    setData((prev: any) => ({ ...prev, categories: [...prev.categories, c] }));
    const { error } = await supabase.from('categories').insert({
      id: c.id,
      name: c.name,
      type: c.type,
      group_id: c.groupId,
      is_cmv: c.isCmv
    });

    if (error && error.message.includes('is_cmv')) {
      // Fallback if column doesn't exist yet
      const { error: fallbackError } = await supabase.from('categories').insert({
        id: c.id,
        name: c.name,
        type: c.type,
        group_id: c.groupId
      });
      if (fallbackError) addNotification(`Erro ao salvar categoria: ${fallbackError.message}`, 'error');
      else addNotification('Categoria salva (Aviso: Rode o SQL para habilitar CMV)', 'info');
    } else if (error) {
      console.error('Error adding category:', error);
      addNotification(`Erro ao salvar categoria: ${error.message}`, 'error');
    } else {
      addNotification('Categoria salva com sucesso', 'success');
    }
  };

  const updateCategory = async (c: Category) => {
    const oldCategory = data.categories.find((cat: Category) => cat.id === c.id);
    const oldName = oldCategory ? oldCategory.name : null;
    const nameChanged = oldName && oldName !== c.name;

    setData((prev: any) => {
      const updatedCategories = prev.categories.map((item: Category) => item.id === c.id ? c : item);
      let updatedTransactions = prev.transactions;
      
      if (nameChanged) {
        updatedTransactions = prev.transactions.map((t: Transaction) => 
          t.category === oldName ? { ...t, category: c.name } : t
        );
      }

      return {
        ...prev,
        categories: updatedCategories,
        transactions: updatedTransactions
      };
    });

    const { error } = await supabase.from('categories').update({
      name: c.name,
      type: c.type,
      group_id: c.groupId,
      is_cmv: c.isCmv
    }).eq('id', c.id);

    if (nameChanged) {
      const { error: txError } = await supabase.from('transactions')
        .update({ category: c.name })
        .eq('category', oldName);
        
      if (txError) {
        console.error('Erro ao atualizar categoria nas transações:', txError);
      }
    }

    if (error && error.message.includes('is_cmv')) {
      // Fallback if column doesn't exist yet
      const { error: fallbackError } = await supabase.from('categories').update({
        name: c.name,
        type: c.type,
        group_id: c.groupId
      }).eq('id', c.id);
      if (fallbackError) addNotification(`Erro ao atualizar categoria: ${fallbackError.message}`, 'error');
      else addNotification('Categoria e transações atualizadas (Aviso: Rode o SQL para habilitar CMV)', 'info');
    } else if (error) {
      console.error('Error updating category:', error);
      addNotification(`Erro ao atualizar categoria: ${error.message}`, 'error');
    } else {
      addNotification(nameChanged ? 'Categoria e transações atualizadas com sucesso' : 'Categoria atualizada com sucesso', 'success');
    }
  };

  const addCategoryGroup = async (g: CategoryGroup) => {
    setData((prev: any) => ({ ...prev, categoryGroups: [...prev.categoryGroups, g] }));
    const { error } = await supabase.from('category_groups').insert({
      id: g.id,
      name: g.name,
      description: g.description,
      created_at: g.createdAt
    });
    if (error) {
      console.error('Error adding category group:', error);
      addNotification(`Erro ao salvar grupo: ${error.message}`, 'error');
    } else {
      addNotification('Grupo salvo com sucesso', 'success');
    }
  };

  const updateCategoryGroup = async (g: CategoryGroup) => {
    setData((prev: any) => ({ ...prev, categoryGroups: prev.categoryGroups.map((item: CategoryGroup) => item.id === g.id ? g : item) }));
    const { error } = await supabase.from('category_groups').update({
      name: g.name,
      description: g.description
    }).eq('id', g.id);
    if (error) {
      console.error('Error updating category group:', error);
      addNotification(`Erro ao atualizar grupo: ${error.message}`, 'error');
    } else {
      addNotification('Grupo atualizado com sucesso', 'success');
    }
  };

  const deleteCategoryGroup = async (id: string) => {
    setData((prev: any) => ({
      ...prev,
      categoryGroups: prev.categoryGroups.filter((g: CategoryGroup) => g.id !== id),
      // Set groupId to null for categories in this group
      categories: prev.categories.map((c: Category) => c.groupId === id ? { ...c, groupId: undefined } : c)
    }));
    const { error } = await supabase.from('category_groups').delete().eq('id', id);
    if (error) {
      console.error('Error deleting category group:', error);
      addNotification(`Erro ao deletar grupo: ${error.message}`, 'error');
    } else {
      addNotification('Grupo deletado com sucesso', 'success');
    }
  };

  const deleteCategory = async (id: string) => {
    setData((prev: any) => ({ ...prev, categories: prev.categories.filter((c: Category) => c.id !== id) }));
    await supabase.from('categories').delete().eq('id', id);
  };

  // User Actions (Profiles)
  // Note: Creating a new user via 'addUser' won't create Auth login, only a profile record (if RLS allows).
  // Ideally users should Sign Up. Here we can only manage existing profiles.

  const addUser = async (u: User) => {
    // Only update local state for visual feedback, but warn about Auth
    setData((prev: any) => ({ ...prev, users: [...prev.users, u] }));
    addNotification('Para criar login real, o usuário deve se cadastrar na tela inicial. Criando apenas registro local...', 'info');

    // Attempt insert into profiles if possible (will fail if ID not in auth.users due to FK)
    // So we skip DB insert here to avoid crash, unless we have a real ID.
  };

  const updateUser = async (u: User) => {
    setData((prev: any) => ({ ...prev, users: prev.users.map((item: User) => item.id === u.id ? u : item) }));

    await supabase.from('profiles').update({
      name: u.name,
      // email is usually managed by Auth, but we can update profile copy
      department: u.department,
      roles: u.roles
    }).eq('id', u.id);
  };

  const deleteUser = async (id: string) => {
    setData((prev: any) => ({ ...prev, users: prev.users.filter((u: User) => u.id !== id) }));
    await supabase.from('profiles').delete().eq('id', id);
  };

  const addQuote = async (q: Quote) => {
    setData((prev: any) => ({ ...prev, quotes: [q, ...prev.quotes] })); // Add to top

    // 1. Insert Quote
    const { error } = await supabase.from('quotes').insert({
      id: q.id,
      quote_number: q.quoteNumber,
      status: q.status || 'rascunho',
      client_name: q.clientName,
      client_phone: q.clientPhone,
      discount: q.discount,
      validity_days: q.validityDays,
      observations: q.observations,
      payment_method: q.paymentMethod,
      payment_type: q.paymentType,
      down_payment: q.downPayment,
      remaining_amount: q.remainingAmount,
      remaining_status: q.remainingStatus,
      remaining_payment_method: q.remainingPaymentMethod,
      subtotal: q.subtotal,
      total: q.total,
      date: q.date
    });

    if (error) {
      console.error('Error adding quote:', error);
      addNotification('Erro ao salvar orçamento', 'error');
    } else {
      // 2. Insert Items
      const items = q.items.map(i => ({
        id: i.id,
        quote_id: q.id,
        product_id: i.productId,
        variant_id: i.variantId,
        variant_name: i.variantName,
        product_name: i.productName,
        product_sku: i.productSku,
        quantity: i.quantity,
        unit_price: i.unitPrice,
        total: i.total,
        service_type: i.serviceType,
        service_specs: i.serviceSpecs,
        image: i.image,
        category: i.category,
        description: i.description
      }));
      const { error: itemsError } = await supabase.from('quote_items').insert(items);

      if (itemsError) {
        console.error('Error adding quote items:', itemsError);
        addNotification('Orçamento salvo, mas houve erro nos itens', 'info');
      } else {
        addNotification('Orçamento salvo com sucesso', 'success');
      }
      return true;
    }
    return false;
  };

  const updateQuote = async (q: Quote) => {
    setData((prev: any) => ({ ...prev, quotes: prev.quotes.map((item: Quote) => item.id === q.id ? q : item) }));

    // converted_sale_id só é gravado quando existe: salvar o orçamento não pode apagar o vínculo com a venda
    const { error } = await supabase.from('quotes').update({
      ...(q.status ? { status: q.status } : {}),
      ...(q.convertedSaleId ? { converted_sale_id: q.convertedSaleId } : {}),
      client_name: q.clientName,
      client_phone: q.clientPhone,
      discount: q.discount,
      validity_days: q.validityDays,
      observations: q.observations,
      payment_method: q.paymentMethod,
      payment_type: q.paymentType,
      down_payment: q.downPayment,
      remaining_amount: q.remainingAmount,
      remaining_status: q.remainingStatus,
      remaining_payment_method: q.remainingPaymentMethod,
      subtotal: q.subtotal,
      total: q.total,
      date: q.date
    }).eq('id', q.id);

    if (error) {
      addNotification('Erro ao atualizar orçamento', 'error');
    } else {
      // Replace items: Delete all and re-insert
      await supabase.from('quote_items').delete().eq('quote_id', q.id);

      const items = q.items.map(i => ({
        id: i.id,
        quote_id: q.id,
        product_id: i.productId,
        variant_id: i.variantId,
        variant_name: i.variantName,
        product_name: i.productName,
        product_sku: i.productSku,
        quantity: i.quantity,
        unit_price: i.unitPrice,
        total: i.total,
        service_type: i.serviceType,
        service_specs: i.serviceSpecs,
        image: i.image,
        category: i.category,
        description: i.description
      }));
      await supabase.from('quote_items').insert(items);
      addNotification('Orçamento atualizado', 'success');
      return true;
    }
    return false;
  };

  // Grava o vínculo orçamento → venda (chamado pelo PDV após salvar a venda convertida)
  const linkQuoteToSale = async (quoteId: string, saleId: string) => {
    setData((prev: any) => ({ ...prev, quotes: prev.quotes.map((q: Quote) => q.id === quoteId ? { ...q, convertedSaleId: saleId } : q) }));
    const { error } = await supabase.from('quotes').update({ converted_sale_id: saleId }).eq('id', quoteId);
    if (error) console.error('Error linking quote to sale:', error);
  };

  const deleteQuote = async (id: string) => {
    setData((prev: any) => ({ ...prev, quotes: prev.quotes.filter((q: Quote) => q.id !== id) }));
    const { error } = await supabase.from('quotes').delete().eq('id', id);
    if (error) addNotification('Erro ao remover orçamento', 'error');
    else addNotification('Orçamento removido', 'info');
  };

  const addOrder = async (o: Order) => {
    setData((prev: any) => ({ ...prev, orders: [o, ...prev.orders] }));
    const { error } = await supabase.from('orders').insert({
      id: o.id,
      sale_id: o.saleId,
      product_id: o.productId,
      customer_name: o.customerName,
      product_name: o.productName,
      quantity: o.quantity,
      date: o.date,
      status: o.status,
      notes: o.notes
    });
    if (error) addNotification('Erro ao salvar encomenda', 'error');
  };

  const updateOrder = async (o: Order) => {
    const oldOrder = data.orders.find(item => item.id === o.id);

    // Reposição de estoque quando marcar como RECEBIDO
    if (oldOrder && oldOrder.status !== 'RECEIVED' && o.status === 'RECEIVED') {

      // NEW LOGIC: Only add to stock if it is NOT linked to a Sale
      if (!o.saleId) {
        const product = data.products.find(p => p.id === o.productId);
        if (product) {
          await updateProduct({
            ...product,
            quantity: product.quantity + o.quantity
          });
          addNotification(`Estoque de ${o.productName} reposto (+${o.quantity})`, 'success');
        }
      } else {
        // It's for a sale, so we just mark as received but don't add to general stock
        // Instead, we might want to notify that it's ready for delivery
        addNotification(`Encomenda da Venda recebida. Pronto para entrega/retirada.`, 'info');
      }

      // AUTO-DELIVERY: Create delivery record Se for VENDA e entrega for requerida
      if (o.saleId && isModuleEnabled('deliveries')) {
        const sale = data.sales.find((s: Sale) => s.id === o.saleId);
        if (sale && sale.deliveryType === 'DELIVERY') {
          const saleOrders = data.orders.filter((ord: Order) => ord.saleId === o.saleId);
          // allReceived verifica se TODOS os itens da venda (incluindo o que está sendo atualizado AGORA) estão RECEIVED
          const allReceived = saleOrders.every((ord: Order) => ord.id === o.id ? true : ord.status === 'RECEIVED');

          if (allReceived) {
            const existingDelivery = data.deliveries.find((d: Delivery) => d.saleId === o.saleId && d.origin === 'SALES');

            if (!existingDelivery) {
              const notes = saleOrders.map((ord: Order) => {
                const qty = ord.id === o.id ? o.quantity : ord.quantity;
                const name = ord.id === o.id ? o.productName : ord.productName;
                return `Item: ${name} (Qtd: ${qty})`;
              }).join('\\n');

              const delivery: Delivery = {
                id: getUUID(),
                customerName: o.customerName || sale.customerName,
                address: sale.customerAddress || 'Endereço não informado',
                date: new Date().toISOString().split('T')[0],
                status: 'PENDING',
                saleId: o.saleId,
                notes: notes,
                origin: 'SALES'
              };
              await addDelivery(delivery);
              addNotification('Todos os itens chegaram! Entrega única gerada para envio.', 'success');
            }
          } else {
             addNotification('Item recebido. Faltam outros itens do pedido chegarem para liberar a entrega.', 'info');
          }
        }
      }
    }
    // Reverter estoque se desmarcar como RECEBIDO (opcional, mas evita erros)
    else if (oldOrder && oldOrder.status === 'RECEIVED' && o.status !== 'RECEIVED') {
      // Only reduce if we added it (i.e. no saleId)
      if (!o.saleId) {
        const product = data.products.find(p => p.id === o.productId);
        if (product) {
          await updateProduct({ ...product, quantity: product.quantity - o.quantity });
          addNotification(`Estoque de ${o.productName} estornado (-${o.quantity})`, 'info');
        }
      }
    }

    setData((prev: any) => ({ ...prev, orders: prev.orders.map((item: Order) => item.id === o.id ? o : item) }));
    await supabase.from('orders').update({
      status: o.status,
      notes: o.notes
    }).eq('id', o.id);
  };

  const deleteOrder = async (id: string) => {
    setData((prev: any) => ({ ...prev, orders: prev.orders.filter((o: Order) => o.id !== id) }));
    await supabase.from('orders').delete().eq('id', id);
  };

  const addCardFee = async (f: CardFee) => {
    setData((prev: any) => ({ ...prev, cardFees: [...prev.cardFees, f] }));
    const { error } = await supabase.from('card_fees').insert({
      id: f.id,
      installments: f.installments,
      percentage: f.percentage
    });
    if (error) {
      addNotification('Erro ao salvar taxa', 'error');
      return false;
    }
    return true;
  };

  const updateCardFee = async (f: CardFee) => {
    setData((prev: any) => ({ ...prev, cardFees: prev.cardFees.map((item: CardFee) => item.id === f.id ? f : item) }));
    const { error } = await supabase.from('card_fees').update({
      installments: f.installments,
      percentage: f.percentage
    }).eq('id', f.id);
    if (error) {
      addNotification('Erro ao atualizar taxa', 'error');
      return false;
    }
    return true;
  };

  const deleteCardFee = async (id: string) => {
    setData((prev: any) => ({ ...prev, cardFees: prev.cardFees.filter((f: CardFee) => f.id !== id) }));
    const { error } = await supabase.from('card_fees').delete().eq('id', id);
    if (error) {
      addNotification('Erro ao remover taxa', 'error');
      return false;
    }
    return true;
  };

  const importData = async (module: string, data: any[]) => {
    // 1. Optimistic Update (Immediate UI Feedback)
    setData((prev: any) => ({
      ...prev,
      // Map 'payables'/'receivables/transactions' to 'transactions' in store
      [module === 'payables' || module === 'receivables' ? 'transactions' : module]: [
        ...data,
        ...prev[module === 'payables' || module === 'receivables' ? 'transactions' : module]
      ]
    }));

    // 2. Prepare Data for Supabase (Map keys to snake_case)
    let tableName = '';
    let dbData: any[] = [];

    try {
      if (module === 'products') {
        tableName = 'products';
        dbData = data.map(i => ({
          id: i.id,
          name: i.name,
          price: i.price,
          cost: i.cost,
          quantity: i.quantity,
          min_stock: i.minStock,
          sku: i.sku,
          category: i.category
        }));
      } else if (module === 'customers') {
        tableName = 'customers';
        dbData = data.map(i => ({
          id: i.id,
          name: i.name,
          cpf_cnpj: i.cpfCnpj,
          phone: i.phone,
          email: i.email,
          address: i.address
          // notes excluded for now as it's not in standard import
        }));
      } else if (module === 'suppliers') {
        tableName = 'suppliers';
        dbData = data.map(i => ({
          id: i.id,
          name: i.name,
          company_name: i.companyName,
          cpf_cnpj: i.cpfCnpj,
          contact: i.contact,
          address: i.address,
          category: i.category
        }));
      } else if (module === 'transactions' || module === 'payables' || module === 'receivables') {
        tableName = 'transactions';
        dbData = data.map(i => ({
          id: i.id,
          description: i.description,
          amount: i.amount,
          type: i.type,
          category: i.category,
          date: i.date,
          due_date: i.dueDate,
          status: i.status || 'PENDING',
          account_type: i.accountType || 'VARIABLE'
        }));
      } else if (module === 'sales') {
        tableName = 'sales';
        dbData = data.map(i => ({
          id: i.id,
          customer_name: i.customerName,
          total: i.total,
          date: i.date,
          status: 'COMPLETED',
          payment_method: i.paymentMethod || 'CASH',
          payment_type: 'FULL',
          delivery_type: 'PICKUP'
        }));
      }

      if (tableName && dbData.length > 0) {
        console.log(`IMPORT: Saving ${dbData.length} rows to ${tableName}...`);
        const { error } = await supabase.from(tableName).insert(dbData);

        if (error) {
          console.error('IMPORT ERROR:', error);
          addNotification(`Erro ao salvar no banco: ${error.message}`, 'error');
          // Optional: Revert local state here if strict consistency is needed
        } else {
          addNotification('Dados salvos no banco com sucesso!', 'success');
        }
      }
    } catch (err: any) {
      console.error('CRITICAL IMPORT ERROR:', err);
      addNotification('Falha crítica na importação.', 'error');
    }
  };

  const addSimulations = async (sims: any[]) => {
    const formatted = sims.map(s => ({
      id: s.id || getUUID(),
      description: s.description,
      amount: Number(s.amount),
      due_date: s.dueDate.split('T')[0],
      group_id: s.groupId
    }));

    setSimulations(prev => [...prev, ...formatted.map(f => ({
      id: f.id, description: f.description, amount: f.amount, dueDate: f.due_date, groupId: f.group_id
    }))]);

    const { error } = await supabase.from('simulations').insert(formatted);
    if (error) {
      console.error('Error saving simulations:', error);
      addNotification(`Erro no Banco: ${error.message}${error.hint ? ' - ' + error.hint : ''}`, 'error');
    } else {
      addNotification('Projeção salva com sucesso!', 'success');
    }
  };

  const deleteSimulationGroup = async (groupId: string) => {
    setSimulations(prev => prev.filter(s => s.groupId !== groupId));
    const { error } = await supabase.from('simulations').delete().eq('group_id', groupId);
    if (error) {
      console.error('Error deleting simulation group:', error);
      addNotification('Erro ao remover projeção.', 'error');
    }
  };

  const clearSimulations = async () => {
    setSimulations([]);
    const { error } = await supabase.from('simulations').delete().neq('id', '0'); // Delete all
    if (error) {
      console.error('Error clearing simulations:', error);
      addNotification('Erro ao limpar projeções.', 'error');
    } else {
      addNotification('Todas as simulações foram limpas.', 'success');
    }
  };

  return (
    <AppContext.Provider value={{
      currentView,
      navigateTo,
      darkMode,
      toggleDarkMode,
      transactions: data.transactions,
      products: data.products,
      suppliers: data.suppliers,
      customers: data.customers,
      sales: data.sales,
      deliveries: data.deliveries,
      users: data.users,
      productionOrders: data.productionOrders,
      quotes: data.quotes,
      orders: data.orders,
      stockMovements: data.stockMovements,
      companySettings: data.companySettings,
      categories: data.categories,
      categoryGroups: data.categoryGroups,
      addTransaction,
      updateTransaction,
      deleteTransaction,
      splitTransactionPayment,
      payBoleto,
      addProduct,
      updateProduct,
      deleteProduct,
      addSale,
      updateSale,
      deleteSale,
      addOrder,
      updateOrder,
      deleteOrder,
      addSupplier,
      updateSupplier,
      deleteSupplier,
      addCustomer,
      updateCustomer,
      deleteCustomer,
      addDelivery,
      updateDeliveryStatus,
      updateDelivery,
      deleteDelivery,
      addProductionOrder,
      updateProductionOrderStatus,
      deleteProductionOrder,
      updateCompanySettings,
      addCategory,
      updateCategory,
      deleteCategory,
      addCategoryGroup,
      updateCategoryGroup,
      deleteCategoryGroup,
      addUser,
      updateUser,
      deleteUser,
      addQuote,
      updateQuote,
      deleteQuote,
      linkQuoteToSale,
      addStockMovement,
      registerStockEntry,
      importData,
      addNotification,
      isLoading,
      isInitialized,
      loadFailures,
      editingSaleId,
      setEditingSaleId,
      cardFees: data.cardFees,
      addCardFee,
      updateCardFee,
      deleteCardFee,
      pendingSale,
      setPendingSale,
      simulations,
      addSimulations,
      deleteSimulationGroup,
      clearSimulations,
      refreshData
    }}>
      {children}
    </AppContext.Provider>
  );
};

export const useAppStore = () => {
  const context = useContext(AppContext);
  if (context === undefined) {
    throw new Error('useAppStore must be used within an AppProvider');
  }
  return context;
};
