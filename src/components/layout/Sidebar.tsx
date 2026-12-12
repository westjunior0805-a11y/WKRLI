import React from 'react';
import {
  LayoutGrid,
  TrendingUp,
  Receipt,
  Users,
  Boxes,
  Layers,
  Truck,
  Database,
  ShieldCheck,
  Download,
  X,
} from 'lucide-react';
import { useStock } from '../../context/StockContext';

interface SidebarProps {
  activeView: string;
  onSelectView: (view: string) => void;
  isOpenMobile: boolean;
  onCloseMobile: () => void;
  onOpenStockIn: () => void;
  onOpenStockOut: () => void;
  onOpenTransfer: () => void;
  onResetDemo: () => void;
  onWipeData: () => void;
  onOpenLogin?: () => void;
}

interface NavModuleItem {
  id: string;
  defaultView: string;
  matchViews: string[];
  label: string;
  icon: React.ElementType;
  count?: number;
}

interface NavGroup {
  title: string;
  items: NavModuleItem[];
}

export const Sidebar: React.FC<SidebarProps> = ({
  activeView,
  onSelectView,
  isOpenMobile,
  onCloseMobile,
}) => {
  const {
    exportDatabaseJson,
    getAlerts,
    customers,
    cashSessions,
    quotes,
    supplierOrders,
    articles,
    currentUser,
    currentPermissions,
    companyInfo,
  } = useStock();

  const alerts = getAlerts();
  const alertCount = alerts.length;
  const openSessionsCount = cashSessions.filter((s) => s.status === 'OPEN').length;
  const customersWithDebtCount = customers.filter((c) => c.outstandingBalance > 0).length;
  const pendingQuotesCount = (quotes || []).filter(
    (q) => q.status === 'DRAFT' || q.status === 'SENT' || q.status === 'ACCEPTED'
  ).length;
  const commercialBadgeCount = openSessionsCount + pendingQuotesCount;
  const activeOrdersCount = (supplierOrders || []).filter(
    (o) =>
      o.status === 'DRAFT' ||
      o.status === 'TO_ORDER' ||
      o.status === 'ORDERED' ||
      o.status === 'PARTIALLY_RECEIVED'
  ).length;

  const canSeeCommercial =
    currentPermissions.canSell ||
    currentPermissions.canManageQuotes ||
    currentPermissions.canManageCash;

  const commercialDefaultView = currentPermissions.canSell
    ? 'sales_history'
    : currentPermissions.canManageCash
    ? 'cash_register'
    : 'quotes';

  const rawNavGroups: NavGroup[] = [
    {
      title: 'PILOTAGE',
      items: [
        {
          id: 'nav_dashboard',
          defaultView: 'dashboard',
          matchViews: ['dashboard'],
          label: 'Tableau de bord',
          icon: LayoutGrid,
        },
        ...(currentPermissions.canViewReports
          ? [
              {
                id: 'nav_reports',
                defaultView: 'sales_reports',
                matchViews: ['sales_reports', 'reports'],
                label: 'Rapports & Alertes',
                icon: TrendingUp,
                count: alertCount > 0 ? alertCount : undefined,
              },
            ]
          : []),
      ],
    },
    {
      title: 'COMMERCIAL & CAISSE',
      items: [
        ...(canSeeCommercial
          ? [
              {
                id: 'nav_commercial',
                defaultView: commercialDefaultView,
                matchViews: ['new_sale', 'sales_history', 'quotes', 'cash_register'],
                label: 'Ventes, Devis & Caisse',
                icon: Receipt,
                count: commercialBadgeCount > 0 ? commercialBadgeCount : undefined,
              },
            ]
          : []),
        ...(currentPermissions.canManageCustomers
          ? [
              {
                id: 'nav_customers',
                defaultView: 'customers',
                matchViews: ['customers'],
                label: 'Clients & Fidélité',
                icon: Users,
                count: customersWithDebtCount > 0 ? customersWithDebtCount : undefined,
              },
            ]
          : []),
      ],
    },
    {
      title: 'CATALOGUE & LOGISTIQUE',
      items: [
        {
          id: 'nav_catalog',
          defaultView: 'catalog',
          matchViews: ['catalog', 'import_catalog'],
          label: 'Catalogue',
          icon: Boxes,
          count: articles.length > 0 ? articles.length : undefined,
        },
        {
          id: 'nav_stock',
          defaultView: 'warehouses',
          matchViews: ['warehouses', 'movements', 'inventory', 'warehouse_management'],
          label: 'Stock & Dépôts',
          icon: Layers,
        },
        ...(currentPermissions.canManagePurchases
          ? [
              {
                id: 'nav_purchase_orders',
                defaultView: 'purchase_orders',
                matchViews: ['purchase_orders'],
                label: 'Achats Fournisseurs',
                icon: Truck,
                count: activeOrdersCount > 0 ? activeOrdersCount : undefined,
              },
            ]
          : []),
      ],
    },
    {
      title: 'ADMINISTRATION',
      items: [
        ...(currentPermissions.canManageDatabase || currentUser.role === 'ADMIN'
          ? [
              {
                id: 'nav_database',
                defaultView: 'database_architecture',
                matchViews: ['database_architecture', 'system_tests'],
                label: 'Bases de Données',
                icon: Database,
              },
            ]
          : []),
        ...(currentPermissions.canManageUsers ||
        currentUser.role === 'ADMIN' ||
        currentUser.role === 'RESPONSABLE'
          ? [
              {
                id: 'nav_auth',
                defaultView: 'auth_management',
                matchViews: ['auth_management'],
                label: 'Entreprise & Accès',
                icon: ShieldCheck,
              },
            ]
          : []),
      ],
    },
  ];

  const navGroups = rawNavGroups.filter((group) => group.items.length > 0);

  const handleNavClick = (viewId: string) => {
    onSelectView(viewId);
    onCloseMobile();
  };

  const displayCompanyName =
    companyInfo?.name && !companyInfo.name.toUpperCase().includes('EQUIPSTOCK')
      ? companyInfo.name
      : companyInfo?.shortName &&
        companyInfo.shortName !== 'ESP' &&
        companyInfo.shortName !== 'E-STOCK'
      ? companyInfo.shortName
      : 'WKRLI';

  return (
    <>
      {/* Mobile backdrop */}
      {isOpenMobile && (
        <div
          className="fixed inset-0 z-40 bg-black/50 backdrop-blur-xs lg:hidden"
          onClick={onCloseMobile}
        />
      )}

      {/* Sidebar container — SIS 2.0 Editorial 4-Group Navigation */}
      <aside
        className={`fixed inset-y-0 left-0 z-50 w-64 xl:w-[268px] bg-white dark:bg-slate-950 text-[#111111] dark:text-slate-200 border-r border-[#E0E0E0] dark:border-slate-800 flex flex-col justify-between transition-transform duration-200 ease-in-out lg:translate-x-0 lg:sticky lg:top-0 lg:h-screen lg:self-start lg:shrink-0 ${
          isOpenMobile ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        {/* Boxed Monospace Brand Header (SIS 2.0 Black & Cat Yellow) */}
        <div className="flex items-center justify-between gap-2 px-6 pt-5 pb-5 border-b border-[#E0E0E0] dark:border-slate-800 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0 flex-1">
            {companyInfo.logoUrl && (
              <img
                src={companyInfo.logoUrl}
                alt={companyInfo.name}
                className="w-8 h-8 object-contain bg-white border border-[#E0E0E0] p-0.5 shrink-0"
              />
            )}
            <div
              className="font-mono font-bold text-xs tracking-[0.14em] uppercase px-3 py-2 bg-[#111111] text-white border-b-[3px] border-[#FFCD11] truncate max-w-full"
              title={displayCompanyName}
            >
              {displayCompanyName}
            </div>
          </div>

          {/* Mobile Close Button */}
          <button
            type="button"
            onClick={onCloseMobile}
            className="lg:hidden p-1.5 text-[#595959] hover:text-[#111111] dark:text-slate-400 dark:hover:text-white border-0 bg-transparent cursor-pointer shrink-0"
            aria-label="Fermer le menu"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Editorial Numbered 4-Section Navigation */}
        <nav className="flex-1 px-6 py-5 space-y-6 overflow-y-auto">
          {navGroups.map((group, groupIndex) => (
            <div key={group.title}>
              <span className="font-mono text-[10.5px] uppercase tracking-[0.15em] text-[#595959] dark:text-slate-400 block mb-2">
                {String(groupIndex + 1).padStart(2, '0')}. {group.title}
              </span>

              <div className="flex flex-col">
                {group.items.map((item) => {
                  const Icon = item.icon;
                  const isActive = item.matchViews.includes(activeView);

                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => handleNavClick(item.defaultView)}
                      title={item.label}
                      className={`nav-link w-full flex items-center justify-between text-left bg-transparent! border-0 border-b! py-3! transition-colors ${
                        isActive
                          ? 'active border-b-[2.5px]! border-[#FFCD11]! text-[#111111]! dark:text-white! font-semibold'
                          : 'border-[#EBEBEB]! dark:border-slate-800! text-[#4A4A4A] dark:text-slate-400 hover:text-[#111111] dark:hover:text-white'
                      }`}
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <Icon
                          className={`w-[17px] h-[17px] shrink-0 ${
                            isActive
                              ? 'text-[#111111] dark:text-[#FFCD11]'
                              : 'text-[#666666] dark:text-slate-500'
                          }`}
                        />
                        <span className="text-[13.5px] truncate leading-snug">
                          {item.label}
                        </span>
                      </div>

                      {item.count !== undefined && (
                        <span
                          className={`nav-count font-mono tabular-nums text-[11px] shrink-0 ml-2 px-2 py-0.5 ${
                            isActive
                              ? 'bg-[#FFCD11]! text-[#111111]! font-bold'
                              : 'bg-[#ECECEC]! text-[#3D3D3D]! dark:bg-slate-800! dark:text-slate-300!'
                          }`}
                        >
                          {item.count}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </nav>

        {/* Bottom Utility Bar */}
        <div className="border-t border-[#E0E0E0] dark:border-slate-800 px-6 py-4 shrink-0">
          <div className="flex items-center justify-between text-[11.5px] text-[#595959] dark:text-slate-400">
            <button
              type="button"
              onClick={() => handleNavClick('catalog')}
              className="font-mono tabular-nums uppercase tracking-[0.04em] truncate hover:text-[#111111] dark:hover:text-white transition-colors cursor-pointer text-left font-medium text-[11.5px] border-0! bg-transparent! p-0!"
              title="Ouvrir le Catalogue"
            >
              {articles.length} RÉF. EN BASE
            </button>
            <button
              type="button"
              onClick={exportDatabaseJson}
              className="p-2 text-[#595959] hover:text-[#111111] border border-[#D4D4D4] bg-white transition-colors cursor-pointer shrink-0"
              title="Exporter une sauvegarde complète (JSON)"
              aria-label="Exporter une sauvegarde complète"
            >
              <Download className="w-4 h-4" />
            </button>
          </div>
        </div>
      </aside>
    </>
  );
};
