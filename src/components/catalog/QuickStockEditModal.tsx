import React, { useState, useEffect, useMemo } from 'react';
import { Article, PACKAGING_SUGGESTIONS } from '../../types';
import { useStock } from '../../context/StockContext';
import {
  getEffectiveArticleBrandOffers,
  getWarehouseBrandLocationSlots,
  stripWarehousePrefix,
  getBrandInvoiceNumber,
  cleanBrandName,
  isVirtualLegacySlotId,
} from '../../utils/articleHelpers';
import { formatAED, formatFCFA } from '../../utils/formatters';
import {
  X,
  MapPin,
  Boxes,
  DollarSign,
  Tag,
  CheckCircle2,
  AlertCircle,
  Plus,
  Minus,
  Building2,
  Trash2,
  Package,
} from 'lucide-react';
import { NumericInput } from '../common/NumericInput';

interface QuickStockEditModalProps {
  article: Article | null;
  initialBrand?: string;
  warehouseId?: string | null;
  onClose: () => void;
  onSaved?: (message: string) => void;
}

interface BrandSlotDraft {
  slotId: string;
  originalBrandKey: string;
  brandName: string;
  originalPurchasePrice: number;
  purchasePrice: number;
  originalSalePrice: number;
  salePrice: number;
  isNew?: boolean;
}

interface LocationSlotDraft {
  id: string;
  packaging: string;
  originalPackaging: string;
  location: string;
  originalLocation: string;
  quantity: number;
  originalQty: number;
  invoiceNumber: string;
  originalInvoice: string;
  isNew?: boolean;
}

interface CellDraft {
  slots: LocationSlotDraft[];
  originalSlotsCount: number;
  originalQty: number;
  invoiceNumber: string;
  originalInvoice: string;
}

const makeCellKey = (whId: string, slotId: string) => `${whId}__${slotId}`;

const getCellTotalQty = (cell?: CellDraft): number => {
  if (!cell) return 0;
  return cell.slots.reduce((sum, sl) => sum + Math.max(0, Number(sl.quantity) || 0), 0);
};

export const QuickStockEditModal: React.FC<QuickStockEditModalProps> = ({
  article: propArticle,
  initialBrand,
  warehouseId,
  onClose,
  onSaved,
}) => {
  const { articles, stocks, warehouses, quickUpdateArticleStocks } = useStock();

  const article = propArticle
    ? articles.find((a) => a.id === propArticle.id) || propArticle
    : null;

  const [activeWarehouseId, setActiveWarehouseId] = useState<string>('');
  const [activeSlotId, setActiveSlotId] = useState<string>('');
  const [brandSlots, setBrandSlots] = useState<BrandSlotDraft[]>([]);
  const [cellDrafts, setCellDrafts] = useState<Record<string, CellDraft>>({});
  const [removedBrandKeys, setRemovedBrandKeys] = useState<string[]>([]);
  const [newBrandCounter, setNewBrandCounter] = useState<number>(1);
  const [newLocCounter, setNewLocCounter] = useState<number>(1);
  const [error, setError] = useState<string>('');

  const allCatalogBrands = useMemo(() => {
    const set = new Set<string>();
    articles.forEach((a) => {
      const b = cleanBrandName(a.brand);
      if (b) set.add(b);
      a.brandOffers?.forEach((bo) => {
        const ob = cleanBrandName(bo.brand);
        if (ob) set.add(ob);
      });
    });
    stocks.forEach((s) => {
      if (s.brandBreakdown) {
        Object.keys(s.brandBreakdown).forEach((k) => {
          const kb = cleanBrandName(k);
          if (kb) set.add(kb);
        });
      }
      s.locationSlots?.forEach((sl) => {
        const kb = cleanBrandName(sl.brand);
        if (kb) set.add(kb);
      });
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [articles, stocks]);

  // Initialize complete multi-warehouse, multi-brand & multi-location draft buffers ONCE when opening
  useEffect(() => {
    if (!article) return;

    const artStocks = stocks.filter((s) => s.articleId === article.id);
    const offers = getEffectiveArticleBrandOffers(article, artStocks);

    const isMultiBrand = offers.length > 1;
    const initialSlots: BrandSlotDraft[] = offers.map((o, idx) => {
      const cleanName = cleanBrandName(o.brand);
      const initPurchase =
        o.purchasePrice !== undefined
          ? o.purchasePrice
          : isMultiBrand
          ? 0
          : article.purchasePrice ?? 0;
      const initSale =
        o.salePrice !== undefined ? o.salePrice : isMultiBrand ? 0 : article.salePrice ?? 0;
      return {
        slotId: `existing_${idx}_${cleanName.toLowerCase() || 'default'}`,
        originalBrandKey: cleanName,
        brandName: cleanName,
        originalPurchasePrice: initPurchase,
        purchasePrice: initPurchase,
        originalSalePrice: initSale,
        salePrice: initSale,
        isNew: false,
      };
    });

    if (initialSlots.length === 0) {
      const fallbackBrand = cleanBrandName(article.brand);
      initialSlots.push({
        slotId: 'existing_0_default',
        originalBrandKey: fallbackBrand,
        brandName: fallbackBrand,
        originalPurchasePrice: article.purchasePrice ?? 0,
        purchasePrice: article.purchasePrice ?? 0,
        originalSalePrice: article.salePrice ?? 0,
        salePrice: article.salePrice ?? 0,
        isNew: false,
      });
    }

    const initialCells: Record<string, CellDraft> = {};
    for (const wh of warehouses) {
      const stForWh = artStocks.find((s) => s.warehouseId === wh.id);
      for (const slot of initialSlots) {
        const rawInv = getBrandInvoiceNumber(
          artStocks,
          article,
          slot.originalBrandKey,
          wh.id
        );
        const cleanInv = rawInv === '-' ? '' : rawInv;

        const existingLocSlots = getWarehouseBrandLocationSlots(
          stForWh,
          article,
          slot.originalBrandKey,
          wh.name,
          warehouses
        );

        const locDrafts: LocationSlotDraft[] = existingLocSlots.map((ls) => {
          const pureShelf = stripWarehousePrefix(ls.location, warehouses, wh.name);
          const cleanLoc = pureShelf === 'Non renseigné' ? '' : pureShelf;
          const cleanPkg = (ls.packaging || '').trim();
          const slotInv = (ls.invoiceNumber || cleanInv || '').trim();
          return {
            id: ls.id,
            packaging: cleanPkg,
            originalPackaging: cleanPkg,
            location: cleanLoc,
            originalLocation: cleanLoc,
            quantity: Math.max(0, Number(ls.quantity) || 0),
            originalQty: Math.max(0, Number(ls.quantity) || 0),
            invoiceNumber: slotInv,
            originalInvoice: slotInv,
            isNew: false,
          };
        });

        const totalQty = locDrafts.reduce((s, d) => s + d.quantity, 0);

        initialCells[makeCellKey(wh.id, slot.slotId)] = {
          slots: locDrafts,
          originalSlotsCount: locDrafts.length,
          originalQty: totalQty,
          invoiceNumber: cleanInv,
          originalInvoice: cleanInv,
        };
      }
    }

    setBrandSlots(initialSlots);
    setCellDrafts(initialCells);
    setRemovedBrandKeys([]);
    setNewBrandCounter(1);
    setNewLocCounter(1);
    setError('');

    const cleanInitBrand = cleanBrandName(initialBrand).toLowerCase();
    const matchedSlot =
      (cleanInitBrand
        ? initialSlots.find((s) => s.brandName.toLowerCase() === cleanInitBrand)
        : undefined) || initialSlots[0];
    setActiveSlotId(matchedSlot?.slotId || '');

    if (warehouseId && warehouseId !== 'ALL') {
      setActiveWarehouseId(warehouseId);
    } else {
      const stockWithQty = artStocks.find((s) => s.quantity > 0);
      const anyStockForArt = artStocks[0];
      const defaultWh =
        stockWithQty?.warehouseId ||
        anyStockForArt?.warehouseId ||
        warehouses.find((w) => w.isDefault)?.id ||
        warehouses[0]?.id ||
        '';
      setActiveWarehouseId(defaultWh);
    }
  }, [article?.id, initialBrand, warehouseId]);

  if (!article) return null;

  const activeWarehouse =
    warehouses.find((w) => w.id === activeWarehouseId) ||
    warehouses.find((w) => w.isDefault) ||
    warehouses[0];

  const activeSlot =
    brandSlots.find((s) => s.slotId === activeSlotId) || brandSlots[0];

  const activeCellKey =
    activeWarehouse && activeSlot
      ? makeCellKey(activeWarehouse.id, activeSlot.slotId)
      : '';

  const fallbackCell: CellDraft = {
    slots: [
      {
        id: '__default__',
        packaging: '',
        originalPackaging: '',
        location: '',
        originalLocation: '',
        quantity: 0,
        originalQty: 0,
        invoiceNumber: '',
        originalInvoice: '',
        isNew: true,
      },
    ],
    originalSlotsCount: 1,
    originalQty: 0,
    invoiceNumber: '',
    originalInvoice: '',
  };

  const activeCell: CellDraft = (activeCellKey && cellDrafts[activeCellKey]) || fallbackCell;

  const updateActiveSlot = (updates: Partial<BrandSlotDraft>) => {
    if (!activeSlot) return;
    setBrandSlots((prev) =>
      prev.map((s) => (s.slotId === activeSlot.slotId ? { ...s, ...updates } : s))
    );
  };

  const updateLocationSlot = (locId: string, updates: Partial<LocationSlotDraft>) => {
    if (!activeCellKey) return;
    setCellDrafts((prev) => {
      const current = prev[activeCellKey] || fallbackCell;
      return {
        ...prev,
        [activeCellKey]: {
          ...current,
          slots: current.slots.map((sl) => (sl.id === locId ? { ...sl, ...updates } : sl)),
        },
      };
    });
  };

  const handleAddLocationSlot = () => {
    if (!activeCellKey) return;
    const nextIdx = newLocCounter;
    setNewLocCounter((c) => c + 1);
    const newLocId = `__NEW_LOC__${nextIdx}`;

    setCellDrafts((prev) => {
      const current = prev[activeCellKey] || fallbackCell;
      const existingPkgs = new Set(
        current.slots.map((sl) => sl.packaging.trim().toLowerCase()).filter(Boolean)
      );
      let suggestedPkg = '';
      if (current.slots.length === 1 && !current.slots[0].packaging.trim()) {
        suggestedPkg = 'Paquet';
      } else if (!existingPkgs.has('paquet')) {
        suggestedPkg = 'Paquet';
      } else if (!existingPkgs.has('sachet')) {
        suggestedPkg = 'Sachet';
      }

      return {
        ...prev,
        [activeCellKey]: {
          ...current,
          slots: [
            ...current.slots,
            {
              id: newLocId,
              packaging: suggestedPkg,
              originalPackaging: '',
              location: '',
              originalLocation: '',
              quantity: 0,
              originalQty: 0,
              invoiceNumber: current.invoiceNumber || '',
              originalInvoice: '',
              isNew: true,
            },
          ],
        },
      };
    });
    setError('');
  };

  const handleRemoveLocationSlot = (locDraft: LocationSlotDraft) => {
    if (!activeCellKey) return;
    if (activeCell.slots.length <= 1) return;
    if (!locDraft.isNew && locDraft.quantity > 0) {
      setError(
        'Mettez d’abord la quantité de cet emplacement à 0 avant de le supprimer.'
      );
      return;
    }
    setError('');
    setCellDrafts((prev) => {
      const current = prev[activeCellKey];
      if (!current || current.slots.length <= 1) return prev;
      return {
        ...prev,
        [activeCellKey]: {
          ...current,
          slots: current.slots.filter((sl) => sl.id !== locDraft.id),
        },
      };
    });
  };

  const handleAddNewBrandSlot = () => {
    const newId = `__NEW__${newBrandCounter}`;
    setNewBrandCounter((c) => c + 1);

    const newSlot: BrandSlotDraft = {
      slotId: newId,
      originalBrandKey: newId,
      brandName: '',
      originalPurchasePrice: 0,
      purchasePrice: 0,
      originalSalePrice: 0,
      salePrice: 0,
      isNew: true,
    };

    setBrandSlots((prev) => [...prev, newSlot]);
    setCellDrafts((prev) => {
      const next = { ...prev };
      for (const wh of warehouses) {
        next[makeCellKey(wh.id, newId)] = {
          slots: [
            {
              id: `__NEW_LOC__${wh.id}__${newId}`,
              packaging: '',
              originalPackaging: '',
              location: '',
              originalLocation: '',
              quantity: 0,
              originalQty: 0,
              invoiceNumber: '',
              originalInvoice: '',
              isNew: true,
            },
          ],
          originalSlotsCount: 1,
          originalQty: 0,
          invoiceNumber: '',
          originalInvoice: '',
        };
      }
      return next;
    });
    setActiveSlotId(newId);
    setError('');
  };

  const getSlotTotalQty = (slotId: string): { originalTotal: number; draftTotal: number } => {
    let originalTotal = 0;
    let draftTotal = 0;
    for (const wh of warehouses) {
      const c = cellDrafts[makeCellKey(wh.id, slotId)];
      if (c) {
        originalTotal += Math.max(0, Number(c.originalQty) || 0);
        draftTotal += getCellTotalQty(c);
      }
    }
    return { originalTotal, draftTotal };
  };

  const handleRemoveBrandSlot = (slot: BrandSlotDraft) => {
    setError('');
    if (!slot.isNew) {
      const { originalTotal, draftTotal } = getSlotTotalQty(slot.slotId);
      if (originalTotal > 0 || draftTotal > 0) {
        setError(
          `Impossible de supprimer la marque « ${slot.brandName.trim() || 'Sans marque'} » : son stock total doit être à 0 dans tous les magasins.`
        );
        return;
      }
      const origKey = cleanBrandName(slot.originalBrandKey);
      setRemovedBrandKeys((prev) => {
        const lower = origKey.toLowerCase();
        if (prev.some((k) => cleanBrandName(k).toLowerCase() === lower)) return prev;
        return [...prev, origKey];
      });
    }

    const remaining = brandSlots.filter((s) => s.slotId !== slot.slotId);
    if (remaining.length === 0) {
      const fallbackId = `__UNBRANDED_FALLBACK__${newBrandCounter}`;
      setNewBrandCounter((c) => c + 1);
      const fallbackSlot: BrandSlotDraft = {
        slotId: fallbackId,
        originalBrandKey: `__NEW__${fallbackId}`,
        brandName: '',
        originalPurchasePrice: slot.purchasePrice,
        purchasePrice: slot.purchasePrice,
        originalSalePrice: slot.salePrice,
        salePrice: slot.salePrice,
        isNew: false,
      };
      setBrandSlots([fallbackSlot]);
      setCellDrafts((prev) => {
        const next = { ...prev };
        for (const wh of warehouses) {
          delete next[makeCellKey(wh.id, slot.slotId)];
          next[makeCellKey(wh.id, fallbackId)] = {
            slots: [
              {
                id: `__NEW_LOC__${wh.id}__${fallbackId}`,
                packaging: '',
                originalPackaging: '',
                location: '',
                originalLocation: '',
                quantity: 0,
                originalQty: 0,
                invoiceNumber: '',
                originalInvoice: '',
                isNew: true,
              },
            ],
            originalSlotsCount: 1,
            originalQty: 0,
            invoiceNumber: '',
            originalInvoice: '',
          };
        }
        return next;
      });
      setActiveSlotId(fallbackId);
      return;
    }

    setBrandSlots(remaining);
    if (activeSlotId === slot.slotId) {
      setActiveSlotId(remaining[0].slotId);
    }
    setCellDrafts((prev) => {
      const next = { ...prev };
      for (const wh of warehouses) {
        delete next[makeCellKey(wh.id, slot.slotId)];
      }
      return next;
    });
  };

  const isCellModified = (cell?: CellDraft): boolean => {
    if (!cell) return false;
    if (cell.slots.length !== cell.originalSlotsCount) return true;
    if (cell.invoiceNumber.trim() !== cell.originalInvoice.trim()) return true;
    return cell.slots.some(
      (sl) =>
        sl.isNew ||
        sl.quantity !== sl.originalQty ||
        sl.location.trim() !== sl.originalLocation.trim() ||
        sl.packaging.trim() !== sl.originalPackaging.trim()
    );
  };

  const isBrandModified = (slot: BrandSlotDraft): boolean => {
    if (slot.isNew) return true;
    if (
      cleanBrandName(slot.brandName).toLowerCase() !==
        cleanBrandName(slot.originalBrandKey).toLowerCase() ||
      slot.purchasePrice !== slot.originalPurchasePrice ||
      slot.salePrice !== slot.originalSalePrice
    ) {
      return true;
    }
    return warehouses.some((wh) =>
      isCellModified(cellDrafts[makeCellKey(wh.id, slot.slotId)])
    );
  };

  const isWarehouseModified = (whId: string): boolean => {
    return brandSlots.some((slot) =>
      isCellModified(cellDrafts[makeCellKey(whId, slot.slotId)])
    );
  };

  // Compute live global totals across ALL warehouses & ALL brand slots
  let liveGlobalTotal = 0;
  let originalGlobalTotal = 0;
  let pendingChangesCount = removedBrandKeys.length;

  for (const slot of brandSlots) {
    if (
      slot.isNew ||
      cleanBrandName(slot.brandName).toLowerCase() !==
        cleanBrandName(slot.originalBrandKey).toLowerCase() ||
      slot.purchasePrice !== slot.originalPurchasePrice ||
      slot.salePrice !== slot.originalSalePrice
    ) {
      pendingChangesCount++;
    }
    for (const wh of warehouses) {
      const c = cellDrafts[makeCellKey(wh.id, slot.slotId)];
      if (c) {
        liveGlobalTotal += getCellTotalQty(c);
        originalGlobalTotal += Math.max(0, Number(c.originalQty) || 0);
        if (isCellModified(c)) pendingChangesCount++;
      }
    }
  }

  const globalDiff = liveGlobalTotal - originalGlobalTotal;
  const activeCellQty = getCellTotalQty(activeCell);
  const qtyDiff = activeCellQty - activeCell.originalQty;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setError('');

    if (!activeWarehouse) {
      setError('Veuillez sélectionner un magasin / dépôt.');
      return;
    }

    const seenNames = new Set<string>();
    for (const slot of brandSlots) {
      const cleanName = cleanBrandName(slot.brandName);
      if (slot.purchasePrice < 0 || slot.salePrice < 0) {
        setActiveSlotId(slot.slotId);
        setError('Les prix ne peuvent pas être négatifs.');
        return;
      }
      const lower = cleanName.toLowerCase();
      if (seenNames.has(lower)) {
        setActiveSlotId(slot.slotId);
        setError(
          cleanName
            ? `La marque "${cleanName}" apparaît en double. Veuillez utiliser un nom distinct.`
            : 'Un lot « Sans marque » existe déjà sur cette référence.'
        );
        return;
      }
      seenNames.add(lower);

      for (const wh of warehouses) {
        const c = cellDrafts[makeCellKey(wh.id, slot.slotId)];
        if (!c) continue;

        const seenSlotKeys = new Set<string>();
        for (const locDraft of c.slots) {
          if (locDraft.quantity < 0) {
            setActiveWarehouseId(wh.id);
            setActiveSlotId(slot.slotId);
            setError('La quantité ne peut pas être négative.');
            return;
          }
          if (c.slots.length > 1) {
            const locNorm = (locDraft.location.trim() || 'non renseigné').toLowerCase();
            const pkgNorm = locDraft.packaging.trim().toLowerCase();
            const pairKey = `${pkgNorm}::${locNorm}`;
            if (seenSlotKeys.has(pairKey)) {
              setActiveWarehouseId(wh.id);
              setActiveSlotId(slot.slotId);
              setError(
                `Doublon détecté dans ${wh.name} : deux lignes ont le même conditionnement et le même emplacement. Différenciez le conditionnement (ex: Sachet / Paquet) ou le rayon.`
              );
              return;
            }
            seenSlotKeys.add(pairKey);
          }
        }
      }
    }

    const brandUpdates = brandSlots.map((slot) => ({
      originalBrandKey: slot.originalBrandKey,
      brandName: cleanBrandName(slot.brandName),
      purchasePrice: slot.purchasePrice,
      salePrice: slot.salePrice,
      isNew: slot.isNew,
    }));

    const cellUpdates: Array<{
      warehouseId: string;
      originalBrandKey: string;
      brandName: string;
      newQuantity: number;
      newLocation: string;
      invoiceNumber?: string;
      slots?: Array<{
        id?: string;
        packaging?: string;
        location: string;
        quantity: number;
        invoiceNumber?: string;
      }>;
    }> = [];

    for (const wh of warehouses) {
      for (const slot of brandSlots) {
        const c = cellDrafts[makeCellKey(wh.id, slot.slotId)];
        if (!c) continue;
        const cellTotal = getCellTotalQty(c);
        const hasMultiOrPkg =
          c.slots.length > 1 || c.slots.some((sl) => Boolean(sl.packaging.trim()));
        const shouldSend =
          isCellModified(c) ||
          slot.isNew ||
          cellTotal > 0 ||
          c.originalQty > 0 ||
          hasMultiOrPkg ||
          (wh.id === activeWarehouse.id && slot.slotId === activeSlot?.slotId);

        if (shouldSend) {
          const primarySlot = c.slots[0];
          cellUpdates.push({
            warehouseId: wh.id,
            originalBrandKey: slot.originalBrandKey,
            brandName: cleanBrandName(slot.brandName),
            newQuantity: cellTotal,
            newLocation: primarySlot?.location.trim() || 'Non renseigné',
            invoiceNumber: c.invoiceNumber.trim(),
            slots: c.slots.map((sl) => ({
              id: isVirtualLegacySlotId(sl.id) || sl.isNew ? undefined : sl.id,
              packaging: sl.packaging.trim() || undefined,
              location: sl.location.trim() || 'Non renseigné',
              quantity: Math.max(0, Math.floor(Number(sl.quantity) || 0)),
              invoiceNumber: sl.invoiceNumber.trim() || c.invoiceNumber.trim() || undefined,
            })),
          });
        }
      }
    }

    const res = quickUpdateArticleStocks({
      articleId: article.id,
      brandUpdates,
      cellUpdates,
      removedBrandKeys,
    });

    if (!res.success) {
      setError(res.error || 'Erreur lors de la mise à jour du stock.');
      return;
    }

    if (onSaved && res.message) {
      onSaved(res.message);
    }
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-xs animate-in fade-in duration-150 overflow-y-auto"
      onClick={onClose}
    >
      <div
        className="bg-white shadow-2xl max-w-2xl w-full border border-[#E0E0E0] overflow-hidden animate-in zoom-in-95 duration-150 my-4"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 py-4 bg-[#111111] text-white flex items-start justify-between gap-3 border-b-2 border-[#FFCD11]">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="px-2 py-0.5 bg-[#FFCD11] text-[#111111] font-mono font-bold text-xs">
                {article.mainReference}
              </span>
              <span className="text-xs text-white/65 truncate">
                Modification Stock, Emplacements & Prix
              </span>
            </div>
            <h3 className="text-sm font-bold text-white mt-1 truncate">
              {article.designation}
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-white/65 hover:text-white p-1 transition-colors cursor-pointer"
            aria-label="Fermer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Live Total Banner across ALL warehouses & brands */}
        <div className="px-5 py-2.5 bg-[#FFF9DF] border-b border-[#E5C130] flex items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-2 text-[#111111]">
            <Boxes className="w-4 h-4 text-[#7A5C00] shrink-0" />
            <span className="font-semibold">Total pièce (tous dépôts & marques) :</span>
            <strong className="font-mono font-extrabold text-sm tabular-nums">
              {liveGlobalTotal} {article.unit}
            </strong>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            {globalDiff !== 0 && (
              <span
                className={`font-mono font-bold text-[11px] px-1.5 py-0.5 ${
                  globalDiff > 0
                    ? 'bg-emerald-100 text-emerald-800'
                    : 'bg-rose-100 text-rose-800'
                }`}
              >
                {globalDiff > 0 ? `+${globalDiff}` : globalDiff}
              </span>
            )}
            {pendingChangesCount > 0 && (
              <span className="px-1.5 py-0.5 bg-[#111111] text-[#FFCD11] font-mono font-bold text-[10px]">
                {pendingChangesCount} modif. en mémoire
              </span>
            )}
          </div>
        </div>

        {/* Form */}
        <form onSubmit={handleSubmit} className="p-5 space-y-4 text-xs max-h-[76vh] overflow-y-auto">
          {error && (
            <div className="p-3 bg-rose-50 border border-rose-200 text-rose-700 flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          {/* 0. Warehouse selector */}
          {warehouses.length > 0 && (
            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label className="text-[11px] font-bold uppercase tracking-wider text-[#595959] flex items-center gap-1.5">
                  <Building2 className="w-3.5 h-3.5 text-[#7A5C00]" />
                  Magasin / Dépôt concerné
                </label>
                <span className="text-[10px] text-[#595959]">
                  Les saisies sont conservées en changeant de magasin
                </span>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {warehouses.map((wh) => {
                  const isActiveWh = wh.id === activeWarehouse?.id;
                  const cell = activeSlot
                    ? cellDrafts[makeCellKey(wh.id, activeSlot.slotId)]
                    : undefined;
                  const whBrandQty = getCellTotalQty(cell);
                  const whSlotsCount = cell?.slots.length || 0;
                  const whModified = isWarehouseModified(wh.id);

                  return (
                    <button
                      key={wh.id}
                      type="button"
                      onClick={() => setActiveWarehouseId(wh.id)}
                      className={`px-3 py-1.5 border font-semibold text-xs transition-all cursor-pointer flex items-center gap-1.5 ${
                        isActiveWh
                          ? 'bg-[#111111] text-white border-[#111111]'
                          : whModified
                          ? 'bg-[#FFF9DF] text-[#111111] border-[#E5C130] hover:bg-[#FFCD11]/30'
                          : 'bg-[#F4F4F4] text-[#111111] border-[#E0E0E0] hover:bg-[#E0E0E0]/60'
                      }`}
                    >
                      {whModified && (
                        <span
                          className="w-2 h-2 bg-[#FFCD11] border border-[#111111] shrink-0"
                          title="Modifications en attente dans ce magasin"
                        />
                      )}
                      <span>{wh.name}</span>
                      <span
                        className={`font-mono text-[10px] px-1.5 py-0.2 tabular-nums ${
                          isActiveWh
                            ? 'bg-[#FFCD11] text-[#111111] font-bold'
                            : whBrandQty > 0
                            ? 'bg-emerald-100 text-emerald-800 font-bold'
                            : 'bg-slate-200 text-slate-600'
                        }`}
                      >
                        Qté: {whBrandQty}
                        {whSlotsCount > 1 ? ` · ${whSlotsCount} empl.` : ''}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Brand selector & editable brand name */}
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <label className="text-[11px] font-bold uppercase tracking-wider text-[#595959] flex items-center gap-1.5">
                <Tag className="w-3.5 h-3.5 text-[#7A5C00]" />
                Marque concernée
              </label>
              <button
                type="button"
                onClick={handleAddNewBrandSlot}
                className="px-2 py-0.5 border text-[10px] font-bold transition-colors cursor-pointer inline-flex items-center gap-1 bg-[#FFF9DF] text-[#7A5C00] border-[#E5C130] hover:bg-[#FFCD11] hover:text-[#111111]"
              >
                <Plus className="w-3 h-3" />
                <span>Nouvelle marque</span>
              </button>
            </div>

            {brandSlots.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {brandSlots.map((slot) => {
                  const isActive = slot.slotId === activeSlot?.slotId;
                  const cell = activeWarehouse
                    ? cellDrafts[makeCellKey(activeWarehouse.id, slot.slotId)]
                    : undefined;
                  const bQtyInWh = getCellTotalQty(cell);
                  const slotModified = isBrandModified(slot);
                  const { originalTotal, draftTotal } = getSlotTotalQty(slot.slotId);
                  const canDeleteSlot =
                    (slot.isNew && brandSlots.length > 1) ||
                    (!slot.isNew &&
                      originalTotal === 0 &&
                      draftTotal === 0 &&
                      (Boolean(cleanBrandName(slot.brandName)) || brandSlots.length > 1));

                  return (
                    <div key={slot.slotId} className="inline-flex items-center">
                      <button
                        type="button"
                        onClick={() => setActiveSlotId(slot.slotId)}
                        className={`px-2.5 py-1 border font-semibold text-xs transition-all cursor-pointer flex items-center gap-1.5 ${
                          isActive
                            ? 'bg-[#111111] text-white border-[#111111]'
                            : slotModified
                            ? 'bg-[#FFF9DF] text-[#111111] border-[#E5C130] hover:bg-[#FFCD11]/30'
                            : 'bg-[#F4F4F4] text-[#111111] border-[#E0E0E0] hover:bg-[#E0E0E0]/60'
                        }`}
                      >
                        {slotModified && (
                          <span
                            className="w-2 h-2 bg-[#FFCD11] border border-[#111111] shrink-0"
                            title="Modifications en attente pour cette marque"
                          />
                        )}
                        <span>{slot.brandName.trim() || 'Sans marque'}</span>
                        <span
                          className={`font-mono text-[10px] px-1.5 py-0.2 tabular-nums ${
                            isActive
                              ? 'bg-[#FFCD11] text-[#111111] font-bold'
                              : 'bg-slate-200 text-slate-700'
                          }`}
                        >
                          Qté: {bQtyInWh}
                        </span>
                      </button>
                      {canDeleteSlot && (
                        <button
                          type="button"
                          onClick={() => handleRemoveBrandSlot(slot)}
                          className="p-1 text-slate-400 hover:text-rose-600 cursor-pointer"
                          title={
                            slot.isNew
                              ? 'Annuler cette nouvelle marque'
                              : 'Supprimer cette marque sans stock (0 dans tous les dépôts)'
                          }
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
            {removedBrandKeys.length > 0 && (
              <div className="text-[11px] text-rose-700 bg-rose-50 border border-rose-200 px-2.5 py-1 flex items-center justify-between gap-2">
                <span>
                  {removedBrandKeys.length} marque(s) sans stock sera/seront supprimée(s) à l'enregistrement.
                </span>
              </div>
            )}

            {activeSlot && (
              <div>
                <input
                  type="text"
                  list="quick-edit-brands-datalist"
                  value={activeSlot.brandName}
                  onChange={(e) => updateActiveSlot({ brandName: e.target.value })}
                  placeholder={
                    activeSlot.isNew
                      ? 'Laisser vide pour « Sans marque », ou saisir une marque (ex: Donaldson, CTP...)'
                      : 'Laisser vide pour « Sans marque », ou nom de marque (ex: Caterpillar, CTP...)'
                  }
                  className="w-full px-3 py-2 bg-[#F4F4F4] border border-[#E0E0E0] font-semibold text-[#111111] focus:outline-none focus:border-[#FFCD11]"
                />
                <datalist id="quick-edit-brands-datalist">
                  {allCatalogBrands.map((b) => (
                    <option key={b} value={b} />
                  ))}
                </datalist>
              </div>
            )}
          </div>

          {/* 1 & 2. Multi-Emplacements & Conditionnements dans ce magasin */}
          <div className="space-y-2.5 border border-[#E0E0E0] bg-[#F8F8F8] p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <MapPin className="w-3.5 h-3.5 text-[#7A5C00]" />
                <span className="text-[11px] font-bold uppercase tracking-wider text-[#111111]">
                  Emplacements & Conditionnements — {activeWarehouse?.name || 'Magasin'}
                </span>
              </div>
              <div className="flex items-center gap-2">
                <span className="text-[11px] font-mono text-[#595959] tabular-nums">
                  Total dépôt : <strong className="text-[#111111]">{activeCellQty}</strong> {article.unit}
                  {qtyDiff !== 0 && (
                    <span className={qtyDiff > 0 ? ' text-emerald-700 font-bold' : ' text-rose-700 font-bold'}>
                      {' '}({qtyDiff > 0 ? `+${qtyDiff}` : qtyDiff})
                    </span>
                  )}
                </span>
                <button
                  type="button"
                  onClick={handleAddLocationSlot}
                  className="px-2 py-1 border border-[#111111] bg-[#FFCD11] hover:bg-[#E5B700] text-[#111111] font-bold text-[10px] inline-flex items-center gap-1 cursor-pointer transition-colors"
                >
                  <Plus className="w-3 h-3" />
                  <span>Ajouter un emplacement</span>
                </button>
              </div>
            </div>

            <datalist id="quick-edit-packaging-datalist">
              {PACKAGING_SUGGESTIONS.map((pkg) => (
                <option key={pkg} value={pkg} />
              ))}
            </datalist>

            <div className="space-y-2">
              {activeCell.slots.map((locDraft, idx) => {
                const slotDiff = locDraft.quantity - locDraft.originalQty;
                const canRemoveThisSlot =
                  activeCell.slots.length > 1 && (locDraft.isNew || locDraft.quantity === 0);

                return (
                  <div
                    key={locDraft.id}
                    className="bg-white border border-[#E0E0E0] p-2.5 space-y-2"
                  >
                    <div className="flex items-center justify-between gap-2 text-[10px] text-[#595959]">
                      <span className="font-mono font-bold uppercase tracking-wider text-[#111111] flex items-center gap-1.5">
                        <Package className="w-3 h-3 text-[#7A5C00]" />
                        <span>
                          Emplacement {activeCell.slots.length > 1 ? `#${idx + 1}` : 'principal'}
                        </span>
                        {locDraft.packaging.trim() && (
                          <span className="text-[#7A5C00] font-semibold">
                            · {locDraft.packaging.trim()}
                          </span>
                        )}
                      </span>
                      <div className="flex items-center gap-2">
                        {slotDiff !== 0 && (
                          <span
                            className={`font-mono font-bold tabular-nums ${
                              slotDiff > 0 ? 'text-emerald-700' : 'text-rose-700'
                            }`}
                          >
                            {slotDiff > 0 ? `+${slotDiff}` : slotDiff} vs {locDraft.originalQty}
                          </span>
                        )}
                        {activeCell.slots.length > 1 && (
                          <button
                            type="button"
                            onClick={() => handleRemoveLocationSlot(locDraft)}
                            disabled={!canRemoveThisSlot}
                            className={`p-1 transition-colors ${
                              canRemoveThisSlot
                                ? 'text-rose-600 hover:bg-rose-50 cursor-pointer'
                                : 'text-slate-300 cursor-not-allowed'
                            }`}
                            title={
                              canRemoveThisSlot
                                ? 'Supprimer cet emplacement'
                                : 'Mettez la quantité à 0 pour pouvoir supprimer cet emplacement'
                            }
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-end">
                      {/* Conditionnement */}
                      <div className="sm:col-span-4">
                        <label className="block text-[10px] font-bold uppercase text-[#595959] mb-1">
                          Conditionnement
                        </label>
                        <input
                          type="text"
                          list="quick-edit-packaging-datalist"
                          value={locDraft.packaging}
                          onChange={(e) =>
                            updateLocationSlot(locDraft.id, { packaging: e.target.value })
                          }
                          placeholder="Ex: Sachet, Paquet..."
                          className="w-full px-2.5 py-1.5 bg-[#F4F4F4] border border-[#E0E0E0] text-xs font-semibold text-[#111111] focus:outline-none focus:border-[#FFCD11]"
                        />
                      </div>

                      {/* Emplacement rayon */}
                      <div className="sm:col-span-5">
                        <label className="block text-[10px] font-bold uppercase text-[#595959] mb-1">
                          Rayon / Casier ({activeWarehouse?.name})
                        </label>
                        <input
                          type="text"
                          value={locDraft.location}
                          onChange={(e) =>
                            updateLocationSlot(locDraft.id, { location: e.target.value })
                          }
                          placeholder="Ex: R1-A2, Zone Paquets..."
                          className="w-full px-2.5 py-1.5 font-mono text-xs text-[#111111] border border-[#E0E0E0] focus:outline-none focus:border-[#FFCD11]"
                        />
                      </div>

                      {/* Quantité du slot */}
                      <div className="sm:col-span-3">
                        <label className="block text-[10px] font-bold uppercase text-[#595959] mb-1">
                          Quantité ({article.unit})
                        </label>
                        <div className="flex items-stretch">
                          <button
                            type="button"
                            onClick={() =>
                              updateLocationSlot(locDraft.id, {
                                quantity: Math.max(0, locDraft.quantity - 1),
                              })
                            }
                            className="px-2 border border-[#E0E0E0] bg-[#F4F4F4] hover:bg-[#E0E0E0] text-[#111111] transition-colors cursor-pointer"
                            aria-label="Diminuer"
                          >
                            <Minus className="w-3 h-3" />
                          </button>
                          <NumericInput
                            min={0}
                            value={locDraft.quantity}
                            onChange={(val) =>
                              updateLocationSlot(locDraft.id, {
                                quantity: Math.max(0, Math.floor(val)),
                              })
                            }
                            placeholder="0"
                            className="w-full min-w-0 px-1.5 py-1.5 text-center font-mono font-bold text-xs text-[#111111] border-y border-[#E0E0E0] focus:outline-none focus:border-[#FFCD11] tabular-nums"
                          />
                          <button
                            type="button"
                            onClick={() =>
                              updateLocationSlot(locDraft.id, {
                                quantity: locDraft.quantity + 1,
                              })
                            }
                            className="px-2 border border-[#E0E0E0] bg-[#F4F4F4] hover:bg-[#E0E0E0] text-[#111111] transition-colors cursor-pointer"
                            aria-label="Augmenter"
                          >
                            <Plus className="w-3 h-3" />
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>

            {activeCell.slots.length > 1 && (
              <p className="text-[11px] text-[#595959]">
                Même unité ({article.unit}) et même prix pour tous les conditionnements. Au guichet de vente, le vendeur choisira manuellement l’emplacement à déduire.
              </p>
            )}
          </div>

          {/* 3. Prix d'achat & Prix de vente */}
          {activeSlot && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
              <div>
                <label className="block text-[11px] font-bold uppercase tracking-wider text-[#595959] mb-1.5 flex items-center gap-1">
                  <DollarSign className="w-3.5 h-3.5 text-[#595959]" />
                  Prix d'achat unit. (AED)
                </label>
                <NumericInput
                  min={0}
                  step={1}
                  value={activeSlot.purchasePrice}
                  onChange={(val) =>
                    updateActiveSlot({ purchasePrice: Math.max(0, val) })
                  }
                  placeholder="0"
                  className="w-full px-3 py-2 font-mono font-bold text-xs text-[#111111] border border-[#E0E0E0] focus:outline-none focus:border-[#FFCD11] tabular-nums"
                />
                <span className="text-[10px] text-[#595959] font-mono mt-0.5 block">
                  {formatAED(activeSlot.purchasePrice)}
                </span>
              </div>

              <div>
                <label className="block text-[11px] font-bold uppercase tracking-wider text-emerald-700 mb-1.5 flex items-center gap-1">
                  <DollarSign className="w-3.5 h-3.5 text-emerald-600" />
                  Prix de vente unit. (FCFA)
                </label>
                <NumericInput
                  min={0}
                  step={100}
                  value={activeSlot.salePrice}
                  onChange={(val) =>
                    updateActiveSlot({ salePrice: Math.max(0, val) })
                  }
                  placeholder="0"
                  className="w-full px-3 py-2 font-mono font-bold text-xs text-emerald-800 bg-emerald-50/40 border border-emerald-300 focus:outline-none focus:border-emerald-500 tabular-nums"
                />
                <span className="text-[10px] text-emerald-700 font-mono font-semibold mt-0.5 block">
                  {formatFCFA(activeSlot.salePrice)}
                </span>
              </div>
            </div>
          )}

          {/* Footer Buttons */}
          <div className="pt-3 border-t border-[#E0E0E0] flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 border border-[#E0E0E0] text-[#111111] hover:bg-[#F4F4F4] font-semibold transition-colors cursor-pointer"
            >
              Annuler
            </button>
            <button
              type="submit"
              className="px-4 py-2 bg-[#FFCD11] hover:bg-[#E5B700] text-[#111111] font-bold transition-colors inline-flex items-center gap-1.5 cursor-pointer"
            >
              <CheckCircle2 className="w-4 h-4" />
              <span>
                {pendingChangesCount > 1
                  ? `Enregistrer tout (${pendingChangesCount})`
                  : 'Enregistrer'}
              </span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
