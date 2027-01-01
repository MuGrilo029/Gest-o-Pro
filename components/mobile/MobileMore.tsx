import React, { Suspense, useState } from 'react';
import {
  ArrowLeft, ChevronRight, Monitor, Store as StoreIcon, UserCheck, FileSpreadsheet, Truck, Settings, Wrench,
  ArrowDownCircle, ArrowUpCircle, FileText, TrendingUp, Boxes, Users, ClipboardList, PackageSearch,
} from 'lucide-react';
import { AppView } from '../../types';
import { useAppStore } from '../../store';
import { useStore } from '../../contexts/StoreContext';
import { MODULES, MODULE_CATEGORIES } from '../../lib/modules';
import { ResponsiveTables } from '../ResponsiveTables';
import { MobilePrefs } from '../../lib/mobilePrefs';
import { LazyScreen, lazyScreen } from '../../lib/lazyScreen';
import { ScreenErrorBoundary, ScreenSkeleton } from '../ScreenStatus';
import { MobileCustomizePanel } from './MobileCustomizePanel';

// Telas do desktop reaproveitadas no celular (carregadas só quando abertas).

const MobileCustomers = lazyScreen(() => import('./MobileCustomers'), 'MobileCustomers');
const MobileFinancial = lazyScreen(() => import('./MobileFinancial'), 'MobileFinancial');
const MobileBoletos = lazyScreen(() => import('./MobileBoletos'), 'MobileBoletos');
const MobileDeliveries = lazyScreen(() => import('./MobileDeliveries'), 'MobileDeliveries');
const MobileOrders = lazyScreen(() => import('./MobileOrders'), 'MobileOrders');
const MobileSuppliers = lazyScreen(() => import('./MobileSuppliers'), 'MobileSuppliers');
const MobileProduction = lazyScreen(() => import('./MobileProduction'), 'MobileProduction');
const MobileQuotes = lazyScreen(() => import('./MobileQuotes'), 'MobileQuotes');
const Deliveries = lazyScreen(() => import('../../pages/Deliveries'), 'Deliveries');
const Financial = lazyScreen(() => import('../../pages/Financial'), 'Financial');
const MobileSettings = lazyScreen(() => import('./MobileSettings'), 'MobileSettings');
const Suppliers = lazyScreen(() => import('../../pages/Suppliers'), 'Suppliers');
const Orders = lazyScreen(() => import('../../pages/Orders'), 'Orders');
const Production = lazyScreen(() => import('../../pages/Production'), 'Production');
const MobileReports = lazyScreen(() => import('./MobileReports'), 'MobileReports');
const Team = lazyScreen(() => import('../../pages/Team'), 'Team');
const StockEntries = lazyScreen(() => import('../../pages/StockEntries'), 'StockEntries');

const ICONS: Partial<Record<AppView, React.ReactNode>> = {
  CUSTOMERS: <UserCheck size={20} />,
  QUOTES: <FileSpreadsheet size={20} />,
  DELIVERIES: <Truck size={20} />,
  PAYABLES: <ArrowDownCircle size={20} />,
  RECEIVABLES: <ArrowUpCircle size={20} />,
  BOLETOS: <FileText size={20} />,
  SETTINGS: <Settings size={20} />,
  SUPPLIERS: <Boxes size={20} />,
  ORDERS: <PackageSearch size={20} />,
  PRODUCTION: <Wrench size={20} />,
  REPORTS: <TrendingUp size={20} />,
  TEAM: <Users size={20} />,
  STORE_ADMIN: <StoreIcon size={20} />,
  STOCK_LOGS: <ClipboardList size={20} />,
};

/** Telas da aba "Mais", para baixar antes do toque. */
export const MORE_SCREENS: Partial<Record<AppView, LazyScreen>> = {
  CUSTOMERS: MobileCustomers,
  QUOTES: MobileQuotes,
  DELIVERIES: MobileDeliveries,
  PAYABLES: MobileFinancial,
  RECEIVABLES: MobileFinancial,
  BOLETOS: MobileBoletos,
  SETTINGS: MobileSettings,
  SUPPLIERS: MobileSuppliers,
  ORDERS: MobileOrders,
  PRODUCTION: MobileProduction,
  REPORTS: MobileReports,
  TEAM: Team,
  STOCK_LOGS: StockEntries,
};

/** Telas que já existem como aba própria no celular. */
const NATIVE_TABS: AppView[] = ['DASHBOARD', 'SALES', 'SALES_HISTORY', 'INVENTORY'];

const renderPage = (view: AppView) => {
  switch (view) {
    case 'CUSTOMERS': return <MobileCustomers />;
    case 'QUOTES': return <MobileQuotes />;
    case 'DELIVERIES': return <MobileDeliveries />;
    case 'PAYABLES': return <MobileFinancial type="PAYABLES" />;
    case 'RECEIVABLES': return <MobileFinancial type="RECEIVABLES" />;
    case 'BOLETOS': return <MobileBoletos />;
    case 'SETTINGS': return <MobileSettings />;
    case 'SUPPLIERS': return <MobileSuppliers />;
    case 'ORDERS': return <MobileOrders />;
    case 'PRODUCTION': return <MobileProduction />;
    case 'REPORTS': return <MobileReports />;
    case 'TEAM': return <Team />;
    case 'STOCK_LOGS': return <StockEntries />;
    default: return null;
  }
};

interface MobileMoreProps {
  /** Tela que já abre aberta (entrada de quem não tem nenhuma aba própria liberada). */
  initialView?: AppView | null;
  onSwitchToDesktop?: () => void;
  prefs?: MobilePrefs;
  onChangePrefs?: (next: MobilePrefs) => void;
}

/** Aba "Mais": todas as outras telas do sistema, personalização, troca de loja e volta ao desktop. */
export const MobileMore: React.FC<MobileMoreProps> = ({ initialView = null, onSwitchToDesktop, prefs, onChangePrefs }) => {
  const { navigateTo, darkMode } = useAppStore();
  const { canAccessView, stores, activeStore, switchStore } = useStore();
  const [openView, setOpenView] = useState<AppView | null>(initialView);
  const [storeError, setStoreError] = useState<string | null>(null);

  const changeStore = (storeId: string) => {
    setStoreError(null);
    switchStore(storeId).catch(err => {
      console.error(err instanceof Error ? err.message : 'erro desconhecido');
      setStoreError('Não foi possível trocar de loja. Tente de novo.');
    });
  };

  const sections = MODULE_CATEGORIES.map(cat => ({
    ...cat,
    items: MODULES
      .filter(m => m.category === cat.key)
      .flatMap(m => m.views)
      .filter(v => v.inMenu && !NATIVE_TABS.includes(v.view) && canAccessView(v.view)),
  })).filter(s => s.items.length > 0);

  const open = (view: AppView, label: string) => {
    navigateTo(view); // mantém o "tela atual" do sistema coerente com o que está aberto
    setOpenView(view);
    void label;
  };

  if (openView) {
    const label = MODULES.flatMap(m => m.views).find(v => v.view === openView)?.label || '';
    return (
      <div className="space-y-3">
        <button
          onClick={() => setOpenView(null)}
          className="min-h-[44px] min-w-[44px] flex items-center gap-2 text-sm font-semibold text-slate-200 px-2 py-2"
          aria-label="Voltar para Mais"
        >
          <ArrowLeft size={18} /> {label}
        </button>
        <div className="dark">
          <div className="mobile-touch-44 rounded-2xl p-3 bg-[#0F1420] border border-white/10 text-slate-100 overflow-x-auto">
            <ResponsiveTables always>
              <ScreenErrorBoundary dark screenKey={openView}>
                <Suspense fallback={<ScreenSkeleton dark={darkMode} />}>
                  {renderPage(openView)}
                </Suspense>
              </ScreenErrorBoundary>
            </ResponsiveTables>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <h2 className="text-lg font-bold text-white">Mais</h2>

      {prefs && onChangePrefs && <MobileCustomizePanel prefs={prefs} onChange={onChangePrefs} />}

      {stores.length > 1 && activeStore && (
        <label className="block p-3.5 rounded-2xl bg-[#111827]/80 border border-white/10">
          <span className="flex items-center gap-2 text-xs font-semibold text-slate-300 mb-2">
            <StoreIcon size={14} /> Loja ativa
          </span>
          <select
            value={activeStore.id}
            onChange={e => changeStore(e.target.value)}
            className="w-full min-h-[44px] bg-slate-800 text-white text-sm rounded-xl px-3 py-2 border border-white/10 outline-none focus:ring-2 focus:ring-wine-500"
          >
            {stores.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
          {storeError && <p role="alert" className="mt-2 text-xs font-semibold text-rose-200 bg-rose-950/60 border border-rose-500/40 rounded-xl p-2.5">{storeError}</p>}
        </label>
      )}

      {sections.map(section => (
        <div key={section.key} className="space-y-2">
          <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400 px-1">{section.label}</p>
          <ul className="rounded-2xl bg-[#111827]/80 border border-white/10 divide-y divide-white/5 overflow-hidden">
            {section.items.map(item => (
              <li key={item.view}>
                <button
                  onClick={() => open(item.view, item.label)}
                  className="w-full min-h-[44px] flex items-center gap-3 px-4 py-3.5 text-left text-slate-100 hover:bg-white/5 active:bg-white/10"
                >
                  <span className="text-rose-400 shrink-0">{ICONS[item.view]}</span>
                  <span className="flex-1 text-sm font-medium">{item.label}</span>
                  <ChevronRight size={16} className="text-slate-500" />
                </button>
              </li>
            ))}
          </ul>
        </div>
      ))}

      {onSwitchToDesktop && (
        <button
          onClick={onSwitchToDesktop}
          className="w-full min-h-[44px] flex items-center gap-3 px-4 py-3.5 rounded-2xl bg-[#111827]/80 border border-white/10 text-slate-100 text-left"
        >
          <Monitor size={20} className="text-rose-400" />
          <span className="flex-1 text-sm font-medium">Usar versão desktop</span>
          <ChevronRight size={16} className="text-slate-500" />
        </button>
      )}
    </div>
  );
};
