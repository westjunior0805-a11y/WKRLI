import React, { useState, useMemo, useDeferredValue, useEffect, useCallback, useRef } from 'react';
import { useStock } from '../../context/StockContext';
import { Article, ArticleBrandOffer, PaymentMethod, Quote, Sale, SavedSaleDraft, StockLocationSlot } from '../../types';
import { formatFCFA, formatDateTime, formatDate } from '../../utils/formatters';
import {
  formatSalePriceRange,
  getArticleBrandOffers,
  getEffectiveArticleBrandOffers,
  getBrandStockAcrossWarehouses,
  getSingleWarehouseBrandLocation,
  getWarehouseBrandLocationSlots,
  formatSlotDisplayLabel,
  isVirtualLegacySlotId,
  stripWarehousePrefix,
  cleanBrandName,
} from '../../utils/articleHelpers';
import { buildArticlePriceUpdate } from '../../utils/pricingHelpers';
import {
  fuzzyFilter,
  scoreArticleByScope,
  SearchTargetScope,
  SEARCH_SCOPE_OPTIONS,
} from '../../utils/fuzzySearch';
import {
  computeAllCustomersLoyalty,
  getTierVisualMeta,
} from '../../utils/customerLoyalty';
import {
  Search,
  ShoppingCart,
  Trash2,
  Plus,
  Minus,
  CheckCircle2,
  AlertTriangle,
  User,
  CreditCard,
  ShieldCheck,
  Edit2,
  X,
  Boxes,
  MapPin,
  Bookmark,
  FolderOpen,
  Percent,
  Clock,
  Calendar,
  Lock as LockIcon,
  Snowflake,
  RotateCcw,
  Info,
  Barcode,
  Image as ImageIcon,
  SlidersHorizontal,
  ChevronDown,
  ChevronUp,
  Building2,
  Tag,
  FileText,
  Layers,
  ShoppingBag,
  Wrench,
  ArrowLeftRight,
} from 'lucide-react';
import { ReceiptModal } from './ReceiptModal';
import { QuotePrintModal } from '../quotes/QuotePrintModal';
import { ArticleDetailModal } from '../catalog/ArticleDetailModal';
import { ArticleFormModal } from '../catalog/ArticleFormModal';
import { QuickStockEditModal } from '../catalog/QuickStockEditModal';
import { NumericInput } from '../common/NumericInput';
import { OrderStatusBadge } from '../common/OrderStatusBadge';

function getCompatibleMachinesDisplay(art: Article): string[] {
  const coveredModels = new Set<string>();
  const labels: string[] = [];
  const seenLabels = new Set<string>();

  for (const app of art.machineApplications || []) {
    const model = app.model?.trim();
    if (!model) continue;
    const prefix = app.serialPrefix?.trim();
    const label = prefix ? `${model} (${prefix})` : model;
    const labelKey = label.toUpperCase();
    coveredModels.add(model.toUpperCase());
    coveredModels.add(labelKey);
    if (!seenLabels.has(labelKey)) {
      seenLabels.add(labelKey);
      labels.push(label);
    }
  }

  for (const raw of art.compatibleMachines || []) {
    const clean = raw?.trim();
    if (!clean) continue;
    const key = clean.toUpperCase();
    if (coveredModels.has(key) || seenLabels.has(key)) continue;
    seenLabels.add(key);
    labels.push(clean);
  }

  return labels;
}

interface CartItem {
  article: Article;
  quantity: number;
  unitPrice: number;
  catalogPrice: number;
  discountPercent: number;
  discountAmount: number;
  isPriceOverridden: boolean;
  overriddenReason?: string;
  selectedBrandOffer?: ArticleBrandOffer;
  sourceWarehouseId?: string;
  sourceWarehouseName?: string;
  sourceLocation?: string;
  sourceLocationSlotId?: string;
  sourcePackaging?: string;
}

interface SaleProductOption {
  key: string;
  article: Article;
  brandOffer: ArticleBrandOffer;
  brand: string;
  warehouseId: string;
  warehouseName: string;
  warehouseCode: string;
  location: string;
  stockQty: number;
  salePrice: number;
}

interface TenderEntry {
  method: PaymentMethod;
  amount: number;
  reference?: string;
  notes?: string;
}

interface NewSaleViewProps {
  onOpenStockIn?: (articleId: string) => void;
  onOpenStockOut?: (articleId: string) => void;
  onOpenPurchaseOrder?: (articleId?: string, brand?: string) => void;
  onNavigateToPurchaseOrder?: (orderId: string) => void;
}

export const NewSaleView: React.FC<NewSaleViewProps> = ({
  onOpenStockIn,
  onOpenStockOut,
  onOpenPurchaseOrder,
  onNavigateToPurchaseOrder,
}) => {
  const {
    articles,
    stocks,
    warehouses,
    customers,
    sales,
    payments,
    loyaltyPolicy,
    users,
    getTotalStockForArticle,
    getStockForArticleAndWarehouse,
    getActiveOrderForArticle,
    boutiqueWarehouseId,
    getBoutiqueMinThreshold,
    replenishmentQueue,
    addToReplenishmentQueue,
    recordSale,
    createQuote,
    updateArticle,
    selectedWarehouseId,
    getActiveCashSession,
    cashSessions,
    currentUser,
    currentPermissions,
    showProductImages,
    isStockFrozen,
    pendingSales: savedDrafts,
    addPendingSale,
    deletePendingSale,
  } = useStock();

  const heroSearchInputRef = useRef<HTMLInputElement>(null);
  const step2SearchInputRef = useRef<HTMLInputElement>(null);

  // Modals for viewing/editing part details
  const [detailArticle, setDetailArticle] = useState<Article | null>(null);
  const [editingArticle, setEditingArticle] = useState<Article | null>(null);
  const [quickEditTarget, setQuickEditTarget] = useState<{
    article: Article;
    brand?: string;
    warehouseId?: string | null;
  } | null>(null);

  // Saisie rapide de prix à la volée pour les pièces à 0 FCFA
  const [pendingZeroPriceItem, setPendingZeroPriceItem] = useState<{
    article: Article;
    chosenOffer?: ArticleBrandOffer;
    chosenBrand: string;
    chosenWhId: string;
    chosenWhName: string;
    chosenLoc: string;
    chosenSlotId?: string;
    chosenPackaging?: string;
    stockQty: number;
    currentPurchasePrice: number;
  } | null>(null);
  const [quickSalePriceInput, setQuickSalePriceInput] = useState<number>(0);
  const [quickPurchasePriceInput, setQuickPurchasePriceInput] = useState<number>(0);
  const [saveQuickPriceToCatalog, setSaveQuickPriceToCatalog] = useState<boolean>(true);
  const [quickPriceError, setQuickPriceError] = useState<string>('');

  // Sélection manuelle obligatoire d'emplacement/conditionnement (ex: Sachet vs Paquet)
  const [pendingSlotSelection, setPendingSlotSelection] = useState<{
    article: Article;
    chosenOffer?: ArticleBrandOffer;
    chosenBrand: string;
    chosenWhId: string;
    chosenWhName: string;
    initialPrice: number;
    stockQty: number;
    slots: StockLocationSlot[];
    targetCartIndex?: number;
  } | null>(null);

  // Date selection & Admin backdating approval
  const [saleDate, setSaleDate] = useState<string>(() => new Date().toISOString().slice(0, 10));
  const [isAdminApprovedForBackdating, setIsAdminApprovedForBackdating] = useState<boolean>(false);
  const [isAdminApprovalModalOpen, setIsAdminApprovalModalOpen] = useState<boolean>(false);
  const [selectedAdminId, setSelectedAdminId] = useState<string>('');
  const [adminPinInput, setAdminPinInput] = useState<string>('');
  const [adminApprovalError, setAdminApprovalError] = useState<string>('');

  // Default store warehouse for recording sale accounting
  const defaultWarehouse = warehouses.find((w) => w.isDefault) || warehouses[0];
  const warehouseId = selectedWarehouseId || defaultWarehouse?.id || 'mag_principal';

  // Search state
  const [searchQuery, setSearchQuery] = useState('');
  const [searchScope, setSearchScope] = useState<SearchTargetScope>('ALL');
  const [selectedCategory, setSelectedCategory] = useState<string>('ALL');
  const [isStep2SearchOpen, setIsStep2SearchOpen] = useState<boolean>(false);
  const deferredSearchQuery = useDeferredValue(searchQuery);

  // Cart state
  const [cart, setCart] = useState<CartItem[]>([]);

  // Customer selection & Unified Search Combobox (Block 1)
  const [customerType, setCustomerType] = useState<'REGISTERED' | 'WALK_IN'>('WALK_IN');
  const [selectedCustomerId, setSelectedCustomerId] = useState<string>('');
  const [customerSearchQuery, setCustomerSearchQuery] = useState('');
  const [isCustomerDropdownOpen, setIsCustomerDropdownOpen] = useState<boolean>(false);
  const customerComboboxRef = useRef<HTMLDivElement>(null);
  const [walkInName, setWalkInName] = useState('Client Comptoir');
  const [walkInPhone, setWalkInPhone] = useState('');
  const [orderRef, setOrderRef] = useState('');
  const [saleNotes, setSaleNotes] = useState('');

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (
        customerComboboxRef.current &&
        !customerComboboxRef.current.contains(e.target as Node)
      ) {
        setIsCustomerDropdownOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  // Global Discount & Secondary Options
  const [globalDiscountMode, setGlobalDiscountMode] = useState<'PERCENT' | 'MANUAL'>('PERCENT');
  const [globalDiscountPercent, setGlobalDiscountPercent] = useState<number>(0);
  const [globalDiscountManual, setGlobalDiscountManual] = useState<number>(0);
  const [showExtraInvoiceOptions, setShowExtraInvoiceOptions] = useState<boolean>(false);

  // Saved Sale Lists (real-time synced across devices via StockContext / Firestore)
  const [isSavedDraftsModalOpen, setIsSavedDraftsModalOpen] = useState(false);
  const [draftToDeleteId, setDraftToDeleteId] = useState<string | null>(null);
  const [successBanner, setSuccessBanner] = useState<string | null>(null);
  const [imagePreviewUrl, setImagePreviewUrl] = useState<{
    url: string;
    title: string;
    ref: string;
  } | null>(null);

  // Payment Tenders (Block 4 of Model 2)
  const [tenders, setTenders] = useState<TenderEntry[]>([{ method: 'ESPECES', amount: 0 }]);
  const [isMultiPaymentMode, setIsMultiPaymentMode] = useState<boolean>(false);

  // Form submission state & modals
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isConfirmSaleModalOpen, setIsConfirmSaleModalOpen] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');
  const [completedSale, setCompletedSale] = useState<Sale | null>(null);
  const [createdQuoteForPrint, setCreatedQuoteForPrint] = useState<Quote | null>(null);
  const [receiptFormat] = useState<'THERMAL' | 'A4' | 'BL'>('A4');

  // Post-sale boutique under-threshold replenishment proposal popup
  interface PostSaleReplenishItem {
    articleId: string;
    mainReference: string;
    designation: string;
    brand: string;
    unit: string;
    postSaleBoutiqueStock: number;
    boutiqueNorm: number;
    missingQty: number;
    otherDepots: Array<{ warehouseId: string; warehouseName: string; availableQty: number }>;
    selected: boolean;
    sourceWarehouseId: string;
    quantity: number;
    alreadyQueuedQty: number;
  }
  const [postSaleReplenishModal, setPostSaleReplenishModal] = useState<{
    receiptNumber: string;
    boutiqueWarehouseId: string;
    boutiqueWarehouseName: string;
    items: PostSaleReplenishItem[];
  } | null>(null);

  // Price override modal state
  const [overrideItemIndex, setOverrideItemIndex] = useState<number | null>(null);
  const [overridePriceInput, setOverridePriceInput] = useState<number>(0);
  const [overrideReasonInput, setOverrideReasonInput] = useState('');

  // Complete reset function ("rafraîchir la page comme neuf pour préparer une nouvelle vente")
  // Returns automatically to State 1 (Single Large Centered Search Div)
  const resetSalePageAsNew = useCallback(() => {
    setSearchQuery('');
    setSearchScope('ALL');
    setSelectedCategory('ALL');
    setIsStep2SearchOpen(false);
    setCart([]);
    setCustomerType('WALK_IN');
    setSelectedCustomerId('');
    setCustomerSearchQuery('');
    setIsCustomerDropdownOpen(false);
    setWalkInName('Client Comptoir');
    setWalkInPhone('');
    setOrderRef('');
    setSaleNotes('');
    setGlobalDiscountMode('PERCENT');
    setGlobalDiscountPercent(0);
    setGlobalDiscountManual(0);
    setShowExtraInvoiceOptions(false);
    setTenders([{ method: 'ESPECES', amount: 0 }]);
    setIsMultiPaymentMode(false);
    setSaleDate(new Date().toISOString().slice(0, 10));
    setIsAdminApprovedForBackdating(false);
    setErrorMessage('');
    setSuccessBanner(null);
    setOverrideItemIndex(null);
    setDetailArticle(null);
    setTimeout(() => {
      heroSearchInputRef.current?.focus();
    }, 60);
  }, []);

  const adminUsers = useMemo(() => {
    return users.filter((u) => u.role === 'ADMIN');
  }, [users]);

  const handleAdminApprovalSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setAdminApprovalError('');

    const targetAdmin =
      (selectedAdminId ? adminUsers.find((u) => u.id === selectedAdminId) : null) || adminUsers[0];
    if (!targetAdmin) {
      setAdminApprovalError('Aucun profil administrateur trouvé.');
      return;
    }

    const expectedPin = targetAdmin.pinCode || '0000';
    if (adminPinInput.trim() !== expectedPin) {
      setAdminApprovalError('Code PIN administrateur incorrect.');
      return;
    }

    setIsAdminApprovedForBackdating(true);
    setIsAdminApprovalModalOpen(false);
    setAdminPinInput('');
  };

  const activeCashSession =
    getActiveCashSession(warehouseId) || cashSessions.find((s) => s.status === 'OPEN');
  const frozenCashSession = cashSessions.find((s) => s.status === 'FROZEN');

  const stocksByArticleId = useMemo(() => {
    const map = new Map<string, (typeof stocks)[number][]>();
    for (const s of stocks) {
      const list = map.get(s.articleId);
      if (list) list.push(s);
      else map.set(s.articleId, [s]);
    }
    return map;
  }, [stocks]);

  const getAllBrandOffersForArticle = useCallback(
    (article: Article): ArticleBrandOffer[] => {
      const articleStocks = stocksByArticleId.get(article.id) || [];
      return getEffectiveArticleBrandOffers(article, articleStocks);
    },
    [stocksByArticleId]
  );

  const getPureWarehouseLocation = useCallback(
    (article: Article, brandName: string, targetWhId: string): string => {
      const articleStocks = stocksByArticleId.get(article.id) || [];
      const st = articleStocks.find((s) => s.warehouseId === targetWhId);
      const whObj = warehouses.find((w) => w.id === targetWhId);
      const rawLoc = getSingleWarehouseBrandLocation(
        st,
        article,
        brandName,
        targetWhId,
        warehouses,
        articleStocks
      );
      const stripped = stripWarehousePrefix(rawLoc, warehouses, whObj?.name);
      if (stripped) return stripped;

      const detailed = [
        article.rack ? `${article.rack}` : '',
        article.shelf ? `${article.shelf}` : '',
        article.bin ? `${article.bin}` : '',
      ]
        .filter(Boolean)
        .join('-');
      if (detailed) return detailed;

      const fallbackStripped = stripWarehousePrefix(
        article.defaultLocation,
        warehouses,
        whObj?.name
      );
      return fallbackStripped || 'Non renseigné';
    },
    [stocksByArticleId, warehouses]
  );

  const getSaleOptionsForArticle = useCallback(
    (article: Article): SaleProductOption[] => {
      const offers = getAllBrandOffersForArticle(article);
      const articleStocks = stocksByArticleId.get(article.id) || [];
      const options: SaleProductOption[] = [];

      // Collect all warehouses known in app + any referenced in articleStocks
      const whList = [...warehouses];
      articleStocks.forEach((st) => {
        if (!whList.some((w) => w.id === st.warehouseId)) {
          whList.push({
            id: st.warehouseId,
            code: st.warehouseId,
            name: st.warehouseId,
            location: '',
            phone: '',
            manager: '',
            isActive: true,
            isDefault: false,
          });
        }
      });

      const isMultiBrand = offers.length > 1;
      const resolveOfferSalePrice = (offer?: ArticleBrandOffer) => {
        if (offer && offer.salePrice > 0) return offer.salePrice;
        return isMultiBrand ? 0 : article.salePrice;
      };

      offers.forEach((offer, offerIdx) => {
        const brandLabel = cleanBrandName(offer.brand);
        let addedPositiveForOffer = false;

        whList.forEach((wh) => {
          const st = articleStocks.find((s) => s.warehouseId === wh.id);
          const qtyInWh = st
            ? getBrandStockAcrossWarehouses([st], article, brandLabel, wh.id)
            : 0;

          if (qtyInWh > 0) {
            const loc = getPureWarehouseLocation(article, brandLabel, wh.id);
            options.push({
              key: `${article.id}__${offer.id}__${wh.id}__${offerIdx}`,
              article,
              brandOffer: offer,
              brand: brandLabel,
              warehouseId: wh.id,
              warehouseName: wh.name,
              warehouseCode: wh.code,
              location: loc,
              stockQty: qtyInWh,
              salePrice: resolveOfferSalePrice(offer),
            });
            addedPositiveForOffer = true;
          }
        });

        if (!addedPositiveForOffer && isStockFrozen) {
          const fallbackWh =
            (selectedWarehouseId && whList.find((w) => w.id === selectedWarehouseId)) ||
            whList.find((w) => w.id === warehouseId) ||
            defaultWarehouse ||
            whList[0];
          if (fallbackWh) {
            const loc = getPureWarehouseLocation(
              article,
              brandLabel,
              fallbackWh.id
            );
            options.push({
              key: `${article.id}__${offer.id}__${fallbackWh.id}__frozen__${offerIdx}`,
              article,
              brandOffer: offer,
              brand: brandLabel,
              warehouseId: fallbackWh.id,
              warehouseName: fallbackWh.name,
              warehouseCode: fallbackWh.code,
              location: loc,
              stockQty: 0,
              salePrice: resolveOfferSalePrice(offer),
            });
          }
        }
      });

      // Fallback if total stock > 0 globally but brand breakdown missed a warehouse
      if (options.length === 0) {
        const defaultOffer = offers[0];
        const brandLabel = defaultOffer
          ? cleanBrandName(defaultOffer.brand)
          : cleanBrandName(article.brand);
        const positiveWhStocks = articleStocks.filter((s) => (Number(s.quantity) || 0) > 0);
        if (positiveWhStocks.length > 0) {
          positiveWhStocks.forEach((st, idx) => {
            const wh = whList.find((w) => w.id === st.warehouseId);
            const loc = getPureWarehouseLocation(article, brandLabel, st.warehouseId);
            options.push({
              key: `${article.id}__fallback__${st.warehouseId}__${idx}`,
              article,
              brandOffer: defaultOffer,
              brand: brandLabel,
              warehouseId: st.warehouseId,
              warehouseName: wh?.name || st.warehouseId,
              warehouseCode: wh?.code || st.warehouseId,
              location: loc,
              stockQty: Number(st.quantity) || 0,
              salePrice: resolveOfferSalePrice(defaultOffer),
            });
          });
        } else {
          const fallbackWh = defaultWarehouse || whList[0];
          if (fallbackWh) {
            options.push({
              key: `${article.id}__empty__${fallbackWh.id}`,
              article,
              brandOffer: defaultOffer,
              brand: brandLabel,
              warehouseId: fallbackWh.id,
              warehouseName: fallbackWh.name,
              warehouseCode: fallbackWh.code,
              location: getPureWarehouseLocation(article, brandLabel, fallbackWh.id),
              stockQty: 0,
              salePrice: resolveOfferSalePrice(defaultOffer),
            });
          }
        }
      }

      // Sort: positive stock first, active selected warehouse first, then higher stock
      return options.sort((a, b) => {
        if (a.stockQty > 0 && b.stockQty <= 0) return -1;
        if (a.stockQty <= 0 && b.stockQty > 0) return 1;
        if (selectedWarehouseId) {
          if (a.warehouseId === selectedWarehouseId && b.warehouseId !== selectedWarehouseId)
            return -1;
          if (a.warehouseId !== selectedWarehouseId && b.warehouseId === selectedWarehouseId)
            return 1;
        }
        return b.stockQty - a.stockQty;
      });
    },
    [
      getAllBrandOffersForArticle,
      stocksByArticleId,
      warehouses,
      getPureWarehouseLocation,
      isStockFrozen,
      selectedWarehouseId,
      warehouseId,
      defaultWarehouse,
    ]
  );

  const availableCategories = useMemo(() => {
    const set = new Set<string>();
    articles.forEach((a) => {
      if (a.status !== 'archived' && a.category?.trim()) {
        set.add(a.category.trim());
      }
    });
    return Array.from(set).sort();
  }, [articles]);

  // Aggregate sales frequency (distinct sales) and total quantity per article to surface best-sellers when no search query is typed
  const salesStatsByArticleId = useMemo(() => {
    const map = new Map<string, { saleCount: number; totalQtySold: number }>();
    for (const sale of sales) {
      if (sale.status === 'CANCELLED' || sale.status === 'REFUNDED') continue;
      const seenInSale = new Set<string>();
      for (const item of sale.items) {
        const qty = item.quantity || 0;
        if (qty <= 0) continue;
        const prev = map.get(item.articleId) || { saleCount: 0, totalQtySold: 0 };
        prev.totalQtySold += qty;
        if (!seenInSale.has(item.articleId)) {
          prev.saleCount += 1;
          seenInSale.add(item.articleId);
        }
        map.set(item.articleId, prev);
      }
    }
    return map;
  }, [sales]);

  const hasAnySales = salesStatsByArticleId.size > 0;

  // Filtered Articles for Search (includes out-of-stock parts when user is actively searching)
  const filteredArticles = useMemo(() => {
    const trimmedQuery = deferredSearchQuery.trim();

    const activeArticles = articles.filter((art) => {
      if (art.status === 'archived') return false;
      if (!trimmedQuery && !isStockFrozen) {
        const totalStock = getTotalStockForArticle(art.id);
        if (totalStock <= 0) return false;
      }
      if (selectedCategory !== 'ALL' && art.category !== selectedCategory) {
        return false;
      }
      return true;
    });

    if (!trimmedQuery) {
      return [...activeArticles]
        .sort((a, b) => {
          const statsA = salesStatsByArticleId.get(a.id);
          const statsB = salesStatsByArticleId.get(b.id);
          const countDiff = (statsB?.saleCount || 0) - (statsA?.saleCount || 0);
          if (countDiff !== 0) return countDiff;
          const qtyDiff = (statsB?.totalQtySold || 0) - (statsA?.totalQtySold || 0);
          if (qtyDiff !== 0) return qtyDiff;
          const stockDiff = getTotalStockForArticle(b.id) - getTotalStockForArticle(a.id);
          if (stockDiff !== 0) return stockDiff;
          return a.mainReference.localeCompare(b.mainReference);
        })
        .slice(0, 15);
    }

    const scored: Array<{ art: Article; score: number; hasStock: boolean }> = [];
    for (const art of activeArticles) {
      const artStocks = stocksByArticleId.get(art.id) || [];
      const score = scoreArticleByScope(art, trimmedQuery, searchScope, artStocks);
      if (score > 0) {
        scored.push({
          art,
          score,
          hasStock: isStockFrozen || getTotalStockForArticle(art.id) > 0,
        });
      }
    }

    scored.sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      if (a.hasStock !== b.hasStock) return a.hasStock ? -1 : 1;
      return a.art.mainReference.localeCompare(b.art.mainReference);
    });

    return scored.slice(0, 25).map((s) => s.art);
  }, [
    articles,
    stocksByArticleId,
    salesStatsByArticleId,
    deferredSearchQuery,
    searchScope,
    isStockFrozen,
    getTotalStockForArticle,
    selectedCategory,
  ]);

  // Aggregate sales frequency per customer to surface most frequent customers at top of dropdown
  const customerSalesStatsById = useMemo(() => {
    const map = new Map<string, { saleCount: number; lastSaleTime: number }>();
    for (const sale of sales) {
      if (sale.status === 'CANCELLED' || sale.status === 'REFUNDED') continue;
      if (!sale.customerId) continue;
      const prev = map.get(sale.customerId) || { saleCount: 0, lastSaleTime: 0 };
      prev.saleCount += 1;
      const ts = Date.parse(sale.date || '');
      if (!Number.isNaN(ts) && ts > prev.lastSaleTime) {
        prev.lastSaleTime = ts;
      }
      map.set(sale.customerId, prev);
    }
    return map;
  }, [sales]);

  const customerLoyaltyMap = useMemo(
    () => computeAllCustomersLoyalty(customers, sales, payments, loyaltyPolicy),
    [customers, sales, payments, loyaltyPolicy]
  );

  const handleSelectRegisteredCustomer = useCallback(
    (customerId: string) => {
      setSelectedCustomerId(customerId);
      setCustomerSearchQuery('');
      setIsCustomerDropdownOpen(false);
      if (loyaltyPolicy.enabled && loyaltyPolicy.autoApplyDiscountInPos) {
        const lm = customerLoyaltyMap.get(customerId);
        if (lm && lm.effectiveDiscountPercent > 0) {
          setGlobalDiscountMode('PERCENT');
          setGlobalDiscountPercent(lm.effectiveDiscountPercent);
          setGlobalDiscountManual(0);
        }
      }
    },
    [loyaltyPolicy.enabled, loyaltyPolicy.autoApplyDiscountInPos, customerLoyaltyMap]
  );

  const customersByFrequency = useMemo(() => {
    return [...customers].sort((a, b) => {
      const statsA = customerSalesStatsById.get(a.id);
      const statsB = customerSalesStatsById.get(b.id);
      const countDiff = (statsB?.saleCount || 0) - (statsA?.saleCount || 0);
      if (countDiff !== 0) return countDiff;
      const recencyDiff = (statsB?.lastSaleTime || 0) - (statsA?.lastSaleTime || 0);
      if (recencyDiff !== 0) return recencyDiff;
      return a.name.localeCompare(b.name, 'fr');
    });
  }, [customers, customerSalesStatsById]);

  const filteredCustomers = useMemo(() => {
    if (!customerSearchQuery.trim()) {
      return customersByFrequency.slice(0, 30);
    }
    return fuzzyFilter(customersByFrequency, customerSearchQuery.trim(), (c) => [
      c.name,
      c.code,
      c.phone,
      c.email,
      c.address,
      c.notes,
    ]).slice(0, 25);
  }, [customersByFrequency, customerSearchQuery]);

  // Cart & Discount Calculations
  const subtotal = useMemo(() => {
    return cart.reduce((sum, item) => sum + item.quantity * item.unitPrice, 0);
  }, [cart]);

  const lineDiscountsTotal = useMemo(() => {
    return cart.reduce((sum, item) => sum + item.discountAmount, 0);
  }, [cart]);

  const subtotalAfterLineDiscounts = Math.max(0, subtotal - lineDiscountsTotal);

  const computedGlobalDiscount = useMemo(() => {
    if (subtotalAfterLineDiscounts <= 0) return 0;
    if (globalDiscountMode === 'PERCENT') {
      const clampedPct = Math.min(100, Math.max(0, globalDiscountPercent || 0));
      return Math.round((subtotalAfterLineDiscounts * clampedPct) / 100);
    } else {
      return Math.min(
        subtotalAfterLineDiscounts,
        Math.max(0, Math.round(globalDiscountManual || 0))
      );
    }
  }, [
    subtotalAfterLineDiscounts,
    globalDiscountMode,
    globalDiscountPercent,
    globalDiscountManual,
  ]);

  const totalDiscount = lineDiscountsTotal + computedGlobalDiscount;
  const netTotal = Math.max(0, subtotal - totalDiscount);

  // Sync single tender amount with netTotal when cart changes (only in single-payment mode)
  useEffect(() => {
    if (cart.length === 0) {
      setTenders([{ method: 'ESPECES', amount: 0 }]);
      setIsMultiPaymentMode(false);
      return;
    }
    if (isMultiPaymentMode) return;
    setTenders((prev) => {
      if (prev.length === 1 && prev[0].method !== 'CREDIT') {
        return [{ ...prev[0], amount: netTotal }];
      }
      return prev;
    });
  }, [netTotal, cart.length, isMultiPaymentMode]);

  const totalTendered = useMemo(() => {
    return tenders.reduce((sum, t) => {
      if (t.method === 'CREDIT') return sum;
      return sum + (Number(t.amount) || 0);
    }, 0);
  }, [tenders]);

  const remainingBalanceDue = Math.max(0, netTotal - totalTendered);
  const changeToReturn = totalTendered > netTotal ? totalTendered - netTotal : 0;

  const commitCartLine = (params: {
    article: Article;
    unitPrice: number;
    catalogPrice: number;
    isPriceOverridden: boolean;
    chosenOffer?: ArticleBrandOffer;
    chosenBrand: string;
    chosenWhId: string;
    chosenWhName: string;
    chosenLoc: string;
    chosenSlotId?: string;
    chosenPackaging?: string;
  }) => {
    const cleanSlotId =
      params.chosenSlotId && !isVirtualLegacySlotId(params.chosenSlotId)
        ? params.chosenSlotId
        : undefined;

    const existingIndex = cart.findIndex(
      (i) =>
        i.article.id === params.article.id &&
        (i.selectedBrandOffer
          ? cleanBrandName(i.selectedBrandOffer.brand)
          : cleanBrandName(i.article.brand)
        ).toLowerCase() === cleanBrandName(params.chosenBrand).toLowerCase() &&
        (i.sourceWarehouseId || warehouseId) === params.chosenWhId &&
        (i.sourceLocationSlotId || '') === (cleanSlotId || '')
    );

    if (existingIndex >= 0) {
      const existing = cart[existingIndex];
      const updated = [...cart];
      const newQty = existing.quantity + 1;
      const effectivePrice = existing.unitPrice > 0 ? existing.unitPrice : params.unitPrice;
      const rawLine = newQty * effectivePrice;
      const discAmt =
        existing.discountPercent > 0
          ? Math.round((rawLine * existing.discountPercent) / 100)
          : existing.discountAmount;

      updated[existingIndex] = {
        ...existing,
        quantity: newQty,
        unitPrice: effectivePrice,
        catalogPrice: existing.catalogPrice > 0 ? existing.catalogPrice : params.catalogPrice,
        discountAmount: discAmt,
        sourceLocation: params.chosenLoc || existing.sourceLocation,
        sourceLocationSlotId: cleanSlotId ?? existing.sourceLocationSlotId,
        sourcePackaging: params.chosenPackaging ?? existing.sourcePackaging,
      };
      setCart(updated);
    } else {
      setCart([
        ...cart,
        {
          article: params.article,
          quantity: 1,
          unitPrice: params.unitPrice,
          catalogPrice: params.catalogPrice,
          discountPercent: 0,
          discountAmount: 0,
          isPriceOverridden: params.isPriceOverridden,
          selectedBrandOffer: params.chosenOffer,
          sourceWarehouseId: params.chosenWhId,
          sourceWarehouseName: params.chosenWhName,
          sourceLocation: params.chosenLoc,
          sourceLocationSlotId: cleanSlotId,
          sourcePackaging: params.chosenPackaging || undefined,
        },
      ]);
    }

    setSearchQuery('');
    setIsStep2SearchOpen(false);
  };

  const getCartQtyForSlot = useCallback(
    (
      articleId: string,
      whId: string,
      brand: string,
      slotId?: string,
      excludeIndex?: number
    ): number => {
      const normB = cleanBrandName(brand).toLowerCase();
      const targetSlotId = slotId && !isVirtualLegacySlotId(slotId) ? slotId : '';
      return cart.reduce((sum, line, idx) => {
        if (excludeIndex !== undefined && idx === excludeIndex) return sum;
        const lineBrand = line.selectedBrandOffer
          ? cleanBrandName(line.selectedBrandOffer.brand)
          : cleanBrandName(line.article.brand);
        if (
          line.article.id === articleId &&
          (line.sourceWarehouseId || warehouseId) === whId &&
          lineBrand.toLowerCase() === normB &&
          (line.sourceLocationSlotId || '') === targetSlotId
        ) {
          return sum + line.quantity;
        }
        return sum;
      }, 0);
    },
    [cart, warehouseId]
  );

  const proceedAddWithResolvedSlot = (params: {
    article: Article;
    chosenOffer?: ArticleBrandOffer;
    chosenBrand: string;
    chosenWhId: string;
    chosenWhName: string;
    chosenLoc: string;
    chosenSlotId?: string;
    chosenPackaging?: string;
    initialPrice: number;
    stockQty: number;
  }) => {
    const cleanSlotId =
      params.chosenSlotId && !isVirtualLegacySlotId(params.chosenSlotId)
        ? params.chosenSlotId
        : undefined;

    const existingIndex = cart.findIndex(
      (i) =>
        i.article.id === params.article.id &&
        (i.selectedBrandOffer
          ? cleanBrandName(i.selectedBrandOffer.brand)
          : cleanBrandName(i.article.brand)
        ).toLowerCase() === params.chosenBrand.toLowerCase() &&
        (i.sourceWarehouseId || warehouseId) === params.chosenWhId &&
        (i.sourceLocationSlotId || '') === (cleanSlotId || '')
    );

    const existingLineHasPrice = existingIndex >= 0 && cart[existingIndex].unitPrice > 0;
    if ((!params.initialPrice || params.initialPrice <= 0) && !existingLineHasPrice) {
      const allOffers = getAllBrandOffersForArticle(params.article);
      const isMultiBrand = allOffers.length > 1;
      const currentPurchase = isMultiBrand
        ? Number(params.chosenOffer?.purchasePrice) || 0
        : Number(params.chosenOffer?.purchasePrice) || Number(params.article.purchasePrice) || 0;
      setPendingZeroPriceItem({
        article: params.article,
        chosenOffer: params.chosenOffer,
        chosenBrand: params.chosenBrand,
        chosenWhId: params.chosenWhId,
        chosenWhName: params.chosenWhName,
        chosenLoc: params.chosenLoc,
        chosenSlotId: cleanSlotId,
        chosenPackaging: params.chosenPackaging,
        stockQty: params.stockQty,
        currentPurchasePrice: currentPurchase,
      });
      setQuickSalePriceInput(0);
      setQuickPurchasePriceInput(currentPurchase);
      setSaveQuickPriceToCatalog(
        currentPermissions.canManageCatalog || currentPermissions.canOverridePrice
      );
      setQuickPriceError('');
      return;
    }

    commitCartLine({
      article: params.article,
      unitPrice: params.initialPrice,
      catalogPrice: params.initialPrice,
      isPriceOverridden: false,
      chosenOffer: params.chosenOffer,
      chosenBrand: params.chosenBrand,
      chosenWhId: params.chosenWhId,
      chosenWhName: params.chosenWhName,
      chosenLoc: params.chosenLoc,
      chosenSlotId: cleanSlotId,
      chosenPackaging: params.chosenPackaging,
    });
  };

  const handleConfirmSlotSelection = (slot: StockLocationSlot) => {
    if (!pendingSlotSelection) return;
    setErrorMessage('');

    const {
      article,
      chosenOffer,
      chosenBrand,
      chosenWhId,
      chosenWhName,
      initialPrice,
      targetCartIndex,
    } = pendingSlotSelection;

    const cleanSlotId = isVirtualLegacySlotId(slot.id) ? undefined : slot.id;
    const slotLabel = formatSlotDisplayLabel(slot);
    const alreadyInCartForSlot = getCartQtyForSlot(
      article.id,
      chosenWhId,
      chosenBrand,
      cleanSlotId,
      targetCartIndex
    );

    if (targetCartIndex !== undefined) {
      const line = cart[targetCartIndex];
      if (!line) {
        setPendingSlotSelection(null);
        return;
      }
      if (!isStockFrozen && slot.quantity <= alreadyInCartForSlot) {
        setErrorMessage(
          `Stock insuffisant à l'emplacement « ${slotLabel} » (${slot.quantity} ${article.unit} disponible(s)).`
        );
        return;
      }
      const maxForSlot = Math.max(1, slot.quantity - alreadyInCartForSlot);
      const nextQty = isStockFrozen ? line.quantity : Math.min(line.quantity, maxForSlot);
      const rawLine = nextQty * line.unitPrice;
      const discAmt =
        line.discountPercent > 0
          ? Math.round((rawLine * line.discountPercent) / 100)
          : Math.min(rawLine, line.discountAmount);

      const updated = [...cart];
      updated[targetCartIndex] = {
        ...line,
        quantity: nextQty,
        discountAmount: discAmt,
        sourceWarehouseId: chosenWhId,
        sourceWarehouseName: chosenWhName,
        sourceLocation: slotLabel,
        sourceLocationSlotId: cleanSlotId,
        sourcePackaging: slot.packaging || undefined,
      };
      setCart(updated);
      setPendingSlotSelection(null);
      return;
    }

    if (!isStockFrozen && alreadyInCartForSlot + 1 > slot.quantity) {
      setErrorMessage(
        `Stock maximum atteint sur l'emplacement « ${slotLabel} » (${slot.quantity} ${article.unit}).`
      );
      return;
    }

    setPendingSlotSelection(null);
    proceedAddWithResolvedSlot({
      article,
      chosenOffer,
      chosenBrand,
      chosenWhId,
      chosenWhName,
      chosenLoc: slotLabel,
      chosenSlotId: cleanSlotId,
      chosenPackaging: slot.packaging,
      initialPrice,
      stockQty: slot.quantity,
    });
  };

  const handleAddToCart = (article: Article, preferredOption?: SaleProductOption) => {
    setErrorMessage('');
    setSuccessBanner(null);
    const availableStock = getTotalStockForArticle(article.id);

    if (!isStockFrozen && availableStock <= 0) {
      setErrorMessage(
        `Rupture de stock : "${article.mainReference}" (${article.designation}) est épuisé.`
      );
      return;
    }

    const options = getSaleOptionsForArticle(article);
    const chosenOption =
      preferredOption || options.find((o) => o.stockQty > 0) || options[0];

    const allOffers = getAllBrandOffersForArticle(article);
    const isMultiBrand = allOffers.length > 1;
    const chosenOffer = chosenOption?.brandOffer || allOffers[0];
    const chosenBrand = chosenOption
      ? cleanBrandName(chosenOption.brand)
      : chosenOffer
      ? cleanBrandName(chosenOffer.brand)
      : cleanBrandName(article.brand);
    const chosenWhId = chosenOption?.warehouseId || warehouseId;
    const chosenWhName =
      chosenOption?.warehouseName ||
      warehouses.find((w) => w.id === chosenWhId)?.name ||
      defaultWarehouse?.name ||
      'Magasin Principal';
    const chosenLoc =
      chosenOption?.location || getPureWarehouseLocation(article, chosenBrand, chosenWhId);
    const initialPrice = chosenOption
      ? chosenOption.salePrice
      : isMultiBrand
      ? Number(chosenOffer?.salePrice) || 0
      : article.salePrice;

    const totalArticleInCart = cart
      .filter((i) => i.article.id === article.id)
      .reduce((sum, i) => sum + i.quantity, 0);

    if (!isStockFrozen && totalArticleInCart + 1 > availableStock) {
      setErrorMessage(
        `Stock maximum disponible atteint (${availableStock} ${article.unit}) pour ${article.mainReference}.`
      );
      return;
    }

    // Vérifier si cette pièce (marque + dépôt) existe sur plusieurs emplacements / conditionnements
    const artStocks = stocksByArticleId.get(article.id) || [];
    const whStockObj = artStocks.find((s) => s.warehouseId === chosenWhId);
    const brandSlots = getWarehouseBrandLocationSlots(
      whStockObj,
      article,
      chosenBrand,
      chosenWhName,
      warehouses
    );

    if (brandSlots.length > 1) {
      // Choix manuel obligatoire : ouvrir le sélecteur d'emplacement/conditionnement
      setPendingSlotSelection({
        article,
        chosenOffer,
        chosenBrand,
        chosenWhId,
        chosenWhName,
        initialPrice,
        stockQty: chosenOption?.stockQty ?? availableStock,
        slots: brandSlots,
      });
      return;
    }

    const singleSlot = brandSlots[0];
    const singleSlotId =
      singleSlot && !isVirtualLegacySlotId(singleSlot.id) ? singleSlot.id : undefined;
    const singleSlotLabel = singleSlot ? formatSlotDisplayLabel(singleSlot) : chosenLoc;

    proceedAddWithResolvedSlot({
      article,
      chosenOffer,
      chosenBrand,
      chosenWhId,
      chosenWhName,
      chosenLoc: singleSlotLabel !== 'Non renseigné' ? singleSlotLabel : chosenLoc,
      chosenSlotId: singleSlotId,
      chosenPackaging: singleSlot?.packaging,
      initialPrice,
      stockQty: chosenOption?.stockQty ?? availableStock,
    });
  };

  const handleConfirmZeroPriceModal = (e: React.FormEvent) => {
    e.preventDefault();
    if (!pendingZeroPriceItem) return;

    const cleanSale = Math.round(Number(quickSalePriceInput) || 0);
    if (cleanSale <= 0) {
      setQuickPriceError('Veuillez saisir un prix de vente supérieur à 0 FCFA.');
      return;
    }

    const canPersistToCatalog =
      saveQuickPriceToCatalog &&
      (currentPermissions.canManageCatalog || currentPermissions.canOverridePrice);

    let updatedArticleRef = pendingZeroPriceItem.article;
    let updatedOfferRef = pendingZeroPriceItem.chosenOffer;

    if (canPersistToCatalog) {
      const cleanPurchase = currentPermissions.canViewPurchasePrices
        ? Math.max(0, Math.round(Number(quickPurchasePriceInput) || 0))
        : undefined;
      const artStocks = stocksByArticleId.get(pendingZeroPriceItem.article.id) || [];
      const updates = buildArticlePriceUpdate(
        pendingZeroPriceItem.article,
        pendingZeroPriceItem.chosenBrand,
        cleanSale,
        cleanPurchase,
        artStocks
      );
      const res = updateArticle(pendingZeroPriceItem.article.id, updates);
      if (res.success) {
        updatedArticleRef = {
          ...pendingZeroPriceItem.article,
          ...updates,
        };
        if (updatedOfferRef) {
          updatedOfferRef = {
            ...updatedOfferRef,
            salePrice: cleanSale,
            purchasePrice:
              cleanPurchase !== undefined ? cleanPurchase : updatedOfferRef.purchasePrice,
          };
        }
        setSuccessBanner(
          `Prix de ${pendingZeroPriceItem.article.mainReference}${
            pendingZeroPriceItem.chosenBrand ? ` (${pendingZeroPriceItem.chosenBrand})` : ''
          } enregistré au catalogue (${formatFCFA(cleanSale)}).`
        );
      }
    }

    commitCartLine({
      article: updatedArticleRef,
      unitPrice: cleanSale,
      catalogPrice: canPersistToCatalog ? cleanSale : 0,
      isPriceOverridden: !canPersistToCatalog,
      chosenOffer: updatedOfferRef,
      chosenBrand: pendingZeroPriceItem.chosenBrand,
      chosenWhId: pendingZeroPriceItem.chosenWhId,
      chosenWhName: pendingZeroPriceItem.chosenWhName,
      chosenLoc: pendingZeroPriceItem.chosenLoc,
      chosenSlotId: pendingZeroPriceItem.chosenSlotId,
      chosenPackaging: pendingZeroPriceItem.chosenPackaging,
    });

    setPendingZeroPriceItem(null);
    setQuickPriceError('');
  };

  // Enter key in search input adds best sellable match immediately
  const handleSearchKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter' && searchQuery.trim() && filteredArticles.length > 0) {
      e.preventDefault();
      const q = searchQuery.trim().toLowerCase();
      const exactMatch =
        filteredArticles.find(
          (a) =>
            a.mainReference.toLowerCase() === q &&
            (isStockFrozen || getTotalStockForArticle(a.id) > 0)
        ) ||
        filteredArticles.find((a) => isStockFrozen || getTotalStockForArticle(a.id) > 0);
      if (exactMatch) {
        const opts = getSaleOptionsForArticle(exactMatch);
        const firstAvailable = opts.find((o) => o.stockQty > 0 || isStockFrozen);
        if (firstAvailable) {
          handleAddToCart(exactMatch, firstAvailable);
        }
      }
    }
  };

  const handleSelectBrandOffer = (index: number, brandOfferId: string) => {
    const item = cart[index];
    const offers = getAllBrandOffersForArticle(item.article);
    const offer = offers.find((o) => o.id === brandOfferId) || offers[0];
    const artStocks = stocksByArticleId.get(item.article.id) || [];

    // Keep current warehouse if brand has stock there, otherwise switch to a warehouse holding stock for this brand
    let targetWhId = item.sourceWarehouseId || warehouseId;
    const currentWhStockObj = artStocks.find((s) => s.warehouseId === targetWhId);
    const qtyInCurrentWh = currentWhStockObj
      ? getBrandStockAcrossWarehouses([currentWhStockObj], item.article, offer.brand, targetWhId)
      : 0;

    if (qtyInCurrentWh <= 0) {
      const whWithStock = warehouses.find((w) => {
        const st = artStocks.find((s) => s.warehouseId === w.id);
        return st
          ? getBrandStockAcrossWarehouses([st], item.article, offer.brand, w.id) > 0
          : false;
      });
      if (whWithStock) {
        targetWhId = whWithStock.id;
      }
    }

    const targetWhName =
      warehouses.find((w) => w.id === targetWhId)?.name ||
      item.sourceWarehouseName ||
      defaultWarehouse?.name ||
      'Magasin Principal';

    const targetWhStock = artStocks.find((s) => s.warehouseId === targetWhId);
    const newSlots = getWarehouseBrandLocationSlots(
      targetWhStock,
      item.article,
      offer.brand,
      targetWhName,
      warehouses
    );
    const isMultiSlot = newSlots.length > 1;
    const singleSlot = !isMultiSlot ? newSlots[0] : undefined;

    const updated = [...cart];
    const isMultiBrand = offers.length > 1;
    const newUnitPrice =
      offer.salePrice > 0 ? offer.salePrice : isMultiBrand ? 0 : item.article.salePrice;
    const rawLine = item.quantity * newUnitPrice;
    const discAmt =
      item.discountPercent > 0
        ? Math.round((rawLine * item.discountPercent) / 100)
        : item.discountAmount;

    updated[index] = {
      ...item,
      selectedBrandOffer: offer,
      catalogPrice: newUnitPrice,
      unitPrice: newUnitPrice,
      isPriceOverridden: false,
      discountAmount: discAmt,
      sourceWarehouseId: targetWhId,
      sourceWarehouseName: targetWhName,
      sourceLocation: isMultiSlot
        ? 'Choisir emplacement...'
        : singleSlot
        ? formatSlotDisplayLabel(singleSlot)
        : getPureWarehouseLocation(item.article, offer.brand, targetWhId),
      sourceLocationSlotId:
        singleSlot && !isVirtualLegacySlotId(singleSlot.id) ? singleSlot.id : undefined,
      sourcePackaging: singleSlot?.packaging || undefined,
    };
    setCart(updated);

    if (isMultiSlot) {
      setPendingSlotSelection({
        article: item.article,
        chosenOffer: offer,
        chosenBrand: cleanBrandName(offer.brand),
        chosenWhId: targetWhId,
        chosenWhName: targetWhName,
        initialPrice: newUnitPrice,
        stockQty: qtyInCurrentWh,
        slots: newSlots,
        targetCartIndex: index,
      });
    }
  };

  const handleSelectWarehouse = (index: number, newWarehouseId: string) => {
    const item = cart[index];
    const wh = warehouses.find((w) => w.id === newWarehouseId);
    const brandName = item.selectedBrandOffer
      ? cleanBrandName(item.selectedBrandOffer.brand)
      : cleanBrandName(item.article.brand);
    const artStocks = stocksByArticleId.get(item.article.id) || [];
    const targetWhStock = artStocks.find((s) => s.warehouseId === newWarehouseId);
    const newSlots = getWarehouseBrandLocationSlots(
      targetWhStock,
      item.article,
      brandName,
      wh?.name,
      warehouses
    );
    const isMultiSlot = newSlots.length > 1;
    const singleSlot = !isMultiSlot ? newSlots[0] : undefined;

    const updated = [...cart];
    updated[index] = {
      ...item,
      sourceWarehouseId: newWarehouseId,
      sourceWarehouseName: wh?.name || newWarehouseId,
      sourceLocation: isMultiSlot
        ? 'Choisir emplacement...'
        : singleSlot
        ? formatSlotDisplayLabel(singleSlot)
        : getPureWarehouseLocation(item.article, brandName, newWarehouseId),
      sourceLocationSlotId:
        singleSlot && !isVirtualLegacySlotId(singleSlot.id) ? singleSlot.id : undefined,
      sourcePackaging: singleSlot?.packaging || undefined,
    };
    setCart(updated);

    if (isMultiSlot) {
      setPendingSlotSelection({
        article: item.article,
        chosenOffer: item.selectedBrandOffer,
        chosenBrand: brandName,
        chosenWhId: newWarehouseId,
        chosenWhName: wh?.name || newWarehouseId,
        initialPrice: item.unitPrice,
        stockQty: targetWhStock?.quantity || 0,
        slots: newSlots,
        targetCartIndex: index,
      });
    }
  };

  const handleOpenSlotPickerForCartLine = (index: number) => {
    const item = cart[index];
    if (!item) return;
    const activeBrand = item.selectedBrandOffer
      ? cleanBrandName(item.selectedBrandOffer.brand)
      : cleanBrandName(item.article.brand);
    const activeWhId = item.sourceWarehouseId || warehouseId;
    const activeWhName =
      item.sourceWarehouseName ||
      warehouses.find((w) => w.id === activeWhId)?.name ||
      defaultWarehouse?.name ||
      'Magasin Principal';
    const artStocks = stocksByArticleId.get(item.article.id) || [];
    const whStock = artStocks.find((s) => s.warehouseId === activeWhId);
    const slots = getWarehouseBrandLocationSlots(
      whStock,
      item.article,
      activeBrand,
      activeWhName,
      warehouses
    );
    if (slots.length <= 1) return;

    setPendingSlotSelection({
      article: item.article,
      chosenOffer: item.selectedBrandOffer,
      chosenBrand: activeBrand,
      chosenWhId: activeWhId,
      chosenWhName: activeWhName,
      initialPrice: item.unitPrice,
      stockQty: whStock?.quantity || 0,
      slots,
      targetCartIndex: index,
    });
  };

  const handleUpdateQuantity = (index: number, newQty: number) => {
    if (newQty <= 0) {
      handleRemoveItem(index);
      return;
    }

    const item = cart[index];
    const available = getTotalStockForArticle(item.article.id);

    if (!isStockFrozen && newQty > available) {
      setErrorMessage(
        `Quantité demandée (${newQty}) supérieure au stock total disponible (${available} ${item.article.unit}).`
      );
      return;
    }

    // Per-slot stock check when a specific location slot is bound
    if (!isStockFrozen && item.sourceLocationSlotId) {
      const activeBrand = item.selectedBrandOffer
        ? cleanBrandName(item.selectedBrandOffer.brand)
        : cleanBrandName(item.article.brand);
      const activeWhId = item.sourceWarehouseId || warehouseId;
      const artStocks = stocksByArticleId.get(item.article.id) || [];
      const whStock = artStocks.find((s) => s.warehouseId === activeWhId);
      const whName = warehouses.find((w) => w.id === activeWhId)?.name;
      const brandSlots = getWarehouseBrandLocationSlots(
        whStock,
        item.article,
        activeBrand,
        whName,
        warehouses
      );
      const boundSlot = brandSlots.find((sl) => sl.id === item.sourceLocationSlotId);
      if (boundSlot) {
        const otherInCart = getCartQtyForSlot(
          item.article.id,
          activeWhId,
          activeBrand,
          boundSlot.id,
          index
        );
        if (newQty + otherInCart > boundSlot.quantity) {
          setErrorMessage(
            `Stock insuffisant à l'emplacement « ${formatSlotDisplayLabel(boundSlot)} » : ${boundSlot.quantity} ${item.article.unit} disponible(s).`
          );
          return;
        }
      }
    }

    const updated = [...cart];
    const rawLine = newQty * item.unitPrice;
    const discAmt =
      item.discountPercent > 0
        ? Math.round((rawLine * item.discountPercent) / 100)
        : Math.min(rawLine, item.discountAmount);

    updated[index] = {
      ...item,
      quantity: newQty,
      discountAmount: discAmt,
    };
    setCart(updated);
  };

  const handleUpdateDiscountPercent = (index: number, percent: number) => {
    const item = cart[index];
    const clamped = Math.min(100, Math.max(0, percent));
    const rawLine = item.quantity * item.unitPrice;
    const discAmt = Math.round((rawLine * clamped) / 100);

    const updated = [...cart];
    updated[index] = {
      ...item,
      discountPercent: clamped,
      discountAmount: discAmt,
    };
    setCart(updated);
  };

  const handleRemoveItem = (index: number) => {
    setCart(cart.filter((_, i) => i !== index));
  };

  const handleOpenPriceOverride = (index: number) => {
    if (!currentPermissions.canOverridePrice) {
      setErrorMessage(
        "Votre profil ne dispose pas de l'autorisation pour modifier manuellement les prix."
      );
      return;
    }
    setOverrideItemIndex(index);
    setOverridePriceInput(cart[index].unitPrice);
    setOverrideReasonInput(cart[index].overriddenReason || '');
  };

  const handleApplyPriceOverride = () => {
    if (overrideItemIndex === null) return;
    if (overridePriceInput < 0) return;

    const item = cart[overrideItemIndex];
    const isOverridden = overridePriceInput !== item.catalogPrice;

    const updated = [...cart];
    const rawLine = item.quantity * overridePriceInput;
    const discAmt =
      item.discountPercent > 0
        ? Math.round((rawLine * item.discountPercent) / 100)
        : Math.min(rawLine, item.discountAmount);

    updated[overrideItemIndex] = {
      ...item,
      unitPrice: overridePriceInput,
      isPriceOverridden: isOverridden,
      overriddenReason: isOverridden
        ? overrideReasonInput || 'Ajustement tarifaire commercial'
        : undefined,
      discountAmount: discAmt,
    };

    setCart(updated);
    setOverrideItemIndex(null);
  };

  const MULTI_PAYMENT_METHODS: Array<{ id: PaymentMethod; label: string }> = [
    { id: 'ESPECES', label: 'Espèces' },
    { id: 'WAVE', label: 'Wave' },
    { id: 'ORANGE_MONEY', label: 'Orange Money' },
    { id: 'CARTE', label: 'Carte / Virement' },
    { id: 'DIRECTION', label: 'Direction / Boss (Hors caisse)' },
  ];

  const formatPaymentMethodLabel = (method: PaymentMethod) => {
    switch (method) {
      case 'ESPECES':
        return 'Espèces';
      case 'WAVE':
        return 'Wave';
      case 'ORANGE_MONEY':
        return 'Orange Money';
      case 'CARTE':
        return 'Carte / Virement';
      case 'VIREMENT':
        return 'Virement';
      case 'DIRECTION':
        return 'Direction / Boss (Hors caisse)';
      case 'CREDIT':
        return 'Crédit';
      default:
        return method;
    }
  };

  // Quick tender setters
  const setExactTender = (method: PaymentMethod) => {
    setIsMultiPaymentMode(false);
    if (method === 'CREDIT') {
      setCustomerType('REGISTERED');
      setTenders([{ method: 'CREDIT', amount: 0 }]);
    } else {
      setTenders([{ method, amount: netTotal }]);
    }
  };

  const handleToggleMultiPaymentMode = () => {
    if (isMultiPaymentMode) {
      const firstValid = tenders.find((t) => t.method !== 'CREDIT');
      setIsMultiPaymentMode(false);
      setTenders([{ method: firstValid?.method || 'ESPECES', amount: netTotal }]);
      return;
    }
    setIsMultiPaymentMode(true);
    setTenders((prev) => {
      const nonCredit = prev.filter((t) => t.method !== 'CREDIT');
      if (nonCredit.length >= 2) return nonCredit;
      if (nonCredit.length === 1) {
        const firstMethod = nonCredit[0].method;
        const nextMethod: PaymentMethod = firstMethod === 'ESPECES' ? 'WAVE' : 'ESPECES';
        const firstAmt = Math.min(nonCredit[0].amount || 0, netTotal);
        // If first row currently equals full netTotal, split hint cleanly: keep first row editable & add second at 0 (or remaining)
        const secondAmt = Math.max(0, netTotal - firstAmt);
        return [
          { ...nonCredit[0], amount: firstAmt },
          { method: nextMethod, amount: secondAmt, reference: '' },
        ];
      }
      return [
        { method: 'ESPECES', amount: 0, reference: '' },
        { method: 'WAVE', amount: netTotal, reference: '' },
      ];
    });
  };

  const handleAddTenderRow = () => {
    const usedMethods = new Set(tenders.map((t) => t.method));
    const preferredOrder: PaymentMethod[] = ['ESPECES', 'WAVE', 'ORANGE_MONEY', 'CARTE', 'DIRECTION'];
    const nextMethod = preferredOrder.find((m) => !usedMethods.has(m)) || 'WAVE';
    const currentRemaining = Math.max(0, netTotal - totalTendered);
    setTenders((prev) => [
      ...prev.filter((t) => t.method !== 'CREDIT'),
      { method: nextMethod, amount: currentRemaining, reference: '' },
    ]);
  };

  const handleUpdateTenderRow = (
    index: number,
    patch: Partial<Pick<TenderEntry, 'method' | 'amount' | 'reference'>>
  ) => {
    setTenders((prev) =>
      prev.map((row, idx) =>
        idx === index
          ? {
              ...row,
              ...patch,
              amount: patch.amount !== undefined ? Math.max(0, patch.amount) : row.amount,
            }
          : row
      )
    );
  };

  const handleRemoveTenderRow = (index: number) => {
    setTenders((prev) => {
      const next = prev.filter((_, idx) => idx !== index);
      if (next.length === 0) {
        return [{ method: 'ESPECES', amount: 0 }];
      }
      return next;
    });
  };

  const handleFillRemainingOnTender = (index: number) => {
    setTenders((prev) => {
      const otherTotal = prev.reduce((sum, t, idx) => {
        if (idx === index || t.method === 'CREDIT') return sum;
        return sum + (Number(t.amount) || 0);
      }, 0);
      const needed = Math.max(0, netTotal - otherTotal);
      return prev.map((row, idx) => (idx === index ? { ...row, amount: needed } : row));
    });
  };

  const handleUpdatePrimaryTenderAmount = (amt: number) => {
    if (tenders.length === 0) {
      setTenders([{ method: 'ESPECES', amount: Math.max(0, amt) }]);
      return;
    }
    const updated = [...tenders];
    if (updated[0].method === 'CREDIT') {
      updated[0] = { method: 'ESPECES', amount: Math.max(0, amt) };
    } else {
      updated[0] = { ...updated[0], amount: Math.max(0, amt) };
    }
    setTenders(updated);
  };

  const handleSaveAsQuote = () => {
    setErrorMessage('');
    setSuccessBanner(null);

    if (cart.length === 0) {
      setErrorMessage('Veuillez ajouter au moins une pièce avant d’enregistrer un devis / proforma.');
      return;
    }

    const selectedCust =
      customerType === 'REGISTERED' ? customers.find((c) => c.id === selectedCustomerId) : null;
    const customerName =
      customerType === 'REGISTERED' && selectedCust
        ? selectedCust.name
        : walkInName.trim() || 'Client Comptoir';
    const customerPhone =
      customerType === 'REGISTERED' && selectedCust
        ? selectedCust.phone
        : walkInPhone.trim() || undefined;
    const customerEmail =
      customerType === 'REGISTERED' && selectedCust ? selectedCust.email : undefined;

    let remainingGlobalDisc = computedGlobalDiscount;
    const quoteItemsPayload = cart.map((c, idx) => {
      const rawLine = c.quantity * c.unitPrice;
      const netLineBeforeGlobal = Math.max(0, rawLine - c.discountAmount);
      let extraGlobalDisc = 0;

      if (remainingGlobalDisc > 0 && subtotalAfterLineDiscounts > 0) {
        if (idx === cart.length - 1) {
          extraGlobalDisc = Math.min(netLineBeforeGlobal, remainingGlobalDisc);
        } else {
          extraGlobalDisc = Math.min(
            netLineBeforeGlobal,
            Math.round(
              (netLineBeforeGlobal / subtotalAfterLineDiscounts) * computedGlobalDiscount
            )
          );
        }
        remainingGlobalDisc = Math.max(0, remainingGlobalDisc - extraGlobalDisc);
      }

      const totalLineDisc = c.discountAmount + extraGlobalDisc;
      const effectiveDiscountPercent =
        rawLine > 0 ? Math.round((totalLineDisc / rawLine) * 10000) / 100 : 0;

      return {
        articleId: c.article.id,
        quantity: c.quantity,
        unitPrice: c.unitPrice,
        discountPercent: effectiveDiscountPercent,
      };
    });

    const notesParts = [
      computedGlobalDiscount > 0
        ? `Remise globale appliquée : -${formatFCFA(computedGlobalDiscount)}`
        : '',
      orderRef.trim() ? `Réf BC : ${orderRef.trim()}` : '',
      saleNotes.trim(),
    ].filter(Boolean);

    const res = createQuote({
      customerId: customerType === 'REGISTERED' && selectedCust ? selectedCust.id : undefined,
      customerName,
      customerPhone,
      customerEmail,
      warehouseId,
      items: quoteItemsPayload,
      notes: notesParts.join(' · ') || undefined,
    });

    if (!res.success || !res.quote) {
      setErrorMessage(res.error || 'Impossible de créer le devis proforma.');
      return;
    }

    setCreatedQuoteForPrint(res.quote);
    setSuccessBanner(
      `Devis / Proforma ${res.quote.quoteNumber} enregistré pour ${customerName} (${formatFCFA(
        res.quote.totalAmount
      )}). Aucun stock n’a été déduit.`
    );
  };

  const handleSaveDraftList = () => {
    setErrorMessage('');
    setSuccessBanner(null);

    if (cart.length === 0) {
      setErrorMessage(
        'Veuillez ajouter au moins un article dans le panier avant de mettre en attente.'
      );
      return;
    }

    const selectedCust =
      customerType === 'REGISTERED' ? customers.find((c) => c.id === selectedCustomerId) : null;
    const customerDisplayName =
      customerType === 'REGISTERED' && selectedCust
        ? `${selectedCust.name} (${selectedCust.code})`
        : walkInName.trim() || 'Client Comptoir';

    const newDraft: SavedSaleDraft = {
      id: `ATT-${Date.now().toString().slice(-6)}`,
      createdAt: new Date().toISOString(),
      customerType,
      selectedCustomerId,
      customerDisplayName,
      walkInName,
      walkInPhone,
      orderRef,
      saleNotes,
      globalDiscountMode,
      globalDiscountPercent,
      globalDiscountManual,
      items: cart.map((c) => ({
        articleId: c.article.id,
        quantity: c.quantity,
        unitPrice: c.unitPrice,
        catalogPrice: c.catalogPrice,
        discountPercent: c.discountPercent,
        discountAmount: c.discountAmount,
        isPriceOverridden: c.isPriceOverridden,
        overriddenReason: c.overriddenReason,
        selectedBrandOfferId: c.selectedBrandOffer?.id,
        sourceWarehouseId: c.sourceWarehouseId,
        sourceWarehouseName: c.sourceWarehouseName,
        sourceLocation: c.sourceLocation,
        sourceLocationSlotId: c.sourceLocationSlotId,
        sourcePackaging: c.sourcePackaging,
      })),
      subtotal,
      netTotal,
    };

    addPendingSale(newDraft);
    resetSalePageAsNew();
    setSuccessBanner(
      `Vente mise en attente sous le N° ${newDraft.id} (${customerDisplayName} — ${formatFCFA(netTotal)}).`
    );
  };

  const handleRestoreDraftList = (draft: SavedSaleDraft) => {
    setErrorMessage('');
    setSuccessBanner(null);

    const restoredCart: CartItem[] = [];
    for (const item of draft.items) {
      const art = articles.find((a) => a.id === item.articleId);
      if (!art) continue;
      const offers = getArticleBrandOffers(art);
      const offer = offers.find((o) => o.id === item.selectedBrandOfferId) || offers[0];
      restoredCart.push({
        article: art,
        quantity: item.quantity,
        unitPrice: item.unitPrice,
        catalogPrice: item.catalogPrice,
        discountPercent: item.discountPercent,
        discountAmount: item.discountAmount,
        isPriceOverridden: item.isPriceOverridden,
        overriddenReason: item.overriddenReason,
        selectedBrandOffer: offer,
        sourceWarehouseId: item.sourceWarehouseId,
        sourceWarehouseName: item.sourceWarehouseName,
        sourceLocation: item.sourceLocation,
        sourceLocationSlotId: item.sourceLocationSlotId,
        sourcePackaging: item.sourcePackaging,
      });
    }

    setCart(restoredCart);
    setCustomerType(draft.customerType);
    setSelectedCustomerId(draft.selectedCustomerId);
    setWalkInName(draft.walkInName);
    setWalkInPhone(draft.walkInPhone);
    setOrderRef(draft.orderRef);
    setSaleNotes(draft.saleNotes);
    setGlobalDiscountMode(draft.globalDiscountMode);
    setGlobalDiscountPercent(draft.globalDiscountPercent);
    setGlobalDiscountManual(draft.globalDiscountManual);
    setTenders([{ method: 'ESPECES', amount: draft.netTotal }]);

    deletePendingSale(draft.id);
    setIsSavedDraftsModalOpen(false);
    setSuccessBanner(`Liste "${draft.id}" rechargée dans le mode facturation.`);
  };

  const handleDeleteSavedDraft = (draftId: string) => {
    deletePendingSale(draftId);
    setDraftToDeleteId(null);
  };

  const handleValidateSale = () => {
    if (isSubmitting) return;
    setErrorMessage('');
    setSuccessBanner(null);

    if (!currentPermissions.canSell) {
      setErrorMessage("Votre profil utilisateur n'est pas autorisé à valider des ventes.");
      return;
    }

    if (cart.length === 0) {
      setErrorMessage('Veuillez choisir au moins une pièce.');
      return;
    }

    const zeroPriceLines = cart.filter((c) => !c.unitPrice || c.unitPrice <= 0);
    if (zeroPriceLines.length > 0) {
      const refs = zeroPriceLines.map((c) => c.article.mainReference).join(', ');
      setErrorMessage(
        `Impossible de valider la vente : prix de vente à 0 FCFA pour ${refs}. Veuillez renseigner le prix avant d’encaisser.`
      );
      return;
    }

    // Bloquer la validation si une pièce multi-emplacements n'a pas d'emplacement sélectionné manuellement
    for (let idx = 0; idx < cart.length; idx++) {
      const c = cart[idx];
      const activeBrand = c.selectedBrandOffer
        ? cleanBrandName(c.selectedBrandOffer.brand)
        : cleanBrandName(c.article.brand);
      const activeWhId = c.sourceWarehouseId || warehouseId;
      const artStocks = stocksByArticleId.get(c.article.id) || [];
      const whStock = artStocks.find((s) => s.warehouseId === activeWhId);
      const whName = warehouses.find((w) => w.id === activeWhId)?.name;
      const slots = getWarehouseBrandLocationSlots(
        whStock,
        c.article,
        activeBrand,
        whName,
        warehouses
      );
      if (slots.length > 1 && !c.sourceLocationSlotId) {
        setErrorMessage(
          `Veuillez choisir l’emplacement exact (ex: Sachet / Paquet) pour ${c.article.mainReference} avant d’encaisser.`
        );
        handleOpenSlotPickerForCartLine(idx);
        return;
      }
    }

    if (remainingBalanceDue > 0 && (customerType !== 'REGISTERED' || !selectedCustomerId)) {
      setCustomerType('REGISTERED');
      setErrorMessage(
        `Cette vente comporte un reste à payer (créance de ${remainingBalanceDue.toLocaleString()} FCFA). Veuillez sélectionner un Client en Compte dans le bloc "1. Sélection du Client" en haut à gauche.`
      );
      return;
    }

    if (
      loyaltyPolicy.enabled &&
      loyaltyPolicy.creditLimitMode === 'BLOCK' &&
      remainingBalanceDue > 0 &&
      customerType === 'REGISTERED' &&
      selectedCustomerId
    ) {
      const lm = customerLoyaltyMap.get(selectedCustomerId);
      if (lm && lm.creditLimit > 0 && lm.creance + remainingBalanceDue > lm.creditLimit) {
        setErrorMessage(
          `Plafond de crédit dépassé pour ce client : encours actuel ${formatFCFA(
            lm.creance
          )} + nouveau crédit ${formatFCFA(remainingBalanceDue)} = ${formatFCFA(
            lm.creance + remainingBalanceDue
          )} (Plafond autorisé : ${formatFCFA(
            lm.creditLimit
          )}). Encaissez un acompte supérieur ou ajustez le plafond dans Clients & Fidélité.`
        );
        return;
      }
    }

    setIsConfirmSaleModalOpen(true);
  };

  const executeConfirmedSale = () => {
    if (isSubmitting) return;
    setIsConfirmSaleModalOpen(false);
    setIsSubmitting(true);

    try {
      const selectedCust =
        customerType === 'REGISTERED' ? customers.find((c) => c.id === selectedCustomerId) : null;

      const customerName =
        customerType === 'REGISTERED' && selectedCust
          ? selectedCust.name
          : walkInName.trim() || 'Client Comptoir';

      const customerPhone =
        customerType === 'REGISTERED' && selectedCust
          ? selectedCust.phone
          : walkInPhone.trim() || undefined;

      let remainingToAllocate = netTotal;
      const validPayments = tenders
        .filter((t) => t.method !== 'CREDIT' && t.amount > 0)
        .map((t) => {
          const appliedAmt = Math.min(t.amount, remainingToAllocate);
          remainingToAllocate = Math.max(0, remainingToAllocate - appliedAmt);
          return {
            ...t,
            amount: appliedAmt,
          };
        })
        .filter((t) => t.amount > 0);

      let remainingGlobalDisc = computedGlobalDiscount;
      const itemsWithDistributedDiscount = cart.map((c, idx) => {
        const rawLine = c.quantity * c.unitPrice;
        const netLineBeforeGlobal = Math.max(0, rawLine - c.discountAmount);
        let extraGlobalDisc = 0;

        if (remainingGlobalDisc > 0 && subtotalAfterLineDiscounts > 0) {
          if (idx === cart.length - 1) {
            extraGlobalDisc = Math.min(netLineBeforeGlobal, remainingGlobalDisc);
          } else {
            extraGlobalDisc = Math.min(
              netLineBeforeGlobal,
              Math.round(
                (netLineBeforeGlobal / subtotalAfterLineDiscounts) * computedGlobalDiscount
              )
            );
          }
          remainingGlobalDisc = Math.max(0, remainingGlobalDisc - extraGlobalDisc);
        }

        return {
          articleId: c.article.id,
          quantity: c.quantity,
          unitPrice: c.unitPrice,
          discountPercent: c.discountPercent,
          discountAmount: c.discountAmount + extraGlobalDisc,
          isPriceOverridden: c.isPriceOverridden,
          overriddenReason: c.overriddenReason,
          selectedBrandOfferId: c.selectedBrandOffer?.id,
          brand: c.selectedBrandOffer
            ? cleanBrandName(c.selectedBrandOffer.brand)
            : cleanBrandName(c.article.brand),
          sourceWarehouseId: c.sourceWarehouseId,
          sourceWarehouseName: c.sourceWarehouseName,
          sourceLocation: c.sourceLocation,
          sourceLocationSlotId: c.sourceLocationSlotId,
          sourcePackaging: c.sourcePackaging,
        };
      });

      const discountNote =
        computedGlobalDiscount > 0
          ? `Remise globale: -${formatFCFA(computedGlobalDiscount)}${
              globalDiscountMode === 'PERCENT' ? ` (${globalDiscountPercent}%)` : ' (Manuel)'
            }. `
          : '';

      const result = recordSale({
        warehouseId,
        saleDate: saleDate || undefined,
        freezeStock: isStockFrozen,
        customerId: customerType === 'REGISTERED' ? selectedCustomerId : undefined,
        customerName,
        customerPhone,
        items: itemsWithDistributedDiscount,
        payments: validPayments,
        notes:
          discountNote +
          (orderRef ? `Réf BC: ${orderRef}. ` : '') +
          (saleNotes ? saleNotes : ''),
      });

      if (!result.success) {
        setErrorMessage(result.error || 'Erreur lors de la validation de la vente.');
        setIsSubmitting(false);
      } else if (result.sale) {
        // Détecter les pièces vendues passées sous le seuil Boutique pour proposer le réapprovisionnement
        const createdSale = result.sale;
        const boutiqueWh =
          warehouses.find((w) => w.id === boutiqueWarehouseId) || warehouses[0];
        if (boutiqueWh && !isStockFrozen && !createdSale.isHistoricalFrozen) {
          const otherWhs = warehouses.filter((w) => w.id !== boutiqueWh.id);
          const deductedByArtAndWh = new Map<string, Map<string, number>>();
          const soldMetaByArt = new Map<string, { brand: string }>();

          for (const soldItem of createdSale.items) {
            const whUsed = soldItem.sourceWarehouseId || createdSale.warehouseId;
            let whMap = deductedByArtAndWh.get(soldItem.articleId);
            if (!whMap) {
              whMap = new Map<string, number>();
              deductedByArtAndWh.set(soldItem.articleId, whMap);
            }
            whMap.set(whUsed, (whMap.get(whUsed) || 0) + (Number(soldItem.quantity) || 0));
            if (!soldMetaByArt.has(soldItem.articleId)) {
              soldMetaByArt.set(soldItem.articleId, { brand: soldItem.brand || '' });
            }
          }

          const underThresholdItems: PostSaleReplenishItem[] = [];
          deductedByArtAndWh.forEach((whDeductions, artId) => {
            const articleObj = articles.find((a) => a.id === artId && a.status === 'active');
            if (!articleObj) return;
            const boutiqueNorm = getBoutiqueMinThreshold(articleObj, boutiqueWh.id);
            if (boutiqueNorm <= 0) return;

            const preSaleBoutiqueQty = getStockForArticleAndWarehouse(artId, boutiqueWh.id);
            const deductedFromBoutique = whDeductions.get(boutiqueWh.id) || 0;
            const postSaleBoutiqueStock = Math.max(0, preSaleBoutiqueQty - deductedFromBoutique);

            if (postSaleBoutiqueStock < boutiqueNorm) {
              const missingQty = Math.max(1, boutiqueNorm - postSaleBoutiqueStock);
              const otherDepots = otherWhs
                .map((wh) => {
                  const preWhQty = getStockForArticleAndWarehouse(artId, wh.id);
                  const deductedFromWh = whDeductions.get(wh.id) || 0;
                  return {
                    warehouseId: wh.id,
                    warehouseName: wh.name,
                    availableQty: Math.max(0, preWhQty - deductedFromWh),
                  };
                })
                .sort((a, b) => b.availableQty - a.availableQty);

              const bestDepot = otherDepots.find((d) => d.availableQty > 0);
              const alreadyQueuedQty = replenishmentQueue
                .filter((q) => q.targetWarehouseId === boutiqueWh.id && q.articleId === artId)
                .reduce((sum, q) => sum + (Number(q.quantity) || 0), 0);

              underThresholdItems.push({
                articleId: articleObj.id,
                mainReference: articleObj.mainReference,
                designation: articleObj.designation,
                brand: soldMetaByArt.get(artId)?.brand ?? '',
                unit: articleObj.unit || 'Unité',
                postSaleBoutiqueStock,
                boutiqueNorm,
                missingQty,
                otherDepots,
                selected: Boolean(bestDepot),
                sourceWarehouseId: bestDepot?.warehouseId || otherDepots[0]?.warehouseId || '',
                quantity: bestDepot
                  ? Math.max(1, Math.min(missingQty, bestDepot.availableQty))
                  : missingQty,
                alreadyQueuedQty,
              });
            }
          });

          if (underThresholdItems.length > 0) {
            setPostSaleReplenishModal({
              receiptNumber: createdSale.receiptNumber,
              boutiqueWarehouseId: boutiqueWh.id,
              boutiqueWarehouseName: boutiqueWh.name,
              items: underThresholdItems,
            });
          }
        }

        // Rafraîchir immédiatement toute la page comme neuf (revient au grand div de recherche centré)
        resetSalePageAsNew();
        setIsSubmitting(false);
        setCompletedSale(createdSale);
      }
    } catch (err: any) {
      setErrorMessage(err.message || 'Une erreur inattendue est survenue.');
      setIsSubmitting(false);
    }
  };

  const handleConfirmPostSaleReplenish = () => {
    if (!postSaleReplenishModal) return;
    const entries = postSaleReplenishModal.items
      .filter((it) => it.selected && it.sourceWarehouseId && it.quantity > 0)
      .map((it) => ({
        articleId: it.articleId,
        sourceWarehouseId: it.sourceWarehouseId,
        targetWarehouseId: postSaleReplenishModal.boutiqueWarehouseId,
        quantity: it.quantity,
        notes: `Sous-seuil boutique après vente ${postSaleReplenishModal.receiptNumber}`,
      }));

    if (entries.length === 0) {
      setPostSaleReplenishModal(null);
      return;
    }

    const res = addToReplenishmentQueue(entries);
    const totalAffected = res.addedCount + res.updatedCount;
    setPostSaleReplenishModal(null);
    if (totalAffected > 0) {
      setSuccessBanner(
        `${totalAffected} pièce${totalAffected > 1 ? 's' : ''} ajoutée${totalAffected > 1 ? 's' : ''} à la liste de réapprovisionnement (${postSaleReplenishModal.boutiqueWarehouseName}).`
      );
    }
  };

  const selectedCustObj = customers.find((c) => c.id === selectedCustomerId);
  const selectedCustLoyalty = selectedCustObj
    ? customerLoyaltyMap.get(selectedCustObj.id) || null
    : null;
  const canBackdateDirectly =
    currentUser.role === 'ADMIN' ||
    currentPermissions.canBackdateTransactions ||
    isAdminApprovedForBackdating;
  const isBackdated = saleDate !== new Date().toISOString().slice(0, 10);
  const activeSingleMethod = tenders.length === 1 ? tenders[0].method : 'ESPECES';
  const totalCartUnits = cart.reduce((sum, i) => sum + i.quantity, 0);

  return (
    <div className="space-y-4">
      {/* Alerte Caisse en cours gelée pendant une réouverture pour correction */}
      {frozenCashSession && activeCashSession?.isReopenedForCorrection && (
        <div className="max-w-4xl mx-auto p-3 bg-sky-50 border border-sky-300 rounded-xl text-sky-950 text-xs flex items-center gap-2 shadow-2xs">
          <Snowflake className="w-4 h-4 text-sky-600 shrink-0" />
          <span className="leading-snug">
            <strong>Caisse en cours gelée ({frozenCashSession.id}) :</strong> la session réouverte{' '}
            <strong className="font-mono">{activeCashSession.id}</strong> est actuellement active pour correction. Clôturez-la dans l&apos;onglet Caisse pour réactiver la caisse du jour.
          </span>
        </div>
      )}

      {/* Notifications / Alertes globales */}
      {successBanner && (
        <div className="max-w-4xl mx-auto p-3.5 bg-emerald-50 border border-emerald-200 rounded-xl text-emerald-800 text-xs flex items-center justify-between gap-2 shadow-2xs">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            <span className="font-semibold">{successBanner}</span>
          </div>
          <button
            type="button"
            onClick={() => setSuccessBanner(null)}
            className="text-emerald-600 hover:text-emerald-900 p-0.5 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {errorMessage && (
        <div className="max-w-4xl mx-auto p-3.5 bg-rose-50 border border-rose-200 rounded-xl text-rose-700 text-xs flex items-center justify-between gap-2 shadow-2xs">
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span className="font-semibold">{errorMessage}</span>
          </div>
          <button
            type="button"
            onClick={() => setErrorMessage('')}
            className="text-rose-500 hover:text-rose-800 p-0.5 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* ================================================================== */}
      {/* ÉTAT 1 : AUCUN PRODUIT CHOISI -> UN SEUL GRAND DIV DE RECHERCHE    */}
      {/*          AU CENTRE DE LA PAGE                                      */}
      {/* ================================================================== */}
      {cart.length === 0 ? (
        <div className="max-w-5xl mx-auto py-1 space-y-6">
          {/* En-tête + Grande barre de recherche — SIS 2.0 & Variation 8 */}
          <div className="card bg-white border border-[#E0E0E0] overflow-hidden p-0!">
            <div className="px-6 sm:px-8 py-5 bg-white border-b border-[#E0E0E0] flex flex-wrap items-center justify-between gap-4">
              <div className="flex items-center gap-3.5">
                <div className="w-10 h-10 bg-[#111111] text-[#FFCD11] flex items-center justify-center shrink-0">
                  <Search className="w-5 h-5 text-[#FFCD11]" />
                </div>
                <div>
                  <div className="label text-[#7A5C00]">Guichet Comptoir · POS</div>
                  <h2 className="font-display text-2xl sm:text-3xl font-semibold tracking-[-0.02em] leading-none text-[#111111] mt-1">
                    Nouvelle Vente — Rechercher une pièce
                  </h2>
                </div>
              </div>

              {/* Listes en attente */}
              {savedDrafts.length > 0 && (
                <div className="flex items-center gap-2.5">
                  <button
                    type="button"
                    onClick={() => setIsSavedDraftsModalOpen(true)}
                    className="px-3.5 py-2 text-xs font-bold bg-[#FFCD11] text-[#111111] hover:bg-[#E5B700] inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                  >
                    <FolderOpen className="w-3.5 h-3.5 text-[#111111]" />
                    <span>En attente ({savedDrafts.length})</span>
                  </button>
                </div>
              )}
            </div>

            {/* Corps du bloc de recherche */}
            <div className="px-4 sm:px-8 py-4 sm:py-6 space-y-4 sm:space-y-5">
              {/* Grande barre de saisie centrale — Variation 8 Editorial Underline */}
              <div className="relative">
                <Search
                  className="w-5 h-5 text-[#111111]/50 dark:text-slate-400 absolute left-0.5 top-1/2 -translate-y-1/2 pointer-events-none"
                  aria-hidden="true"
                />
                <input
                  ref={heroSearchInputRef}
                  type="text"
                  data-search-input="true"
                  autoFocus
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  onKeyDown={handleSearchKeyDown}
                  placeholder="Référence ou pièce..."
                  className="search-input-prominent hero-search-input w-full pl-8 sm:pl-9 pr-20 sm:pr-36 py-2.5 sm:py-3 text-base sm:text-2xl font-semibold bg-transparent border-0 border-b-2 border-[#CCCCCC] text-[#111111] focus:outline-none focus:border-[#FFCD11] transition-all"
                />
                <div className="absolute right-1 top-1/2 -translate-y-1/2 flex items-center gap-1 sm:gap-1.5">
                  {searchQuery && (
                    <button
                      type="button"
                      onClick={() => setSearchQuery('')}
                      className="p-1.5 text-[#595959] hover:text-[#111111] border-0! bg-transparent! cursor-pointer"
                      title="Effacer la recherche"
                    >
                      <X className="w-4 h-4 sm:w-5 sm:h-5" />
                    </button>
                  )}
                  <span
                    className="hidden sm:inline-flex px-2.5 py-1 bg-[#F4F4F4] text-[#111111] text-[10px] font-mono font-bold items-center gap-1 border border-[#E0E0E0]"
                    title="Appuyez sur Entrée pour ajouter directement le 1er résultat"
                  >
                    <Barcode className="w-3.5 h-3.5 text-[#111111]" />
                    <span>ENTRÉE</span>
                  </span>
                </div>
              </div>

              {/* Filtres rapides de ciblage et catégories */}
              <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center justify-between gap-2.5 sm:gap-3 pt-1">
                <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
                  <span className="label mr-0.5 sm:mr-1">Cibler :</span>
                  {SEARCH_SCOPE_OPTIONS.map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setSearchScope(opt.id)}
                      className={`px-2.5 sm:px-3 py-1.5 text-[11px] sm:text-xs font-mono uppercase tracking-[0.06em] transition-colors cursor-pointer border ${
                        searchScope === opt.id
                          ? 'bg-[#FFCD11]! text-[#111111]! border-[#FFCD11]! font-bold'
                          : 'bg-white text-[#595959] border-[#E0E0E0] hover:border-[#111111] hover:text-[#111111]'
                      }`}
                    >
                      {opt.shortLabel}
                    </button>
                  ))}
                </div>

                {availableCategories.length > 0 && (
                  <select
                    value={selectedCategory}
                    onChange={(e) => setSelectedCategory(e.target.value)}
                    className="w-full sm:w-auto px-3 py-1.5 text-xs font-semibold bg-[#FAFAFA] border border-[#D4D4D4] text-[#111111] cursor-pointer"
                  >
                    <option value="ALL">Toutes les catégories</option>
                    {availableCategories.map((cat) => (
                      <option key={cat} value={cat}>
                        {cat}
                      </option>
                    ))}
                  </select>
                )}
              </div>
            </div>
          </div>

          {/* Barre de comptage éditoriale (SIS 2.0 Cat Yellow left rule) */}
          <div className="flex items-center justify-between">
            <div className="font-mono text-[11px] uppercase tracking-[0.1em] text-[#595959] border-l-[3px] border-[#FFCD11] pl-3">
              {searchQuery.trim()
                ? `Résultats pour « ${searchQuery} » — ${filteredArticles.length} pièce(s)`
                : hasAnySales
                ? `Pièces les plus vendues (par fréquence) — ${filteredArticles.length} référence(s)`
                : `Pièces disponibles en stock — ${filteredArticles.length} référence(s)`}
            </div>
          </div>

          {/* Liste des pièces en cartes éditoriales */}
          <div className="space-y-4 max-h-[540px] overflow-y-auto pr-1">
            {filteredArticles.length === 0 ? (
              <div className="card py-14 text-center text-[#595959] space-y-2 bg-white border border-[#E0E0E0]">
                <Boxes className="w-8 h-8 mx-auto opacity-40" />
                <p className="font-display text-xl font-semibold text-[#111111]">
                  {searchQuery.trim()
                    ? 'Aucune pièce ne correspond à votre recherche'
                    : 'Aucune pièce en stock ne correspond à votre filtre'}
                </p>
                <p className="text-xs">
                  Essayez un autre mot-clé ou changez le filtre de ciblage ci-dessus.
                </p>
              </div>
            ) : (
              filteredArticles.map((art) => {
                const totalStock = getTotalStockForArticle(art.id);
                const isOutOfStock = totalStock <= 0 && !isStockFrozen;
                const activeOrder = getActiveOrderForArticle(art.id);
                const saleOptions = getSaleOptionsForArticle(art);
                const saleStats = salesStatsByArticleId.get(art.id);
                const saleCount = saleStats?.saleCount || 0;
                const soldQty = saleStats?.totalQtySold || 0;
                const cleanMachines = getCompatibleMachinesDisplay(art);
                const cleanEquivalents = (art.equivalentReferences || [])
                  .map((ref) => ref?.trim())
                  .filter((ref): ref is string => Boolean(ref));

                return (
                  <div
                    key={art.id}
                    className={`bg-white border p-4 sm:p-6 shadow-[0_2px_12px_rgba(0,0,0,0.03)] space-y-3 sm:space-y-4 ${
                      isOutOfStock ? 'border-rose-200 bg-rose-50/15' : 'border-[#E0E0E0]'
                    }`}
                  >
                    {/* En-tête éditorial */}
                    <div className="flex flex-wrap items-start justify-between gap-2.5 sm:gap-4">
                      <div className="flex items-start gap-3 min-w-0 flex-1">
                        {showProductImages && (
                          <div
                            onClick={(e) => {
                              if (art.imageUrl) {
                                e.stopPropagation();
                                setImagePreviewUrl({
                                  url: art.imageUrl,
                                  title: art.designation,
                                  ref: art.mainReference,
                                });
                              }
                            }}
                            className="w-10 h-10 sm:w-11 sm:h-11 border border-[#E0E0E0] bg-[#F4F4F4] flex items-center justify-center p-1 shrink-0 overflow-hidden cursor-pointer"
                          >
                            {art.imageUrl ? (
                              <img
                                src={art.imageUrl}
                                alt={art.designation}
                                className="max-h-full max-w-full object-contain"
                              />
                            ) : (
                              <ImageIcon className="w-4 h-4 text-[#595959]" />
                            )}
                          </div>
                        )}

                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2 flex-wrap mb-0.5 sm:mb-1">
                            <span className="font-mono font-bold text-sm sm:text-base text-[#7A5C00] tracking-[0.04em] truncate">
                              REF: {art.mainReference}
                            </span>
                            {isOutOfStock && (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-rose-50 text-rose-700 border border-rose-200 font-mono text-[10px] sm:text-[11px] font-extrabold uppercase tracking-wider shrink-0">
                                <AlertTriangle className="w-3 h-3 shrink-0" />
                                Rupture
                              </span>
                            )}
                            {activeOrder && (
                              <OrderStatusBadge
                                order={activeOrder}
                                onNavigate={onNavigateToPurchaseOrder}
                              />
                            )}
                          </div>
                          <h3
                            className="font-cormorant text-xl sm:text-2xl font-semibold text-[#111111] leading-tight line-clamp-2 sm:truncate"
                            title={art.designation}
                          >
                            {art.designation}
                          </h3>
                          {(art.description || art.notes) && (
                            <p
                              className="text-xs text-[#595959] leading-snug mt-0.5 line-clamp-2"
                              title={art.description || art.notes}
                            >
                              {art.description || art.notes}
                            </p>
                          )}
                          {cleanMachines.length > 0 && (
                            <div
                              className="flex items-baseline gap-1.5 flex-wrap mt-1 text-[11px] text-[#595959]"
                              title={`Engins compatibles : ${cleanMachines.join(', ')}`}
                            >
                              <span className="font-mono text-[10px] font-bold uppercase tracking-[0.06em] text-[#595959] shrink-0">
                                Engins :
                              </span>
                              <span className="text-[11px] font-medium text-[#333333]">
                                {cleanMachines.slice(0, 6).join(' · ')}
                                {cleanMachines.length > 6 && (
                                  <span className="font-mono text-[10px] text-[#7A5C00] font-bold ml-1">
                                    +{cleanMachines.length - 6}
                                  </span>
                                )}
                              </span>
                            </div>
                          )}
                          {cleanEquivalents.length > 0 && (
                            <div
                              className="flex items-baseline gap-1.5 flex-wrap mt-0.5 text-[11px] text-[#595959]"
                              title={`Équivalences : ${cleanEquivalents.join(', ')}`}
                            >
                              <span className="font-mono text-[10px] font-bold uppercase tracking-[0.06em] text-[#7A5C00] shrink-0">
                                Équiv. :
                              </span>
                              <span className="font-mono text-[11px] text-[#333333] break-all sm:break-normal">
                                {cleanEquivalents.join(' · ')}
                              </span>
                            </div>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center gap-2 sm:gap-3 shrink-0 ml-auto">
                        {!searchQuery.trim() && saleCount > 0 && (
                          <span
                            title={`${saleCount} vente${saleCount > 1 ? 's' : ''} (${soldQty} ${art.unit} vendu${soldQty > 1 ? 's' : ''})`}
                            className="font-mono text-[10px] font-bold uppercase tracking-[0.06em] px-2 py-0.5 bg-[#FFF9DF] border border-[#E5C130] text-[#7A5C00] tabular-nums whitespace-nowrap"
                          >
                            {saleCount} vente{saleCount > 1 ? 's' : ''}
                          </span>
                        )}
                        {!isOutOfStock && (
                          <span className="hidden sm:inline font-mono text-xs font-bold text-[#111111] border-b-2 border-[#111111] pb-0.5 tabular-nums">
                            {totalStock} {art.unit}
                          </span>
                        )}
                        <button
                          type="button"
                          onClick={() => setDetailArticle(art)}
                          className="p-2 border border-[#E0E0E0] bg-white text-[#595959] hover:text-[#111111] hover:border-[#111111] transition-colors cursor-pointer"
                          title="Ouvrir la fiche complète de la pièce (Modifier, Entrée, Sortie)"
                        >
                          <Info className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>

                    {/* Offres disponibles OU bandeau Rupture de stock avec statut Commande / Bouton Commander */}
                    {isOutOfStock ? (
                      <div className="border-t border-rose-200/80 pt-3 flex flex-wrap items-center justify-between gap-3">
                        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-[#595959]">
                          <span className="font-mono font-bold text-rose-700">
                            Stock : 0 {art.unit}
                          </span>
                          {art.brand && (
                            <span className="inline-flex items-center gap-1 font-semibold text-[#111111]">
                              <Tag className="w-3 h-3 text-[#595959]" />
                              {art.brand}
                            </span>
                          )}
                          {(getAllBrandOffersForArticle(art).some((o) => o.salePrice > 0) ||
                            art.salePrice > 0) && (
                            <span className="font-mono font-semibold text-[#111111] tabular-nums">
                              Tarif indicatif : {formatSalePriceRange(art)}
                            </span>
                          )}
                        </div>

                        <div className="flex items-center gap-2 ml-auto">
                          {activeOrder ? (
                            onNavigateToPurchaseOrder && (
                              <button
                                type="button"
                                onClick={() => onNavigateToPurchaseOrder(activeOrder.id)}
                                className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-[#FFF9DF] hover:bg-[#FFCD11]/30 text-[#7A5C00] border border-[#E5C130] font-semibold text-xs rounded transition-colors cursor-pointer whitespace-nowrap"
                              >
                                <ShoppingBag className="w-3.5 h-3.5 shrink-0" />
                                <span>Voir la commande {activeOrder.orderNumber}</span>
                              </button>
                            )
                          ) : (
                            onOpenPurchaseOrder && (
                              <button
                                type="button"
                                onClick={() => onOpenPurchaseOrder(art.id, art.brand)}
                                className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-[#FFCD11] hover:bg-[#E5B700] text-[#111111] font-bold text-xs uppercase tracking-[0.04em] rounded transition-colors cursor-pointer whitespace-nowrap"
                              >
                                <ShoppingBag className="w-3.5 h-3.5 shrink-0" />
                                <span>Commander</span>
                              </button>
                            )
                          )}
                        </div>
                      </div>
                    ) : (
                      <div className="border-t border-[#E0E0E0] divide-y divide-[#EBEBEB]">
                        {saleOptions.map((opt) => {
                          const canSellOption = opt.stockQty > 0 || isStockFrozen;
                          return (
                            <button
                              key={opt.key}
                              type="button"
                              disabled={!canSellOption}
                              onClick={() => handleAddToCart(art, opt)}
                              className={`w-full text-left py-3 px-1.5 sm:py-3.5 sm:px-2 transition-colors flex flex-col sm:grid sm:grid-cols-[minmax(95px,135px)_minmax(0,1fr)_auto_auto_auto] sm:items-center gap-2 sm:gap-x-4 group bg-transparent! border-0 ${
                                canSellOption
                                  ? 'hover:bg-[#FFFDF2]! cursor-pointer'
                                  : 'opacity-50 cursor-not-allowed'
                              }`}
                            >
                              {/* Mobile Row 1 (dissolves into grid cols on sm+): Marque + Magasin & Emplacement */}
                              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 min-w-0 sm:contents">
                                {/* 1. Marque */}
                                <div className="flex items-center gap-1.5 min-w-0">
                                  <Tag className="w-3 h-3 text-[#595959] shrink-0" />
                                  <span
                                    className="font-semibold text-xs text-[#111111] truncate"
                                    title={opt.brand}
                                  >
                                    {opt.brand || 'Sans marque'}
                                  </span>
                                </div>

                                {/* 2. Magasin & Emplacement */}
                                <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 min-w-0 text-xs">
                                  <span
                                    className="inline-flex items-center gap-1 min-w-0 truncate font-semibold text-[#111111]"
                                    title={opt.warehouseName}
                                  >
                                    <Building2 className="w-3 h-3 text-[#595959] shrink-0" />
                                    <span className="truncate">{opt.warehouseName}</span>
                                  </span>
                                  {opt.location && (
                                    <span
                                      className="inline-flex items-center gap-1 min-w-0 truncate font-mono text-[11px] text-[#595959]"
                                      title={opt.location}
                                    >
                                      <MapPin className="w-3 h-3 text-[#737373] shrink-0" />
                                      <span className="truncate">{opt.location}</span>
                                    </span>
                                  )}
                                </div>
                              </div>

                              {/* Mobile Row 2 (dissolves into grid cols on sm+): Stock + Prix + Bouton + */}
                              <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-[#F0F0F0] sm:border-t-0 sm:pt-0 sm:contents">
                                {/* 3. Stock disponible */}
                                <span
                                  className={`font-mono font-bold text-xs tabular-nums px-2.5 py-1 bg-[#F4F4F4] whitespace-nowrap ${
                                    opt.stockQty > 0 ? 'text-[#111111]' : 'text-rose-600'
                                  }`}
                                >
                                  {opt.stockQty} {art.unit}
                                </span>

                                <div className="flex items-center gap-2.5 sm:contents">
                                  {/* 4. Prix de vente */}
                                  {opt.salePrice > 0 ? (
                                    <span className="font-mono font-bold text-xs sm:text-sm text-[#111111] tabular-nums sm:min-w-[96px] sm:text-right whitespace-nowrap">
                                      {formatFCFA(opt.salePrice)}
                                    </span>
                                  ) : (
                                    <span className="inline-flex items-center px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider bg-[#FFF9DF] text-[#7A5C00] border border-[#FFCD11] sm:min-w-[96px] justify-center whitespace-nowrap">
                                      Prix à définir
                                    </span>
                                  )}

                                  {/* 5. Bouton + Cat Yellow (.add-btn) */}
                                  <span
                                    className={`w-9 h-9 inline-flex items-center justify-center transition-colors shrink-0 ${
                                      canSellOption
                                        ? 'bg-[#FFCD11] group-hover:bg-[#E5B700] text-[#111111]'
                                        : 'bg-[#EAEAEA] text-[#595959]'
                                    }`}
                                    title="Ajouter au panier"
                                  >
                                    <Plus className="w-4 h-4 stroke-[2.5]" />
                                  </span>
                                </div>
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </div>
      ) : (
        /* ================================================================== */
        /* ÉTAT 2 : PRODUIT CHOISI -> BASCULE AUTOMATIQUE SUR LE MODÈLE 2     */
        /*          (MODE FACTURATION DIRECTE PLEINE LARGEUR : 1, 2, 3, 4)    */
        /* ================================================================== */
        <div className="space-y-5 animate-in fade-in duration-150">
          {/* Barre supérieure du Mode Facturation Directe */}
          <div className="flex flex-wrap items-center justify-between gap-2.5 sm:gap-3 bg-white border border-[#E0E0E0] px-4 sm:px-6 py-3.5 sm:py-4 shadow-[0_2px_12px_rgba(0,0,0,0.03)]">
            <div className="flex items-center gap-3">
              <div className="w-9 h-9 bg-[#FFCD11] text-[#111111] flex items-center justify-center font-bold">
                <ShoppingCart className="w-5 h-5 text-[#111111]" />
              </div>
              <h2 className="font-display text-xl sm:text-2xl font-semibold text-[#111111] tracking-[-0.02em] leading-none">
                Facturation Directe
              </h2>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleSaveDraftList}
                className="px-3.5 py-2 text-xs font-semibold bg-white hover:border-[#111111] hover:bg-[#FFF9DF] text-[#111111] border border-[#E0E0E0] inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                title="Mettre cette vente en attente sans déduire le stock"
              >
                <Bookmark className="w-3.5 h-3.5 text-[#7A5C00]" />
                <span>Mettre en attente</span>
              </button>

              {savedDrafts.length > 0 && (
                <button
                  type="button"
                  onClick={() => setIsSavedDraftsModalOpen(true)}
                  className="px-3.5 py-2 text-xs font-semibold bg-white hover:border-[#111111] hover:bg-[#FFF9DF] text-[#111111] border border-[#E0E0E0] inline-flex items-center gap-1.5 cursor-pointer"
                  title="Ouvrir les listes de vente mises en attente"
                >
                  <FolderOpen className="w-3.5 h-3.5 text-[#7A5C00]" />
                  <span>En attente ({savedDrafts.length})</span>
                </button>
              )}

              <button
                type="button"
                onClick={resetSalePageAsNew}
                className="px-3.5 py-2 text-xs font-semibold bg-white hover:border-rose-500 text-rose-600 border border-[#E0E0E0] inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                title="Tout vider et revenir à l'écran de recherche initial"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Réinitialiser</span>
              </button>
            </div>
          </div>

          {/* ============================================================== */}
          {/* RANGÉE HAUTE : 1. SÉLECTION DU CLIENT + 2. RECHERCHE DE PIÈCE  */}
          {/* ============================================================== */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
            {/* BLOC 1 : 1. Sélection du Client (Champ recherche + liste fusionnés) */}
            <div className="lg:col-span-5 card bg-white border border-[#E0E0E0] p-5 sm:p-6 flex flex-col justify-between space-y-4">
              <div className="flex items-center justify-between gap-2">
                <h3
                  className="font-display text-lg sm:text-xl font-semibold text-[#111111]"
                  title="Choisir un client comptoir (vente directe) ou un client en compte"
                >
                  1. Sélection du Client
                </h3>
              </div>

              {/* Sélecteur Type de Client */}
              <div className="grid grid-cols-2 gap-1.5 p-1 bg-[#F4F4F4] border border-[#E0E0E0] text-xs">
                <button
                  type="button"
                  onClick={() => setCustomerType('WALK_IN')}
                  title="Vente directe au comptoir sans ouverture de compte client"
                  className={`py-2 px-3 font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                    customerType === 'WALK_IN'
                      ? 'bg-[#111111]! text-white!'
                      : 'bg-transparent! text-[#595959]! hover:text-[#111111]!'
                  }`}
                >
                  <User
                    className={`w-3.5 h-3.5 ${
                      customerType === 'WALK_IN' ? 'text-[#FFCD11]' : 'text-[#7A5C00]'
                    }`}
                  />
                  <span>Client Comptoir</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setCustomerType('REGISTERED');
                    if (!selectedCustomerId) {
                      setIsCustomerDropdownOpen(true);
                    }
                  }}
                  title="Facturer un client enregistré dans le répertoire (avec suivi de créance)"
                  className={`py-2 px-3 font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                    customerType === 'REGISTERED'
                      ? 'bg-[#111111]! text-white!'
                      : 'bg-transparent! text-[#595959]! hover:text-[#111111]!'
                  }`}
                >
                  <CreditCard
                    className={`w-3.5 h-3.5 ${
                      customerType === 'REGISTERED' ? 'text-[#FFCD11]' : 'text-[#7A5C00]'
                    }`}
                  />
                  <span>Client en Compte</span>
                </button>
              </div>

              {/* Champs Client selon le type choisi */}
              {customerType === 'WALK_IN' ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                  <div>
                    <label className="block text-[11px] font-mono uppercase tracking-[0.06em] text-[#595959] mb-1.5">
                      Nom du client
                    </label>
                    <input
                      type="text"
                      value={walkInName}
                      onChange={(e) => setWalkInName(e.target.value)}
                      placeholder="Client Comptoir"
                      title="Nom ou raison sociale à afficher sur la facture"
                      className="w-full px-3 py-2 border border-[#D4D4D4] bg-[#FAFAFA] text-[#111111] font-medium focus:bg-white focus:outline-none focus:border-[#111111]"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-mono uppercase tracking-[0.06em] text-[#595959] mb-1.5">
                      Téléphone
                    </label>
                    <input
                      type="text"
                      value={walkInPhone}
                      onChange={(e) => setWalkInPhone(e.target.value)}
                      placeholder="Ex: 77 000 00 00"
                      title="Numéro de téléphone du client (facultatif)"
                      className="w-full px-3 py-2 border border-[#D4D4D4] bg-[#FAFAFA] text-[#111111] font-mono focus:bg-white focus:outline-none focus:border-[#111111]"
                    />
                  </div>
                </div>
              ) : (
                <div className="space-y-2 text-xs">
                  {selectedCustObj ? (
                    <div className="p-3.5 bg-[#FFF9DF] border border-[#E5C130] space-y-2">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="font-bold text-[#111111] text-xs sm:text-sm truncate">
                            {selectedCustObj.name}{' '}
                            <span className="font-mono text-[11px] text-[#595959]">
                              ({selectedCustObj.code})
                            </span>
                          </div>
                          <div className="text-[11px] text-[#595959] mt-0.5 font-mono flex flex-wrap items-center gap-x-2 gap-y-0.5 tabular-nums">
                            <span>
                              Solde dû :{' '}
                              <strong
                                className={
                                  (selectedCustLoyalty?.creance ?? selectedCustObj.outstandingBalance) > 0
                                    ? 'text-rose-600'
                                    : 'text-emerald-700'
                                }
                              >
                                {formatFCFA(
                                  selectedCustLoyalty?.creance ?? selectedCustObj.outstandingBalance
                                )}
                              </strong>
                            </span>
                            {selectedCustLoyalty && selectedCustLoyalty.creditLimit > 0 && (
                              <span>
                                · Plafond :{' '}
                                <strong className="text-[#111111]">
                                  {formatFCFA(selectedCustLoyalty.creditLimit)}
                                </strong>
                              </span>
                            )}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedCustomerId('');
                            setCustomerSearchQuery('');
                            setIsCustomerDropdownOpen(true);
                          }}
                          title="Changer de client en compte"
                          className="px-3 py-1.5 bg-white border border-[#E0E0E0] hover:border-[#111111] font-semibold text-[#111111] cursor-pointer shrink-0"
                        >
                          Changer
                        </button>
                      </div>

                      {/* Politique fidélité : palier, remise applicable et contrôle plafond */}
                      {loyaltyPolicy.enabled && selectedCustLoyalty && (
                        <div className="pt-2 border-t border-[#E5C130]/50 space-y-1.5 text-[11px]">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span
                                className={`font-bold ${
                                  getTierVisualMeta(selectedCustLoyalty.tierId).textClass
                                }`}
                              >
                                Palier {selectedCustLoyalty.tierLabel}
                              </span>
                              <span className="text-[#595959] font-mono tabular-nums">
                                · {selectedCustLoyalty.loyaltyPoints.toLocaleString('fr-FR')} pts
                              </span>
                            </div>

                            {selectedCustLoyalty.effectiveDiscountPercent > 0 && (
                              globalDiscountMode === 'PERCENT' &&
                              globalDiscountPercent === selectedCustLoyalty.effectiveDiscountPercent ? (
                                <span className="font-mono font-bold text-emerald-700 tabular-nums">
                                  Remise -{selectedCustLoyalty.effectiveDiscountPercent}% appliquée
                                </span>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setGlobalDiscountMode('PERCENT');
                                    setGlobalDiscountPercent(
                                      selectedCustLoyalty.effectiveDiscountPercent
                                    );
                                    setGlobalDiscountManual(0);
                                  }}
                                  className="px-2 py-0.5 bg-[#111111] text-white font-semibold hover:bg-[#2a2a2a] cursor-pointer whitespace-nowrap"
                                >
                                  Appliquer -{selectedCustLoyalty.effectiveDiscountPercent}%
                                </button>
                              )
                            )}
                          </div>

                          {/* Alerte dépassement plafond de crédit */}
                          {loyaltyPolicy.creditLimitMode !== 'OFF' &&
                            selectedCustLoyalty.creditLimit > 0 &&
                            selectedCustLoyalty.creance + remainingBalanceDue >
                              selectedCustLoyalty.creditLimit && (
                              <div className="p-2 bg-rose-50 border border-rose-200 text-rose-800 font-semibold flex items-start gap-1.5">
                                <AlertTriangle className="w-3.5 h-3.5 text-rose-600 shrink-0 mt-0.5" />
                                <span>
                                  {loyaltyPolicy.creditLimitMode === 'BLOCK'
                                    ? 'Plafond crédit dépassé (vente à crédit bloquée) : '
                                    : 'Attention plafond crédit dépassé : '}
                                  <span className="font-mono tabular-nums">
                                    {formatFCFA(
                                      selectedCustLoyalty.creance + remainingBalanceDue
                                    )}{' '}
                                    / {formatFCFA(selectedCustLoyalty.creditLimit)}
                                  </span>
                                </span>
                              </div>
                            )}

                          {/* Raccourcis parc d'engins client pour filtrer les pièces compatibles */}
                          {selectedCustObj.machines && selectedCustObj.machines.length > 0 && (
                            <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                              <span className="inline-flex items-center gap-1 text-[#595959] font-medium">
                                <Wrench className="w-3 h-3 text-[#7A5C00]" />
                                Engins :
                              </span>
                              {selectedCustObj.machines.slice(0, 5).map((m) => {
                                const queryLabel = m.model || m.brand;
                                return (
                                  <button
                                    key={m.id}
                                    type="button"
                                    onClick={() => {
                                      setSearchQuery(queryLabel);
                                      setIsStep2SearchOpen(true);
                                      setTimeout(() => step2SearchInputRef.current?.focus(), 40);
                                    }}
                                    title={`Rechercher les pièces compatibles avec ${m.brand} ${m.model}`}
                                    className="px-2 py-0.5 bg-white border border-[#D4D4D4] hover:border-[#111111] text-[#111111] font-mono text-[10.5px] font-semibold cursor-pointer transition-colors"
                                  >
                                    {m.brand ? `${m.brand} ` : ''}
                                    {m.model}
                                  </button>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  ) : (
                    /* Champ unique fusionné : Recherche + Sélection dans la liste (Variation 8 underline) */
                    <div className="relative" ref={customerComboboxRef}>
                      <label className="block text-[11px] font-mono uppercase tracking-[0.06em] text-[#595959] mb-1.5">
                        Client en compte
                      </label>
                      <div className="relative">
                        <Search className="w-4 h-4 text-[#111111]/50 absolute left-0.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                        <input
                          type="text"
                          data-search-input="true"
                          value={customerSearchQuery}
                          onFocus={() => setIsCustomerDropdownOpen(true)}
                          onChange={(e) => {
                            setCustomerSearchQuery(e.target.value);
                            setIsCustomerDropdownOpen(true);
                          }}
                          placeholder="Choisir un client..."
                          title="Tapez un nom, un code ou un téléphone, ou cliquez pour dérouler la liste des clients"
                          className="search-input-prominent w-full pl-7 pr-14 py-2 bg-transparent border-0 border-b-2 border-[#CCCCCC] text-[#111111] font-medium focus:outline-none focus:border-[#FFCD11]"
                        />
                        <div className="absolute right-0.5 top-1/2 -translate-y-1/2 flex items-center gap-0.5">
                          {customerSearchQuery && (
                            <button
                              type="button"
                              onClick={() => {
                                setCustomerSearchQuery('');
                                setIsCustomerDropdownOpen(true);
                              }}
                              title="Effacer la recherche"
                              className="p-1 text-[#595959] hover:text-[#111111] bg-transparent! border-0! cursor-pointer"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => setIsCustomerDropdownOpen((prev) => !prev)}
                            title="Afficher la liste des clients"
                            className="p-1 text-[#595959] hover:text-[#111111] bg-transparent! border-0! cursor-pointer"
                          >
                            <ChevronDown
                              className={`w-4 h-4 transition-transform ${
                                isCustomerDropdownOpen ? 'rotate-180' : ''
                              }`}
                            />
                          </button>
                        </div>
                      </div>

                      {isCustomerDropdownOpen && (
                        <div className="absolute left-0 right-0 top-full mt-1.5 bg-white border border-[#E0E0E0] shadow-lg z-40 max-h-56 overflow-y-auto divide-y divide-[#EBEBEB]">
                          {filteredCustomers.length === 0 ? (
                            <div className="p-3.5 text-center text-xs text-[#595959]">
                              Aucun client trouvé pour « {customerSearchQuery} »
                            </div>
                          ) : (
                            filteredCustomers.map((c) => {
                              const cSaleCount = customerSalesStatsById.get(c.id)?.saleCount || 0;
                              const cLoyalty = customerLoyaltyMap.get(c.id);
                              const cTierMeta = cLoyalty ? getTierVisualMeta(cLoyalty.tierId) : null;
                              return (
                                <button
                                  key={c.id}
                                  type="button"
                                  onClick={() => handleSelectRegisteredCustomer(c.id)}
                                  className="w-full text-left px-3.5 py-2.5 hover:bg-[#FFFDF2] bg-white! text-[#111111]! border-0! flex items-center justify-between gap-2 transition-colors cursor-pointer"
                                >
                                  <div className="min-w-0">
                                    <div className="flex items-center gap-1.5 min-w-0">
                                      <span className="font-semibold text-xs text-[#111111] truncate">
                                        {c.name}
                                      </span>
                                      {cSaleCount > 0 && (
                                        <span className="font-mono text-[9px] font-bold px-1.5 py-0.5 bg-[#FFF9DF] border border-[#E5C130] text-[#7A5C00] tabular-nums shrink-0">
                                          {cSaleCount} vente{cSaleCount > 1 ? 's' : ''}
                                        </span>
                                      )}
                                    </div>
                                    <div className="text-[10px] font-mono text-[#595959] truncate">
                                      {c.code}
                                      {c.phone ? ` · ${c.phone}` : ''}
                                      {loyaltyPolicy.enabled && cLoyalty && cTierMeta && cLoyalty.tierId !== 'STANDARD'
                                        ? ` · ${cTierMeta.shortLabel}${
                                            cLoyalty.effectiveDiscountPercent > 0
                                              ? ` -${cLoyalty.effectiveDiscountPercent}%`
                                              : ''
                                          }`
                                        : ''}
                                    </div>
                                  </div>
                                  <span
                                    className={`font-mono text-[11px] font-semibold shrink-0 tabular-nums ${
                                      c.outstandingBalance > 0
                                        ? 'text-rose-600'
                                        : 'text-emerald-700'
                                    }`}
                                  >
                                    Dû: {formatFCFA(c.outstandingBalance)}
                                  </span>
                                </button>
                              );
                            })
                          )}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* BLOC 2 : 2. Recherche Rapide de Pièce */}
            <div className="lg:col-span-7 card bg-white border border-[#E0E0E0] p-5 sm:p-6 flex flex-col justify-between space-y-4 relative">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3
                  className="font-display text-lg sm:text-xl font-semibold text-[#111111]"
                  title="Rechercher et ajouter une autre pièce à la facture"
                >
                  2. Ajouter une Pièce
                </h3>

                {/* Ciblage rapide + bouton catalogue en tooltip */}
                <div className="flex items-center gap-1.5">
                  {SEARCH_SCOPE_OPTIONS.slice(0, 4).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setSearchScope(opt.id)}
                      title={`Cibler la recherche par : ${opt.label}`}
                      className={`px-2.5 py-1 text-[10px] font-mono uppercase tracking-[0.05em] cursor-pointer border ${
                        searchScope === opt.id
                          ? 'bg-[#FFCD11]! text-[#111111]! border-[#FFCD11]! font-bold'
                          : 'bg-[#F4F4F4]! text-[#595959]! border-[#E0E0E0] hover:border-[#111111] hover:text-[#111111]'
                      }`}
                    >
                      {opt.shortLabel}
                    </button>
                  ))}
                  <button
                    type="button"
                    onClick={() => setIsStep2SearchOpen((prev) => !prev)}
                    title={
                      isStep2SearchOpen
                        ? 'Masquer la liste rapide des pièces'
                        : 'Afficher la liste rapide des pièces disponibles'
                    }
                    className="px-2.5 py-1 text-[10px] font-semibold bg-white! text-[#111111]! border border-[#E0E0E0] hover:border-[#111111] inline-flex items-center gap-1 cursor-pointer"
                  >
                    <span>Catalogue</span>
                    <ChevronDown
                      className={`w-3 h-3 transition-transform ${
                        isStep2SearchOpen ? 'rotate-180' : ''
                      }`}
                    />
                  </button>
                </div>
              </div>

              {/* Champ de recherche — Variation 8 Editorial Underline */}
              <div className="relative">
                <Search
                  className="w-4 h-4 text-[#111111]/55 dark:text-slate-400 absolute left-0.5 top-1/2 -translate-y-1/2 pointer-events-none"
                  aria-hidden="true"
                />
                <input
                  ref={step2SearchInputRef}
                  type="text"
                  data-search-input="true"
                  value={searchQuery}
                  onFocus={() => setIsStep2SearchOpen(true)}
                  onChange={(e) => {
                    setSearchQuery(e.target.value);
                    setIsStep2SearchOpen(true);
                  }}
                  onKeyDown={handleSearchKeyDown}
                  placeholder="Ajouter une pièce..."
                  title="Tapez une référence ou désignation puis appuyez sur Entrée ou cliquez sur une pièce pour l'ajouter"
                  className="search-input-prominent w-full pl-8 pr-20 py-2.5 text-sm font-medium bg-transparent border-0 border-b-2 border-[#CCCCCC] text-[#111111] focus:outline-none focus:border-[#FFCD11] transition-all"
                />
                <div className="absolute right-0.5 top-1/2 -translate-y-1/2 flex items-center gap-1">
                  {(searchQuery || isStep2SearchOpen) && (
                    <button
                      type="button"
                      onClick={() => {
                        setSearchQuery('');
                        setIsStep2SearchOpen(false);
                      }}
                      title="Fermer la recherche"
                      className="text-[#595959] hover:text-[#111111] bg-transparent! border-0! p-0.5 cursor-pointer"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  )}
                </div>

                {/* Menu déroulant instantané des résultats */}
                {(isStep2SearchOpen || searchQuery.trim().length > 0) && (
                  <div className="absolute left-0 right-0 top-full mt-1.5 bg-white border border-[#E0E0E0] shadow-xl z-30 max-h-80 overflow-y-auto divide-y divide-[#EBEBEB]">
                    {filteredArticles.length === 0 ? (
                      <div className="p-4 text-center text-xs text-[#1B1B1B]/50">
                        Aucune pièce disponible pour « {searchQuery} »
                      </div>
                    ) : (
                      filteredArticles.map((art) => {
                        const stockQty = getTotalStockForArticle(art.id);
                        const isOutOfStock = stockQty <= 0 && !isStockFrozen;
                        const activeOrder = getActiveOrderForArticle(art.id);
                        const saleOptions = getSaleOptionsForArticle(art);
                        const saleStats = salesStatsByArticleId.get(art.id);
                        const saleCount = saleStats?.saleCount || 0;
                        const soldQty = saleStats?.totalQtySold || 0;
                        const cleanMachines = getCompatibleMachinesDisplay(art);
                        const cleanEquivalents = (art.equivalentReferences || [])
                          .map((ref) => ref?.trim())
                          .filter((ref): ref is string => Boolean(ref));

                        return (
                          <div
                            key={art.id}
                            className={`px-3.5 py-2.5 space-y-2 ${
                              isOutOfStock ? 'bg-rose-50/25' : 'bg-white'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <div className="flex items-center gap-2 flex-wrap min-w-0 flex-1 text-xs">
                                <span className="font-mono font-bold text-sm text-[#7A5C00] shrink-0">
                                  {art.mainReference}
                                </span>
                                <span className="font-cormorant text-base font-semibold text-[#111111] leading-tight truncate">
                                  {art.designation}
                                </span>
                                {!searchQuery.trim() && saleCount > 0 && (
                                  <span
                                    title={`${saleCount} vente${saleCount > 1 ? 's' : ''} (${soldQty} ${art.unit} vendu${soldQty > 1 ? 's' : ''})`}
                                    className="font-mono text-[10px] font-bold text-[#7A5C00] bg-[#FFF9DF] border border-[#E5C130] px-1.5 py-0.5 tabular-nums shrink-0"
                                  >
                                    {saleCount} vente{saleCount > 1 ? 's' : ''}
                                  </span>
                                )}
                                {isOutOfStock ? (
                                  <span className="inline-flex items-center gap-1 font-mono text-[10px] font-extrabold uppercase text-rose-700 bg-rose-50 border border-rose-200 px-1.5 py-0.5 rounded shrink-0">
                                    <AlertTriangle className="w-3 h-3 shrink-0" />
                                    Rupture
                                  </span>
                                ) : (
                                  <span className="font-mono text-[10px] text-emerald-700 bg-emerald-50 border border-emerald-200 px-1.5 py-0.5 rounded shrink-0">
                                    Total : {stockQty}
                                  </span>
                                )}
                                {activeOrder && (
                                  <OrderStatusBadge
                                    order={activeOrder}
                                    onNavigate={onNavigateToPurchaseOrder}
                                    compact
                                  />
                                )}
                              </div>
                              <div className="flex items-center gap-1.5 shrink-0">
                                {isOutOfStock && !activeOrder && onOpenPurchaseOrder && (
                                  <button
                                    type="button"
                                    onClick={() => onOpenPurchaseOrder(art.id, art.brand)}
                                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-[#FFCD11] hover:bg-[#E5B700] text-[#111111] font-bold text-[11px] uppercase cursor-pointer transition-colors whitespace-nowrap"
                                  >
                                    <ShoppingBag className="w-3 h-3 shrink-0" />
                                    <span>Commander</span>
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => setDetailArticle(art)}
                                  className="p-1 text-[#1B1B1B]/50 hover:text-[#1B1B1B] bg-transparent! border-0! rounded cursor-pointer shrink-0"
                                  title="Voir fiche article"
                                >
                                  <Info className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </div>

                            {(art.description || art.notes || cleanMachines.length > 0 || cleanEquivalents.length > 0) && (
                              <div className="space-y-0.5 text-[11px] text-[#595959]">
                                {(art.description || art.notes) && (
                                  <p
                                    className="text-[11px] text-[#595959] leading-snug line-clamp-2"
                                    title={art.description || art.notes}
                                  >
                                    {art.description || art.notes}
                                  </p>
                                )}
                                {cleanMachines.length > 0 && (
                                  <p
                                    className="text-[11px] text-[#333333] truncate"
                                    title={`Engins compatibles : ${cleanMachines.join(', ')}`}
                                  >
                                    <span className="font-mono text-[10px] font-bold uppercase tracking-[0.05em] text-[#595959] mr-1">
                                      Engins :
                                    </span>
                                    {cleanMachines.join(' · ')}
                                  </p>
                                )}
                                {cleanEquivalents.length > 0 && (
                                  <p
                                    className="font-mono text-[10px] text-[#333333] truncate"
                                    title={`Équivalences : ${cleanEquivalents.join(', ')}`}
                                  >
                                    <span className="font-bold uppercase tracking-[0.05em] text-[#7A5C00] mr-1">
                                      Équiv. :
                                    </span>
                                    {cleanEquivalents.join(' · ')}
                                  </p>
                                )}
                              </div>
                            )}

                            {!isOutOfStock && (
                              <div className="space-y-1">
                                {saleOptions.map((opt) => {
                                  const canSellOption = opt.stockQty > 0 || isStockFrozen;
                                  return (
                                    <button
                                      key={opt.key}
                                      type="button"
                                      disabled={!canSellOption}
                                      onClick={() => handleAddToCart(art, opt)}
                                      className={`w-full text-left px-2.5 py-1.5 rounded border text-xs flex flex-wrap items-center justify-between gap-2 transition-colors ${
                                        canSellOption
                                          ? 'bg-[#F9FAFB] hover:bg-[#FFF9DF] border-[#E5E5E5] hover:border-[#FFCD11] cursor-pointer'
                                          : 'bg-slate-50 border-slate-200 opacity-60 cursor-not-allowed'
                                      }`}
                                    >
                                      <div className="flex items-center gap-2 flex-wrap min-w-0 flex-1">
                                        <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-[#1B1B1B] text-white font-semibold text-[11px]">
                                          <Tag className="w-3 h-3 text-[#7A5C00]" />
                                          {opt.brand || 'Sans marque'}
                                        </span>
                                        <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-white border border-[#E5E5E5] text-[#1B1B1B] font-semibold text-[11px]">
                                          <Building2 className="w-3 h-3 text-[#7A5C00]" />
                                          {opt.warehouseName}
                                        </span>
                                        <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-white border border-[#E5E5E5] text-[#1B1B1B]/75 font-mono text-[11px]">
                                          <MapPin className="w-3 h-3 text-[#7A5C00]" />
                                          {opt.location}
                                        </span>
                                      </div>

                                      <div className="flex items-center gap-2.5 shrink-0 ml-auto">
                                        <span
                                          className={`font-mono text-[11px] font-bold ${
                                            opt.stockQty > 0 ? 'text-emerald-700' : 'text-rose-600'
                                          }`}
                                        >
                                          {opt.stockQty} {art.unit}
                                        </span>
                                        {opt.salePrice > 0 ? (
                                          <strong className="font-mono text-[#1B1B1B] tabular-nums">
                                            {formatFCFA(opt.salePrice)}
                                          </strong>
                                        ) : (
                                          <span className="px-1.5 py-0.5 text-[10px] font-bold uppercase bg-[#FFF9DF] text-[#7A5C00] border border-[#FFCD11]">
                                            Prix à définir
                                          </span>
                                        )}
                                        <span
                                          className={`px-2 py-0.5 rounded font-semibold text-[11px] ${
                                            canSellOption
                                              ? 'bg-[#1B1B1B] text-white'
                                              : 'bg-slate-200 text-slate-500'
                                          }`}
                                        >
                                          + Ajouter
                                        </span>
                                      </div>
                                    </button>
                                  );
                                })}
                              </div>
                            )}
                          </div>
                        );
                      })
                    )}
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* ============================================================== */}
          {/* SECTION CENTRALE PLEINE LARGEUR : 3. ARTICLES DE LA VENTE      */}
          {/* ============================================================== */}
          <div className="card bg-white border border-[#E5E5E5] rounded-lg p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="font-display text-sm sm:text-base font-bold text-[#1B1B1B]">
                3. Articles de la Vente ({totalCartUnits})
              </h3>

              {/* Bouton Options de Facture concis avec tooltip */}
              <button
                type="button"
                onClick={() => setShowExtraInvoiceOptions((prev) => !prev)}
                title={`Configurer la remise globale (${
                  computedGlobalDiscount > 0 ? `-${formatFCFA(computedGlobalDiscount)}` : '0 FCFA'
                }), la date de vente (${formatDate(saleDate)}) ou le N° de Bon de Commande`}
                className="px-3 py-1.5 rounded bg-[#F9FAFB] hover:border-[#FFCD11] border border-[#E5E5E5] text-xs font-semibold text-[#1B1B1B] inline-flex items-center gap-1.5 cursor-pointer transition-colors"
              >
                <SlidersHorizontal className="w-3.5 h-3.5 text-[#7A5C00]" />
                <span>Options & Remise</span>
                {(computedGlobalDiscount > 0 || isBackdated) && (
                  <span className="font-mono text-[11px] text-[#7A5C00] font-bold">
                    {computedGlobalDiscount > 0 ? `-${formatFCFA(computedGlobalDiscount)}` : formatDate(saleDate)}
                  </span>
                )}
                {showExtraInvoiceOptions ? (
                  <ChevronUp className="w-3.5 h-3.5" />
                ) : (
                  <ChevronDown className="w-3.5 h-3.5" />
                )}
              </button>
            </div>

            {/* Tiroir repliable pour Remise globale, Date de vente & Notes */}
            {showExtraInvoiceOptions && (
              <div className="p-3.5 rounded bg-[#F9FAFB] border border-[#E5E5E5] grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
                {/* Remise Globale */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-[#1B1B1B] flex items-center gap-1">
                      <Percent className="w-3.5 h-3.5 text-[#7A5C00]" />
                      Remise globale
                    </span>
                    <div className="inline-flex p-0.5 bg-white border border-[#E5E5E5] rounded text-[10px]">
                      <button
                        type="button"
                        onClick={() => setGlobalDiscountMode('PERCENT')}
                        className={`px-2 py-0.5 rounded font-semibold cursor-pointer ${
                          globalDiscountMode === 'PERCENT'
                            ? 'bg-[#1B1B1B]! text-white!'
                            : 'bg-transparent! text-[#1B1B1B]/70!'
                        }`}
                      >
                        %
                      </button>
                      <button
                        type="button"
                        onClick={() => setGlobalDiscountMode('MANUAL')}
                        className={`px-2 py-0.5 rounded font-semibold cursor-pointer ${
                          globalDiscountMode === 'MANUAL'
                            ? 'bg-[#1B1B1B]! text-white!'
                            : 'bg-transparent! text-[#1B1B1B]/70!'
                        }`}
                      >
                        FCFA
                      </button>
                    </div>
                  </div>
                  {globalDiscountMode === 'PERCENT' ? (
                    <NumericInput
                      min={0}
                      max={100}
                      value={globalDiscountPercent}
                      onChange={(val) =>
                        setGlobalDiscountPercent(Math.min(100, Math.max(0, val)))
                      }
                      placeholder="0 %"
                      className="w-full px-3 py-1.5 bg-white border border-[#E5E5E5] rounded text-right font-mono font-semibold"
                    />
                  ) : (
                    <NumericInput
                      min={0}
                      step={500}
                      value={globalDiscountManual}
                      onChange={(val) => setGlobalDiscountManual(Math.max(0, val))}
                      placeholder="0 FCFA"
                      className="w-full px-3 py-1.5 bg-white border border-[#E5E5E5] rounded text-right font-mono font-semibold"
                    />
                  )}
                </div>

                {/* Date de la vente */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-[#1B1B1B] flex items-center gap-1">
                      <Calendar className="w-3.5 h-3.5 text-[#7A5C00]" />
                      Date de vente
                    </span>
                    {isBackdated && (
                      <button
                        type="button"
                        onClick={() => setSaleDate(new Date().toISOString().slice(0, 10))}
                        className="text-[10px] text-[#7A5C00] underline bg-transparent! border-0! cursor-pointer"
                      >
                        Aujourd'hui
                      </button>
                    )}
                  </div>
                  <div className="flex items-center gap-1.5">
                    <input
                      type="date"
                      value={saleDate}
                      max={new Date().toISOString().slice(0, 10)}
                      disabled={!canBackdateDirectly}
                      onChange={(e) => setSaleDate(e.target.value)}
                      className="flex-1 px-3 py-1.5 bg-white border border-[#E5E5E5] rounded font-mono font-semibold disabled:opacity-60"
                    />
                    {!canBackdateDirectly && (
                      <button
                        type="button"
                        onClick={() => {
                          setAdminApprovalError('');
                          setAdminPinInput('');
                          setSelectedAdminId(adminUsers[0]?.id || '');
                          setIsAdminApprovalModalOpen(true);
                        }}
                        title="Autorisation PIN Administrateur pour antidater"
                        className="px-2.5 py-1.5 bg-[#FFF9DF] text-[#7A5C00] border border-[#E5C130] font-semibold rounded inline-flex items-center gap-1 cursor-pointer"
                      >
                        <LockIcon className="w-3.5 h-3.5" />
                        <span>PIN</span>
                      </button>
                    )}
                  </div>
                </div>

                {/* N° BC & Observation */}
                <div className="space-y-1.5">
                  <span className="font-semibold text-[#1B1B1B] block">
                    N° BC & Note
                  </span>
                  <div className="grid grid-cols-2 gap-1.5">
                    <input
                      type="text"
                      value={orderRef}
                      onChange={(e) => setOrderRef(e.target.value)}
                      placeholder="N° BC..."
                      title="Numéro de Bon de Commande client (facultatif)"
                      className="px-2.5 py-1.5 bg-white border border-[#E5E5E5] rounded font-mono"
                    />
                    <input
                      type="text"
                      value={saleNotes}
                      onChange={(e) => setSaleNotes(e.target.value)}
                      placeholder="Note / Engin..."
                      title="Observation ou affectation machine (facultatif)"
                      className="px-2.5 py-1.5 bg-white border border-[#E5E5E5] rounded"
                    />
                  </div>
                </div>
              </div>
            )}

            {/* Cartes Panier Mobile (tactile, sans scroll horizontal) */}
            <div className="md:hidden border border-[#E0E0E0] divide-y divide-[#E0E0E0]">
              {cart.map((item, idx) => {
                const brandOffers = getAllBrandOffersForArticle(item.article);
                const activeBrand = item.selectedBrandOffer
                  ? cleanBrandName(item.selectedBrandOffer.brand)
                  : cleanBrandName(item.article.brand);
                const activeWhId = item.sourceWarehouseId || warehouseId;
                const activeWhName =
                  item.sourceWarehouseName ||
                  warehouses.find((w) => w.id === activeWhId)?.name ||
                  defaultWarehouse?.name ||
                  'Magasin Principal';
                const netLine = item.quantity * item.unitPrice - item.discountAmount;

                return (
                  <div
                    key={`m-cart-${item.article.id}-${activeWhId}-${idx}`}
                    className="p-3 space-y-2.5 bg-white"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <button
                          type="button"
                          onClick={() => setDetailArticle(item.article)}
                          className="font-mono text-sm font-bold text-[#7A5C00] bg-transparent! border-0! p-0! inline-flex items-center gap-1 cursor-pointer"
                        >
                          <span>{item.article.mainReference}</span>
                          <Info className="w-3 h-3 text-[#595959]" />
                        </button>
                        <div className="font-cormorant text-base font-semibold text-[#111111] leading-snug mt-0.5">
                          {item.article.designation}
                        </div>
                        {(item.article.description || item.article.notes) && (
                          <div
                            className="text-[11px] text-[#595959] leading-snug mt-0.5 line-clamp-2"
                            title={item.article.description || item.article.notes}
                          >
                            {item.article.description || item.article.notes}
                          </div>
                        )}
                        <div className="text-[11px] text-[#595959] mt-0.5 flex flex-wrap items-center gap-2">
                          <span>{cleanBrandName(activeBrand) || 'Sans marque'}</span>
                          <span>• {activeWhName}</span>
                          {(() => {
                            const artStocksM = stocksByArticleId.get(item.article.id) || [];
                            const whStockM = artStocksM.find((s) => s.warehouseId === activeWhId);
                            const slotsM = getWarehouseBrandLocationSlots(
                              whStockM,
                              item.article,
                              activeBrand,
                              activeWhName,
                              warehouses
                            );
                            const locLabel =
                              item.sourceLocation ||
                              getPureWarehouseLocation(item.article, activeBrand, activeWhId);
                            if (slotsM.length > 1) {
                              const needsPick = !item.sourceLocationSlotId;
                              return (
                                <button
                                  type="button"
                                  onClick={() => handleOpenSlotPickerForCartLine(idx)}
                                  className={`px-1.5 py-0.5 font-mono text-[10px] font-bold border inline-flex items-center gap-1 cursor-pointer ${
                                    needsPick
                                      ? 'bg-rose-50 text-rose-700 border-rose-300'
                                      : 'bg-[#FFF9DF] text-[#7A5C00] border-[#E5C130]'
                                  }`}
                                >
                                  <MapPin className="w-2.5 h-2.5 shrink-0" />
                                  <span>{needsPick ? 'Choisir emplacement' : locLabel}</span>
                                </button>
                              );
                            }
                            if (locLabel && locLabel !== 'Non renseigné') {
                              return (
                                <span className="font-mono text-[10px] text-[#7A5C00]">
                                  • {locLabel}
                                </span>
                              );
                            }
                            return null;
                          })()}
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={() => handleRemoveItem(idx)}
                        className="w-7 h-7 border border-rose-200 bg-rose-50! text-rose-600! inline-flex items-center justify-center shrink-0 p-0!"
                        title="Retirer cette ligne"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>

                    {brandOffers.length > 1 && (
                      <select
                        value={item.selectedBrandOffer?.id || ''}
                        onChange={(e) => handleSelectBrandOffer(idx, e.target.value)}
                        className="w-full px-2 py-1.5 bg-[#FFF9DF] text-[#7A5C00] font-semibold text-xs border border-[#E5C130]"
                      >
                        {brandOffers.map((bo) => (
                          <option key={bo.id} value={bo.id}>
                            Marque : {cleanBrandName(bo.brand) || 'Sans marque'}
                          </option>
                        ))}
                      </select>
                    )}

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1.5 border-t border-[#EFEFEF]">
                      {/* Stepper Qté */}
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => handleUpdateQuantity(idx, item.quantity - 1)}
                          className="w-8 h-8 border border-[#CCCCCC] bg-[#F4F4F4]! text-[#111111]! inline-flex items-center justify-center p-0!"
                          aria-label="Diminuer la quantité"
                        >
                          <Minus className="w-3.5 h-3.5" />
                        </button>
                        <NumericInput
                          min={1}
                          max={getTotalStockForArticle(item.article.id)}
                          value={item.quantity}
                          onChange={(val) =>
                            handleUpdateQuantity(idx, Math.max(1, Math.floor(val)))
                          }
                          placeholder="1"
                          className="w-12 h-8 text-center font-mono font-bold text-sm border border-[#CCCCCC] bg-white text-[#111111]"
                        />
                        <button
                          type="button"
                          onClick={() => handleUpdateQuantity(idx, item.quantity + 1)}
                          className="w-8 h-8 border border-[#CCCCCC] bg-[#F4F4F4]! text-[#111111]! inline-flex items-center justify-center p-0!"
                          aria-label="Augmenter la quantité"
                        >
                          <Plus className="w-3.5 h-3.5" />
                        </button>
                      </div>

                      {/* P.U & Total */}
                      <div className="text-right ml-auto">
                        <div className="flex items-center justify-end gap-1 text-[11px] text-[#595959] font-mono">
                          <span>P.U : {item.unitPrice.toLocaleString('fr-FR')}</span>
                          {currentPermissions.canOverridePrice && (
                            <button
                              type="button"
                              onClick={() => handleOpenPriceOverride(idx)}
                              className="p-0.5 text-[#7A5C00] bg-transparent! border-0!"
                              title="Modifier le prix unitaire"
                            >
                              <Edit2 className="w-3 h-3" />
                            </button>
                          )}
                        </div>
                        <div className="font-mono text-sm font-bold text-[#111111]">
                          {formatFCFA(netLine)}
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Tableau Pleine Largeur (Desktop) */}
            <div className="hidden md:block border border-[#E0E0E0] overflow-x-auto">
              <table className="w-full min-w-[660px] table-fixed text-left border-collapse">
                <thead>
                  <tr className="bg-[#F9FAFB] text-[#1B1B1B]/70 text-[11px] font-semibold border-b border-[#E5E5E5]">
                    <th className="py-2.5 px-2.5 w-[12%]">Réf</th>
                    <th className="py-2.5 px-2.5 w-[18%]">Désignation</th>
                    <th className="py-2.5 px-2 w-[10%]">Marque</th>
                    <th className="py-2.5 px-2 w-[11%] hidden lg:table-cell">Magasin</th>
                    <th className="py-2.5 px-2 w-[9%] hidden xl:table-cell">Empl.</th>
                    <th className="py-2.5 px-2 text-center w-[14%]">Qté</th>
                    <th className="py-2.5 px-2 text-right w-[10%]">P.U</th>
                    <th className="py-2.5 px-2 text-center w-[8%]">Rem. %</th>
                    <th className="py-2.5 px-2.5 text-right w-[11%]">Total</th>
                    <th className="py-2.5 px-1.5 text-center w-[38px]"></th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E5E5E5] text-xs">
                  {cart.map((item, idx) => {
                    const brandOffers = getAllBrandOffersForArticle(item.article);
                    const activeBrand = item.selectedBrandOffer
                      ? cleanBrandName(item.selectedBrandOffer.brand)
                      : cleanBrandName(item.article.brand);
                    const activeWhId = item.sourceWarehouseId || warehouseId;
                    const activeWhName =
                      item.sourceWarehouseName ||
                      warehouses.find((w) => w.id === activeWhId)?.name ||
                      defaultWarehouse?.name ||
                      'Magasin Principal';
                    const activeLocation =
                      item.sourceLocation ||
                      getPureWarehouseLocation(item.article, activeBrand, activeWhId);
                    const artStocks = stocksByArticleId.get(item.article.id) || [];
                    const currentWhStockObj = artStocks.find((s) => s.warehouseId === activeWhId);
                    const whBrandStock = currentWhStockObj
                      ? getBrandStockAcrossWarehouses(
                          [currentWhStockObj],
                          item.article,
                          activeBrand,
                          activeWhId
                        )
                      : 0;
                    const netLine = item.quantity * item.unitPrice - item.discountAmount;

                    return (
                      <tr
                        key={`${item.article.id}-${activeWhId}-${idx}`}
                        className="hover:bg-[#F9FAFB] transition-colors"
                      >
                        {/* Réf (cliquable pour ouvrir la fiche info) */}
                        <td className="py-2.5 px-2.5 font-mono font-bold text-[13px] sm:text-sm text-[#7A5C00] truncate">
                          <button
                            type="button"
                            onClick={() => setDetailArticle(item.article)}
                            className="hover:underline inline-flex items-center gap-1 max-w-full bg-transparent! border-0! text-[#7A5C00]! p-0! cursor-pointer"
                            title={`Cliquer pour consulter la fiche (${item.article.mainReference})`}
                          >
                            <span className="truncate">{item.article.mainReference}</span>
                            <Info className="w-3 h-3 text-[#595959] shrink-0" />
                          </button>
                        </td>

                        {/* Désignation */}
                        <td
                          className="py-2.5 px-2.5 font-cormorant text-[16px] font-semibold text-[#1B1B1B] leading-snug"
                          title={
                            item.article.description || item.article.notes
                              ? `${item.article.designation} — ${item.article.description || item.article.notes}`
                              : item.article.designation
                          }
                        >
                          <div className="truncate">{item.article.designation}</div>
                          {(item.article.description || item.article.notes) && (
                            <div
                              className="font-sans font-normal text-[11px] text-[#595959] leading-snug truncate mt-0.5"
                              title={item.article.description || item.article.notes}
                            >
                              {item.article.description || item.article.notes}
                            </div>
                          )}
                          {(() => {
                            const lineSlotsMd = getWarehouseBrandLocationSlots(
                              currentWhStockObj,
                              item.article,
                              activeBrand,
                              activeWhId,
                              warehouses
                            );
                            if (lineSlotsMd.length > 1) {
                              const needsPick = !item.sourceLocationSlotId;
                              return (
                                <button
                                  type="button"
                                  onClick={() => handleOpenSlotPickerForCartLine(idx)}
                                  className={`xl:hidden mt-0.5 px-1.5 py-0.5 border font-mono text-[10px] font-bold inline-flex items-center gap-1 cursor-pointer ${
                                    needsPick
                                      ? 'bg-rose-50 text-rose-700 border-rose-400'
                                      : 'bg-[#FFF9DF] text-[#7A5C00] border-[#E5C130]'
                                  }`}
                                >
                                  <MapPin className="w-2.5 h-2.5 shrink-0" />
                                  <span className="truncate max-w-[160px]">
                                    {needsPick ? 'Choisir emplacement' : activeLocation}
                                  </span>
                                </button>
                              );
                            }
                            if (activeLocation && activeLocation !== 'Non renseigné') {
                              return (
                                <div className="xl:hidden font-mono text-[10px] text-[#7A5C00] truncate">
                                  {activeLocation}
                                </div>
                              );
                            }
                            return null;
                          })()}
                        </td>

                        {/* Marque */}
                        <td className="py-2.5 px-2 truncate">
                          {brandOffers.length > 1 ? (
                            <select
                              value={item.selectedBrandOffer?.id || ''}
                              onChange={(e) => handleSelectBrandOffer(idx, e.target.value)}
                              title="Choisir la marque pour cette ligne"
                              className="w-full px-1.5 py-1 rounded bg-[#FFF9DF] text-[#7A5C00] font-semibold text-[11px] border border-[#E5C130] cursor-pointer"
                            >
                              {brandOffers.map((bo) => (
                                <option key={bo.id} value={bo.id}>
                                  {cleanBrandName(bo.brand) || 'Sans marque'}
                                </option>
                              ))}
                            </select>
                          ) : (
                            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-[#1B1B1B] text-white font-semibold text-[11px] max-w-full truncate">
                              <Tag className="w-2.5 h-2.5 text-white shrink-0" />
                              <span className="truncate">
                                {cleanBrandName(activeBrand) || 'Sans marque'}
                              </span>
                            </span>
                          )}
                        </td>

                        {/* Magasin */}
                        <td className="py-2.5 px-2 hidden lg:table-cell truncate">
                          {warehouses.length > 1 ? (
                            <select
                              value={activeWhId}
                              onChange={(e) => handleSelectWarehouse(idx, e.target.value)}
                              title="Choisir le magasin source pour cette ligne"
                              className="w-full px-1.5 py-1 rounded bg-white text-[#1B1B1B] font-semibold text-[11px] border border-[#E5E5E5] hover:border-[#FFCD11] cursor-pointer"
                            >
                              {warehouses.map((wh) => {
                                const st = artStocks.find((s) => s.warehouseId === wh.id);
                                const qtyWh = st
                                  ? getBrandStockAcrossWarehouses(
                                      [st],
                                      item.article,
                                      activeBrand,
                                      wh.id
                                    )
                                  : 0;
                                return (
                                  <option key={wh.id} value={wh.id}>
                                    {wh.name} ({qtyWh})
                                  </option>
                                );
                              })}
                            </select>
                          ) : (
                            <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#1B1B1B] truncate">
                              <Building2 className="w-3 h-3 text-[#7A5C00] shrink-0" />
                              <span className="truncate">{activeWhName}</span>
                            </span>
                          )}
                        </td>

                        {/* Emplacement / Conditionnement */}
                        <td className="py-2.5 px-2 font-mono text-[11px] text-[#1B1B1B]/75 hidden xl:table-cell truncate" title={activeLocation}>
                          {(() => {
                            const lineSlots = getWarehouseBrandLocationSlots(
                              currentWhStockObj,
                              item.article,
                              activeBrand,
                              activeWhName,
                              warehouses
                            );
                            if (lineSlots.length > 1) {
                              const needsPick = !item.sourceLocationSlotId;
                              return (
                                <button
                                  type="button"
                                  onClick={() => handleOpenSlotPickerForCartLine(idx)}
                                  className={`w-full px-1.5 py-1 border font-mono text-[10px] font-bold inline-flex items-center justify-between gap-1 cursor-pointer transition-colors ${
                                    needsPick
                                      ? 'bg-rose-50 text-rose-700 border-rose-400 hover:bg-rose-100'
                                      : 'bg-[#FFF9DF] text-[#7A5C00] border-[#E5C130] hover:bg-[#FFCD11]/40'
                                  }`}
                                  title="Cliquer pour changer l’emplacement de prélèvement (ex: Sachet / Paquet)"
                                >
                                  <span className="inline-flex items-center gap-1 truncate">
                                    <MapPin className="w-3 h-3 shrink-0" />
                                    <span className="truncate">
                                      {needsPick ? 'Choisir...' : activeLocation}
                                    </span>
                                  </span>
                                </button>
                              );
                            }
                            return (
                              <span className="inline-flex items-center gap-1 truncate max-w-full">
                                <MapPin className="w-3 h-3 text-[#7A5C00] shrink-0" />
                                <span className="truncate">{activeLocation}</span>
                              </span>
                            );
                          })()}
                        </td>

                        {/* Quantité */}
                        <td className="py-2.5 px-1.5">
                          <div className="flex flex-col items-center">
                            <div className="flex items-center justify-center gap-1">
                              <button
                                type="button"
                                onClick={() => handleUpdateQuantity(idx, item.quantity - 1)}
                                title="Diminuer la quantité"
                                className="w-6 h-6 rounded border border-[#E5E5E5] bg-white! hover:border-[#FFCD11] text-[#1B1B1B]! flex items-center justify-center font-semibold cursor-pointer p-0! shrink-0"
                              >
                                <Minus className="w-3 h-3" />
                              </button>
                              <NumericInput
                                min={1}
                                max={getTotalStockForArticle(item.article.id)}
                                value={item.quantity}
                                onChange={(val) =>
                                  handleUpdateQuantity(idx, Math.max(1, Math.floor(val)))
                                }
                                placeholder="1"
                                className="w-12 text-center font-mono font-bold text-sm py-1 border border-[#E5E5E5] rounded bg-[#F9FAFB] text-[#1B1B1B] focus:bg-white focus:outline-none focus:border-[#FFCD11]"
                              />
                              <button
                                type="button"
                                onClick={() => handleUpdateQuantity(idx, item.quantity + 1)}
                                title="Augmenter la quantité"
                                className="w-7 h-7 rounded border border-[#E5E5E5] bg-white! hover:border-[#FFCD11] text-[#1B1B1B]! flex items-center justify-center font-semibold cursor-pointer p-0!"
                              >
                                <Plus className="w-3.5 h-3.5" />
                              </button>
                            </div>
                            {!isStockFrozen && whBrandStock > 0 && item.quantity > whBrandStock && (
                              <span
                                className="text-[10px] font-mono text-amber-700 mt-0.5"
                                title="La quantité demandée dépasse le stock de ce magasin ; le surplus sera prélevé sur un autre dépôt."
                              >
                                Dépôt : {whBrandStock} dispo
                              </span>
                            )}
                          </div>
                        </td>

                        {/* Prix Unitaire FCFA */}
                        <td className="py-3 px-4 text-right font-mono font-semibold text-[#1B1B1B] whitespace-nowrap tabular-nums">
                          <div className="inline-flex items-center justify-end gap-1.5">
                            <span>{item.unitPrice.toLocaleString('fr-FR')}</span>
                            {currentPermissions.canOverridePrice && (
                              <button
                                type="button"
                                onClick={() => handleOpenPriceOverride(idx)}
                                className="p-1 text-[#1B1B1B]/40 hover:text-[#7A5C00] bg-transparent! border-0! rounded cursor-pointer"
                                title="Modifier le prix unitaire"
                              >
                                <Edit2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        </td>

                        {/* Remise (%) */}
                        <td className="py-3 px-3 text-center whitespace-nowrap">
                          <div className="inline-flex items-center justify-center gap-0.5">
                            <NumericInput
                              min={0}
                              max={100}
                              value={item.discountPercent}
                              onChange={(val) =>
                                handleUpdateDiscountPercent(
                                  idx,
                                  Math.min(100, Math.max(0, val))
                                )
                              }
                              placeholder="0"
                              className="w-12 px-1.5 py-1 text-center font-mono font-semibold text-xs border border-[#E5E5E5] rounded bg-[#F9FAFB]"
                            />
                            <span className="text-xs font-semibold text-[#1B1B1B]/50">%</span>
                          </div>
                        </td>

                        {/* Total Ligne FCFA */}
                        <td className="py-3 px-4 text-right font-mono font-bold text-[#1B1B1B] whitespace-nowrap tabular-nums">
                          {netLine.toLocaleString('fr-FR')}
                        </td>

                        {/* Bouton Supprimer [x] */}
                        <td className="py-3 px-3 text-center">
                          <button
                            type="button"
                            onClick={() => handleRemoveItem(idx)}
                            className="w-7 h-7 rounded border border-rose-200 bg-rose-50! hover:bg-rose-100! text-rose-600! inline-flex items-center justify-center cursor-pointer transition-colors p-0!"
                            title="Retirer cette ligne de la vente"
                          >
                            <X className="w-4 h-4" />
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {/* ============================================================== */}
          {/* 4. RÈGLEMENT & VALIDATION — PAIEMENT SIMPLE, MULTIPLE & DEVIS  */}
          {/* ============================================================== */}
          <div className="card bg-white border border-[#E5E5E5] rounded-lg p-5 text-[#1B1B1B] space-y-4">
            {/* Ligne supérieure : Modes de paiement + Bouton Paiement multiple */}
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
              <div className="space-y-2">
                <h3
                  className="font-display text-sm sm:text-base font-bold text-[#1B1B1B]"
                  title="Choisir le mode d'encaissement (simple ou multiple) puis valider la facture ou enregistrer en devis"
                >
                  4. Règlement & Validation
                </h3>
                <div className="flex flex-wrap items-center gap-2">
                  {(
                    [
                      { id: 'ESPECES', label: 'Espèces', tip: 'Encaissement en espèces au tiroir-caisse' },
                      { id: 'WAVE', label: 'Wave', tip: 'Paiement mobile par Wave' },
                      { id: 'ORANGE_MONEY', label: 'Orange Money', tip: 'Paiement mobile par Orange Money' },
                      { id: 'CARTE', label: 'Carte / Virement', tip: 'Paiement par carte bancaire ou virement' },
                      { id: 'DIRECTION', label: 'Direction / Boss', tip: 'Encaissé directement par la Direction / le Boss (hors tiroir-caisse boutique)' },
                      { id: 'CREDIT', label: 'Crédit', tip: 'Vente à crédit (imputée sur le compte du client)' },
                    ] as const
                  ).map((m) => {
                    const isActive = !isMultiPaymentMode && activeSingleMethod === m.id;
                    return (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => setExactTender(m.id)}
                        title={m.tip}
                        className={`px-3.5 py-2 rounded text-xs font-semibold border transition-colors cursor-pointer ${
                          isActive
                            ? 'bg-[#1B1B1B]! text-white! border-[#1B1B1B]!'
                            : 'bg-[#F9FAFB]! hover:bg-white! text-[#1B1B1B]! border-[#E5E5E5] hover:border-[#1B1B1B]'
                        }`}
                      >
                        {m.label}
                      </button>
                    );
                  })}

                  <button
                    type="button"
                    onClick={handleToggleMultiPaymentMode}
                    title="Répartir le paiement sur plusieurs modes (ex: une partie en Espèces et le reste en Wave)"
                    className={`px-3.5 py-2 rounded text-xs font-semibold border transition-colors inline-flex items-center gap-1.5 cursor-pointer ${
                      isMultiPaymentMode
                        ? 'bg-[#1B1B1B]! text-white! border-[#1B1B1B]!'
                        : 'bg-white! hover:bg-[#F9FAFB]! text-[#1B1B1B]! border-[#374151]'
                    }`}
                  >
                    <Layers className="w-3.5 h-3.5" />
                    <span>Paiement multiple</span>
                  </button>
                </div>
              </div>

              {/* Total à payer en grand à droite */}
              <div className="lg:text-right shrink-0">
                <span className="block text-[11px] font-semibold uppercase tracking-wider text-[#1B1B1B]/60">
                  Total à payer
                </span>
                <span className="text-xl sm:text-2xl font-extrabold font-mono text-[#1B1B1B] tabular-nums">
                  {formatFCFA(netTotal)}
                </span>
              </div>
            </div>

            {/* Zone dynamique : Paiement Simple OU Paiement Multiple */}
            {isMultiPaymentMode ? (
              <div className="p-4 rounded-lg bg-[#F9FAFB] border border-[#E5E5E5] space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <span className="text-xs font-bold text-[#1B1B1B]">
                      Répartition multi-règlements ({tenders.length} ligne{tenders.length > 1 ? 's' : ''})
                    </span>
                    <p className="text-[11px] text-[#4B5563]">
                      Saisissez les montants encaissés par mode (ex : une partie en Espèces, le reste en Wave ou Orange Money). Tout reliquat non couvert sera porté en créance client.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={handleAddTenderRow}
                    className="px-3 py-1.5 rounded bg-white border border-[#374151] hover:border-[#1B1B1B] text-[#1B1B1B] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Ajouter un mode</span>
                  </button>
                </div>

                <div className="space-y-2">
                  {tenders.map((row, idx) => (
                    <div
                      key={`tender-row-${idx}`}
                      className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-center bg-white p-2.5 rounded border border-[#E5E5E5]"
                    >
                      <div className="sm:col-span-3">
                        <label className="block text-[10px] font-semibold text-[#4B5563] mb-0.5">
                          Mode #{idx + 1}
                        </label>
                        <select
                          value={row.method === 'CREDIT' ? 'ESPECES' : row.method}
                          onChange={(e) =>
                            handleUpdateTenderRow(idx, {
                              method: e.target.value as PaymentMethod,
                            })
                          }
                          className="w-full px-2.5 py-1.5 rounded bg-[#F9FAFB] border border-[#E5E5E5] text-xs font-semibold text-[#1B1B1B]"
                        >
                          {MULTI_PAYMENT_METHODS.map((opt) => (
                            <option key={opt.id} value={opt.id}>
                              {opt.label}
                            </option>
                          ))}
                        </select>
                      </div>

                      <div className="sm:col-span-4">
                        <div className="flex items-center justify-between mb-0.5">
                          <label className="text-[10px] font-semibold text-[#4B5563]">
                            Montant (FCFA)
                          </label>
                          {remainingBalanceDue > 0 && (
                            <button
                              type="button"
                              onClick={() => handleFillRemainingOnTender(idx)}
                              className="text-[10px] font-semibold text-[#1B1B1B] underline hover:text-[#7A5C00] bg-transparent! border-0! p-0! cursor-pointer"
                              title="Compléter automatiquement avec le solde restant"
                            >
                              Mettre le solde
                            </button>
                          )}
                        </div>
                        <NumericInput
                          min={0}
                          step={500}
                          value={row.amount}
                          onChange={(val) => handleUpdateTenderRow(idx, { amount: val })}
                          placeholder="0"
                          className="w-full px-3 py-1.5 rounded bg-[#F9FAFB] border border-[#E5E5E5] font-mono font-bold text-xs text-[#1B1B1B] text-right focus:bg-white"
                        />
                      </div>

                      <div className="sm:col-span-4">
                        <label className="block text-[10px] font-semibold text-[#4B5563] mb-0.5">
                          Référence / N° transaction (facultatif)
                        </label>
                        <input
                          type="text"
                          value={row.reference || ''}
                          onChange={(e) =>
                            handleUpdateTenderRow(idx, { reference: e.target.value })
                          }
                          placeholder="Ex: ID Wave, N° OM, Chèque..."
                          className="w-full px-2.5 py-1.5 rounded bg-[#F9FAFB] border border-[#E5E5E5] text-xs text-[#1B1B1B]"
                        />
                      </div>

                      <div className="sm:col-span-1 flex justify-end sm:pt-4">
                        {tenders.length > 1 && (
                          <button
                            type="button"
                            onClick={() => handleRemoveTenderRow(idx)}
                            className="p-1.5 rounded border border-rose-200 bg-rose-50! text-rose-700! hover:bg-rose-100! cursor-pointer"
                            title="Retirer cette ligne de règlement"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>

                {/* Synthèse du paiement multiple */}
                <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-[#E5E5E5] text-xs">
                  <div className="flex flex-wrap items-center gap-4">
                    <span>
                      Total encaissé :{' '}
                      <strong className="font-mono text-[#1B1B1B] tabular-nums">
                        {formatFCFA(totalTendered)}
                      </strong>
                    </span>
                    {remainingBalanceDue > 0 ? (
                      <span className="text-rose-700 font-semibold">
                        Reste en créance :{' '}
                        <strong className="font-mono tabular-nums">
                          {formatFCFA(remainingBalanceDue)}
                        </strong>
                      </span>
                    ) : changeToReturn > 0 ? (
                      <span className="text-emerald-700 font-semibold">
                        Monnaie à rendre :{' '}
                        <strong className="font-mono tabular-nums">
                          {formatFCFA(changeToReturn)}
                        </strong>
                      </span>
                    ) : (
                      <span className="text-emerald-700 font-semibold">
                        Solde couvert intégralement
                      </span>
                    )}
                  </div>
                </div>
              </div>
            ) : (
              <div className="space-y-3">
                <div className="flex flex-wrap sm:flex-nowrap items-end gap-3">
                  <div className="w-44 sm:w-48">
                    <label className="block text-[11px] font-semibold text-[#1B1B1B]/60 mb-1">
                      Montant reçu
                    </label>
                    {activeSingleMethod === 'CREDIT' ? (
                      <div
                        className="px-3 py-2 rounded bg-[#F9FAFB] border border-[#E5E5E5] font-mono font-bold text-sm text-rose-600 text-right"
                        title="Vente enregistrée intégralement en créance client"
                      >
                        Créance (0 F)
                      </div>
                    ) : (
                      <NumericInput
                        min={0}
                        step={500}
                        value={tenders[0]?.amount ?? 0}
                        onChange={(val) => handleUpdatePrimaryTenderAmount(val)}
                        placeholder="0"
                        className="w-full px-3.5 py-2 rounded bg-[#F9FAFB] border border-[#E5E5E5] font-mono font-bold text-sm text-[#1B1B1B] text-right focus:bg-white focus:outline-none focus:border-[#FFCD11]"
                      />
                    )}
                  </div>

                  <div className="w-44 sm:w-48">
                    <label className="block text-[11px] font-semibold text-[#1B1B1B]/60 mb-1">
                      {remainingBalanceDue > 0 ? 'Reste à payer' : 'Monnaie à rendre'}
                    </label>
                    <div
                      className={`px-3.5 py-2 rounded bg-[#F9FAFB] border border-[#E5E5E5] font-mono font-bold text-sm text-right tabular-nums ${
                        remainingBalanceDue > 0 ? 'text-rose-600' : 'text-emerald-700'
                      }`}
                    >
                      {remainingBalanceDue > 0
                        ? formatFCFA(remainingBalanceDue)
                        : formatFCFA(changeToReturn)}
                    </div>
                  </div>

                  {activeSingleMethod === 'DIRECTION' && (
                    <div className="flex-1 min-w-[220px]">
                      <label className="block text-[11px] font-semibold text-indigo-800 mb-1">
                        Précision / Réf. règlement Direction (recommandé)
                      </label>
                      <input
                        type="text"
                        value={tenders[0]?.reference || ''}
                        onChange={(e) => handleUpdateTenderRow(0, { reference: e.target.value })}
                        placeholder="Ex: Remis en main propre au Boss, Wave perso Boss..."
                        className="w-full px-3 py-2 rounded bg-indigo-50/60 border border-indigo-200 text-xs text-[#1B1B1B] focus:bg-white focus:outline-none focus:border-indigo-500"
                      />
                    </div>
                  )}
                </div>

                {activeSingleMethod === 'DIRECTION' && (
                  <div className="px-3.5 py-2.5 rounded-lg bg-indigo-50 border border-indigo-200 text-indigo-950 text-xs flex flex-wrap items-center justify-between gap-2">
                    <span>
                      <strong>Encaissement hors caisse boutique :</strong> la facture sera marquée payée sans impacter le solde espèces du tiroir-caisse.
                    </span>
                    <span className="font-semibold text-indigo-800">
                      {currentUser.role === 'ADMIN'
                        ? '✓ Auto-confirmé (Admin / Direction)'
                        : '⏳ Statut : À confirmer par la Direction'}
                    </span>
                  </div>
                )}
              </div>
            )}

            {/* Ligne inférieure : Actions finales (Enregistrer en Devis/Proforma + Valider & Facturer) */}
            <div className="flex flex-wrap items-center justify-end gap-3 pt-3 border-t border-[#E5E5E5]">
              <button
                type="button"
                disabled={cart.length === 0 || isSubmitting}
                onClick={handleSaveAsQuote}
                title="Enregistrer cette liste de pièces en Devis / Facture Proforma (sans déduire le stock) et ouvrir l’aperçu d’impression"
                className="px-4 py-2.5 rounded bg-white! hover:bg-[#F9FAFB]! disabled:opacity-50 text-[#1B1B1B]! font-semibold text-xs sm:text-sm border border-[#1B1B1B] transition-colors inline-flex items-center gap-2 cursor-pointer"
              >
                <FileText className="w-4 h-4 text-[#1B1B1B]" />
                <span>Enregistrer en Devis / Proforma</span>
              </button>

              <button
                type="button"
                disabled={cart.length === 0 || isSubmitting}
                onClick={handleValidateSale}
                title="Valider la vente et afficher la facture pour impression"
                className="px-5 py-2.5 rounded bg-[#FFCD11]! hover:bg-[#E5B700]! disabled:opacity-50 text-[#111111]! font-semibold text-xs sm:text-sm border-0! transition-colors inline-flex items-center gap-2 cursor-pointer"
              >
                <CheckCircle2 className="w-4 h-4 text-white" />
                <span>
                  {isSubmitting ? 'Validation...' : 'Valider & Facturer'}
                </span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ================================================================== */}
      {/* MODALES SECONDAIRES (LISTES EN ATTENTE, PRIX, CONFIRMATION, REÇU)  */}
      {/* ================================================================== */}
      {isSavedDraftsModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-xs">
          <div className="bg-white rounded-xl shadow-xl max-w-2xl w-full border border-slate-200 overflow-hidden">
            <div className="px-5 py-4 bg-slate-900 text-white flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <div className="p-2 bg-amber-500 text-slate-950 rounded-lg">
                  <FolderOpen className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-sm font-bold">
                    Listes de vente en attente ({savedDrafts.length})
                  </h3>
                  <p className="text-[11px] text-slate-400">
                    Ces listes n'impactent pas le stock tant qu'elles ne sont pas validées.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setIsSavedDraftsModalOpen(false);
                  setDraftToDeleteId(null);
                }}
                className="text-slate-400 hover:text-white p-1 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-5 max-h-[70vh] overflow-y-auto space-y-3">
              {savedDrafts.length === 0 ? (
                <div className="text-center py-12 text-slate-400 text-xs">
                  Aucune liste en attente enregistrée pour le moment.
                </div>
              ) : (
                savedDrafts.map((draft) => (
                  <div
                    key={draft.id}
                    className="p-3.5 rounded-xl border border-slate-200 bg-slate-50/60 hover:bg-white transition-colors space-y-2.5"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="font-mono font-bold text-xs px-2 py-0.5 rounded bg-amber-100 text-amber-900 border border-amber-300">
                            {draft.id}
                          </span>
                          <span className="font-bold text-sm text-slate-900">
                            {draft.customerDisplayName}
                          </span>
                        </div>
                        <div className="flex items-center gap-2 text-[11px] text-slate-500 mt-1">
                          <Clock className="w-3 h-3" />
                          <span>Enregistrée le {formatDateTime(draft.createdAt)}</span>
                          <span>·</span>
                          <span>
                            {draft.items.reduce((s, i) => s + i.quantity, 0)} pièce(s)
                          </span>
                        </div>
                      </div>

                      <div className="text-right">
                        <span className="block text-[10px] uppercase text-slate-400 font-bold">
                          Total à payer
                        </span>
                        <span className="font-mono font-extrabold text-sm text-emerald-700">
                          {formatFCFA(draft.netTotal)}
                        </span>
                      </div>
                    </div>

                    <div className="flex flex-wrap gap-1.5 pt-1">
                      {draft.items.map((it, idx) => {
                        const art = articles.find((a) => a.id === it.articleId);
                        return (
                          <span
                            key={`${draft.id}-item-${idx}`}
                            className="px-2 py-0.5 bg-white border border-slate-200 rounded text-[11px] font-mono text-slate-700"
                          >
                            <strong>{it.quantity}x</strong> {art?.mainReference || it.articleId}
                          </span>
                        );
                      })}
                    </div>

                    <div className="pt-2 border-t border-slate-200/80 flex items-center justify-end gap-2">
                      {draftToDeleteId === draft.id ? (
                        <div className="flex items-center gap-2 text-xs">
                          <span className="text-rose-700 font-semibold">Confirmer ?</span>
                          <button
                            type="button"
                            onClick={() => handleDeleteSavedDraft(draft.id)}
                            className="px-2.5 py-1 bg-rose-600 text-white font-bold rounded-lg hover:bg-rose-700 cursor-pointer"
                          >
                            Oui, supprimer
                          </button>
                          <button
                            type="button"
                            onClick={() => setDraftToDeleteId(null)}
                            className="px-2.5 py-1 bg-white border border-slate-300 text-slate-700 rounded-lg cursor-pointer"
                          >
                            Annuler
                          </button>
                        </div>
                      ) : (
                        <>
                          <button
                            type="button"
                            onClick={() => setDraftToDeleteId(draft.id)}
                            className="px-3 py-1.5 text-xs font-semibold text-rose-600 hover:bg-rose-50 rounded-lg inline-flex items-center gap-1 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            <span>Supprimer</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => handleRestoreDraftList(draft)}
                            className="px-3.5 py-1.5 text-xs font-bold text-slate-950 bg-amber-500 hover:bg-amber-400 rounded-lg inline-flex items-center gap-1.5 cursor-pointer"
                          >
                            <FolderOpen className="w-3.5 h-3.5" />
                            <span>Ouvrir dans la facturation</span>
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* Price Override Modal */}
      {overrideItemIndex !== null && cart[overrideItemIndex] && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-xs">
          <div className="bg-white rounded-xl shadow-xl max-w-sm w-full border border-slate-200 p-5 space-y-3">
            <h3 className="text-sm font-bold text-slate-900">
              Modifier le prix unitaire de la pièce
            </h3>
            <p className="text-xs text-slate-500">
              Pièce : {cart[overrideItemIndex].article.mainReference} (Prix catalogue :{' '}
              {formatFCFA(cart[overrideItemIndex].catalogPrice)})
            </p>

            <div>
              <label className="block text-xs font-semibold text-slate-700 uppercase mb-1">
                Nouveau prix unitaire (FCFA)
              </label>
              <NumericInput
                min={0}
                step={500}
                value={overridePriceInput}
                onChange={(val) => setOverridePriceInput(val)}
                placeholder="0"
                className="w-full px-3 py-2 text-sm font-mono font-bold border border-slate-300 rounded-lg focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 uppercase mb-1">
                Motif (facultatif)
              </label>
              <input
                type="text"
                value={overrideReasonInput}
                onChange={(e) => setOverrideReasonInput(e.target.value)}
                placeholder="Ex: Accord commercial..."
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
              />
            </div>

            <div className="pt-2 flex justify-end gap-2 text-xs">
              <button
                type="button"
                onClick={() => setOverrideItemIndex(null)}
                className="px-3 py-1.5 border border-slate-300 rounded-lg text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                Annuler
              </button>
              <button
                type="button"
                onClick={handleApplyPriceOverride}
                className="px-4 py-1.5 bg-slate-900 text-white rounded-lg font-bold cursor-pointer"
              >
                Appliquer
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Completed Sale Receipt Modal — Closing it refreshes the POS page back to State 1 */}
      <ReceiptModal
        sale={completedSale}
        initialFormat={receiptFormat}
        onClose={() => {
          setCompletedSale(null);
          resetSalePageAsNew();
        }}
      />

      {/* Post-Sale Under-Threshold Boutique Replenishment Proposal Popup */}
      {postSaleReplenishModal && (
        <div
          className="fixed inset-0 z-[60] bg-slate-900/65 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 overflow-y-auto animate-in fade-in"
          onClick={() => setPostSaleReplenishModal(null)}
        >
          <div
            className="bg-white dark:bg-slate-900 rounded-xl shadow-2xl border border-[#E0E0E0] dark:border-slate-800 max-w-2xl w-full overflow-hidden my-4 flex flex-col max-h-[88vh]"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Header */}
            <div className="px-5 py-4 bg-[#111111] text-white flex items-center justify-between gap-3 border-b-2 border-[#FFCD11] shrink-0">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-8 h-8 rounded bg-[#FFCD11] text-[#111111] flex items-center justify-center shrink-0">
                  <AlertTriangle className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <h3 className="text-sm sm:text-base font-bold text-white truncate">
                    Alerte sous-seuil boutique — Réapprovisionnement
                  </h3>
                  <p className="text-[11px] text-white/75 truncate">
                    {postSaleReplenishModal.items.length} pièce
                    {postSaleReplenishModal.items.length > 1 ? 's' : ''} sous le seuil dans{' '}
                    <strong>{postSaleReplenishModal.boutiqueWarehouseName}</strong> suite à la vente{' '}
                    <span className="font-mono">{postSaleReplenishModal.receiptNumber}</span>
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setPostSaleReplenishModal(null)}
                className="p-1 text-white/70 hover:text-white cursor-pointer shrink-0"
                aria-label="Fermer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Body */}
            <div className="p-4 sm:p-5 space-y-3 overflow-y-auto flex-1 text-xs">
              <p className="text-slate-600 dark:text-slate-300 leading-relaxed">
                Souhaitez-vous ajouter {postSaleReplenishModal.items.length > 1 ? 'ces pièces' : 'cette pièce'} à la{' '}
                <strong>liste de réapprovisionnement boutique</strong> ?
              </p>

              <div className="space-y-2.5">
                {postSaleReplenishModal.items.map((item, idx) => {
                  const hasOtherDepotStock = item.otherDepots.some((d) => d.availableQty > 0);
                  const selectedDepot = item.otherDepots.find(
                    (d) => d.warehouseId === item.sourceWarehouseId
                  );
                  const maxForSelectedDepot = selectedDepot?.availableQty || 0;

                  return (
                    <div
                      key={item.articleId}
                      className={`p-3.5 rounded-lg border transition-colors space-y-2.5 ${
                        item.selected
                          ? 'bg-[#FFFDF2] border-[#E5C130] dark:bg-slate-800 dark:border-[#FFCD11]/50'
                          : 'bg-slate-50 border-slate-200 dark:bg-slate-900 dark:border-slate-700 opacity-80'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-3">
                        <label className="flex items-start gap-2.5 cursor-pointer min-w-0 flex-1">
                          <input
                            type="checkbox"
                            checked={item.selected}
                            disabled={item.otherDepots.length === 0}
                            onChange={(e) => {
                              const checked = e.target.checked;
                              setPostSaleReplenishModal((prev) =>
                                prev
                                  ? {
                                      ...prev,
                                      items: prev.items.map((row, i) =>
                                        i === idx ? { ...row, selected: checked } : row
                                      ),
                                    }
                                  : null
                              );
                            }}
                            className="mt-0.5 rounded text-[#7A5C00] focus:ring-[#FFCD11] cursor-pointer"
                          />
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span className="font-mono font-bold text-[#111111] dark:text-white px-1.5 py-0.5 bg-[#FFF9DF] border border-[#E5C130] rounded text-[11px]">
                                {item.mainReference}
                              </span>
                              {item.brand && (
                                <span className="text-[10px] font-semibold text-slate-500">
                                  {item.brand}
                                </span>
                              )}
                              {item.alreadyQueuedQty > 0 && (
                                <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-sky-100 text-sky-800">
                                  Déjà en liste ({item.alreadyQueuedQty})
                                </span>
                              )}
                            </div>
                            <div className="font-semibold text-slate-800 dark:text-slate-100 mt-0.5 leading-snug">
                              {item.designation}
                            </div>
                          </div>
                        </label>

                        {/* Boutique stock vs norm badge */}
                        <div className="text-right shrink-0">
                          <div
                            className={`font-mono font-extrabold text-xs px-2 py-0.5 rounded ${
                              item.postSaleBoutiqueStock === 0
                                ? 'bg-rose-100 text-rose-800'
                                : 'bg-amber-100 text-amber-900'
                            }`}
                          >
                            Stock : {item.postSaleBoutiqueStock} / Seuil : {item.boutiqueNorm}
                          </div>
                          <div className="text-[10px] text-slate-500 mt-0.5">
                            Manque : <strong className="font-mono">{item.missingQty}</strong> {item.unit}
                          </div>
                        </div>
                      </div>

                      {/* Source depot & quantity controls */}
                      {item.otherDepots.length > 0 ? (
                        <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end pt-2 border-t border-slate-200/70 dark:border-slate-700">
                          <div className="sm:col-span-7">
                            <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">
                              Dépôt source pour le transfert
                            </label>
                            <select
                              value={item.sourceWarehouseId}
                              onChange={(e) => {
                                const nextWhId = e.target.value;
                                const depotObj = item.otherDepots.find(
                                  (d) => d.warehouseId === nextWhId
                                );
                                const nextQty =
                                  depotObj && depotObj.availableQty > 0
                                    ? Math.max(1, Math.min(item.missingQty, depotObj.availableQty))
                                    : item.quantity;
                                setPostSaleReplenishModal((prev) =>
                                  prev
                                    ? {
                                        ...prev,
                                        items: prev.items.map((row, i) =>
                                          i === idx
                                            ? { ...row, sourceWarehouseId: nextWhId, quantity: nextQty }
                                            : row
                                        ),
                                      }
                                    : null
                                );
                              }}
                              className="w-full px-2.5 py-1.5 text-xs font-medium border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-800 focus:outline-none focus:border-[#FFCD11]"
                            >
                              {item.otherDepots.map((d) => (
                                <option key={d.warehouseId} value={d.warehouseId}>
                                  {d.warehouseName} — Dispo : {d.availableQty} {item.unit}
                                </option>
                              ))}
                            </select>
                          </div>

                          <div className="sm:col-span-5 flex items-end gap-2">
                            <div className="flex-1">
                              <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">
                                Qté à réapprovisionner
                              </label>
                              <NumericInput
                                min={1}
                                max={maxForSelectedDepot > 0 ? maxForSelectedDepot : 9999}
                                value={item.quantity}
                                onChange={(val) => {
                                  const clamped = Math.max(1, Math.floor(val || 1));
                                  setPostSaleReplenishModal((prev) =>
                                    prev
                                      ? {
                                          ...prev,
                                          items: prev.items.map((row, i) =>
                                            i === idx ? { ...row, quantity: clamped } : row
                                          ),
                                        }
                                      : null
                                  );
                                }}
                                className="w-full px-2.5 py-1.5 text-center font-mono font-bold text-xs border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-800 focus:outline-none focus:border-[#FFCD11]"
                              />
                            </div>
                            {!hasOtherDepotStock && onOpenPurchaseOrder && (
                              <button
                                type="button"
                                onClick={() => {
                                  setPostSaleReplenishModal(null);
                                  setCompletedSale(null);
                                  onOpenPurchaseOrder(item.articleId, item.brand || undefined);
                                }}
                                className="px-2.5 py-1.5 text-[11px] font-bold bg-slate-900 hover:bg-slate-800 text-white rounded cursor-pointer whitespace-nowrap"
                                title="Aucun stock dans les autres dépôts : préparer une commande fournisseur"
                              >
                                Commander
                              </button>
                            )}
                          </div>

                          {!hasOtherDepotStock && (
                            <div className="sm:col-span-12 text-[10px] text-rose-700 font-medium">
                              Aucun stock disponible dans les autres dépôts — vous pouvez tout de même l&apos;ajouter à la liste ou lancer une commande fournisseur.
                            </div>
                          )}
                        </div>
                      ) : (
                        <div className="pt-2 border-t border-slate-200/70 flex items-center justify-between gap-2 text-[11px] text-slate-500">
                          <span>Aucun autre dépôt configuré pour un transfert interne.</span>
                          {onOpenPurchaseOrder && (
                            <button
                              type="button"
                              onClick={() => {
                                setPostSaleReplenishModal(null);
                                setCompletedSale(null);
                                onOpenPurchaseOrder(item.articleId, item.brand || undefined);
                              }}
                              className="px-2.5 py-1 text-[11px] font-bold bg-slate-900 hover:bg-slate-800 text-white rounded cursor-pointer"
                            >
                              Commander fournisseur
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Footer */}
            {(() => {
              const selectedCount = postSaleReplenishModal.items.filter(
                (it) => it.selected && it.sourceWarehouseId && it.quantity > 0
              ).length;
              return (
                <div className="px-5 py-3.5 bg-slate-50 dark:bg-slate-800/80 border-t border-slate-200 dark:border-slate-700 flex flex-wrap items-center justify-between gap-2 shrink-0 text-xs">
                  <button
                    type="button"
                    onClick={() => setPostSaleReplenishModal(null)}
                    className="px-4 py-2 text-slate-700 dark:text-slate-300 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg hover:bg-slate-100 font-semibold cursor-pointer"
                  >
                    Ignorer / Plus tard
                  </button>
                  <button
                    type="button"
                    disabled={selectedCount === 0}
                    onClick={handleConfirmPostSaleReplenish}
                    className="px-4 py-2 bg-[#FFCD11] hover:bg-[#E5B700] disabled:opacity-50 disabled:cursor-not-allowed text-[#111111] font-bold rounded-lg shadow-xs cursor-pointer inline-flex items-center gap-1.5"
                  >
                    <ArrowLeftRight className="w-3.5 h-3.5" />
                    <span>
                      Ajouter à la liste de réapprovisionnement
                      {selectedCount > 0 ? ` (${selectedCount})` : ''}
                    </span>
                  </button>
                </div>
              );
            })()}
          </div>
        </div>
      )}

      {/* Saved Quote / Proforma Print Modal directly from POS */}
      <QuotePrintModal
        quote={createdQuoteForPrint}
        onClose={() => {
          setCreatedQuoteForPrint(null);
        }}
      />

      {/* Product Image Lightbox Modal */}
      {imagePreviewUrl && (
        <div
          className="fixed inset-0 z-50 bg-black/80 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setImagePreviewUrl(null)}
        >
          <div
            className="bg-white dark:bg-slate-900 rounded-2xl max-w-lg w-full overflow-hidden shadow-2xl border border-slate-200 p-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
              <div className="min-w-0 pr-2">
                <span className="font-mono font-extrabold text-sm text-amber-900 bg-amber-100 px-2.5 py-0.5 rounded border border-amber-300">
                  {imagePreviewUrl.ref}
                </span>
                <h3 className="text-sm font-bold text-slate-900 dark:text-white mt-1.5 truncate">
                  {imagePreviewUrl.title}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setImagePreviewUrl(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-4 flex items-center justify-center bg-slate-50 rounded-xl my-3 border border-slate-100">
              <img
                src={imagePreviewUrl.url}
                alt={imagePreviewUrl.title}
                className="max-h-[380px] max-w-full object-contain rounded-lg"
              />
            </div>
          </div>
        </div>
      )}

      {/* Modal d'approbation Administrateur pour Antidater une vente */}
      {isAdminApprovalModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-xs">
          <div className="bg-white rounded-2xl max-w-sm w-full p-5 shadow-xl border border-slate-200 space-y-4">
            <div className="flex items-center justify-between pb-2 border-b border-slate-100">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-lg bg-amber-100 text-amber-800 flex items-center justify-center">
                  <LockIcon className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-slate-900">Approbation Administrateur</h3>
                  <p className="text-[11px] text-slate-500">
                    Autorisation requise pour antidater une vente
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsAdminApprovalModalOpen(false)}
                className="p-1 text-slate-400 hover:text-slate-700 rounded-lg cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {adminApprovalError && (
              <div className="p-2.5 bg-rose-50 border border-rose-200 text-rose-700 text-xs rounded-lg">
                {adminApprovalError}
              </div>
            )}

            <form onSubmit={handleAdminApprovalSubmit} className="space-y-3.5 text-xs">
              <div>
                <label className="block text-[11px] font-bold text-slate-700 uppercase mb-1">
                  Administrateur Référent
                </label>
                <select
                  value={selectedAdminId}
                  onChange={(e) => setSelectedAdminId(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white text-slate-900 font-semibold"
                >
                  {adminUsers.map((adm) => (
                    <option key={adm.id} value={adm.id}>
                      {adm.name} ({adm.role})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-700 uppercase mb-1">
                  Code PIN Administrateur
                </label>
                <input
                  type="password"
                  maxLength={8}
                  autoFocus
                  required
                  value={adminPinInput}
                  onChange={(e) => setAdminPinInput(e.target.value)}
                  placeholder="Code PIN..."
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg text-center font-mono text-base font-bold tracking-widest"
                />
              </div>

              <div className="pt-2 flex items-center justify-end gap-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setIsAdminApprovalModalOpen(false)}
                  className="px-3 py-1.5 rounded-lg text-slate-600 hover:bg-slate-100 font-semibold cursor-pointer"
                >
                  Annuler
                </button>
                <button
                  type="submit"
                  className="px-4 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold cursor-pointer inline-flex items-center gap-1.5"
                >
                  <ShieldCheck className="w-3.5 h-3.5" />
                  <span>Autoriser</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal de Confirmation de Validation de Vente */}
      {isConfirmSaleModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-xs">
          <div className="bg-white dark:bg-slate-900 rounded-2xl max-w-md w-full p-5 shadow-2xl border border-slate-200 space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-emerald-600 text-white flex items-center justify-center shrink-0">
                  <CheckCircle2 className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                    Confirmer la validation de la vente
                  </h3>
                  <p className="text-[11px] text-slate-500">
                    La facture sera affichée immédiatement et la page sera remise à neuf
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsConfirmSaleModalOpen(false)}
                className="p-1 text-slate-400 hover:text-slate-700 rounded-lg cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-2 text-xs">
              <div className="flex justify-between items-center">
                <span className="text-slate-500">Client :</span>
                <span className="font-bold text-slate-900">
                  {customerType === 'REGISTERED' && selectedCustObj
                    ? selectedCustObj.name
                    : walkInName.trim() || 'Client Comptoir'}
                </span>
              </div>
              <div className="flex justify-between items-center">
                <span className="text-slate-500">Date :</span>
                <span className="font-mono font-semibold text-slate-800">
                  {formatDate(saleDate)}
                </span>
              </div>
              <div className="flex justify-between items-center">
                <span className="text-slate-500">Articles :</span>
                <span className="font-mono font-bold text-slate-900">
                  {totalCartUnits} pièce(s)
                </span>
              </div>

              <div className="pt-2 border-t border-slate-200 space-y-1.5">
                <div className="flex justify-between items-center text-sm font-black text-slate-900">
                  <span>Total à Payer :</span>
                  <span className="font-mono text-amber-600">{formatFCFA(netTotal)}</span>
                </div>
                {tenders.filter((t) => t.method !== 'CREDIT' && t.amount > 0).length > 0 && (
                  <div className="py-1.5 px-2.5 rounded bg-white border border-slate-200 space-y-1">
                    <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 block">
                      {tenders.filter((t) => t.method !== 'CREDIT' && t.amount > 0).length > 1
                        ? 'Détail des règlements (Paiement multiple)'
                        : 'Mode de règlement'}
                    </span>
                    {tenders
                      .filter((t) => t.method !== 'CREDIT' && t.amount > 0)
                      .map((t, idx) => (
                        <div
                          key={`confirm-t-${idx}`}
                          className="flex justify-between items-center text-xs text-slate-800"
                        >
                          <span>
                            {formatPaymentMethodLabel(t.method)}
                            {t.reference ? ` (${t.reference})` : ''}
                          </span>
                          <span className="font-mono font-bold">{formatFCFA(t.amount)}</span>
                        </div>
                      ))}
                  </div>
                )}
                <div className="flex justify-between items-center">
                  <span className="text-slate-500">Montant encaissé :</span>
                  <span className="font-mono font-bold text-emerald-700">
                    {formatFCFA(Math.min(totalTendered, netTotal))}
                  </span>
                </div>
                {remainingBalanceDue > 0 && (
                  <div className="flex justify-between items-center text-rose-600 font-bold">
                    <span>Reste dû (Créance) :</span>
                    <span className="font-mono">{formatFCFA(remainingBalanceDue)}</span>
                  </div>
                )}
                {changeToReturn > 0 && (
                  <div className="flex justify-between items-center text-emerald-700 font-bold">
                    <span>Monnaie à rendre :</span>
                    <span className="font-mono">{formatFCFA(changeToReturn)}</span>
                  </div>
                )}
              </div>
            </div>

            <div className="pt-2 flex items-center justify-end gap-2.5">
              <button
                type="button"
                onClick={() => setIsConfirmSaleModalOpen(false)}
                className="px-4 py-2 rounded-xl border border-slate-300 text-slate-700 hover:bg-slate-100 text-xs font-bold cursor-pointer"
              >
                Retour
              </button>
              <button
                type="button"
                onClick={executeConfirmedSale}
                disabled={isSubmitting}
                className="px-5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold shadow-md transition-colors inline-flex items-center gap-1.5 cursor-pointer"
              >
                <CheckCircle2 className="w-4 h-4" />
                <span>Confirmer & Afficher la Facture</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal Détails Article */}
      {detailArticle && (
        <ArticleDetailModal
          article={detailArticle}
          onClose={() => setDetailArticle(null)}
          onOpenStockIn={(articleId) => {
            setDetailArticle(null);
            if (onOpenStockIn) onOpenStockIn(articleId);
          }}
          onOpenStockOut={(articleId) => {
            setDetailArticle(null);
            if (onOpenStockOut) onOpenStockOut(articleId);
          }}
          onEditArticle={(art) => {
            setDetailArticle(null);
            setEditingArticle(art);
          }}
          onQuickEditStock={(art, brand) => {
            setDetailArticle(null);
            setQuickEditTarget({
              article: art,
              brand,
              warehouseId: selectedWarehouseId,
            });
          }}
          onOpenPurchaseOrder={
            onOpenPurchaseOrder
              ? (articleId, brand) => {
                  setDetailArticle(null);
                  onOpenPurchaseOrder(articleId, brand);
                }
              : undefined
          }
          onNavigateToPurchaseOrder={
            onNavigateToPurchaseOrder
              ? (orderId) => {
                  setDetailArticle(null);
                  onNavigateToPurchaseOrder(orderId);
                }
              : undefined
          }
        />
      )}

      {editingArticle && (
        <ArticleFormModal
          isOpen={true}
          articleToEdit={editingArticle}
          onClose={() => setEditingArticle(null)}
          onSubmit={(data, options) => {
            const res = updateArticle(editingArticle.id, data, options);
            if (res.success) {
              setEditingArticle(null);
              const syncSuffix =
                res.reciprocalUpdatedCount && res.reciprocalUpdatedCount > 0
                  ? ` · ${res.reciprocalUpdatedCount} équiv. synchronisée${res.reciprocalUpdatedCount > 1 ? 's' : ''}`
                  : '';
              setSuccessBanner(`Fiche "${data.mainReference}" mise à jour${syncSuffix}.`);
            }
            return res;
          }}
        />
      )}

      {quickEditTarget && (
        <QuickStockEditModal
          article={quickEditTarget.article}
          initialBrand={quickEditTarget.brand}
          warehouseId={quickEditTarget.warehouseId || selectedWarehouseId}
          onClose={() => setQuickEditTarget(null)}
          onSaved={(msg) => {
            setQuickEditTarget(null);
            setSuccessBanner(msg);
          }}
        />
      )}

      {/* Modal saisie rapide du prix à la volée (pièce à 0 FCFA) */}
      {pendingZeroPriceItem && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs">
          <div className="bg-white dark:bg-[#1E1E1E] border border-[#111111] dark:border-[#444444] shadow-2xl max-w-md w-full overflow-hidden">
            <div className="px-5 py-3.5 bg-[#111111] text-white flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <div className="w-2 h-5 bg-[#FFCD11]" />
                <h3 className="text-sm font-bold">Définir le prix de la pièce</h3>
              </div>
              <button
                type="button"
                onClick={() => setPendingZeroPriceItem(null)}
                className="p-1 text-slate-300 hover:text-white cursor-pointer"
                aria-label="Fermer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleConfirmZeroPriceModal} className="p-5 space-y-4">
              <div className="p-3 bg-[#FFF9DF] dark:bg-[#FFCD11]/10 border border-[#FFCD11] space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-sm font-bold text-[#111111] dark:text-white">
                    {pendingZeroPriceItem.article.mainReference}
                  </span>
                  {pendingZeroPriceItem.chosenBrand && (
                    <span className="px-1.5 py-0.5 text-[10px] font-bold uppercase bg-white dark:bg-[#262626] text-[#111111] dark:text-slate-200 border border-[#CCCCCC] dark:border-[#444444]">
                      {pendingZeroPriceItem.chosenBrand}
                    </span>
                  )}
                </div>
                <p className="font-cormorant text-base font-semibold text-[#333333] dark:text-slate-200 leading-snug">
                  {pendingZeroPriceItem.article.designation}
                </p>
                {(pendingZeroPriceItem.article.description || pendingZeroPriceItem.article.notes) && (
                  <p className="text-xs text-[#595959] dark:text-slate-300 leading-snug">
                    {pendingZeroPriceItem.article.description || pendingZeroPriceItem.article.notes}
                  </p>
                )}
                <p className="text-[11px] text-[#7A5C00] dark:text-[#FFCD11]">
                  Cette pièce n’a pas encore de prix de vente enregistré.
                </p>
              </div>

              {quickPriceError && (
                <div className="p-2.5 bg-rose-50 dark:bg-rose-950/40 border border-rose-300 text-rose-800 dark:text-rose-200 text-xs font-medium flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span>{quickPriceError}</span>
                </div>
              )}

              <div>
                <label className="block text-xs font-bold uppercase tracking-wider text-[#595959] dark:text-slate-300 mb-1.5">
                  Prix de vente unitaire (FCFA) *
                </label>
                <NumericInput
                  autoFocus
                  value={quickSalePriceInput}
                  onChange={(val) => {
                    setQuickSalePriceInput(val);
                    if (quickPriceError) setQuickPriceError('');
                  }}
                  min={0}
                  placeholder="Ex: 15000"
                  className="w-full px-3 py-2.5 font-mono text-base font-bold bg-white dark:bg-[#262626] text-[#111111] dark:text-white border-2 border-[#111111] dark:border-[#FFCD11] focus:outline-none"
                />
              </div>

              {currentPermissions.canViewPurchasePrices && (
                <div>
                  <label className="block text-xs font-bold uppercase tracking-wider text-[#595959] dark:text-slate-300 mb-1.5">
                    Prix d’achat unitaire (AED) — optionnel
                  </label>
                  <NumericInput
                    value={quickPurchasePriceInput}
                    onChange={setQuickPurchasePriceInput}
                    min={0}
                    placeholder="Si connu..."
                    className="w-full px-3 py-2 font-mono text-sm font-semibold bg-white dark:bg-[#262626] text-[#111111] dark:text-white border border-[#CCCCCC] dark:border-[#444444] focus:outline-none focus:border-[#111111]"
                  />
                </div>
              )}

              {(currentPermissions.canManageCatalog || currentPermissions.canOverridePrice) && (
                <label className="flex items-start gap-2.5 p-3 bg-[#F8F8F8] dark:bg-[#262626] border border-[#E0E0E0] dark:border-[#333333] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={saveQuickPriceToCatalog}
                    onChange={(e) => setSaveQuickPriceToCatalog(e.target.checked)}
                    className="mt-0.5 accent-[#111111]"
                  />
                  <span className="text-xs text-[#111111] dark:text-slate-200 leading-snug">
                    <strong>Enregistrer ce prix dans le catalogue</strong>
                    <span className="block text-[11px] text-[#595959] dark:text-slate-400">
                      Il sera mémorisé automatiquement pour toutes les prochaines ventes.
                    </span>
                  </span>
                </label>
              )}

              <div className="pt-2 flex items-center justify-end gap-2 border-t border-[#E0E0E0] dark:border-[#333333]">
                <button
                  type="button"
                  onClick={() => setPendingZeroPriceItem(null)}
                  className="px-4 py-2 text-xs font-bold text-[#595959] dark:text-slate-300 bg-white dark:bg-[#262626] border border-[#CCCCCC] dark:border-[#444444] cursor-pointer"
                >
                  Annuler
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 text-xs font-bold bg-[#FFCD11] hover:bg-[#E5B700] text-[#111111] border border-[#111111] cursor-pointer"
                >
                  Valider et ajouter au panier
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal sélection obligatoire d'emplacement / conditionnement (ex: Sachet vs Paquet) */}
      {pendingSlotSelection && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs"
          onClick={() => setPendingSlotSelection(null)}
        >
          <div
            className="bg-white dark:bg-[#1E1E1E] border border-[#111111] dark:border-[#444444] shadow-2xl max-w-lg w-full overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-3.5 bg-[#111111] text-white flex items-center justify-between border-b-2 border-[#FFCD11]">
              <div className="flex items-center gap-2.5">
                <MapPin className="w-4 h-4 text-[#FFCD11] shrink-0" />
                <h3 className="text-sm font-bold">
                  Choisir l’emplacement de prélèvement
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setPendingSlotSelection(null)}
                className="p-1 text-slate-300 hover:text-white cursor-pointer"
                aria-label="Fermer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4">
              <div className="p-3 bg-[#FFF9DF] dark:bg-[#FFCD11]/10 border border-[#E5C130] space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-sm font-bold text-[#111111] dark:text-white">
                    {pendingSlotSelection.article.mainReference}
                  </span>
                  <span className="font-mono text-[11px] font-semibold text-[#7A5C00] dark:text-[#FFCD11]">
                    {pendingSlotSelection.chosenBrand || 'Sans marque'} · {pendingSlotSelection.chosenWhName}
                  </span>
                </div>
                <p className="text-xs font-semibold text-[#333333] dark:text-slate-200 leading-snug">
                  {pendingSlotSelection.article.designation}
                </p>
                {(pendingSlotSelection.article.description || pendingSlotSelection.article.notes) && (
                  <p className="text-[11px] text-[#595959] dark:text-slate-300 leading-snug">
                    {pendingSlotSelection.article.description || pendingSlotSelection.article.notes}
                  </p>
                )}
                <p className="text-[11px] text-[#595959] dark:text-slate-300">
                  Cette pièce est stockée dans plusieurs emplacements. Sélectionnez manuellement celui à déduire :
                </p>
              </div>

              <div className="divide-y divide-[#E0E0E0] dark:divide-[#333333] border border-[#E0E0E0] dark:border-[#333333] max-h-72 overflow-y-auto">
                {pendingSlotSelection.slots.map((slot) => {
                  const cleanId = isVirtualLegacySlotId(slot.id) ? undefined : slot.id;
                  const inCartQty = getCartQtyForSlot(
                    pendingSlotSelection.article.id,
                    pendingSlotSelection.chosenWhId,
                    pendingSlotSelection.chosenBrand,
                    cleanId,
                    pendingSlotSelection.targetCartIndex
                  );
                  const remainingQty = Math.max(0, slot.quantity - inCartQty);
                  const isDisabled = !isStockFrozen && remainingQty <= 0;

                  return (
                    <button
                      key={slot.id}
                      type="button"
                      disabled={isDisabled}
                      onClick={() => handleConfirmSlotSelection(slot)}
                      className={`w-full px-4 py-3 text-left flex items-center justify-between gap-3 transition-colors ${
                        isDisabled
                          ? 'bg-slate-50 dark:bg-[#222222] text-slate-400 cursor-not-allowed opacity-60'
                          : 'bg-white dark:bg-[#1E1E1E] hover:bg-[#FFF9DF] dark:hover:bg-[#FFCD11]/15 cursor-pointer'
                      }`}
                    >
                      <div className="min-w-0 space-y-0.5">
                        <div className="flex items-center gap-2 flex-wrap">
                          {slot.packaging && (
                            <span className="text-xs font-bold uppercase tracking-wide text-[#111111] dark:text-white">
                              {slot.packaging}
                            </span>
                          )}
                          {slot.packaging && (
                            <span className="text-slate-400 text-xs">·</span>
                          )}
                          <span className="font-mono text-xs font-semibold text-[#7A5C00] dark:text-[#FFCD11]">
                            {stripWarehousePrefix(
                              slot.location,
                              warehouses,
                              pendingSlotSelection.chosenWhName
                            ) || slot.location || 'Non renseigné'}
                          </span>
                        </div>
                        {inCartQty > 0 && (
                          <div className="text-[11px] font-mono text-slate-500">
                            Déjà dans le panier : {inCartQty} {pendingSlotSelection.article.unit}
                          </div>
                        )}
                      </div>

                      <div className="text-right shrink-0">
                        <div
                          className={`font-mono font-bold text-sm tabular-nums ${
                            isDisabled
                              ? 'text-rose-600'
                              : remainingQty <= pendingSlotSelection.article.minStockThreshold
                              ? 'text-amber-700 dark:text-amber-400'
                              : 'text-emerald-700 dark:text-emerald-400'
                          }`}
                        >
                          {remainingQty}{' '}
                          <span className="text-[11px] font-normal">
                            {pendingSlotSelection.article.unit}
                          </span>
                        </div>
                        <div className="text-[10px] uppercase tracking-wider font-semibold text-slate-500">
                          {isDisabled ? 'Épuisé' : 'Sélectionner'}
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>

              <div className="flex items-center justify-end pt-1">
                <button
                  type="button"
                  onClick={() => setPendingSlotSelection(null)}
                  className="px-4 py-2 text-xs font-bold text-[#595959] dark:text-slate-300 bg-white dark:bg-[#262626] border border-[#CCCCCC] dark:border-[#444444] cursor-pointer"
                >
                  Annuler
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
