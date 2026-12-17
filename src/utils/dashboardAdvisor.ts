import {
  Article,
  CashSession,
  Customer,
  InventorySession,
  LoyaltyPolicyConfig,
  PaymentRecord,
  Quote,
  ReplenishmentQueueItem,
  Sale,
  SavedSaleDraft,
  StockAlert,
  StockMovement,
  SupplierOrder,
  UserPermissions,
  UserProfile,
  Warehouse,
  WarehouseStock,
} from '../types';
import { auditStockIntegrity } from './stockIntegrity';
import {
  computeEffectiveSaleCreditMap,
  getCustomerCreditSummary,
  getNetSaleAmount,
} from './customerAccount';
import { formatAED, formatFCFA } from './formatters';

export type PracticeDomain = 'STOCK' | 'CATALOG' | 'FINANCE' | 'PROCUREMENT';
export type PracticePriority = 'CRITICAL' | 'WARNING' | 'OPTIMIZATION';

export type PracticeActionType =
  | 'QUEUE_BOUTIQUE_REBALANCING'
  | 'OPEN_TRANSFER'
  | 'OPEN_PURCHASE_ORDER'
  | 'NAVIGATE_REPLENISHMENT'
  | 'REPAIR_STOCK_INTEGRITY'
  | 'NAVIGATE_CATALOG'
  | 'NAVIGATE_CASH'
  | 'NAVIGATE_NEW_SALE'
  | 'NAVIGATE_CUSTOMERS'
  | 'NAVIGATE_QUOTES'
  | 'NAVIGATE_PURCHASE_ORDERS'
  | 'NAVIGATE_INVENTORY'
  | 'NAVIGATE_REPORTS'
  | 'UNFREEZE_STOCK';

export interface RebalanceSuggestionEntry {
  articleId: string;
  mainReference: string;
  designation: string;
  sourceWarehouseId: string;
  sourceWarehouseName: string;
  targetWarehouseId: string;
  targetWarehouseName: string;
  boutiqueQty: number;
  minThreshold: number;
  sourceAvailable: number;
  suggestedQty: number;
}

export interface PracticeAffectedItem {
  id: string;
  reference: string;
  label: string;
  detail: string;
  articleId?: string;
  brand?: string;
  orderId?: string;
  transferPrefill?: {
    sourceWarehouseId: string;
    targetWarehouseId: string;
    reason: string;
    items: Array<{ articleId: string; quantity: number; brand?: string }>;
  };
}

export interface BestPracticeRecommendation {
  id: string;
  domain: PracticeDomain;
  priority: PracticePriority;
  title: string;
  summary: string;
  bestPracticeTip: string;
  impactMetric: string;
  affectedCount: number;
  affectedItems: PracticeAffectedItem[];
  primaryAction: {
    type: PracticeActionType;
    label: string;
    articleId?: string;
    brand?: string;
    orderId?: string;
    rebalanceEntries?: RebalanceSuggestionEntry[];
  };
}

export interface SnoozedPracticeEntry {
  id: string;
  untilIso: string;
  snoozedAtIso: string;
  priorityAtSnooze: PracticePriority;
  affectedCountAtSnooze: number;
  durationHours: number;
}

export type SnoozedPracticeMap = Record<string, SnoozedPracticeEntry>;

export interface DashboardAdvisorInput {
  articles: Article[];
  warehouses: Warehouse[];
  stocks: WarehouseStock[];
  movements: StockMovement[];
  sales: Sale[];
  payments: PaymentRecord[];
  cashSessions: CashSession[];
  customers: Customer[];
  quotes: Quote[];
  supplierOrders: SupplierOrder[];
  inventories: InventorySession[];
  replenishmentQueue: ReplenishmentQueueItem[];
  pendingSales: SavedSaleDraft[];
  alerts: StockAlert[];
  loyaltyPolicy?: LoyaltyPolicyConfig;
  currentUser: UserProfile | null;
  permissions: UserPermissions;
  selectedWarehouseId: string | null;
  boutiqueWarehouseId: string;
  isStockFrozen: boolean;
  getBoutiqueMinThreshold?: (article: Article, warehouseId?: string) => number;
  nowMs?: number;
}

export interface DashboardKpiSummary {
  effectiveWarehouseId: string | null;
  todaySalesCount: number;
  todayNetSalesAmount: number;
  todayCollectionsAmount: number;
  activeCashSession: CashSession | null;
  totalPiecesInStock: number;
  activeReferencesCount: number;
  stockPurchaseValueAed: number;
  stockSaleValueFcfa: number;
  totalReceivablesFcfa: number;
  debtorsCount: number;
  openQuotesCount: number;
  rupturesCount: number;
  lowStockCount: number;
  totalAlertsCount: number;
  pendingReplenishmentCount: number;
  todayMovementsCount: number;
  openInventoriesCount: number;
}

export const DOMAIN_LABELS: Record<PracticeDomain, string> = {
  STOCK: 'Stock & Transferts',
  CATALOG: 'Catalogue',
  FINANCE: 'Caisse & Clients',
  PROCUREMENT: 'Achats & Inventaires',
};

export const PRIORITY_LABELS: Record<PracticePriority, string> = {
  CRITICAL: 'Critique',
  WARNING: 'À traiter',
  OPTIMIZATION: 'Optimisation',
};

const PRIORITY_WEIGHT: Record<PracticePriority, number> = {
  CRITICAL: 3,
  WARNING: 2,
  OPTIMIZATION: 1,
};

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
const SNOOZE_STORAGE_PREFIX = 'equipstock_dashboard_snoozes_v1_';

function normalizeRefKey(raw?: string): string {
  return (raw || '')
    .trim()
    .toUpperCase()
    .replace(/[\s\-_./]+/g, '');
}

function isMeaningfulLocation(loc?: string): boolean {
  const clean = (loc || '').trim();
  if (!clean) return false;
  const lower = clean.toLowerCase();
  if (
    lower === 'non renseigné' ||
    lower === 'non renseigne' ||
    lower === 'n/a' ||
    lower === '-' ||
    lower === 'aucun'
  ) {
    return false;
  }
  return true;
}

function isSameLocalDay(isoDate: string | undefined, nowMs: number): boolean {
  if (!isoDate) return false;
  const d = new Date(isoDate);
  if (Number.isNaN(d.getTime())) return false;
  const now = new Date(nowMs);
  return (
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate()
  );
}

export function resolveEffectiveWarehouseScope(
  selectedWarehouseId: string | null,
  currentUser: UserProfile | null,
  warehouses: Warehouse[]
): string | null {
  if (selectedWarehouseId && warehouses.some((w) => w.id === selectedWarehouseId)) {
    return selectedWarehouseId;
  }
  if (
    currentUser?.role === 'MAGASINIER' &&
    currentUser.assignedWarehouseId &&
    warehouses.some((w) => w.id === currentUser.assignedWarehouseId)
  ) {
    return currentUser.assignedWarehouseId;
  }
  return null;
}

// ============================================================================
// SNOOZE PERSISTENCE (PER-USER LOCALSTORAGE + AUTO-ESCALATION)
// ============================================================================

export function loadSnoozedPractices(userId?: string | null): SnoozedPracticeMap {
  if (typeof window === 'undefined' || !userId) return {};
  try {
    const raw = window.localStorage.getItem(`${SNOOZE_STORAGE_PREFIX}${userId}`);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return {};
    return parsed as SnoozedPracticeMap;
  } catch {
    return {};
  }
}

export function saveSnoozedPractices(
  userId: string | null | undefined,
  map: SnoozedPracticeMap
): void {
  if (typeof window === 'undefined' || !userId) return;
  try {
    window.localStorage.setItem(`${SNOOZE_STORAGE_PREFIX}${userId}`, JSON.stringify(map));
  } catch {
    // Ignore storage quota errors
  }
}

export function snoozePractice(
  currentMap: SnoozedPracticeMap,
  rec: BestPracticeRecommendation,
  durationHours: number,
  nowMs: number = Date.now()
): SnoozedPracticeMap {
  const safeHours = Math.max(1, durationHours);
  return {
    ...currentMap,
    [rec.id]: {
      id: rec.id,
      snoozedAtIso: new Date(nowMs).toISOString(),
      untilIso: new Date(nowMs + safeHours * HOUR_MS).toISOString(),
      priorityAtSnooze: rec.priority,
      affectedCountAtSnooze: rec.affectedCount,
      durationHours: safeHours,
    },
  };
}

export function unsnoozePractice(
  currentMap: SnoozedPracticeMap,
  recId: string
): SnoozedPracticeMap {
  if (!currentMap[recId]) return currentMap;
  const next = { ...currentMap };
  delete next[recId];
  return next;
}

export function isPracticeSnoozed(
  rec: BestPracticeRecommendation,
  snoozeMap: SnoozedPracticeMap,
  nowMs: number = Date.now()
): boolean {
  const entry = snoozeMap[rec.id];
  if (!entry) return false;

  const untilMs = new Date(entry.untilIso).getTime();
  if (!Number.isFinite(untilMs) || nowMs >= untilMs) {
    return false;
  }

  // Automatic re-escalation if severity jumped to CRITICAL
  if (rec.priority === 'CRITICAL' && entry.priorityAtSnooze !== 'CRITICAL') {
    return false;
  }

  // Automatic re-escalation if affected count grew sharply (>= +50% and at least +2 items)
  const baseCount = Math.max(1, entry.affectedCountAtSnooze || 1);
  if (
    rec.affectedCount >= baseCount + 2 &&
    rec.affectedCount >= Math.ceil(baseCount * 1.5)
  ) {
    return false;
  }

  return true;
}

export function formatRemainingSnooze(untilIso: string, nowMs: number = Date.now()): string {
  const diffMs = new Date(untilIso).getTime() - nowMs;
  if (!Number.isFinite(diffMs) || diffMs <= 0) return 'Expiré';
  const totalHours = Math.ceil(diffMs / HOUR_MS);
  if (totalHours < 24) {
    return `${totalHours} h restante${totalHours > 1 ? 's' : ''}`;
  }
  const days = Math.ceil(totalHours / 24);
  return `${days} jour${days > 1 ? 's' : ''} restant${days > 1 ? 's' : ''}`;
}

// ============================================================================
// ROLE-ADAPTED KPI COMPUTATION
// ============================================================================

export function computeDashboardKpis(input: DashboardAdvisorInput): DashboardKpiSummary {
  const nowMs = input.nowMs ?? Date.now();
  const effectiveWarehouseId = resolveEffectiveWarehouseScope(
    input.selectedWarehouseId,
    input.currentUser,
    input.warehouses
  );

  const activeArticles = input.articles.filter((a) => a.status === 'active');
  const articleMap = new Map<string, Article>();
  activeArticles.forEach((a) => articleMap.set(a.id, a));

  const scopedStocks = effectiveWarehouseId
    ? input.stocks.filter((s) => s.warehouseId === effectiveWarehouseId)
    : input.stocks;

  let totalPiecesInStock = 0;
  let stockPurchaseValueAed = 0;
  let stockSaleValueFcfa = 0;
  const activeRefsInScope = new Set<string>();

  for (const st of scopedStocks) {
    const qty = Math.max(0, Number(st.quantity) || 0);
    const art = articleMap.get(st.articleId);
    if (!art) continue;
    totalPiecesInStock += qty;
    if (qty > 0) {
      activeRefsInScope.add(art.id);
      stockPurchaseValueAed += qty * (Number(art.purchasePrice) || 0);
      stockSaleValueFcfa += qty * (Number(art.salePrice) || 0);
    }
  }

  const todaySales = input.sales.filter((s) => {
    if (!s || s.status === 'CANCELLED' || s.status === 'REFUNDED') return false;
    if (effectiveWarehouseId && s.warehouseId !== effectiveWarehouseId) return false;
    return isSameLocalDay(s.date, nowMs);
  });
  const todayNetSalesAmount = todaySales.reduce((sum, s) => sum + getNetSaleAmount(s), 0);

  const todayCollectionsAmount = input.payments
    .filter((p) => {
      if (!p || (Number(p.amount) || 0) <= 0) return false;
      if (effectiveWarehouseId && p.warehouseId !== effectiveWarehouseId) return false;
      return isSameLocalDay(p.date, nowMs);
    })
    .reduce((sum, p) => sum + (Number(p.amount) || 0), 0);

  const activeCashSession =
    input.cashSessions.find((cs) => cs.status === 'OPEN') || null;

  let totalReceivablesFcfa = 0;
  let debtorsCount = 0;
  for (const c of input.customers) {
    const summary = getCustomerCreditSummary(c, input.sales, input.payments, input.customers);
    if (summary.creance > 0) {
      totalReceivablesFcfa += summary.creance;
      debtorsCount += 1;
    }
  }

  const openQuotesCount = input.quotes.filter((q) => {
    if (q.status !== 'DRAFT' && q.status !== 'SENT') return false;
    if (effectiveWarehouseId && q.warehouseId !== effectiveWarehouseId) return false;
    return true;
  }).length;

  const scopedAlerts = computeScopedAlerts(
    activeArticles,
    input.stocks,
    input.warehouses,
    effectiveWarehouseId,
    input.alerts
  );

  const rupturesCount = scopedAlerts.filter((a) => a.alertType === 'RUPTURE').length;
  const lowStockCount = scopedAlerts.filter((a) => a.alertType === 'SOUS_SEUIL').length;

  const pendingReplenishmentCount = effectiveWarehouseId
    ? input.replenishmentQueue.filter(
        (q) =>
          q.targetWarehouseId === effectiveWarehouseId ||
          q.sourceWarehouseId === effectiveWarehouseId
      ).length
    : input.replenishmentQueue.length;

  const todayMovementsCount = input.movements.filter((m) => {
    if (
      effectiveWarehouseId &&
      m.sourceWarehouseId !== effectiveWarehouseId &&
      m.targetWarehouseId !== effectiveWarehouseId
    ) {
      return false;
    }
    return isSameLocalDay(m.date, nowMs);
  }).length;

  const openInventoriesCount = input.inventories.filter((inv) => {
    if (inv.status !== 'DRAFT' && inv.status !== 'COUNTING') return false;
    if (effectiveWarehouseId && inv.warehouseId !== effectiveWarehouseId) return false;
    return true;
  }).length;

  return {
    effectiveWarehouseId,
    todaySalesCount: todaySales.length,
    todayNetSalesAmount,
    todayCollectionsAmount,
    activeCashSession,
    totalPiecesInStock,
    activeReferencesCount: effectiveWarehouseId ? activeRefsInScope.size : activeArticles.length,
    stockPurchaseValueAed,
    stockSaleValueFcfa,
    totalReceivablesFcfa,
    debtorsCount,
    openQuotesCount,
    rupturesCount,
    lowStockCount,
    totalAlertsCount: scopedAlerts.length,
    pendingReplenishmentCount,
    todayMovementsCount,
    openInventoriesCount,
  };
}

export function computeScopedAlerts(
  activeArticles: Article[],
  stocks: WarehouseStock[],
  warehouses: Warehouse[],
  effectiveWarehouseId: string | null,
  globalAlerts: StockAlert[]
): StockAlert[] {
  if (!effectiveWarehouseId) {
    return globalAlerts;
  }

  const whMap = new Map<string, Warehouse>();
  warehouses.forEach((w) => whMap.set(w.id, w));

  const qtyByArticleWh = new Map<string, Map<string, number>>();
  for (const st of stocks) {
    let m = qtyByArticleWh.get(st.articleId);
    if (!m) {
      m = new Map<string, number>();
      qtyByArticleWh.set(st.articleId, m);
    }
    m.set(st.warehouseId, (m.get(st.warehouseId) || 0) + Math.max(0, Number(st.quantity) || 0));
  }

  const alerts: StockAlert[] = [];
  for (const art of activeArticles) {
    const whQtyMap = qtyByArticleWh.get(art.id);
    const currentStock = whQtyMap?.get(effectiveWarehouseId) || 0;
    const minThreshold =
      art.warehouseMinThresholds?.[effectiveWarehouseId] ?? art.minStockThreshold ?? 0;

    if (minThreshold <= 0 && currentStock > 0) continue;
    if (currentStock === 0 || (minThreshold > 0 && currentStock <= minThreshold)) {
      const warehousesWithStock: { warehouseName: string; qty: number }[] = [];
      if (whQtyMap) {
        for (const [wid, q] of whQtyMap.entries()) {
          if (q > 0) {
            warehousesWithStock.push({
              warehouseName: whMap.get(wid)?.name || wid,
              qty: q,
            });
          }
        }
      }
      alerts.push({
        articleId: art.id,
        mainReference: art.mainReference,
        designation: art.designation,
        brand: art.brand,
        category: art.category,
        currentStock,
        minThreshold,
        deficit: Math.max(0, minThreshold - currentStock),
        alertType: currentStock === 0 ? 'RUPTURE' : 'SOUS_SEUIL',
        warehousesWithStock,
      });
    }
  }

  return alerts.sort((a, b) => {
    if (a.alertType !== b.alertType) return a.alertType === 'RUPTURE' ? -1 : 1;
    return b.deficit - a.deficit;
  });
}

// ============================================================================
// BEST-PRACTICES ANALYSIS ENGINE (ALL 4 DOMAINS, ROLE & PERMISSION AWARE)
// ============================================================================

export function buildBestPracticeRecommendations(
  input: DashboardAdvisorInput
): BestPracticeRecommendation[] {
  const nowMs = input.nowMs ?? Date.now();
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
    permissions,
    boutiqueWarehouseId,
    isStockFrozen,
  } = input;

  const activeArticles = articles.filter((a) => a.status === 'active');
  if (activeArticles.length === 0) {
    return [];
  }

  const effectiveWarehouseId = resolveEffectiveWarehouseScope(
    input.selectedWarehouseId,
    currentUser,
    warehouses
  );

  const isLeadership =
    currentUser?.role === 'ADMIN' || currentUser?.role === 'RESPONSABLE';

  const articleMap = new Map<string, Article>();
  activeArticles.forEach((a) => articleMap.set(a.id, a));

  const warehouseMap = new Map<string, Warehouse>();
  warehouses.forEach((w) => warehouseMap.set(w.id, w));

  // Precompute stock matrices: articleId -> warehouseId -> qty & records
  const qtyByArticleWh = new Map<string, Map<string, number>>();
  const totalQtyByArticle = new Map<string, number>();
  const scopedQtyByArticle = new Map<string, number>();
  const stockRecordsByArticle = new Map<string, WarehouseStock[]>();

  for (const st of stocks) {
    if (!articleMap.has(st.articleId)) continue;
    const qty = Math.max(0, Number(st.quantity) || 0);

    let m = qtyByArticleWh.get(st.articleId);
    if (!m) {
      m = new Map<string, number>();
      qtyByArticleWh.set(st.articleId, m);
    }
    m.set(st.warehouseId, (m.get(st.warehouseId) || 0) + qty);

    totalQtyByArticle.set(st.articleId, (totalQtyByArticle.get(st.articleId) || 0) + qty);
    if (!effectiveWarehouseId || st.warehouseId === effectiveWarehouseId) {
      scopedQtyByArticle.set(st.articleId, (scopedQtyByArticle.get(st.articleId) || 0) + qty);
    }

    const list = stockRecordsByArticle.get(st.articleId) || [];
    list.push(st);
    stockRecordsByArticle.set(st.articleId, list);
  }

  // Active supplier orders covering articles
  const coveredArticleIds = new Set<string>();
  const activeOrders = supplierOrders.filter(
    (o) =>
      o.status === 'DRAFT' ||
      o.status === 'TO_ORDER' ||
      o.status === 'ORDERED' ||
      o.status === 'PARTIALLY_RECEIVED'
  );
  for (const o of activeOrders) {
    for (const item of o.items || []) {
      if ((item.quantityOrdered || 0) > (item.quantityReceived || 0)) {
        coveredArticleIds.add(item.articleId);
      }
    }
  }

  // Recent sales velocity (60d) & last sale date per article
  const sixtyDaysAgoMs = nowMs - 60 * DAY_MS;
  const ninetyDaysAgoMs = nowMs - 90 * DAY_MS;
  const soldQty60dByArticle = new Map<string, number>();
  const lastSaleMsByArticle = new Map<string, number>();

  for (const s of sales) {
    if (!s || s.status === 'CANCELLED' || s.status === 'REFUNDED') continue;
    const ts = new Date(s.date).getTime();
    if (!Number.isFinite(ts)) continue;
    for (const item of s.items || []) {
      const prevLast = lastSaleMsByArticle.get(item.articleId) || 0;
      if (ts > prevLast) lastSaleMsByArticle.set(item.articleId, ts);

      if (ts >= sixtyDaysAgoMs) {
        if (!effectiveWarehouseId || (item.sourceWarehouseId || s.warehouseId) === effectiveWarehouseId) {
          soldQty60dByArticle.set(
            item.articleId,
            (soldQty60dByArticle.get(item.articleId) || 0) + Math.max(0, Number(item.quantity) || 0)
          );
        }
      }
    }
  }

  const recommendations: BestPracticeRecommendation[] = [];

  // ==========================================================================
  // DOMAIN 1: STOCK, RUPTURES & RÉÉQUILIBRAGE INTER-MAGASINS
  // ==========================================================================

  // Rule 1: Boutique rebalancing from other warehouses
  if (permissions.canManageStockMovements && warehouses.length >= 2) {
    const targetWh =
      warehouseMap.get(boutiqueWarehouseId) ||
      warehouses.find((w) => w.isDefault) ||
      warehouses[0];

    if (
      targetWh &&
      (!effectiveWarehouseId ||
        effectiveWarehouseId === targetWh.id ||
        warehouses.some((w) => w.id === effectiveWarehouseId))
    ) {
      const queuedByArticleTarget = new Map<string, number>();
      for (const q of replenishmentQueue) {
        if (q.targetWarehouseId === targetWh.id) {
          queuedByArticleTarget.set(
            q.articleId,
            (queuedByArticleTarget.get(q.articleId) || 0) + Math.max(0, Number(q.quantity) || 0)
          );
        }
      }

      const rebalanceSuggestions: RebalanceSuggestionEntry[] = [];
      for (const art of activeArticles) {
        const whMap = qtyByArticleWh.get(art.id);
        if (!whMap) continue;
        const boutiqueQty = whMap.get(targetWh.id) || 0;
        const minThreshold = input.getBoutiqueMinThreshold
          ? input.getBoutiqueMinThreshold(art, targetWh.id)
          : art.warehouseMinThresholds?.[targetWh.id] ?? art.minStockThreshold ?? 0;

        if (minThreshold <= 0 && boutiqueQty > 0) continue;
        if (boutiqueQty > minThreshold) continue;

        const targetQty = Math.max(minThreshold, 1);
        const alreadyQueued = queuedByArticleTarget.get(art.id) || 0;
        const needed = Math.max(0, targetQty - boutiqueQty - alreadyQueued);
        if (needed <= 0) continue;

        // Find best donor warehouse (highest available stock, filtered if user selected a specific donor)
        let bestSourceId: string | null = null;
        let bestSourceQty = 0;
        for (const [wid, qty] of whMap.entries()) {
          if (wid === targetWh.id || qty <= 0) continue;
          if (effectiveWarehouseId && effectiveWarehouseId !== targetWh.id && wid !== effectiveWarehouseId) {
            continue;
          }
          if (qty > bestSourceQty) {
            bestSourceQty = qty;
            bestSourceId = wid;
          }
        }

        if (bestSourceId && bestSourceQty > 0) {
          const sourceWh = warehouseMap.get(bestSourceId);
          const suggestedQty = Math.min(needed, bestSourceQty);
          rebalanceSuggestions.push({
            articleId: art.id,
            mainReference: art.mainReference,
            designation: art.designation,
            sourceWarehouseId: bestSourceId,
            sourceWarehouseName: sourceWh?.name || bestSourceId,
            targetWarehouseId: targetWh.id,
            targetWarehouseName: targetWh.name,
            boutiqueQty,
            minThreshold,
            sourceAvailable: bestSourceQty,
            suggestedQty,
          });
        }
      }

      rebalanceSuggestions.sort((a, b) => {
        if ((a.boutiqueQty === 0) !== (b.boutiqueQty === 0)) {
          return a.boutiqueQty === 0 ? -1 : 1;
        }
        return b.suggestedQty - a.suggestedQty;
      });

      if (rebalanceSuggestions.length > 0) {
        const zeroAtBoutique = rebalanceSuggestions.filter((r) => r.boutiqueQty === 0).length;
        const totalUnits = rebalanceSuggestions.reduce((s, r) => s + r.suggestedQty, 0);
        recommendations.push({
          id: 'stock_boutique_rebalancing',
          domain: 'STOCK',
          priority: zeroAtBoutique > 0 ? 'CRITICAL' : 'WARNING',
          title: `Rééquilibrer ${rebalanceSuggestions.length} référence${rebalanceSuggestions.length > 1 ? 's' : ''} vers ${targetWh.name}`,
          summary: `${zeroAtBoutique > 0 ? `${zeroAtBoutique} en rupture comptoir et ` : ''}${rebalanceSuggestions.length} pièce${rebalanceSuggestions.length > 1 ? 's' : ''} sous seuil à ${targetWh.name} sont pourtant disponibles dans un autre dépôt.`,
          bestPracticeTip:
            'Transférez le stock interne avant de lancer un achat fournisseur : vous évitez le surstock et servez le comptoir immédiatement.',
          impactMetric: `${totalUnits} pièce${totalUnits > 1 ? 's' : ''} transférable${totalUnits > 1 ? 's' : ''}`,
          affectedCount: rebalanceSuggestions.length,
          affectedItems: rebalanceSuggestions.slice(0, 12).map((r) => ({
            id: `${r.articleId}_${r.sourceWarehouseId}`,
            reference: r.mainReference,
            label: r.designation,
            detail: `${targetWh.code}: ${r.boutiqueQty}/${r.minThreshold} · Dispo ${r.sourceWarehouseName}: ${r.sourceAvailable} (transférer ${r.suggestedQty})`,
            articleId: r.articleId,
            transferPrefill: {
              sourceWarehouseId: r.sourceWarehouseId,
              targetWarehouseId: r.targetWarehouseId,
              reason: `Rééquilibrage automatique vers ${r.targetWarehouseName}`,
              items: [{ articleId: r.articleId, quantity: r.suggestedQty }],
            },
          })),
          primaryAction: {
            type: 'QUEUE_BOUTIQUE_REBALANCING',
            label: `Ajouter ${rebalanceSuggestions.length} réf. à la file Réappro.`,
            rebalanceEntries: rebalanceSuggestions,
          },
        });
      }
    }
  }

  // Rule 2: Fast-mover stockouts / low stock with no active purchase order
  if (permissions.canManagePurchases) {
    const urgentFastMovers: Array<{
      article: Article;
      qty: number;
      min: number;
      sold60d: number;
    }> = [];

    for (const art of activeArticles) {
      const sold60d = soldQty60dByArticle.get(art.id) || 0;
      if (sold60d <= 0) continue;
      if (coveredArticleIds.has(art.id)) continue;

      const qty = effectiveWarehouseId
        ? scopedQtyByArticle.get(art.id) || 0
        : totalQtyByArticle.get(art.id) || 0;
      const min = effectiveWarehouseId
        ? art.warehouseMinThresholds?.[effectiveWarehouseId] ?? art.minStockThreshold ?? 0
        : art.minStockThreshold ?? 0;

      if (qty === 0 || (min > 0 && qty <= min)) {
        urgentFastMovers.push({ article: art, qty, min, sold60d });
      }
    }

    urgentFastMovers.sort((a, b) => {
      if ((a.qty === 0) !== (b.qty === 0)) return a.qty === 0 ? -1 : 1;
      return b.sold60d - a.sold60d;
    });

    if (urgentFastMovers.length > 0) {
      const top = urgentFastMovers[0];
      const outCount = urgentFastMovers.filter((u) => u.qty === 0).length;
      recommendations.push({
        id: 'stock_fast_mover_shortage',
        domain: 'STOCK',
        priority: outCount > 0 ? 'CRITICAL' : 'WARNING',
        title: `${urgentFastMovers.length} pièce${urgentFastMovers.length > 1 ? 's' : ''} à forte rotation sans commande fournisseur`,
        summary: `${outCount > 0 ? `${outCount} rupture${outCount > 1 ? 's' : ''} directe${outCount > 1 ? 's' : ''} sur des pièces vendues récemment.` : 'Des références vendues ces 60 derniers jours passent sous seuil sans réapprovisionnement engagé.'}`,
        bestPracticeTip:
          'Priorisez le réapprovisionnement des références à forte rotation vendues sur les 60 derniers jours pour éviter les ventes manquées.',
        impactMetric: `${urgentFastMovers.reduce((s, u) => s + u.sold60d, 0)} vendues / 60 j`,
        affectedCount: urgentFastMovers.length,
        affectedItems: urgentFastMovers.slice(0, 12).map((u) => ({
          id: u.article.id,
          reference: u.article.mainReference,
          label: u.article.designation,
          detail: `Stock: ${u.qty}/${u.min} · ${u.sold60d} vendue${u.sold60d > 1 ? 's' : ''} sur 60 j`,
          articleId: u.article.id,
          brand: u.article.brand,
        })),
        primaryAction: {
          type: 'OPEN_PURCHASE_ORDER',
          label: `Commander ${top.article.mainReference}`,
          articleId: top.article.id,
          brand: top.article.brand,
        },
      });
    }
  }

  // Rule 3: Pending replenishment queue items waiting for transfer execution
  if (permissions.canManageStockMovements && replenishmentQueue.length > 0) {
    const scopedQueue = effectiveWarehouseId
      ? replenishmentQueue.filter(
          (q) =>
            q.targetWarehouseId === effectiveWarehouseId ||
            q.sourceWarehouseId === effectiveWarehouseId
        )
      : replenishmentQueue;

    if (scopedQueue.length > 0) {
      const totalQueuedUnits = scopedQueue.reduce((sum, q) => sum + (Number(q.quantity) || 0), 0);
      recommendations.push({
        id: 'stock_replenishment_queue_pending',
        domain: 'STOCK',
        priority: 'WARNING',
        title: `${scopedQueue.length} ligne${scopedQueue.length > 1 ? 's' : ''} en attente dans la file Réappro. Boutique`,
        summary: `${totalQueuedUnits} pièce${totalQueuedUnits > 1 ? 's' : ''} préparée${totalQueuedUnits > 1 ? 's' : ''} attendent validation du transfert physique vers la boutique.`,
        bestPracticeTip:
          'Exécutez régulièrement la file de réapprovisionnement en lot pour maintenir le stock comptoir à jour et éviter les doubles prélèvements.',
        impactMetric: `${totalQueuedUnits} pièce${totalQueuedUnits > 1 ? 's' : ''} en attente`,
        affectedCount: scopedQueue.length,
        affectedItems: scopedQueue.slice(0, 12).map((q) => {
          const art = articleMap.get(q.articleId);
          const src = warehouseMap.get(q.sourceWarehouseId)?.code || q.sourceWarehouseId;
          const dst = warehouseMap.get(q.targetWarehouseId)?.code || q.targetWarehouseId;
          return {
            id: q.id,
            reference: art?.mainReference || q.articleId,
            label: art?.designation || 'Article',
            detail: `${src} → ${dst} · Qté: ${q.quantity} · par ${q.addedByUserName}`,
            articleId: q.articleId,
          };
        }),
        primaryAction: {
          type: 'NAVIGATE_REPLENISHMENT',
          label: 'Valider les transferts Boutique',
        },
      });
    }
  }

  // Rule 4: Structural stock integrity anomalies (Admin / Responsable)
  if (isLeadership || (permissions.canManageStockMovements && permissions.canManageInventory)) {
    const audit = auditStockIntegrity({
      articles,
      warehouses,
      stocks,
      movements,
      sales,
      isStockFrozen,
    });
    const structuralIssues = audit.issues.filter(
      (iss) =>
        iss.autoFixable &&
        (!effectiveWarehouseId || iss.warehouseId === effectiveWarehouseId)
    );
    if (structuralIssues.length > 0) {
      recommendations.push({
        id: 'stock_integrity_anomalies',
        domain: 'STOCK',
        priority: 'CRITICAL',
        title: `${structuralIssues.length} anomalie${structuralIssues.length > 1 ? 's' : ''} structurelle${structuralIssues.length > 1 ? 's' : ''} de stock détectée${structuralIssues.length > 1 ? 's' : ''}`,
        summary: `Écarts internes détectés entre totaux dépôt, emplacements ou ventilations par marque (réparables automatiquement).`,
        bestPracticeTip:
          'Corrigez immédiatement les désynchronisations structurelles avant tout inventaire ou vente pour garantir des quantités exactes.',
        impactMetric: `${structuralIssues.length} fiche${structuralIssues.length > 1 ? 's' : ''} à réconcilier`,
        affectedCount: structuralIssues.length,
        affectedItems: structuralIssues.slice(0, 12).map((iss) => ({
          id: iss.id,
          reference: iss.articleRef,
          label: iss.articleDesignation,
          detail: `${iss.warehouseName} · ${iss.title} (${iss.currentQty} vs ${iss.expectedQty})`,
          articleId: iss.articleId,
        })),
        primaryAction: {
          type: 'REPAIR_STOCK_INTEGRITY',
          label: 'Réparer en 1 clic',
        },
      });
    }
  }

  // ==========================================================================
  // DOMAIN 2: QUALITÉ CATALOGUE (PRIX, EMPLACEMENTS, DOUBLONS)
  // ==========================================================================

  // Rule 5: In-stock articles missing salePrice
  if (permissions.canManageCatalog) {
    const missingSalePrice: Array<{ art: Article; qty: number }> = [];
    for (const art of activeArticles) {
      const qty = effectiveWarehouseId
        ? scopedQtyByArticle.get(art.id) || 0
        : totalQtyByArticle.get(art.id) || 0;
      if (qty <= 0) continue;

      const hasOfferPrice = (art.brandOffers || []).some((o) => (Number(o.salePrice) || 0) > 0);
      if ((Number(art.salePrice) || 0) <= 0 && !hasOfferPrice) {
        missingSalePrice.push({ art, qty });
      }
    }

    if (missingSalePrice.length > 0) {
      recommendations.push({
        id: 'catalog_missing_sale_price',
        domain: 'CATALOG',
        priority: 'CRITICAL',
        title: `${missingSalePrice.length} pièce${missingSalePrice.length > 1 ? 's' : ''} en stock sans prix de vente`,
        summary: `Ces références sont physiquement disponibles mais leur prix de vente FCFA est à 0, ce qui ralentit la facturation au guichet.`,
        bestPracticeTip:
          'Renseignez systématiquement un prix de vente catalogue sur chaque pièce en stock pour sécuriser les encaissements et éviter les erreurs manuelles.',
        impactMetric: `${missingSalePrice.reduce((s, x) => s + x.qty, 0)} pièce${missingSalePrice.reduce((s, x) => s + x.qty, 0) > 1 ? 's' : ''} concernée${missingSalePrice.reduce((s, x) => s + x.qty, 0) > 1 ? 's' : ''}`,
        affectedCount: missingSalePrice.length,
        affectedItems: missingSalePrice.slice(0, 12).map(({ art, qty }) => ({
          id: art.id,
          reference: art.mainReference,
          label: art.designation,
          detail: `Stock: ${qty} ${art.unit} · Prix vente: 0 FCFA`,
          articleId: art.id,
        })),
        primaryAction: {
          type: 'NAVIGATE_CATALOG',
          label: 'Compléter les prix au catalogue',
        },
      });
    }
  }

  // Rule 6: In-stock articles missing purchasePrice (strictly gated by canViewPurchasePrices)
  if (permissions.canManageCatalog && permissions.canViewPurchasePrices) {
    const missingPurchasePrice: Array<{ art: Article; qty: number }> = [];
    for (const art of activeArticles) {
      const qty = effectiveWarehouseId
        ? scopedQtyByArticle.get(art.id) || 0
        : totalQtyByArticle.get(art.id) || 0;
      if (qty <= 0) continue;

      const hasOfferCost = (art.brandOffers || []).some((o) => (Number(o.purchasePrice) || 0) > 0);
      if ((Number(art.purchasePrice) || 0) <= 0 && !hasOfferCost) {
        missingPurchasePrice.push({ art, qty });
      }
    }

    if (missingPurchasePrice.length > 0) {
      recommendations.push({
        id: 'catalog_missing_purchase_price',
        domain: 'CATALOG',
        priority: 'WARNING',
        title: `${missingPurchasePrice.length} référence${missingPurchasePrice.length > 1 ? 's' : ''} en stock sans prix d'achat AED`,
        summary: `L'absence de coût d'achat fausse la valorisation globale du stock et le calcul des marges bénéficiaires.`,
        bestPracticeTip:
          'Renseignez le prix d’achat fournisseur (AED) dès la réception afin de fiabiliser vos bilans de rentabilité.',
        impactMetric: `${missingPurchasePrice.length} réf. non valorisée${missingPurchasePrice.length > 1 ? 's' : ''}`,
        affectedCount: missingPurchasePrice.length,
        affectedItems: missingPurchasePrice.slice(0, 12).map(({ art, qty }) => ({
          id: art.id,
          reference: art.mainReference,
          label: art.designation,
          detail: `Stock: ${qty} ${art.unit} · Coût d'achat manquant`,
          articleId: art.id,
        })),
        primaryAction: {
          type: 'NAVIGATE_CATALOG',
          label: 'Mettre à jour les coûts',
        },
      });
    }
  }

  // Rule 7: In-stock articles missing physical shelf/rack location
  if (permissions.canManageCatalog || permissions.canManageStockMovements) {
    const missingLocation: Array<{ art: Article; qty: number }> = [];
    for (const art of activeArticles) {
      const qty = effectiveWarehouseId
        ? scopedQtyByArticle.get(art.id) || 0
        : totalQtyByArticle.get(art.id) || 0;
      if (qty <= 0) continue;

      const hasArticleLoc =
        isMeaningfulLocation(art.defaultLocation) ||
        isMeaningfulLocation(art.rack) ||
        isMeaningfulLocation(art.shelf) ||
        isMeaningfulLocation(art.bin);

      const relevantStocks = (stockRecordsByArticle.get(art.id) || []).filter(
        (s) => (!effectiveWarehouseId || s.warehouseId === effectiveWarehouseId) && (s.quantity || 0) > 0
      );

      const hasStockLoc = relevantStocks.some(
        (s) =>
          isMeaningfulLocation(s.shelfLocation) ||
          (s.locationSlots || []).some((sl) => (sl.quantity || 0) > 0 && isMeaningfulLocation(sl.location)) ||
          Object.values(s.brandLocations || {}).some((loc) => isMeaningfulLocation(loc))
      );

      if (!hasArticleLoc && !hasStockLoc) {
        missingLocation.push({ art, qty });
      }
    }

    if (missingLocation.length > 0) {
      recommendations.push({
        id: 'catalog_missing_location',
        domain: 'CATALOG',
        priority: 'OPTIMIZATION',
        title: `${missingLocation.length} pièce${missingLocation.length > 1 ? 's' : ''} en stock sans emplacement rayon`,
        summary: `Ces articles disponibles n'ont aucun rayonnage, étagère ou case renseigné, ce qui ralentit le picking et les inventaires.`,
        bestPracticeTip:
          'Attribuez un emplacement précis (travée / étagère / case) lors de chaque mise en rayon pour accélérer le service comptoir.',
        impactMetric: `${missingLocation.length} réf. sans adresse`,
        affectedCount: missingLocation.length,
        affectedItems: missingLocation.slice(0, 12).map(({ art, qty }) => ({
          id: art.id,
          reference: art.mainReference,
          label: art.designation,
          detail: `Stock: ${qty} ${art.unit} · Emplacement non renseigné`,
          articleId: art.id,
        })),
        primaryAction: {
          type: 'NAVIGATE_CATALOG',
          label: 'Renseigner les emplacements',
        },
      });
    }
  }

  // Rule 8: Potential duplicate references in catalog
  if (permissions.canManageCatalog) {
    const byNormMain = new Map<string, Article[]>();
    for (const art of activeArticles) {
      const k = normalizeRefKey(art.mainReference);
      if (!k) continue;
      const list = byNormMain.get(k) || [];
      list.push(art);
      byNormMain.set(k, list);
    }

    const dupItems: PracticeAffectedItem[] = [];
    const seenDupIds = new Set<string>();

    for (const [, group] of byNormMain.entries()) {
      if (group.length > 1) {
        for (const art of group) {
          if (seenDupIds.has(art.id)) continue;
          seenDupIds.add(art.id);
          dupItems.push({
            id: `dup_main_${art.id}`,
            reference: art.mainReference,
            label: art.designation,
            detail: `Doublon de référence principale (${group.length} fiches identiques)`,
            articleId: art.id,
          });
        }
      }
    }

    // Cross-reference overlap: mainReference of A appears in equivalentReferences of B
    for (const art of activeArticles) {
      for (const eq of art.equivalentReferences || []) {
        const eqNorm = normalizeRefKey(eq);
        if (!eqNorm) continue;
        const matches = byNormMain.get(eqNorm);
        if (!matches) continue;
        for (const other of matches) {
          if (other.id === art.id) continue;
          const pairId = [art.id, other.id].sort().join('__');
          if (seenDupIds.has(pairId)) continue;
          seenDupIds.add(pairId);
          dupItems.push({
            id: `dup_eq_${pairId}`,
            reference: `${art.mainReference} ↔ ${other.mainReference}`,
            label: art.designation,
            detail: `Référence ${other.mainReference} présente dans les équivalences de ${art.mainReference}`,
            articleId: art.id,
          });
        }
      }
    }

    if (dupItems.length > 0) {
      recommendations.push({
        id: 'catalog_potential_duplicates',
        domain: 'CATALOG',
        priority: 'OPTIMIZATION',
        title: `${dupItems.length} doublon${dupItems.length > 1 ? 's' : ''} ou chevauchement${dupItems.length > 1 ? 's' : ''} de référence détecté${dupItems.length > 1 ? 's' : ''}`,
        summary: `Plusieurs fiches partagent la même référence normalisée ou se recoupent via leurs références équivalentes.`,
        bestPracticeTip:
          'Fusionnez ou archivez les fiches en doublon afin de regrouper l’historique de vente et d’éviter les ruptures artificielles.',
        impactMetric: `${dupItems.length} conflit${dupItems.length > 1 ? 's' : ''} catalogue`,
        affectedCount: dupItems.length,
        affectedItems: dupItems.slice(0, 12),
        primaryAction: {
          type: 'NAVIGATE_CATALOG',
          label: 'Vérifier au catalogue',
        },
      });
    }
  }

  // ==========================================================================
  // DOMAIN 3: CAISSE, CRÉANCES CLIENTS & RELANCES DEVIS
  // ==========================================================================

  // Rule 9: Cash session open > 24 hours without closure
  if (permissions.canManageCash) {
    const overdueSessions = cashSessions.filter((cs) => {
      if (cs.status !== 'OPEN') return false;
      const openedMs = new Date(cs.openedAt).getTime();
      if (!Number.isFinite(openedMs)) return false;
      return nowMs - openedMs > 24 * HOUR_MS;
    });

    if (overdueSessions.length > 0) {
      const oldest = overdueSessions[0];
      const hoursOpen = Math.floor((nowMs - new Date(oldest.openedAt).getTime()) / HOUR_MS);
      recommendations.push({
        id: 'finance_cash_session_overdue',
        domain: 'FINANCE',
        priority: 'CRITICAL',
        title: `Session de caisse ouverte depuis ${hoursOpen} h sans clôture`,
        summary: `La session ${oldest.id} ouverte par ${oldest.openedByUserName} dépasse 24 heures d'activité continue.`,
        bestPracticeTip:
          'Clôturez la caisse à chaque fin de journée avec comptage physique des espèces pour détecter immédiatement tout écart de tiroir.',
        impactMetric: `${hoursOpen} h ouverte`,
        affectedCount: overdueSessions.length,
        affectedItems: overdueSessions.map((cs) => ({
          id: cs.id,
          reference: cs.id,
          label: cs.warehouseName || 'Caisse Centrale',
          detail: `Ouverte par ${cs.openedByUserName} · Solde théorique: ${formatFCFA(cs.theoreticalCash)}`,
        })),
        primaryAction: {
          type: 'NAVIGATE_CASH',
          label: 'Clôturer la caisse',
        },
      });
    } else if (!cashSessions.some((cs) => cs.status === 'OPEN')) {
      // Rule 10a: No open cash session currently
      recommendations.push({
        id: 'finance_no_open_cash_session',
        domain: 'FINANCE',
        priority: 'WARNING',
        title: `Aucune session de caisse ouverte actuellement`,
        summary: `Ouvrez une session de caisse avec le fond de tiroir du jour avant d'encaisser des ventes ou règlements clients.`,
        bestPracticeTip:
          'Démarrer la journée par l’ouverture de caisse garantit que chaque encaissement espèces et mobile money est rapproché automatiquement.',
        impactMetric: `Caisse fermée`,
        affectedCount: 1,
        affectedItems: [],
        primaryAction: {
          type: 'NAVIGATE_CASH',
          label: 'Ouvrir la caisse',
        },
      });
    }
  }

  // Rule 10b: Pending counter sales drafts older than 24h
  if (permissions.canSell && pendingSales.length > 0) {
    const staleDrafts = pendingSales.filter((d) => {
      const ts = new Date(d.updatedAt || d.createdAt).getTime();
      return Number.isFinite(ts) && nowMs - ts > 24 * HOUR_MS;
    });

    if (staleDrafts.length > 0) {
      const totalDraftValue = staleDrafts.reduce((sum, d) => sum + (Number(d.netTotal) || 0), 0);
      recommendations.push({
        id: 'finance_stale_pending_sales',
        domain: 'FINANCE',
        priority: 'WARNING',
        title: `${staleDrafts.length} vente${staleDrafts.length > 1 ? 's' : ''} en attente depuis plus de 24 h`,
        summary: `Des paniers mis en attente au guichet n'ont pas été finalisés ni annulés.`,
        bestPracticeTip:
          'Soldez ou supprimez les ventes en attente de plus de 24 h pour éviter d’oublier une facturation client ou de garder des paniers obsolètes.',
        impactMetric: formatFCFA(totalDraftValue),
        affectedCount: staleDrafts.length,
        affectedItems: staleDrafts.slice(0, 12).map((d) => ({
          id: d.id,
          reference: d.orderRef || d.id.slice(0, 8),
          label: d.customerDisplayName || d.walkInName || 'Client comptoir',
          detail: `${d.items.length} article${d.items.length > 1 ? 's' : ''} · ${formatFCFA(d.netTotal)}`,
        })),
        primaryAction: {
          type: 'NAVIGATE_NEW_SALE',
          label: 'Reprendre au guichet',
        },
      });
    }
  }

  // Rule 11: Customer receivables risk (credit limit exceeded or overdue unpaid invoices > 30d)
  if (permissions.canManageCustomers && customers.length > 0) {
    const creditMap = computeEffectiveSaleCreditMap(customers, sales, payments);
    const riskyCustomers: Array<{
      customer: Customer;
      creance: number;
      overLimit: boolean;
      oldestOverdueDays: number;
    }> = [];

    for (const c of customers) {
      const summary = getCustomerCreditSummary(c, sales, payments, customers);
      if (summary.creance <= 0) continue;

      const limit = Number(c.creditLimit) || 0;
      const overLimit = limit > 0 && summary.creance > limit;
      const allowedDays = Math.max(15, Number(c.paymentTermsDays) || 30);

      let oldestOverdueDays = 0;
      for (const s of summary.creditSales) {
        const info = creditMap.get(s.id);
        if (!info || info.effectiveRemainingDue <= 0) continue;
        const saleMs = new Date(s.date).getTime();
        if (!Number.isFinite(saleMs)) continue;
        const ageDays = Math.floor((nowMs - saleMs) / DAY_MS);
        if (ageDays > allowedDays && ageDays > oldestOverdueDays) {
          oldestOverdueDays = ageDays;
        }
      }

      if (overLimit || oldestOverdueDays > 0) {
        riskyCustomers.push({
          customer: c,
          creance: summary.creance,
          overLimit,
          oldestOverdueDays,
        });
      }
    }

    riskyCustomers.sort((a, b) => {
      if (a.overLimit !== b.overLimit) return a.overLimit ? -1 : 1;
      return b.creance - a.creance;
    });

    if (riskyCustomers.length > 0) {
      const totalRiskFcfa = riskyCustomers.reduce((s, r) => s + r.creance, 0);
      const hasOverLimit = riskyCustomers.some((r) => r.overLimit);
      recommendations.push({
        id: 'finance_customer_receivables_risk',
        domain: 'FINANCE',
        priority: hasOverLimit ? 'CRITICAL' : 'WARNING',
        title: `${riskyCustomers.length} compte${riskyCustomers.length > 1 ? 's' : ''} client${riskyCustomers.length > 1 ? 's' : ''} à relancer en priorité`,
        summary: `${hasOverLimit ? 'Plafond de crédit dépassé ou ' : ''}créances échues dépassant le délai de règlement autorisé.`,
        bestPracticeTip:
          'Planifiez une relance encaissement avant tout nouvel enlèvement à crédit pour protéger votre trésorerie.',
        impactMetric: `${formatFCFA(totalRiskFcfa)} exposés`,
        affectedCount: riskyCustomers.length,
        affectedItems: riskyCustomers.slice(0, 12).map((r) => ({
          id: r.customer.id,
          reference: r.customer.code || 'CLI',
          label: r.customer.name,
          detail: [
            `Créance: ${formatFCFA(r.creance)}`,
            r.overLimit && r.customer.creditLimit
              ? `Plafond dépassé (${formatFCFA(r.customer.creditLimit)})`
              : null,
            r.oldestOverdueDays > 0 ? `Facture échue (${r.oldestOverdueDays} j)` : null,
          ]
            .filter(Boolean)
            .join(' · '),
        })),
        primaryAction: {
          type: 'NAVIGATE_CUSTOMERS',
          label: 'Gérer les créances clients',
        },
      });
    }
  }

  // Rule 12: Direction payment confirmations pending
  if (isLeadership || (permissions.canManageCustomers && permissions.canViewReports)) {
    const pendingDirectionPayments = payments.filter(
      (p) => p.directionConfirmationStatus === 'PENDING' && (Number(p.amount) || 0) > 0
    );
    if (pendingDirectionPayments.length > 0) {
      const totalAmt = pendingDirectionPayments.reduce((s, p) => s + (Number(p.amount) || 0), 0);
      recommendations.push({
        id: 'finance_direction_confirmations_pending',
        domain: 'FINANCE',
        priority: 'WARNING',
        title: `${pendingDirectionPayments.length} règlement${pendingDirectionPayments.length > 1 ? 's' : ''} Direction en attente de confirmation`,
        summary: `Des paiements enregistrés via la Direction attendent votre validation définitive.`,
        bestPracticeTip:
          'Confirmez rapidement les encaissements Direction afin de maintenir les relevés clients et la trésorerie parfaitement alignés.',
        impactMetric: formatFCFA(totalAmt),
        affectedCount: pendingDirectionPayments.length,
        affectedItems: pendingDirectionPayments.slice(0, 12).map((p) => ({
          id: p.id,
          reference: p.reference || p.id.slice(0, 10),
          label: p.customerName || 'Client',
          detail: `${formatFCFA(p.amount)} · saisi par ${p.userName}`,
        })),
        primaryAction: {
          type: 'NAVIGATE_CUSTOMERS',
          label: 'Confirmer les règlements',
        },
      });
    }
  }

  // Rule 13: Open quotes awaiting follow-up
  if (permissions.canManageQuotes && quotes.length > 0) {
    const followUpDays = Math.max(1, Number(loyaltyPolicy?.quoteFollowUpDays) || 7);
    const staleQuotes = quotes.filter((q) => {
      if (q.status !== 'DRAFT' && q.status !== 'SENT') return false;
      if (effectiveWarehouseId && q.warehouseId !== effectiveWarehouseId) return false;
      const createdMs = new Date(q.date || q.createdAt).getTime();
      const validUntilMs = q.validUntil ? new Date(q.validUntil).getTime() : NaN;
      const isOld = Number.isFinite(createdMs) && nowMs - createdMs >= followUpDays * DAY_MS;
      const isExpiringSoon =
        Number.isFinite(validUntilMs) && validUntilMs - nowMs <= 2 * DAY_MS;
      return isOld || isExpiringSoon;
    });

    if (staleQuotes.length > 0) {
      const totalQuoteAmount = staleQuotes.reduce((s, q) => s + (Number(q.totalAmount) || 0), 0);
      recommendations.push({
        id: 'finance_quotes_followup',
        domain: 'FINANCE',
        priority: 'OPTIMIZATION',
        title: `${staleQuotes.length} devis / proforma${staleQuotes.length > 1 ? 's' : ''} à relancer`,
        summary: `Ces offres commerciales dépassent ${followUpDays} jours sans conversion ou approchent de leur date d'expiration.`,
        bestPracticeTip:
          'Relancez chaque devis sous quelques jours pour augmenter le taux de transformation en ventes fermes.',
        impactMetric: `${formatFCFA(totalQuoteAmount)} en jeu`,
        affectedCount: staleQuotes.length,
        affectedItems: staleQuotes.slice(0, 12).map((q) => {
          const ageDays = Math.max(
            0,
            Math.floor((nowMs - new Date(q.date || q.createdAt).getTime()) / DAY_MS)
          );
          return {
            id: q.id,
            reference: q.quoteNumber,
            label: q.customerName,
            detail: `${formatFCFA(q.totalAmount)} · émis il y a ${ageDays} j`,
          };
        }),
        primaryAction: {
          type: 'NAVIGATE_QUOTES',
          label: 'Relancer les devis',
        },
      });
    }
  }

  // ==========================================================================
  // DOMAIN 4: ACHATS FOURNISSEURS, STOCK DORMANT & INVENTAIRES
  // ==========================================================================

  // Rule 14: Late or long-open supplier orders
  if (permissions.canManagePurchases && supplierOrders.length > 0) {
    const overdueOrders = supplierOrders.filter((o) => {
      if (
        o.status !== 'TO_ORDER' &&
        o.status !== 'ORDERED' &&
        o.status !== 'PARTIALLY_RECEIVED'
      ) {
        return false;
      }
      if (effectiveWarehouseId && o.targetWarehouseId !== effectiveWarehouseId) return false;

      if (o.expectedDeliveryDate) {
        const expMs = new Date(o.expectedDeliveryDate).getTime();
        if (Number.isFinite(expMs) && nowMs > expMs) return true;
      }
      const refDateMs = new Date(o.orderedAt || o.date || o.createdAt).getTime();
      return Number.isFinite(refDateMs) && nowMs - refDateMs > 14 * DAY_MS;
    });

    if (overdueOrders.length > 0) {
      overdueOrders.sort((a, b) => {
        const aMs = new Date(a.expectedDeliveryDate || a.orderedAt || a.date).getTime() || 0;
        const bMs = new Date(b.expectedDeliveryDate || b.orderedAt || b.date).getTime() || 0;
        return aMs - bMs;
      });
      const mostUrgent = overdueOrders[0];
      recommendations.push({
        id: 'procurement_late_supplier_orders',
        domain: 'PROCUREMENT',
        priority: 'WARNING',
        title: `${overdueOrders.length} commande${overdueOrders.length > 1 ? 's' : ''} fournisseur${overdueOrders.length > 1 ? 's' : ''} en retard ou à réceptionner`,
        summary: `Des commandes engagées dépassent leur délai prévu ou restent en réception partielle sans clôture.`,
        bestPracticeTip:
          'Relancez le fournisseur ou enregistrez la réception dès l’arrivée des colis pour remettre les pièces en stock vendable.',
        impactMetric: `${overdueOrders.length} commande${overdueOrders.length > 1 ? 's' : ''} ouverte${overdueOrders.length > 1 ? 's' : ''}`,
        affectedCount: overdueOrders.length,
        affectedItems: overdueOrders.slice(0, 12).map((o) => ({
          id: o.id,
          reference: o.orderNumber,
          label: o.supplierName,
          detail: `${o.targetWarehouseName} · ${o.items.length} réf. · Statut: ${o.status === 'PARTIALLY_RECEIVED' ? 'Réception partielle' : o.status === 'TO_ORDER' ? 'À commander' : 'Commandée'}`,
          orderId: o.id,
        })),
        primaryAction: {
          type: 'NAVIGATE_PURCHASE_ORDERS',
          label: `Suivre ${mostUrgent.orderNumber}`,
          orderId: mostUrgent.id,
        },
      });
    }
  }

  // Rule 15: Dormant stock (> 90 days without sale & article older than 90 days)
  if (permissions.canManagePurchases || permissions.canViewReports) {
    const dormantItems: Array<{
      art: Article;
      qty: number;
      aedValue: number;
      fcfaValue: number;
    }> = [];

    for (const art of activeArticles) {
      const qty = effectiveWarehouseId
        ? scopedQtyByArticle.get(art.id) || 0
        : totalQtyByArticle.get(art.id) || 0;
      if (qty <= 0) continue;

      const createdMs = new Date(art.createdAt).getTime();
      if (Number.isFinite(createdMs) && createdMs > ninetyDaysAgoMs) continue;

      const lastSaleMs = lastSaleMsByArticle.get(art.id) || 0;
      if (lastSaleMs >= ninetyDaysAgoMs) continue;

      dormantItems.push({
        art,
        qty,
        aedValue: qty * (Number(art.purchasePrice) || 0),
        fcfaValue: qty * (Number(art.salePrice) || 0),
      });
    }

    dormantItems.sort((a, b) =>
      permissions.canViewPurchasePrices
        ? b.aedValue - a.aedValue || b.qty - a.qty
        : b.fcfaValue - a.fcfaValue || b.qty - a.qty
    );

    if (dormantItems.length >= 3) {
      const totalAed = dormantItems.reduce((s, d) => s + d.aedValue, 0);
      const totalUnits = dormantItems.reduce((s, d) => s + d.qty, 0);
      const impactMetric =
        permissions.canViewPurchasePrices && totalAed > 0
          ? `${formatAED(totalAed)} immobilisés`
          : `${totalUnits} pièce${totalUnits > 1 ? 's' : ''} dormante${totalUnits > 1 ? 's' : ''}`;

      recommendations.push({
        id: 'procurement_dormant_stock',
        domain: 'PROCUREMENT',
        priority: 'OPTIMIZATION',
        title: `${dormantItems.length} référence${dormantItems.length > 1 ? 's' : ''} en stock dormant (> 90 jours sans vente)`,
        summary: `${totalUnits} pièces en stock n'ont enregistré aucune sortie commerciale depuis plus de 3 mois.`,
        bestPracticeTip:
          'Identifiez ces références avant vos prochains achats pour éviter de recommander du stock dormant et proposer des offres ciblées.',
        impactMetric,
        affectedCount: dormantItems.length,
        affectedItems: dormantItems.slice(0, 12).map((d) => ({
          id: d.art.id,
          reference: d.art.mainReference,
          label: d.art.designation,
          detail: permissions.canViewPurchasePrices
            ? `Stock: ${d.qty} ${d.art.unit} · Valeur achat: ${formatAED(d.aedValue)}`
            : `Stock: ${d.qty} ${d.art.unit} · Valeur vente: ${formatFCFA(d.fcfaValue)}`,
          articleId: d.art.id,
        })),
        primaryAction: {
          type: 'NAVIGATE_REPORTS',
          label: 'Analyser le stock dormant',
        },
      });
    }
  }

  // Rule 16: Open inventory sessions left in DRAFT / COUNTING > 48h
  if (permissions.canManageInventory && inventories.length > 0) {
    const staleInventories = inventories.filter((inv) => {
      if (inv.status !== 'DRAFT' && inv.status !== 'COUNTING') return false;
      if (effectiveWarehouseId && inv.warehouseId !== effectiveWarehouseId) return false;
      const ts = new Date(inv.updatedAt || inv.createdAt || inv.date).getTime();
      return Number.isFinite(ts) && nowMs - ts > 48 * HOUR_MS;
    });

    if (staleInventories.length > 0) {
      recommendations.push({
        id: 'procurement_open_inventories',
        domain: 'PROCUREMENT',
        priority: 'WARNING',
        title: `${staleInventories.length} inventaire${staleInventories.length > 1 ? 's' : ''} physique${staleInventories.length > 1 ? 's' : ''} ouvert${staleInventories.length > 1 ? 's' : ''} depuis plus de 48 h`,
        summary: `Un inventaire laissé en cours pendant plusieurs jours cumule des mouvements qui faussent les écarts de comptage.`,
        bestPracticeTip:
          'Finalisez et validez rapidement chaque session d’inventaire physique (ou annulez-la si abandonnée) pour garder des stocks fiables.',
        impactMetric: `${staleInventories.length} session${staleInventories.length > 1 ? 's' : ''} en suspens`,
        affectedCount: staleInventories.length,
        affectedItems: staleInventories.slice(0, 12).map((inv) => ({
          id: inv.id,
          reference: inv.code,
          label: warehouseMap.get(inv.warehouseId)?.name || inv.warehouseId,
          detail: `Superviseur: ${inv.supervisor} · ${inv.items.length} ligne${inv.items.length > 1 ? 's' : ''}`,
        })),
        primaryAction: {
          type: 'NAVIGATE_INVENTORY',
          label: 'Reprendre l’inventaire',
        },
      });
    }
  }

  // Rule 17: Stock freeze mode left active
  if (isStockFrozen && (isLeadership || permissions.canManageStockMovements)) {
    recommendations.push({
      id: 'procurement_stock_frozen_active',
      domain: 'PROCUREMENT',
      priority: 'CRITICAL',
      title: `Mode Gel de Stock actuellement activé`,
      summary: `Les ventes enregistrées tant que le gel est actif ne déduisent pas le stock physique réel.`,
      bestPracticeTip:
        'Désactivez le Mode Gel dès la fin de vos rétro-saisies historiques afin que les ventes courantes déduisent à nouveau les stocks en temps réel.',
      impactMetric: `Déductions bloquées`,
      affectedCount: 1,
      affectedItems: [],
      primaryAction: {
        type: 'UNFREEZE_STOCK',
        label: 'Désactiver le gel de stock',
      },
    });
  }

  // Deterministic sort: CRITICAL -> WARNING -> OPTIMIZATION, then affectedCount desc
  recommendations.sort((a, b) => {
    const pDiff = PRIORITY_WEIGHT[b.priority] - PRIORITY_WEIGHT[a.priority];
    if (pDiff !== 0) return pDiff;
    return b.affectedCount - a.affectedCount;
  });

  return recommendations;
}
