import React, { useState, useCallback, useEffect, Suspense } from 'react';
import { MobileTab, MobileCartItem, MOBILE_TAB_VIEW, MOBILE_TAB_ORDER } from './types';
import { MobileLayout } from './MobileLayout';
import { MobileDashboard } from './MobileDashboard';
import { MobileSalesPDV } from './MobileSalesPDV';
import { MobileSalesHistory } from './MobileSalesHistory';
import { MobileInventory } from './MobileInventory';
import { MobileMore } from './MobileMore';
import { MobilePrefs, loadMobilePrefs, saveMobilePrefs } from '../../lib/mobilePrefs';

const MobileCustomers = React.lazy(() => import('./MobileCustomers').then((m) => ({ default: m.MobileCustomers })));
const MobileSettings = React.lazy(() => import('./MobileSettings').then((m) => ({ default: m.MobileSettings })));
import { useAppStore } from '../../store';
import { useAuth } from '../../contexts/AuthContext';
import { useStore } from '../../contexts/StoreContext';
import { ROLE_LABELS } from '../../lib/modules';
import { MobileDelivererApp } from './MobileDelivererApp';
import { MobileErrorBoundary } from './MobileErrorBoundary';
import { useRealtimeSales } from '../../hooks/useRealtimeSales';
import { Product, Sale } from '../../types';
import { getUUID } from '../../lib/utils';
import { CheckCircle2, AlertCircle, Info, X, TrendingUp } from 'lucide-react';

interface MobileAppProps {
  initialTab?: MobileTab;
  onSwitchToDesktop?: () => void;
}

const MobileAppInner: React.FC<MobileAppProps> = ({
  initialTab = 'DASHBOARD',
  onSwitchToDesktop
}) => {
  // Try connecting to global App Store
  const store = useAppStore();
  const auth = useAuth();
  const { role: storeRole, canAccessView } = useStore();

  const [activeTab, setActiveTab] = useState<MobileTab>(initialTab);

  // Preferências por usuário (atalhos da barra e cards do Dashboard), guardadas neste navegador.
  const userId = auth?.user?.id ?? null;
  const [prefs, setPrefs] = useState<MobilePrefs>(() => loadMobilePrefs(userId));
  useEffect(() => {
    setPrefs(loadMobilePrefs(userId));
  }, [userId]);
  const changePrefs = (next: MobilePrefs) => {
    setPrefs(next);
    saveMobilePrefs(userId, next);
  };
  // Orçamento convertido em venda: a venda salva é vinculada a ele (decisão do orçamento → venda).
  const [quoteLink, setQuoteLink] = useState<{ quoteId: string; customerName: string; customerPhone?: string } | null>(null);

  // Orçamento enviado para conversão (tela Orçamentos): carrega o carrinho no PDV e abre a aba PDV.
  useEffect(() => {
    const ps = store?.pendingSale;
    if (!ps || !store) return;
    setCart((ps.items || []).map((it) => ({
      id: it.id || getUUID(),
      productId: it.productId || '',
      name: it.productName || '',
      unitPrice: Number(it.unitPrice) || 0,
      quantity: Number(it.quantity) || 1,
      category: it.category,
      variantId: it.variantId,
      variantName: it.variantName,
    })));
    setQuoteLink(ps.quoteId ? { quoteId: ps.quoteId, customerName: ps.customerName || '', customerPhone: ps.customerPhone } : null);
    store.setPendingSale(null);
    setActiveTab('POS');
    store.addNotification('Orçamento carregado no PDV. Confira e finalize a venda.', 'info');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [store?.pendingSale]);
  const [filterCriticalInStock, setFilterCriticalInStock] = useState(false);

  // Cart State for PDV
  const [cart, setCart] = useState<MobileCartItem[]>([]);

  // Toast / Mobile Notification System
  const [mobileToasts, setMobileToasts] = useState<{ id: string; message: string; type: 'success' | 'info' | 'error' }[]>([]);
  
  // Real-time Sale Notification
  const [saleNotifications, setSaleNotifications] = useState<Array<{ id: string; sale: Sale; timestamp: Date }>>([]);

  const addToast = (message: string, type: 'success' | 'info' | 'error' = 'success') => {
    const id = Math.random().toString(36).substring(2, 9);
    setMobileToasts((prev) => [...prev, { id, message, type }]);
    setTimeout(() => {
      setMobileToasts((prev) => prev.filter((t) => t.id !== id));
    }, 3000);
  };

  const handleNewSale = useCallback((notification: { id: string; sale: Sale; timestamp: Date }) => {
    setSaleNotifications((prev) => [notification, ...prev]);
    addToast(`💰 Nova venda! ${notification.sale.customerName} - ${new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(notification.sale.total)}`, 'success');
  }, []);

  // Enable real-time sales monitoring
  useRealtimeSales(handleNewSale);


  // Cart Actions
  const handleAddToCart = (product: Product, quantity = 1) => {
    setCart((prev) => {
      const existing = prev.find((item) => item.productId === product.id);
      if (existing) {
        return prev.map((item) =>
          item.productId === product.id
            ? { ...item, quantity: item.quantity + quantity }
            : item
        );
      }
      return [
        ...prev,
        {
          id: Math.random().toString(36).substring(2, 9),
          productId: product.id,
          name: product.name,
          sku: product.sku,
          category: product.category,
          unitPrice: Number(product.price) || 0,
          quantity: quantity,
          image: product.image
        }
      ];
    });
    addToast(`"${product.name}" adicionado à venda!`, 'success');
  };

  const handleUpdateCartItemQty = (itemId: string, newQty: number) => {
    if (newQty <= 0) {
      handleRemoveCartItem(itemId);
    } else {
      setCart((prev) =>
        prev.map((item) => (item.id === itemId ? { ...item, quantity: newQty } : item))
      );
    }
  };

  const handleRemoveCartItem = (itemId: string) => {
    setCart((prev) => prev.filter((item) => item.id !== itemId));
    addToast('Item removido da venda', 'info');
  };

  const handleClearCart = () => {
    setCart([]);
    addToast('Carrinho limpo', 'info');
  };

  // Complete Sale
  const handleCompleteSale = async (saleData: Omit<Sale, 'status' | 'items'> & { items: MobileCartItem[] }): Promise<boolean> => {
    if (store && store.addSale) {
      const newSale: Sale = {
        id: saleData.id,
        customerName: quoteLink?.customerName || saleData.customerName,
        customerPhone: quoteLink?.customerPhone || saleData.customerPhone || '',
        customerAddress: saleData.customerAddress || '',
        deliveryType: saleData.deliveryType || 'PICKUP',
        date: saleData.date,
        total: saleData.total,
        discount: saleData.discount || 0,
        paymentMethod: saleData.paymentMethod,
        paymentType: saleData.paymentType || 'FULL',
        downPayment: saleData.downPayment,
        downPaymentMethod: saleData.downPaymentMethod,
        remainingAmount: saleData.remainingAmount,
        remainingPaymentMethod: saleData.remainingPaymentMethod,
        remainingStatus: saleData.remainingStatus || 'PAID',
        status: 'COMPLETED',
        observations: saleData.observations || '',
        deliveryDate: saleData.deliveryDate,
        // Taxa e parcelas vão junto: o create_sale (060) confere a taxa com a tabela da loja.
        cardFeeAmount: saleData.cardFeeAmount || 0,
        cardFeePercentage: saleData.cardFeePercentage,
        cardInstallments: saleData.cardInstallments || 0,
        items: saleData.items.map((it) => ({
          productId: it.productId,
          productName: it.name,
          quantity: it.quantity,
          unitPrice: it.unitPrice,
          category: it.category,
          variantId: it.variantId,
          variantName: it.variantName,
          color: it.color,
        }))
      };
      let reason = '';
      const saved = await store.addSale(newSale, (message) => { reason = message; });
      if (!saved) {
        addToast(reason || 'Não foi possível salvar a venda.', 'error');
        return false;
      }
      if (quoteLink) {
        await store.linkQuoteToSale(quoteLink.quoteId, newSale.id);
        setQuoteLink(null);
      }
    }

    setCart([]);
    addToast('Venda finalizada com sucesso!', 'success');
    return true;
  };

  // Stock Adjustment
  const handleUpdateProductStock = (productId: string, newQuantity: number, reason = 'Ajuste Mobile') => {
    // Mesma regra do desktop: sem a tela de Estoque liberada (ou módulo desligado), não grava.
    if (!canAccessView('INVENTORY')) {
      addToast('Você não tem permissão para alterar o estoque.', 'error');
      return;
    }
    if (store && store.updateProduct) {
      const prod = (store.products || []).find((p) => p.id === productId);
      if (prod) {
        store.updateProduct({ ...prod, quantity: newQuantity });
      }
    }
    addToast(`Estoque atualizado para ${newQuantity} unidades`, 'success');
  };

  const cartItemsCount = cart.reduce((acc, item) => acc + item.quantity, 0);

  const currentUserEmail = auth?.user?.email || 'usuario@loja.com';
  const currentUserName = currentUserEmail.split('@')[0].toUpperCase();
  if (storeRole === 'ENTREGADOR') {
    return <MobileDelivererApp userName={currentUserName} darkMode={store?.darkMode ?? true} onLogout={auth?.signOut} />;
  }

  // Mesma checagem do desktop (canAccessView): aba sem permissão ou módulo desligado não aparece.
  // Se a aba salva (ou a inicial) não for permitida, abre a primeira aba liberada.
  const tabAllowed = (tab: MobileTab) => {
    const view = MOBILE_TAB_VIEW[tab];
    return !view || canAccessView(view);
  };
  const visibleTab: MobileTab = tabAllowed(activeTab)
    ? activeTab
    : (MOBILE_TAB_ORDER.find(tabAllowed) ?? 'MORE');

  return (
    <MobileLayout
      currentTab={visibleTab}
      barTabs={prefs.barTabs}
      onTabChange={(tab) => {
        if (tab !== 'INVENTORY') setFilterCriticalInStock(false);
        setActiveTab(tab);
      }}
      cartCount={cartItemsCount}
      userName={currentUserName}
      userRole={storeRole ? ROLE_LABELS[storeRole] : 'Sem acesso'}
      onLogout={auth?.signOut}
      onRefresh={store?.refreshData}
      darkMode={store?.darkMode ?? true}
      onToggleDarkMode={store?.toggleDarkMode}
      onSwitchToDesktop={onSwitchToDesktop}
    >
      {/* Toast Notifications Stack */}
      <div className="fixed top-16 left-4 right-4 z-50 flex flex-col gap-2 pointer-events-none max-w-md mx-auto">
        {mobileToasts.map((toast) => (
          <div
            key={toast.id}
            className={`pointer-events-auto flex items-center justify-between gap-3 px-4 py-2.5 rounded-2xl shadow-xl border text-xs font-bold text-white animate-slide-up backdrop-blur-xl ${
              toast.type === 'success'
                ? 'bg-emerald-950/90 border-emerald-500/40 text-emerald-200'
                : toast.type === 'error'
                ? 'bg-red-950/90 border-red-500/40 text-red-200'
                : 'bg-wine-950/90 border-rose-600/40 text-rose-200'
            }`}
          >
            <div className="flex items-center gap-2">
              {toast.type === 'success' && <CheckCircle2 size={16} className="text-emerald-400" />}
              {toast.type === 'error' && <AlertCircle size={16} className="text-red-400" />}
              {toast.type === 'info' && <Info size={16} className="text-rose-400" />}
              <span>{toast.message}</span>
            </div>
            <button
              onClick={() => setMobileToasts((prev) => prev.filter((t) => t.id !== toast.id))}
              aria-label="Fechar notificação"
              className="min-w-[44px] min-h-[44px] flex items-center justify-center text-slate-400 hover:text-white shrink-0"
            >
              <X size={15} />
            </button>
          </div>
        ))}
      </div>

      {/* Real-time Sale Notification Banner */}
      {saleNotifications.length > 0 && (
        <div className="fixed top-2 left-2 right-2 z-40 pointer-events-auto">
          <div className="bg-gradient-to-r from-emerald-900 to-teal-900 border border-emerald-600/60 rounded-2xl p-3 shadow-2xl shadow-emerald-950/50 flex items-center justify-between gap-2 animate-slide-down">
            <div className="flex items-center gap-2 min-w-0">
              <div className="animate-pulse">
                <TrendingUp size={18} className="text-emerald-400" />
              </div>
              <div className="min-w-0">
                <p className="text-[10px] font-bold text-emerald-300 uppercase tracking-wider">Nova Venda do Desktop!</p>
                <p className="text-xs font-bold text-white truncate">{saleNotifications[0].sale.customerName}</p>
              </div>
            </div>
            <button
              onClick={() => setSaleNotifications((prev) => prev.slice(1))}
              aria-label="Fechar aviso de venda"
              className="min-w-[44px] min-h-[44px] flex items-center justify-center text-emerald-300 hover:text-white rounded-full hover:bg-emerald-800/50 shrink-0"
            >
              <X size={16} />
            </button>
          </div>
        </div>
      )}

      {/* Screen Switcher */}
      {!store.isInitialized ? (
        <div className="min-h-[60vh] flex items-center justify-center text-sm text-slate-400">
          Carregando dados do banco...
        </div>
      ) : visibleTab === 'DASHBOARD' ? (
        <MobileDashboard
          cards={prefs.dashCards}
          onChangeCards={(dashCards) => changePrefs({ ...prefs, dashCards })}
          sales={store?.sales}
          products={store?.products}
          transactions={store?.transactions}
          loadError={(store?.loadFailures ?? []).some(t => ['sales', 'transactions', 'products', 'load'].includes(t))}
          onRetry={() => { void store?.refreshData(); }}
          onNavigateTab={(tab) => setActiveTab(tab)}
          onFilterInventoryCritical={() => {
            setFilterCriticalInStock(true);
            setActiveTab('INVENTORY');
          }}
        />
      ) : visibleTab === 'POS' ? (
        <MobileSalesPDV
          products={store?.products}
          customers={store?.customers}
          cart={cart}
          cardFees={store?.cardFees}
          onAddToCart={handleAddToCart}
          onUpdateCartItemQty={handleUpdateCartItemQty}
          onRemoveCartItem={handleRemoveCartItem}
          onClearCart={handleClearCart}
          onCompleteSale={handleCompleteSale}
        />
      ) : visibleTab === 'HISTORY' ? (
        <MobileSalesHistory
          sales={store?.sales}
          transactions={store?.transactions}
          companySettings={store?.companySettings}
        />
      ) : visibleTab === 'INVENTORY' ? (
        <MobileInventory
          products={store?.products}
          onUpdateProductStock={handleUpdateProductStock}
          initialFilterCritical={filterCriticalInStock}
        />
      ) : visibleTab === 'CUSTOMERS' ? (
        <Suspense fallback={<div className="min-h-[40vh] flex items-center justify-center text-sm text-slate-400">Carregando...</div>}>
          <MobileCustomers />
        </Suspense>
      ) : visibleTab === 'SETTINGS' ? (
        <Suspense fallback={<div className="min-h-[40vh] flex items-center justify-center text-sm text-slate-400">Carregando...</div>}>
          <MobileSettings />
        </Suspense>
      ) : visibleTab === 'MORE' ? (
        <MobileMore
          onSwitchToDesktop={onSwitchToDesktop}
          prefs={prefs}
          onChangePrefs={changePrefs}
        />
      ) : null}
    </MobileLayout>
  );
};

export const MobileApp: React.FC<MobileAppProps> = props => (
  <MobileErrorBoundary>
    <MobileAppInner {...props} />
  </MobileErrorBoundary>
);
