import React, { useState, useMemo, useEffect } from 'react';
import { useStock } from '../../context/StockContext';
import { formatAED, formatFCFA, formatDateTime } from '../../utils/formatters';
import { getCompanyDisplayName } from '../../utils/companyDisplay';
import {
  BestPracticeRecommendation,
  DOMAIN_LABELS,
  PRIORITY_LABELS,
  PracticeDomain,
  SnoozedPracticeMap,
  buildBestPracticeRecommendations,
  computeDashboardKpis,
  computeScopedAlerts,
  formatRemainingSnooze,
  isPracticeSnoozed,
  loadSnoozedPractices,
  saveSnoozedPractices,
  snoozePractice,
  unsnoozePractice,
} from '../../utils/dashboardAdvisor';
import { TransferPrefillPayload } from '../movements/StockTransferModal';
import {
  Boxes,
  Building2,
  FileSpreadsheet,
  Truck,
  CheckCircle2,
  ExternalLink,
  ChevronDown,
  ChevronUp,
  Clock,
  RotateCcw,
  ArrowRight,
  ArrowLeftRight,
  X,
  Wrench,
  Unlock,
} from 'lucide-react';
import { TablePagination, SortableTh, usePagination } from '../common/TablePagination';
import { RowActionsMenu } from '../common/RowActionsMenu';
import { OrderStatusBadge } from '../common/OrderStatusBadge';

export interface DashboardViewProps {
  onNavigateToCatalog: () => void;
  onNavigateToImport?: () => void;
  onNavigateToMovements: () => void;
  onNavigateToReports: () => void;
  onNavigateToCash?: () => void;
  onNavigateToNewSale?: () => void;
  onNavigateToSalesHistory?: () => void;
  onNavigateToCustomers?: () => void;
  onNavigateToQuotes?: () => void;
  onNavigateToInventory?: () => void;
  onNavigateToReplenishment?: () => void;
  onNavigateToPurchaseOrders?: () => void;
  onOpenStockIn: (articleId?: string) => void;
  onOpenStockOut: (articleId?: string) => void;
  onOpenTransfer: (articleId?: string, prefill?: TransferPrefillPayload) => void;
  onOpenPurchaseOrder?: (articleId?: string, brand?: string) => void;
  onNavigateToPurchaseOrder?: (orderId: string) => void;
  onNotify?: (type: 'success' | 'error' | 'info', title: string, message?: string) => void;
}

type AdvisorTabFilter = 'ALL' | PracticeDomain | 'SNOOZED';

const ROLE_DISPLAY_LABEL: Record<string, string> = {
  ADMIN: 'Direction / Administrateur',
  RESPONSABLE: 'Responsable d’exploitation',
  MAGASINIER: 'Magasinier / Gestionnaire dépôt',
};

export const DashboardView: React.FC<DashboardViewProps> = ({
  onNavigateToCatalog,
  onNavigateToImport,
  onNavigateToMovements,
  onNavigateToReports,
  onNavigateToCash,
  onNavigateToNewSale,
  onNavigateToSalesHistory,
  onNavigateToCustomers,
  onNavigateToQuotes,
  onNavigateToInventory,
  onNavigateToReplenishment,
  onNavigateToPurchaseOrders,
  onOpenStockIn,
  onOpenTransfer,
  onOpenPurchaseOrder,
  onNavigateToPurchaseOrder,
  onNotify,
}) => {
  const {
    articles,
    warehouses,
    stocks,
    movements,
    sales,
    payments,
    cashSessions,
    customers,
    quotes,
    supplierOrders,
    inventories,
    replenishmentQueue,
    pendingSales,
    loyaltyPolicy,
    currentUser,
    currentPermissions,
    selectedWarehouseId,
    setSelectedWarehouseId,
    boutiqueWarehouseId,
    isStockFrozen,
    toggleStockFreeze,
    getAlerts,
    getArticleById,
    getWarehouseById,
    getActiveOrderForArticle,
    getBoutiqueMinThreshold,
    addToReplenishmentQueue,
    repairStructuralStockIntegrity,
    companyInfo,
  } = useStock();

  // Interactive Best-Practices Advisor UI state
  const [activeTab, setActiveTab] = useState<AdvisorTabFilter>('ALL');
  const [expandedRecIds, setExpandedRecIds] = useState<Record<string, boolean>>({});
  const [openSnoozeMenuId, setOpenSnoozeMenuId] = useState<string | null>(null);
  const [showAllRecommendations, setShowAllRecommendations] = useState(false);
  const [snoozeMap, setSnoozeMap] = useState<SnoozedPracticeMap>(() =>
    loadSnoozedPractices(currentUser?.id)
  );

  useEffect(() => {
    setSnoozeMap(loadSnoozedPractices(currentUser?.id));
  }, [currentUser?.id]);

  // Close snooze popover on outside click
  useEffect(() => {
    if (!openSnoozeMenuId) return;
    const handleOutside = () => setOpenSnoozeMenuId(null);
    window.addEventListener('click', handleOutside);
    return () => window.removeEventListener('click', handleOutside);
  }, [openSnoozeMenuId]);

  const globalAlerts = getAlerts();

  const advisorInput = useMemo(
    () => ({
      articles,
      warehouses,
      stocks,
      movements,
      sales,
      payments,
      cashSessions,
      customers,
      quotes,
      supplierOrders,
      inventories,
      replenishmentQueue,
      pendingSales,
      alerts: globalAlerts,
      loyaltyPolicy,
      currentUser,
      permissions: currentPermissions,
      selectedWarehouseId,
      boutiqueWarehouseId,
      isStockFrozen,
      getBoutiqueMinThreshold,
    }),
    [
      articles,
      warehouses,
      stocks,
      movements,
      sales,
      payments,
      cashSessions,
      customers,
      quotes,
      supplierOrders,
      inventories,
      replenishmentQueue,
      pendingSales,
      globalAlerts,
      loyaltyPolicy,
      currentUser,
      currentPermissions,
      selectedWarehouseId,
      boutiqueWarehouseId,
      isStockFrozen,
      getBoutiqueMinThreshold,
    ]
  );

  const kpis = useMemo(() => computeDashboardKpis(advisorInput), [advisorInput]);
  const allRecommendations = useMemo(
    () => buildBestPracticeRecommendations(advisorInput),
    [advisorInput]
  );

  const effectiveWarehouseId = kpis.effectiveWarehouseId;
  const effectiveWhObj = effectiveWarehouseId ? getWarehouseById(effectiveWarehouseId) : null;
  const isMagasinierView = currentUser?.role === 'MAGASINIER';

  // Split active vs snoozed recommendations
  const { activeRecommendations, snoozedRecommendations } = useMemo(() => {
    const nowMs = Date.now();
    const active: BestPracticeRecommendation[] = [];
    const snoozed: BestPracticeRecommendation[] = [];
    for (const rec of allRecommendations) {
      if (isPracticeSnoozed(rec, snoozeMap, nowMs)) {
        snoozed.push(rec);
      } else {
        active.push(rec);
      }
    }
    return { activeRecommendations: active, snoozedRecommendations: snoozed };
  }, [allRecommendations, snoozeMap]);

  // If user is on SNOOZED tab and restores the last snoozed item, return to ALL
  useEffect(() => {
    if (activeTab === 'SNOOZED' && snoozedRecommendations.length === 0) {
      setActiveTab('ALL');
    }
  }, [activeTab, snoozedRecommendations.length]);

  const domainCounts = useMemo(() => {
    const counts: Record<PracticeDomain, number> = {
      STOCK: 0,
      CATALOG: 0,
      FINANCE: 0,
      PROCUREMENT: 0,
    };
    for (const r of activeRecommendations) {
      counts[r.domain] += 1;
    }
    return counts;
  }, [activeRecommendations]);

  const priorityCounts = useMemo(() => {
    let critical = 0;
    let warning = 0;
    let optimization = 0;
    for (const r of activeRecommendations) {
      if (r.priority === 'CRITICAL') critical += 1;
      else if (r.priority === 'WARNING') warning += 1;
      else optimization += 1;
    }
    return { critical, warning, optimization };
  }, [activeRecommendations]);

  const visibleRecommendations = useMemo(() => {
    const list =
      activeTab === 'SNOOZED'
        ? snoozedRecommendations
        : activeTab === 'ALL'
        ? activeRecommendations
        : activeRecommendations.filter((r) => r.domain === activeTab);
    return showAllRecommendations ? list : list.slice(0, 6);
  }, [activeTab, activeRecommendations, snoozedRecommendations, showAllRecommendations]);

  const totalTabCount = useMemo(() => {
    if (activeTab === 'SNOOZED') return snoozedRecommendations.length;
    if (activeTab === 'ALL') return activeRecommendations.length;
    return domainCounts[activeTab];
  }, [activeTab, activeRecommendations.length, snoozedRecommendations.length, domainCounts]);

  // Handlers for 1-click recommendation actions & snoozing
  const handleSnooze = (rec: BestPracticeRecommendation, durationHours: number) => {
    const next = snoozePractice(snoozeMap, rec, durationHours);
    setSnoozeMap(next);
    saveSnoozedPractices(currentUser?.id, next);
    setOpenSnoozeMenuId(null);
    onNotify?.(
      'info',
      'Recommandation reportée',
      `« ${rec.title} » est masquée pour ${durationHours === 24 ? '24 heures' : '7 jours'} (réapparaîtra si la situation s’aggrave).`
    );
  };

  const handleUnsnooze = (recId: string) => {
    const next = unsnoozePractice(snoozeMap, recId);
    setSnoozeMap(next);
    saveSnoozedPractices(currentUser?.id, next);
    onNotify?.('info', 'Recommandation rétablie', 'Elle est de nouveau visible dans votre liste active.');
  };

  const handleExecuteRecommendation = (rec: BestPracticeRecommendation) => {
    const act = rec.primaryAction;
    switch (act.type) {
      case 'QUEUE_BOUTIQUE_REBALANCING': {
        const entries = act.rebalanceEntries || [];
        if (entries.length === 0) {
          onNavigateToReplenishment?.();
          return;
        }
        const res = addToReplenishmentQueue(
          entries.map((e) => ({
            articleId: e.articleId,
            sourceWarehouseId: e.sourceWarehouseId,
            targetWarehouseId: e.targetWarehouseId,
            quantity: e.suggestedQty,
            notes: `Rééquilibrage suggéré depuis le tableau de bord (${e.sourceWarehouseName} → ${e.targetWarehouseName})`,
          }))
        );
        const totalAffected = res.addedCount + res.updatedCount;
        onNotify?.(
          'success',
          'File Réappro. Boutique alimentée',
          `${totalAffected} référence${totalAffected > 1 ? 's' : ''} prête${totalAffected > 1 ? 's' : ''} à être transférée${totalAffected > 1 ? 's' : ''} dans le module Réappro. Boutique.`
        );
        break;
      }
      case 'REPAIR_STOCK_INTEGRITY': {
        const res = repairStructuralStockIntegrity();
        onNotify?.(
          'success',
          'Intégrité stock réparée',
          `${res.fixedCount} fiche${res.fixedCount > 1 ? 's' : ''} réconciliée${res.fixedCount > 1 ? 's' : ''}${res.removedOrphans > 0 ? ` · ${res.removedOrphans} orphelin(s) nettoyé(s)` : ''}.`
        );
        break;
      }
      case 'UNFREEZE_STOCK': {
        if (isStockFrozen) {
          toggleStockFreeze();
          onNotify?.(
            'success',
            'Mode Gel de stock désactivé',
            'Les prochaines ventes déduiront de nouveau le stock physique en temps réel.'
          );
        }
        break;
      }
      case 'OPEN_PURCHASE_ORDER': {
        if (onOpenPurchaseOrder) {
          onOpenPurchaseOrder(act.articleId, act.brand);
        } else {
          onOpenStockIn(act.articleId);
        }
        break;
      }
      case 'OPEN_TRANSFER': {
        onOpenTransfer(act.articleId);
        break;
      }
      case 'NAVIGATE_REPLENISHMENT': {
        onNavigateToReplenishment ? onNavigateToReplenishment() : onOpenTransfer();
        break;
      }
      case 'NAVIGATE_CATALOG': {
        onNavigateToCatalog();
        break;
      }
      case 'NAVIGATE_CASH': {
        onNavigateToCash ? onNavigateToCash() : onNavigateToReports();
        break;
      }
      case 'NAVIGATE_NEW_SALE': {
        onNavigateToNewSale ? onNavigateToNewSale() : onNavigateToSalesHistory?.();
        break;
      }
      case 'NAVIGATE_CUSTOMERS': {
        onNavigateToCustomers ? onNavigateToCustomers() : onNavigateToReports();
        break;
      }
      case 'NAVIGATE_QUOTES': {
        onNavigateToQuotes ? onNavigateToQuotes() : onNavigateToReports();
        break;
      }
      case 'NAVIGATE_PURCHASE_ORDERS': {
        if (act.orderId && onNavigateToPurchaseOrder) {
          onNavigateToPurchaseOrder(act.orderId);
        } else if (onNavigateToPurchaseOrders) {
          onNavigateToPurchaseOrders();
        } else {
          onOpenPurchaseOrder?.();
        }
        break;
      }
      case 'NAVIGATE_INVENTORY': {
        onNavigateToInventory ? onNavigateToInventory() : onNavigateToReports();
        break;
      }
      case 'NAVIGATE_REPORTS': {
        onNavigateToReports();
        break;
      }
    }
  };

  // Scoped alerts & movements tables
  const activeArticles = useMemo(
    () => articles.filter((a) => a.status === 'active'),
    [articles]
  );

  const scopedAlerts = useMemo(
    () =>
      computeScopedAlerts(
        activeArticles,
        stocks,
        warehouses,
        effectiveWarehouseId,
        globalAlerts
      ),
    [activeArticles, stocks, warehouses, effectiveWarehouseId, globalAlerts]
  );

  const [alertSort, setAlertSort] = useState<{
    field: 'ref' | 'designation' | 'stock' | 'status';
    dir: 'asc' | 'desc';
  }>({ field: 'stock', dir: 'asc' });

  const [mvtSort, setMvtSort] = useState<{
    field: 'type' | 'ref' | 'quantity' | 'documentRef' | 'date';
    dir: 'asc' | 'desc';
  }>({ field: 'date', dir: 'desc' });

  const toggleAlertSort = (field: typeof alertSort.field) =>
    setAlertSort((prev) =>
      prev.field === field
        ? { field, dir: prev.dir === 'asc' ? 'desc' : 'asc' }
        : { field, dir: 'asc' }
    );

  const toggleMvtSort = (field: typeof mvtSort.field) =>
    setMvtSort((prev) =>
      prev.field === field
        ? { field, dir: prev.dir === 'asc' ? 'desc' : 'asc' }
        : { field, dir: field === 'date' || field === 'quantity' ? 'desc' : 'asc' }
    );

  const sortedAlerts = useMemo(() => {
    return [...scopedAlerts].sort((a, b) => {
      let cmp = 0;
      switch (alertSort.field) {
        case 'ref':
          cmp = (a.mainReference || '').localeCompare(b.mainReference || '', 'fr');
          break;
        case 'designation':
          cmp = (a.designation || '').localeCompare(b.designation || '', 'fr');
          break;
        case 'stock':
          cmp = a.currentStock - b.currentStock;
          break;
        case 'status':
          cmp = (a.alertType || '').localeCompare(b.alertType || '', 'fr');
          break;
      }
      return alertSort.dir === 'asc' ? cmp : -cmp;
    });
  }, [scopedAlerts, alertSort]);

  const {
    currentPage: alertPage,
    setCurrentPage: setAlertPage,
    pageSize: alertPageSize,
    setPageSize: setAlertPageSize,
    paginatedItems: paginatedAlerts,
  } = usePagination(sortedAlerts, 6);

  const sortedDashboardMovements = useMemo(() => {
    const filtered = effectiveWarehouseId
      ? movements.filter(
          (m) =>
            m.sourceWarehouseId === effectiveWarehouseId ||
            m.targetWarehouseId === effectiveWarehouseId
        )
      : movements;

    return [...filtered].sort((a, b) => {
      let cmp = 0;
      switch (mvtSort.field) {
        case 'type':
          cmp = (a.type || '').localeCompare(b.type || '', 'fr');
          break;
        case 'ref': {
          const rA = getArticleById(a.articleId)?.mainReference || '';
          const rB = getArticleById(b.articleId)?.mainReference || '';
          cmp = rA.localeCompare(rB, 'fr');
          break;
        }
        case 'quantity':
          cmp = (a.quantity || 0) - (b.quantity || 0);
          break;
        case 'documentRef':
          cmp = (a.documentRef || '').localeCompare(b.documentRef || '', 'fr');
          break;
        case 'date':
          cmp = new Date(a.date).getTime() - new Date(b.date).getTime();
          break;
      }
      return mvtSort.dir === 'asc' ? cmp : -cmp;
    });
  }, [movements, effectiveWarehouseId, mvtSort, getArticleById]);

  const {
    currentPage: mvtPage,
    setCurrentPage: setMvtPage,
    pageSize: mvtPageSize,
    setPageSize: setMvtPageSize,
    paginatedItems: paginatedDashboardMovements,
  } = usePagination(sortedDashboardMovements, 6);

  // Per-warehouse breakdown (interactive filter cards, AED strictly gated)
  const warehouseStats = useMemo(() => {
    return warehouses.map((wh) => {
      const whStocks = stocks.filter((s) => s.warehouseId === wh.id);
      let pieceCount = 0;
      let activeRefs = 0;
      let purchaseValue = 0;
      for (const s of whStocks) {
        const qty = Math.max(0, Number(s.quantity) || 0);
        if (qty <= 0) continue;
        const art = articles.find((a) => a.id === s.articleId && a.status === 'active');
        if (!art) continue;
        pieceCount += qty;
        activeRefs += 1;
        purchaseValue += qty * (Number(art.purchasePrice) || 0);
      }
      return {
        warehouse: wh,
        pieceCount,
        activeRefs,
        purchaseValue,
      };
    });
  }, [warehouses, stocks, articles]);

  // Helper to find another warehouse with stock for a given alert article
  const findDonorWarehouseForAlert = (articleId: string) => {
    const targetId = effectiveWarehouseId || boutiqueWarehouseId;
    let bestWhId: string | null = null;
    let bestQty = 0;
    for (const s of stocks) {
      if (s.articleId !== articleId || s.warehouseId === targetId) continue;
      const qty = Math.max(0, Number(s.quantity) || 0);
      if (qty > bestQty) {
        bestQty = qty;
        bestWhId = s.warehouseId;
      }
    }
    if (!bestWhId || !targetId) return null;
    const sourceWh = getWarehouseById(bestWhId);
    const targetWh = getWarehouseById(targetId);
    return {
      sourceWarehouseId: bestWhId,
      sourceWarehouseName: sourceWh?.name || bestWhId,
      targetWarehouseId: targetId,
      targetWarehouseName: targetWh?.name || targetId,
      availableQty: bestQty,
    };
  };

  return (
    <div className="space-y-6">
      {/* Clean Production Welcome Banner when database is empty */}
      {articles.length === 0 && (
        <div className="card p-6 sm:p-7 bg-white dark:bg-[#171717] border border-[#E0E0E0] dark:border-[#2E2E2E] flex flex-col md:flex-row md:items-center justify-between gap-5">
          <div className="space-y-2 max-w-xl">
            <div className="label text-[#7A5C00] dark:text-[#FFCD11]">
              Exploitation · Base prête
            </div>
            <h3 className="font-display text-3xl font-semibold text-[#111111] dark:text-[#F4F4F4] tracking-[-0.02em] leading-tight">
              Bienvenue dans votre espace {getCompanyDisplayName(companyInfo, 'dashboard', 'WKRLI')}
            </h3>
            <p className="text-xs text-[#595959] dark:text-[#A3A3A3] leading-relaxed">
              Votre base de données est vierge et prête à recevoir votre inventaire réel. Créez vos premières références manuellement ou importez votre catalogue Excel / CSV.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={onNavigateToCatalog}
              className="cta-btn px-5 py-2.5 bg-[#FFCD11] hover:bg-[#E5B700] text-[#111111] text-xs font-bold uppercase tracking-[0.05em] transition-all flex items-center gap-1.5 cursor-pointer"
            >
              <Boxes className="w-4 h-4 text-[#111111]" />
              <span>Ajouter une pièce</span>
            </button>
            {onNavigateToImport && (
              <button
                type="button"
                onClick={onNavigateToImport}
                className="px-4 py-2.5 bg-white dark:bg-[#1F1F1F] hover:border-[#FFCD11] hover:bg-[#FFF9DF] dark:hover:bg-[#2A2616] text-[#111111] dark:text-[#F4F4F4] text-xs font-semibold border border-[#E0E0E0] dark:border-[#333333] transition-colors flex items-center gap-1.5 cursor-pointer"
              >
                <FileSpreadsheet className="w-4 h-4 text-[#7A5C00] dark:text-[#FFCD11]" />
                <span>Importer Excel / CSV</span>
              </button>
            )}
          </div>
        </div>
      )}

      {/* Compact Context Bar: Role Scope & Active Warehouse Filter (hairline border, no thick left stripe) */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 sm:px-5 py-3 bg-white dark:bg-[#171717] border border-[#E0E0E0] dark:border-[#2E2E2E] text-xs">
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 min-w-0 text-[#595959] dark:text-[#A3A3A3]">
          <span className="font-mono uppercase tracking-[0.08em] text-[#111111] dark:text-[#F4F4F4] font-semibold">
            {ROLE_DISPLAY_LABEL[currentUser?.role || 'ADMIN'] || 'Pilotage'}
          </span>
          <span aria-hidden="true">·</span>
          <span className="inline-flex items-center gap-1.5">
            <Building2 className="w-3.5 h-3.5 text-[#7A5C00] dark:text-[#FFCD11] shrink-0" />
            <span>
              Périmètre :{' '}
              <strong className="text-[#111111] dark:text-[#F4F4F4] font-semibold">
                {effectiveWhObj
                  ? `${effectiveWhObj.name} (${effectiveWhObj.code})`
                  : `Tous les magasins (${warehouses.length})`}
              </strong>
            </span>
          </span>
          {isStockFrozen && (
            <>
              <span aria-hidden="true">·</span>
              <span className="font-mono font-bold uppercase tracking-[0.06em] text-rose-600 dark:text-rose-400">
                Mode Gel de stock actif
              </span>
            </>
          )}
        </div>

        {selectedWarehouseId && (
          <button
            type="button"
            onClick={() => setSelectedWarehouseId(null)}
            className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-mono font-semibold text-[#111111] dark:text-[#F4F4F4] bg-[#F4F4F4] dark:bg-[#242424] hover:bg-[#FFF9DF] dark:hover:bg-[#2A2616] border border-[#E0E0E0] dark:border-[#333333] transition-colors cursor-pointer"
          >
            <X className="w-3 h-3" />
            <span>Afficher tous les magasins</span>
          </button>
        )}
      </div>

      {/* Role-Adapted 4-Card KPI Strip */}
      {isMagasinierView ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5 sm:gap-5">
          {/* Magasinier KPI 1: Stock du dépôt */}
          <button
            type="button"
            onClick={onNavigateToCatalog}
            className="stat-card text-left cursor-pointer hover:border-[#FFCD11] transition-colors"
          >
            <div className="label">Stock physique</div>
            <div className="mt-3 flex items-baseline gap-2">
              <div className="stat-val tabular-nums">
                {kpis.totalPiecesInStock.toLocaleString('fr-FR')}
              </div>
              <span className="meta uppercase">PIÈCES</span>
            </div>
            <div className="mt-4 pt-3 border-t border-[#E0E0E0] dark:border-[#2E2E2E] flex items-center justify-between text-xs">
              <span className="text-[#595959] dark:text-[#A3A3A3]">Références en stock</span>
              <span className="font-mono font-bold text-[#7A5C00] dark:text-[#FFCD11] tabular-nums">
                {kpis.activeReferencesCount}
              </span>
            </div>
          </button>

          {/* Magasinier KPI 2: Ruptures critiques */}
          <button
            type="button"
            onClick={onNavigateToReports}
            className="stat-card text-left cursor-pointer hover:border-[#FFCD11] transition-colors"
          >
            <div className="label text-rose-600 dark:text-rose-400">Ruptures</div>
            <div className="mt-3 flex items-baseline gap-2">
              <div className="stat-val text-rose-600 dark:text-rose-400 tabular-nums">
                {kpis.rupturesCount}
              </div>
              <span className="meta text-rose-600/80 dark:text-rose-400/80">RÉF.</span>
            </div>
            <div className="mt-4 pt-3 border-t border-[#E0E0E0] dark:border-[#2E2E2E] flex items-center justify-between text-xs">
              <span className="text-[#595959] dark:text-[#A3A3A3]">Sous seuil minimal</span>
              <span className="font-mono font-bold text-[#7A5C00] dark:text-[#FFCD11] tabular-nums">
                {kpis.lowStockCount} réf.
              </span>
            </div>
          </button>

          {/* Magasinier KPI 3: File Réappro. Boutique */}
          <button
            type="button"
            onClick={() =>
              onNavigateToReplenishment ? onNavigateToReplenishment() : onOpenTransfer()
            }
            className="stat-card text-left cursor-pointer hover:border-[#FFCD11] transition-colors"
          >
            <div className="label">Réappro. Boutique</div>
            <div className="mt-3 flex items-baseline gap-2">
              <div className="stat-val tabular-nums">{kpis.pendingReplenishmentCount}</div>
              <span className="meta uppercase">EN FILE</span>
            </div>
            <div className="mt-4 pt-3 border-t border-[#E0E0E0] dark:border-[#2E2E2E] flex items-center justify-between text-xs">
              <span className="text-[#595959] dark:text-[#A3A3A3]">Transferts à valider</span>
              <span className="font-mono font-bold text-[#7A5C00] dark:text-[#FFCD11]">
                Ouvrir file →
              </span>
            </div>
          </button>

          {/* Magasinier KPI 4: Mouvements du jour & Inventaires */}
          <button
            type="button"
            onClick={
              kpis.openInventoriesCount > 0 && onNavigateToInventory
                ? onNavigateToInventory
                : onNavigateToMovements
            }
            className="stat-card text-left cursor-pointer hover:border-[#FFCD11] transition-colors"
          >
            <div className="label">Flux du jour</div>
            <div className="mt-3 flex items-baseline gap-2">
              <div className="stat-val tabular-nums">{kpis.todayMovementsCount}</div>
              <span className="meta uppercase">MVT.</span>
            </div>
            <div className="mt-4 pt-3 border-t border-[#E0E0E0] dark:border-[#2E2E2E] flex items-center justify-between text-xs">
              <span className="text-[#595959] dark:text-[#A3A3A3]">Inventaires ouverts</span>
              <span className="font-mono font-bold text-[#111111] dark:text-[#F4F4F4] tabular-nums">
                {kpis.openInventoriesCount}
              </span>
            </div>
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5 sm:gap-5">
          {/* Leadership KPI 1: Activité du jour */}
          <button
            type="button"
            onClick={() =>
              onNavigateToSalesHistory
                ? onNavigateToSalesHistory()
                : onNavigateToCash?.()
            }
            className="stat-card text-left cursor-pointer hover:border-[#FFCD11] transition-colors"
          >
            <div className="label">Ventes du jour</div>
            <div className="mt-3">
              <div className="stat-val text-2xl sm:text-[1.65rem] tabular-nums truncate">
                {formatFCFA(kpis.todayNetSalesAmount)}
              </div>
              <div className="meta mt-1 font-mono tabular-nums">
                {kpis.todaySalesCount} vente{kpis.todaySalesCount > 1 ? 's' : ''} ·{' '}
                {kpis.activeCashSession ? 'Caisse ouverte' : 'Caisse fermée'}
              </div>
            </div>
            <div className="mt-3 pt-3 border-t border-[#E0E0E0] dark:border-[#2E2E2E] flex items-center justify-between text-xs">
              <span className="text-[#595959] dark:text-[#A3A3A3]">Encaissé ce jour</span>
              <span className="font-mono font-bold text-emerald-700 dark:text-emerald-400 tabular-nums">
                {formatFCFA(kpis.todayCollectionsAmount)}
              </span>
            </div>
          </button>

          {/* Leadership KPI 2: Stock & Valorisation (AED strictly gated) */}
          <button
            type="button"
            onClick={onNavigateToCatalog}
            className="stat-card text-left cursor-pointer hover:border-[#FFCD11] transition-colors"
          >
            <div className="label">
              {currentPermissions.canViewPurchasePrices
                ? 'Stock & Valeur achat'
                : 'Stock & Valeur vente'}
            </div>
            <div className="mt-3">
              <div className="stat-val text-2xl sm:text-[1.65rem] tabular-nums truncate">
                {currentPermissions.canViewPurchasePrices
                  ? formatAED(kpis.stockPurchaseValueAed)
                  : formatFCFA(kpis.stockSaleValueFcfa)}
              </div>
              <div className="meta mt-1 font-mono tabular-nums">
                {kpis.totalPiecesInStock.toLocaleString('fr-FR')} pièces ·{' '}
                {kpis.activeReferencesCount} réf.
              </div>
            </div>
            <div className="mt-3 pt-3 border-t border-[#E0E0E0] dark:border-[#2E2E2E] flex items-center justify-between text-xs">
              <span className="text-[#595959] dark:text-[#A3A3A3]">
                {currentPermissions.canViewPurchasePrices
                  ? 'Valeur vente estimée'
                  : 'Catalogue actif'}
              </span>
              <span className="font-mono font-bold text-emerald-700 dark:text-emerald-400 tabular-nums">
                {currentPermissions.canViewPurchasePrices
                  ? formatFCFA(kpis.stockSaleValueFcfa)
                  : `${kpis.activeReferencesCount} réf.`}
              </span>
            </div>
          </button>

          {/* Leadership KPI 3: Créances & Devis */}
          <button
            type="button"
            onClick={() =>
              onNavigateToCustomers ? onNavigateToCustomers() : onNavigateToQuotes?.()
            }
            className="stat-card text-left cursor-pointer hover:border-[#FFCD11] transition-colors"
          >
            <div className="label">Créances clients</div>
            <div className="mt-3">
              <div className="stat-val text-2xl sm:text-[1.65rem] tabular-nums truncate">
                {formatFCFA(kpis.totalReceivablesFcfa)}
              </div>
              <div className="meta mt-1 font-mono tabular-nums">
                {kpis.debtorsCount} compte{kpis.debtorsCount > 1 ? 's' : ''} débiteur
                {kpis.debtorsCount > 1 ? 's' : ''}
              </div>
            </div>
            <div className="mt-3 pt-3 border-t border-[#E0E0E0] dark:border-[#2E2E2E] flex items-center justify-between text-xs">
              <span className="text-[#595959] dark:text-[#A3A3A3]">Devis ouverts</span>
              <span className="font-mono font-bold text-[#7A5C00] dark:text-[#FFCD11] tabular-nums">
                {kpis.openQuotesCount}
              </span>
            </div>
          </button>

          {/* Leadership KPI 4: Alertes Stock */}
          <button
            type="button"
            onClick={onNavigateToReports}
            className="stat-card text-left cursor-pointer hover:border-[#FFCD11] transition-colors"
          >
            <div
              className={`label ${
                kpis.rupturesCount > 0 ? 'text-rose-600 dark:text-rose-400' : ''
              }`}
            >
              Alertes stock
            </div>
            <div className="mt-3 flex items-baseline gap-2">
              <div
                className={`stat-val tabular-nums ${
                  kpis.rupturesCount > 0 ? 'text-rose-600 dark:text-rose-400' : ''
                }`}
              >
                {kpis.rupturesCount}
              </div>
              <span className="meta uppercase">
                RUPTURE{kpis.rupturesCount > 1 ? 'S' : ''}
              </span>
            </div>
            <div className="mt-4 pt-3 border-t border-[#E0E0E0] dark:border-[#2E2E2E] flex items-center justify-between text-xs">
              <span className="text-[#595959] dark:text-[#A3A3A3]">Sous seuil minimal</span>
              <span className="font-mono font-bold text-[#7A5C00] dark:text-[#FFCD11] tabular-nums">
                {kpis.lowStockCount} réf.
              </span>
            </div>
          </button>
        </div>
      )}

      {/* INTERACTIVE CENTRE DE BONNES PRATIQUES (Focal Anchor) */}
      {articles.length > 0 && (
        <section className="card bg-white dark:bg-[#171717] border border-[#E0E0E0] dark:border-[#2E2E2E] p-5 sm:p-6">
          <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 pb-5 border-b border-[#E0E0E0] dark:border-[#2E2E2E]">
            <div>
              <div className="label text-[#7A5C00] dark:text-[#FFCD11]">
                Pilotage & Bonnes Pratiques
              </div>
              <h2 className="font-display text-2xl sm:text-[1.85rem] font-semibold text-[#111111] dark:text-[#F4F4F4] tracking-[-0.02em] leading-tight mt-0.5">
                Actions recommandées
              </h2>
              <p className="text-xs text-[#595959] dark:text-[#A3A3A3] mt-1 font-mono tabular-nums">
                {activeRecommendations.length === 0 ? (
                  <span className="text-emerald-700 dark:text-emerald-400 font-semibold">
                    Aucune anomalie active détectée sur ce périmètre
                  </span>
                ) : (
                  <>
                    <span
                      className={
                        priorityCounts.critical > 0
                          ? 'text-rose-600 dark:text-rose-400 font-bold'
                          : ''
                      }
                    >
                      {priorityCounts.critical} critique{priorityCounts.critical > 1 ? 's' : ''}
                    </span>
                    {' · '}
                    <span
                      className={
                        priorityCounts.warning > 0
                          ? 'text-[#7A5C00] dark:text-[#FFCD11] font-semibold'
                          : ''
                      }
                    >
                      {priorityCounts.warning} à traiter
                    </span>
                    {' · '}
                    <span>
                      {priorityCounts.optimization} optimisation
                      {priorityCounts.optimization > 1 ? 's' : ''}
                    </span>
                  </>
                )}
              </p>
            </div>

            {/* Segmented Domain Filter Tabs */}
            <div
              className="flex flex-wrap items-center gap-1.5"
              role="tablist"
              aria-label="Filtrer les recommandations par domaine"
            >
              {(
                [
                  { id: 'ALL', label: 'Tout', count: activeRecommendations.length },
                  { id: 'STOCK', label: DOMAIN_LABELS.STOCK, count: domainCounts.STOCK },
                  { id: 'CATALOG', label: DOMAIN_LABELS.CATALOG, count: domainCounts.CATALOG },
                  { id: 'FINANCE', label: DOMAIN_LABELS.FINANCE, count: domainCounts.FINANCE },
                  {
                    id: 'PROCUREMENT',
                    label: DOMAIN_LABELS.PROCUREMENT,
                    count: domainCounts.PROCUREMENT,
                  },
                ] as Array<{ id: AdvisorTabFilter; label: string; count: number }>
              ).map((tab) => {
                const isSelected = activeTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={isSelected}
                    onClick={() => {
                      setActiveTab(tab.id);
                      setShowAllRecommendations(false);
                    }}
                    className={`px-3 py-1.5 text-xs font-medium border transition-colors cursor-pointer inline-flex items-center gap-1.5 ${
                      isSelected
                        ? 'bg-[#111111] dark:bg-[#FFCD11] text-white dark:text-[#111111] border-[#111111] dark:border-[#FFCD11] font-semibold'
                        : 'bg-white dark:bg-[#1E1E1E] text-[#595959] dark:text-[#A3A3A3] border-[#E0E0E0] dark:border-[#333333] hover:text-[#111111] dark:hover:text-[#F4F4F4] hover:border-[#BDBDBD]'
                    }`}
                  >
                    <span>{tab.label}</span>
                    <span
                      className={`font-mono text-[11px] tabular-nums ${
                        isSelected
                          ? 'text-[#FFCD11] dark:text-[#111111]'
                          : 'text-[#8C8C8C] dark:text-[#737373]'
                      }`}
                    >
                      {tab.count}
                    </span>
                  </button>
                );
              })}

              {snoozedRecommendations.length > 0 && (
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTab === 'SNOOZED'}
                  onClick={() => {
                    setActiveTab('SNOOZED');
                    setShowAllRecommendations(false);
                  }}
                  className={`px-3 py-1.5 text-xs font-medium border transition-colors cursor-pointer inline-flex items-center gap-1.5 ${
                    activeTab === 'SNOOZED'
                      ? 'bg-[#111111] dark:bg-[#FFCD11] text-white dark:text-[#111111] border-[#111111] dark:border-[#FFCD11] font-semibold'
                      : 'bg-[#F4F4F4] dark:bg-[#242424] text-[#595959] dark:text-[#A3A3A3] border-[#E0E0E0] dark:border-[#333333] hover:text-[#111111] dark:hover:text-[#F4F4F4]'
                  }`}
                >
                  <Clock className="w-3 h-3" />
                  <span>Reportées</span>
                  <span className="font-mono text-[11px] tabular-nums">
                    {snoozedRecommendations.length}
                  </span>
                </button>
              )}
            </div>
          </div>

          {/* Recommendations List */}
          {visibleRecommendations.length === 0 ? (
            <div className="py-10 px-4 text-center">
              <CheckCircle2 className="w-7 h-7 text-emerald-700 dark:text-emerald-400 mx-auto mb-2.5" />
              <p className="text-sm font-semibold text-[#111111] dark:text-[#F4F4F4]">
                {activeTab === 'ALL'
                  ? 'Toutes les bonnes pratiques sont au vert sur ce périmètre.'
                  : `Aucune recommandation active dans « ${
                      activeTab === 'SNOOZED' ? 'Reportées' : DOMAIN_LABELS[activeTab]
                    } ».`}
              </p>
              <p className="text-xs text-[#595959] dark:text-[#A3A3A3] mt-1">
                Stock, qualité catalogue, caisse, créances et commandes sont contrôlés en temps réel.
              </p>
              {activeTab === 'ALL' && snoozedRecommendations.length > 0 && (
                <button
                  type="button"
                  onClick={() => setActiveTab('SNOOZED')}
                  className="mt-3 text-xs font-mono font-bold text-[#7A5C00] dark:text-[#FFCD11] hover:underline cursor-pointer bg-transparent border-0"
                >
                  Voir les {snoozedRecommendations.length} recommandation
                  {snoozedRecommendations.length > 1 ? 's' : ''} reportée
                  {snoozedRecommendations.length > 1 ? 's' : ''}
                </button>
              )}
            </div>
          ) : (
            <div className="divide-y divide-[#E0E0E0] dark:divide-[#2E2E2E]">
              {visibleRecommendations.map((rec) => {
                const isExpanded = Boolean(expandedRecIds[rec.id]);
                const snoozeEntry = snoozeMap[rec.id];
                const isViewingSnoozed = activeTab === 'SNOOZED';

                const priorityTextClass =
                  rec.priority === 'CRITICAL'
                    ? 'text-rose-600 dark:text-rose-400'
                    : rec.priority === 'WARNING'
                    ? 'text-[#7A5C00] dark:text-[#FFCD11]'
                    : 'text-[#595959] dark:text-[#A3A3A3]';

                return (
                  <div key={rec.id} className="py-4 first:pt-4 last:pb-1">
                    <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4">
                      {/* Left: Priority, Domain, Impact, Title, Rationale & Tip */}
                      <div className="min-w-0 flex-1 space-y-1.5">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] font-mono">
                          <span
                            className={`font-bold uppercase tracking-[0.08em] ${priorityTextClass}`}
                          >
                            {PRIORITY_LABELS[rec.priority]}
                          </span>
                          <span className="text-[#BDBDBD] dark:text-[#555555]" aria-hidden="true">
                            ·
                          </span>
                          <span className="uppercase tracking-[0.06em] text-[#595959] dark:text-[#A3A3A3]">
                            {DOMAIN_LABELS[rec.domain]}
                          </span>
                          <span className="text-[#BDBDBD] dark:text-[#555555]" aria-hidden="true">
                            ·
                          </span>
                          <span className="font-semibold text-[#111111] dark:text-[#F4F4F4] tabular-nums">
                            {rec.impactMetric}
                          </span>
                          {isViewingSnoozed && snoozeEntry && (
                            <>
                              <span
                                className="text-[#BDBDBD] dark:text-[#555555]"
                                aria-hidden="true"
                              >
                                ·
                              </span>
                              <span className="text-[#7A5C00] dark:text-[#FFCD11]">
                                Reportée ({formatRemainingSnooze(snoozeEntry.untilIso)})
                              </span>
                            </>
                          )}
                        </div>

                        <h3 className="text-sm sm:text-[15px] font-semibold text-[#111111] dark:text-[#F4F4F4] leading-snug">
                          {rec.title}
                        </h3>

                        <p className="text-xs text-[#595959] dark:text-[#A3A3A3] leading-relaxed">
                          {rec.summary}{' '}
                          <span className="text-[#111111] dark:text-[#E5E5E5]">
                            {rec.bestPracticeTip}
                          </span>
                        </p>
                      </div>

                      {/* Right: 1-Click Primary Action + Detail Toggle + Reporter */}
                      <div className="flex flex-wrap items-center gap-2 shrink-0 lg:pt-1">
                        <button
                          type="button"
                          onClick={() => handleExecuteRecommendation(rec)}
                          className={`px-3.5 py-2 text-xs font-bold transition-colors inline-flex items-center gap-1.5 cursor-pointer ${
                            rec.priority === 'CRITICAL'
                              ? 'cta-btn bg-[#FFCD11] hover:bg-[#E5B700] text-[#111111]'
                              : 'bg-[#111111] dark:bg-[#F4F4F4] hover:bg-[#2B2B2B] dark:hover:bg-[#E0E0E0] text-white dark:text-[#111111]'
                          }`}
                        >
                          {rec.primaryAction.type === 'REPAIR_STOCK_INTEGRITY' ? (
                            <Wrench className="w-3.5 h-3.5 shrink-0" />
                          ) : rec.primaryAction.type === 'UNFREEZE_STOCK' ? (
                            <Unlock className="w-3.5 h-3.5 shrink-0" />
                          ) : rec.primaryAction.type === 'QUEUE_BOUTIQUE_REBALANCING' ? (
                            <ArrowLeftRight className="w-3.5 h-3.5 shrink-0" />
                          ) : (
                            <ArrowRight className="w-3.5 h-3.5 shrink-0" />
                          )}
                          <span>{rec.primaryAction.label}</span>
                        </button>

                        {rec.affectedItems.length > 0 && (
                          <button
                            type="button"
                            onClick={() =>
                              setExpandedRecIds((prev) => ({
                                ...prev,
                                [rec.id]: !prev[rec.id],
                              }))
                            }
                            className="px-3 py-2 text-xs font-medium text-[#111111] dark:text-[#F4F4F4] bg-white dark:bg-[#1E1E1E] hover:bg-[#F4F4F4] dark:hover:bg-[#282828] border border-[#E0E0E0] dark:border-[#333333] inline-flex items-center gap-1 cursor-pointer transition-colors"
                          >
                            <span className="font-mono tabular-nums">
                              Détail ({rec.affectedCount})
                            </span>
                            {isExpanded ? (
                              <ChevronUp className="w-3.5 h-3.5" />
                            ) : (
                              <ChevronDown className="w-3.5 h-3.5" />
                            )}
                          </button>
                        )}

                        {isViewingSnoozed ? (
                          <button
                            type="button"
                            onClick={() => handleUnsnooze(rec.id)}
                            className="px-3 py-2 text-xs font-medium text-[#7A5C00] dark:text-[#FFCD11] bg-white dark:bg-[#1E1E1E] hover:bg-[#FFF9DF] dark:hover:bg-[#2A2616] border border-[#E0E0E0] dark:border-[#333333] inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                          >
                            <RotateCcw className="w-3.5 h-3.5" />
                            <span>Rétablir</span>
                          </button>
                        ) : (
                          <div className="relative" onClick={(e) => e.stopPropagation()}>
                            <button
                              type="button"
                              onClick={() =>
                                setOpenSnoozeMenuId((prev) => (prev === rec.id ? null : rec.id))
                              }
                              className="px-2.5 py-2 text-xs font-medium text-[#595959] dark:text-[#A3A3A3] hover:text-[#111111] dark:hover:text-[#F4F4F4] bg-white dark:bg-[#1E1E1E] hover:bg-[#F4F4F4] dark:hover:bg-[#282828] border border-[#E0E0E0] dark:border-[#333333] inline-flex items-center gap-1 cursor-pointer transition-colors"
                              aria-expanded={openSnoozeMenuId === rec.id}
                              aria-haspopup="menu"
                            >
                              <Clock className="w-3.5 h-3.5" />
                              <span>Reporter</span>
                            </button>

                            {openSnoozeMenuId === rec.id && (
                              <div
                                role="menu"
                                className="absolute right-0 mt-1.5 w-44 bg-white dark:bg-[#1E1E1E] border border-[#E0E0E0] dark:border-[#333333] shadow-lg z-20 py-1"
                              >
                                <button
                                  type="button"
                                  role="menuitem"
                                  onClick={() => handleSnooze(rec, 24)}
                                  className="w-full text-left px-3 py-2 text-xs text-[#111111] dark:text-[#F4F4F4] hover:bg-[#FFF9DF] dark:hover:bg-[#2A2616] cursor-pointer flex items-center justify-between"
                                >
                                  <span>Reporter 24 heures</span>
                                  <span className="font-mono text-[10px] text-[#595959] dark:text-[#A3A3A3]">
                                    24 h
                                  </span>
                                </button>
                                <button
                                  type="button"
                                  role="menuitem"
                                  onClick={() => handleSnooze(rec, 24 * 7)}
                                  className="w-full text-left px-3 py-2 text-xs text-[#111111] dark:text-[#F4F4F4] hover:bg-[#FFF9DF] dark:hover:bg-[#2A2616] cursor-pointer flex items-center justify-between"
                                >
                                  <span>Reporter 7 jours</span>
                                  <span className="font-mono text-[10px] text-[#595959] dark:text-[#A3A3A3]">
                                    7 j
                                  </span>
                                </button>
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    </div>

                    {/* Expandable Inline Detail Drawer */}
                    {isExpanded && rec.affectedItems.length > 0 && (
                      <div className="mt-3 pt-3 border-t border-dashed border-[#E0E0E0] dark:border-[#2E2E2E]">
                        <div className="overflow-x-auto">
                          <table className="w-full text-xs">
                            <thead>
                              <tr className="text-left text-[10px] font-mono uppercase tracking-[0.08em] text-[#595959] dark:text-[#A3A3A3] border-b border-[#E0E0E0] dark:border-[#2E2E2E]">
                                <th className="py-1.5 pr-3">Réf. / Code</th>
                                <th className="py-1.5 pr-3">Élément</th>
                                <th className="py-1.5 pr-3">Constat</th>
                                <th className="py-1.5 text-right">Action</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-[#F0F0F0] dark:divide-[#262626]">
                              {rec.affectedItems.map((item) => (
                                <tr
                                  key={item.id}
                                  className="hover:bg-[#FFFDF2] dark:hover:bg-[#222015]"
                                >
                                  <td className="py-2 pr-3 font-mono font-semibold text-[#111111] dark:text-[#F4F4F4] whitespace-nowrap">
                                    {item.reference}
                                  </td>
                                  <td className="py-2 pr-3 text-[#111111] dark:text-[#E5E5E5] max-w-[220px] truncate">
                                    {item.label}
                                  </td>
                                  <td className="py-2 pr-3 text-[#595959] dark:text-[#A3A3A3] font-mono text-[11px] tabular-nums">
                                    {item.detail}
                                  </td>
                                  <td className="py-2 text-right whitespace-nowrap">
                                    {item.transferPrefill ? (
                                      <button
                                        type="button"
                                        onClick={() =>
                                          onOpenTransfer(item.articleId, item.transferPrefill)
                                        }
                                        className="text-[11px] font-mono font-bold text-[#7A5C00] dark:text-[#FFCD11] hover:underline bg-transparent border-0 cursor-pointer"
                                      >
                                        Transférer →
                                      </button>
                                    ) : item.orderId && onNavigateToPurchaseOrder ? (
                                      <button
                                        type="button"
                                        onClick={() => onNavigateToPurchaseOrder(item.orderId!)}
                                        className="text-[11px] font-mono font-bold text-[#7A5C00] dark:text-[#FFCD11] hover:underline bg-transparent border-0 cursor-pointer"
                                      >
                                        Ouvrir →
                                      </button>
                                    ) : rec.id === 'stock_fast_mover_shortage' &&
                                      item.articleId &&
                                      onOpenPurchaseOrder ? (
                                      <button
                                        type="button"
                                        onClick={() =>
                                          onOpenPurchaseOrder(item.articleId, item.brand)
                                        }
                                        className="text-[11px] font-mono font-bold text-[#7A5C00] dark:text-[#FFCD11] hover:underline bg-transparent border-0 cursor-pointer"
                                      >
                                        Commander →
                                      </button>
                                    ) : (
                                      <button
                                        type="button"
                                        onClick={() => handleExecuteRecommendation(rec)}
                                        className="text-[11px] font-mono font-bold text-[#595959] dark:text-[#A3A3A3] hover:text-[#111111] dark:hover:text-[#F4F4F4] hover:underline bg-transparent border-0 cursor-pointer"
                                      >
                                        Traiter →
                                      </button>
                                    )}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                        {rec.affectedCount > rec.affectedItems.length && (
                          <div className="mt-2 text-[11px] font-mono text-[#595959] dark:text-[#A3A3A3]">
                            Affichage des {rec.affectedItems.length} premiers éléments sur{' '}
                            {rec.affectedCount}.
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {totalTabCount > 6 && (
            <div className="mt-4 pt-3 border-t border-[#E0E0E0] dark:border-[#2E2E2E] flex justify-center">
              <button
                type="button"
                onClick={() => setShowAllRecommendations((prev) => !prev)}
                className="text-xs font-mono font-bold text-[#7A5C00] dark:text-[#FFCD11] hover:underline bg-transparent border-0 cursor-pointer"
              >
                {showAllRecommendations
                  ? 'Réduire la liste'
                  : `Afficher les ${totalTabCount - 6} autres recommandations`}
              </button>
            </div>
          )}
        </section>
      )}

      {/* Clickable Multi-Site Warehouses Grid */}
      <div className="card bg-white dark:bg-[#171717] border border-[#E0E0E0] dark:border-[#2E2E2E] p-5 sm:p-6">
        <div className="flex flex-wrap items-baseline justify-between gap-2 mb-5">
          <div>
            <div className="label">Logistique Multi-Sites</div>
            <h3 className="font-display text-2xl sm:text-[1.75rem] font-semibold text-[#111111] dark:text-[#F4F4F4] tracking-[-0.02em] leading-tight mt-0.5">
              Répartition du stock par magasin
            </h3>
          </div>
          <span className="text-xs text-[#595959] dark:text-[#A3A3A3]">
            Cliquez sur un magasin pour filtrer le tableau de bord
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 sm:gap-5">
          {warehouseStats.map((item) => {
            const isSelected = effectiveWarehouseId === item.warehouse.id;
            return (
              <button
                key={item.warehouse.id}
                type="button"
                onClick={() =>
                  setSelectedWarehouseId(
                    selectedWarehouseId === item.warehouse.id ? null : item.warehouse.id
                  )
                }
                className={`text-left p-4 sm:p-5 border transition-colors cursor-pointer ${
                  isSelected
                    ? 'border-[#FFCD11] bg-[#FFF9DF] dark:bg-[#2A2616]'
                    : 'border-[#E0E0E0] dark:border-[#2E2E2E] bg-[#F4F4F4]/60 dark:bg-[#1D1D1D] hover:border-[#BDBDBD] dark:hover:border-[#444444]'
                }`}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <span className="text-xs font-mono font-bold text-[#7A5C00] dark:text-[#FFCD11]">
                      {item.warehouse.code}
                      {isSelected ? ' · FILTRE ACTIF' : ''}
                    </span>
                    <h4 className="text-sm font-semibold text-[#111111] dark:text-[#F4F4F4] mt-0.5 truncate">
                      {item.warehouse.name}
                    </h4>
                    <p className="meta mt-0.5 truncate">{item.warehouse.location}</p>
                  </div>
                  <div className="p-2 bg-white dark:bg-[#171717] border border-[#E0E0E0] dark:border-[#333333] text-[#111111] dark:text-[#F4F4F4] shrink-0">
                    <Building2 className="w-4 h-4" />
                  </div>
                </div>

                <div className="mt-4 pt-3 border-t border-[#E0E0E0] dark:border-[#2E2E2E] flex items-center justify-between">
                  <div>
                    <span className="label block">Pièces en stock</span>
                    <span className="text-lg font-bold font-mono text-[#111111] dark:text-[#F4F4F4] tabular-nums">
                      {item.pieceCount.toLocaleString('fr-FR')}
                    </span>
                  </div>
                  <div className="text-right">
                    {currentPermissions.canViewPurchasePrices ? (
                      <>
                        <span className="label block">Valeur d’achat</span>
                        <span className="text-sm font-bold font-mono text-[#7A5C00] dark:text-[#FFCD11] tabular-nums">
                          {formatAED(item.purchaseValue)}
                        </span>
                      </>
                    ) : (
                      <>
                        <span className="label block">Réf. disponibles</span>
                        <span className="text-sm font-bold font-mono text-[#7A5C00] dark:text-[#FFCD11] tabular-nums">
                          {item.activeRefs} réf.
                        </span>
                      </>
                    )}
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* 2-Column Split: Urgent Replenishment & Recent Movements */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Left: RÉAPPROVISIONNEMENT URGENT */}
        <div className="card bg-white dark:bg-[#171717] border border-[#E0E0E0] dark:border-[#2E2E2E] p-4 sm:p-6 flex flex-col">
          <div className="flex flex-wrap items-baseline justify-between gap-2 sm:gap-3 mb-4 sm:mb-5">
            <div className="min-w-0">
              <div className="label text-[#7A5C00] dark:text-[#FFCD11]">Priorité critique</div>
              <h2 className="font-display text-xl sm:text-[1.75rem] font-semibold text-[#111111] dark:text-[#F4F4F4] tracking-[-0.02em] leading-tight mt-0.5">
                Réapprovisionnement urgent
              </h2>
            </div>
            <button
              type="button"
              onClick={onNavigateToReports}
              className="text-xs font-mono font-bold text-[#7A5C00] dark:text-[#FFCD11] hover:underline border-0! bg-transparent! p-0! cursor-pointer shrink-0"
            >
              Voir tout ({scopedAlerts.length})
            </button>
          </div>

          <div className="flex-1 w-full min-w-0">
            {sortedAlerts.length === 0 ? (
              <div className="text-center py-10 text-[#595959] dark:text-[#A3A3A3] text-sm">
                Tous les niveaux de stock sont conformes aux seuils minimaux.
              </div>
            ) : (
              <>
                <div className="w-full overflow-x-auto">
                  <table className="data-table w-full table-fixed text-xs">
                    <thead>
                      <tr>
                        <SortableTh
                          label="Réf."
                          active={alertSort.field === 'ref'}
                          direction={alertSort.dir}
                          onClick={() => toggleAlertSort('ref')}
                          className="w-[23%]"
                        />
                        <SortableTh
                          label="Désignation"
                          active={alertSort.field === 'designation'}
                          direction={alertSort.dir}
                          onClick={() => toggleAlertSort('designation')}
                          className="w-[31%]"
                        />
                        <SortableTh
                          label="Dispo."
                          active={alertSort.field === 'stock'}
                          direction={alertSort.dir}
                          onClick={() => toggleAlertSort('stock')}
                          align="right"
                          className="w-[16%]"
                        />
                        <SortableTh
                          label="Statut"
                          active={alertSort.field === 'status'}
                          direction={alertSort.dir}
                          onClick={() => toggleAlertSort('status')}
                          align="center"
                          className="w-[18%]"
                        />
                        <th className="text-right py-2.5 px-2 w-12">Opt.</th>
                      </tr>
                    </thead>
                    <tbody>
                      {paginatedAlerts.map((alert) => {
                        const linkedOrder = getActiveOrderForArticle(alert.articleId);
                        const donor = findDonorWarehouseForAlert(alert.articleId);
                        return (
                          <tr
                            key={alert.articleId}
                            className="hover:bg-[#FFFDF2] dark:hover:bg-[#222015]"
                          >
                            <td className="ref truncate" title={alert.mainReference}>
                              <span className="block truncate">{alert.mainReference}</span>
                              <span className="block meta font-normal truncate">
                                {alert.brand}
                              </span>
                            </td>
                            <td
                              className="text-[#111111] dark:text-[#F4F4F4] font-medium truncate"
                              title={alert.designation}
                            >
                              {alert.designation}
                            </td>
                            <td className="text-right mono font-bold text-[#111111] dark:text-[#F4F4F4] tabular-nums whitespace-nowrap">
                              {alert.currentStock}{' '}
                              <span className="meta font-normal">/{alert.minThreshold}</span>
                            </td>
                            <td className="text-center">
                              <div className="flex flex-col items-center gap-1">
                                <span
                                  className={`font-mono font-bold text-[10px] uppercase tracking-wider ${
                                    alert.alertType === 'RUPTURE'
                                      ? 'text-rose-600 dark:text-rose-400'
                                      : 'text-[#7A5C00] dark:text-[#FFCD11]'
                                  }`}
                                >
                                  {alert.alertType === 'RUPTURE' ? 'RUPTURE' : 'BAS'}
                                </span>
                                {linkedOrder && (
                                  <OrderStatusBadge
                                    order={linkedOrder}
                                    onNavigate={onNavigateToPurchaseOrder}
                                    compact
                                  />
                                )}
                              </div>
                            </td>
                            <td className="text-right whitespace-nowrap">
                              <RowActionsMenu
                                actions={[
                                  {
                                    label: donor
                                      ? `Transférer depuis ${donor.sourceWarehouseName} (${donor.availableQty})`
                                      : 'Transférer depuis un dépôt',
                                    icon: <ArrowLeftRight className="w-3.5 h-3.5" />,
                                    tone: 'default',
                                    hidden:
                                      !donor || !currentPermissions.canManageStockMovements,
                                    onClick: () =>
                                      donor &&
                                      onOpenTransfer(alert.articleId, {
                                        sourceWarehouseId: donor.sourceWarehouseId,
                                        targetWarehouseId: donor.targetWarehouseId,
                                        reason: `Rééquilibrage urgent vers ${donor.targetWarehouseName}`,
                                        items: [
                                          {
                                            articleId: alert.articleId,
                                            quantity: Math.min(
                                              Math.max(1, alert.deficit || 1),
                                              donor.availableQty
                                            ),
                                          },
                                        ],
                                      }),
                                  },
                                  {
                                    label: linkedOrder
                                      ? `Commande ${linkedOrder.orderNumber}`
                                      : 'Ouvrir commande',
                                    icon: <ExternalLink className="w-3.5 h-3.5" />,
                                    tone: 'success',
                                    hidden: !linkedOrder,
                                    onClick: () =>
                                      linkedOrder &&
                                      (onNavigateToPurchaseOrder
                                        ? onNavigateToPurchaseOrder(linkedOrder.id)
                                        : onOpenPurchaseOrder?.(alert.articleId)),
                                  },
                                  {
                                    label: linkedOrder
                                      ? 'Commander à nouveau'
                                      : 'Commander cette pièce',
                                    icon: <Truck className="w-3.5 h-3.5" />,
                                    tone: 'warning',
                                    hidden: !currentPermissions.canManagePurchases,
                                    onClick: () =>
                                      onOpenPurchaseOrder
                                        ? onOpenPurchaseOrder(alert.articleId)
                                        : onOpenStockIn(alert.articleId),
                                  },
                                ]}
                              />
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
                <div className="-mx-4 sm:-mx-6 mt-3">
                  <TablePagination
                    currentPage={alertPage}
                    totalItems={sortedAlerts.length}
                    pageSize={alertPageSize}
                    onPageChange={setAlertPage}
                    onPageSizeChange={setAlertPageSize}
                    pageSizeOptions={[6, 10, 20]}
                    itemLabel="alertes"
                  />
                </div>
              </>
            )}
          </div>

          {currentPermissions.canManagePurchases && (
            <div className="mt-4 pt-4 border-t border-[#E0E0E0] dark:border-[#2E2E2E] flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => (onOpenPurchaseOrder ? onOpenPurchaseOrder() : onOpenStockIn())}
                className="cta-btn px-4 py-2 text-xs font-bold text-[#111111] bg-[#FFCD11] hover:bg-[#E5B700] transition-colors inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Truck className="w-3.5 h-3.5 text-[#111111]" />
                <span>Nouvelle Commande Fournisseur</span>
              </button>
            </div>
          )}
        </div>

        {/* Right: DERNIERS MOUVEMENTS ENREGISTRÉS (strictly scoped to effectiveWarehouseId) */}
        <div className="card bg-white dark:bg-[#171717] border border-[#E0E0E0] dark:border-[#2E2E2E] p-4 sm:p-6 flex flex-col">
          <div className="flex flex-wrap items-baseline justify-between gap-2 sm:gap-3 mb-4 sm:mb-5">
            <div className="min-w-0">
              <div className="label">Journal des flux</div>
              <h2 className="font-display text-xl sm:text-[1.75rem] font-semibold text-[#111111] dark:text-[#F4F4F4] tracking-[-0.02em] leading-tight mt-0.5">
                Derniers mouvements
              </h2>
            </div>
            <button
              type="button"
              onClick={onNavigateToMovements}
              className="text-xs font-mono font-bold text-[#7A5C00] dark:text-[#FFCD11] hover:underline border-0! bg-transparent! p-0! cursor-pointer shrink-0"
            >
              Historique complet
            </button>
          </div>

          <div className="flex-1 w-full min-w-0">
            {sortedDashboardMovements.length === 0 ? (
              <div className="text-center py-10 text-[#595959] dark:text-[#A3A3A3] text-sm">
                Aucun mouvement enregistré sur ce périmètre pour le moment.
              </div>
            ) : (
              <>
                <div className="w-full overflow-x-auto">
                  <table className="data-table w-full table-fixed text-xs">
                    <thead>
                      <tr>
                        <SortableTh
                          label="Type"
                          active={mvtSort.field === 'type'}
                          direction={mvtSort.dir}
                          onClick={() => toggleMvtSort('type')}
                          className="w-[17%]"
                        />
                        <SortableTh
                          label="Réf. & Pièce"
                          active={mvtSort.field === 'ref'}
                          direction={mvtSort.dir}
                          onClick={() => toggleMvtSort('ref')}
                          className="w-[31%]"
                        />
                        <SortableTh
                          label="Qté"
                          active={mvtSort.field === 'quantity'}
                          direction={mvtSort.dir}
                          onClick={() => toggleMvtSort('quantity')}
                          align="right"
                          className="w-[12%]"
                        />
                        <SortableTh
                          label="Doc."
                          active={mvtSort.field === 'documentRef'}
                          direction={mvtSort.dir}
                          onClick={() => toggleMvtSort('documentRef')}
                          className="hidden sm:table-cell w-[18%]"
                        />
                        <SortableTh
                          label="Date"
                          active={mvtSort.field === 'date'}
                          direction={mvtSort.dir}
                          onClick={() => toggleMvtSort('date')}
                          align="right"
                          className="w-[22%]"
                        />
                      </tr>
                    </thead>
                    <tbody>
                      {paginatedDashboardMovements.map((mvt, idx) => {
                        const art = getArticleById(mvt.articleId);
                        let statusColor = 'text-[#111111] dark:text-[#F4F4F4]';
                        let label: string = mvt.type;
                        let sign = '+';

                        if (mvt.type === 'ENTREE') {
                          statusColor = 'text-emerald-700 dark:text-emerald-400';
                          label = 'ENTRÉE';
                          sign = '+';
                        } else if (mvt.type === 'SORTIE') {
                          statusColor = 'text-rose-600 dark:text-rose-400';
                          label = 'SORTIE';
                          sign = '-';
                        } else if (mvt.type === 'TRANSFERT') {
                          statusColor = 'text-[#7A5C00] dark:text-[#FFCD11]';
                          label = 'TRANSF.';
                          sign = '↔';
                        } else if (mvt.type === 'AJUSTEMENT') {
                          statusColor = 'text-[#7A5C00] dark:text-[#FFCD11]';
                          label = 'AJUST.';
                          sign = '±';
                        }

                        return (
                          <tr
                            key={`${mvt.id}-${idx}`}
                            className="hover:bg-[#FFFDF2] dark:hover:bg-[#222015]"
                          >
                            <td>
                              <span
                                className={`font-mono font-bold text-[10px] uppercase tracking-wider ${statusColor}`}
                              >
                                {label}
                              </span>
                            </td>
                            <td>
                              <span
                                className="ref block truncate"
                                title={art?.mainReference || ''}
                              >
                                {art?.mainReference || 'Réf inconnue'}
                              </span>
                              <span
                                className="meta truncate block"
                                title={art?.designation || ''}
                              >
                                {art?.designation || ''}
                              </span>
                            </td>
                            <td className="text-right mono font-bold text-[#111111] dark:text-[#F4F4F4] tabular-nums whitespace-nowrap">
                              {sign}
                              {mvt.quantity}
                            </td>
                            <td
                              className="hidden sm:table-cell meta truncate"
                              title={mvt.documentRef}
                            >
                              {mvt.documentRef}
                            </td>
                            <td
                              className="text-right meta truncate text-[10px]"
                              title={formatDateTime(mvt.date)}
                            >
                              {formatDateTime(mvt.date)}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
                <div className="-mx-4 sm:-mx-6 mt-3">
                  <TablePagination
                    currentPage={mvtPage}
                    totalItems={sortedDashboardMovements.length}
                    pageSize={mvtPageSize}
                    onPageChange={setMvtPage}
                    onPageSizeChange={setMvtPageSize}
                    pageSizeOptions={[6, 10, 20]}
                    itemLabel="mouvements"
                  />
                </div>
              </>
            )}
          </div>

          <div className="mt-4 pt-4 border-t border-[#E0E0E0] dark:border-[#2E2E2E] flex flex-wrap items-center justify-between gap-2 text-xs text-[#595959] dark:text-[#A3A3A3]">
            <span>Traçabilité atomique des flux physiques</span>
            {currentPermissions.canManageStockMovements && (
              <button
                type="button"
                onClick={() => onOpenTransfer()}
                className="text-xs font-mono font-bold text-[#7A5C00] dark:text-[#FFCD11] hover:underline border-0! bg-transparent! p-0! cursor-pointer"
              >
                Effectuer un transfert
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
