import React, { Suspense, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { AppProvider, useAppStore } from './store';
import { AuthProvider, useAuth } from './contexts/AuthContext';
import { readClosedSections, writeClosedSections, toggleClosed } from './lib/sidebarSections';
import { initialMobileMode, isComputer, subscribeComputer } from './lib/viewMode';
import { StoreProvider, useStore } from './contexts/StoreContext';
import { PushNotificationProvider } from './components/PushNotificationProvider';
import { AppView } from './types';
import { NoStore } from './pages/NoStore';
import { NoScreens } from './pages/NoScreens';
import { AccessExpired } from './pages/AccessExpired';
import { DialogHost } from './components/UI';
import { useDailyBillGeneration } from './hooks/useDailyBillGeneration';
import { SubscriptionBanner } from './components/SubscriptionBanner';
import { Login } from './pages/Login';
import { NovoLogin } from './pages/NovoLogin';
import { SupportButton } from './components/SupportButton';
import { LazyScreen, lazyScreen, preloadWhenIdle } from './lib/lazyScreen';
import { ScreenErrorBoundary, ScreenSkeleton } from './components/ScreenStatus';
import { ToastContainer } from './components/ToastContainer';
import { MODULES, MODULE_CATEGORIES, ModuleCategory, ROLE_LABELS } from './lib/modules';
import {
  LayoutDashboard,
  ArrowUpCircle,
  ArrowDownCircle,
  ShoppingCart,
  Package,
  Users,
  FileText,
  Truck,
  Settings,
  LogOut,
  Menu,
  FileSpreadsheet,
  ChevronDown,
  ChevronRight,
  UserCheck,
  Wrench,
  Moon,
  Sun,
  TrendingUp,
  History,
  RefreshCcw,
  Smartphone,
  Store as StoreIcon,
  Boxes,
  Search,
  DollarSign,
} from 'lucide-react';

// Telas carregadas sob demanda (code-splitting): cada uma vira um arquivo próprio.
// Depois da entrada elas são baixadas aos poucos, para abrir na hora do clique (lib/lazyScreen.tsx).
const Dashboard = lazyScreen(() => import('./pages/Dashboard'), 'Dashboard');
const AdminPanel = lazyScreen(() => import('./components/admin/AdminPanel'), 'AdminPanel');
const FinanceDashboard = lazyScreen(() => import('./components/admin/FinanceDashboard'), 'FinanceDashboard');
const Financial = lazyScreen(() => import('./pages/Financial'), 'Financial');
const Inventory = lazyScreen(() => import('./pages/Inventory'), 'Inventory');
const Sales = lazyScreen(() => import('./pages/Sales'), 'Sales');
const Customers = lazyScreen(() => import('./pages/Customers'), 'Customers');
const Production = lazyScreen(() => import('./pages/Production'), 'Production');
const Deliveries = lazyScreen(() => import('./pages/Deliveries'), 'Deliveries');
const Suppliers = lazyScreen(() => import('./pages/Suppliers'), 'Suppliers');
const Reports = lazyScreen(() => import('./pages/Reports'), 'Reports');
const SalesHistory = lazyScreen(() => import('./pages/SalesHistory'), 'SalesHistory');
const Orders = lazyScreen(() => import('./pages/Orders'), 'Orders');
const StockEntries = lazyScreen(() => import('./pages/StockEntries'), 'StockEntries');
const Quotes = lazyScreen(() => import('./pages/Quotes'), 'Quotes');
const Team = lazyScreen(() => import('./pages/Team'), 'Team');
const SettingsPage = lazyScreen(() => import('./pages/Settings'), 'Settings');
const MobileApp = lazyScreen(() => import('./components/mobile/MobileApp'), 'MobileApp');

const VIEW_SCREENS: Partial<Record<AppView, LazyScreen>> = {
  DASHBOARD: Dashboard,
  SALES: Sales,
  SALES_HISTORY: SalesHistory,
  INVENTORY: Inventory,
  CUSTOMERS: Customers,
  PAYABLES: Financial,
  RECEIVABLES: Financial,
  BOLETOS: Financial,
  QUOTES: Quotes,
  ORDERS: Orders,
  DELIVERIES: Deliveries,
  PRODUCTION: Production,
  SUPPLIERS: Suppliers,
  REPORTS: Reports,
  STOCK_LOGS: StockEntries,
  TEAM: Team,
  SETTINGS: SettingsPage,
  STORE_ADMIN: AdminPanel,
  ADMIN_FINANCE: FinanceDashboard,
};

const VIEW_ICONS: Partial<Record<AppView, React.ReactNode>> = {
  DASHBOARD: <LayoutDashboard size={20} />,
  REPORTS: <TrendingUp size={20} />,
  PAYABLES: <ArrowDownCircle size={20} />,
  RECEIVABLES: <ArrowUpCircle size={20} />,
  BOLETOS: <FileText size={20} />,
  SALES: <ShoppingCart size={20} />,
  SALES_HISTORY: <History size={20} />,
  QUOTES: <FileSpreadsheet size={20} />,
  CUSTOMERS: <UserCheck size={20} />,
  INVENTORY: <Package size={20} />,
  PRODUCTION: <Wrench size={20} />,
  SUPPLIERS: <Users size={20} />,
  ORDERS: <Boxes size={20} />,
  DELIVERIES: <Truck size={20} />,
  SETTINGS: <Settings size={20} />,
  STORE_ADMIN: <StoreIcon size={20} />,
  ADMIN_FINANCE: <DollarSign size={20} />,
  TEAM: <Users size={20} />,
};

const LoadingScreen = ({ message }: { message: string }) => (
  <div className="h-screen w-full flex items-center justify-center bg-wine-50 dark:bg-slate-900">
    <div className="flex flex-col items-center gap-4">
      <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-wine-700"></div>
      <p className="text-wine-800 dark:text-wine-100 font-medium animate-pulse">{message}</p>
    </div>
  </div>
);

interface NavItemProps {
  icon: React.ReactNode;
  label: string;
  active: boolean;
  /** Barra lateral aberta (com texto) ou recolhida (só ícones). */
  expanded: boolean;
  admin: boolean;
  onClick: () => void;
  /** Mouse ou foco no item: a tela já começa a baixar. */
  onIntent: () => void;
}

// Fora do AppContent: dentro dele, cada redesenho recriava todos os botões do menu (e perdia o foco do teclado).
const NavItem: React.FC<NavItemProps> = ({ icon, label, active, expanded, admin, onClick, onIntent }) => (
  <button
    onClick={onClick}
    onMouseEnter={onIntent}
    onFocus={onIntent}
    aria-current={active ? 'page' : undefined}
    className={`w-full flex items-center ${expanded ? 'gap-2 sm:gap-3 px-3 sm:px-4' : 'justify-center px-0'} py-2 sm:py-3 rounded-lg transition-colors text-sm sm:text-base ${
      admin
        ? active
          ? 'bg-[#6366F1]/15 text-white border-l-2 border-[#6366F1] shadow-[0_0_20px_rgba(99,102,241,0.18)]'
          : 'text-slate-400 hover:text-white hover:bg-white/[0.04]'
        : active
          ? 'bg-wine-800 text-white shadow-lg'
          : 'text-wine-100 hover:bg-wine-800/50'
    }`}
    title={!expanded ? label : undefined}
  >
    <div className="shrink-0 w-5 h-5 sm:w-6 sm:h-6">{icon}</div>
    {expanded && <span className="font-medium truncate">{label}</span>}
  </button>
);

const NavCategoryBtn: React.FC<{ title: string; isOpen: boolean; expanded: boolean; admin: boolean; onClick: () => void }> = ({ title, isOpen, expanded, admin, onClick }) => (
  <button
    onClick={onClick}
    aria-expanded={isOpen}
    className={`w-full flex items-center ${expanded ? 'justify-between px-3 sm:px-4' : 'justify-center'} py-2 text-xs font-semibold uppercase tracking-wider transition-colors focus:outline-none mb-1 mt-3 sm:mt-4 first:mt-2 ${
      admin ? 'text-[#64748B] hover:text-slate-200' : 'text-wine-300 hover:text-white'
    }`}
    title={!expanded ? title : undefined}
  >
    {expanded ? (
      <>
        <span>{title}</span>
        {isOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
      </>
    ) : (
      <div className={`w-3 h-px rounded-full ${admin ? 'bg-white/15' : 'bg-wine-700'}`} />
    )}
  </button>
);

const AppContent: React.FC = () => {
  const { currentView, navigateTo, darkMode, toggleDarkMode, companySettings, isInitialized, refreshData, addNotification } = useAppStore();
  const { user, loading, signOut } = useAuth();
  const {
    status: storeStatus,
    stores,
    activeStore,
    role,
    isPlatformAdmin,
    impersonatedStore,
    stopImpersonation,
    canAccessView,
    homeView,
    switchStore,
    subscription,
  } = useStore();
  useDailyBillGeneration();
  // Em tela estreita o menu cobre a tela inteira: começa fechado e abre pelo botão do topo.
  const [isSidebarOpen, setSidebarOpen] = useState(() => typeof window === 'undefined' || window.innerWidth >= 768);
  // Dono do SaaS fora de uma loja: só o painel de assinaturas.
  const isSuperAdminMode = isPlatformAdmin && !impersonatedStore;

  // Admin da plataforma abre direto em Assinaturas (na entrada e quando a impersonação termina).
  // Não reforça a tela a cada navegação: depende só de isInitialized e isSuperAdminMode.
  useEffect(() => {
    if (isInitialized && isSuperAdminMode) navigateTo('STORE_ADMIN');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isInitialized, isSuperAdminMode]);

  // Seções abertas por padrão; guardamos só as que o usuário fechou (por usuário, no navegador).
  const sidebarStorage = typeof window !== 'undefined' ? window.localStorage : null;
  const [closedSections, setClosedSections] = useState<string[]>([]);
  const [menuQuery, setMenuQuery] = useState('');
  const searchRef = useRef<HTMLInputElement>(null);

  // O usuário chega depois do primeiro render: relê as seções fechadas dele quando ele muda.
  useEffect(() => {
    setClosedSections(readClosedSections(sidebarStorage, user?.id));
  }, [user?.id]);

  // Ctrl+K / Cmd+K: foca a busca do menu.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setSidebarOpen(true);
        window.setTimeout(() => searchRef.current?.focus(), 50);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const [isMobileMode, setIsMobileMode] = useState(() => {
    if (typeof window === 'undefined') return false;
    return initialMobileMode(localStorage.getItem('COM_STILLO_VIEW_MODE'), window.innerWidth, isComputer());
  });

  const computer = useSyncExternalStore(subscribeComputer, isComputer, () => false);

  const handleToggleMobileMode = (val: boolean) => {
    setIsMobileMode(val);
    localStorage.setItem('COM_STILLO_VIEW_MODE', val ? 'mobile' : 'desktop');
  };

  // Enquanto a pessoa digita a senha (ou os dados da loja chegam), a primeira tela já vai baixando.
  useEffect(() => {
    if (loading) return;
    const first = isMobileMode ? MobileApp : (VIEW_SCREENS[currentView] ?? Dashboard);
    if (user) void first.preload();
    else return preloadWhenIdle([first]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loading, user?.id, isMobileMode, storeStatus]);

  // Loja aberta no computador: as outras telas que este usuário pode abrir baixam com o navegador ocioso.
  const desktopReady = isInitialized && storeStatus === 'ready' && !isMobileMode && role !== 'ENTREGADOR';
  useEffect(() => {
    if (!desktopReady) return;
    return preloadWhenIdle(
      isSuperAdminMode
        ? [AdminPanel, FinanceDashboard]
        : MODULES.flatMap(m => m.views).filter(v => canAccessView(v.view)).map(v => VIEW_SCREENS[v.view]).filter((s): s is LazyScreen => !!s),
    );
  }, [desktopReady, isSuperAdminMode, canAccessView]);

  if (loading) return <LoadingScreen message="Carregando sistema..." />;
  if (!user) return window.location.hash === '#novo-login' ? <NovoLogin /> : <Login />;
  if (storeStatus === 'loading') return <LoadingScreen message="Carregando sua loja..." />;
  // Sem nenhuma loja (ex.: a última foi excluída), o dono do SaaS continua no painel de assinaturas.
  if (storeStatus === 'no_store') {
    if (!isPlatformAdmin) return <NoStore />;
    return (
      <div className="min-h-screen bg-wine-50 dark:bg-slate-900 p-4">
        <DialogHost />
        <div className="max-w-6xl mx-auto text-right mb-2"><button onClick={() => signOut()} className="text-sm underline text-wine-800 dark:text-slate-200">Sair</button></div>
        <Suspense fallback={<LoadingScreen message="Carregando painel..." />}><AdminPanel /></Suspense>
      </div>
    );
  }
  if (subscription && !subscription.accessOk) return <AccessExpired />;
  if (!isInitialized) return <LoadingScreen message="Carregando dados da loja..." />;
  if (activeStore && !isPlatformAdmin && !homeView) return <NoScreens />;

  // Entregador (decisão 71) usa só a tela de entregas no celular, sem a versão desktop.
  if (isMobileMode && isSuperAdminMode) {
    return (
      <div className="min-h-screen bg-[#0B0E17] p-4">
        <DialogHost />
        <div className="flex justify-end mb-2">
          <button type="button" onClick={() => handleToggleMobileMode(false)} className="min-h-[44px] px-4 rounded-xl border border-white/15 text-slate-200 text-sm font-semibold">Voltar ao desktop</button>
        </div>
        <Suspense fallback={<LoadingScreen message="Carregando painel..." />}><AdminPanel /></Suspense>
      </div>
    );
  }

  if (isMobileMode || role === 'ENTREGADOR') {
    return (
      <>
        <SubscriptionBanner floating />
        <DialogHost />
        <ToastContainer mobile />
        <ScreenErrorBoundary dark screenKey="mobile">
          <Suspense fallback={<LoadingScreen message="Carregando versão mobile..." />}>
            <MobileApp key={user.id} onSwitchToDesktop={() => handleToggleMobileMode(false)} />
          </Suspense>
        </ScreenErrorBoundary>
      </>
    );
  }

  const toggleSection = (section: ModuleCategory) => {
    const next = toggleClosed(closedSections, section);
    setClosedSections(next);
    writeClosedSections(sidebarStorage, user?.id, next);
  };

  const handleNavigate = (view: AppView) => {
    if (canAccessView(view)) {
      navigateTo(view);
      if (window.innerWidth < 768) setSidebarOpen(false);
    } else {
      addNotification('Você não tem acesso a esta tela ou o módulo está desligado.', 'error');
    }
  };

  const handleSwitchStore = async (storeId: string) => {
    try {
      await switchStore(storeId); // a outra loja abre na tela inicial dela
      addNotification('Loja alterada.', 'success');
    } catch (err: any) {
      addNotification(err.message || 'Não foi possível trocar de loja.', 'error');
    }
  };

  const renderView = () => {
    if (!canAccessView(currentView)) {
      // Permissões da loja ainda carregando (sem papel): espera em vez de mostrar erro.
      if (!activeStore) return <ScreenSkeleton />;
      return (
        <div className="flex flex-col items-center justify-center h-full text-wine-800 dark:text-slate-300">
          <div className="bg-red-100 dark:bg-red-900/20 p-6 rounded-full mb-4">
            <LogOut size={48} className="text-red-500" />
          </div>
          <h2 className="text-2xl font-bold mb-2">Tela indisponível</h2>
          <p className="text-center max-w-md">
            Esta tela não está liberada para você, ou o módulo dela está desligado nesta loja.
            Fale com o dono ou gerente da loja.
          </p>
          {homeView && (
            <button
              onClick={() => navigateTo(homeView)}
              className="mt-6 px-6 py-2 bg-wine-900 text-white rounded-lg hover:bg-wine-800 transition-colors"
            >
              Voltar
            </button>
          )}
        </div>
      );
    }

    switch (currentView) {
      // Painel admin (só o dono do SaaS): uma tela de assinaturas. STORE_ADMIN (rota antiga) abre a mesma tela.
      case 'DASHBOARD': return isSuperAdminMode ? <AdminPanel /> : <Dashboard />;
      case 'PAYABLES': return <Financial type="PAYABLES" />;
      case 'RECEIVABLES': return <Financial type="RECEIVABLES" />;
      case 'BOLETOS': return <Financial type="BOLETOS" />;
      case 'SALES': return <Sales />;
      case 'SALES_HISTORY': return <SalesHistory />;
      case 'INVENTORY': return <Inventory />;
      case 'CUSTOMERS': return <Customers />;
      case 'PRODUCTION': return <Production />;
      case 'DELIVERIES': return <Deliveries />;
      case 'SETTINGS': return <SettingsPage />;
      case 'STORE_ADMIN': return isSuperAdminMode ? <AdminPanel /> : <Dashboard />;
      case 'ADMIN_FINANCE': return isSuperAdminMode ? <FinanceDashboard /> : <Dashboard />;
      case 'TEAM': return <Team />;
      case 'SUPPLIERS': return <Suppliers />;
      case 'REPORTS': return <Reports />;
      case 'QUOTES': return <Quotes />;
      case 'ORDERS': return <Orders />;
      case 'STOCK_LOGS': return <StockEntries />;
      default: return <Dashboard />;
    }
  };

  // Menu montado a partir do registro de módulos: só aparecem telas de
  // módulos ligados que o papel do usuário pode abrir.
  const normalizedQuery = menuQuery.trim().toLowerCase();

  const menuSections = isSuperAdminMode
    ? [
        {
          key: 'sistema' as ModuleCategory,
          label: 'Administração SaaS',
          items: [
            { view: 'DASHBOARD' as AppView, label: 'Assinaturas' },
            { view: 'ADMIN_FINANCE' as AppView, label: 'Financeiro' },
          ].filter(v => !normalizedQuery || v.label.toLowerCase().includes(normalizedQuery)),
        },
      ].filter(s => s.items.length > 0)
    : MODULE_CATEGORIES.map(cat => ({
        ...cat,
        items: MODULES
          .filter(m => m.category === cat.key)
          .flatMap(m => m.views)
          .filter(v => v.inMenu && canAccessView(v.view))
          .filter(v => !normalizedQuery || v.label.toLowerCase().includes(normalizedQuery)),
      })).filter(section => section.items.length > 0);

  return (
    <div className={`flex h-screen bg-wine-50 dark:bg-slate-900 overflow-hidden font-sans transition-colors duration-300 ${darkMode ? 'dark' : ''} print:h-auto print:overflow-visible`}>
      <ToastContainer />
      <DialogHost />
      {/* Sidebar */}
      <aside
        className={`${isSidebarOpen ? 'translate-x-0 w-64' : '-translate-x-full invisible md:visible md:translate-x-0 w-64 md:w-20'} fixed md:relative z-30 h-full ${isSuperAdminMode ? 'bg-[#0D111C] border-r border-white/[0.06] text-slate-100' : 'bg-wine-900 text-white'} transition-all duration-300 ease-in-out flex flex-col shadow-xl print:hidden overflow-hidden`}
      >
        <button
          onClick={() => navigateTo(isSuperAdminMode || canAccessView('DASHBOARD') ? 'DASHBOARD' : homeView ?? 'DASHBOARD')}
          className={`p-4 sm:p-6 border-b flex items-center ${isSidebarOpen ? 'gap-3 justify-start' : 'justify-center'} transition-colors text-left w-full focus:outline-none flex-shrink-0 ${
            isSuperAdminMode ? 'border-white/[0.06] hover:bg-white/[0.04]' : 'border-wine-800 hover:bg-wine-800'
          }`}
        >
          {isSuperAdminMode ? (
            <div className="w-8 h-8 rounded-lg bg-[#6366F1] text-white flex items-center justify-center font-bold text-base shrink-0 shadow-[0_0_16px_rgba(99,102,241,0.4)]">
              G
            </div>
          ) : (
            <img
              src="/gestao-pro-logo-grafico.png"
              alt=""
              aria-hidden="true"
              className="w-8 h-8 sm:w-9 sm:h-9 object-contain shrink-0"
            />
          )}
          {isSidebarOpen && (
            <span className="text-base sm:text-xl font-bold tracking-tight truncate text-white" title={isSuperAdminMode ? 'Gestão Pro Admin' : companySettings.name}>
              {isSuperAdminMode ? 'Gestão Pro Admin' : companySettings.name}
            </span>
          )}
        </button>

        <nav className="flex-1 overflow-y-auto p-3 sm:p-4 custom-scrollbar">
          {isSidebarOpen && (
            <div className="relative mb-2">
              <Search size={14} className={`absolute left-2.5 top-2.5 ${isSuperAdminMode ? 'text-slate-500' : 'text-wine-300'}`} aria-hidden />
              <input
                ref={searchRef}
                type="search"
                value={menuQuery}
                onChange={e => setMenuQuery(e.target.value)}
                onKeyDown={e => {
                  if (e.key === 'Enter') {
                    const first = menuSections[0]?.items[0];
                    if (first) { handleNavigate(first.view); setMenuQuery(''); }
                  } else if (e.key === 'Escape') {
                    setMenuQuery('');
                    searchRef.current?.blur();
                  }
                }}
                placeholder="Buscar tela (Ctrl+K)"
                aria-label="Buscar tela no menu"
                className={`w-full pl-8 pr-2 py-1.5 rounded-lg text-sm outline-none ${
                  isSuperAdminMode
                    ? 'bg-[#131826] border border-white/[0.08] text-slate-200 placeholder-slate-500 focus:ring-2 focus:ring-[#6366F1]/50'
                    : 'bg-wine-800/60 text-white placeholder-wine-200 focus:ring-2 focus:ring-wine-400'
                }`}
              />
            </div>
          )}
          {menuSections.length === 0 && isSidebarOpen && (
            <p className="px-3 py-4 text-sm text-wine-300">Nenhuma tela encontrada.</p>
          )}
          {menuSections.map(section => (
            <div key={section.key}>
              <NavCategoryBtn
                title={section.label}
                isOpen={!closedSections.includes(section.key) || !!normalizedQuery}
                expanded={isSidebarOpen}
                admin={isSuperAdminMode}
                onClick={() => toggleSection(section.key)}
              />
              {(!closedSections.includes(section.key) || !!normalizedQuery || !isSidebarOpen) && (
                <div className="space-y-0.5 sm:space-y-1 animate-fade-in-down">
                  {section.items.map(item => (
                    <NavItem
                      key={item.view}
                      icon={VIEW_ICONS[item.view]}
                      label={item.label}
                      active={currentView === item.view}
                      expanded={isSidebarOpen}
                      admin={isSuperAdminMode}
                      onClick={() => handleNavigate(item.view)}
                      onIntent={() => void (isSuperAdminMode && item.view === 'DASHBOARD' ? AdminPanel : VIEW_SCREENS[item.view])?.preload()}
                    />
                  ))}
                </div>
              )}
            </div>
          ))}
        </nav>

        <div className={`p-3 sm:p-4 border-t ${isSuperAdminMode ? 'border-white/[0.06]' : 'border-wine-800'}`}>
          {isSidebarOpen && (
            <div className={`px-3 sm:px-4 py-2 mb-2 text-xs ${isSuperAdminMode ? 'text-[#64748B]' : 'text-wine-300'}`}>
              <span>Acesso: </span>
              <span className="font-bold text-white uppercase">{role ? ROLE_LABELS[role] : 'Sem acesso'}</span>
            </div>
          )}
          <button
            onClick={() => {
              signOut();
            }}
            className={`flex items-center ${isSidebarOpen ? 'gap-2 sm:gap-3 px-3 sm:px-4' : 'justify-center px-0'} py-2 sm:py-2 rounded-lg transition-colors w-full text-sm sm:text-base ${
              isSuperAdminMode ? 'text-slate-400 hover:text-white hover:bg-white/[0.04]' : 'text-wine-200 hover:text-white hover:bg-wine-800'
            }`}
            title={!isSidebarOpen ? 'Sair' : undefined}
          >
            <LogOut size={18} className="shrink-0 sm:w-5 sm:h-5" />
            {isSidebarOpen && <span>Sair</span>}
          </button>
        </div>
      </aside>

      {/* Main Content */}
      <div className="flex-1 flex flex-col h-full overflow-hidden print:overflow-visible print:h-auto">
        {/* Banner obrigatório da impersonação (só o dono do SaaS; decisão 36) */}
        {impersonatedStore && (
          <div className="bg-amber-500 text-zinc-950 font-medium px-4 py-2 flex items-center justify-between text-xs sm:text-sm z-30 shadow-sm shrink-0 border-b border-amber-600">
            <div className="flex items-center gap-2">
              <span className="text-base" role="img" aria-label="Aviso">⚠️</span>
              <span>
                <strong>Loja aberta pelo admin:</strong> você está visualizando a loja <u>{impersonatedStore.name}</u>.
              </span>
            </div>
            <button
              onClick={stopImpersonation}
              className="bg-zinc-950 text-white px-3 py-1 rounded-md text-xs font-bold hover:bg-zinc-800 transition-colors shadow-xs"
            >
              Sair da loja e voltar às assinaturas
            </button>
          </div>
        )}
        <SubscriptionBanner />
        {/* Topbar */}
        <header className={`h-14 sm:h-16 border-b flex items-center justify-between px-3 sm:px-6 shadow-sm z-20 transition-colors duration-200 print:hidden gap-2 sm:gap-4 ${
          isSuperAdminMode
            ? 'bg-[#0D111C] border-white/[0.06] text-slate-200'
            : 'bg-white dark:bg-slate-800 border-wine-100 dark:border-slate-700'
        }`}>
          <button
            onClick={() => setSidebarOpen(!isSidebarOpen)}
            className={`transition-colors focus:outline-none p-2 -ml-2 sm:-ml-4 ${
              isSuperAdminMode ? 'text-slate-300 hover:text-white' : 'text-wine-ink dark:text-wine-100 hover:text-wine-900'
            }`}
            title="Alternar Menu"
            aria-expanded={isSidebarOpen}
          >
            <Menu size={20} className="sm:w-6 sm:h-6" />
          </button>

          {/* Troca de loja: só aparece para quem participa de mais de uma loja */}
          {stores.length > 1 && activeStore && (
            <label className="flex items-center gap-2 text-sm text-wine-800 dark:text-slate-200 min-w-0">
              <StoreIcon size={18} className="shrink-0 text-wine-600 dark:text-wine-300" />
              <span className="sr-only">Loja ativa</span>
              <select
                value={activeStore.id}
                onChange={e => handleSwitchStore(e.target.value)}
                className="max-w-[10rem] sm:max-w-xs truncate bg-wine-50 dark:bg-slate-700 border border-wine-100 dark:border-slate-600 rounded-lg px-2 py-1.5 font-semibold focus:outline-none focus:ring-2 focus:ring-wine-500"
              >
                {stores.map(s => (
                  <option key={s.id} value={s.id}>{s.name}</option>
                ))}
              </select>
            </label>
          )}

          <div className="flex items-center gap-2 sm:gap-4 ml-auto">
            {/* Venda é a tarefa mais comum: um clique, de qualquer tela */}
            {!isSuperAdminMode && canAccessView('SALES') && currentView !== 'SALES' && (
              <button
                type="button"
                onClick={() => handleNavigate('SALES')}
                onMouseEnter={() => void Sales.preload()}
                title="Abrir o PDV para uma nova venda"
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold transition-colors"
              >
                <ShoppingCart size={15} aria-hidden />
                <span className="hidden sm:inline">Nova venda</span>
                <span className="sr-only sm:hidden">Nova venda</span>
              </button>
            )}
            {!isSuperAdminMode && <SupportButton />}
            {/* Só celular, tablet e janela estreita: no computador não há modo mobile (isComputer). */}
            {!computer && (
              <button
                onClick={() => handleToggleMobileMode(true)}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-gradient-to-r from-red-950 via-wine-900 to-rose-900 text-white hover:from-red-900 hover:to-rose-800 text-xs font-bold shadow-md shadow-red-950/40 transition-all active:scale-95 border border-rose-700/40"
                title="Alternar para visualização Mobile-First"
              >
                <Smartphone size={15} />
                <span className="hidden sm:inline">Modo Mobile</span>
              </button>
            )}

            <button
              onClick={() => {
                refreshData();
                addNotification('Sincronizando dados...', 'info');
              }}
              className="p-2 rounded-full hover:bg-wine-50 dark:hover:bg-slate-700 text-wine-ink dark:text-wine-100 transition-all hover:rotate-180 duration-500"
              title="Sincronizar Dados"
            >
              <RefreshCcw size={18} className="sm:w-5 sm:h-5" />
            </button>

            <button
              onClick={toggleDarkMode}
              className="p-2 rounded-full hover:bg-wine-50 dark:hover:bg-slate-700 text-wine-ink dark:text-yellow-400 transition-colors"
              title="Alternar Tema"
            >
              {darkMode ? <Sun size={18} className="sm:w-5 sm:h-5" /> : <Moon size={18} className="sm:w-5 sm:h-5" />}
            </button>

            <div className="text-right hidden sm:block">
              <p className="text-sm font-bold text-wine-900 dark:text-white">{user.email}</p>
              <p className="text-xs text-wine-ink dark:text-slate-400">
                {role ? ROLE_LABELS[role] : 'Usuário'}{activeStore && stores.length <= 1 ? ` · ${activeStore.name}` : ''}
              </p>
            </div>
            <div className="w-9 h-9 sm:w-10 sm:h-10 bg-wine-100 dark:bg-slate-700 text-wine-900 dark:text-wine-100 rounded-full flex items-center justify-center font-bold text-sm sm:text-base">
              {user.email?.charAt(0).toUpperCase()}
            </div>
          </div>
        </header>

        {/* View Area */}
        <main className={`flex-1 overflow-y-auto transition-colors duration-200 print:overflow-visible print:h-auto print:p-0 ${isSuperAdminMode ? 'bg-[#0B0E17] p-0' : 'desktop-claro p-3 sm:p-4 md:p-6 bg-wine-50 dark:bg-slate-900'}`}>
          <div className={isSuperAdminMode ? 'w-full min-h-full animate-fade-in' : 'w-full max-w-screen-2xl mx-auto animate-fade-in'}>
            <ScreenErrorBoundary screenKey={currentView}>
              <Suspense fallback={<div className={isSuperAdminMode ? 'p-6' : ''}><ScreenSkeleton dark={isSuperAdminMode} /></div>}>
                {renderView()}
              </Suspense>
            </ScreenErrorBoundary>
          </div>
        </main>
      </div>

      {/* Mobile Overlay */}
      {isSidebarOpen && (
        <div
          onClick={() => setSidebarOpen(false)}
          className="md:hidden fixed inset-0 bg-wine-950/50 backdrop-blur-sm z-20"
        />
      )}
    </div>
  );
};

/** Ativa o push automaticamente só nas lojas com o módulo de notificações ligado. */
const PushGate: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { isModuleEnabled } = useStore();
  return (
    <PushNotificationProvider autoEnable={isModuleEnabled('push_notifications')}>
      {children}
    </PushNotificationProvider>
  );
};

const App: React.FC = () => {
  return (
    <AuthProvider>
      <StoreProvider>
        <AppProvider>
          <PushGate>
            <AppContent />
          </PushGate>
        </AppProvider>
      </StoreProvider>
    </AuthProvider>
  );
};

export default App;
