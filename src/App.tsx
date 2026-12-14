import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, Navigate, Route, Routes, useNavigate, useParams } from 'react-router-dom';
import {
  Award,
  Calendar,
  Clock,
  CreditCard,
  ExternalLink,
  FileCheck2,
  Globe,
  LayoutDashboard,
  LogOut,
  Menu,
  Package,
  Settings,
  ShoppingBag,
  Shield,
  TrendingUp,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import { AiSupportWidget } from './components/AiSupportWidget';
import { ErrorBoundary } from './components/ErrorBoundary';
import { FaseCertaLogo } from './components/FaseCertaLogo';
import { PrintCenterModal, PrintDocumentPayload } from './components/PrintCenter';
import { ToastContainer, ToastMessage } from './components/Toast';
import { AuthProvider, useAuth } from './context/AuthContext';
import { getApiAuthHeaders, subscribeOperatorStoreChange } from './lib/erpDb';
import { AuthScreen } from './modules/AuthScreen';
import { CashierModule } from './modules/CashierModule';
import { ClientsModule } from './modules/ClientsModule';
import { CommissionsAdvancesModule } from './modules/CommissionsAdvancesModule';
import { DashboardView, NavSection } from './modules/DashboardView';
import { FinancialModule } from './modules/FinancialModule';
import { FiscalModule } from './modules/FiscalModule';
import { LandingPage } from './modules/LandingPage';
import { MarketplacesModule } from './modules/MarketplacesModule';
import { PaymentsHubModule } from './modules/PaymentsHubModule';
import { SalesQuotesModule } from './modules/SalesQuotesModule';
import { ServiceAgendaModule } from './modules/ServiceAgendaModule';
import { SettingsModule } from './modules/SettingsModule';
import { StockModule } from './modules/StockModule';
import { TimeClockModule } from './modules/TimeClockModule';
import { UsersPermissionsModule } from './modules/UsersPermissionsModule';
import {
  Advance,
  Brand,
  CashMovement,
  CashSession,
  Client,
  Commission,
  FiscalInvoice,
  MarketplaceConnection,
  MarketplaceListing,
  MarketplaceOrder,
  MarketplaceSyncLog,
  PaymentTransaction,
  Product,
  Quote,
  ROLE_LABELS,
  Sale,
  ServiceOrder,
  StaffMember,
  StockAudit,
  StoreSettings,
  Supplier,
  TimeEntry,
} from './types/erp';

const VALID_SECTIONS: NavSection[] = [
  'dashboard',
  'vendas',
  'caixa',
  'pagamentos',
  'estoque',
  'marketplaces',
  'clientes',
  'agenda',
  'ponto',
  'comissoes',
  'financeiro',
  'fiscal',
  'equipe',
  'configuracoes',
];

function sectionToPath(sec: NavSection): string {
  return sec === 'dashboard' ? '/dashboard' : `/dashboard/${sec}`;
}

function DashboardGate() {
  const { authReady, isAuthenticated, staffProfile } = useAuth();

  if (!authReady) {
    return (
      <div className="min-h-screen bg-navy-900 flex items-center justify-center text-white text-sm">
        Carregando sistema...
      </div>
    );
  }

  if (!isAuthenticated || !staffProfile) {
    return <AuthScreen />;
  }

  return <WorkspaceApp />;
}

function WorkspaceApp() {
  const {
    authMode,
    staffProfile,
    currentUserUid,
    isAuthenticated,
    storeSettings,
    setStoreSettingsFromOperator,
    hasPermission,
    logout,
  } = useAuth();

  const { section: sectionParam } = useParams<{ section?: string }>();
  const navigate = useNavigate();

  const isKnownParam = !sectionParam || VALID_SECTIONS.includes(sectionParam as NavSection);
  const section: NavSection =
    sectionParam && VALID_SECTIONS.includes(sectionParam as NavSection)
      ? (sectionParam as NavSection)
      : 'dashboard';

  const setSection = useCallback(
    (next: NavSection) => {
      navigate(sectionToPath(next));
    },
    [navigate]
  );

  const handleLogout = useCallback(async () => {
    await logout();
    navigate('/dashboard', { replace: true });
  }, [logout, navigate]);

  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [printDoc, setPrintDoc] = useState<PrintDocumentPayload | null>(null);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  // Pré-seleções vindas do Caixa ou Agenda para o Módulo Fiscal
  const [preGeneralSales, setPreGeneralSales] = useState<Sale[]>([]);
  const [preOs, setPreOs] = useState<ServiceOrder | null>(null);

  // Estados sincronizados (Firestore ou Servidor Operador)
  const [staffList, setStaffList] = useState<StaffMember[]>([]);
  const [brands, setBrands] = useState<Brand[]>([]);
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [audits, setAudits] = useState<StockAudit[]>([]);
  const [clients, setClients] = useState<Client[]>([]);
  const [quotes, setQuotes] = useState<Quote[]>([]);
  const [sales, setSales] = useState<Sale[]>([]);
  const [serviceOrders, setServiceOrders] = useState<ServiceOrder[]>([]);
  const [timeEntries, setTimeEntries] = useState<TimeEntry[]>([]);
  const [advances, setAdvances] = useState<Advance[]>([]);
  const [commissions, setCommissions] = useState<Commission[]>([]);
  const [cashMovements, setCashMovements] = useState<CashMovement[]>([]);
  const [cashSessions, setCashSessions] = useState<CashSession[]>([]);
  const [fiscalInvoices, setFiscalInvoices] = useState<FiscalInvoice[]>([]);
  const [marketplaceConnections, setMarketplaceConnections] = useState<MarketplaceConnection[]>([]);
  const [marketplaceListings, setMarketplaceListings] = useState<MarketplaceListing[]>([]);
  const [marketplaceOrders, setMarketplaceOrders] = useState<MarketplaceOrder[]>([]);
  const [marketplaceSyncLogs, setMarketplaceSyncLogs] = useState<MarketplaceSyncLog[]>([]);
  const [paymentTransactions, setPaymentTransactions] = useState<PaymentTransaction[]>([]);
  const lastRevisionRef = React.useRef<number>(0);

  const pushToast = (type: 'success' | 'error', text: string) => {
    const id = `${Date.now()}_${Math.random()}`;
    setToasts((prev) => [...prev, { id, type, text }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4500);
  };

  const uid = currentUserUid;

  const permSell = hasPermission('canSell');
  const permDirect = hasPermission('canDirectSale');
  const permStock = hasPermission('canManageStock');
  const permSeparate = hasPermission('canSeparateOrders');
  const permBalance = hasPermission('canDoInventoryBalance');
  const permCashier = hasPermission('canAccessCashier');
  const permReconcile = hasPermission('canReconcileCashier');
  const permFinancial = hasPermission('canAccessFinancial');
  const permFiscal = hasPermission('canEmitFiscal');
  const permAllSchedules = hasPermission('canManageAllSchedules');
  const permViewAllStaff = hasPermission('canViewAllStaffRecords');
  const permUsers = hasPermission('canManageUsers');
  const permSettings = hasPermission('canManageSettings');

  const loadOperatorBootstrap = useCallback(async () => {
    if (!isAuthenticated) return;
    try {
      const headers = await getApiAuthHeaders();
      const resp = await fetch('/api/erp/bootstrap', { headers });
      if (!resp.ok) return;
      const data = (await resp.json()) as {
        dataRevision?: number;
        storeSettings?: StoreSettings;
        staffList?: StaffMember[];
        brands?: Brand[];
        suppliers?: Supplier[];
        products?: Product[];
        audits?: StockAudit[];
        clients?: Client[];
        quotes?: Quote[];
        sales?: Sale[];
        serviceOrders?: ServiceOrder[];
        timeEntries?: TimeEntry[];
        advances?: Advance[];
        commissions?: Commission[];
        cashMovements?: CashMovement[];
        cashSessions?: CashSession[];
        fiscalInvoices?: FiscalInvoice[];
        marketplaceConnections?: MarketplaceConnection[];
        marketplaceListings?: MarketplaceListing[];
        marketplaceOrders?: MarketplaceOrder[];
        marketplaceSyncLogs?: MarketplaceSyncLog[];
        paymentTransactions?: PaymentTransaction[];
      };
      if (typeof data.dataRevision === 'number') {
        lastRevisionRef.current = data.dataRevision;
      }
      if (data.storeSettings) setStoreSettingsFromOperator(data.storeSettings);
      setStaffList(data.staffList || []);
      setBrands(data.brands || []);
      setSuppliers(data.suppliers || []);
      setProducts(data.products || []);
      setAudits(data.audits || []);
      setClients(data.clients || []);
      setQuotes(data.quotes || []);
      setSales(data.sales || []);
      setServiceOrders(data.serviceOrders || []);
      setTimeEntries(data.timeEntries || []);
      setAdvances(data.advances || []);
      setCommissions(data.commissions || []);
      setCashMovements(data.cashMovements || []);
      setCashSessions(data.cashSessions || []);
      setFiscalInvoices(data.fiscalInvoices || []);
      setMarketplaceConnections(data.marketplaceConnections || []);
      setMarketplaceListings(data.marketplaceListings || []);
      setMarketplaceOrders(data.marketplaceOrders || []);
      setMarketplaceSyncLogs(data.marketplaceSyncLogs || []);
      setPaymentTransactions(data.paymentTransactions || []);
    } catch {
      // ignore transient network errors
    }
  }, [authMode, isAuthenticated, setStoreSettingsFromOperator]);

  useEffect(() => {
    if (!isAuthenticated) return;
    void loadOperatorBootstrap();
    const unsubChange = subscribeOperatorStoreChange(() => {
      void loadOperatorBootstrap();
    });
    const timer = setInterval(async () => {
      try {
        const headers = await getApiAuthHeaders();
        const revResp = await fetch('/api/erp/version', { headers, cache: 'no-store' });
        if (revResp.ok) {
          const revJson = (await revResp.json()) as { revision?: number };
          if (typeof revJson.revision === 'number' && revJson.revision !== lastRevisionRef.current) {
            void loadOperatorBootstrap();
          }
        }
      } catch {
        // ignore transient errors
      }
    }, 3000);
    return () => {
      unsubChange();
      clearInterval(timer);
    };
  }, [isAuthenticated, loadOperatorBootstrap]);

  const navItems = useMemo(() => {
    const all: Array<{ id: NavSection; label: string; icon: React.ComponentType<{ className?: string }>; visible: boolean }> = [
      { id: 'dashboard', label: 'Visão Geral', icon: LayoutDashboard, visible: true },
      { id: 'vendas', label: 'Vendas & Orçamentos', icon: ShoppingBag, visible: permSell || permSeparate || permDirect },
      { id: 'caixa', label: 'Caixa & Cupons', icon: CreditCard, visible: permCashier || permReconcile },
      { id: 'pagamentos', label: 'Pagamentos & POS', icon: Wallet, visible: permCashier || permFinancial || permSell || permSettings },
      { id: 'estoque', label: 'Estoque & XML', icon: Package, visible: permStock || permBalance || permSell },
      { id: 'marketplaces', label: 'Marketplaces & APIs', icon: Globe, visible: permStock || permFinancial || permSettings },
      { id: 'clientes', label: 'Clientes & Automação', icon: Users, visible: true },
      { id: 'agenda', label: 'Agenda de Serviços', icon: Calendar, visible: hasPermission('canViewServiceSchedule') || permAllSchedules || permSell },
      { id: 'ponto', label: 'Ponto Eletrônico', icon: Clock, visible: true },
      { id: 'comissoes', label: 'Comissões & Vales', icon: Award, visible: true },
      { id: 'financeiro', label: 'Financeiro & Relatórios', icon: TrendingUp, visible: permFinancial },
      { id: 'fiscal', label: 'Notas Fiscais (A1)', icon: FileCheck2, visible: permFiscal || permCashier },
      { id: 'equipe', label: 'Equipe & Permissões', icon: Shield, visible: permUsers },
      { id: 'configuracoes', label: 'Configurações & Backup', icon: Settings, visible: permSettings },
    ];
    return all.filter((item) => item.visible);
  }, [
    permSell,
    permSeparate,
    permDirect,
    permCashier,
    permReconcile,
    permStock,
    permBalance,
    permAllSchedules,
    permFinancial,
    permFiscal,
    permUsers,
    permSettings,
    hasPermission,
  ]);

  if (!staffProfile) {
    return <AuthScreen />;
  }

  const matchedNav = navItems.find((n) => n.id === section);
  if (!isKnownParam || !matchedNav) {
    return <Navigate to="/dashboard" replace />;
  }

  const currentNav = matchedNav;

  return (
    <div className="min-h-screen bg-slate-50 flex">
      {/* Sidebar Desktop */}
      <aside className="no-print hidden lg:flex lg:w-64 lg:flex-col lg:fixed lg:inset-y-0 bg-[#0C0E13] text-white border-r border-[#1E232E]">
        <div className="h-16 px-4 flex items-center justify-between border-b border-[#1E232E]">
          <FaseCertaLogo
            variant="dark"
            size="sm"
            customLogoUrl={storeSettings.logoDataUrl}
          />
          <Link
            to="/"
            title="Abrir Loja Online"
            className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-[#141821] hover:bg-[#1E232E] text-[#F5B800] text-[10px] font-semibold shrink-0"
          >
            <span>Loja</span>
            <ExternalLink className="w-3 h-3" />
          </Link>
        </div>

        <nav className="flex-1 px-3 py-4 space-y-1 overflow-y-auto">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = section === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setSection(item.id)}
                className={`w-full flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-xs font-semibold transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-gold-400 text-navy-900 font-bold'
                    : 'text-slate-200 hover:bg-navy-800 hover:text-white'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="p-4 border-t border-navy-800 text-xs space-y-2">
          <div>
            <p className="font-semibold text-white truncate">{staffProfile.name}</p>
            <p className="text-gold-300 text-[11px]">{ROLE_LABELS[staffProfile.role]}</p>
          </div>
          <button
            type="button"
            onClick={() => void handleLogout()}
            className="w-full flex items-center gap-2 px-3 py-2 rounded-lg bg-navy-800 hover:bg-navy-700 text-slate-200 text-xs font-semibold"
          >
            <LogOut className="w-3.5 h-3.5" />
            Sair
          </button>
        </div>
      </aside>

      {/* Drawer Mobile */}
      {mobileMenuOpen && (
        <div className="no-print fixed inset-0 z-50 lg:hidden flex">
          <div className="fixed inset-0 bg-slate-950/60" onClick={() => setMobileMenuOpen(false)} />
          <aside className="relative w-72 max-w-[85vw] bg-[#0C0E13] text-white flex flex-col h-full z-10">
            <div className="h-16 px-5 flex items-center justify-between border-b border-[#1E232E]">
              <FaseCertaLogo
                variant="dark"
                size="sm"
                customLogoUrl={storeSettings.logoDataUrl}
              />
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                className="p-2 text-slate-300"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <nav className="flex-1 p-3 space-y-1 overflow-y-auto">
              {navItems.map((item) => {
                const Icon = item.icon;
                const active = section === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setSection(item.id);
                      setMobileMenuOpen(false);
                    }}
                    className={`w-full flex items-center gap-3 px-3.5 py-3 rounded-xl text-xs font-semibold ${
                      active ? 'bg-gold-400 text-navy-900 font-bold' : 'text-slate-200'
                    }`}
                  >
                    <Icon className="w-4 h-4 shrink-0" />
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </nav>
            <div className="p-4 border-t border-navy-800">
              <button
                type="button"
                onClick={() => void handleLogout()}
                className="w-full flex items-center justify-center gap-2 px-3 py-2.5 rounded-xl bg-navy-800 text-white text-xs font-semibold"
              >
                <LogOut className="w-4 h-4" />
                Sair do Sistema
              </button>
            </div>
          </aside>
        </div>
      )}

      {/* Área Principal */}
      <div className="flex-1 lg:pl-64 flex flex-col min-w-0 pb-16 lg:pb-0">
        {/* Top Bar Contrato Limpo */}
        <header className="no-print sticky top-0 z-30 h-14 bg-white border-b border-slate-200 px-4 md:px-8 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-2 -ml-2 text-navy-900 rounded-lg hover:bg-slate-100"
              aria-label="Abrir menu"
            >
              <Menu className="w-5 h-5" />
            </button>
            <h1 className="text-base font-bold text-navy-900 truncate">
              {currentNav.label}
            </h1>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <span className="hidden sm:inline text-xs text-slate-600 whitespace-nowrap">
              {staffProfile.name} · {ROLE_LABELS[staffProfile.role]}
            </span>
            <button
              type="button"
              onClick={() => setSection('ponto')}
              className="px-3 py-1.5 rounded-lg bg-navy-900 text-white text-xs font-semibold whitespace-nowrap shrink-0"
            >
              Ponto Mobile
            </button>
          </div>
        </header>

        <main className="flex-1 p-4 md:p-8 max-w-[1440px] w-full mx-auto">
          {section === 'dashboard' && (
            <DashboardView
              products={products}
              sales={sales}
              serviceOrders={serviceOrders}
              cashMovements={cashMovements}
              timeEntries={timeEntries}
              marketplaceOrders={marketplaceOrders}
              paymentTransactions={paymentTransactions}
              onNavigate={setSection}
            />
          )}

          {section === 'pagamentos' && (
            <PaymentsHubModule
              products={products}
              sales={sales}
              paymentTransactions={paymentTransactions}
              onToast={pushToast}
            />
          )}

          {section === 'estoque' && (
            <StockModule
              products={products}
              brands={brands}
              suppliers={suppliers}
              audits={audits}
              onToast={pushToast}
              onPrint={setPrintDoc}
            />
          )}

          {section === 'marketplaces' && (
            <MarketplacesModule
              products={products}
              connections={marketplaceConnections}
              listings={marketplaceListings}
              orders={marketplaceOrders}
              syncLogs={marketplaceSyncLogs}
              onToast={pushToast}
            />
          )}

          {section === 'clientes' && (
            <ClientsModule clients={clients} onToast={pushToast} />
          )}

          {section === 'vendas' && (
            <SalesQuotesModule
              products={products}
              clients={clients}
              staffList={staffList}
              quotes={quotes}
              sales={sales}
              onToast={pushToast}
              onPrint={setPrintDoc}
            />
          )}

          {section === 'caixa' && (
            <CashierModule
              sales={sales}
              staffList={staffList}
              cashMovements={cashMovements}
              cashSessions={cashSessions}
              onToast={pushToast}
              onPrint={setPrintDoc}
              onEmitGeneralNfe={(selected) => {
                setPreGeneralSales(selected);
                setPreOs(null);
                setSection('fiscal');
              }}
            />
          )}

          {section === 'agenda' && (
            <ServiceAgendaModule
              serviceOrders={serviceOrders}
              clients={clients}
              staffList={staffList}
              onToast={pushToast}
              onEmitNfse={(os) => {
                setPreOs(os);
                setPreGeneralSales([]);
                setSection('fiscal');
              }}
            />
          )}

          {section === 'ponto' && (
            <TimeClockModule
              timeEntries={timeEntries}
              staffList={staffList}
              onToast={pushToast}
            />
          )}

          {section === 'comissoes' && (
            <CommissionsAdvancesModule
              commissions={commissions}
              advances={advances}
              products={products}
              staffList={staffList}
              onToast={pushToast}
              onPrint={setPrintDoc}
            />
          )}

          {section === 'financeiro' && (
            <FinancialModule
              cashMovements={cashMovements}
              sales={sales}
              serviceOrders={serviceOrders}
              products={products}
              commissions={commissions}
              marketplaceOrders={marketplaceOrders}
              onToast={pushToast}
            />
          )}

          {section === 'fiscal' && (
            <FiscalModule
              invoices={fiscalInvoices}
              sales={sales}
              serviceOrders={serviceOrders}
              clients={clients}
              products={products}
              preselectedGeneralSales={preGeneralSales}
              preselectedOs={preOs}
              onClearPreselection={() => {
                setPreGeneralSales([]);
                setPreOs(null);
              }}
              onToast={pushToast}
              onPrint={setPrintDoc}
            />
          )}

          {section === 'equipe' && (
            <UsersPermissionsModule staffList={staffList} onToast={pushToast} />
          )}

          {section === 'configuracoes' && (
            <SettingsModule
              counts={{
                products: products.length,
                clients: clients.length,
                staff: staffList.length,
                sales: sales.length,
                quotes: quotes.length,
              }}
              onToast={pushToast}
            />
          )}
        </main>
      </div>

      {/* Barra Inferior Mobile para Técnicos e Uso em Campo */}
      <nav className="no-print lg:hidden fixed bottom-0 left-0 right-0 z-30 h-14 bg-white border-t border-slate-200 grid grid-cols-4">
        {[
          { id: 'ponto' as NavSection, label: 'Ponto', icon: Clock },
          { id: 'agenda' as NavSection, label: 'Agenda', icon: Calendar },
          { id: 'comissoes' as NavSection, label: 'Vales', icon: Award },
          { id: 'clientes' as NavSection, label: 'Clientes', icon: Users },
        ].map((item) => {
          const Icon = item.icon;
          const active = section === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setSection(item.id)}
              className={`flex flex-col items-center justify-center gap-0.5 text-[10px] font-semibold ${
                active ? 'text-navy-900 bg-amber-50' : 'text-slate-500'
              }`}
            >
              <Icon className="w-4 h-4" />
              <span>{item.label}</span>
            </button>
          );
        })}
      </nav>

      {/* Manual Interativo com IA */}
      <AiSupportWidget
        currentSection={section}
        userRole={staffProfile.role}
        authMode={authMode || 'operator'}
        permissions={staffProfile.permissions}
        visibleSections={navItems.map((item) => item.id)}
        onNavigate={(target) => setSection(target)}
      />

      <PrintCenterModal
        docData={printDoc}
        store={storeSettings}
        onClose={() => setPrintDoc(null)}
      />

      <ToastContainer
        toasts={toasts}
        onDismiss={(id) => setToasts((prev) => prev.filter((t) => t.id !== id))}
      />
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <AuthProvider>
        <Routes>
          <Route path="/" element={<LandingPage />} />
          <Route path="/dashboard" element={<DashboardGate />} />
          <Route path="/dashboard/:section" element={<DashboardGate />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </AuthProvider>
    </ErrorBoundary>
  );
}
