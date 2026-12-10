import React, { useState, useMemo, useEffect, useDeferredValue, useRef } from 'react';
import { useStock } from '../../context/StockContext';
import {
  ALL_ARTICLE_CATEGORIES,
  Article,
  ArticleCategory,
  Warehouse,
  WarehouseStock,
} from '../../types';
import { formatAED, formatDate, formatFCFA, exportToCSV } from '../../utils/formatters';
import {
  Building2,
  Plus,
  Edit2,
  Phone,
  MapPin,
  User,
  Boxes,
  CheckCircle,
  Eye,
  Trash2,
  AlertTriangle,
  X,
  ShieldAlert,
  Search,
  ChevronLeft,
  ChevronRight,
  BookOpen,
  List,
  FileSpreadsheet,
  Download,
  ArrowDownLeft,
  ArrowUpRight,
  ArrowLeftRight,
  Filter,
  LayoutGrid,
  LayoutList,
  Image as ImageIcon,
  ImageOff,
  ShoppingBag,
  ExternalLink,
  CheckCircle2,
  ArrowUpDown,
  ArrowUp,
  ArrowDown,
  Printer,
  Tag,
  CheckSquare,
  Square,
  Clock,
  ChevronDown,
  ClipboardList,
  ShieldCheck,
} from 'lucide-react';
import { WarehouseFormModal } from './WarehouseFormModal';
import { BinLabelsPrintModal } from './BinLabelsPrintModal';
import { BulkLocationModal } from './BulkLocationModal';
import { StockIntegrityModal } from './StockIntegrityModal';
import { ArticleDetailModal } from '../catalog/ArticleDetailModal';
import { ArticleFormModal } from '../catalog/ArticleFormModal';
import { QuickStockEditModal } from '../catalog/QuickStockEditModal';
import { QuickPricingModal } from '../catalog/QuickPricingModal';
import { ImportCatalogModal } from '../catalog/ImportCatalogModal';
import { TransferPrefillPayload } from '../movements/StockTransferModal';
import { RowActionsMenu } from '../common/RowActionsMenu';
import { OrderStatusBadge } from '../common/OrderStatusBadge';
import { SearchField } from '../common/SearchField';
import { ConfirmModal } from '../common/ConfirmModal';
import { scoreArticleByScope } from '../../utils/fuzzySearch';
import {
  cleanBrandName,
  getArticleBrandOffers,
  getEffectiveArticleBrandOffers,
  getBrandStockAcrossWarehouses,
  getBrandLocation,
  getBrandInvoiceNumber,
  getWarehouseBrandLocationSlots,
  formatSlotDisplayLabel,
} from '../../utils/articleHelpers';
import { extractMissingPriceRows, hasMissingSalePrice } from '../../utils/pricingHelpers';

type StockStatusFilterValue =
  | 'ALL'
  | 'IN_STOCK'
  | 'LOW'
  | 'OUT'
  | 'NO_PRICE'
  | 'REBALANCE'
  | 'MULTI_SLOT'
  | 'DORMANT';

const STOCK_JUMP_FILTER_KEY = 'equipstock_stock_jump_filter';

interface WarehouseListViewProps {
  viewMode?: 'stock' | 'warehouses';
  onOpenStockIn: (articleId?: string) => void;
  onOpenStockOut: (articleId?: string) => void;
  onOpenTransfer?: (prefill?: TransferPrefillPayload) => void;
  onNavigateToWarehouses?: () => void;
  onNavigateToStock?: () => void;
  onOpenPurchaseOrder?: (articleId?: string, brand?: string) => void;
  onNavigateToPurchaseOrder?: (orderId: string) => void;
  openImportTrigger?: number;
  exportStockTrigger?: number;
}

export const WarehouseListView: React.FC<WarehouseListViewProps> = ({
  viewMode = 'stock',
  onOpenStockIn,
  onOpenStockOut,
  onOpenTransfer,
  onNavigateToStock,
  onOpenPurchaseOrder,
  onNavigateToPurchaseOrder,
  openImportTrigger = 0,
  exportStockTrigger = 0,
}) => {
  const {
    warehouses,
    articles,
    stocks,
    movements,
    sales,
    companyInfo,
    selectedWarehouseId,
    setSelectedWarehouseId,
    boutiqueWarehouseId,
    getBoutiqueMinThreshold,
    addToReplenishmentQueue,
    updateStockLocationInWarehouse,
    createWarehouse,
    updateWarehouse,
    deleteWarehouse,
    updateArticle,
    deleteArticle,
    removeZeroStockBrand,
    purgeAllZeroStockBrands,
    runStockIntegrityAudit,
    currentUser,
    currentPermissions,
    getStockForArticleAndWarehouse,
    getTotalStockForArticle,
    getActiveOrderForArticle,
    getArticleById,
    showProductImages,
    toggleProductImages,
  } = useStock();

  const [isFormOpen, setIsFormOpen] = useState(false);
  const [editingWarehouse, setEditingWarehouse] = useState<Warehouse | null>(null);
  const [selectedArticleDetail, setSelectedArticleDetail] = useState<Article | null>(null);
  const [editingArticleFromStock, setEditingArticleFromStock] = useState<Article | null>(null);
  const [quickEditTarget, setQuickEditTarget] = useState<{
    article: Article;
    brand?: string;
  } | null>(null);
  const [isStockImportOpen, setIsStockImportOpen] = useState(false);
  const [isBinLabelsOpen, setIsBinLabelsOpen] = useState(false);
  const [binLabelsTargetArticles, setBinLabelsTargetArticles] = useState<Article[] | null>(null);
  const [isBulkLocationOpen, setIsBulkLocationOpen] = useState(false);
  const [showExportMenu, setShowExportMenu] = useState(false);
  const exportMenuRef = useRef<HTMLDivElement | null>(null);

  const [stockSearchQuery, setStockSearchQuery] = useState('');
  const deferredStockSearchQuery = useDeferredValue(stockSearchQuery);
  const [selectedBrand, setSelectedBrand] = useState<string>('ALL');
  const [selectedCategory, setSelectedCategory] = useState<'ALL' | ArticleCategory>('ALL');
  const [selectedLocationFilter, setSelectedLocationFilter] = useState<string>('ALL');
  const [stockStatusFilter, setStockStatusFilter] = useState<StockStatusFilterValue>('ALL');
  const [selectedArticleIds, setSelectedArticleIds] = useState<Set<string>>(() => new Set());
  const [isQuickPricingOpen, setIsQuickPricingOpen] = useState(false);
  const [sortField, setSortField] = useState<
    | 'reference'
    | 'designation'
    | 'brand'
    | 'quantity'
    | 'location'
    | 'invoiceNumber'
    | 'purchasePrice'
    | 'salePrice'
    | 'minStockThreshold'
    | null
  >(null);
  const [sortDirection, setSortDirection] = useState<'asc' | 'desc'>('asc');

  const [warehouseToDelete, setWarehouseToDelete] = useState<Warehouse | null>(null);
  const [articleToDelete, setArticleToDelete] = useState<Article | null>(null);
  const [brandToDelete, setBrandToDelete] = useState<{ article: Article; brand: string } | null>(
    null
  );
  const [isPurgeBrandsConfirmOpen, setIsPurgeBrandsConfirmOpen] = useState(false);
  const [isIntegrityModalOpen, setIsIntegrityModalOpen] = useState(false);
  const [deleteFeedback, setDeleteFeedback] = useState<{
    type: 'success' | 'error';
    message: string;
  } | null>(null);

  const stockIntegritySummary = useMemo(() => {
    const report = runStockIntegrityAudit();
    return {
      totalIssues: report.issues.length,
      criticalCount: report.criticalCount,
      isFrozen: report.isStockFrozen,
    };
  }, [runStockIntegrityAudit]);

  const canDeleteZeroStockBrand =
    currentPermissions.canManageCatalog || currentPermissions.canManageStockMovements;
  const canPurgeZeroStockBrands =
    currentPermissions.canManageCatalog ||
    currentUser.role === 'ADMIN' ||
    currentUser.role === 'RESPONSABLE';

  // Close export dropdown on outside click
  useEffect(() => {
    if (!showExportMenu) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (exportMenuRef.current && !exportMenuRef.current.contains(e.target as Node)) {
        setShowExportMenu(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [showExportMenu]);

  // Apply one-shot filter handoff when jumping from a Warehouse health metric card
  useEffect(() => {
    if (viewMode !== 'stock') return;
    try {
      const raw = sessionStorage.getItem(STOCK_JUMP_FILTER_KEY);
      if (!raw) return;
      sessionStorage.removeItem(STOCK_JUMP_FILTER_KEY);
      const parsed = JSON.parse(raw) as {
        status?: StockStatusFilterValue;
        location?: string;
        category?: 'ALL' | ArticleCategory;
      };
      if (parsed.status) setStockStatusFilter(parsed.status);
      if (parsed.location) setSelectedLocationFilter(parsed.location);
      if (parsed.category) setSelectedCategory(parsed.category);
    } catch {
      // Ignore malformed jump state
    }
  }, [viewMode]);

  // Layout Mode (Ligne vs Grille) & Pagination / Continuous List state for Stock Table
  const [layoutMode, setLayoutMode] = useState<'LINE' | 'GRID'>(() => {
    return (localStorage.getItem('equipstock_stock_layout_mode') as 'LINE' | 'GRID') || 'LINE';
  });
  const [displayMode, setDisplayMode] = useState<'PAGINATION' | 'INFINITE'>(() => {
    return (localStorage.getItem('equipstock_stock_display_mode') as 'PAGINATION' | 'INFINITE') || 'PAGINATION';
  });
  const [pageSize, setPageSize] = useState<number>(() => {
    const saved = Number(localStorage.getItem('equipstock_stock_page_size'));
    return saved && [25, 50, 100, 200].includes(saved) ? saved : 50;
  });
  const [currentPage, setCurrentPage] = useState<number>(1);
  const [infiniteVisibleCount, setInfiniteVisibleCount] = useState<number>(50);
  const loadMoreSentinelRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    localStorage.setItem('equipstock_stock_layout_mode', layoutMode);
  }, [layoutMode]);

  useEffect(() => {
    localStorage.setItem('equipstock_stock_display_mode', displayMode);
  }, [displayMode]);

  useEffect(() => {
    localStorage.setItem('equipstock_stock_page_size', String(pageSize));
    setCurrentPage(1);
    setInfiniteVisibleCount(pageSize);
  }, [pageSize]);

  // Active warehouse to inspect details ('ALL' by default — no warehouse preselected)
  const [inspectedWarehouseId, setInspectedWarehouseId] = useState<string>(
    selectedWarehouseId || 'ALL'
  );

  useEffect(() => {
    setInspectedWarehouseId(selectedWarehouseId || 'ALL');
  }, [selectedWarehouseId]);

  useEffect(() => {
    setCurrentPage(1);
    setInfiniteVisibleCount(pageSize);
  }, [
    deferredStockSearchQuery,
    inspectedWarehouseId,
    selectedBrand,
    selectedCategory,
    selectedLocationFilter,
    stockStatusFilter,
    sortField,
    sortDirection,
    pageSize,
  ]);

  const inspectedWarehouse =
    inspectedWarehouseId === 'ALL'
      ? null
      : warehouses.find((w) => w.id === inspectedWarehouseId) || null;

  // O(1) stocks map by articleId (scoped to active warehouses to guarantee strict parity with totals)
  const stocksByArticleId = useMemo(() => {
    const activeWhIds = new Set(warehouses.map((w) => w.id));
    const map = new Map<string, WarehouseStock[]>();
    for (let i = 0; i < stocks.length; i++) {
      const s = stocks[i];
      if (activeWhIds.size > 0 && !activeWhIds.has(s.warehouseId)) continue;
      const existing = map.get(s.articleId);
      if (existing) {
        existing.push(s);
      } else {
        map.set(s.articleId, [s]);
      }
    }
    return map;
  }, [stocks, warehouses]);

  // Unique brands across all articles and stock records
  const uniqueBrands = useMemo(() => {
    const set = new Set<string>();
    articles.forEach((a) => {
      const primary = cleanBrandName(a.brand);
      if (primary) set.add(primary);
      a.brandOffers?.forEach((bo) => {
        const b = cleanBrandName(bo.brand);
        if (b) set.add(b);
      });
    });
    return Array.from(set).sort();
  }, [articles]);

  // Count all named brands across active articles whose global stock across all active warehouses is 0
  const zeroStockBrandsSummary = useMemo(() => {
    let brandCount = 0;
    let articlesCount = 0;
    for (let i = 0; i < articles.length; i++) {
      const art = articles[i];
      if (art.status === 'archived') continue;
      const artStocks = stocksByArticleId.get(art.id) || [];
      const offers = getEffectiveArticleBrandOffers(art, artStocks);
      const seen = new Set<string>();
      let artZeroCount = 0;
      for (const offer of offers) {
        const cb = cleanBrandName(offer.brand);
        if (!cb) continue;
        const norm = cb.toLowerCase();
        if (seen.has(norm)) continue;
        seen.add(norm);
        const globalQty = getBrandStockAcrossWarehouses(artStocks, art, cb, null);
        if (globalQty <= 0) {
          artZeroCount++;
        }
      }
      if (artZeroCount > 0) {
        brandCount += artZeroCount;
        articlesCount++;
      }
    }
    return { brandCount, articlesCount };
  }, [articles, stocksByArticleId]);

  // Precomputed last entry & last sale dates per article for dormant detection & quick insight
  const lastActivityByArticleId = useMemo(() => {
    const map = new Map<
      string,
      { lastInDate?: string; lastInTs: number; lastSaleDate?: string; lastSaleTs: number }
    >();

    for (let i = 0; i < movements.length; i++) {
      const m = movements[i];
      const ts = new Date(m.date).getTime() || 0;
      if (!ts) continue;
      const cur = map.get(m.articleId) || { lastInTs: 0, lastSaleTs: 0 };
      if (m.type === 'ENTREE' || m.type === 'TRANSFERT') {
        if (ts > cur.lastInTs) {
          cur.lastInTs = ts;
          cur.lastInDate = m.date;
        }
      } else if (m.type === 'SORTIE') {
        if (ts > cur.lastSaleTs) {
          cur.lastSaleTs = ts;
          cur.lastSaleDate = m.date;
        }
      }
      map.set(m.articleId, cur);
    }

    for (let i = 0; i < sales.length; i++) {
      const s = sales[i];
      if (s.status === 'CANCELLED') continue;
      const ts = new Date(s.date).getTime() || 0;
      if (!ts) continue;
      for (let j = 0; j < s.items.length; j++) {
        const it = s.items[j];
        const cur = map.get(it.articleId) || { lastInTs: 0, lastSaleTs: 0 };
        if (ts > cur.lastSaleTs) {
          cur.lastSaleTs = ts;
          cur.lastSaleDate = s.date;
        }
        map.set(it.articleId, cur);
      }
    }

    return map;
  }, [movements, sales]);

  const dormantCutoffTs = useMemo(() => Date.now() - 60 * 24 * 60 * 60 * 1000, []);

  // Effective target warehouse for Boutique rebalancing detection
  const effectiveRebalanceTargetWhId = useMemo(() => {
    if (inspectedWarehouseId !== 'ALL') return inspectedWarehouseId;
    if (boutiqueWarehouseId && warehouses.some((w) => w.id === boutiqueWarehouseId)) {
      return boutiqueWarehouseId;
    }
    return warehouses.find((w) => w.isDefault)?.id || warehouses[0]?.id || '';
  }, [inspectedWarehouseId, boutiqueWarehouseId, warehouses]);

  // Detect articles low/out in the target warehouse that have stock available in another warehouse
  const rebalanceInfoByArticleId = useMemo(() => {
    const map = new Map<
      string,
      {
        targetWhId: string;
        targetWhName: string;
        donorWhId: string;
        donorWhName: string;
        donorQty: number;
        targetQty: number;
        suggestedQty: number;
      }
    >();
    if (warehouses.length < 2 || !effectiveRebalanceTargetWhId) return map;
    const targetWh = warehouses.find((w) => w.id === effectiveRebalanceTargetWhId);
    if (!targetWh) return map;

    for (let i = 0; i < articles.length; i++) {
      const art = articles[i];
      if (art.status === 'archived') continue;
      const artStocks = stocksByArticleId.get(art.id) || [];
      const targetRec = artStocks.find((s) => s.warehouseId === targetWh.id);
      const targetQty = Math.max(0, Number(targetRec?.quantity) || 0);
      const threshold = getBoutiqueMinThreshold(art, targetWh.id) || art.minStockThreshold || 0;
      const needsStock = targetQty === 0 || (threshold > 0 && targetQty <= threshold);
      if (!needsStock) continue;

      let bestDonor: { wh: Warehouse; qty: number } | null = null;
      for (const wh of warehouses) {
        if (wh.id === targetWh.id || !wh.isActive) continue;
        const donorRec = artStocks.find((s) => s.warehouseId === wh.id);
        const donorQty = Math.max(0, Number(donorRec?.quantity) || 0);
        if (donorQty > 0 && (!bestDonor || donorQty > bestDonor.qty)) {
          bestDonor = { wh, qty: donorQty };
        }
      }

      if (bestDonor) {
        const desiredTarget = Math.max(2, threshold > 0 ? threshold * 2 : 2);
        const suggestedQty = Math.min(bestDonor.qty, Math.max(1, desiredTarget - targetQty));
        map.set(art.id, {
          targetWhId: targetWh.id,
          targetWhName: targetWh.name,
          donorWhId: bestDonor.wh.id,
          donorWhName: bestDonor.wh.name,
          donorQty: bestDonor.qty,
          targetQty,
          suggestedQty,
        });
      }
    }

    return map;
  }, [articles, stocksByArticleId, warehouses, effectiveRebalanceTargetWhId, getBoutiqueMinThreshold]);

  // Unique physical locations/slots in current scope for Emplacement filter
  const uniqueLocations = useMemo(() => {
    const whFilter = inspectedWarehouseId === 'ALL' ? undefined : inspectedWarehouseId;
    const scopedWhs = whFilter ? warehouses.filter((w) => w.id === whFilter) : warehouses;
    const set = new Set<string>();
    for (let i = 0; i < articles.length; i++) {
      const art = articles[i];
      if (art.status === 'archived') continue;
      const artStocks = stocksByArticleId.get(art.id) || [];
      const offers = getEffectiveArticleBrandOffers(art, artStocks);
      for (const wh of scopedWhs) {
        const stWh = artStocks.find((s) => s.warehouseId === wh.id);
        for (const offer of offers) {
          const slots = getWarehouseBrandLocationSlots(
            stWh,
            art,
            offer.brand,
            wh.id,
            warehouses,
            artStocks
          );
          for (const sl of slots) {
            const label = formatSlotDisplayLabel(sl);
            if (label && label !== 'Non renseigné') {
              set.add(label);
            }
            if (sl.location && sl.location !== 'Non renseigné') {
              set.add(sl.location);
            }
          }
        }
      }
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'fr', { numeric: true }));
  }, [articles, stocksByArticleId, warehouses, inspectedWarehouseId]);

  // Precomputed warehouse card statistics & health indicators
  const warehouseStatsMap = useMemo(() => {
    const map = new Map<
      string,
      {
        totalPieces: number;
        totalValue: number;
        totalSaleValue: number;
        refWithStockCount: number;
        missingLocationCount: number;
        missingPriceCount: number;
        lowOrOutCount: number;
        rebalanceableCount: number;
        topCategories: Array<{ category: string; value: number; pct: number }>;
      }
    >();

    for (const wh of warehouses) {
      let totalPieces = 0;
      let totalValue = 0;
      let totalSaleValue = 0;
      let refWithStockCount = 0;
      let missingLocationCount = 0;
      let missingPriceCount = 0;
      let lowOrOutCount = 0;
      let rebalanceableCount = 0;
      const catValues = new Map<string, number>();

      for (let i = 0; i < articles.length; i++) {
        const art = articles[i];
        if (art.status === 'archived') continue;
        const artStocks = stocksByArticleId.get(art.id) || [];
        const stWh = artStocks.find((s) => s.warehouseId === wh.id);
        const qty = Math.max(0, Number(stWh?.quantity) || 0);
        const threshold = getBoutiqueMinThreshold(art, wh.id) || art.minStockThreshold || 0;

        if (qty > 0) {
          refWithStockCount += 1;
          totalPieces += qty;
          const purchaseVal = qty * (art.purchasePrice || 0);
          const saleVal = qty * (art.salePrice || 0);
          totalValue += purchaseVal;
          totalSaleValue += saleVal;
          catValues.set(art.category, (catValues.get(art.category) || 0) + (purchaseVal || saleVal || qty));

          const loc = getBrandLocation(artStocks, art, art.brand, wh.id, warehouses);
          const hasSlotLoc = Boolean(
            stWh?.locationSlots?.some((sl) => sl.quantity > 0 && sl.location && sl.location !== 'Non renseigné')
          );
          if (!hasSlotLoc && (!loc || loc === 'Non renseigné')) {
            missingLocationCount += 1;
          }

          if (hasMissingSalePrice(art, stWh ? [stWh] : [])) {
            missingPriceCount += 1;
          }
        }

        if (qty === 0 || (threshold > 0 && qty <= threshold)) {
          if (qty > 0 || artStocks.some((other) => other.quantity > 0)) {
            lowOrOutCount += 1;
          }
          const hasOtherStock = artStocks.some(
            (other) => other.warehouseId !== wh.id && other.quantity > 0
          );
          if (hasOtherStock) {
            rebalanceableCount += 1;
          }
        }
      }

      const catTotal = Array.from(catValues.values()).reduce((s, v) => s + v, 0) || 1;
      const topCategories = Array.from(catValues.entries())
        .map(([category, value]) => ({
          category,
          value,
          pct: Math.round((value / catTotal) * 100),
        }))
        .sort((a, b) => b.value - a.value)
        .slice(0, 3);

      map.set(wh.id, {
        totalPieces,
        totalValue,
        totalSaleValue,
        refWithStockCount,
        missingLocationCount,
        missingPriceCount,
        lowOrOutCount,
        rebalanceableCount,
        topCategories,
      });
    }

    return map;
  }, [warehouses, articles, stocksByArticleId, getBoutiqueMinThreshold]);

  const handleToggleSort = (
    field:
      | 'reference'
      | 'designation'
      | 'brand'
      | 'quantity'
      | 'location'
      | 'invoiceNumber'
      | 'purchasePrice'
      | 'salePrice'
      | 'minStockThreshold'
  ) => {
    if (sortField === field) {
      setSortDirection((prev) => (prev === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortField(field);
      setSortDirection('asc');
    }
  };

  const renderSortIcon = (
    field:
      | 'reference'
      | 'designation'
      | 'brand'
      | 'quantity'
      | 'location'
      | 'invoiceNumber'
      | 'purchasePrice'
      | 'salePrice'
      | 'minStockThreshold'
  ) => {
    if (sortField !== field) {
      return <ArrowUpDown className="w-3 h-3 text-slate-400 shrink-0 opacity-70" />;
    }
    return sortDirection === 'asc' ? (
      <ArrowUp className="w-3 h-3 text-amber-600 shrink-0" />
    ) : (
      <ArrowDown className="w-3 h-3 text-amber-600 shrink-0" />
    );
  };

  const filteredStockArticles = useMemo(() => {
    const whFilter = inspectedWarehouseId === 'ALL' ? undefined : inspectedWarehouseId;
    const scopedWhs = whFilter ? warehouses.filter((w) => w.id === whFilter) : warehouses;

    const baseFiltered = articles.filter((art) => {
      if (selectedCategory !== 'ALL' && art.category !== selectedCategory) {
        return false;
      }

      if (selectedBrand !== 'ALL') {
        const hasBrand =
          art.brand === selectedBrand ||
          (art.brandOffers && art.brandOffers.some((bo) => bo.brand === selectedBrand));
        if (!hasBrand) return false;
      }

      const artStocks = stocksByArticleId.get(art.id) || [];
      const qty =
        inspectedWarehouseId === 'ALL'
          ? getTotalStockForArticle(art.id)
          : getStockForArticleAndWarehouse(art.id, inspectedWarehouseId);

      if (stockStatusFilter === 'IN_STOCK' && qty <= 0) return false;
      if (stockStatusFilter === 'OUT' && qty > 0) return false;
      if (stockStatusFilter === 'LOW' && (qty === 0 || qty > art.minStockThreshold)) return false;
      if (stockStatusFilter === 'NO_PRICE' && !hasMissingSalePrice(art, artStocks)) return false;
      if (stockStatusFilter === 'REBALANCE' && !rebalanceInfoByArticleId.has(art.id)) return false;
      if (stockStatusFilter === 'MULTI_SLOT') {
        const hasMulti = scopedWhs.some((wh) => {
          const stWh = artStocks.find((s) => s.warehouseId === wh.id);
          if (!stWh?.locationSlots || stWh.locationSlots.length === 0) return false;
          const byBrand = new Map<string, number>();
          for (const sl of stWh.locationSlots) {
            const bKey = cleanBrandName(sl.brand).toLowerCase();
            byBrand.set(bKey, (byBrand.get(bKey) || 0) + 1);
            if (sl.packaging) return true;
          }
          return Array.from(byBrand.values()).some((cnt) => cnt > 1);
        });
        if (!hasMulti) return false;
      }
      if (stockStatusFilter === 'DORMANT') {
        if (qty <= 0) return false;
        const act = lastActivityByArticleId.get(art.id);
        const lastSaleTs = act?.lastSaleTs || 0;
        if (lastSaleTs > dormantCutoffTs) return false;
      }

      if (selectedLocationFilter !== 'ALL') {
        const offers = getEffectiveArticleBrandOffers(art, artStocks);
        const slotLabels: string[] = [];
        let hasAnyKnownLoc = false;
        for (const wh of scopedWhs) {
          const stWh = artStocks.find((s) => s.warehouseId === wh.id);
          for (const offer of offers) {
            const slots = getWarehouseBrandLocationSlots(
              stWh,
              art,
              offer.brand,
              wh.id,
              warehouses,
              artStocks
            );
            for (const sl of slots) {
              const disp = formatSlotDisplayLabel(sl);
              if (disp && disp !== 'Non renseigné') {
                hasAnyKnownLoc = true;
                slotLabels.push(disp.toLowerCase());
              }
              if (sl.location && sl.location !== 'Non renseigné') {
                hasAnyKnownLoc = true;
                slotLabels.push(sl.location.toLowerCase());
              }
            }
          }
        }
        if (selectedLocationFilter === 'NO_LOCATION') {
          if (hasAnyKnownLoc) return false;
        } else {
          const needle = selectedLocationFilter.toLowerCase();
          if (!slotLabels.some((lbl) => lbl === needle || lbl.includes(needle))) return false;
        }
      }

      return true;
    });

    const trimmedQuery = deferredStockSearchQuery.trim();
    let resultList: Article[];

    if (!trimmedQuery) {
      resultList = [...baseFiltered];
    } else {
      const scored: Array<{ art: Article; score: number }> = [];
      for (const art of baseFiltered) {
        const artStocks = stocksByArticleId.get(art.id) || [];
        const score = scoreArticleByScope(art, trimmedQuery, 'ALL', artStocks);
        if (score > 0) {
          scored.push({ art, score });
        }
      }

      scored.sort((a, b) => {
        if (b.score !== a.score) return b.score - a.score;
        return a.art.mainReference.localeCompare(b.art.mainReference);
      });

      resultList = scored.map((s) => s.art);
    }

    if (sortField) {
      const whFilter = inspectedWarehouseId === 'ALL' ? undefined : inspectedWarehouseId;
      const getPrimaryOffer = (art: Article) => {
        const allOffers = getArticleBrandOffers(art);
        const matching =
          selectedBrand !== 'ALL'
            ? allOffers.filter((o) => o.brand === selectedBrand)
            : allOffers;
        return (matching.length > 0 ? matching : allOffers)[0];
      };

      const compareStrings = (aStr: string, bStr: string) => {
        const aEmpty = !aStr || aStr === '-' || aStr === 'Non renseigné';
        const bEmpty = !bStr || bStr === '-' || bStr === 'Non renseigné';
        if (aEmpty && bEmpty) return 0;
        if (aEmpty) return 1;
        if (bEmpty) return -1;
        return aStr.localeCompare(bStr, 'fr', { numeric: true, sensitivity: 'base' });
      };

      resultList.sort((a, b) => {
        let cmp = 0;
        if (sortField === 'reference') {
          cmp = compareStrings(a.mainReference || '', b.mainReference || '');
        } else if (sortField === 'designation') {
          cmp = compareStrings(a.designation || '', b.designation || '');
        } else if (sortField === 'brand') {
          const offerA = getPrimaryOffer(a);
          const offerB = getPrimaryOffer(b);
          cmp = compareStrings(
            cleanBrandName(offerA?.brand || a.brand),
            cleanBrandName(offerB?.brand || b.brand)
          );
        } else if (sortField === 'quantity') {
          const qtyA =
            inspectedWarehouseId === 'ALL'
              ? getTotalStockForArticle(a.id)
              : getStockForArticleAndWarehouse(a.id, inspectedWarehouseId);
          const qtyB =
            inspectedWarehouseId === 'ALL'
              ? getTotalStockForArticle(b.id)
              : getStockForArticleAndWarehouse(b.id, inspectedWarehouseId);
          cmp = qtyA - qtyB;
        } else if (sortField === 'location') {
          const offerA = getPrimaryOffer(a);
          const offerB = getPrimaryOffer(b);
          const locA = getBrandLocation(
            stocksByArticleId.get(a.id) || [],
            a,
            offerA?.brand || a.brand,
            whFilter,
            warehouses
          );
          const locB = getBrandLocation(
            stocksByArticleId.get(b.id) || [],
            b,
            offerB?.brand || b.brand,
            whFilter,
            warehouses
          );
          cmp = compareStrings(locA, locB);
        } else if (sortField === 'invoiceNumber') {
          const offerA = getPrimaryOffer(a);
          const offerB = getPrimaryOffer(b);
          const invA = getBrandInvoiceNumber(
            stocksByArticleId.get(a.id) || [],
            a,
            offerA?.brand || a.brand,
            whFilter
          );
          const invB = getBrandInvoiceNumber(
            stocksByArticleId.get(b.id) || [],
            b,
            offerB?.brand || b.brand,
            whFilter
          );
          cmp = compareStrings(invA, invB);
        } else if (sortField === 'purchasePrice') {
          const paA = getPrimaryOffer(a)?.purchasePrice ?? a.purchasePrice ?? 0;
          const paB = getPrimaryOffer(b)?.purchasePrice ?? b.purchasePrice ?? 0;
          cmp = paA - paB;
        } else if (sortField === 'salePrice') {
          const pvA = getPrimaryOffer(a)?.salePrice ?? a.salePrice ?? 0;
          const pvB = getPrimaryOffer(b)?.salePrice ?? b.salePrice ?? 0;
          cmp = pvA - pvB;
        } else if (sortField === 'minStockThreshold') {
          cmp = (a.minStockThreshold || 0) - (b.minStockThreshold || 0);
        }

        if (cmp !== 0) {
          return sortDirection === 'asc' ? cmp : -cmp;
        }
        return a.mainReference.localeCompare(b.mainReference, 'fr', {
          numeric: true,
          sensitivity: 'base',
        });
      });
    }

    return resultList;
  }, [
    articles,
    stocksByArticleId,
    warehouses,
    selectedBrand,
    selectedCategory,
    selectedLocationFilter,
    stockStatusFilter,
    rebalanceInfoByArticleId,
    lastActivityByArticleId,
    dormantCutoffTs,
    inspectedWarehouseId,
    getTotalStockForArticle,
    getStockForArticleAndWarehouse,
    deferredStockSearchQuery,
    sortField,
    sortDirection,
  ]);

  const totalPages = Math.max(1, Math.ceil(filteredStockArticles.length / pageSize));
  const safeCurrentPage = Math.min(currentPage, totalPages);

  const displayedStockArticles = useMemo(() => {
    if (displayMode === 'PAGINATION') {
      const start = (safeCurrentPage - 1) * pageSize;
      return filteredStockArticles.slice(start, start + pageSize);
    } else {
      return filteredStockArticles.slice(0, infiniteVisibleCount);
    }
  }, [filteredStockArticles, displayMode, safeCurrentPage, pageSize, infiniteVisibleCount]);

  useEffect(() => {
    if (displayMode !== 'INFINITE') return;
    const node = loadMoreSentinelRef.current;
    if (!node) return;
    if (infiniteVisibleCount >= filteredStockArticles.length) return;

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) {
          setInfiniteVisibleCount((prev) => Math.min(filteredStockArticles.length, prev + pageSize));
        }
      },
      { rootMargin: '250px' }
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [displayMode, infiniteVisibleCount, filteredStockArticles.length, pageSize]);

  const handleCreateOrUpdate = (warehouseData: Omit<Warehouse, 'id'>) => {
    if (editingWarehouse) {
      return updateWarehouse(editingWarehouse.id, warehouseData);
    } else {
      return createWarehouse(warehouseData);
    }
  };

  const handleConfirmDelete = () => {
    if (!warehouseToDelete) return;
    const res = deleteWarehouse(warehouseToDelete.id);
    if (!res.success) {
      setDeleteFeedback({ type: 'error', message: res.error || 'Erreur lors de la suppression.' });
    } else {
      setDeleteFeedback({ type: 'success', message: res.message });
      setWarehouseToDelete(null);
      if (inspectedWarehouseId === warehouseToDelete.id) {
        const remaining = warehouses.filter((w) => w.id !== warehouseToDelete.id);
        setInspectedWarehouseId(remaining[0]?.id || 'ALL');
      }
    }
  };

  const selectedArticlesList = useMemo(
    () => articles.filter((a) => selectedArticleIds.has(a.id)),
    [articles, selectedArticleIds]
  );

  const toggleSelectArticle = (articleId: string) => {
    setSelectedArticleIds((prev) => {
      const next = new Set(prev);
      if (next.has(articleId)) {
        next.delete(articleId);
      } else {
        next.add(articleId);
      }
      return next;
    });
  };

  const allDisplayedSelected =
    displayedStockArticles.length > 0 &&
    displayedStockArticles.every((a) => selectedArticleIds.has(a.id));

  const toggleSelectDisplayedPage = () => {
    setSelectedArticleIds((prev) => {
      const next = new Set(prev);
      if (allDisplayedSelected) {
        displayedStockArticles.forEach((a) => next.delete(a.id));
      } else {
        displayedStockArticles.forEach((a) => next.add(a.id));
      }
      return next;
    });
  };

  const handleJumpToStockWithFilter = (
    whId: string,
    opts?: { status?: StockStatusFilterValue; location?: string; category?: 'ALL' | ArticleCategory }
  ) => {
    setSelectedWarehouseId(whId);
    setInspectedWarehouseId(whId);
    if (opts) {
      try {
        sessionStorage.setItem(STOCK_JUMP_FILTER_KEY, JSON.stringify(opts));
      } catch {
        // Ignore storage errors
      }
    }
    if (onNavigateToStock) onNavigateToStock();
  };

  const handleQuickAddToReplenishment = (targetArticles: Article[]) => {
    if (targetArticles.length === 0) return;
    const targetWhId =
      effectiveRebalanceTargetWhId ||
      boutiqueWarehouseId ||
      warehouses.find((w) => w.isDefault)?.id ||
      warehouses[0]?.id;
    if (!targetWhId) {
      setDeleteFeedback({ type: 'error', message: 'Aucun dépôt cible défini pour le réapprovisionnement.' });
      return;
    }

    const entries: Array<{
      articleId: string;
      sourceWarehouseId: string;
      targetWarehouseId: string;
      quantity: number;
      notes?: string;
    }> = [];

    for (const art of targetArticles) {
      const info = rebalanceInfoByArticleId.get(art.id);
      const artStocks = stocksByArticleId.get(art.id) || [];
      let donorWhId = info?.donorWhId || '';
      if (!donorWhId) {
        const otherWithStock = warehouses.find(
          (w) =>
            w.id !== targetWhId &&
            w.isActive &&
            (artStocks.find((s) => s.warehouseId === w.id)?.quantity || 0) > 0
        );
        donorWhId =
          otherWithStock?.id ||
          warehouses.find((w) => w.id !== targetWhId && w.isActive)?.id ||
          targetWhId;
      }
      const threshold = getBoutiqueMinThreshold(art, targetWhId) || art.minStockThreshold || 2;
      const curTargetQty = getStockForArticleAndWarehouse(art.id, targetWhId);
      const qty = info?.suggestedQty || Math.max(1, threshold * 2 - curTargetQty);
      entries.push({
        articleId: art.id,
        sourceWarehouseId: donorWhId,
        targetWarehouseId: targetWhId,
        quantity: qty,
        notes: 'Ajouté depuis Stock & Dépôts',
      });
    }

    const res = addToReplenishmentQueue(entries);
    const totalTouched = res.addedCount + res.updatedCount;
    setDeleteFeedback({
      type: 'success',
      message: `${totalTouched} pièce${totalTouched > 1 ? 's' : ''} ajoutée${
        totalTouched > 1 ? 's' : ''
      } à la liste de réapprovisionnement.`,
    });
  };

  const handleTriggerRebalanceTransfer = (targetArticles: Article[]) => {
    if (!onOpenTransfer || targetArticles.length === 0) return;
    const firstReb = targetArticles
      .map((a) => rebalanceInfoByArticleId.get(a.id))
      .find((info) => Boolean(info));

    const sourceWhId =
      firstReb?.donorWhId ||
      (inspectedWarehouseId !== 'ALL' ? inspectedWarehouseId : warehouses[0]?.id);
    const targetWhId =
      firstReb?.targetWhId ||
      warehouses.find((w) => w.id !== sourceWhId && w.isActive)?.id;

    onOpenTransfer({
      sourceWarehouseId: sourceWhId,
      targetWarehouseId: targetWhId,
      reason: firstReb
        ? `Rapatriement vers ${firstReb.targetWhName}`
        : 'Transfert groupé depuis Stock',
      items: targetArticles.map((art) => {
        const reb = rebalanceInfoByArticleId.get(art.id);
        return {
          articleId: art.id,
          quantity: reb?.suggestedQty || 1,
        };
      }),
    });
  };

  const handleBulkAssignLocation = (warehouseId: string, newLocation: string) => {
    const targets = selectedArticlesList;
    if (targets.length === 0) return;
    let updatedCount = 0;
    for (const art of targets) {
      const res = updateStockLocationInWarehouse(art.id, warehouseId, newLocation);
      if (res.success) updatedCount += 1;
    }
    const whName = warehouses.find((w) => w.id === warehouseId)?.name || 'le dépôt';
    setDeleteFeedback({
      type: 'success',
      message: `Emplacement « ${newLocation} » appliqué à ${updatedCount} référence(s) dans ${whName}.`,
    });
    setSelectedArticleIds(new Set());
  };

  const handleExportStockCSV = (detailedBySlot = false, customList?: Article[]) => {
    const whFilter = inspectedWarehouseId === 'ALL' ? undefined : inspectedWarehouseId;
    const sourceArticles = customList || filteredStockArticles;

    if (detailedBySlot) {
      const scopedWhs = whFilter ? warehouses.filter((w) => w.id === whFilter) : warehouses;
      const headers = [
        'Référence',
        'Désignation',
        'Catégorie',
        'Marque',
        'Conditionnement',
        'Emplacement',
        'Quantité emplacement',
        'Dépôt',
        'Numéro de facture',
        'Prix achat unitaire (AED)',
        'Prix vente unitaire (FCFA)',
        'Seuil minimum',
      ];
      const rows: (string | number)[][] = [];
      sourceArticles.forEach((a) => {
        const aStocks = stocksByArticleId.get(a.id) || [];
        const offers = getEffectiveArticleBrandOffers(a, aStocks);
        scopedWhs.forEach((wh) => {
          const stWh = aStocks.find((s) => s.warehouseId === wh.id);
          offers.forEach((offer) => {
            const slots = getWarehouseBrandLocationSlots(
              stWh,
              a,
              offer.brand,
              wh.id,
              warehouses,
              aStocks
            );
            slots.forEach((sl) => {
              if (!whFilter && sl.quantity <= 0 && !sl.packaging && sl.location === 'Non renseigné') {
                return;
              }
              rows.push([
                a.mainReference,
                a.designation,
                a.category,
                cleanBrandName(offer.brand) || 'Sans marque',
                sl.packaging || '-',
                sl.location || 'Non renseigné',
                sl.quantity,
                wh.name,
                sl.invoiceNumber || getBrandInvoiceNumber(aStocks, a, offer.brand, wh.id),
                offer.purchasePrice,
                offer.salePrice,
                a.minStockThreshold,
              ]);
            });
          });
        });
      });
      exportToCSV('stock_detaille_par_emplacement', headers, rows);
      setDeleteFeedback({
        type: 'success',
        message: `Export CSV détaillé par emplacement téléchargé (${rows.length} ligne(s)).`,
      });
      return;
    }

    const headers = [
      'Référence',
      'Désignation',
      'Catégorie',
      'Marque',
      'Quantité disponible',
      'Emplacement',
      'Numéro de facture',
      'Prix achat unitaire (AED)',
      'Prix vente unitaire (FCFA)',
      'Seuil minimum',
      'Dépôt',
    ];
    const rows: (string | number)[][] = [];
    sourceArticles.forEach((a) => {
      const aStocks = stocksByArticleId.get(a.id) || [];
      const offers = getEffectiveArticleBrandOffers(a, aStocks);
      offers.forEach((offer) => {
        const qty = getBrandStockAcrossWarehouses(aStocks, a, offer.brand, whFilter);
        const loc = getBrandLocation(aStocks, a, offer.brand, whFilter, warehouses);
        const inv = getBrandInvoiceNumber(aStocks, a, offer.brand, whFilter);
        rows.push([
          a.mainReference,
          a.designation,
          a.category,
          cleanBrandName(offer.brand) || 'Sans marque',
          qty,
          loc,
          inv,
          offer.purchasePrice,
          offer.salePrice,
          a.minStockThreshold,
          inspectedWarehouse ? inspectedWarehouse.name : 'Tous les dépôts',
        ]);
      });
    });
    exportToCSV('consultation_stock_equipstock', headers, rows);
  };

  useEffect(() => {
    if (openImportTrigger > 0) {
      setIsStockImportOpen(true);
    }
  }, [openImportTrigger]);

  useEffect(() => {
    if (exportStockTrigger > 0) {
      handleExportStockCSV(false);
    }
  }, [exportStockTrigger]);

  return (
    <div className="space-y-6">
      {/* Action feedback banner if any */}
      {deleteFeedback && (
        <div
          className={`p-4 rounded-xl border flex items-start justify-between gap-3 text-xs sm:text-sm animate-in fade-in ${
            deleteFeedback.type === 'error'
              ? 'bg-rose-50 border-rose-200 text-rose-800'
              : 'bg-emerald-50 border-emerald-200 text-emerald-800'
          }`}
        >
          <div className="flex items-start gap-2.5">
            {deleteFeedback.type === 'error' ? (
              <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
            ) : (
              <CheckCircle className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
            )}
            <p className="font-medium leading-relaxed">{deleteFeedback.message}</p>
          </div>
          <button
            onClick={() => setDeleteFeedback(null)}
            className="text-slate-400 hover:text-slate-700 p-1 rounded"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Top Banner based on viewMode */}
      {viewMode === 'warehouses' && (
        <div className="bg-white border border-slate-200 rounded-xl p-5 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2">
              <Building2 className="w-5 h-5 text-amber-500" />
              <h2 className="text-base font-bold text-slate-900">
                Gestion du Réseau des Magasins & Dépôts ({warehouses.length})
              </h2>
            </div>
            <p className="text-xs text-slate-500 mt-0.5">
              Créez, modifiez ou archivez vos points de stockage physiques et consultez leurs indicateurs globaux.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {currentUser.role === 'ADMIN' && (
              <button
                type="button"
                onClick={() => {
                  setEditingWarehouse(null);
                  setIsFormOpen(true);
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg shadow-xs transition-colors whitespace-nowrap cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Nouveau magasin</span>
              </button>
            )}
          </div>
        </div>
      )}

      {/* Warehouses Cards Grid (affiché uniquement dans le volet Gestion des Magasins) */}
      {viewMode === 'warehouses' && (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
        {warehouses.map((wh) => {
          const whStats = warehouseStatsMap.get(wh.id) || {
            totalPieces: 0,
            totalValue: 0,
            totalSaleValue: 0,
            refWithStockCount: 0,
            missingLocationCount: 0,
            missingPriceCount: 0,
            lowOrOutCount: 0,
            rebalanceableCount: 0,
            topCategories: [],
          };
          const {
            totalPieces,
            totalValue,
            totalSaleValue,
            refWithStockCount,
            missingLocationCount,
            missingPriceCount,
            lowOrOutCount,
            rebalanceableCount,
            topCategories,
          } = whStats;

          const isInspected = inspectedWarehouseId === wh.id;

          return (
            <div
              key={wh.id}
              onClick={() => setInspectedWarehouseId(wh.id)}
              className={`p-5 rounded-xl border bg-white shadow-xs transition-all cursor-pointer relative flex flex-col justify-between ${
                isInspected
                  ? 'border-amber-500 ring-2 ring-amber-500/10'
                  : 'border-slate-200 hover:border-slate-300'
              }`}
            >
              <div>
                <div className="flex items-start justify-between">
                  <div>
                    <div className="flex items-center gap-2 text-xs text-slate-500">
                      <span className="font-mono font-bold text-slate-700">{wh.code}</span>
                      {wh.isDefault && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-semibold text-amber-700">Principal</span>
                        </>
                      )}
                      {!wh.isActive && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-semibold text-rose-700">Archivé</span>
                        </>
                      )}
                    </div>
                    <h3 className="text-base font-bold text-slate-900 mt-0.5">{wh.name}</h3>
                  </div>

                  {currentUser.role === 'ADMIN' && (
                    <div className="flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
                      <button
                        type="button"
                        onClick={() => {
                          setEditingWarehouse(wh);
                          setIsFormOpen(true);
                        }}
                        className="p-1.5 text-slate-400 hover:text-slate-800 rounded hover:bg-slate-100 cursor-pointer"
                        title="Modifier les coordonnées du magasin"
                      >
                        <Edit2 className="w-3.5 h-3.5" />
                      </button>

                      {!wh.isDefault && (
                        <button
                          type="button"
                          onClick={() => {
                            setDeleteFeedback(null);
                            setWarehouseToDelete(wh);
                          }}
                          className="p-1.5 text-slate-400 hover:text-rose-600 rounded hover:bg-rose-50 cursor-pointer"
                          title="Supprimer ou archiver ce magasin"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  )}
                </div>

                {/* Contact info */}
                <div className="mt-3 space-y-1 text-xs text-slate-600">
                  <div className="flex items-center gap-1.5">
                    <MapPin className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                    <span className="truncate">{wh.location || 'Localisation non définie'}</span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <User className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                    <span className="truncate">Responsable : {wh.manager || 'Non assigné'}</span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <Phone className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                    <span className="font-mono">{wh.phone || '-'}</span>
                  </div>
                </div>

                {/* Quantities & Value */}
                <div className="mt-4 pt-3 border-t border-slate-100 grid grid-cols-2 gap-3 text-xs">
                  <div>
                    <span className="text-slate-500 block text-[11px]">Stock physique</span>
                    <span className="font-mono font-bold text-base text-slate-900 tabular-nums">
                      {totalPieces.toLocaleString('fr-FR')}
                    </span>
                    <span className="text-[11px] text-slate-500 block">
                      {refWithStockCount} réf. en stock
                    </span>
                  </div>

                  <div className="text-right">
                    <span className="text-slate-500 block text-[11px]">Valorisation stock</span>
                    <span className="font-mono font-bold text-sm text-slate-900 tabular-nums block">
                      {formatAED(totalValue)}
                    </span>
                    <span className="font-mono text-[11px] text-emerald-700 tabular-nums block">
                      Vente : {formatFCFA(totalSaleValue)}
                    </span>
                  </div>
                </div>

                {/* Santé opérationnelle cliquable */}
                <div
                  className="mt-3 pt-3 border-t border-slate-100 space-y-1.5 text-[11px]"
                  onClick={(e) => e.stopPropagation()}
                >
                  <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                    Santé du dépôt
                  </div>
                  <div className="grid grid-cols-2 gap-x-3 gap-y-1.5">
                    <button
                      type="button"
                      onClick={() =>
                        handleJumpToStockWithFilter(wh.id, { location: 'NO_LOCATION', status: 'IN_STOCK' })
                      }
                      className="flex items-center justify-between text-left hover:underline cursor-pointer"
                    >
                      <span className="text-slate-600">Sans empl.</span>
                      <span
                        className={`font-mono font-bold tabular-nums ${
                          missingLocationCount > 0 ? 'text-amber-700' : 'text-emerald-700'
                        }`}
                      >
                        {missingLocationCount}
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={() => handleJumpToStockWithFilter(wh.id, { status: 'NO_PRICE' })}
                      className="flex items-center justify-between text-left hover:underline cursor-pointer"
                    >
                      <span className="text-slate-600">Sans prix</span>
                      <span
                        className={`font-mono font-bold tabular-nums ${
                          missingPriceCount > 0 ? 'text-rose-600' : 'text-emerald-700'
                        }`}
                      >
                        {missingPriceCount}
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={() => handleJumpToStockWithFilter(wh.id, { status: 'LOW' })}
                      className="flex items-center justify-between text-left hover:underline cursor-pointer"
                    >
                      <span className="text-slate-600">Sous seuil / 0</span>
                      <span
                        className={`font-mono font-bold tabular-nums ${
                          lowOrOutCount > 0 ? 'text-amber-700' : 'text-emerald-700'
                        }`}
                      >
                        {lowOrOutCount}
                      </span>
                    </button>

                    {warehouses.length > 1 && (
                      <button
                        type="button"
                        onClick={() => handleJumpToStockWithFilter(wh.id, { status: 'REBALANCE' })}
                        className="flex items-center justify-between text-left hover:underline cursor-pointer"
                      >
                        <span className="text-slate-600">À rapatrier</span>
                        <span
                          className={`font-mono font-bold tabular-nums ${
                            rebalanceableCount > 0 ? 'text-slate-900' : 'text-slate-400'
                          }`}
                        >
                          {rebalanceableCount}
                        </span>
                      </button>
                    )}
                  </div>
                </div>

                {/* Top catégories par valeur */}
                {topCategories.length > 0 && (
                  <div
                    className="mt-3 pt-3 border-t border-slate-100 space-y-1.5"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                      Répartition par catégorie
                    </div>
                    <div className="space-y-1">
                      {topCategories.map((cat) => (
                        <button
                          key={`${wh.id}-${cat.category}`}
                          type="button"
                          onClick={() =>
                            handleJumpToStockWithFilter(wh.id, {
                              category: cat.category as ArticleCategory,
                              status: 'IN_STOCK',
                            })
                          }
                          className="w-full text-left group cursor-pointer"
                        >
                          <div className="flex items-center justify-between text-[11px] text-slate-700 group-hover:text-slate-950">
                            <span className="truncate pr-2">{cat.category}</span>
                            <span className="font-mono font-semibold tabular-nums shrink-0 text-slate-500">
                              {cat.pct}%
                            </span>
                          </div>
                          <div className="h-1 bg-slate-100 overflow-hidden mt-0.5">
                            <div
                              className="h-full bg-[#FFCD11] group-hover:bg-[#111111] transition-colors"
                              style={{ width: `${Math.max(4, cat.pct)}%` }}
                            />
                          </div>
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              <div className="mt-4 pt-3 border-t border-slate-100 flex items-center justify-between">
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    handleJumpToStockWithFilter(wh.id);
                  }}
                  className="text-xs font-semibold text-amber-700 hover:text-amber-900 underline inline-flex items-center gap-1 cursor-pointer"
                >
                  <span>Consulter le stock →</span>
                </button>

                {rebalanceableCount > 0 && warehouses.length > 1 && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      handleJumpToStockWithFilter(wh.id, { status: 'REBALANCE' });
                    }}
                    className="inline-flex items-center gap-1 text-[11px] font-bold text-[#111111] bg-[#FFF9DF] hover:bg-[#FFCD11] border border-[#E5C130] px-2 py-1 transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <ArrowLeftRight className="w-3 h-3" />
                    <span>Rapatrier ({rebalanceableCount})</span>
                  </button>
                )}
              </div>
            </div>
          );
        })}
        </div>
      )}

      {/* Stock Multi-Marques (Premier Plan) */}
      {viewMode === 'stock' && (
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden shadow-xs">
        <div className="px-5 py-4 border-b border-slate-200 bg-slate-50 flex flex-col gap-3">
          {/* Full-width Prominent Neutral Search Bar */}
          <SearchField
            value={stockSearchQuery}
            onChange={setStockSearchQuery}
            placeholder="Référence, pièce ou dépôt..."
          />

          {/* Filters & View options row */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center gap-1.5">
                <Filter className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                <select
                  value={selectedCategory}
                  onChange={(e) => setSelectedCategory(e.target.value as 'ALL' | ArticleCategory)}
                  aria-label="Filtrer par catégorie"
                  className="px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg text-xs text-slate-700 focus:outline-none max-w-[165px]"
                >
                  <option value="ALL">Toutes catégories</option>
                  {ALL_ARTICLE_CATEGORIES.map((cat) => (
                    <option key={cat} value={cat}>
                      {cat}
                    </option>
                  ))}
                </select>
              </div>

              <select
                value={selectedBrand}
                onChange={(e) => setSelectedBrand(e.target.value)}
                aria-label="Filtrer par marque"
                className="px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg text-xs text-slate-700 focus:outline-none max-w-[140px]"
              >
                <option value="ALL">Toutes marques</option>
                {uniqueBrands.map((b) => (
                  <option key={b} value={b}>
                    {b}
                  </option>
                ))}
              </select>

              <select
                value={selectedLocationFilter}
                onChange={(e) => setSelectedLocationFilter(e.target.value)}
                aria-label="Filtrer par emplacement"
                className="px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg text-xs text-slate-700 focus:outline-none max-w-[175px]"
              >
                <option value="ALL">Tous emplacements</option>
                <option value="NO_LOCATION">Sans emplacement renseigné</option>
                {uniqueLocations.map((loc) => (
                  <option key={loc} value={loc}>
                    {loc}
                  </option>
                ))}
              </select>

              <select
                value={stockStatusFilter}
                onChange={(e) => setStockStatusFilter(e.target.value as StockStatusFilterValue)}
                aria-label="Filtrer par état de stock"
                className="px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg text-xs text-slate-700 focus:outline-none"
              >
                <option value="ALL">Tous états de stock</option>
                <option value="IN_STOCK">En stock (&gt; 0)</option>
                <option value="LOW">Sous seuil minimum</option>
                <option value="OUT">En rupture (0)</option>
                {warehouses.length > 1 && (
                  <option value="REBALANCE">
                    À rapatrier ({rebalanceInfoByArticleId.size})
                  </option>
                )}
                <option value="MULTI_SLOT">Multi-emplacements (Sachet / Paquet)</option>
                <option value="DORMANT">Stock dormant (+60j sans vente)</option>
                <option value="NO_PRICE">Prix de vente manquant (0 FCFA)</option>
              </select>

              {(selectedCategory !== 'ALL' ||
                selectedBrand !== 'ALL' ||
                selectedLocationFilter !== 'ALL' ||
                stockStatusFilter !== 'ALL' ||
                stockSearchQuery.trim() !== '') && (
                <button
                  type="button"
                  onClick={() => {
                    setSelectedCategory('ALL');
                    setSelectedBrand('ALL');
                    setSelectedLocationFilter('ALL');
                    setStockStatusFilter('ALL');
                    setStockSearchQuery('');
                  }}
                  className="inline-flex items-center gap-1 px-2 py-1.5 text-xs font-semibold text-slate-600 hover:text-slate-950 underline cursor-pointer whitespace-nowrap"
                >
                  <X className="w-3 h-3" />
                  <span>Réinitialiser</span>
                </button>
              )}

              {warehouses.length > 1 &&
                rebalanceInfoByArticleId.size > 0 &&
                stockStatusFilter !== 'REBALANCE' && (
                  <button
                    type="button"
                    onClick={() => setStockStatusFilter('REBALANCE')}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 bg-[#FFF9DF] hover:bg-[#FFCD11] text-[#111111] border border-[#E5C130] font-bold text-xs transition-colors cursor-pointer whitespace-nowrap"
                    title="Afficher les pièces sous seuil ou en rupture disponibles dans un autre dépôt"
                  >
                    <ArrowLeftRight className="w-3.5 h-3.5 text-[#7A5C00]" />
                    <span>À rapatrier ({rebalanceInfoByArticleId.size})</span>
                  </button>
                )}

              {(() => {
                const whId = inspectedWarehouseId === 'ALL' ? undefined : inspectedWarehouseId;
                const missingCount = extractMissingPriceRows(articles, stocks, whId).filter(
                  (r) => r.missingSale
                ).length;
                if (missingCount === 0 || currentUser.role === 'MAGASINIER') return null;
                return (
                  <button
                    type="button"
                    onClick={() => setIsQuickPricingOpen(true)}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 bg-[#FFCD11] hover:bg-[#E5B700] text-[#111111] border border-[#111111] font-bold text-xs transition-colors cursor-pointer whitespace-nowrap"
                    title="Définir rapidement les prix de vente manquants"
                  >
                    <AlertTriangle className="w-3.5 h-3.5" />
                    <span>Sans prix ({missingCount})</span>
                  </button>
                );
              })()}

              <button
                type="button"
                onClick={() => setIsIntegrityModalOpen(true)}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 font-bold text-xs border transition-colors cursor-pointer whitespace-nowrap ${
                  stockIntegritySummary.criticalCount > 0
                    ? 'bg-red-50 hover:bg-red-100 text-red-800 border-red-300'
                    : stockIntegritySummary.totalIssues > 0 || stockIntegritySummary.isFrozen
                    ? 'bg-amber-50 hover:bg-amber-100 text-amber-800 border-amber-300'
                    : 'bg-white hover:bg-slate-50 text-emerald-700 border-slate-200'
                }`}
                title="Vérifier la cohérence du stock (totaux, emplacements, marques et journal des mouvements)"
              >
                {stockIntegritySummary.totalIssues > 0 || stockIntegritySummary.isFrozen ? (
                  <ShieldAlert className="w-3.5 h-3.5" />
                ) : (
                  <ShieldCheck className="w-3.5 h-3.5" />
                )}
                <span>
                  Intégrité
                  {stockIntegritySummary.totalIssues > 0
                    ? ` (${stockIntegritySummary.totalIssues})`
                    : ''}
                </span>
              </button>

              {zeroStockBrandsSummary.brandCount > 0 && canPurgeZeroStockBrands && (
                <button
                  type="button"
                  onClick={() => setIsPurgeBrandsConfirmOpen(true)}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-300 rounded-lg font-bold text-xs transition-colors cursor-pointer whitespace-nowrap"
                  title={`Supprimer ${zeroStockBrandsSummary.brandCount} marque(s) avec un stock à 0 dans tous les dépôts`}
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Purger marques à 0 ({zeroStockBrandsSummary.brandCount})</span>
                </button>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {/* Menu Exports CSV (consolidé / détaillé par emplacement) & Étiquettes casier */}
              <div className="relative" ref={exportMenuRef}>
                <button
                  type="button"
                  onClick={() => setShowExportMenu((prev) => !prev)}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 bg-white hover:bg-slate-100 text-slate-800 border border-slate-300 rounded-lg text-[11px] font-bold transition-colors cursor-pointer whitespace-nowrap"
                >
                  <Download className="w-3.5 h-3.5 text-slate-600" />
                  <span>Exports &amp; Étiquettes</span>
                  <ChevronDown className="w-3 h-3 text-slate-400" />
                </button>
                {showExportMenu && (
                  <div className="absolute right-0 mt-1.5 w-64 bg-white border border-slate-200 rounded-lg shadow-lg z-30 py-1 text-xs">
                    <button
                      type="button"
                      onClick={() => {
                        setShowExportMenu(false);
                        handleExportStockCSV(false);
                      }}
                      className="w-full px-3 py-2 text-left hover:bg-slate-50 flex items-center gap-2 text-slate-700 cursor-pointer"
                    >
                      <FileSpreadsheet className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                      <span>Export CSV consolidé (par marque)</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setShowExportMenu(false);
                        handleExportStockCSV(true);
                      }}
                      className="w-full px-3 py-2 text-left hover:bg-slate-50 flex items-center gap-2 text-slate-800 font-semibold cursor-pointer"
                    >
                      <MapPin className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                      <span>Export CSV par emplacement (Sachet / Paquet)</span>
                    </button>
                    <div className="my-1 border-t border-slate-100" />
                    <button
                      type="button"
                      onClick={() => {
                        setShowExportMenu(false);
                        setBinLabelsTargetArticles(
                          selectedArticlesList.length > 0
                            ? selectedArticlesList
                            : filteredStockArticles
                        );
                        setIsBinLabelsOpen(true);
                      }}
                      className="w-full px-3 py-2 text-left hover:bg-amber-50 flex items-center gap-2 text-slate-900 font-semibold cursor-pointer"
                    >
                      <Printer className="w-3.5 h-3.5 text-amber-700 shrink-0" />
                      <span>
                        Étiquettes casier A4 (
                        {selectedArticlesList.length > 0
                          ? `${selectedArticlesList.length} sél.`
                          : `${filteredStockArticles.length} réf.`}
                        )
                      </span>
                    </button>
                  </div>
                )}
              </div>

              {/* Bouton activation / désactivation des photos produits */}
              <button
                type="button"
                onClick={toggleProductImages}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-[11px] font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                  showProductImages
                    ? 'bg-amber-50 text-amber-900 border-amber-300 hover:bg-amber-100'
                    : 'bg-slate-100 text-slate-600 border-slate-200 hover:bg-slate-200'
                }`}
                title={
                  showProductImages
                    ? 'Désactiver les images des pièces pour alléger l’affichage'
                    : 'Activer l’affichage des images des pièces'
                }
              >
                {showProductImages ? (
                  <>
                    <ImageIcon className="w-3.5 h-3.5 text-amber-600" />
                    <span>Photos : <span className="text-emerald-700 font-bold">Oui</span></span>
                  </>
                ) : (
                  <>
                    <ImageOff className="w-3.5 h-3.5 text-slate-500" />
                    <span>Photos : <span className="text-slate-500 font-bold">Non</span></span>
                  </>
                )}
              </button>

              {/* Layout Mode Toggle: Ligne vs Grille */}
              <div className="inline-flex items-center p-0.5 bg-slate-200/70 border border-slate-200 rounded-lg text-[11px]">
                <button
                  type="button"
                  onClick={() => setLayoutMode('LINE')}
                  className={`inline-flex items-center gap-1 px-2 py-1 rounded-md font-semibold transition-colors cursor-pointer ${
                    layoutMode === 'LINE'
                      ? 'bg-slate-900 text-amber-400 shadow-2xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                  title="Affichage en ligne (tableau)"
                >
                  <LayoutList className="w-3.5 h-3.5" />
                  <span>Ligne</span>
                </button>
                <button
                  type="button"
                  onClick={() => setLayoutMode('GRID')}
                  className={`inline-flex items-center gap-1 px-2 py-1 rounded-md font-semibold transition-colors cursor-pointer ${
                    layoutMode === 'GRID'
                      ? 'bg-slate-900 text-amber-400 shadow-2xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                  title="Affichage en grille (cartes)"
                >
                  <LayoutGrid className="w-3.5 h-3.5" />
                  <span>Grille</span>
                </button>
              </div>

              {/* Display Mode Toggle: Pagination vs Liste continue */}
              <div className="inline-flex items-center p-0.5 bg-slate-200/70 border border-slate-200 rounded-lg text-[11px]">
                <button
                  type="button"
                  onClick={() => setDisplayMode('PAGINATION')}
                  className={`inline-flex items-center gap-1 px-2 py-1 rounded-md font-semibold transition-colors cursor-pointer ${
                    displayMode === 'PAGINATION'
                      ? 'bg-slate-900 text-white shadow-2xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <BookOpen className="w-3 h-3" />
                  <span>Pagination</span>
                </button>
                <button
                  type="button"
                  onClick={() => setDisplayMode('INFINITE')}
                  className={`inline-flex items-center gap-1 px-2 py-1 rounded-md font-semibold transition-colors cursor-pointer ${
                    displayMode === 'INFINITE'
                      ? 'bg-slate-900 text-white shadow-2xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <List className="w-3 h-3" />
                  <span>Liste continue</span>
                </button>
              </div>

              <select
                value={pageSize}
                onChange={(e) => setPageSize(Number(e.target.value))}
                className="px-2 py-1.5 bg-white border border-slate-200 rounded-lg text-slate-700 font-mono text-[11px] focus:outline-none"
              >
                <option value={25}>25 / page</option>
                <option value={50}>50 / page</option>
                <option value={100}>100 / page</option>
                <option value={200}>200 / page</option>
              </select>
            </div>
          </div>

          {/* Barre contextuelle d'actions groupées quand au moins 1 pièce est cochée */}
          {selectedArticleIds.size > 0 && (
            <div className="px-3.5 py-2.5 bg-[#111111] text-white flex flex-wrap items-center justify-between gap-2.5 text-xs">
              <div className="flex flex-wrap items-center gap-3">
                <span className="font-mono font-bold text-[#FFCD11]">
                  {selectedArticleIds.size} sélectionnée{selectedArticleIds.size > 1 ? 's' : ''}
                </span>
                {selectedArticleIds.size < filteredStockArticles.length && (
                  <button
                    type="button"
                    onClick={() =>
                      setSelectedArticleIds(new Set(filteredStockArticles.map((a) => a.id)))
                    }
                    className="text-slate-300 hover:text-white underline cursor-pointer text-[11px]"
                  >
                    Tout sélectionner ({filteredStockArticles.length})
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setSelectedArticleIds(new Set())}
                  className="text-slate-400 hover:text-white cursor-pointer text-[11px]"
                >
                  Effacer
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => handleQuickAddToReplenishment(selectedArticlesList)}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 bg-[#FFCD11] hover:bg-[#E5B700] text-[#111111] font-bold text-[11px] transition-colors cursor-pointer whitespace-nowrap"
                >
                  <ClipboardList className="w-3.5 h-3.5" />
                  <span>+ Réappro</span>
                </button>

                {onOpenTransfer && warehouses.length > 1 && (
                  <button
                    type="button"
                    onClick={() => handleTriggerRebalanceTransfer(selectedArticlesList)}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 bg-white/10 hover:bg-white/20 text-white border border-white/20 font-semibold text-[11px] transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <ArrowLeftRight className="w-3.5 h-3.5 text-[#FFCD11]" />
                    <span>Transférer le lot</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => setIsBulkLocationOpen(true)}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 bg-white/10 hover:bg-white/20 text-white border border-white/20 font-semibold text-[11px] transition-colors cursor-pointer whitespace-nowrap"
                >
                  <MapPin className="w-3.5 h-3.5 text-[#FFCD11]" />
                  <span>Assigner empl.</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setBinLabelsTargetArticles(selectedArticlesList);
                    setIsBinLabelsOpen(true);
                  }}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 bg-white/10 hover:bg-white/20 text-white border border-white/20 font-semibold text-[11px] transition-colors cursor-pointer whitespace-nowrap"
                >
                  <Printer className="w-3.5 h-3.5 text-[#FFCD11]" />
                  <span>Étiquettes</span>
                </button>

                <button
                  type="button"
                  onClick={() => handleExportStockCSV(true, selectedArticlesList)}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 bg-white/10 hover:bg-white/20 text-white border border-white/20 font-semibold text-[11px] transition-colors cursor-pointer whitespace-nowrap"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>CSV</span>
                </button>
              </div>
            </div>
          )}

          {/* Action rapide lot quand le filtre "À rapatrier" est actif */}
          {stockStatusFilter === 'REBALANCE' &&
            filteredStockArticles.length > 0 &&
            onOpenTransfer && (
              <div className="px-3.5 py-2 bg-[#FFF9DF] border border-[#E5C130] flex flex-wrap items-center justify-between gap-2 text-xs text-[#111111]">
                <span>
                  <strong className="font-mono">{filteredStockArticles.length}</strong> pièce
                  {filteredStockArticles.length > 1 ? 's' : ''} en rupture ou sous seuil sont
                  disponibles dans un autre dépôt.
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => handleQuickAddToReplenishment(filteredStockArticles)}
                    className="px-2.5 py-1 bg-white hover:bg-slate-50 border border-[#111111] font-bold text-[11px] cursor-pointer whitespace-nowrap"
                  >
                    Tout envoyer au Réappro
                  </button>
                  <button
                    type="button"
                    onClick={() => handleTriggerRebalanceTransfer(filteredStockArticles)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 bg-[#111111] hover:bg-[#2B2B2B] text-[#FFCD11] font-bold text-[11px] cursor-pointer whitespace-nowrap"
                  >
                    <ArrowLeftRight className="w-3 h-3" />
                    <span>Préparer le transfert groupé</span>
                  </button>
                </div>
              </div>
            )}
        </div>

        {layoutMode === 'GRID' ? (
          <div className="p-4">
            {displayedStockArticles.length === 0 ? (
              <div className="py-12 text-center text-slate-400 text-xs">
                Aucune référence trouvée pour ces critères de stock.
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
                {displayedStockArticles.map((art) => {
                  const whFilter = inspectedWarehouseId === 'ALL' ? undefined : inspectedWarehouseId;
                  const totalQty =
                    inspectedWarehouseId === 'ALL'
                      ? getTotalStockForArticle(art.id)
                      : getStockForArticleAndWarehouse(art.id, inspectedWarehouseId);
                  const isOut = totalQty === 0;
                  const isLow = !isOut && totalQty <= art.minStockThreshold;

                  const articleStocks = stocksByArticleId.get(art.id) || [];
                  const allOffers = getEffectiveArticleBrandOffers(art, articleStocks);
                  const displayedOffers =
                    selectedBrand !== 'ALL'
                      ? allOffers.filter((o) => o.brand === selectedBrand)
                      : allOffers;
                  const offersToRender = displayedOffers.length > 0 ? displayedOffers : allOffers;
                  const isSelected = selectedArticleIds.has(art.id);
                  const rebalanceInfo = rebalanceInfoByArticleId.get(art.id);
                  const activity = lastActivityByArticleId.get(art.id);

                  return (
                    <div
                      key={`grid-stock-${art.id}`}
                      onClick={() => setSelectedArticleDetail(art)}
                      className={`p-4 rounded-xl border bg-white hover:border-slate-300 hover:shadow-xs transition-all cursor-pointer flex flex-col justify-between ${
                        isSelected
                          ? 'border-[#111111] ring-1 ring-[#111111]/20 bg-[#FFFDF2]'
                          : 'border-slate-200'
                      }`}
                    >
                      <div>
                        {/* Header: Sélection + Référence + Stock Total */}
                        <div className="flex items-start justify-between gap-2 pb-1.5">
                          <div className="flex items-start gap-2 min-w-0">
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                toggleSelectArticle(art.id);
                              }}
                              className="mt-0.5 text-slate-400 hover:text-[#111111] cursor-pointer shrink-0"
                              aria-label={`Sélectionner ${art.mainReference}`}
                            >
                              {isSelected ? (
                                <CheckSquare className="w-4 h-4 text-[#111111]" />
                              ) : (
                                <Square className="w-4 h-4" />
                              )}
                            </button>

                            {showProductImages && (
                              <div className="w-10 h-10 rounded-lg bg-slate-100 border border-slate-200 overflow-hidden flex items-center justify-center shrink-0">
                                {art.imageUrl ? (
                                  <img
                                    src={art.imageUrl}
                                    alt={art.mainReference}
                                    className="w-full h-full object-cover"
                                  />
                                ) : (
                                  <ImageIcon className="w-4 h-4 text-slate-300" />
                                )}
                              </div>
                            )}

                            <div className="min-w-0">
                              <span className="font-mono font-extrabold text-sm text-slate-950 bg-amber-100/90 border border-amber-300 px-2 py-0.5 rounded-md inline-block">
                                {art.mainReference}
                              </span>
                              <h4
                                className="text-xs font-bold text-slate-900 line-clamp-1 mt-1"
                                title={art.designation}
                              >
                                {art.designation}
                              </h4>
                              <div className="text-[10px] text-slate-500 flex flex-wrap items-center gap-1 mt-0.5">
                                <span>{art.category}</span>
                                {activity?.lastSaleDate ? (
                                  <>
                                    <span aria-hidden="true">·</span>
                                    <span>Vente {formatDate(activity.lastSaleDate)}</span>
                                  </>
                                ) : activity?.lastInDate ? (
                                  <>
                                    <span aria-hidden="true">·</span>
                                    <span>Entrée {formatDate(activity.lastInDate)}</span>
                                  </>
                                ) : null}
                              </div>
                            </div>
                          </div>

                          <div
                            className={`shrink-0 text-right px-2.5 py-1 rounded-lg border ${
                              isOut
                                ? 'bg-rose-50 border-rose-200 text-rose-700'
                                : isLow
                                ? 'bg-amber-50 border-amber-200 text-amber-800'
                                : 'bg-emerald-50 border-emerald-200 text-emerald-800'
                            }`}
                          >
                            <span className="block text-[9px] font-bold uppercase tracking-wider opacity-80">
                              Stock
                            </span>
                            <span className="font-mono font-extrabold text-sm tabular-nums">
                              {totalQty}{' '}
                              <span className="text-[10px] font-semibold">{art.unit}</span>
                            </span>
                          </div>
                        </div>

                        {rebalanceInfo && onOpenTransfer && (
                          <div
                            className="mt-1.5 flex items-center justify-between gap-2 px-2 py-1 bg-[#FFF9DF] border border-[#E5C130] text-[10px]"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <span className="text-[#7A5C00] truncate">
                              Dispo {rebalanceInfo.donorQty} dans <strong>{rebalanceInfo.donorWhName}</strong>
                            </span>
                            <button
                              type="button"
                              onClick={() => handleTriggerRebalanceTransfer([art])}
                              className="inline-flex items-center gap-1 font-bold text-[#111111] hover:underline shrink-0 cursor-pointer"
                            >
                              <ArrowLeftRight className="w-3 h-3" />
                              <span>Rapatrier</span>
                            </button>
                          </div>
                        )}

                        {/* Détail par marque */}
                        <div className="mt-2.5 space-y-1.5">
                          {offersToRender.map((offer, idx) => {
                            const bQty = getBrandStockAcrossWarehouses(
                              articleStocks,
                              art,
                              offer.brand,
                              whFilter
                            );
                            const loc = getBrandLocation(
                              articleStocks,
                              art,
                              offer.brand,
                              whFilter,
                              warehouses
                            );
                            const inv = getBrandInvoiceNumber(
                              articleStocks,
                              art,
                              offer.brand,
                              whFilter
                            );

                            const cleanOfferBrand = cleanBrandName(offer.brand);
                            const globalBrandQty = getBrandStockAcrossWarehouses(
                              articleStocks,
                              art,
                              offer.brand,
                              null
                            );
                            const canDeleteOfferBrand =
                              canDeleteZeroStockBrand &&
                              globalBrandQty === 0 &&
                              cleanOfferBrand !== '';

                            return (
                              <div
                                key={`${art.id}-grid-offer-${idx}`}
                                className="p-2 rounded-lg bg-slate-50 border border-slate-200/80 text-xs space-y-1"
                              >
                                <div className="flex items-center justify-between gap-2">
                                  <div className="flex items-center gap-1 min-w-0">
                                    <span className="font-bold text-slate-900 truncate">
                                      {cleanOfferBrand || 'Sans marque'}
                                    </span>
                                    {canDeleteOfferBrand && (
                                      <button
                                        type="button"
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          setBrandToDelete({
                                            article: art,
                                            brand: cleanOfferBrand,
                                          });
                                        }}
                                        className="p-0.5 text-rose-500 hover:text-rose-700 hover:bg-rose-50 rounded transition-colors cursor-pointer shrink-0"
                                        title={`Supprimer la marque « ${cleanOfferBrand} » (stock 0 dans tous les dépôts)`}
                                      >
                                        <Trash2 className="w-3 h-3" />
                                      </button>
                                    )}
                                  </div>
                                  <span
                                    className={`font-mono font-bold tabular-nums shrink-0 ${
                                      bQty === 0
                                        ? 'text-rose-600'
                                        : bQty <= art.minStockThreshold
                                        ? 'text-amber-600'
                                        : 'text-emerald-700'
                                    }`}
                                  >
                                    {bQty} {art.unit}
                                  </span>
                                </div>

                                {(() => {
                                  const scopedWhs = whFilter
                                    ? warehouses.filter((w) => w.id === whFilter)
                                    : warehouses;
                                  const slotRows = scopedWhs.flatMap((wh) => {
                                    const stWh = articleStocks.find((s) => s.warehouseId === wh.id);
                                    if (!stWh) return [];
                                    return getWarehouseBrandLocationSlots(
                                      stWh,
                                      art,
                                      offer.brand,
                                      wh.name,
                                      warehouses
                                    )
                                      .filter(
                                        (sl) =>
                                          sl.quantity > 0 ||
                                          sl.packaging ||
                                          sl.location !== 'Non renseigné'
                                      )
                                      .map((sl) => ({ whId: wh.id, slot: sl }));
                                  });
                                  const showBreakdown =
                                    slotRows.length > 1 ||
                                    slotRows.some((r) => Boolean(r.slot.packaging));

                                  if (!showBreakdown) {
                                    return (
                                      <div className="flex items-center gap-1 text-[11px] font-mono text-slate-700 truncate">
                                        <MapPin className="w-3 h-3 text-amber-600 shrink-0" />
                                        <span className="truncate" title={loc}>
                                          {loc}
                                        </span>
                                      </div>
                                    );
                                  }

                                  return (
                                    <div className="space-y-0.5 text-[11px] font-mono text-slate-700">
                                      {slotRows.map((r) => (
                                        <div
                                          key={`${r.whId}-${r.slot.id}`}
                                          className="flex items-center justify-between gap-2"
                                        >
                                          <span className="flex items-center gap-1 truncate">
                                            <MapPin className="w-3 h-3 text-amber-600 shrink-0" />
                                            <span className="truncate">
                                              {formatSlotDisplayLabel(r.slot)}
                                            </span>
                                          </span>
                                          <span className="font-bold text-slate-900 tabular-nums shrink-0">
                                            {r.slot.quantity}
                                          </span>
                                        </div>
                                      ))}
                                    </div>
                                  );
                                })()}

                                <div className="flex items-center justify-between pt-1 border-t border-slate-200/60 text-[10px] font-mono text-slate-500">
                                  <span>PA: {formatAED(offer.purchasePrice)}</span>
                                  <span className="font-bold text-emerald-700">
                                    PV: {formatFCFA(offer.salePrice)}
                                  </span>
                                  {inv && inv !== '-' && (
                                    <span className="truncate max-w-[90px]" title={inv}>
                                      Fact: {inv}
                                    </span>
                                  )}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </div>

                      {/* Footer: Seuil min + Actions */}
                      <div
                        className="mt-3 pt-2.5 border-t border-slate-100 flex items-center justify-between"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <span className="text-[10px] font-mono font-semibold text-slate-500">
                          Seuil min : {art.minStockThreshold}
                        </span>

                        <div className="flex items-center gap-1">
                          {(isOut || isLow) && (
                            <button
                              type="button"
                              onClick={() => handleQuickAddToReplenishment([art])}
                              className="px-1.5 py-1 text-[10px] font-bold text-[#7A5C00] bg-[#FFF9DF] hover:bg-[#FFCD11] border border-[#E5C130] rounded transition-colors cursor-pointer"
                              title="Ajouter à la liste de réapprovisionnement"
                            >
                              + Réappro
                            </button>
                          )}

                          <button
                            type="button"
                            onClick={() => {
                              setBinLabelsTargetArticles([art]);
                              setIsBinLabelsOpen(true);
                            }}
                            className="p-1.5 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded-md transition-colors cursor-pointer"
                            title="Imprimer l'étiquette casier"
                          >
                            <Printer className="w-3.5 h-3.5" />
                          </button>

                          <button
                            type="button"
                            onClick={() =>
                              setQuickEditTarget({
                                article: art,
                                brand: offersToRender[0]?.brand || art.brand,
                              })
                            }
                            className="p-1.5 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded-md transition-colors cursor-pointer"
                            title="Modifier le stock, l'emplacement et les prix"
                          >
                            <Edit2 className="w-3.5 h-3.5" />
                          </button>

                          <button
                            type="button"
                            onClick={() => onOpenStockIn(art.id)}
                            className="p-1.5 text-emerald-600 hover:bg-emerald-50 rounded-md transition-colors cursor-pointer"
                            title="Entrée de stock"
                          >
                            <ArrowDownLeft className="w-3.5 h-3.5" />
                          </button>

                          <button
                            type="button"
                            onClick={() => onOpenStockOut(art.id)}
                            className="p-1.5 text-rose-600 hover:bg-rose-50 rounded-md transition-colors cursor-pointer"
                            title="Sortie de stock"
                          >
                            <ArrowUpRight className="w-3.5 h-3.5" />
                          </button>

                          <button
                            type="button"
                            onClick={() => setSelectedArticleDetail(art)}
                            className="p-1.5 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded-md transition-colors cursor-pointer"
                            title="Voir la fiche complète"
                          >
                            <Eye className="w-3.5 h-3.5" />
                          </button>

                          {(currentUser.role === 'ADMIN' || currentUser.role === 'RESPONSABLE') && (
                            <button
                              type="button"
                              onClick={() => setArticleToDelete(art)}
                              className="p-1.5 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-md transition-colors cursor-pointer"
                              title="Supprimer cette référence"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        ) : (
        <div className="w-full overflow-x-auto">
          <table className="w-full table-fixed text-left text-xs">
            <thead className="bg-slate-50/70 border-b border-slate-200 text-slate-500 uppercase tracking-wider font-semibold text-[10px]">
              <tr>
                <th className="py-2.5 pl-3 pr-1 w-8">
                  <button
                    type="button"
                    onClick={toggleSelectDisplayedPage}
                    className="text-slate-400 hover:text-slate-900 cursor-pointer flex items-center justify-center"
                    title={
                      allDisplayedSelected
                        ? 'Désélectionner la page'
                        : 'Sélectionner toutes les lignes affichées'
                    }
                    aria-label="Sélectionner la page"
                  >
                    {allDisplayedSelected ? (
                      <CheckSquare className="w-4 h-4 text-[#111111]" />
                    ) : (
                      <Square className="w-4 h-4" />
                    )}
                  </button>
                </th>
                <th className="py-2.5 px-2 w-[12%]">
                  <button
                    type="button"
                    onClick={() => handleToggleSort('reference')}
                    className="inline-flex items-center gap-1 hover:text-slate-900 transition-colors cursor-pointer uppercase tracking-wider font-semibold"
                  >
                    <span>Réf.</span>
                    {renderSortIcon('reference')}
                  </button>
                </th>
                <th className="py-2.5 px-2 w-[18%]">
                  <button
                    type="button"
                    onClick={() => handleToggleSort('designation')}
                    className="inline-flex items-center gap-1 hover:text-slate-900 transition-colors cursor-pointer uppercase tracking-wider font-semibold"
                  >
                    <span>Désignation</span>
                    {renderSortIcon('designation')}
                  </button>
                </th>
                <th className="py-2.5 px-2 w-[10%]">
                  <button
                    type="button"
                    onClick={() => handleToggleSort('brand')}
                    className="inline-flex items-center gap-1 hover:text-slate-900 transition-colors cursor-pointer uppercase tracking-wider font-semibold"
                  >
                    <span>Marque</span>
                    {renderSortIcon('brand')}
                  </button>
                </th>
                <th className="py-2.5 px-2 text-right w-[8%]">
                  <button
                    type="button"
                    onClick={() => handleToggleSort('quantity')}
                    className="inline-flex items-center justify-end gap-1 ml-auto hover:text-slate-900 transition-colors cursor-pointer uppercase tracking-wider font-semibold"
                  >
                    <span>Qté</span>
                    {renderSortIcon('quantity')}
                  </button>
                </th>
                <th className="hidden lg:table-cell py-2.5 px-2 w-[11%]">
                  <button
                    type="button"
                    onClick={() => handleToggleSort('location')}
                    className="inline-flex items-center gap-1 hover:text-slate-900 transition-colors cursor-pointer uppercase tracking-wider font-semibold"
                  >
                    <span>Empl.</span>
                    {renderSortIcon('location')}
                  </button>
                </th>
                <th className="hidden xl:table-cell py-2.5 px-2 w-[8%]">
                  <button
                    type="button"
                    onClick={() => handleToggleSort('invoiceNumber')}
                    className="inline-flex items-center gap-1 hover:text-slate-900 transition-colors cursor-pointer uppercase tracking-wider font-semibold"
                  >
                    <span>Facture</span>
                    {renderSortIcon('invoiceNumber')}
                  </button>
                </th>
                <th className="hidden md:table-cell py-2.5 px-2 text-right w-[9%]">
                  <button
                    type="button"
                    onClick={() => handleToggleSort('purchasePrice')}
                    className="inline-flex items-center justify-end gap-1 ml-auto hover:text-slate-900 transition-colors cursor-pointer uppercase tracking-wider font-semibold"
                  >
                    <span>P. Achat</span>
                    {renderSortIcon('purchasePrice')}
                  </button>
                </th>
                <th className="py-2.5 px-2 text-right w-[9%]">
                  <button
                    type="button"
                    onClick={() => handleToggleSort('salePrice')}
                    className="inline-flex items-center justify-end gap-1 ml-auto hover:text-slate-900 transition-colors cursor-pointer uppercase tracking-wider font-semibold"
                  >
                    <span>P. Vente</span>
                    {renderSortIcon('salePrice')}
                  </button>
                </th>
                <th className="hidden sm:table-cell py-2.5 px-2 text-center w-[6%]">
                  <button
                    type="button"
                    onClick={() => handleToggleSort('minStockThreshold')}
                    className="inline-flex items-center justify-center gap-1 mx-auto hover:text-slate-900 transition-colors cursor-pointer uppercase tracking-wider font-semibold"
                  >
                    <span>Seuil</span>
                    {renderSortIcon('minStockThreshold')}
                  </button>
                </th>
                <th className="py-2.5 px-2 text-right w-14">Opt.</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {displayedStockArticles.length === 0 ? (
                <tr>
                  <td colSpan={11} className="py-12 text-center text-slate-400">
                    Aucune référence trouvée pour ces critères de stock.
                  </td>
                </tr>
              ) : (
                displayedStockArticles.map((art) => {
                  const whFilter = inspectedWarehouseId === 'ALL' ? undefined : inspectedWarehouseId;
                  const totalQty =
                    inspectedWarehouseId === 'ALL'
                      ? getTotalStockForArticle(art.id)
                      : getStockForArticleAndWarehouse(art.id, inspectedWarehouseId);
                  const isOut = totalQty === 0;
                  const isLow = !isOut && totalQty <= art.minStockThreshold;

                  const articleStocks = stocksByArticleId.get(art.id) || [];
                  const allOffers = getEffectiveArticleBrandOffers(art, articleStocks);
                  const displayedOffers =
                    selectedBrand !== 'ALL'
                      ? allOffers.filter((o) => o.brand === selectedBrand)
                      : allOffers;
                  const offersToRender = displayedOffers.length > 0 ? displayedOffers : allOffers;
                  const activeOrder = getActiveOrderForArticle(art.id);
                  const isSelected = selectedArticleIds.has(art.id);
                  const rebalanceInfo = rebalanceInfoByArticleId.get(art.id);
                  const activity = lastActivityByArticleId.get(art.id);
                  const isDormant =
                    totalQty > 0 && (!activity?.lastSaleTs || activity.lastSaleTs <= dormantCutoffTs);

                  return (
                    <tr
                      key={art.id}
                      className={`transition-colors cursor-pointer ${
                        isSelected ? 'bg-[#FFFDF2] hover:bg-[#FFF9DF]/70' : 'hover:bg-slate-50/80'
                      }`}
                      onClick={() => setSelectedArticleDetail(art)}
                    >
                      {/* 0. Sélection */}
                      <td
                        className="py-2.5 pl-3 pr-1 align-top"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <button
                          type="button"
                          onClick={() => toggleSelectArticle(art.id)}
                          className="mt-0.5 text-slate-400 hover:text-[#111111] cursor-pointer flex items-center justify-center"
                          aria-label={`Sélectionner ${art.mainReference}`}
                        >
                          {isSelected ? (
                            <CheckSquare className="w-4 h-4 text-[#111111]" />
                          ) : (
                            <Square className="w-4 h-4" />
                          )}
                        </button>
                      </td>

                      {/* 1. Référence */}
                      <td className="py-2.5 px-2 align-top whitespace-nowrap">
                        <div className="flex items-center gap-2">
                          {showProductImages && (
                            <div className="w-8 h-8 rounded-lg bg-slate-100 border border-slate-200 overflow-hidden flex items-center justify-center shrink-0">
                              {art.imageUrl ? (
                                <img
                                  src={art.imageUrl}
                                  alt={art.mainReference}
                                  className="w-full h-full object-cover"
                                />
                              ) : (
                                <ImageIcon className="w-3.5 h-3.5 text-slate-300" />
                              )}
                            </div>
                          )}
                          <div className="min-w-0">
                            <div className="font-mono font-bold text-slate-900 truncate">
                              {art.mainReference}
                            </div>
                            {art.equivalentReferences.length > 0 && (
                              <div className="text-[10px] text-slate-400 font-mono mt-0.5 truncate">
                                Éq: {art.equivalentReferences.slice(0, 2).join(', ')}
                              </div>
                            )}
                            {activeOrder && (
                              <div className="mt-1">
                                <OrderStatusBadge
                                  order={activeOrder}
                                  onNavigate={onNavigateToPurchaseOrder}
                                  compact
                                />
                              </div>
                            )}
                          </div>
                        </div>
                      </td>

                      {/* 2. Désignation & Activité */}
                      <td className="py-2.5 px-2 align-top max-w-xs">
                        <div className="font-semibold text-slate-900 line-clamp-1">
                          {art.designation}
                        </div>
                        <div className="text-[10px] text-slate-500 flex flex-wrap items-center gap-1 mt-0.5">
                          <span className="truncate">{art.category}</span>
                          {activity?.lastSaleDate ? (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="whitespace-nowrap">
                                Vente {formatDate(activity.lastSaleDate)}
                              </span>
                            </>
                          ) : activity?.lastInDate ? (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="whitespace-nowrap">
                                Entrée {formatDate(activity.lastInDate)}
                              </span>
                            </>
                          ) : null}
                          {isDormant && stockStatusFilter === 'DORMANT' && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="text-amber-700 font-semibold whitespace-nowrap">
                                Dormant +60j
                              </span>
                            </>
                          )}
                        </div>
                        {rebalanceInfo && onOpenTransfer && (
                          <div
                            className="mt-1"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <button
                              type="button"
                              onClick={() => handleTriggerRebalanceTransfer([art])}
                              className="inline-flex items-center gap-1 text-[10px] font-bold text-[#7A5C00] hover:text-[#111111] bg-[#FFF9DF] hover:bg-[#FFCD11] border border-[#E5C130] px-1.5 py-0.5 transition-colors cursor-pointer"
                              title={`Transférer depuis ${rebalanceInfo.donorWhName} vers ${rebalanceInfo.targetWhName}`}
                            >
                              <ArrowLeftRight className="w-2.5 h-2.5 shrink-0" />
                              <span className="truncate max-w-[165px]">
                                Rapatrier ({rebalanceInfo.donorQty} · {rebalanceInfo.donorWhName})
                              </span>
                            </button>
                          </div>
                        )}
                      </td>

                      {/* 3. Marque */}
                      <td
                        className="py-2.5 px-3 align-top"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <div className="space-y-1">
                          {offersToRender.map((offer, idx) => {
                            const cleanOfferBrand = cleanBrandName(offer.brand);
                            const globalBrandQty = getBrandStockAcrossWarehouses(
                              articleStocks,
                              art,
                              offer.brand,
                              null
                            );
                            const canDeleteOfferBrand =
                              canDeleteZeroStockBrand &&
                              globalBrandQty === 0 &&
                              cleanOfferBrand !== '';

                            return (
                              <div
                                key={`${art.id}-brand-${idx}`}
                                className="h-6 flex items-center gap-1"
                              >
                                <button
                                  type="button"
                                  onClick={() =>
                                    setQuickEditTarget({
                                      article: art,
                                      brand: offer.brand,
                                    })
                                  }
                                  title="Modifier le stock, la marque, l'emplacement ou les prix de cette ligne"
                                  className="inline-flex items-center gap-1 px-2 py-0.5 bg-slate-100 hover:bg-amber-100 text-slate-800 hover:text-slate-950 rounded font-semibold text-[11px] truncate max-w-[140px] transition-colors cursor-pointer"
                                >
                                  <span className="truncate">
                                    {cleanOfferBrand || 'Sans marque'}
                                  </span>
                                </button>
                                {offersToRender.length > 1 && onOpenPurchaseOrder && (
                                  <button
                                    type="button"
                                    onClick={() => onOpenPurchaseOrder(art.id, offer.brand)}
                                    className="p-0.5 text-amber-600 hover:text-amber-800 hover:bg-amber-50 rounded transition-colors cursor-pointer"
                                    title={`Commander la marque ${cleanOfferBrand || 'principale'}`}
                                  >
                                    <ShoppingBag className="w-3 h-3" />
                                  </button>
                                )}
                                {canDeleteOfferBrand && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setBrandToDelete({
                                        article: art,
                                        brand: cleanOfferBrand,
                                      })
                                    }
                                    className="p-0.5 text-rose-500 hover:text-rose-700 hover:bg-rose-50 rounded transition-colors cursor-pointer"
                                    title={`Supprimer la marque « ${cleanOfferBrand} » (stock 0 dans tous les dépôts)`}
                                  >
                                    <Trash2 className="w-3 h-3" />
                                  </button>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      </td>

                      {/* 4. Quantité disponible */}
                      <td className="py-2.5 px-3 align-top text-right font-mono tabular-nums">
                        <div className="space-y-1">
                          {offersToRender.map((offer, idx) => {
                            const bQty = getBrandStockAcrossWarehouses(
                              articleStocks,
                              art,
                              offer.brand,
                              whFilter
                            );
                            return (
                              <div
                                key={`${art.id}-qty-${idx}`}
                                className="h-6 flex items-center justify-end gap-1"
                              >
                                <span
                                  className={`font-bold text-xs ${
                                    bQty === 0
                                      ? 'text-rose-600'
                                      : bQty <= art.minStockThreshold
                                      ? 'text-amber-600'
                                      : 'text-emerald-700'
                                  }`}
                                >
                                  {bQty}
                                </span>
                                <span className="text-[10px] text-slate-400">{art.unit}</span>
                              </div>
                            );
                          })}
                          {offersToRender.length > 1 && (
                            <div className="text-[10px] text-slate-500 border-t border-slate-100 pt-0.5 font-bold">
                              Total: {totalQty} {art.unit}
                            </div>
                          )}
                        </div>
                      </td>

                      {/* 5. Emplacement */}
                      <td className="hidden lg:table-cell py-2.5 px-2 align-top font-mono text-[11px] text-slate-700">
                        <div className="space-y-1">
                          {offersToRender.map((offer, idx) => {
                            const loc = getBrandLocation(
                              articleStocks,
                              art,
                              offer.brand,
                              whFilter,
                              warehouses
                            );
                            const scopedWhs = whFilter
                              ? warehouses.filter((w) => w.id === whFilter)
                              : warehouses;
                            const slotRows = scopedWhs.flatMap((wh) => {
                              const stWh = articleStocks.find((s) => s.warehouseId === wh.id);
                              if (!stWh) return [];
                              return getWarehouseBrandLocationSlots(
                                stWh,
                                art,
                                offer.brand,
                                wh.name,
                                warehouses
                              )
                                .filter(
                                  (sl) =>
                                    sl.quantity > 0 ||
                                    sl.packaging ||
                                    sl.location !== 'Non renseigné'
                                )
                                .map((sl) => ({ whId: wh.id, slot: sl }));
                            });
                            const showMulti =
                              slotRows.length > 1 ||
                              slotRows.some((r) => Boolean(r.slot.packaging));

                            if (!showMulti) {
                              return (
                                <div
                                  key={`${art.id}-loc-${idx}`}
                                  className="h-6 flex items-center"
                                >
                                  <span
                                    className="px-1.5 py-0.5 bg-slate-50 border border-slate-200 rounded text-slate-700 truncate max-w-full"
                                    title={loc}
                                  >
                                    {loc}
                                  </span>
                                </div>
                              );
                            }

                            return (
                              <div
                                key={`${art.id}-loc-${idx}`}
                                className="space-y-0.5 py-0.5"
                                title={slotRows
                                  .map(
                                    (r) =>
                                      `${formatSlotDisplayLabel(r.slot)} (${r.slot.quantity} ${art.unit})`
                                  )
                                  .join(' | ')}
                              >
                                {slotRows.map((r) => (
                                  <div
                                    key={`${r.whId}-${r.slot.id}`}
                                    className="flex items-center justify-between gap-1 text-[10px] leading-tight text-slate-700"
                                  >
                                    <span className="truncate">
                                      {formatSlotDisplayLabel(r.slot)}
                                    </span>
                                    <span className="font-bold text-slate-900 tabular-nums shrink-0">
                                      {r.slot.quantity}
                                    </span>
                                  </div>
                                ))}
                              </div>
                            );
                          })}
                        </div>
                      </td>

                      {/* 6. Numéro de facture */}
                      <td className="hidden xl:table-cell py-2.5 px-2 align-top font-mono text-[11px] text-slate-600">
                        <div className="space-y-1">
                          {offersToRender.map((offer, idx) => {
                            const inv = getBrandInvoiceNumber(
                              articleStocks,
                              art,
                              offer.brand,
                              whFilter
                            );
                            return (
                              <div
                                key={`${art.id}-inv-${idx}`}
                                className="h-6 flex items-center"
                              >
                                <span className="truncate max-w-full" title={inv}>{inv}</span>
                              </div>
                            );
                          })}
                        </div>
                      </td>

                      {/* 7. Prix d'achat unitaire */}
                      <td className="hidden md:table-cell py-2.5 px-2 align-top text-right font-mono tabular-nums text-[11px] text-slate-700">
                        <div className="space-y-1">
                          {offersToRender.map((offer, idx) => (
                            <div
                              key={`${art.id}-pa-${idx}`}
                              className="h-6 flex items-center justify-end truncate"
                            >
                              {formatAED(offer.purchasePrice)}
                            </div>
                          ))}
                        </div>
                      </td>

                      {/* 8. Prix de vente unitaire */}
                      <td className="py-2.5 px-2 align-top text-right font-mono font-bold tabular-nums text-[11px] text-slate-900">
                        <div className="space-y-1">
                          {offersToRender.map((offer, idx) => (
                            <div
                              key={`${art.id}-pv-${idx}`}
                              className="h-6 flex items-center justify-end text-emerald-700 truncate"
                            >
                              {formatFCFA(offer.salePrice)}
                            </div>
                          ))}
                        </div>
                      </td>

                      {/* 9. Seuil minimum */}
                      <td className="hidden sm:table-cell py-2.5 px-2 align-top text-center font-mono">
                        <span
                          className={`inline-flex items-center px-1.5 py-0.5 rounded text-[11px] font-bold ${
                            isOut
                              ? 'bg-rose-50 text-rose-700 border border-rose-200'
                              : isLow
                              ? 'bg-amber-50 text-amber-700 border border-amber-200'
                              : 'bg-slate-100 text-slate-700'
                          }`}
                        >
                          {art.minStockThreshold}
                        </span>
                      </td>

                      {/* 10. Actions Stock / Prix */}
                      <td
                        className="py-2.5 px-2 align-top text-right whitespace-nowrap"
                        onClick={(e) => e.stopPropagation()}
                      >
                        {(() => {
                          const activeOrder = getActiveOrderForArticle(art.id);
                          return (
                            <RowActionsMenu
                              actions={[
                                {
                                  label: 'Modifier stock / prix / empl.',
                                  icon: <Edit2 className="w-3.5 h-3.5" />,
                                  tone: 'primary',
                                  onClick: () =>
                                    setQuickEditTarget({
                                      article: art,
                                      brand: offersToRender[0]?.brand || art.brand,
                                    }),
                                },
                                {
                                  label: 'Entrée de stock',
                                  icon: <ArrowDownLeft className="w-3.5 h-3.5" />,
                                  tone: 'success',
                                  onClick: () => onOpenStockIn(art.id),
                                },
                                {
                                  label: 'Sortie de stock',
                                  icon: <ArrowUpRight className="w-3.5 h-3.5" />,
                                  tone: 'warning',
                                  onClick: () => onOpenStockOut(art.id),
                                },
                                {
                                  label: rebalanceInfo
                                    ? `Rapatrier depuis ${rebalanceInfo.donorWhName}`
                                    : 'Transférer vers un autre dépôt',
                                  icon: <ArrowLeftRight className="w-3.5 h-3.5" />,
                                  tone: 'primary',
                                  hidden: !onOpenTransfer || warehouses.length < 2,
                                  onClick: () => handleTriggerRebalanceTransfer([art]),
                                },
                                {
                                  label: 'Ajouter au réapprovisionnement',
                                  icon: <ClipboardList className="w-3.5 h-3.5" />,
                                  tone: 'warning',
                                  onClick: () => handleQuickAddToReplenishment([art]),
                                },
                                {
                                  label: 'Imprimer étiquette casier',
                                  icon: <Printer className="w-3.5 h-3.5" />,
                                  onClick: () => {
                                    setBinLabelsTargetArticles([art]);
                                    setIsBinLabelsOpen(true);
                                  },
                                },
                                {
                                  label: 'Voir la fiche complète',
                                  icon: <Eye className="w-3.5 h-3.5" />,
                                  onClick: () => setSelectedArticleDetail(art),
                                },
                                {
                                  label: activeOrder
                                    ? `Commande ${activeOrder.orderNumber}`
                                    : 'Ouvrir commande',
                                  icon: <ExternalLink className="w-3.5 h-3.5" />,
                                  tone: 'success',
                                  hidden: !activeOrder || !onNavigateToPurchaseOrder,
                                  onClick: () => activeOrder && onNavigateToPurchaseOrder?.(activeOrder.id),
                                },
                                {
                                  label: 'Commander cette pièce',
                                  icon: <ShoppingBag className="w-3.5 h-3.5" />,
                                  tone: 'warning',
                                  hidden: !onOpenPurchaseOrder,
                                  onClick: () =>
                                    onOpenPurchaseOrder?.(art.id, offersToRender[0]?.brand || art.brand),
                                },
                                {
                                  label: 'Supprimer cette référence',
                                  icon: <Trash2 className="w-3.5 h-3.5" />,
                                  tone: 'danger',
                                  dividerBefore: true,
                                  hidden: !(currentUser.role === 'ADMIN' || currentUser.role === 'RESPONSABLE'),
                                  onClick: () => setArticleToDelete(art),
                                },
                              ]}
                            />
                          );
                        })()}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
        )}

        {/* Continuous List Auto-Scroll Sentinel & Controls */}
        {displayMode === 'INFINITE' && filteredStockArticles.length > 0 && (
          <div
            ref={loadMoreSentinelRef}
            className="px-4 py-3 bg-slate-50/70 border-t border-slate-200 flex flex-col sm:flex-row items-center justify-between gap-2 text-xs"
          >
            <span className="text-slate-600">
              Mode <strong>Liste continue</strong> : affichage de{' '}
              <strong className="font-mono text-slate-900">{displayedStockArticles.length}</strong> sur{' '}
              <strong className="font-mono text-slate-900">{filteredStockArticles.length}</strong> référence(s)
            </span>
            {displayedStockArticles.length < filteredStockArticles.length ? (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() =>
                    setInfiniteVisibleCount((prev) =>
                      Math.min(filteredStockArticles.length, prev + pageSize)
                    )
                  }
                  className="px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold transition-colors cursor-pointer"
                >
                  Afficher +{Math.min(pageSize, filteredStockArticles.length - displayedStockArticles.length)} références
                </button>
                <button
                  type="button"
                  onClick={() => setInfiniteVisibleCount(filteredStockArticles.length)}
                  className="px-3 py-1.5 rounded-lg bg-white hover:bg-slate-100 text-slate-700 border border-slate-200 font-semibold transition-colors cursor-pointer"
                >
                  Tout afficher ({filteredStockArticles.length})
                </button>
              </div>
            ) : (
              <span className="text-emerald-700 font-semibold">
                Toutes les références ({filteredStockArticles.length}) sont affichées
              </span>
            )}
          </div>
        )}

        {/* Pagination Bar */}
        {displayMode === 'PAGINATION' && filteredStockArticles.length > 0 && (
          <div className="px-4 py-3 bg-slate-50 border-t border-slate-200 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs">
            <div className="text-slate-600">
              Affichage de{' '}
              <strong className="font-mono text-slate-900">
                {(safeCurrentPage - 1) * pageSize + 1}
              </strong>{' '}
              à{' '}
              <strong className="font-mono text-slate-900">
                {Math.min(safeCurrentPage * pageSize, filteredStockArticles.length)}
              </strong>{' '}
              sur <strong className="font-mono text-slate-900">{filteredStockArticles.length}</strong> référence(s)
            </div>

            {totalPages > 1 && (
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  disabled={safeCurrentPage <= 1}
                  onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 disabled:opacity-40 text-slate-700 font-semibold transition-colors cursor-pointer"
                >
                  <ChevronLeft className="w-3.5 h-3.5" />
                  <span>Précédent</span>
                </button>

                <div className="hidden sm:flex items-center gap-1 px-1">
                  {Array.from({ length: totalPages }, (_, i) => i + 1)
                    .filter(
                      (p) =>
                        p === 1 ||
                        p === totalPages ||
                        Math.abs(p - safeCurrentPage) <= 1
                    )
                    .reduce<Array<number | string>>((acc, p, idx, arr) => {
                      if (idx > 0 && p - (arr[idx - 1] as number) > 1) {
                        acc.push('...');
                      }
                      acc.push(p);
                      return acc;
                    }, [])
                    .map((item, idx) =>
                      item === '...' ? (
                        <span key={`ellipsis-${idx}`} className="px-1.5 text-slate-400 font-mono">
                          …
                        </span>
                      ) : (
                        <button
                          key={`page-${item}`}
                          type="button"
                          onClick={() => setCurrentPage(Number(item))}
                          className={`min-w-[28px] h-7 px-2 rounded-lg font-mono text-xs font-bold transition-colors cursor-pointer ${
                            safeCurrentPage === item
                              ? 'bg-slate-900 text-amber-400 shadow-2xs'
                              : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-100'
                          }`}
                        >
                          {item}
                        </button>
                      )
                    )}
                </div>

                <span className="sm:hidden px-2 font-mono font-bold text-slate-700">
                  Page {safeCurrentPage} / {totalPages}
                </span>

                <button
                  type="button"
                  disabled={safeCurrentPage >= totalPages}
                  onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 disabled:opacity-40 text-slate-700 font-semibold transition-colors cursor-pointer"
                >
                  <span>Suivant</span>
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
          </div>
        )}
      </div>
      )}

      {/* Modals */}
      <ImportCatalogModal
        isOpen={isStockImportOpen}
        onClose={() => setIsStockImportOpen(false)}
        fixedMode="STOCK_IMPORT"
        initialWarehouseId={inspectedWarehouseId === 'ALL' ? undefined : inspectedWarehouseId}
      />

      <QuickStockEditModal
        article={quickEditTarget?.article || null}
        initialBrand={quickEditTarget?.brand}
        warehouseId={inspectedWarehouse?.id}
        onClose={() => setQuickEditTarget(null)}
        onSaved={(msg) => setDeleteFeedback({ type: 'success', message: msg })}
      />

      <WarehouseFormModal
        isOpen={isFormOpen}
        warehouseToEdit={editingWarehouse}
        onClose={() => {
          setIsFormOpen(false);
          setEditingWarehouse(null);
        }}
        onSubmit={handleCreateOrUpdate}
      />

      <ArticleDetailModal
        article={selectedArticleDetail}
        onClose={() => setSelectedArticleDetail(null)}
        onOpenStockIn={(id) => onOpenStockIn(id)}
        onOpenStockOut={(id) => onOpenStockOut(id)}
        onEditArticle={(art) => {
          setSelectedArticleDetail(null);
          setEditingArticleFromStock(art);
        }}
        onDeleteArticle={(art) => {
          setSelectedArticleDetail(null);
          setArticleToDelete(art);
        }}
        onQuickEditStock={(art, brand) => {
          setSelectedArticleDetail(null);
          setQuickEditTarget({ article: art, brand });
        }}
        onOpenPurchaseOrder={onOpenPurchaseOrder}
        onNavigateToPurchaseOrder={onNavigateToPurchaseOrder}
      />

      <ArticleFormModal
        isOpen={!!editingArticleFromStock}
        articleToEdit={editingArticleFromStock}
        catalogOnlyMode={true}
        onClose={() => setEditingArticleFromStock(null)}
        onSubmit={(payload) => {
          if (editingArticleFromStock) {
            const res = updateArticle(editingArticleFromStock.id, payload);
            if (!res.success) {
              return res;
            }
            setDeleteFeedback({
              type: 'success',
              message: `La fiche produit "${payload.mainReference}" a été mise à jour.`,
            });
          }
          setEditingArticleFromStock(null);
          return { success: true };
        }}
      />

      {/* Article Deletion Confirmation Modal */}
      {articleToDelete && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-xs">
          <div className="bg-white rounded-xl shadow-xl max-w-md w-full border border-slate-200 p-6 space-y-4 animate-in fade-in zoom-in-95">
            <div className="flex items-start justify-between">
              <div className="flex items-center gap-2.5 text-rose-600">
                <div className="p-2 rounded-lg bg-rose-50 border border-rose-200">
                  <Trash2 className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-slate-900">
                    Confirmer la suppression
                  </h3>
                  <span className="text-xs font-mono font-bold text-slate-500">
                    {articleToDelete.mainReference} — {articleToDelete.designation}
                  </span>
                </div>
              </div>
              <button
                onClick={() => setArticleToDelete(null)}
                className="text-slate-400 hover:text-slate-600 p-1 rounded"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-3.5 bg-rose-50 border border-rose-200 rounded-lg text-xs text-rose-900 space-y-1.5">
              <p>
                Voulez-vous vraiment supprimer définitivement la référence{' '}
                <strong>{articleToDelete.mainReference}</strong> ({articleToDelete.designation}) ?
              </p>
              <p className="font-medium text-rose-950">
                Cette action supprimera la fiche ainsi que ses lignes de stock et mouvements associés.
              </p>
            </div>

            <div className="pt-2 flex justify-end gap-2 text-xs">
              <button
                type="button"
                onClick={() => setArticleToDelete(null)}
                className="px-4 py-2 border border-slate-300 rounded-lg text-slate-700 hover:bg-slate-50 font-medium cursor-pointer"
              >
                Annuler
              </button>
              <button
                type="button"
                onClick={() => {
                  const res = deleteArticle(articleToDelete.id);
                  setDeleteFeedback({
                    type: res.success ? 'success' : 'error',
                    message: res.error || res.message,
                  });
                  setArticleToDelete(null);
                }}
                className="px-4 py-2 bg-rose-600 hover:bg-rose-700 text-white rounded-lg font-bold shadow-xs inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Confirmer la suppression</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Warehouse Deletion Confirmation Modal */}
      {warehouseToDelete && (() => {
        const whStockCount = stocks
          .filter((s) => s.warehouseId === warehouseToDelete.id)
          .reduce((sum, s) => sum + s.quantity, 0);

        return (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-xs">
            <div className="bg-white rounded-xl shadow-xl max-w-md w-full border border-slate-200 p-6 space-y-4 animate-in fade-in zoom-in-95">
              <div className="flex items-start justify-between">
                <div className="flex items-center gap-2.5 text-rose-600">
                  <div className="p-2 rounded-lg bg-rose-50 border border-rose-200">
                    <ShieldAlert className="w-5 h-5" />
                  </div>
                  <div>
                    <h3 className="text-base font-bold text-slate-900">
                      Confirmation de suppression du magasin
                    </h3>
                    <span className="text-xs font-mono font-bold text-slate-500">
                      {warehouseToDelete.code} — {warehouseToDelete.name}
                    </span>
                  </div>
                </div>
                <button
                  onClick={() => setWarehouseToDelete(null)}
                  className="text-slate-400 hover:text-slate-600 p-1 rounded"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="space-y-3 text-xs text-slate-600">
                <p>
                  Êtes-vous sûr de vouloir supprimer définitivement le magasin{' '}
                  <strong>{warehouseToDelete.name}</strong> ?
                </p>

                <div className="p-3 bg-rose-50 border border-rose-200 rounded-lg text-rose-900 space-y-1">
                  <p className="font-semibold">Suppression définitive :</p>
                  <p className="text-[11px] leading-relaxed">
                    {whStockCount > 0
                      ? `Ce magasin contient actuellement ${whStockCount.toLocaleString('fr-FR')} pièce(s) enregistrée(s). En confirmant, le magasin et ses lignes de stock rattachées seront définitivement supprimés.`
                      : `En confirmant, ce magasin et ses traces associées seront définitivement supprimés.`}
                  </p>
                </div>
              </div>

              <div className="pt-2 flex justify-end gap-2 text-xs">
                <button
                  type="button"
                  onClick={() => setWarehouseToDelete(null)}
                  className="px-4 py-2 border border-slate-300 rounded-lg text-slate-700 hover:bg-slate-50 font-medium cursor-pointer"
                >
                  Annuler
                </button>
                <button
                  type="button"
                  onClick={handleConfirmDelete}
                  className="px-4 py-2 bg-rose-600 hover:bg-rose-700 text-white rounded-lg font-bold shadow-xs inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Confirmer la suppression</span>
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      <QuickPricingModal
        isOpen={isQuickPricingOpen}
        onClose={() => setIsQuickPricingOpen(false)}
        warehouseId={inspectedWarehouseId === 'ALL' ? undefined : inspectedWarehouseId}
        onSuccess={(message) => setDeleteFeedback({ type: 'success', message })}
      />

      <BinLabelsPrintModal
        isOpen={isBinLabelsOpen}
        articles={binLabelsTargetArticles || filteredStockArticles}
        stocks={stocks}
        warehouses={warehouses}
        warehouseId={inspectedWarehouseId === 'ALL' ? undefined : inspectedWarehouseId}
        companyName={companyInfo?.name}
        onClose={() => {
          setIsBinLabelsOpen(false);
          setBinLabelsTargetArticles(null);
        }}
      />

      <BulkLocationModal
        isOpen={isBulkLocationOpen}
        selectedArticles={selectedArticlesList}
        warehouses={warehouses}
        defaultWarehouseId={inspectedWarehouseId === 'ALL' ? warehouses[0]?.id : inspectedWarehouseId}
        onClose={() => setIsBulkLocationOpen(false)}
        onApply={handleBulkAssignLocation}
      />

      {isIntegrityModalOpen && (
        <StockIntegrityModal
          onClose={() => setIsIntegrityModalOpen(false)}
          onInspectArticle={(articleId) => {
            const art = articles.find((a) => a.id === articleId);
            if (art) setSelectedArticleDetail(art);
          }}
        />
      )}

      <ConfirmModal
        isOpen={!!brandToDelete}
        title="Supprimer cette marque sans stock ?"
        message={
          brandToDelete
            ? `Voulez-vous supprimer la marque « ${brandToDelete.brand} » de la référence ${brandToDelete.article.mainReference} ? Son stock est à 0 dans tous les dépôts. La pièce elle-même sera conservée.`
            : ''
        }
        confirmLabel="Supprimer la marque"
        variant="danger"
        onCancel={() => setBrandToDelete(null)}
        onConfirm={() => {
          if (!brandToDelete) return;
          const res = removeZeroStockBrand(brandToDelete.article.id, brandToDelete.brand);
          setDeleteFeedback({
            type: res.success ? 'success' : 'error',
            message:
              res.error ||
              res.message ||
              `Marque « ${brandToDelete.brand} » supprimée de ${brandToDelete.article.mainReference}.`,
          });
          setBrandToDelete(null);
        }}
      />

      <ConfirmModal
        isOpen={isPurgeBrandsConfirmOpen}
        title="Purger toutes les marques sans stock ?"
        message={`Cette action va supprimer ${zeroStockBrandsSummary.brandCount} marque(s) dont le stock est à 0 dans tous les magasins, réparties sur ${zeroStockBrandsSummary.articlesCount} référence(s). Les marques ayant du stock positif et toutes les fiches pièces seront intactes.`}
        confirmLabel={`Purger (${zeroStockBrandsSummary.brandCount})`}
        variant="danger"
        onCancel={() => setIsPurgeBrandsConfirmOpen(false)}
        onConfirm={() => {
          const res = purgeAllZeroStockBrands();
          setDeleteFeedback({
            type: res.success ? 'success' : 'error',
            message: res.error || res.message,
          });
          if (res.success && selectedBrand !== 'ALL') {
            setSelectedBrand('ALL');
          }
          setIsPurgeBrandsConfirmOpen(false);
        }}
      />
    </div>
  );
};
