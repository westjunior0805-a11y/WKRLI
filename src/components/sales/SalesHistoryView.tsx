import React, { useState, useMemo, useDeferredValue } from 'react';
import { useStock } from '../../context/StockContext';
import { Sale, PaymentMethod } from '../../types';
import { formatFCFA, formatDateTime, exportToCSV } from '../../utils/formatters';
import { downloadElementAsPdf, printElementById } from '../../utils/pdfExporter';
import { getCompanyDisplayName } from '../../utils/companyDisplay';
import { fuzzyMatch } from '../../utils/fuzzySearch';
import {
  Search,
  Download,
  Printer,
  Ban,
  Eye,
  CheckCircle2,
  AlertTriangle,
  AlertCircle,
  RotateCcw,
  Building2,
  Calendar,
  X,
  FileCheck,
  Edit2,
  Undo2,
  Snowflake,
  Check,
  Trash2,
  ArrowUpDown,
  ArrowUp,
  ArrowDown,
  Plus,
  Minus,
  Package,
} from 'lucide-react';
import { NumericInput } from '../common/NumericInput';
import { SaleReturn } from '../../types';
import {
  getSaleReturnBreakdown,
  getNetSaleAmount,
  getSaleItemReturnRefund,
  getEffectiveSaleItems,
  computeEffectiveSaleCreditMap,
  getEffectiveSaleCreditInfo,
} from '../../utils/customerAccount';
import {
  getArticleBrandOffers,
  cleanBrandName,
} from '../../utils/articleHelpers';
import { ReceiptModal } from './ReceiptModal';
import { DeliveryNotePrintModal } from './DeliveryNotePrintModal';
import { TablePagination, usePagination } from '../common/TablePagination';
import { RowActionsMenu } from '../common/RowActionsMenu';
import { SearchField } from '../common/SearchField';

type SaleSortField =
  | 'receiptNumber'
  | 'date'
  | 'warehouseName'
  | 'customerName'
  | 'itemsCount'
  | 'totalAmount'
  | 'totalPaid'
  | 'remainingDue'
  | 'paymentStatus';

export const SalesHistoryView: React.FC = () => {
  const {
    sales,
    payments,
    articles,
    warehouses,
    customers,
    companyInfo,
    cancelOrRefundSale,
    deleteSale,
    updateSale,
    confirmDirectionPayment,
    processSaleReturn,
    getStockForArticleAndWarehouse,
    getTotalStockForArticle,
    currentUser,
  } = useStock();
  const [saleToDelete, setSaleToDelete] = useState<Sale | null>(null);
  const [deleteSaleError, setDeleteSaleError] = useState<string | null>(null);

  const [searchQuery, setSearchQuery] = useState('');
  const deferredSearchQuery = useDeferredValue(searchQuery);
  const [selectedWarehouseFilter, setSelectedWarehouseFilter] = useState('ALL');
  const [selectedPaymentStatus, setSelectedPaymentStatus] = useState('ALL');
  const [selectedCustomerFilter, setSelectedCustomerFilter] = useState('ALL');
  const [sortField, setSortField] = useState<SaleSortField>('date');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const [activeReceiptSale, setActiveReceiptSale] = useState<Sale | null>(null);
  const [activeDeliveryNoteSale, setActiveDeliveryNoteSale] = useState<Sale | null>(null);

  // Edit Sale modal state (Admin — full edition of all entries)
  interface EditableSaleLine {
    rowKey: string;
    articleId: string;
    mainReference: string;
    designation: string;
    unit: string;
    brand: string;
    quantity: number;
    unitPrice: number;
    unitCost: number;
    catalogUnitPrice: number;
    discountAmount: number;
    sourceWarehouseId: string;
    sourceLocationSlotId?: string;
    sourceLocation?: string;
    sourcePackaging?: string;
  }
  const [saleToEdit, setSaleToEdit] = useState<Sale | null>(null);
  const [editDate, setEditDate] = useState('');
  const [editWarehouseId, setEditWarehouseId] = useState('');
  const [editCustomerId, setEditCustomerId] = useState('');
  const [editCustomerName, setEditCustomerName] = useState('');
  const [editCustomerPhone, setEditCustomerPhone] = useState('');
  const [editItems, setEditItems] = useState<EditableSaleLine[]>([]);
  const [editExtraDiscount, setEditExtraDiscount] = useState<number>(0);
  const [editTotalPaid, setEditTotalPaid] = useState<number>(0);
  const [editPaymentMethod, setEditPaymentMethod] = useState<PaymentMethod>('ESPECES');
  const [editNotes, setEditNotes] = useState('');
  const [editArticleSearch, setEditArticleSearch] = useState('');
  const [editError, setEditError] = useState('');

  // Sale Return modal state
  const [saleForReturn, setSaleForReturn] = useState<Sale | null>(null);
  const [returnItemSelections, setReturnItemSelections] = useState<
    Record<
      string,
      {
        selected: boolean;
        quantity: number;
        reason: 'DEFECTIVE' | 'WRONG_ITEM' | 'CUSTOMER_RETRACTION' | 'OTHER';
        detail: string;
      }
    >
  >({});
  const [returnMethod, setReturnMethod] = useState<
    'ESPECES' | 'WAVE' | 'ORANGE_MONEY' | 'AVOIR_CLIENT' | 'RETOUR_STOCK_SEUL'
  >('ESPECES');
  const [returnWarehouseId, setReturnWarehouseId] = useState('');
  const [returnNotes, setReturnNotes] = useState('');
  const [returnError, setReturnError] = useState('');
  const [completedReturnRecord, setCompletedReturnRecord] = useState<SaleReturn | null>(null);

  // Cancellation modal state
  const [saleToCancel, setSaleToCancel] = useState<Sale | null>(null);
  const [cancelReason, setCancelReason] = useState('');
  const [refundCash, setRefundCash] = useState(true);
  const [cancelError, setCancelError] = useState('');

  const toggleSort = (field: SaleSortField) => {
    if (sortField === field) {
      setSortDir((prev) => (prev === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortField(field);
      setSortDir(field === 'date' || field === 'totalAmount' || field === 'totalPaid' || field === 'remainingDue' ? 'desc' : 'asc');
    }
  };

  const renderSortIcon = (field: SaleSortField) => {
    if (sortField !== field) {
      return <ArrowUpDown className="w-3 h-3 text-slate-400 inline ml-1" />;
    }
    return sortDir === 'asc' ? (
      <ArrowUp className="w-3 h-3 text-amber-600 inline ml-1" />
    ) : (
      <ArrowDown className="w-3 h-3 text-amber-600 inline ml-1" />
    );
  };

  // Credit map reflecting net amount after returns + FIFO allocation of standalone customer payments
  const saleCreditMap = useMemo(
    () => computeEffectiveSaleCreditMap(customers, sales, payments),
    [customers, sales, payments]
  );

  // Filter & Sort logic with Deferred Fuzzy Search
  const filteredSales = useMemo(() => {
    const filtered = sales.filter((s) => {
      if (selectedWarehouseFilter !== 'ALL' && s.warehouseId !== selectedWarehouseFilter) return false;
      if (selectedPaymentStatus !== 'ALL') {
        const effStatus =
          s.status === 'CANCELLED' || s.status === 'REFUNDED'
            ? s.paymentStatus
            : getEffectiveSaleCreditInfo(s, saleCreditMap).effectivePaymentStatus;
        if (effStatus !== selectedPaymentStatus) return false;
      }
      if (selectedCustomerFilter !== 'ALL' && s.customerId !== selectedCustomerFilter) return false;

      if (deferredSearchQuery.trim()) {
        const fields = [
          s.id,
          s.receiptNumber,
          s.customerName,
          s.customerPhone,
          s.userName,
          s.notes,
          ...s.items.map((it) => {
            const art = articles.find((a) => a.id === it.articleId);
            return `${it.mainReference} ${it.designation} ${art?.description || ''} ${art?.notes || ''} ${it.brand}`;
          }),
        ];
        if (!fuzzyMatch(deferredSearchQuery, fields)) return false;
      }

      return true;
    });

    return [...filtered].sort((a, b) => {
      let cmp = 0;
      const creditA = getEffectiveSaleCreditInfo(a, saleCreditMap);
      const creditB = getEffectiveSaleCreditInfo(b, saleCreditMap);
      switch (sortField) {
        case 'receiptNumber':
          cmp = (a.receiptNumber || a.id).localeCompare(b.receiptNumber || b.id, 'fr', { numeric: true });
          break;
        case 'date':
          cmp = new Date(a.date).getTime() - new Date(b.date).getTime();
          break;
        case 'warehouseName':
          cmp = (a.warehouseName || '').localeCompare(b.warehouseName || '', 'fr');
          break;
        case 'customerName':
          cmp = (a.customerName || '').localeCompare(b.customerName || '', 'fr');
          break;
        case 'itemsCount': {
          const qtyA = getEffectiveSaleItems(a).totalActiveQty;
          const qtyB = getEffectiveSaleItems(b).totalActiveQty;
          cmp = qtyA - qtyB;
          break;
        }
        case 'totalAmount':
          cmp = creditA.netSaleAmount - creditB.netSaleAmount;
          break;
        case 'totalPaid':
          cmp = creditA.effectivePaid - creditB.effectivePaid;
          break;
        case 'remainingDue':
          cmp = creditA.effectiveRemainingDue - creditB.effectiveRemainingDue;
          break;
        case 'paymentStatus':
          cmp = creditA.effectivePaymentStatus.localeCompare(creditB.effectivePaymentStatus, 'fr');
          break;
      }
      return sortDir === 'asc' ? cmp : -cmp;
    });
  }, [sales, saleCreditMap, selectedWarehouseFilter, selectedPaymentStatus, selectedCustomerFilter, deferredSearchQuery, sortField, sortDir]);

  const {
    currentPage,
    setCurrentPage,
    pageSize,
    setPageSize,
    paginatedItems: paginatedSales,
  } = usePagination(filteredSales, 15);

  const handleExportCSV = () => {
    const headers = [
      'N° Vente',
      'N° Reçu',
      'Date & Heure',
      'Magasin',
      'Client',
      'Vendeur',
      'Sous-Total (FCFA)',
      'Remise (FCFA)',
      'Montant Net (FCFA)',
      'Montant Encaissé (FCFA)',
      'Solde Restant Dû (FCFA)',
      'Statut Paiement',
      'Statut Vente',
      'Articles (Qté x Réf)',
      'Observations',
    ];

    const rows = filteredSales.map((s) => {
      const creditInfo = getEffectiveSaleCreditInfo(s, saleCreditMap);
      const effective = getEffectiveSaleItems(s);
      const activeDiscount = Math.max(0, effective.activeSubtotal - creditInfo.netSaleAmount);
      return [
        s.id,
        s.receiptNumber,
        formatDateTime(s.date),
        s.warehouseName,
        s.customerName,
        s.userName,
        effective.activeSubtotal,
        activeDiscount,
        creditInfo.netSaleAmount,
        creditInfo.effectivePaid,
        creditInfo.effectiveRemainingDue,
        creditInfo.effectivePaymentStatus,
        s.status,
        effective.activeItems.length > 0
          ? effective.activeItems.map((i) => `${i.quantity}x ${i.mainReference}`).join(' | ')
          : effective.totalReturnedQty > 0
          ? 'Pièces retournées'
          : '',
        s.notes || '',
      ];
    });

    exportToCSV(`historique_ventes_${new Date().toISOString().slice(0, 10)}`, headers, rows);
  };

  const handleExecuteCancel = (e: React.FormEvent) => {
    e.preventDefault();
    if (!saleToCancel) return;
    setCancelError('');

    if (!cancelReason.trim()) {
      setCancelError('Le motif de l’annulation est obligatoire pour la traçabilité.');
      return;
    }

    const result = cancelOrRefundSale({
      saleId: saleToCancel.id,
      reason: cancelReason.trim(),
      refundCash,
    });

    if (!result.success) {
      setCancelError(result.error || 'Erreur lors de l’annulation.');
    } else {
      setSaleToCancel(null);
      setCancelReason('');
    }
  };

  const handleOpenEditModal = (sale: Sale) => {
    const effective = getEffectiveSaleItems(sale);
    const netSaleAmt = getNetSaleAmount(sale);
    setSaleToEdit(sale);
    setEditDate(sale.date ? sale.date.slice(0, 10) : new Date().toISOString().slice(0, 10));
    setEditWarehouseId(sale.warehouseId || warehouses[0]?.id || '');
    setEditCustomerId(sale.customerId || '');
    setEditCustomerName(sale.customerName || '');
    setEditCustomerPhone(sale.customerPhone || '');
    const mappedLines: EditableSaleLine[] = effective.activeItems.map((it, idx) => ({
      rowKey: `line_${idx}_${it.articleId}_${Date.now()}`,
      articleId: it.articleId,
      mainReference: it.mainReference,
      designation: it.designation,
      unit: it.unit || 'Unité',
      brand: cleanBrandName(it.brand),
      quantity: Math.max(1, Number(it.quantity) || 1),
      unitPrice: Math.max(0, Number(it.unitPrice) || 0),
      unitCost: Math.max(0, Number(it.unitCost) || 0),
      catalogUnitPrice: Math.max(0, Number(it.catalogUnitPrice) || Number(it.unitPrice) || 0),
      discountAmount: Math.max(0, Number(it.discountAmount) || 0),
      sourceWarehouseId: it.sourceWarehouseId || sale.warehouseId || warehouses[0]?.id || '',
      sourceLocationSlotId: it.sourceLocationSlotId,
      sourceLocation: it.sourceLocation,
      sourcePackaging: it.sourcePackaging,
    }));
    setEditItems(mappedLines);
    const activeLinesNet = mappedLines.reduce(
      (s, l) => s + Math.max(0, l.quantity * l.unitPrice - l.discountAmount),
      0
    );
    setEditExtraDiscount(Math.max(0, Math.round(activeLinesNet - netSaleAmt)));
    setEditTotalPaid(Math.min(netSaleAmt, Math.max(0, sale.totalPaid || 0)));
    const existingPayment = payments.find((p) => p.saleId === sale.id);
    setEditPaymentMethod(existingPayment?.method || 'ESPECES');
    setEditNotes(sale.notes || '');
    setEditArticleSearch('');
    setEditError('');
  };

  const saleToEditEffective = useMemo(
    () => (saleToEdit ? getEffectiveSaleItems(saleToEdit) : null),
    [saleToEdit]
  );

  const editFinancialSummary = useMemo(() => {
    const subtotal = editItems.reduce((sum, it) => sum + it.quantity * it.unitPrice, 0);
    const itemsDiscount = editItems.reduce(
      (sum, it) => sum + Math.min(it.quantity * it.unitPrice, Math.max(0, it.discountAmount)),
      0
    );
    const extraDiscount = Math.max(0, Math.round(editExtraDiscount || 0));
    const totalDiscount = Math.min(subtotal, itemsDiscount + extraDiscount);
    // editItems contient uniquement les pièces actives (hors retours déjà enregistrés),
    // donc totalAmount est directement le nouveau montant net actif de la facture.
    const totalAmount = Math.max(0, Math.round(subtotal - totalDiscount));
    const clampedPaid = Math.max(0, Math.min(totalAmount, Math.round(editTotalPaid || 0)));
    const remainingDue = Math.max(0, totalAmount - clampedPaid);
    const previousNetAmount = saleToEdit ? getNetSaleAmount(saleToEdit) : 0;
    return {
      subtotal,
      itemsDiscount,
      extraDiscount,
      totalDiscount,
      totalAmount,
      previousNetAmount,
      clampedPaid,
      remainingDue,
    };
  }, [editItems, editExtraDiscount, editTotalPaid, saleToEdit]);

  const editSearchResults = useMemo(() => {
    const q = editArticleSearch.trim();
    if (!q) return [];
    return articles
      .filter((a) =>
        fuzzyMatch(q, [
          a.mainReference,
          a.designation,
          a.description,
          a.notes,
          a.brand,
          ...(a.equivalentReferences || []),
          ...(a.brandOffers?.map((bo) => bo.brand) || []),
        ])
      )
      .slice(0, 8);
  }, [articles, editArticleSearch]);

  const handleAddArticleToEditSale = (artId: string) => {
    const art = articles.find((a) => a.id === artId);
    if (!art) return;
    const offers = getArticleBrandOffers(art);
    const defOffer = offers.find((o) => o.isDefault) || offers[0];
    const defaultBrand = defOffer ? cleanBrandName(defOffer.brand) : '';
    const defaultPrice = defOffer?.salePrice || art.salePrice || 0;
    const defaultCost = defOffer?.purchasePrice || art.purchasePrice || 0;

    setEditItems((prev) => [
      ...prev,
      {
        rowKey: `new_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        articleId: art.id,
        mainReference: art.mainReference,
        designation: art.designation,
        unit: art.unit || 'Unité',
        brand: defaultBrand,
        quantity: 1,
        unitPrice: defaultPrice,
        unitCost: defaultCost,
        catalogUnitPrice: defaultPrice,
        discountAmount: 0,
        sourceWarehouseId: editWarehouseId || warehouses[0]?.id || '',
      },
    ]);
    setEditArticleSearch('');
    setEditError('');
  };

  const handleUpdateEditLine = (
    rowKey: string,
    updates: Partial<EditableSaleLine>
  ) => {
    setEditItems((prev) =>
      prev.map((line) => (line.rowKey === rowKey ? { ...line, ...updates } : line))
    );
  };

  const handleRemoveEditLine = (rowKey: string) => {
    if (editItems.length <= 1) {
      setEditError('Une vente doit comporter au moins une pièce.');
      return;
    }
    setEditItems((prev) => prev.filter((line) => line.rowKey !== rowKey));
  };

  const handleSaveEditSale = (e: React.FormEvent) => {
    e.preventDefault();
    if (!saleToEdit) return;
    setEditError('');

    if (editItems.length === 0) {
      setEditError('Veuillez conserver au moins une pièce dans la vente.');
      return;
    }

    const res = updateSale({
      saleId: saleToEdit.id,
      date: editDate,
      warehouseId: editWarehouseId || saleToEdit.warehouseId,
      customerId: editCustomerId || undefined,
      customerName: editCustomerName.trim() || undefined,
      customerPhone: editCustomerPhone.trim() || undefined,
      notes: editNotes.trim(),
      extraDiscount: editExtraDiscount,
      totalPaid: editFinancialSummary.clampedPaid,
      paymentMethod: editFinancialSummary.clampedPaid > 0 ? editPaymentMethod : undefined,
      itemsAreNetAfterReturns: true,
      updatedItems: editItems.map((it) => ({
        articleId: it.articleId,
        mainReference: it.mainReference,
        designation: it.designation,
        unit: it.unit,
        brand: it.brand,
        quantity: it.quantity,
        unitPrice: it.unitPrice,
        unitCost: it.unitCost,
        catalogUnitPrice: it.catalogUnitPrice,
        discountAmount: it.discountAmount,
        sourceWarehouseId: it.sourceWarehouseId || editWarehouseId || saleToEdit.warehouseId,
        sourceLocationSlotId: it.sourceLocationSlotId,
        sourceLocation: it.sourceLocation,
        sourcePackaging: it.sourcePackaging,
      })),
    });

    if (!res.success) {
      setEditError(res.error || 'Erreur lors de la modification de la vente.');
    } else {
      setSaleToEdit(null);
    }
  };

  const handleOpenReturnModal = (sale: Sale) => {
    setSaleForReturn(sale);
    const effective = getEffectiveSaleItems(sale);
    const initialSelections: Record<
      string,
      {
        selected: boolean;
        quantity: number;
        reason: 'DEFECTIVE' | 'WRONG_ITEM' | 'CUSTOMER_RETRACTION' | 'OTHER';
        detail: string;
      }
    > = {};

    sale.items.forEach((it, idx) => {
      const alreadyReturned = effective.returnedQtyByItemIndex[idx] || 0;
      const remainingQty = Math.max(0, it.quantity - alreadyReturned);

      initialSelections[String(idx)] = {
        selected: remainingQty > 0,
        quantity: remainingQty > 0 ? 1 : 0,
        reason: 'CUSTOMER_RETRACTION',
        detail: '',
      };
    });

    setReturnItemSelections(initialSelections);
    setReturnMethod('ESPECES');
    setReturnWarehouseId(sale.warehouseId);
    setReturnNotes('');
    setReturnError('');
  };

  const handleExecuteReturn = (e: React.FormEvent) => {
    e.preventDefault();
    if (!saleForReturn) return;
    setReturnError('');

    const itemsToReturn: {
      articleId: string;
      brand?: string;
      saleItemIndex?: number;
      quantity: number;
      reason: 'DEFECTIVE' | 'WRONG_ITEM' | 'CUSTOMER_RETRACTION' | 'OTHER';
      reasonDetail?: string;
      warehouseId?: string;
      sourceLocationSlotId?: string;
      sourceLocation?: string;
      sourcePackaging?: string;
    }[] = [];

    Object.entries(returnItemSelections).forEach(([idxKey, val]) => {
      if (val.selected && val.quantity > 0) {
        const lineIdx = Number(idxKey);
        const saleItem = Number.isInteger(lineIdx) ? saleForReturn.items[lineIdx] : undefined;
        if (!saleItem) return;
        itemsToReturn.push({
          articleId: saleItem.articleId,
          brand: saleItem.brand,
          saleItemIndex: lineIdx,
          quantity: val.quantity,
          reason: val.reason,
          reasonDetail: val.detail || undefined,
          warehouseId: returnWarehouseId || saleForReturn.warehouseId,
          sourceLocationSlotId: saleItem.sourceLocationSlotId,
          sourceLocation: saleItem.sourceLocation,
          sourcePackaging: saleItem.sourcePackaging,
        });
      }
    });

    if (itemsToReturn.length === 0) {
      setReturnError('Veuillez cocher au moins un article avec une quantité supérieure à 0.');
      return;
    }

    const res = processSaleReturn({
      saleId: saleForReturn.id,
      items: itemsToReturn,
      refundMethod: returnMethod,
      notes: returnNotes.trim() || undefined,
    });

    if (!res.success) {
      setReturnError(res.error || 'Erreur lors du traitement du retour.');
    } else {
      setSaleForReturn(null);
      if (res.returnRecord) {
        setCompletedReturnRecord(res.returnRecord);
      }
    }
  };

  return (
    <div className="space-y-4">
      {/* Top Controls & Search Bar */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-xs space-y-4">
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
          <SearchField
            value={searchQuery}
            onChange={setSearchQuery}
            className="flex-1"
            placeholder="N° facture ou client..."
          />

          <button
            onClick={handleExportCSV}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-700 bg-white hover:bg-slate-50 border border-slate-200 rounded-lg transition-colors whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            Exporter les ventes CSV
          </button>
        </div>

        {/* Filter bar */}
        <div className="flex flex-wrap items-center gap-2 pt-1 text-xs">
          {/* Payment status filter */}
          <div className="inline-flex items-center p-1 bg-slate-100 rounded-lg">
            <button
              onClick={() => setSelectedPaymentStatus('ALL')}
              className={`px-2.5 py-1 rounded text-xs font-medium transition-colors ${
                selectedPaymentStatus === 'ALL'
                  ? 'bg-white text-slate-900 shadow-xs font-semibold'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Toutes ({sales.length})
            </button>
            <button
              onClick={() => setSelectedPaymentStatus('PAID')}
              className={`px-2.5 py-1 rounded text-xs font-medium transition-colors ${
                selectedPaymentStatus === 'PAID'
                  ? 'bg-white text-emerald-800 shadow-xs font-semibold'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Payées
            </button>
            <button
              onClick={() => setSelectedPaymentStatus('PARTIALLY_PAID')}
              className={`px-2.5 py-1 rounded text-xs font-medium transition-colors ${
                selectedPaymentStatus === 'PARTIALLY_PAID'
                  ? 'bg-white text-amber-800 shadow-xs font-semibold'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Partielles
            </button>
            <button
              onClick={() => setSelectedPaymentStatus('UNPAID')}
              className={`px-2.5 py-1 rounded text-xs font-medium transition-colors ${
                selectedPaymentStatus === 'UNPAID'
                  ? 'bg-white text-rose-800 shadow-xs font-semibold'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Créances (Non payées)
            </button>
          </div>

          {/* Warehouse filter */}
          <select
            value={selectedWarehouseFilter}
            onChange={(e) => setSelectedWarehouseFilter(e.target.value)}
            className="px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg text-slate-700 font-medium hover:bg-slate-50 focus:outline-none"
          >
            <option value="ALL">Tous les magasins</option>
            {warehouses.map((w) => (
              <option key={w.id} value={w.id}>
                {w.code} - {w.name}
              </option>
            ))}
          </select>

          {/* Customer filter */}
          <select
            value={selectedCustomerFilter}
            onChange={(e) => setSelectedCustomerFilter(e.target.value)}
            className="px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg text-slate-700 font-medium hover:bg-slate-50 focus:outline-none"
          >
            <option value="ALL">Tous les clients</option>
            {customers.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Sales Table */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden shadow-xs">
        <div className="w-full overflow-x-auto">
          {filteredSales.length === 0 ? (
            <div className="text-center py-12 px-4 text-slate-400 text-xs">
              Aucune vente ne correspond aux critères de recherche actuels.
            </div>
          ) : (
            <>
            {/* Mobile Cards */}
            <div className="md:hidden divide-y divide-[#E0E0E0]">
              {paginatedSales.map((sale, idx) => {
                const isCancelled = sale.status === 'CANCELLED';
                const creditInfo = getEffectiveSaleCreditInfo(sale, saleCreditMap);
                const isPaid = creditInfo.effectivePaymentStatus === 'PAID';
                const isPartial = creditInfo.effectivePaymentStatus === 'PARTIALLY_PAID';
                const returnBreakdown = getSaleReturnBreakdown(sale);
                const effectiveSale = getEffectiveSaleItems(sale);
                const netSaleTotal = creditInfo.netSaleAmount;

                return (
                  <div
                    key={`m-${sale.id}-${idx}`}
                    className={`p-3.5 space-y-2 ${isCancelled ? 'opacity-55 bg-[#F8F8F8]' : 'bg-white'}`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="font-mono text-sm font-bold text-[#111111]">
                            {sale.receiptNumber}
                          </span>
                          {isCancelled ? (
                            <span className="px-1.5 py-0.5 text-[10px] font-bold bg-[#EAEAEA] text-[#595959]">
                              Annulée
                            </span>
                          ) : sale.status === 'REFUNDED' ? (
                            <span className="px-1.5 py-0.5 text-[10px] font-bold bg-rose-100 text-rose-800">
                              {returnBreakdown.avoirAmount > 0 && returnBreakdown.reimbursedAmount === 0
                                ? 'Avoir'
                                : 'Remb.'}
                            </span>
                          ) : isPaid ? (
                            <span className="px-1.5 py-0.5 text-[10px] font-bold bg-emerald-100 text-emerald-800">
                              Payé
                            </span>
                          ) : isPartial ? (
                            <span className="px-1.5 py-0.5 text-[10px] font-bold bg-[#FFF9DF] text-[#7A5C00] border border-[#FFCD11]">
                              Partiel
                            </span>
                          ) : (
                            <span className="px-1.5 py-0.5 text-[10px] font-bold bg-rose-100 text-rose-800">
                              Crédit
                            </span>
                          )}
                        </div>
                        <div className="text-xs font-semibold text-[#111111] mt-0.5 truncate">
                          {sale.customerName}
                        </div>
                        <div className="text-[11px] text-[#595959]">
                          {formatDateTime(sale.date)} • {sale.warehouseName}
                        </div>
                      </div>

                      <RowActionsMenu
                        actions={[
                          {
                            label: 'Imprimer Facture / Ticket',
                            icon: <Printer className="w-3.5 h-3.5" />,
                            onClick: () => setActiveReceiptSale(sale),
                          },
                          {
                            label: 'Bon de Livraison (BL)',
                            icon: <FileCheck className="w-3.5 h-3.5" />,
                            tone: 'primary',
                            onClick: () => setActiveDeliveryNoteSale(sale),
                          },
                          {
                            label: 'Modifier la vente',
                            icon: <Edit2 className="w-3.5 h-3.5" />,
                            tone: 'warning',
                            hidden: !(currentUser.role === 'ADMIN' && !isCancelled),
                            onClick: () => handleOpenEditModal(sale),
                          },
                          {
                            label: 'Retour pièce / Avoir',
                            icon: <Undo2 className="w-3.5 h-3.5" />,
                            tone: 'primary',
                            hidden: isCancelled,
                            onClick: () => handleOpenReturnModal(sale),
                          },
                          {
                            label: 'Annuler & remettre en stock',
                            icon: <RotateCcw className="w-3.5 h-3.5" />,
                            tone: 'danger',
                            dividerBefore: true,
                            hidden: !(!isCancelled && currentUser.role !== 'MAGASINIER'),
                            onClick: () => {
                              setSaleToCancel(sale);
                              setCancelReason('');
                              setCancelError('');
                            },
                          },
                          {
                            label: 'Supprimer définitivement',
                            icon: <Trash2 className="w-3.5 h-3.5" />,
                            tone: 'danger',
                            dividerBefore: isCancelled,
                            hidden: currentUser.role === 'MAGASINIER',
                            onClick: () => setSaleToDelete(sale),
                          },
                        ]}
                      />
                    </div>

                    <div className="text-[11px] text-[#595959] truncate">
                      {effectiveSale.activeItems.length > 0
                        ? effectiveSale.activeItems.map((i) => `${i.quantity}x ${i.mainReference}`).join(', ')
                        : effectiveSale.totalReturnedQty > 0
                        ? 'Toutes les pièces retournées'
                        : '—'}
                      {effectiveSale.totalReturnedQty > 0 && effectiveSale.activeItems.length > 0 && (
                        <span className="ml-1.5 text-[10px] font-semibold text-amber-700">
                          (-{effectiveSale.totalReturnedQty} ret.)
                        </span>
                      )}
                    </div>

                    <div className="pt-2 border-t border-[#EFEFEF] grid grid-cols-3 gap-2 text-[11px]">
                      <div>
                        <span className="block text-[10px] text-[#595959]">Net</span>
                        <span className="font-mono font-bold text-[#111111]">
                          {formatFCFA(netSaleTotal)}
                        </span>
                      </div>
                      <div>
                        <span className="block text-[10px] text-[#595959]">Encaissé</span>
                        <span className="font-mono font-bold text-emerald-700">
                          {formatFCFA(creditInfo.effectivePaid)}
                        </span>
                      </div>
                      <div className="text-right">
                        <span className="block text-[10px] text-[#595959]">Reste</span>
                        <span
                          className={`font-mono font-bold ${
                            creditInfo.effectiveRemainingDue > 0 ? 'text-rose-600' : 'text-[#595959]'
                          }`}
                        >
                          {creditInfo.effectiveRemainingDue > 0 ? formatFCFA(creditInfo.effectiveRemainingDue) : '0'}
                        </span>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>

            <table className="hidden md:table w-full table-fixed text-left text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-500 uppercase tracking-wider font-semibold text-[10px]">
                <tr>
                  <th
                    onClick={() => toggleSort('receiptNumber')}
                    className="py-2.5 px-2 cursor-pointer hover:text-slate-900 select-none w-[14%]"
                  >
                    N° Reçu {renderSortIcon('receiptNumber')}
                  </th>
                  <th
                    onClick={() => toggleSort('date')}
                    className="py-2.5 px-2 cursor-pointer hover:text-slate-900 select-none w-[11%]"
                  >
                    Date {renderSortIcon('date')}
                  </th>
                  <th
                    onClick={() => toggleSort('warehouseName')}
                    className="py-2.5 px-2 cursor-pointer hover:text-slate-900 select-none w-[10%] hidden xl:table-cell"
                  >
                    Magasin {renderSortIcon('warehouseName')}
                  </th>
                  <th
                    onClick={() => toggleSort('customerName')}
                    className="py-2.5 px-2 cursor-pointer hover:text-slate-900 select-none w-[13%]"
                  >
                    Client {renderSortIcon('customerName')}
                  </th>
                  <th
                    onClick={() => toggleSort('itemsCount')}
                    className="py-2.5 px-2 cursor-pointer hover:text-slate-900 select-none w-[15%] hidden lg:table-cell"
                  >
                    Articles {renderSortIcon('itemsCount')}
                  </th>
                  <th
                    onClick={() => toggleSort('totalAmount')}
                    className="py-2.5 px-2 text-right cursor-pointer hover:text-slate-900 select-none w-[10%]"
                  >
                    Net {renderSortIcon('totalAmount')}
                  </th>
                  <th
                    onClick={() => toggleSort('totalPaid')}
                    className="py-2.5 px-2 text-right cursor-pointer hover:text-slate-900 select-none w-[10%] hidden sm:table-cell"
                  >
                    Encaissé {renderSortIcon('totalPaid')}
                  </th>
                  <th
                    onClick={() => toggleSort('remainingDue')}
                    className="py-2.5 px-2 text-right cursor-pointer hover:text-slate-900 select-none w-[10%] hidden md:table-cell"
                  >
                    Reste {renderSortIcon('remainingDue')}
                  </th>
                  <th
                    onClick={() => toggleSort('paymentStatus')}
                    className="py-2.5 px-2 text-center cursor-pointer hover:text-slate-900 select-none w-[8%]"
                  >
                    Statut {renderSortIcon('paymentStatus')}
                  </th>
                  <th className="py-2.5 px-2 text-right w-[5%]">Opt.</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {paginatedSales.map((sale, idx) => {
                  const isCancelled = sale.status === 'CANCELLED';
                  const creditInfo = getEffectiveSaleCreditInfo(sale, saleCreditMap);
                  const isPaid = creditInfo.effectivePaymentStatus === 'PAID';
                  const isPartial = creditInfo.effectivePaymentStatus === 'PARTIALLY_PAID';
                  const returnBreakdown = getSaleReturnBreakdown(sale);
                  const effectiveSale = getEffectiveSaleItems(sale);
                  const netSaleTotal = creditInfo.netSaleAmount;

                  return (
                    <tr
                      key={`${sale.id}-${idx}`}
                      className={`hover:bg-slate-50/80 transition-colors ${
                        isCancelled ? 'opacity-50 bg-slate-50/50' : ''
                      }`}
                    >
                      {/* VTE & Receipt */}
                      <td className="py-2.5 px-2 font-mono font-bold min-w-0">
                        <div className="flex items-center gap-1 flex-wrap">
                          <span className="text-slate-900 truncate">{sale.receiptNumber}</span>
                          {sale.isHistoricalFrozen && (
                            <span
                              className="inline-flex items-center gap-0.5 px-1 py-0.5 rounded text-[9px] font-bold bg-[#FFF9DF] text-[#111111]"
                              title="Vente enregistrée avec le stock gelé (saisie historique sans déduction)"
                            >
                              <Snowflake className="w-2.5 h-2.5" />
                            </span>
                          )}
                        </div>
                        <span className="text-[10px] text-slate-400 font-normal block truncate">
                          {sale.id}
                        </span>
                        {returnBreakdown.reimbursedAmount > 0 && (
                          <span className="inline-flex items-center gap-0.5 mt-0.5 px-1 py-0.2 rounded text-[9px] font-bold bg-rose-100 text-rose-800">
                            Remb: -{formatFCFA(returnBreakdown.reimbursedAmount)}
                          </span>
                        )}
                        {returnBreakdown.avoirAmount > 0 && (
                          <span className="inline-flex items-center gap-0.5 mt-0.5 px-1 py-0.2 rounded text-[9px] font-bold bg-[#FFF9DF] text-[#111111]">
                            Avoir: -{formatFCFA(returnBreakdown.avoirAmount)}
                          </span>
                        )}
                        {returnBreakdown.debtDeductedAmount > 0 && (
                          <span className="inline-flex items-center gap-0.5 mt-0.5 px-1 py-0.2 rounded text-[9px] font-bold bg-amber-100 text-amber-800">
                            Déduit: -{formatFCFA(returnBreakdown.debtDeductedAmount)}
                          </span>
                        )}
                      </td>

                      {/* Date */}
                      <td className="py-2.5 px-2 text-slate-600 text-[11px] min-w-0">
                        <span className="block truncate">{formatDateTime(sale.date)}</span>
                        <span className="block text-[10px] text-slate-400 truncate">{sale.userName}</span>
                      </td>

                      {/* Warehouse */}
                      <td className="py-2.5 px-2 text-slate-700 font-medium truncate hidden xl:table-cell">
                        {sale.warehouseName}
                      </td>

                      {/* Customer */}
                      <td className="py-2.5 px-2 font-medium text-slate-800 min-w-0">
                        <span className="block truncate">{sale.customerName}</span>
                        {sale.customerPhone && (
                          <span className="block text-[10px] text-slate-400 truncate">
                            {sale.customerPhone}
                          </span>
                        )}
                      </td>

                      {/* Items summary (pièces actives hors retours) */}
                      <td
                        className="py-2.5 px-2 text-slate-600 truncate hidden lg:table-cell"
                        title={
                          effectiveSale.activeItems.length > 0
                            ? `${effectiveSale.activeItems.map((i) => `${i.quantity}x ${i.mainReference}`).join(', ')}${
                                effectiveSale.totalReturnedQty > 0
                                  ? ` (${effectiveSale.totalReturnedQty} pièce(s) retournée(s))`
                                  : ''
                              }`
                            : 'Toutes les pièces ont été retournées'
                        }
                      >
                        {effectiveSale.activeItems.length > 0 ? (
                          <>
                            <span>
                              {effectiveSale.activeItems.map((i) => `${i.quantity}x ${i.mainReference}`).join(', ')}
                            </span>
                            {effectiveSale.totalReturnedQty > 0 && (
                              <span className="ml-1 text-[10px] font-semibold text-amber-700">
                                (-{effectiveSale.totalReturnedQty} ret.)
                              </span>
                            )}
                          </>
                        ) : (
                          <span className="italic text-rose-600 text-[11px]">
                            Toutes pièces retournées
                          </span>
                        )}
                      </td>

                      {/* Net Amount */}
                      <td className="py-2.5 px-2 text-right font-mono font-bold text-slate-900 tabular-nums text-[11px]">
                        <span className="block truncate">{formatFCFA(netSaleTotal)}</span>
                        {returnBreakdown.totalReturned > 0 && (
                          <span className="block text-[9px] text-slate-400 font-normal line-through truncate">
                            {formatFCFA(sale.totalAmount)}
                          </span>
                        )}
                      </td>

                      {/* Paid */}
                      <td className="py-2.5 px-2 text-right font-mono font-bold text-emerald-700 tabular-nums text-[11px] hidden sm:table-cell">
                        <span
                          className="block truncate"
                          title={
                            creditInfo.allocatedSettlement > 0
                              ? `Initial : ${formatFCFA(creditInfo.paidAtSale)} + Règlements : ${formatFCFA(creditInfo.allocatedSettlement)}`
                              : undefined
                          }
                        >
                          {formatFCFA(creditInfo.effectivePaid)}
                        </span>
                      </td>

                      {/* Remaining due */}
                      <td className="py-2.5 px-2 text-right font-mono font-bold tabular-nums text-[11px] hidden md:table-cell">
                        {creditInfo.effectiveRemainingDue > 0 ? (
                          <span className="text-rose-600 block truncate">
                            {formatFCFA(creditInfo.effectiveRemainingDue)}
                          </span>
                        ) : (
                          <span className="text-slate-400">0</span>
                        )}
                      </td>

                      {/* Payment Status */}
                      <td className="py-2.5 px-2 text-center">
                        <div className="flex flex-col items-center gap-1">
                          {isCancelled ? (
                            <span className="inline-block px-1.5 py-0.5 rounded text-[10px] font-semibold bg-slate-200 text-slate-700">
                              Annulée
                            </span>
                          ) : sale.status === 'REFUNDED' ? (
                            <span className="inline-block px-1.5 py-0.5 rounded text-[10px] font-semibold bg-rose-100 text-rose-800">
                              {returnBreakdown.avoirAmount > 0 && returnBreakdown.reimbursedAmount === 0
                                ? 'Avoir'
                                : 'Remb.'}
                            </span>
                          ) : isPaid ? (
                            <span className="inline-block px-1.5 py-0.5 rounded text-[10px] font-semibold bg-emerald-100 text-emerald-800">
                              Payé
                            </span>
                          ) : isPartial ? (
                            <span className="inline-block px-1.5 py-0.5 rounded text-[10px] font-semibold bg-amber-100 text-amber-800">
                              Partiel
                            </span>
                          ) : (
                            <span className="inline-block px-1.5 py-0.5 rounded text-[10px] font-semibold bg-rose-100 text-rose-800">
                              Crédit
                            </span>
                          )}
                          {(() => {
                            const dirPayments = payments.filter(
                              (p) => p.saleId === sale.id && p.method === 'DIRECTION'
                            );
                            if (dirPayments.length === 0) return null;
                            const pendingDir = dirPayments.filter(
                              (p) => p.directionConfirmationStatus !== 'CONFIRMED'
                            );
                            if (pendingDir.length > 0) {
                              return currentUser.role === 'ADMIN' ? (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    pendingDir.forEach((dp) => confirmDirectionPayment(dp.id));
                                  }}
                                  className="px-1.5 py-0.5 rounded text-[9px] font-bold bg-indigo-600 hover:bg-indigo-700 text-white cursor-pointer"
                                  title="Cliquer pour confirmer la réception Direction / Boss"
                                >
                                  ✓ Confirmer Boss
                                </button>
                              ) : (
                                <span
                                  className="px-1.5 py-0.5 rounded text-[9px] font-semibold bg-amber-100 text-amber-900 border border-amber-300"
                                  title="Encaissement direct Direction en attente de confirmation"
                                >
                                  ⏳ À conf. Boss
                                </span>
                              );
                            }
                            return (
                              <span
                                className="px-1.5 py-0.5 rounded text-[9px] font-semibold bg-indigo-100 text-indigo-800"
                                title="Encaissement direct confirmé par la Direction"
                              >
                                ✓ Boss
                              </span>
                            );
                          })()}
                        </div>
                      </td>

                      {/* Actions via Options Menu */}
                      <td className="py-2.5 px-2 text-right">
                        <RowActionsMenu
                          actions={[
                            {
                              label: 'Imprimer Facture / Ticket',
                              icon: <Printer className="w-3.5 h-3.5" />,
                              onClick: () => setActiveReceiptSale(sale),
                            },
                            {
                              label: 'Bon de Livraison (BL)',
                              icon: <FileCheck className="w-3.5 h-3.5" />,
                              tone: 'primary',
                              onClick: () => setActiveDeliveryNoteSale(sale),
                            },
                            {
                              label: 'Modifier la vente',
                              icon: <Edit2 className="w-3.5 h-3.5" />,
                              tone: 'warning',
                              hidden: !(currentUser.role === 'ADMIN' && !isCancelled),
                              onClick: () => handleOpenEditModal(sale),
                            },
                            {
                              label: 'Retour pièce / Avoir',
                              icon: <Undo2 className="w-3.5 h-3.5" />,
                              tone: 'primary',
                              hidden: isCancelled,
                              onClick: () => handleOpenReturnModal(sale),
                            },
                            {
                              label: 'Annuler & remettre en stock',
                              icon: <RotateCcw className="w-3.5 h-3.5" />,
                              tone: 'danger',
                              dividerBefore: true,
                              hidden: !(!isCancelled && currentUser.role !== 'MAGASINIER'),
                              onClick: () => {
                                setSaleToCancel(sale);
                                setCancelReason('');
                                setCancelError('');
                              },
                            },
                            {
                              label: 'Supprimer définitivement',
                              icon: <Trash2 className="w-3.5 h-3.5" />,
                              tone: 'danger',
                              dividerBefore: isCancelled,
                              hidden: currentUser.role === 'MAGASINIER',
                              onClick: () => setSaleToDelete(sale),
                            },
                          ]}
                        />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            </>
          )}
        </div>
        <TablePagination
          currentPage={currentPage}
          totalItems={filteredSales.length}
          pageSize={pageSize}
          onPageChange={setCurrentPage}
          onPageSizeChange={setPageSize}
          itemLabel="ventes"
        />
        {/* Footer info */}
        <div className="px-4 py-3 bg-slate-50 border-t border-slate-200 flex items-center justify-between text-xs text-slate-500">
          <span>
            Total des ventes affichées : <strong>{filteredSales.length}</strong>
          </span>
          <span className="font-mono">
            Règle : Toute annulation remet physiquement les pièces en stock et conserve la trace complète.
          </span>
        </div>
      </div>

      {/* Sale Cancellation Modal */}
      {saleToCancel && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-xs">
          <div className="bg-white rounded-xl shadow-xl max-w-md w-full border border-slate-200 p-6 space-y-4">
            <div className="flex items-start justify-between">
              <div>
                <span className="text-xs font-mono font-bold text-rose-600">
                  {saleToCancel.receiptNumber}
                </span>
                <h3 className="text-base font-bold text-slate-900">
                  Procédure d'annulation de la vente
                </h3>
              </div>
              <button
                onClick={() => setSaleToCancel(null)}
                className="text-slate-400 hover:text-slate-600 p-1"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {(() => {
              const cancelEffective = getEffectiveSaleItems(saleToCancel);
              return (
                <p className="text-xs text-slate-600 leading-relaxed">
                  Cette opération va <strong>remettre en stock</strong> les{' '}
                  {cancelEffective.totalActiveQty} pièce(s) restante(s) dans le magasin{' '}
                  <strong>{saleToCancel.warehouseName}</strong>
                  {cancelEffective.totalReturnedQty > 0 && (
                    <span>
                      {' '}
                      (les {cancelEffective.totalReturnedQty} pièce(s) déjà retournée(s) ne seront pas réintégrées une seconde fois)
                    </span>
                  )}{' '}
                  et consigner un mouvement de régularisation d&apos;entrée.
                </p>
              );
            })()}

            {cancelError && (
              <div className="p-3 bg-rose-50 border border-rose-200 rounded text-rose-700 text-xs">
                {cancelError}
              </div>
            )}

            <form onSubmit={handleExecuteCancel} className="space-y-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 uppercase mb-1">
                  Motif d'annulation obligatoire *
                </label>
                <textarea
                  required
                  rows={2}
                  value={cancelReason}
                  onChange={(e) => setCancelReason(e.target.value)}
                  placeholder="Ex: Erreur de saisie référence, client a rapporté la pièce intacte..."
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-rose-500/20 focus:border-rose-500"
                />
              </div>

              {saleToCancel.totalPaid > 0 && (
                <div className="p-3 bg-amber-50 rounded-lg border border-amber-200 text-xs">
                  <label className="flex items-center gap-2 cursor-pointer font-medium text-amber-900">
                    <input
                      type="checkbox"
                      checked={refundCash}
                      onChange={(e) => setRefundCash(e.target.checked)}
                      className="rounded text-amber-600 focus:ring-amber-500"
                    />
                    <span>
                      Rembourser les espèces ({formatFCFA(saleToCancel.totalPaid)}) depuis la caisse
                    </span>
                  </label>
                </div>
              )}

              <div className="pt-2 flex justify-end gap-2 text-xs">
                <button
                  type="button"
                  onClick={() => setSaleToCancel(null)}
                  className="px-4 py-2 text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 font-medium"
                >
                  Annuler l'action
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 bg-rose-700 hover:bg-rose-800 text-white font-bold rounded-lg shadow-xs"
                >
                  Confirmer l'annulation de la vente
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Permanent Sale Deletion Modal */}
      {saleToDelete && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-xs">
          <div className="bg-white rounded-xl shadow-xl max-w-md w-full border border-slate-200 p-6 space-y-4">
            <div className="flex items-start justify-between">
              <div>
                <span className="text-xs font-mono font-bold text-rose-600">
                  {saleToDelete.receiptNumber}
                </span>
                <h3 className="text-base font-bold text-slate-900">
                  Supprimer définitivement la vente
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setSaleToDelete(null)}
                className="text-slate-400 hover:text-slate-600 p-1"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <p className="text-xs text-slate-600 leading-relaxed">
              Voulez-vous vraiment supprimer définitivement la vente <strong>{saleToDelete.receiptNumber}</strong> (Net : {formatFCFA(getNetSaleAmount(saleToDelete))}) ?
              {saleToDelete.status !== 'CANCELLED' && saleToDelete.status !== 'REFUNDED' && (
                <span> Les pièces non retournées seront réintégrées au stock, l&apos;éventuelle créance client sera annulée et cette transaction disparaîtra de tous les tableaux et rapports.</span>
              )}
            </p>

            {deleteSaleError && (
              <div className="p-2.5 bg-rose-50 border border-rose-200 rounded-lg text-xs text-rose-700 font-medium">
                {deleteSaleError}
              </div>
            )}

            <div className="pt-2 flex justify-end gap-2 text-xs">
              <button
                type="button"
                onClick={() => {
                  setSaleToDelete(null);
                  setDeleteSaleError(null);
                }}
                className="px-4 py-2 text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 font-medium cursor-pointer"
              >
                Annuler
              </button>
              <button
                type="button"
                onClick={() => {
                  const res = deleteSale(saleToDelete.id);
                  if (!res.success) {
                    setDeleteSaleError(res.error || 'Suppression refusée.');
                    return;
                  }
                  setDeleteSaleError(null);
                  setSaleToDelete(null);
                }}
                className="px-4 py-2 bg-rose-600 hover:bg-rose-700 text-white font-bold rounded-lg shadow-xs cursor-pointer inline-flex items-center gap-1.5"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Supprimer définitivement</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Receipt Preview */}
      <ReceiptModal sale={activeReceiptSale} onClose={() => setActiveReceiptSale(null)} />

      {/* Delivery Note Preview */}
      <DeliveryNotePrintModal
        sale={activeDeliveryNoteSale}
        onClose={() => setActiveDeliveryNoteSale(null)}
      />

      {/* MODAL MODIFICATION COMPLÈTE DE VENTE (RÉSERVÉ ADMINISTRATEUR) */}
      {saleToEdit && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-900/60 backdrop-blur-xs animate-in fade-in overflow-y-auto"
          onClick={() => setSaleToEdit(null)}
        >
          <div
            className="bg-white dark:bg-slate-900 max-w-4xl w-full shadow-2xl border border-[#E0E0E0] dark:border-slate-800 overflow-hidden my-4 flex flex-col max-h-[92vh]"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Header */}
            <div className="px-5 py-4 bg-[#111111] text-white flex items-center justify-between gap-3 border-b-2 border-[#FFCD11] shrink-0">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-8 h-8 bg-[#FFCD11] text-[#111111] flex items-center justify-center font-bold shrink-0">
                  <Edit2 className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <h3 className="text-sm sm:text-base font-bold text-white truncate">
                    Modifier la vente {saleToEdit.receiptNumber}
                  </h3>
                  <p className="text-[11px] text-white/70 truncate">
                    Édition intégrale Administrateur ({currentUser.name}) — Pièces, prix, quantités, client, dépôt & paiement
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setSaleToEdit(null)}
                className="p-1.5 text-white/70 hover:text-white cursor-pointer shrink-0"
                aria-label="Fermer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form
              onSubmit={handleSaveEditSale}
              className="flex flex-col flex-1 overflow-hidden"
            >
              <div className="p-5 space-y-5 text-xs overflow-y-auto flex-1">
                {editError && (
                  <div className="p-3 bg-rose-50 border border-rose-200 text-rose-700 text-xs font-medium flex items-center gap-2">
                    <AlertCircle className="w-4 h-4 shrink-0" />
                    <span>{editError}</span>
                  </div>
                )}

                {/* Section 1 : Informations générales (Date, Magasin, Client) */}
                <div className="p-4 bg-[#F4F4F4] dark:bg-slate-800/40 border border-[#E0E0E0] dark:border-slate-700 space-y-3">
                  <h4 className="text-[11px] font-bold uppercase tracking-wider text-[#111111] dark:text-white flex items-center gap-1.5">
                    <Calendar className="w-3.5 h-3.5 text-[#7A5C00]" />
                    <span>Informations générales & Client</span>
                  </h4>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <label className="block text-[11px] font-bold text-[#595959] dark:text-slate-300 uppercase mb-1">
                        Date de la vente *
                      </label>
                      <input
                        type="date"
                        required
                        value={editDate}
                        onChange={(e) => setEditDate(e.target.value)}
                        className="w-full px-3 py-2 border border-[#E0E0E0] dark:border-slate-700 bg-white dark:bg-slate-800 font-medium focus:outline-none focus:border-[#FFCD11]"
                      />
                    </div>

                    <div>
                      <label className="block text-[11px] font-bold text-[#595959] dark:text-slate-300 uppercase mb-1">
                        Magasin / Dépôt principal
                      </label>
                      <select
                        value={editWarehouseId}
                        onChange={(e) => {
                          const nextWh = e.target.value;
                          const prevWh = editWarehouseId;
                          setEditWarehouseId(nextWh);
                          setEditItems((prev) =>
                            prev.map((line) =>
                              line.sourceWarehouseId === prevWh
                                ? { ...line, sourceWarehouseId: nextWh }
                                : line
                            )
                          );
                        }}
                        className="w-full px-3 py-2 border border-[#E0E0E0] dark:border-slate-700 bg-white dark:bg-slate-800 font-semibold focus:outline-none focus:border-[#FFCD11]"
                      >
                        {warehouses.map((w) => (
                          <option key={w.id} value={w.id}>
                            {w.name} ({w.code})
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label className="block text-[11px] font-bold text-[#595959] dark:text-slate-300 uppercase mb-1">
                        Client rattaché
                      </label>
                      <select
                        value={editCustomerId}
                        onChange={(e) => {
                          const cid = e.target.value;
                          setEditCustomerId(cid);
                          const c = customers.find((cust) => cust.id === cid);
                          if (c) {
                            setEditCustomerName(c.name);
                            setEditCustomerPhone(c.phone || '');
                          } else if (!cid) {
                            setEditCustomerName('Client Comptoir');
                            setEditCustomerPhone('');
                          }
                        }}
                        className="w-full px-3 py-2 border border-[#E0E0E0] dark:border-slate-700 bg-white dark:bg-slate-800 font-medium focus:outline-none focus:border-[#FFCD11]"
                      >
                        <option value="">Client Comptoir Occasionnel</option>
                        {customers.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.name} {c.phone ? `(${c.phone})` : ''}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[11px] font-bold text-[#595959] dark:text-slate-300 uppercase mb-1">
                        Nom du client
                      </label>
                      <input
                        type="text"
                        value={editCustomerName}
                        onChange={(e) => setEditCustomerName(e.target.value)}
                        placeholder="Nom du client"
                        className="w-full px-3 py-2 border border-[#E0E0E0] dark:border-slate-700 bg-white dark:bg-slate-800 font-medium focus:outline-none focus:border-[#FFCD11]"
                      />
                    </div>

                    <div>
                      <label className="block text-[11px] font-bold text-[#595959] dark:text-slate-300 uppercase mb-1">
                        Téléphone client
                      </label>
                      <input
                        type="tel"
                        value={editCustomerPhone}
                        onChange={(e) => setEditCustomerPhone(e.target.value)}
                        placeholder="77 000 00 00"
                        className="w-full px-3 py-2 border border-[#E0E0E0] dark:border-slate-700 bg-white dark:bg-slate-800 font-medium font-mono focus:outline-none focus:border-[#FFCD11]"
                      />
                    </div>
                  </div>
                </div>

                {/* Rappel en lecture seule des pièces déjà retournées (déduites de la facture) */}
                {saleToEditEffective && saleToEditEffective.returnedItemsSummary.length > 0 && (
                  <div className="p-3.5 bg-amber-50 dark:bg-amber-950/30 border border-amber-300 dark:border-amber-700/60 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-amber-900 dark:text-amber-200">
                        <Undo2 className="w-3.5 h-3.5 text-amber-700 shrink-0" />
                        <span>
                          Pièces déjà retournées ({saleToEditEffective.totalReturnedQty} unité
                          {saleToEditEffective.totalReturnedQty > 1 ? 's' : ''}) — retirées de la facture
                        </span>
                      </div>
                      <span className="font-mono font-bold text-xs text-rose-700">
                        -{formatFCFA(getSaleReturnBreakdown(saleToEdit).totalReturned)}
                      </span>
                    </div>
                    <p className="text-[11px] text-amber-800 dark:text-amber-300">
                      Ces pièces ont été enregistrées en retour et ne figurent plus dans les lignes actives ci-dessous. Elles restent archivées pour l&apos;historique des retours et du stock.
                    </p>
                    <div className="divide-y divide-amber-200/80 border-t border-amber-200 pt-1">
                      {saleToEditEffective.returnedItemsSummary.map((retItem, rIdx) => (
                        <div
                          key={`${retItem.articleId}-${retItem.brand || ''}-${rIdx}`}
                          className="py-1.5 flex items-center justify-between gap-2 text-[11px]"
                        >
                          <div className="min-w-0">
                            <span className="font-mono font-bold text-amber-950 dark:text-amber-100">
                              {retItem.quantity}x {retItem.mainReference}
                            </span>
                            <span className="text-amber-900/80 dark:text-amber-200/80 ml-1.5">
                              {retItem.designation}
                              {retItem.brand ? ` (${retItem.brand})` : ''}
                            </span>
                            {retItem.returnNumbers.length > 0 && (
                              <span className="ml-1.5 font-mono text-[10px] text-amber-700">
                                [{retItem.returnNumbers.join(', ')}]
                              </span>
                            )}
                          </div>
                          <span className="font-mono font-semibold text-rose-700 shrink-0">
                            -{formatFCFA(retItem.totalRefund)}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Section 2 : Pièces actives de la facture (hors pièces retournées) */}
                <div className="border border-[#E0E0E0] dark:border-slate-700 bg-white dark:bg-slate-900">
                  <div className="px-4 py-3 bg-[#FFF9DF] dark:bg-slate-800/80 border-b border-[#E5C130] dark:border-slate-700 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Package className="w-4 h-4 text-[#7A5C00]" />
                      <h4 className="text-[11px] font-bold uppercase tracking-wider text-[#111111] dark:text-white">
                        Pièces actives de la facture ({editItems.length} {editItems.length > 1 ? 'lignes' : 'ligne'})
                      </h4>
                    </div>

                    {/* Quick catalog search to add a piece */}
                    <div className="relative w-full sm:w-72">
                      <Search className="w-3.5 h-3.5 text-[#595959] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        type="text"
                        value={editArticleSearch}
                        onChange={(e) => setEditArticleSearch(e.target.value)}
                        placeholder="+ Ajouter une pièce (réf, nom...)"
                        className="w-full pl-8 pr-3 py-1.5 text-xs bg-white dark:bg-slate-900 border border-[#E5C130] focus:outline-none focus:border-[#111111]"
                      />
                      {editSearchResults.length > 0 && (
                        <div className="absolute right-0 left-0 top-full mt-1 z-30 bg-white dark:bg-slate-900 border border-[#111111] shadow-xl max-h-56 overflow-y-auto divide-y divide-[#E0E0E0]">
                          {editSearchResults.map((art) => {
                            const stockDispo = editWarehouseId
                              ? getStockForArticleAndWarehouse(art.id, editWarehouseId)
                              : getTotalStockForArticle(art.id);
                            return (
                              <button
                                key={art.id}
                                type="button"
                                onClick={() => handleAddArticleToEditSale(art.id)}
                                className="w-full px-3 py-2 text-left hover:bg-[#FFF9DF] flex items-center justify-between gap-2 cursor-pointer"
                              >
                                <div className="min-w-0">
                                  <div className="font-mono font-bold text-[#111111] text-xs truncate">
                                    {art.mainReference}
                                  </div>
                                  <div className="font-cormorant text-[15px] font-semibold text-[#595959] leading-tight truncate">
                                    {art.designation}
                                  </div>
                                  {(art.description || art.notes) && (
                                    <div
                                      className="text-[11px] text-[#737373] leading-snug truncate mt-0.5"
                                      title={art.description || art.notes}
                                    >
                                      {art.description || art.notes}
                                    </div>
                                  )}
                                </div>
                                <div className="text-right shrink-0">
                                  <div className="font-mono font-bold text-emerald-700 text-[11px]">
                                    {formatFCFA(art.salePrice)}
                                  </div>
                                  <div className="text-[10px] font-mono text-[#595959]">
                                    Stock: {stockDispo}
                                  </div>
                                </div>
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Editable items list */}
                  <div className="divide-y divide-[#E0E0E0] dark:divide-slate-800">
                    {editItems.length === 0 && (
                      <div className="p-6 text-center text-xs text-[#595959]">
                        Toutes les pièces de cette facture ont été retournées. Vous pouvez rechercher et ajouter une nouvelle pièce ci-dessus si vous souhaitez remplacer ou compléter la facture.
                      </div>
                    )}
                    {editItems.map((line) => {
                      const catalogArt = articles.find((a) => a.id === line.articleId);
                      const brandOffers = catalogArt ? getArticleBrandOffers(catalogArt) : [];
                      const grossLine = line.quantity * line.unitPrice;
                      const netLine = Math.max(0, grossLine - Math.min(grossLine, line.discountAmount));

                      return (
                        <div
                          key={line.rowKey}
                          className="p-3.5 space-y-2.5 hover:bg-[#F4F4F4]/40 dark:hover:bg-slate-800/30"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <div className="flex items-center gap-2 flex-wrap">
                                <span className="font-mono font-bold text-xs px-1.5 py-0.5 bg-[#FFF9DF] border border-[#E5C130] text-[#111111]">
                                  {line.mainReference}
                                </span>
                                <span className="font-cormorant text-base font-semibold text-[#111111] dark:text-white leading-tight truncate">
                                  {line.designation}
                                </span>
                              </div>
                              {(catalogArt?.description || catalogArt?.notes) && (
                                <p
                                  className="text-[11px] text-[#595959] dark:text-slate-400 leading-snug mt-0.5 line-clamp-2"
                                  title={catalogArt.description || catalogArt.notes}
                                >
                                  {catalogArt.description || catalogArt.notes}
                                </p>
                              )}
                            </div>
                            <button
                              type="button"
                              onClick={() => handleRemoveEditLine(line.rowKey)}
                              disabled={editItems.length <= 1}
                              title={
                                editItems.length <= 1
                                  ? 'Au moins une pièce est requise'
                                  : 'Retirer cette pièce de la vente'
                              }
                              className="p-1.5 text-slate-400 hover:text-rose-600 disabled:opacity-30 cursor-pointer shrink-0"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </div>

                          <div className="grid grid-cols-2 sm:grid-cols-12 gap-2.5 items-end">
                            {/* Marque */}
                            <div className="col-span-2 sm:col-span-3">
                              <label className="block text-[10px] font-bold uppercase text-[#595959] mb-1">
                                Marque
                              </label>
                              {brandOffers.length > 1 ? (
                                <select
                                  value={line.brand}
                                  onChange={(e) => {
                                    const chosenBrand = e.target.value;
                                    const offer = brandOffers.find(
                                      (o) =>
                                        cleanBrandName(o.brand).toLowerCase() ===
                                        chosenBrand.toLowerCase()
                                    );
                                    handleUpdateEditLine(line.rowKey, {
                                      brand: chosenBrand,
                                      ...(offer
                                        ? {
                                            unitPrice: offer.salePrice > 0 ? offer.salePrice : 0,
                                            catalogUnitPrice:
                                              offer.salePrice > 0 ? offer.salePrice : 0,
                                            unitCost:
                                              offer.purchasePrice > 0
                                                ? offer.purchasePrice
                                                : 0,
                                          }
                                        : {}),
                                    });
                                  }}
                                  className="w-full px-2 py-1.5 text-xs font-semibold border border-[#E0E0E0] bg-white dark:bg-slate-800 focus:outline-none focus:border-[#FFCD11]"
                                >
                                  {!brandOffers.some((o) => cleanBrandName(o.brand) === '') && (
                                    <option value="">Sans marque</option>
                                  )}
                                  {brandOffers.map((o) => {
                                    const cb = cleanBrandName(o.brand);
                                    return (
                                      <option key={o.id} value={cb}>
                                        {cb || 'Sans marque'}
                                      </option>
                                    );
                                  })}
                                  {line.brand &&
                                    !brandOffers.some(
                                      (o) =>
                                        cleanBrandName(o.brand).toLowerCase() ===
                                        line.brand.toLowerCase()
                                    ) && <option value={line.brand}>{line.brand}</option>}
                                </select>
                              ) : (
                                <input
                                  type="text"
                                  value={line.brand}
                                  onChange={(e) =>
                                    handleUpdateEditLine(line.rowKey, { brand: e.target.value })
                                  }
                                  placeholder="Sans marque (optionnel)"
                                  className="w-full px-2 py-1.5 text-xs font-semibold border border-[#E0E0E0] bg-white dark:bg-slate-800 focus:outline-none focus:border-[#FFCD11]"
                                />
                              )}
                            </div>

                            {/* Quantité */}
                            <div className="col-span-1 sm:col-span-2">
                              <label className="block text-[10px] font-bold uppercase text-[#595959] mb-1">
                                Qté ({line.unit})
                              </label>
                              <div className="flex items-center">
                                <button
                                  type="button"
                                  onClick={() =>
                                    handleUpdateEditLine(line.rowKey, {
                                      quantity: Math.max(1, line.quantity - 1),
                                    })
                                  }
                                  className="px-1.5 py-1.5 border border-[#E0E0E0] bg-[#F4F4F4] hover:bg-[#E0E0E0] text-[#111111] cursor-pointer"
                                >
                                  <Minus className="w-3 h-3" />
                                </button>
                                <NumericInput
                                  min={1}
                                  value={line.quantity}
                                  onChange={(val) =>
                                    handleUpdateEditLine(line.rowKey, {
                                      quantity: Math.max(1, Math.floor(val || 1)),
                                    })
                                  }
                                  className="w-full min-w-0 px-1.5 py-1.5 text-center font-mono font-bold text-xs border-y border-[#E0E0E0] bg-white dark:bg-slate-800 tabular-nums focus:outline-none"
                                />
                                <button
                                  type="button"
                                  onClick={() =>
                                    handleUpdateEditLine(line.rowKey, {
                                      quantity: line.quantity + 1,
                                    })
                                  }
                                  className="px-1.5 py-1.5 border border-[#E0E0E0] bg-[#F4F4F4] hover:bg-[#E0E0E0] text-[#111111] cursor-pointer"
                                >
                                  <Plus className="w-3 h-3" />
                                </button>
                              </div>
                            </div>

                            {/* Prix Unitaire */}
                            <div className="col-span-1 sm:col-span-3">
                              <label className="block text-[10px] font-bold uppercase text-[#595959] mb-1">
                                Prix Unit. (FCFA)
                              </label>
                              <NumericInput
                                min={0}
                                step={100}
                                value={line.unitPrice}
                                onChange={(val) =>
                                  handleUpdateEditLine(line.rowKey, {
                                    unitPrice: Math.max(0, Math.round(val)),
                                  })
                                }
                                className="w-full px-2 py-1.5 font-mono font-bold text-xs border border-[#E0E0E0] bg-white dark:bg-slate-800 text-[#111111] dark:text-white focus:outline-none focus:border-[#FFCD11] tabular-nums"
                              />
                            </div>

                            {/* Remise Ligne */}
                            <div className="col-span-1 sm:col-span-2">
                              <label className="block text-[10px] font-bold uppercase text-[#595959] mb-1">
                                Remise (F)
                              </label>
                              <NumericInput
                                min={0}
                                max={grossLine}
                                step={100}
                                value={line.discountAmount}
                                onChange={(val) =>
                                  handleUpdateEditLine(line.rowKey, {
                                    discountAmount: Math.max(0, Math.min(grossLine, Math.round(val))),
                                  })
                                }
                                className="w-full px-2 py-1.5 font-mono text-xs border border-[#E0E0E0] bg-white dark:bg-slate-800 text-rose-700 focus:outline-none focus:border-[#FFCD11] tabular-nums"
                              />
                            </div>

                            {/* Total Ligne */}
                            <div className="col-span-1 sm:col-span-2 text-right">
                              <label className="block text-[10px] font-bold uppercase text-[#595959] mb-1">
                                Total ligne
                              </label>
                              <div className="py-1.5 font-mono font-extrabold text-xs text-[#111111] dark:text-white tabular-nums">
                                {formatFCFA(netLine)}
                              </div>
                            </div>
                          </div>

                          {warehouses.length > 1 && (
                            <div className="flex items-center gap-2 pt-1 text-[11px] text-[#595959]">
                              <Building2 className="w-3 h-3 text-[#7A5C00] shrink-0" />
                              <span>Dépôt de sortie :</span>
                              <select
                                value={line.sourceWarehouseId}
                                onChange={(e) =>
                                  handleUpdateEditLine(line.rowKey, {
                                    sourceWarehouseId: e.target.value,
                                  })
                                }
                                className="px-2 py-0.5 text-[11px] font-semibold border border-[#E0E0E0] bg-[#F4F4F4] text-[#111111] focus:outline-none focus:border-[#FFCD11]"
                              >
                                {warehouses.map((w) => (
                                  <option key={w.id} value={w.id}>
                                    {w.name}
                                  </option>
                                ))}
                              </select>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* Section 3 : Remise globale & Règlement financier */}
                <div className="p-4 bg-[#F4F4F4] dark:bg-slate-800/50 border border-[#E0E0E0] dark:border-slate-700 space-y-3">
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pb-3 border-b border-[#E0E0E0] dark:border-slate-700">
                    <div>
                      <span className="block text-[10px] font-bold uppercase text-[#595959]">
                        Sous-total brut
                      </span>
                      <span className="font-mono font-bold text-sm text-[#111111] dark:text-white">
                        {formatFCFA(editFinancialSummary.subtotal)}
                      </span>
                    </div>

                    <div>
                      <label className="block text-[10px] font-bold uppercase text-[#595959] mb-1">
                        Remise globale suppl. (FCFA)
                      </label>
                      <NumericInput
                        min={0}
                        max={Math.max(0, editFinancialSummary.subtotal - editFinancialSummary.itemsDiscount)}
                        step={500}
                        value={editExtraDiscount}
                        onChange={(val) => setEditExtraDiscount(Math.max(0, Math.round(val)))}
                        placeholder="0"
                        className="w-full px-2.5 py-1.5 border border-[#E0E0E0] bg-white dark:bg-slate-800 font-mono font-bold text-xs text-rose-700 focus:outline-none focus:border-[#FFCD11]"
                      />
                    </div>

                    <div className="sm:text-right">
                      <span className="block text-[10px] font-bold uppercase text-[#7A5C00]">
                        Nouveau Montant Net Total
                      </span>
                      <span className="font-mono font-extrabold text-base text-[#111111] dark:text-white">
                        {formatFCFA(editFinancialSummary.totalAmount)}
                      </span>
                      {editFinancialSummary.totalAmount !== editFinancialSummary.previousNetAmount && (
                        <span className="block text-[10px] font-mono text-[#7A5C00]">
                          Ancien net : {formatFCFA(editFinancialSummary.previousNetAmount)}
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <div className="flex items-center justify-between mb-1">
                        <label className="text-[11px] font-bold text-[#595959] dark:text-slate-300 uppercase">
                          Montant Encaissé (FCFA)
                        </label>
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => setEditTotalPaid(0)}
                            className="px-1.5 py-0.5 text-[10px] font-bold bg-white border border-[#E0E0E0] hover:bg-[#FFF9DF] text-[#595959] cursor-pointer"
                          >
                            0 F (Crédit)
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditTotalPaid(editFinancialSummary.totalAmount)}
                            className="px-1.5 py-0.5 text-[10px] font-bold bg-[#FFCD11] hover:bg-[#E5B700] text-[#111111] cursor-pointer"
                          >
                            100% Soldé
                          </button>
                        </div>
                      </div>
                      <NumericInput
                        min={0}
                        max={editFinancialSummary.totalAmount}
                        step={500}
                        value={editTotalPaid}
                        onChange={(val) => setEditTotalPaid(val)}
                        placeholder="0"
                        className="w-full px-3 py-2 border border-[#E0E0E0] dark:border-slate-700 bg-white dark:bg-slate-800 font-mono font-bold text-emerald-700 dark:text-emerald-400 focus:outline-none focus:border-[#FFCD11]"
                      />
                    </div>

                    <div>
                      <label className="block text-[11px] font-bold text-[#595959] dark:text-slate-300 uppercase mb-1">
                        Mode d&apos;encaissement (Caisse)
                      </label>
                      <select
                        value={editPaymentMethod}
                        onChange={(e) => setEditPaymentMethod(e.target.value as PaymentMethod)}
                        disabled={editFinancialSummary.clampedPaid <= 0}
                        className="w-full px-3 py-2 border border-[#E0E0E0] dark:border-slate-700 bg-white dark:bg-slate-800 font-semibold disabled:opacity-50 focus:outline-none focus:border-[#FFCD11]"
                      >
                        <option value="ESPECES">Espèces (Tiroir)</option>
                        <option value="WAVE">Wave</option>
                        <option value="ORANGE_MONEY">Orange Money</option>
                        <option value="VIREMENT">Virement bancaire</option>
                        <option value="CARTE">Carte bancaire (TPE)</option>
                        <option value="DIRECTION">Direction / Boss (Hors caisse)</option>
                      </select>
                    </div>
                  </div>

                  <div className="flex flex-wrap justify-between items-center gap-2 text-xs pt-2 border-t border-[#E0E0E0] dark:border-slate-700">
                    <span className="text-[#595959] font-medium">
                      Reste dû (Créance client) :
                    </span>
                    <div className="flex items-center gap-2">
                      <span
                        className={`font-mono font-extrabold text-sm ${
                          editFinancialSummary.remainingDue > 0
                            ? 'text-rose-600'
                            : 'text-emerald-700'
                        }`}
                      >
                        {formatFCFA(editFinancialSummary.remainingDue)}
                      </span>
                      <span
                        className={`px-2 py-0.5 text-[10px] font-bold uppercase ${
                          editFinancialSummary.remainingDue <= 0
                            ? 'bg-emerald-100 text-emerald-800'
                            : editFinancialSummary.clampedPaid > 0
                            ? 'bg-[#FFF9DF] text-[#7A5C00] border border-[#E5C130]'
                            : 'bg-rose-100 text-rose-700'
                        }`}
                      >
                        {editFinancialSummary.remainingDue <= 0
                          ? 'Soldée'
                          : editFinancialSummary.clampedPaid > 0
                          ? 'Partielle'
                          : 'À crédit'}
                      </span>
                    </div>
                  </div>

                  <p className="text-[10px] text-[#595959]">
                    Les stocks des magasins concernés, les mouvements d&apos;ajustement, le journal de caisse et la créance client seront automatiquement synchronisés.
                  </p>
                </div>

                {/* Section 4 : Observations */}
                <div>
                  <label className="block text-[11px] font-bold text-[#595959] dark:text-slate-300 uppercase mb-1">
                    Motif de la modification / Observations
                  </label>
                  <textarea
                    rows={2}
                    value={editNotes}
                    onChange={(e) => setEditNotes(e.target.value)}
                    placeholder="Ex: Rectification du prix unitaire, correction de la quantité ou du mode de paiement..."
                    className="w-full px-3 py-2 border border-[#E0E0E0] dark:border-slate-700 bg-white dark:bg-slate-800 focus:outline-none focus:border-[#FFCD11]"
                  />
                </div>
              </div>

              {/* Footer */}
              <div className="px-5 py-3.5 bg-[#F4F4F4] dark:bg-slate-800/80 border-t border-[#E0E0E0] dark:border-slate-700 flex items-center justify-end gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => setSaleToEdit(null)}
                  className="px-4 py-2 text-[#111111] dark:text-slate-300 bg-white dark:bg-slate-900 border border-[#E0E0E0] hover:bg-[#E0E0E0]/50 font-semibold cursor-pointer"
                >
                  Annuler
                </button>
                <button
                  type="submit"
                  className="px-5 py-2 bg-[#FFCD11] hover:bg-[#E5B700] text-[#111111] font-bold cursor-pointer inline-flex items-center gap-1.5"
                >
                  <Check className="w-4 h-4" />
                  <span>Enregistrer toutes les modifications</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL RETOUR DE PIÈCES & AVOIR CLIENT */}
      {saleForReturn && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-xs animate-in fade-in">
          <div className="bg-white dark:bg-slate-900 rounded-2xl max-w-xl w-full p-6 shadow-2xl border border-slate-200 dark:border-slate-800 space-y-4 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100 dark:border-slate-800">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-lg bg-[#FFCD11] text-[#111111] flex items-center justify-center font-bold">
                  <Undo2 className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-slate-900 dark:text-white">
                    Retour de pièce(s) — Remboursement ou Avoir
                  </h3>
                  <p className="text-xs text-slate-500">
                    Vente {saleForReturn.receiptNumber} · Client : {saleForReturn.customerName}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setSaleForReturn(null)}
                className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 rounded-lg"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {returnError && (
              <div className="p-3 bg-rose-50 border border-rose-200 text-rose-700 rounded-lg text-xs font-medium">
                {returnError}
              </div>
            )}

            {(() => {
              const returnCreditInfo = getEffectiveSaleCreditInfo(saleForReturn, saleCreditMap);
              if (returnCreditInfo.effectiveRemainingDue <= 0) return null;
              return (
                <div className="p-3 bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-700/60 rounded-xl text-xs space-y-1">
                  <div className="flex items-center gap-1.5 font-bold text-amber-900 dark:text-amber-200">
                    <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                    <span>
                      Vente à crédit / Solde restant dû :{' '}
                      {formatFCFA(returnCreditInfo.effectiveRemainingDue)}
                    </span>
                  </div>
                  <p className="text-[11px] text-amber-800 dark:text-amber-300 leading-relaxed">
                    Cette vente comporte une créance en cours. La valeur des pièces retournées sera <strong>d&apos;abord déduite de la créance due par le client</strong>. Seul l&apos;éventuel surplus pourra faire l&apos;objet d&apos;un remboursement ou d&apos;un avoir.
                  </p>
                </div>
              );
            })()}

            <form onSubmit={handleExecuteReturn} className="space-y-4 text-xs">
              <div>
                <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-300 uppercase mb-2">
                  1. Sélection des articles à retourner et quantités
                </label>

                <div className="space-y-2 border border-slate-200 dark:border-slate-700 rounded-xl p-3 bg-slate-50/50 dark:bg-slate-800/40">
                  {(() => {
                    const returnEffective = getEffectiveSaleItems(saleForReturn);
                    return saleForReturn.items.map((it, idx) => {
                      const lineKey = String(idx);
                      const sel = returnItemSelections[lineKey] || {
                        selected: false,
                        quantity: 0,
                        reason: 'CUSTOMER_RETRACTION' as const,
                        detail: '',
                      };

                      const alreadyReturned = returnEffective.returnedQtyByItemIndex[idx] || 0;
                      const maxReturnable = Math.max(0, it.quantity - alreadyReturned);

                      return (
                        <div
                          key={`${it.articleId}-${idx}`}
                          className={`p-3 rounded-lg border transition-all ${
                            sel.selected
                              ? 'bg-white dark:bg-slate-800 border-[#E5C130] dark:border-[#FFCD11]/40 shadow-2xs'
                              : 'bg-white/60 dark:bg-slate-900/60 border-slate-200 dark:border-slate-800 opacity-70'
                          }`}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <label className="flex items-start gap-2.5 cursor-pointer flex-1">
                              <input
                                type="checkbox"
                                checked={sel.selected}
                                disabled={maxReturnable <= 0}
                                onChange={(e) => {
                                  setReturnItemSelections((prev) => ({
                                    ...prev,
                                    [lineKey]: {
                                      ...sel,
                                      selected: e.target.checked,
                                      quantity: e.target.checked
                                        ? sel.quantity > 0
                                          ? sel.quantity
                                          : 1
                                        : 0,
                                    },
                                  }));
                                }}
                                className="mt-1 rounded text-[#7A5C00] focus:ring-[#FFCD11]"
                              />
                              <div>
                                <div className="flex items-center gap-1.5 flex-wrap">
                                  <span className="font-mono font-bold text-slate-900 dark:text-white">
                                    {it.mainReference}
                                  </span>
                                  {it.brand && (
                                    <span className="text-[10px] font-semibold px-1.5 py-0.5 bg-slate-100 dark:bg-slate-700 text-slate-600 dark:text-slate-300 rounded">
                                      {it.brand}
                                    </span>
                                  )}
                                </div>
                                <span className="block font-cormorant text-[15px] font-semibold text-slate-600 dark:text-slate-300 leading-tight">
                                  {it.designation}
                                </span>
                                {(() => {
                                  const returnArt = articles.find((a) => a.id === it.articleId);
                                  const desc = returnArt?.description || returnArt?.notes;
                                  return desc ? (
                                    <span
                                      className="block text-[11px] text-slate-500 dark:text-slate-400 leading-snug mt-0.5"
                                      title={desc}
                                    >
                                      {desc}
                                    </span>
                                  ) : null;
                                })()}
                                <span className="text-[10px] text-slate-400 font-mono">
                                  {(() => {
                                    const { netUnitPrice } = getSaleItemReturnRefund(
                                      saleForReturn,
                                      it,
                                      it.quantity
                                    );
                                    return (
                                      <>
                                        Vendu : {it.quantity} {it.unit} à {formatFCFA(netUnitPrice)}
                                        {netUnitPrice < it.unitPrice && (
                                          <span className="text-amber-600 ml-1">
                                            (net après remise · brut : {formatFCFA(it.unitPrice)})
                                          </span>
                                        )}
                                        {alreadyReturned > 0
                                          ? ` (Déjà retourné : ${alreadyReturned})`
                                          : ''}
                                      </>
                                    );
                                  })()}
                                </span>
                              </div>
                            </label>

                            {maxReturnable > 0 ? (
                              <div className="flex items-center gap-1 shrink-0">
                                <span className="text-[10px] text-slate-400 font-semibold">
                                  Qte retour :
                                </span>
                                <NumericInput
                                  min={1}
                                  max={maxReturnable}
                                  disabled={!sel.selected}
                                  value={sel.quantity}
                                  onChange={(val) => {
                                    const clamped = Math.max(
                                      1,
                                      Math.min(maxReturnable, Math.floor(val))
                                    );
                                    setReturnItemSelections((prev) => ({
                                      ...prev,
                                      [lineKey]: { ...sel, quantity: clamped },
                                    }));
                                  }}
                                  placeholder="1"
                                  className="w-16 px-2 py-1 text-center font-mono font-bold border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-800"
                                />
                              </div>
                            ) : (
                              <span className="text-[10px] font-bold text-slate-400">
                                Totalement retourné
                              </span>
                            )}
                          </div>

                          {sel.selected && (
                            <div className="mt-2.5 pt-2 border-t border-slate-100 dark:border-slate-800 space-y-2 text-[11px]">
                              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                                <div>
                                  <span className="text-slate-500 font-medium block mb-0.5">
                                    Motif du retour :
                                  </span>
                                  <select
                                    value={sel.reason}
                                    onChange={(e) => {
                                      setReturnItemSelections((prev) => ({
                                        ...prev,
                                        [lineKey]: { ...sel, reason: e.target.value as any },
                                      }));
                                    }}
                                    className="w-full px-2 py-1 border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-800"
                                  >
                                    <option value="CUSTOMER_RETRACTION">
                                      Rétractation / Non utilisé (Réintégré au stock)
                                    </option>
                                    <option value="WRONG_ITEM">
                                      Erreur de référence / Incompatible (Réintégré au stock)
                                    </option>
                                    <option value="DEFECTIVE">
                                      Pièce défectueuse / Problème usine (NON réintégrée au stock)
                                    </option>
                                    <option value="OTHER">Autre motif (Réintégré au stock)</option>
                                  </select>
                                </div>

                                <div>
                                  <span className="text-slate-500 font-medium block mb-0.5">
                                    Précision (optionnelle) :
                                  </span>
                                  <input
                                    type="text"
                                    value={sel.detail}
                                    placeholder="Détail du problème..."
                                    onChange={(e) => {
                                      setReturnItemSelections((prev) => ({
                                        ...prev,
                                        [lineKey]: { ...sel, detail: e.target.value },
                                      }));
                                    }}
                                    className="w-full px-2 py-1 border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-800"
                                  />
                                </div>
                              </div>

                              {sel.reason === 'DEFECTIVE' ? (
                                <div className="px-2.5 py-1.5 rounded-md bg-amber-50 border border-amber-200 text-amber-900 font-semibold text-[10px] flex items-center gap-1.5">
                                  <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                                  <span>
                                    Pièce défectueuse : le stock physique disponible ne sera PAS augmenté (le remboursement ou avoir client reste pris en compte).
                                  </span>
                                </div>
                              ) : (
                                <div className="px-2.5 py-1.5 rounded-md bg-emerald-50 border border-emerald-200 text-emerald-800 font-medium text-[10px] flex items-center gap-1.5">
                                  <CheckCircle2 className="w-3 h-3 text-emerald-600 shrink-0" />
                                  <span>
                                    Cette pièce sera réintégrée au stock physique disponible.
                                  </span>
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    });
                  })()}
                </div>
              </div>

              {/* Magasin de retour et mode de remboursement */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-300 uppercase mb-1">
                    Magasin de retour *
                  </label>
                  <select
                    value={returnWarehouseId}
                    onChange={(e) => setReturnWarehouseId(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 font-medium"
                  >
                    {warehouses.map((w) => (
                      <option key={w.id} value={w.id}>
                        {w.code} - {w.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-300 uppercase mb-1">
                    Mode de remboursement ou Avoir *
                  </label>
                  <select
                    value={returnMethod}
                    onChange={(e) => setReturnMethod(e.target.value as any)}
                    className="w-full px-3 py-2 border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 font-medium"
                  >
                    <option value="ESPECES">Remboursement Espèces immédiat (Sortie de caisse)</option>
                    <option value="WAVE">Remboursement Wave (Sortie Wave)</option>
                    <option value="ORANGE_MONEY">Remboursement Orange Money (Sortie OM)</option>
                    <option value="AVOIR_CLIENT">Avoir / Crédit sur compte client</option>
                    <option value="RETOUR_STOCK_SEUL">Retour stock seul (sans remboursement ni avoir)</option>
                  </select>
                </div>
              </div>

              {/* Calcul du montant du remboursement ou de l'avoir et déduction créance */}
              {(() => {
                const rawRefundEst = Object.entries(returnItemSelections).reduce(
                  (sum, [idxKey, val]) => {
                    if (!val.selected || val.quantity <= 0) return sum;
                    const lineIdx = Number(idxKey);
                    const item = Number.isInteger(lineIdx) ? saleForReturn.items[lineIdx] : undefined;
                    if (!item) return sum;
                    return sum + getSaleItemReturnRefund(saleForReturn, item, val.quantity).lineRefund;
                  },
                  0
                );
                const previousReturnedTotal = (saleForReturn.returns || []).reduce(
                  (s, r) => s + (Number(r.totalRefundAmount) || 0),
                  0
                );
                const maxRemainingRefundable = Math.max(
                  0,
                  (Number(saleForReturn.totalAmount) || 0) - previousReturnedTotal
                );
                const totalRefundEst = Math.min(rawRefundEst, maxRemainingRefundable);

                const returnCreditInfo = getEffectiveSaleCreditInfo(saleForReturn, saleCreditMap);
                const currentDebt = Math.max(0, returnCreditInfo.effectiveRemainingDue || 0);
                const debtDeductionEst = Math.min(currentDebt, totalRefundEst);
                const surplusRefundEst = Math.max(0, totalRefundEst - debtDeductionEst);
                const remainingDebtAfterEst = Math.max(0, currentDebt - debtDeductionEst);
                const isDirectRefund =
                  returnMethod === 'ESPECES' ||
                  returnMethod === 'WAVE' ||
                  returnMethod === 'ORANGE_MONEY';

                return (
                  <div className="p-3.5 bg-[#FFF9DF] dark:bg-[#FFCD11]/10 rounded-xl border border-[#E5C130] dark:border-[#FFCD11]/30 space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] text-[#111111] dark:text-[#FFCD11] font-bold">
                        Valeur totale des pièces retournées :
                      </span>
                      <span className="text-base font-mono font-black text-[#111111] dark:text-white">
                        {formatFCFA(totalRefundEst)}
                      </span>
                    </div>

                    {currentDebt > 0 && (
                      <div className="pt-2 border-t border-[#E5C130] dark:border-[#FFCD11]/30 space-y-1.5 text-[11px]">
                        <div className="flex justify-between items-center text-amber-900 dark:text-amber-300 font-semibold">
                          <span>Déduction directe sur la créance de cette facture :</span>
                          <span className="font-mono font-bold">- {formatFCFA(debtDeductionEst)}</span>
                        </div>
                        <div className="flex justify-between items-center text-slate-600 dark:text-slate-400">
                          <span>Reste dû sur la vente après retour :</span>
                          <span className="font-mono font-bold">{formatFCFA(remainingDebtAfterEst)}</span>
                        </div>
                      </div>
                    )}

                    <div className="flex justify-between items-center font-bold pt-1.5 border-t border-dashed border-[#E5C130] dark:border-[#FFCD11]/30 text-[11px]">
                      <span className="text-slate-800 dark:text-slate-200">
                        {returnMethod === 'AVOIR_CLIENT'
                          ? 'Montant comptabilisé en Avoir client :'
                          : isDirectRefund
                          ? `Montant à rembourser au client (${returnMethod}) :`
                          : 'Montant financier :'}
                      </span>
                      <span
                        className={`font-mono text-xs ${
                          returnMethod === 'AVOIR_CLIENT'
                            ? 'text-[#7A5C00] font-black'
                            : isDirectRefund && surplusRefundEst > 0
                            ? 'text-rose-700 font-black'
                            : 'text-slate-600'
                        }`}
                      >
                        {returnMethod === 'RETOUR_STOCK_SEUL'
                          ? '0 FCFA'
                          : surplusRefundEst > 0
                          ? formatFCFA(surplusRefundEst)
                          : '0 FCFA (Imputé sur la créance)'}
                      </span>
                    </div>

                    <div className="text-[10px] text-[#7A5C00] dark:text-[#FFCD11]">
                      {returnMethod === 'RETOUR_STOCK_SEUL'
                        ? 'Retour stock seul sans remboursement ni avoir.'
                        : isDirectRefund
                        ? '✓ Remboursement direct au client : ce montant est déduit de l’encaissement et n’est PAS comptabilisé dans les avoirs.'
                        : '✓ Avoir client : ce montant est crédité en avoir sur le compte du client.'}
                    </div>
                  </div>
                );
              })()}

              <div>
                <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-300 uppercase mb-1">
                  Observations générales du retour
                </label>
                <input
                  type="text"
                  value={returnNotes}
                  onChange={(e) => setReturnNotes(e.target.value)}
                  placeholder="Ex: Pièce retournée propre dans son carton d'origine..."
                  className="w-full px-3 py-2 border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800"
                />
              </div>

              <div className="pt-2 flex justify-end gap-2 border-t border-slate-100 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setSaleForReturn(null)}
                  className="px-4 py-2 text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg font-semibold cursor-pointer"
                >
                  Annuler
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 bg-[#FFCD11] hover:bg-[#E5B700] text-[#111111] font-bold rounded-lg shadow-xs cursor-pointer inline-flex items-center gap-1.5"
                >
                  <Check className="w-4 h-4" />
                  <span>Valider le retour</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* BON DE RETOUR — REMBOURSEMENT OU AVOIR CLIENT (PRINTABLE) */}
      {completedReturnRecord && (() => {
        const isAvoirSlip = completedReturnRecord.refundMethod === 'AVOIR_CLIENT';
        const isRefundSlip =
          completedReturnRecord.refundMethod === 'ESPECES' ||
          completedReturnRecord.refundMethod === 'WAVE' ||
          completedReturnRecord.refundMethod === 'ORANGE_MONEY';
        const slipTitle = isAvoirSlip
          ? 'BON DE RETOUR & AVOIR CLIENT'
          : isRefundSlip
          ? 'BON DE RETOUR & REMBOURSEMENT CLIENT'
          : 'BON DE RETOUR STOCK';

        return (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-xs animate-in fade-in">
            <div className="bg-white dark:bg-slate-900 rounded-2xl max-w-lg w-full p-6 shadow-2xl border border-slate-200 dark:border-slate-800 space-y-4">
              <div className="flex items-center justify-between pb-3 border-b border-slate-100 dark:border-slate-800 print:hidden">
                <div className="flex items-center gap-2">
                  <CheckCircle2 className="w-5 h-5 text-emerald-600" />
                  <h3 className="text-base font-bold text-slate-900 dark:text-white">
                    {isAvoirSlip
                      ? 'Retour & Avoir client enregistrés'
                      : isRefundSlip
                      ? 'Retour & Remboursement client enregistrés'
                      : 'Retour enregistré avec succès'}
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => setCompletedReturnRecord(null)}
                  className="p-1 text-slate-400 hover:text-slate-700 rounded-lg cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {/* Printable Slip */}
              <div
                id="printable-return-slip"
                className="p-4 bg-white text-black rounded-xl border border-slate-300 text-[13px] leading-snug space-y-3 font-sans font-semibold"
              >
                <div className="text-center pb-2.5 border-b-2 border-dashed border-black">
                  <h4 className="font-black text-base uppercase text-black">
                    {getCompanyDisplayName(companyInfo, 'invoicesAndReceipts', 'WKRLI')}
                  </h4>
                  <p className="text-xs font-extrabold text-black uppercase mt-0.5">{slipTitle}</p>
                  <p className="text-xs font-black font-mono text-black mt-1">N° : {completedReturnRecord.returnNumber}</p>
                  <p className="text-xs font-bold text-black">Vente liée : {completedReturnRecord.saleReceiptNumber}</p>
                </div>

                <div className="grid grid-cols-2 gap-1.5 text-xs text-black">
                  <div><span className="font-bold">Date :</span> <strong className="font-extrabold">{formatDateTime(completedReturnRecord.date)}</strong></div>
                  <div><span className="font-bold">Client :</span> <strong className="font-black">{completedReturnRecord.customerName}</strong></div>
                  <div><span className="font-bold">Dépôt :</span> <strong className="font-extrabold">{completedReturnRecord.warehouseName}</strong></div>
                  <div><span className="font-bold">Opérateur :</span> <strong className="font-extrabold">{completedReturnRecord.userName}</strong></div>
                </div>

                <div className="pt-2 border-t-2 border-dashed border-black space-y-2">
                  <div className="font-black text-xs text-black uppercase">Articles retournés :</div>
                  {completedReturnRecord.items.map((it, idx) => (
                    <div key={idx} className="flex justify-between items-start gap-2 text-xs py-1 border-b border-dotted border-black last:border-b-0">
                      <div className="min-w-0">
                        <strong className="font-black">{it.quantity}x</strong> <span className="font-black font-mono">{it.mainReference}</span> {it.brand ? `(${it.brand})` : ''}
                        <span className="block text-[11px] font-bold text-black">
                          Motif : {it.reason === 'DEFECTIVE' ? 'Défectueux — Non réintégré' : `${it.reason} — Réintégré`}
                        </span>
                      </div>
                      <span className="font-black font-mono whitespace-nowrap">{formatFCFA(it.totalRefund)}</span>
                    </div>
                  ))}
                </div>

                <div className="pt-2 border-t-2 border-black space-y-1.5">
                  <div className="flex justify-between items-center text-xs font-bold text-black">
                    <span>Valeur totale pièces retournées :</span>
                    <span className="font-mono font-black">{formatFCFA(completedReturnRecord.totalRefundAmount)}</span>
                  </div>
                  {completedReturnRecord.debtDeducted !== undefined && completedReturnRecord.debtDeducted > 0 && (
                    <div className="flex justify-between items-center text-xs text-black font-extrabold">
                      <span>Déduction sur créance client :</span>
                      <span className="font-mono font-black">- {formatFCFA(completedReturnRecord.debtDeducted)}</span>
                    </div>
                  )}
                  <div className="flex justify-between items-center text-sm font-black text-black pt-1.5 border-t-2 border-dashed border-black">
                    <span>
                      {isAvoirSlip
                        ? 'AVOIR CLIENT CRÉDITÉ :'
                        : isRefundSlip && completedReturnRecord.cashRefunded && completedReturnRecord.cashRefunded > 0
                        ? `REMBOURSÉ (${completedReturnRecord.refundMethod}) :`
                        : 'IMPUTATION SUR CRÉANCE :'}
                    </span>
                    <span className="font-mono font-black text-black">
                      {completedReturnRecord.cashRefunded && completedReturnRecord.cashRefunded > 0
                        ? formatFCFA(completedReturnRecord.cashRefunded)
                        : '0 FCFA (Dette allégée)'}
                    </span>
                  </div>
                </div>

                <div className="text-xs font-bold text-black pt-1">
                  Modalité :{' '}
                  <strong className="font-black">
                    {isAvoirSlip
                      ? 'Avoir sur compte client'
                      : isRefundSlip
                      ? `Remboursement ${completedReturnRecord.refundMethod}`
                      : 'Retour stock seul'}
                  </strong>
                  {completedReturnRecord.notes ? ` · Note : ${completedReturnRecord.notes}` : ''}
                </div>
              </div>

              <div className="pt-2 flex flex-wrap justify-end gap-2 print:hidden">
                <button
                  type="button"
                  onClick={() => printElementById('printable-return-slip', 'TICKET_80MM')}
                  className="px-4 py-2 bg-slate-900 hover:bg-slate-800 text-amber-400 font-bold rounded-lg text-xs shadow-xs cursor-pointer inline-flex items-center gap-1.5"
                >
                  <Printer className="w-4 h-4" />
                  <span>{isAvoirSlip ? "Imprimer l'Avoir" : 'Imprimer le Bon de Retour'}</span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    downloadElementAsPdf(
                      'printable-return-slip',
                      `${isAvoirSlip ? 'Avoir' : 'Remboursement'}_${completedReturnRecord.returnNumber}`,
                      'TICKET_80MM'
                    )
                  }
                  className="px-4 py-2 bg-emerald-600 hover:bg-emerald-500 text-white font-bold rounded-lg text-xs shadow-xs cursor-pointer inline-flex items-center gap-1.5"
                >
                  <Download className="w-4 h-4" />
                  <span>Télécharger PDF</span>
                </button>
                <button
                  type="button"
                  onClick={() => setCompletedReturnRecord(null)}
                  className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-800 font-semibold rounded-lg text-xs cursor-pointer"
                >
                  Fermer
                </button>
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
};
