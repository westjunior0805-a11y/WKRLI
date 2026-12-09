import React, { useState, useEffect, useMemo } from 'react';
import { useStock } from '../../context/StockContext';
import { Article, ArticleBrandOffer, PACKAGING_SUGGESTIONS } from '../../types';
import {
  X,
  ArrowLeftRight,
  AlertTriangle,
  ShieldCheck,
  MapPin,
  Building2,
  Tag,
  Plus,
  Trash2,
  Package,
} from 'lucide-react';
import { ArticleSearchSelect } from '../common/ArticleSearchSelect';
import {
  cleanBrandName,
  getEffectiveArticleBrandOffers,
  getBrandStockAcrossWarehouses,
  getSingleWarehouseBrandLocation,
  getWarehouseBrandLocationSlots,
  formatSlotDisplayLabel,
  isVirtualLegacySlotId,
  stripWarehousePrefix,
} from '../../utils/articleHelpers';
import { NumericInput } from '../common/NumericInput';

export interface TransferPrefillPayload {
  sourceWarehouseId?: string;
  targetWarehouseId?: string;
  reason?: string;
  items?: Array<{
    articleId: string;
    brand?: string;
    quantity?: number;
  }>;
}

interface StockTransferModalProps {
  isOpen: boolean;
  preselectedArticleId?: string;
  prefill?: TransferPrefillPayload | null;
  onClose: () => void;
  onSuccess: (message: string) => void;
}

interface TransferCartItem {
  key: string;
  articleId: string;
  mainReference: string;
  designation: string;
  unit: string;
  brand?: string;
  quantity: number;
  sourceLocationSlotId?: string;
  sourceSlotLabel?: string;
  targetLocationSlotId?: string;
  targetPackaging?: string;
  targetLocation: string;
  createNewTargetSlot?: boolean;
}

export const StockTransferModal: React.FC<StockTransferModalProps> = ({
  isOpen,
  preselectedArticleId,
  prefill,
  onClose,
  onSuccess,
}) => {
  const {
    articles,
    warehouses,
    stocks,
    getStockForArticleAndWarehouse,
    recordBatchTransfer,
  } = useStock();

  const [sourceWhId, setSourceWhId] = useState('');
  const [targetWhId, setTargetWhId] = useState('');

  // Composer fields for adding a piece
  const [articleId, setArticleId] = useState('');
  const [selectedBrand, setSelectedBrand] = useState<string | undefined>(undefined);
  const [sourceSlotId, setSourceSlotId] = useState<string>('');
  const [targetSlotMode, setTargetSlotMode] = useState<string>('__NEW__');
  const [targetPackaging, setTargetPackaging] = useState<string>('');
  const [quantity, setQuantity] = useState<number>(1);
  const [targetLocation, setTargetLocation] = useState<string>('');

  // Multi-piece transfer queue (all sharing sourceWhId -> targetWhId)
  const [transferItems, setTransferItems] = useState<TransferCartItem[]>([]);

  // Shared transfer metadata
  const [documentRef, setDocumentRef] = useState('');
  const [reason, setReason] = useState('Réapprovisionnement de dépôt');
  const [notes, setNotes] = useState('');
  const [isConfirming, setIsConfirming] = useState(false);
  const [pendingConfirmItems, setPendingConfirmItems] = useState<TransferCartItem[]>([]);
  const [errorMessage, setErrorMessage] = useState('');
  const [infoMessage, setInfoMessage] = useState('');

  useEffect(() => {
    if (isOpen) {
      const initSource = prefill?.sourceWarehouseId || '';
      const initTarget =
        prefill?.targetWarehouseId && prefill.targetWarehouseId !== initSource
          ? prefill.targetWarehouseId
          : '';
      const prefillEntries = prefill?.items || [];

      setSourceWhId(initSource);
      setTargetWhId(initTarget);
      setSelectedBrand(undefined);
      setSourceSlotId('');
      setTargetSlotMode('__NEW__');
      setTargetPackaging('');
      setQuantity(1);
      setTargetLocation('');
      setPendingConfirmItems([]);
      setDocumentRef(`BT-${new Date().getFullYear()}-${Math.floor(1000 + Math.random() * 9000)}`);
      setReason(prefill?.reason || 'Réapprovisionnement de dépôt régional');
      setNotes('');
      setIsConfirming(false);
      setErrorMessage('');

      if (initSource && prefillEntries.length > 0) {
        const queued: TransferCartItem[] = [];
        const multiSlotRefs: string[] = [];
        const noStockRefs: string[] = [];
        let firstManualEntry: { articleId: string; brand?: string; qty: number } | null = null;
        const srcWhObj = warehouses.find((w) => w.id === initSource);
        const tgtWhObj = warehouses.find((w) => w.id === initTarget);

        for (const entry of prefillEntries) {
          const art = articles.find((a) => a.id === entry.articleId);
          if (!art) continue;
          const artStocks = stocks.filter((s) => s.articleId === art.id);
          const srcRec = artStocks.find((s) => s.warehouseId === initSource);
          const tgtRec = initTarget ? artStocks.find((s) => s.warehouseId === initTarget) : undefined;
          const offers = getEffectiveArticleBrandOffers(art, artStocks);
          const chosenBrand =
            entry.brand !== undefined
              ? cleanBrandName(entry.brand)
              : cleanBrandName(
                  offers.find(
                    (o) =>
                      getBrandStockAcrossWarehouses(
                        srcRec ? [srcRec] : [],
                        art,
                        o.brand,
                        initSource
                      ) > 0
                  )?.brand ?? offers[0]?.brand ?? art.brand
                );

          const srcSlots = getWarehouseBrandLocationSlots(
            srcRec,
            art,
            chosenBrand,
            initSource,
            warehouses,
            artStocks
          );
          const positiveSlots = srcSlots.filter((sl) => sl.quantity > 0);

          if (positiveSlots.length === 0) {
            noStockRefs.push(art.mainReference);
            continue;
          }

          // Mandatory manual slot selection when > 1 physical slot exists for this brand
          if (srcSlots.length > 1) {
            multiSlotRefs.push(art.mainReference);
            if (!firstManualEntry) {
              firstManualEntry = {
                articleId: art.id,
                brand: chosenBrand,
                qty: Math.max(1, Math.floor(entry.quantity || 1)),
              };
            }
            continue;
          }

          const soleSlot = positiveSlots[0];
          const qtyToQueue = Math.min(
            soleSlot.quantity,
            Math.max(1, Math.floor(entry.quantity || 1))
          );

          const tgtSlots = tgtRec
            ? getWarehouseBrandLocationSlots(
                tgtRec,
                art,
                chosenBrand,
                initTarget,
                warehouses,
                artStocks
              ).filter(
                (sl) => sl.quantity > 0 || Boolean(sl.packaging) || sl.location !== 'Non renseigné'
              )
            : [];
          const matchedTgt =
            tgtSlots.find(
              (sl) =>
                (sl.packaging || '').toLowerCase() === (soleSlot.packaging || '').toLowerCase()
            ) || tgtSlots[0];

          const resolvedTargetLoc = matchedTgt
            ? stripWarehousePrefix(matchedTgt.location, warehouses, tgtWhObj?.name)
            : '';

          const srcSlotIdToUse = isVirtualLegacySlotId(soleSlot.id) ? undefined : soleSlot.id;
          const tgtSlotIdToUse =
            matchedTgt && !isVirtualLegacySlotId(matchedTgt.id) ? matchedTgt.id : undefined;

          queued.push({
            key: `${art.id}__${chosenBrand.toLowerCase()}__${soleSlot.id}`,
            articleId: art.id,
            mainReference: art.mainReference,
            designation: art.designation,
            unit: art.unit,
            brand: chosenBrand,
            quantity: qtyToQueue,
            sourceLocationSlotId: srcSlotIdToUse,
            sourceSlotLabel: formatSlotDisplayLabel(soleSlot),
            targetLocationSlotId: tgtSlotIdToUse,
            targetPackaging: matchedTgt?.packaging || soleSlot.packaging || undefined,
            targetLocation: resolvedTargetLoc === 'Non renseigné' ? '' : resolvedTargetLoc,
            createNewTargetSlot: !matchedTgt && Boolean(soleSlot.packaging),
          });
        }

        setTransferItems(queued);
        if (firstManualEntry) {
          setArticleId(firstManualEntry.articleId);
          setSelectedBrand(firstManualEntry.brand);
          setQuantity(firstManualEntry.qty);
        } else if (queued.length === 0 && prefillEntries[0]) {
          setArticleId(prefillEntries[0].articleId);
        } else {
          setArticleId('');
        }

        const notesParts: string[] = [];
        if (queued.length > 0) {
          notesParts.push(`${queued.length} pièce(s) pré-remplie(s) depuis ${srcWhObj?.name || 'le dépôt source'}.`);
        }
        if (multiSlotRefs.length > 0) {
          notesParts.push(
            `Choix manuel d'emplacement requis pour : ${multiSlotRefs.join(', ')}.`
          );
        }
        if (noStockRefs.length > 0 && queued.length === 0 && multiSlotRefs.length === 0) {
          notesParts.push(
            `Stock nul dans le dépôt source pour : ${noStockRefs.slice(0, 5).join(', ')}.`
          );
        }
        setInfoMessage(notesParts.join(' '));
      } else {
        const initArtId = prefillEntries[0]?.articleId || preselectedArticleId || '';
        setArticleId(initArtId);
        setTransferItems([]);
        setInfoMessage('');
      }
    }
  }, [isOpen, preselectedArticleId, prefill]);

  // Pre-fill targetLocation / targetSlotMode with existing slots in targetWhId for the composer article/brand
  useEffect(() => {
    if (!articleId || !targetWhId) {
      setTargetLocation('');
      setTargetSlotMode('__NEW__');
      setTargetPackaging('');
      return;
    }
    const art = articles.find((a) => a.id === articleId);
    if (!art) return;
    const artStocks = stocks.filter((s) => s.articleId === articleId);
    const tgtStock = artStocks.find((s) => s.warehouseId === targetWhId);
    const tgtWh = warehouses.find((w) => w.id === targetWhId);
    const bName = selectedBrand !== undefined ? selectedBrand : cleanBrandName(art.brand);
    const tgtSlots = tgtStock
      ? getWarehouseBrandLocationSlots(tgtStock, art, bName, tgtWh?.name, warehouses).filter(
          (sl) => sl.quantity > 0 || Boolean(sl.packaging) || sl.location !== 'Non renseigné'
        )
      : [];
    if (tgtSlots.length > 0) {
      const first = tgtSlots[0];
      setTargetSlotMode(first.id);
      setTargetPackaging(first.packaging || '');
      const stripped = stripWarehousePrefix(first.location, warehouses, tgtWh?.name);
      setTargetLocation(stripped === 'Non renseigné' ? '' : stripped);
    } else {
      setTargetSlotMode('__NEW__');
      const existingLoc = getSingleWarehouseBrandLocation(
        tgtStock,
        art,
        bName,
        targetWhId,
        warehouses,
        artStocks
      );
      const stripped = stripWarehousePrefix(existingLoc, warehouses, tgtWh?.name);
      setTargetLocation(stripped === 'Non renseigné' ? '' : stripped);
    }
  }, [articleId, targetWhId, selectedBrand, articles, stocks, warehouses]);

  const sourceWh = warehouses.find((w) => w.id === sourceWhId);
  const targetWh = warehouses.find((w) => w.id === targetWhId);
  const selectedArticle = articles.find((a) => a.id === articleId);

  const articleStocksForSelected = useMemo(
    () => stocks.filter((s) => s.articleId === articleId),
    [stocks, articleId]
  );

  const sourceStockRecord = articleStocksForSelected.find(
    (s) => s.warehouseId === sourceWhId
  );
  const targetStockRecord = articleStocksForSelected.find(
    (s) => s.warehouseId === targetWhId
  );

  // Helper: get exact available stock in sourceWhId for any (articleId, optional brand, optional slotId)
  const getAvailableStockInSource = (
    artId: string,
    brand?: string,
    slotId?: string
  ): number => {
    if (!sourceWhId || !artId) return 0;
    const art = articles.find((a) => a.id === artId);
    if (!art) return 0;
    const srcRec = stocks.find((s) => s.articleId === artId && s.warehouseId === sourceWhId);
    if (!srcRec) return 0;
    if (slotId) {
      const bName = brand !== undefined ? cleanBrandName(brand) : cleanBrandName(art.brand);
      const slots = getWarehouseBrandLocationSlots(srcRec, art, bName, sourceWh?.name, warehouses);
      const matched = slots.find((sl) => sl.id === slotId);
      if (matched) return matched.quantity;
    }
    if (brand !== undefined) {
      return getBrandStockAcrossWarehouses([srcRec], art, cleanBrandName(brand), sourceWhId);
    }
    return getStockForArticleAndWarehouse(artId, sourceWhId);
  };

  // Helper: quantity already queued in transferItems for (artId, brand, optional slotId)
  const getQueuedQuantity = (artId: string, brand?: string, slotId?: string): number => {
    return transferItems.reduce((sum, item) => {
      if (item.articleId !== artId) return sum;
      if (slotId && (item.sourceLocationSlotId || '') !== slotId) return sum;
      if (brand !== undefined) {
        const normB = cleanBrandName(brand).toLowerCase();
        const itemB = item.brand !== undefined ? cleanBrandName(item.brand).toLowerCase() : null;
        return itemB === normB ? sum + item.quantity : sum;
      }
      return sum + item.quantity;
    }, 0);
  };

  // Collect all distinct brands for the selected article (from brandOffers + any stock brandBreakdown, including unbranded)
  const allArticleBrands = useMemo((): ArticleBrandOffer[] => {
    if (!selectedArticle) return [];
    return getEffectiveArticleBrandOffers(selectedArticle, articleStocksForSelected);
  }, [selectedArticle, articleStocksForSelected]);

  // Compute all (Brand x Warehouse) stock lines across ALL warehouses for the selected article
  const allBrandWarehouseStockLines = useMemo(() => {
    if (!selectedArticle) return [];
    const lines: Array<{
      key: string;
      brand: string;
      warehouseId: string;
      warehouseName: string;
      warehouseCode: string;
      location: string;
      qty: number;
    }> = [];

    allArticleBrands.forEach((offer, offerIdx) => {
      let addedPositive = false;
      warehouses.forEach((wh) => {
        const st = articleStocksForSelected.find((s) => s.warehouseId === wh.id);
        const qtyInWh = st
          ? getBrandStockAcrossWarehouses([st], selectedArticle, offer.brand, wh.id)
          : 0;
        if (qtyInWh > 0) {
          const loc = getSingleWarehouseBrandLocation(
            st,
            selectedArticle,
            offer.brand,
            wh.id,
            warehouses,
            articleStocksForSelected
          );
          lines.push({
            key: `${offer.brand}_${wh.id}_${offerIdx}`,
            brand: offer.brand,
            warehouseId: wh.id,
            warehouseName: wh.name,
            warehouseCode: wh.code,
            location: loc,
            qty: qtyInWh,
          });
          addedPositive = true;
        }
      });

      if (!addedPositive) {
        const fallbackWh = sourceWh || warehouses[0];
        if (fallbackWh) {
          const st = articleStocksForSelected.find((s) => s.warehouseId === fallbackWh.id);
          const loc = getSingleWarehouseBrandLocation(
            st,
            selectedArticle,
            offer.brand,
            fallbackWh.id,
            warehouses,
            articleStocksForSelected
          );
          lines.push({
            key: `${offer.brand}_${fallbackWh.id}_zero_${offerIdx}`,
            brand: offer.brand,
            warehouseId: fallbackWh.id,
            warehouseName: fallbackWh.name,
            warehouseCode: fallbackWh.code,
            location: loc,
            qty: 0,
          });
        }
      }
    });

    return lines.sort((a, b) => {
      // If a batch is already started, prioritize lines in the locked source warehouse
      if (sourceWhId) {
        const aInSrc = a.warehouseId === sourceWhId ? 1 : 0;
        const bInSrc = b.warehouseId === sourceWhId ? 1 : 0;
        if (aInSrc !== bInSrc) return bInSrc - aInSrc;
      }
      if (a.qty > 0 && b.qty <= 0) return -1;
      if (a.qty <= 0 && b.qty > 0) return 1;
      return b.qty - a.qty;
    });
  }, [selectedArticle, allArticleBrands, warehouses, articleStocksForSelected, sourceWh, sourceWhId]);

  // Extract brands available at source warehouse
  const sourceBrandsList = useMemo(() => {
    if (!selectedArticle) return [];
    const list: Array<{ brand: string; qty: number; totalAllWh: number }> = [];

    allArticleBrands.forEach((offer) => {
      const qtyInSrc = sourceStockRecord
        ? getBrandStockAcrossWarehouses([sourceStockRecord], selectedArticle, offer.brand, sourceWhId)
        : 0;
      const totalAllWh = getBrandStockAcrossWarehouses(
        articleStocksForSelected,
        selectedArticle,
        offer.brand,
        null
      );
      list.push({
        brand: offer.brand,
        qty: qtyInSrc,
        totalAllWh,
      });
    });

    return list;
  }, [selectedArticle, allArticleBrands, sourceStockRecord, sourceWhId, articleStocksForSelected]);

  const effectiveComposerBrandForSlots =
    selectedBrand !== undefined
      ? cleanBrandName(selectedBrand)
      : sourceBrandsList.length === 1
      ? cleanBrandName(sourceBrandsList[0].brand)
      : selectedArticle
      ? cleanBrandName(selectedArticle.brand)
      : '';

  const sourceBrandSlots = useMemo(() => {
    if (!selectedArticle || !sourceWhId || !sourceStockRecord) return [];
    return getWarehouseBrandLocationSlots(
      sourceStockRecord,
      selectedArticle,
      effectiveComposerBrandForSlots,
      sourceWh?.name,
      warehouses
    );
  }, [
    selectedArticle,
    sourceWhId,
    sourceStockRecord,
    effectiveComposerBrandForSlots,
    sourceWh?.name,
    warehouses,
  ]);

  const targetBrandSlots = useMemo(() => {
    if (!selectedArticle || !targetWhId || !targetStockRecord) return [];
    return getWarehouseBrandLocationSlots(
      targetStockRecord,
      selectedArticle,
      effectiveComposerBrandForSlots,
      targetWh?.name,
      warehouses
    ).filter(
      (sl) => sl.quantity > 0 || Boolean(sl.packaging) || sl.location !== 'Non renseigné'
    );
  }, [
    selectedArticle,
    targetWhId,
    targetStockRecord,
    effectiveComposerBrandForSlots,
    targetWh?.name,
    warehouses,
  ]);

  useEffect(() => {
    if (sourceBrandSlots.length === 1) {
      setSourceSlotId(sourceBrandSlots[0].id);
    } else {
      setSourceSlotId('');
    }
  }, [articleId, sourceWhId, selectedBrand, sourceBrandSlots.length]);

  if (!isOpen) return null;

  const selectedSourceSlot = sourceBrandSlots.find((sl) => sl.id === sourceSlotId);
  const requiresSourceSlotChoice = sourceBrandSlots.length > 1;

  const totalAvailableAtSource =
    sourceWhId && articleId ? getStockForArticleAndWarehouse(articleId, sourceWhId) : 0;
  const selectedBrandEntry =
    selectedBrand !== undefined
      ? sourceBrandsList.find(
          (b) => cleanBrandName(b.brand).toLowerCase() === cleanBrandName(selectedBrand).toLowerCase()
        )
      : undefined;
  const availableAtSource = selectedSourceSlot
    ? selectedSourceSlot.quantity
    : selectedBrandEntry
    ? selectedBrandEntry.qty
    : totalAvailableAtSource;

  const effectiveComposerBrand =
    selectedBrand !== undefined
      ? selectedBrand
      : sourceBrandsList.length === 1
      ? sourceBrandsList[0].brand
      : undefined;

  const cleanSelectedSourceSlotId =
    selectedSourceSlot && !isVirtualLegacySlotId(selectedSourceSlot.id)
      ? selectedSourceSlot.id
      : undefined;

  const alreadyQueuedForComposer = articleId
    ? getQueuedQuantity(articleId, effectiveComposerBrand, cleanSelectedSourceSlotId)
    : 0;
  const remainingAvailableForComposer = Math.max(0, availableAtSource - alreadyQueuedForComposer);

  const targetCurrentStock =
    targetWhId && articleId ? getStockForArticleAndWarehouse(articleId, targetWhId) : 0;

  const isWarehousesValid = sourceWhId !== targetWhId && !!sourceWhId && !!targetWhId;
  const isComposerReadyToAdd =
    !!selectedArticle &&
    !!sourceWhId &&
    (!requiresSourceSlotChoice || !!selectedSourceSlot) &&
    quantity > 0 &&
    quantity <= remainingAvailableForComposer;

  // Validate every item in transferItems against current sourceWhId (accounting for shared article totals)
  const queuedTotalByArticle = new Map<string, number>();
  transferItems.forEach((it) => {
    queuedTotalByArticle.set(
      it.articleId,
      (queuedTotalByArticle.get(it.articleId) || 0) + it.quantity
    );
  });

  const itemValidationErrors = transferItems.map((it) => {
    const slotOrBrandAvail = getAvailableStockInSource(
      it.articleId,
      it.brand,
      it.sourceLocationSlotId
    );
    const totalArtAvail = getAvailableStockInSource(it.articleId);
    const totalQueuedForArt = queuedTotalByArticle.get(it.articleId) || 0;
    if (it.quantity <= 0) return 'Quantité invalide';
    if (it.quantity > slotOrBrandAvail) {
      return `Stock dispo insuffisant (${slotOrBrandAvail} max)`;
    }
    if (totalQueuedForArt > totalArtAvail) {
      return `Cumul article > stock dépôt (${totalArtAvail} max)`;
    }
    return null;
  });

  const hasQueueValidationError = itemValidationErrors.some((err) => err !== null);
  const totalQueuedUnits = transferItems.reduce((sum, it) => sum + it.quantity, 0);

  const handleSelectBrandAndWarehouseLine = (
    art: Article,
    brand: string,
    whId: string
  ) => {
    setArticleId(art.id);
    setSelectedBrand(cleanBrandName(brand));
    setErrorMessage('');
    setInfoMessage('');

    // Only auto-switch source warehouse when the multi-piece list is empty,
    // so an ongoing batch keeps its chosen Source -> Target route intact.
    if (whId) {
      if (transferItems.length === 0) {
        setSourceWhId(whId);
        if (targetWhId === whId) {
          const otherWh = warehouses.find((w) => w.id !== whId);
          if (otherWh) setTargetWhId(otherWh.id);
        }
      } else if (sourceWhId && whId !== sourceWhId) {
        const pickedWh = warehouses.find((w) => w.id === whId);
        setInfoMessage(
          `Dépôt de départ verrouillé sur ${sourceWh?.name} pour ce transfert groupé (${pickedWh?.name || 'autre dépôt'} ignoré).`
        );
      }
    }
  };

  const buildComposerItem = (): TransferCartItem | null => {
    if (!selectedArticle) return null;
    const cleanBrand =
      effectiveComposerBrand !== undefined ? cleanBrandName(effectiveComposerBrand) : undefined;
    const srcSlotId =
      selectedSourceSlot && !isVirtualLegacySlotId(selectedSourceSlot.id)
        ? selectedSourceSlot.id
        : undefined;
    const isNewTarget = targetSlotMode === '__NEW__';
    const tgtSlotId =
      !isNewTarget && targetSlotMode && !isVirtualLegacySlotId(targetSlotMode)
        ? targetSlotMode
        : undefined;
    const effectiveTargetPkg =
      targetPackaging.trim() || selectedSourceSlot?.packaging || undefined;
    const itemKey = `${selectedArticle.id}__${
      cleanBrand !== undefined ? cleanBrand.toLowerCase() : '__all__'
    }__${srcSlotId || '__def__'}__${tgtSlotId || targetLocation.trim().toLowerCase() || '__new__'}`;
    return {
      key: itemKey,
      articleId: selectedArticle.id,
      mainReference: selectedArticle.mainReference,
      designation: selectedArticle.designation,
      unit: selectedArticle.unit || 'U',
      brand: cleanBrand,
      quantity: Math.max(1, Math.floor(Number(quantity) || 0)),
      sourceLocationSlotId: srcSlotId,
      sourceSlotLabel: selectedSourceSlot ? formatSlotDisplayLabel(selectedSourceSlot) : undefined,
      targetLocationSlotId: tgtSlotId,
      targetPackaging: effectiveTargetPkg,
      targetLocation: targetLocation.trim(),
      createNewTargetSlot: isNewTarget && targetBrandSlots.length > 0,
    };
  };

  const handleAddPieceToQueue = () => {
    setErrorMessage('');
    setInfoMessage('');

    if (!sourceWhId) {
      setErrorMessage('Veuillez d’abord sélectionner le magasin de départ (Source).');
      return;
    }
    if (!selectedArticle) {
      setErrorMessage('Veuillez sélectionner une pièce à ajouter.');
      return;
    }
    if (requiresSourceSlotChoice && !selectedSourceSlot) {
      setErrorMessage(
        'Cette pièce est stockée sur plusieurs emplacements au départ. Veuillez choisir l’emplacement source.'
      );
      return;
    }
    const qtyToAdd = Math.floor(Number(quantity) || 0);
    if (qtyToAdd <= 0) {
      setErrorMessage('La quantité doit être supérieure à zéro.');
      return;
    }
    if (qtyToAdd > remainingAvailableForComposer) {
      setErrorMessage(
        `Stock insuffisant dans ${sourceWh?.name}${effectiveComposerBrand ? ` (${effectiveComposerBrand})` : ''}. Reste disponible à ajouter : ${remainingAvailableForComposer}.`
      );
      return;
    }

    const newItem = buildComposerItem();
    if (!newItem) return;

    setTransferItems((prev) => {
      const existingIdx = prev.findIndex((it) => it.key === newItem.key);
      if (existingIdx >= 0) {
        const updated = [...prev];
        updated[existingIdx] = {
          ...updated[existingIdx],
          quantity: updated[existingIdx].quantity + newItem.quantity,
          targetLocation: newItem.targetLocation || updated[existingIdx].targetLocation,
        };
        return updated;
      }
      return [...prev, newItem];
    });

    // Reset composer for fast next-piece addition
    setArticleId('');
    setSelectedBrand(undefined);
    setSourceSlotId('');
    setTargetSlotMode('__NEW__');
    setTargetPackaging('');
    setQuantity(1);
    setTargetLocation('');
    setInfoMessage(
      `${newItem.mainReference} (+${newItem.quantity} ${newItem.unit}) ajouté à la liste de transfert.`
    );
  };

  const handleUpdateQueueQty = (key: string, nextQty: number) => {
    setTransferItems((prev) =>
      prev.map((it) =>
        it.key === key ? { ...it, quantity: Math.max(1, Math.floor(nextQty) || 1) } : it
      )
    );
  };

  const handleUpdateQueueLocation = (key: string, nextLoc: string) => {
    setTransferItems((prev) =>
      prev.map((it) => (it.key === key ? { ...it, targetLocation: nextLoc } : it))
    );
  };

  const handleRemoveQueueItem = (key: string) => {
    setTransferItems((prev) => prev.filter((it) => it.key !== key));
  };

  const handleSubmitStep1 = (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage('');
    setInfoMessage('');

    if (!isWarehousesValid) {
      setErrorMessage('Le magasin de départ et le magasin d’arrivée doivent être différents.');
      return;
    }
    if (!documentRef.trim()) {
      setErrorMessage('Le numéro de bordereau de transfert est obligatoire.');
      return;
    }

    // Build final items list: queued items + any valid piece currently selected in the composer
    const finalItems: TransferCartItem[] = [...transferItems];
    if (selectedArticle) {
      if (requiresSourceSlotChoice && !selectedSourceSlot) {
        setErrorMessage(
          `Veuillez choisir l’emplacement source pour ${selectedArticle.mainReference} avant de continuer.`
        );
        return;
      }
      const qtyToAdd = Math.floor(Number(quantity) || 0);
      if (qtyToAdd <= 0) {
        setErrorMessage('La quantité de la pièce sélectionnée doit être supérieure à zéro.');
        return;
      }
      if (qtyToAdd > remainingAvailableForComposer) {
        setErrorMessage(
          `Stock insuffisant pour ${selectedArticle.mainReference} au départ de ${sourceWh?.name}${effectiveComposerBrand ? ` (${effectiveComposerBrand})` : ''}. Disponible restant : ${remainingAvailableForComposer}, demandé : ${qtyToAdd}.`
        );
        return;
      }
      const composerItem = buildComposerItem();
      if (composerItem) {
        const existingIdx = finalItems.findIndex((it) => it.key === composerItem.key);
        if (existingIdx >= 0) {
          finalItems[existingIdx] = {
            ...finalItems[existingIdx],
            quantity: finalItems[existingIdx].quantity + composerItem.quantity,
            targetLocation: composerItem.targetLocation || finalItems[existingIdx].targetLocation,
          };
        } else {
          finalItems.push(composerItem);
        }
      }
    }

    if (finalItems.length === 0) {
      setErrorMessage('Veuillez ajouter au moins une pièce à transférer.');
      return;
    }

    // Final stock check across all items in finalItems
    const artTotals = new Map<string, number>();
    for (const it of finalItems) {
      const slotOrBrandAvail = getAvailableStockInSource(
        it.articleId,
        it.brand,
        it.sourceLocationSlotId
      );
      if (it.quantity <= 0 || it.quantity > slotOrBrandAvail) {
        setErrorMessage(
          `${it.mainReference}${it.brand ? ` (${it.brand})` : ''} : stock insuffisant dans ${sourceWh?.name} (${slotOrBrandAvail} dispo, ${it.quantity} demandé).`
        );
        return;
      }
      const nextSum = (artTotals.get(it.articleId) || 0) + it.quantity;
      const totalArtAvail = getAvailableStockInSource(it.articleId);
      if (nextSum > totalArtAvail) {
        setErrorMessage(
          `${it.mainReference} : quantité cumulée (${nextSum}) supérieure au stock disponible dans ${sourceWh?.name} (${totalArtAvail}).`
        );
        return;
      }
      artTotals.set(it.articleId, nextSum);
    }

    setPendingConfirmItems(finalItems);
    setIsConfirming(true);
  };

  const handleExecuteTransfer = () => {
    const itemsToExecute = pendingConfirmItems;
    if (itemsToExecute.length === 0) {
      setErrorMessage('Aucune pièce à transférer.');
      setIsConfirming(false);
      return;
    }

    const result = recordBatchTransfer({
      items: itemsToExecute.map((it) => ({
        articleId: it.articleId,
        sourceWarehouseId: sourceWhId,
        targetWarehouseId: targetWhId,
        quantity: it.quantity,
        brand: it.brand,
        sourceLocationSlotId: it.sourceLocationSlotId,
        targetLocationSlotId: it.targetLocationSlotId,
        targetPackaging: it.targetPackaging,
        targetLocation: it.targetLocation.trim() || undefined,
        createNewTargetSlot: it.createNewTargetSlot,
      })),
      documentRef: documentRef.trim(),
      reason: reason.trim() || `Transfert de ${sourceWh?.code} vers ${targetWh?.code}`,
      notes: notes.trim() || undefined,
    });

    if (!result.success) {
      setErrorMessage(result.error || 'Erreur lors du transfert.');
      setIsConfirming(false);
    } else {
      const msg =
        result.transferredCount === 1
          ? `Transfert de ${itemsToExecute[0].quantity} ${itemsToExecute[0].unit} (${itemsToExecute[0].mainReference}${itemsToExecute[0].brand ? ` · ${itemsToExecute[0].brand}` : ''}) de ${sourceWh?.code} vers ${targetWh?.code} exécuté avec succès.`
          : `Transfert groupé de ${result.transferredCount} pièces (${result.totalUnits} unités au total) de ${sourceWh?.code} vers ${targetWh?.code} exécuté avec succès.`;
      onSuccess(msg);
      onClose();
    }
  };

  const canProceedToConfirm =
    isWarehousesValid &&
    !hasQueueValidationError &&
    (transferItems.length > 0 || isComposerReadyToAdd);

  const confirmTotalUnits = pendingConfirmItems.reduce((sum, it) => sum + it.quantity, 0);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-900/50 backdrop-blur-xs overflow-y-auto">
      <div className="bg-white rounded-xl shadow-xl max-w-2xl w-full border border-slate-200 overflow-hidden my-6 animate-in fade-in zoom-in-95 duration-150">
        {/* Header */}
        <div className="px-6 py-4 bg-amber-500 text-slate-950 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="p-2 bg-amber-600/30 rounded-lg">
              <ArrowLeftRight className="w-5 h-5 text-slate-950" />
            </div>
            <div>
              <h2 className="text-base font-bold text-slate-950">
                Transfert Inter-Magasins (Mono ou Multi-Pièces)
              </h2>
              <p className="text-xs text-slate-900 font-medium">
                Ajoutez une ou plusieurs pièces d&apos;une même source vers une même destination
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-slate-950/70 hover:text-slate-950 p-1 cursor-pointer"
            aria-label="Fermer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {!isConfirming ? (
          <form onSubmit={handleSubmitStep1} className="p-5 sm:p-6 space-y-4 max-h-[82vh] overflow-y-auto">
            {errorMessage && (
              <div className="p-3 bg-rose-50 border border-rose-200 rounded-lg text-rose-700 text-xs font-medium">
                {errorMessage}
              </div>
            )}

            {infoMessage && (
              <div className="p-2.5 bg-emerald-50 border border-emerald-200 rounded-lg text-emerald-800 text-xs font-medium flex items-center justify-between gap-2">
                <span>{infoMessage}</span>
                <button
                  type="button"
                  onClick={() => setInfoMessage('')}
                  className="text-emerald-700 hover:text-emerald-900"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            {/* 1 & 2. Warehouse Source & Destination Selection */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 uppercase mb-1">
                  1. Magasin de départ (Source) *
                </label>
                <select
                  value={sourceWhId}
                  onChange={(e) => {
                    const nextSrc = e.target.value;
                    setSourceWhId(nextSrc);
                    if (nextSrc && targetWhId === nextSrc) {
                      setTargetWhId('');
                    }
                    setErrorMessage('');
                  }}
                  required
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-amber-500/20 focus:border-amber-500 font-medium"
                >
                  <option value="">-- Choisir le magasin de départ --</option>
                  {warehouses.map((wh) => (
                    <option key={wh.id} value={wh.id}>
                      {wh.code} - {wh.name}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 uppercase mb-1">
                  2. Magasin d&apos;arrivée (Cible) *
                </label>
                <select
                  value={targetWhId}
                  onChange={(e) => {
                    setTargetWhId(e.target.value);
                    setErrorMessage('');
                  }}
                  required
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-amber-500/20 focus:border-amber-500 font-medium"
                >
                  <option value="">-- Choisir le magasin d&apos;arrivée --</option>
                  {warehouses.map((wh) => (
                    <option key={wh.id} value={wh.id} disabled={wh.id === sourceWhId}>
                      {wh.code} - {wh.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {sourceWhId && targetWhId && sourceWhId === targetWhId && (
              <div className="p-2.5 bg-rose-50 border border-rose-200 text-rose-700 text-xs rounded-lg">
                Le magasin de départ et le magasin d&apos;arrivée ne peuvent pas être identiques.
              </div>
            )}

            {/* 3. Piece Selector & Add to Batch Section */}
            <div className="p-4 bg-slate-50/80 border border-slate-200 rounded-xl space-y-3.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold text-slate-800 uppercase tracking-wide">
                  3. Sélectionner et ajouter des pièces
                </span>
                {sourceWh && targetWh && (
                  <span className="text-[11px] font-mono font-semibold text-slate-600">
                    {sourceWh.code} ➔ {targetWh.code}
                  </span>
                )}
              </div>

              <ArticleSearchSelect
                articles={articles}
                selectedArticleId={articleId}
                selectedBrand={selectedBrand}
                expandByBrandAndWarehouse={true}
                onSelectBrandAndWarehouse={handleSelectBrandAndWarehouseLine}
                onSelectArticle={(art) => {
                  setArticleId(art.id);
                  setSelectedBrand(undefined);
                  setErrorMessage('');
                  setInfoMessage('');
                  if (transferItems.length === 0) {
                    const currentStockInSrc = getStockForArticleAndWarehouse(art.id, sourceWhId);
                    if (currentStockInSrc <= 0) {
                      const whWithStock = warehouses.find(
                        (w) => getStockForArticleAndWarehouse(art.id, w.id) > 0
                      );
                      if (whWithStock) {
                        setSourceWhId(whWithStock.id);
                        if (targetWhId === whWithStock.id) {
                          const otherWh = warehouses.find((w) => w.id !== whWithStock.id);
                          if (otherWh) setTargetWhId(otherWh.id);
                        }
                      }
                    }
                  }
                }}
                warehouseId={sourceWhId}
                getStockForWarehouse={getStockForArticleAndWarehouse}
                label="Rechercher une pièce (Référence, Marque & Dépôt)"
                helperText={
                  transferItems.length > 0 && sourceWh
                    ? `Source fixée : ${sourceWh.name}`
                    : 'Affiche toutes les marques et dépôts'
                }
                placeholder="Tapez réf (ex: 6i2499, 1R-0716), désignation, marque..."
              />

              {/* Interactive Multi-Brand & Multi-Depot availability list for selected reference */}
              {selectedArticle && allBrandWarehouseStockLines.length > 0 && (
                <div className="p-2.5 bg-white border border-slate-200 rounded-lg space-y-2">
                  <div className="flex items-center justify-between text-[11px] font-semibold text-slate-700">
                    <span className="flex items-center gap-1.5">
                      <Tag className="w-3.5 h-3.5 text-amber-600" />
                      <span>
                        Stocks disponibles pour{' '}
                        <strong className="font-mono text-slate-900">
                          {selectedArticle.mainReference}
                        </strong>
                      </span>
                    </span>
                    <span className="text-[10px] text-slate-500 font-normal">
                      Cliquez pour choisir la marque
                    </span>
                  </div>

                  <div className="space-y-1 max-h-32 overflow-y-auto pr-0.5">
                    {allBrandWarehouseStockLines.map((line) => {
                      const isOtherSourceLocked =
                        transferItems.length > 0 && !!sourceWhId && line.warehouseId !== sourceWhId;
                      const isCurrentSelection =
                        sourceWhId === line.warehouseId &&
                        (selectedBrand !== undefined
                          ? cleanBrandName(selectedBrand).toLowerCase() ===
                            cleanBrandName(line.brand).toLowerCase()
                          : allArticleBrands.length === 1);

                      return (
                        <button
                          key={line.key}
                          type="button"
                          disabled={isOtherSourceLocked}
                          onClick={() =>
                            handleSelectBrandAndWarehouseLine(
                              selectedArticle,
                              line.brand,
                              line.warehouseId
                            )
                          }
                          className={`w-full text-left px-2.5 py-1.5 rounded-lg border text-xs flex items-center justify-between gap-2 transition-all ${
                            isOtherSourceLocked
                              ? 'bg-slate-50 border-slate-100 text-slate-400 opacity-60 cursor-not-allowed'
                              : isCurrentSelection
                              ? 'bg-amber-100/90 border-amber-400 text-slate-950 font-semibold cursor-pointer'
                              : line.qty > 0
                              ? 'bg-white hover:bg-amber-50/70 border-slate-200 text-slate-800 cursor-pointer'
                              : 'bg-slate-50 border-slate-200/70 text-slate-500 cursor-pointer'
                          }`}
                        >
                          <div className="flex items-center gap-2 min-w-0 flex-1 flex-wrap">
                            <span className="font-semibold text-slate-900 shrink-0">
                              {line.brand || 'Sans marque'}
                            </span>
                            <span className="text-slate-400">·</span>
                            <span className="inline-flex items-center gap-1 text-slate-600 font-medium text-[11px] shrink-0">
                              <Building2 className="w-3 h-3 text-amber-600" />
                              {line.warehouseName}
                            </span>
                            {line.location && line.location !== 'Non renseigné' && (
                              <span className="text-[10px] font-mono text-slate-500 truncate">
                                ({line.location})
                              </span>
                            )}
                          </div>

                          <span
                            className={`font-mono font-bold text-[11px] shrink-0 tabular-nums ${
                              line.qty > 0 ? 'text-emerald-700' : 'text-rose-600'
                            }`}
                          >
                            {line.qty} {selectedArticle.unit}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Brand selection dropdown if multiple brands */}
              {selectedArticle && sourceBrandsList.length > 1 && (
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 uppercase mb-1">
                    Marque à transférer ({sourceWh?.name || 'Source'})
                  </label>
                  <select
                    value={
                      selectedBrand === undefined
                        ? '__ALL__'
                        : selectedBrand === ''
                        ? '__UNBRANDED__'
                        : selectedBrand
                    }
                    onChange={(e) => {
                      const raw = e.target.value;
                      const nextBrand =
                        raw === '__ALL__' ? undefined : raw === '__UNBRANDED__' ? '' : raw;
                      setSelectedBrand(nextBrand);
                      if (nextBrand !== undefined && transferItems.length === 0) {
                        const entryInCurrentWh = sourceBrandsList.find(
                          (b) =>
                            cleanBrandName(b.brand).toLowerCase() ===
                            cleanBrandName(nextBrand).toLowerCase()
                        );
                        if (!entryInCurrentWh || entryInCurrentWh.qty <= 0) {
                          const lineWithStock = allBrandWarehouseStockLines.find(
                            (l) =>
                              cleanBrandName(l.brand).toLowerCase() ===
                                cleanBrandName(nextBrand).toLowerCase() && l.qty > 0
                          );
                          if (lineWithStock) {
                            setSourceWhId(lineWithStock.warehouseId);
                            if (targetWhId === lineWithStock.warehouseId) {
                              const otherWh = warehouses.find(
                                (w) => w.id !== lineWithStock.warehouseId
                              );
                              if (otherWh) setTargetWhId(otherWh.id);
                            }
                          }
                        }
                      }
                    }}
                    className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-amber-500/20 focus:border-amber-500 font-medium"
                  >
                    <option value="__ALL__">
                      Toutes marques disponibles dans {sourceWh?.name || 'la source'} ({totalAvailableAtSource})
                    </option>
                    {sourceBrandsList.map((b) => (
                      <option key={b.brand || '__UNBRANDED__'} value={b.brand || '__UNBRANDED__'}>
                        {b.brand || 'Sans marque'} — Dispo source : {b.qty}
                        {b.qty === 0 && b.totalAllWh > 0 ? ` (Autre dépôt : ${b.totalAllWh})` : ''}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {/* Source & Target Multi-Location Slots */}
              {selectedArticle && requiresSourceSlotChoice && (
                <div className="p-2.5 bg-amber-50/80 border border-amber-300 rounded-lg space-y-1.5">
                  <label className="block text-[11px] font-bold text-amber-950 uppercase flex items-center gap-1.5">
                    <MapPin className="w-3.5 h-3.5 text-amber-700" />
                    Emplacement source à prélever ({sourceWh?.name}) *
                  </label>
                  <select
                    value={sourceSlotId}
                    onChange={(e) => {
                      const val = e.target.value;
                      setSourceSlotId(val);
                      const chosen = sourceBrandSlots.find((sl) => sl.id === val);
                      if (chosen?.packaging && targetSlotMode === '__NEW__' && !targetPackaging) {
                        setTargetPackaging(chosen.packaging);
                      }
                      setErrorMessage('');
                    }}
                    className="w-full px-2.5 py-1.5 text-xs font-semibold bg-white border border-amber-400 rounded-lg text-slate-900 focus:outline-none focus:border-amber-600"
                  >
                    <option value="">-- Choisir l’emplacement de départ --</option>
                    {sourceBrandSlots.map((sl) => (
                      <option key={sl.id} value={sl.id}>
                        {formatSlotDisplayLabel(sl)} — Dispo : {sl.quantity} {selectedArticle.unit}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {/* Quantity + Target Slot/Location + Add Button */}
              {selectedArticle && (
                <div className="space-y-3 pt-1">
                  {/* Compact Stock Preview */}
                  {sourceWh && targetWh && (
                    <div className="flex items-center justify-between gap-2 px-3 py-2 bg-white border border-slate-200 rounded-lg text-[11px]">
                      <div className="truncate">
                        <span className="text-slate-500">{sourceWh.code} : </span>
                        <strong className="font-mono text-slate-900 tabular-nums">
                          {remainingAvailableForComposer}
                        </strong>
                        <span className="text-slate-400 mx-1">➔</span>
                        <strong className="font-mono text-amber-700 tabular-nums">
                          {Math.max(0, remainingAvailableForComposer - (Number(quantity) || 0))}
                        </strong>
                        {alreadyQueuedForComposer > 0 && (
                          <span className="text-slate-400 ml-1">
                            ({alreadyQueuedForComposer} déjà dans la liste)
                          </span>
                        )}
                      </div>
                      <div className="truncate text-right">
                        <span className="text-slate-500">{targetWh.code} : </span>
                        <strong className="font-mono text-slate-900 tabular-nums">
                          {targetCurrentStock}
                        </strong>
                        <span className="text-slate-400 mx-1">➔</span>
                        <strong className="font-mono text-emerald-700 tabular-nums">
                          {targetCurrentStock + alreadyQueuedForComposer + (Number(quantity) || 0)}
                        </strong>
                      </div>
                    </div>
                  )}

                  {targetWhId && targetBrandSlots.length > 0 && (
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-700 uppercase mb-1">
                        Emplacement d’arrivée ({targetWh?.code})
                      </label>
                      <select
                        value={targetSlotMode}
                        onChange={(e) => {
                          const val = e.target.value;
                          setTargetSlotMode(val);
                          if (val === '__NEW__') {
                            setTargetPackaging(selectedSourceSlot?.packaging || '');
                            setTargetLocation('');
                          } else {
                            const matched = targetBrandSlots.find((sl) => sl.id === val);
                            if (matched) {
                              setTargetPackaging(matched.packaging || '');
                              const stripped = stripWarehousePrefix(
                                matched.location,
                                warehouses,
                                targetWh?.name
                              );
                              setTargetLocation(stripped === 'Non renseigné' ? '' : stripped);
                            }
                          }
                        }}
                        className="w-full px-2.5 py-1.5 text-xs font-semibold bg-white border border-slate-300 rounded-lg text-slate-900 focus:outline-none focus:border-amber-500"
                      >
                        {targetBrandSlots.map((sl) => (
                          <option key={sl.id} value={sl.id}>
                            Ajouter à : {formatSlotDisplayLabel(sl)} (Stock : {sl.quantity})
                          </option>
                        ))}
                        <option value="__NEW__">
                          + Nouvel emplacement / conditionnement dans {targetWh?.name}
                        </option>
                      </select>
                    </div>
                  )}

                  <datalist id="transfer-packaging-datalist">
                    {PACKAGING_SUGGESTIONS.map((pkg) => (
                      <option key={pkg} value={pkg} />
                    ))}
                  </datalist>

                  <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end">
                    <div className="sm:col-span-2">
                      <div className="flex items-center justify-between mb-1">
                        <label className="text-[11px] font-semibold text-slate-700 uppercase">
                          Qté *
                        </label>
                        <span className="text-[10px] text-slate-500 font-mono tabular-nums">
                          /{remainingAvailableForComposer}
                        </span>
                      </div>
                      <NumericInput
                        min={1}
                        max={remainingAvailableForComposer}
                        value={quantity}
                        onChange={(val) => setQuantity(Math.max(1, Math.floor(val)))}
                        placeholder="1"
                        className="w-full px-2.5 py-2 text-sm font-mono font-bold bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-amber-500/20 focus:border-amber-500 tabular-nums"
                      />
                    </div>

                    <div className="sm:col-span-3">
                      <label className="text-[11px] font-semibold text-slate-700 uppercase mb-1 block truncate">
                        Cond. cible
                      </label>
                      <input
                        type="text"
                        list="transfer-packaging-datalist"
                        value={targetPackaging}
                        onChange={(e) => setTargetPackaging(e.target.value)}
                        placeholder="Sachet, Paquet..."
                        className="w-full px-2.5 py-2 text-xs font-semibold bg-white border border-slate-300 rounded-lg text-slate-900 focus:outline-none focus:border-amber-500"
                      />
                    </div>

                    <div className="sm:col-span-4">
                      <label className="text-[11px] font-semibold text-slate-700 uppercase mb-1 flex items-center gap-1">
                        <MapPin className="w-3 h-3 text-amber-600" />
                        <span className="truncate">Empl. {targetWh?.code || 'cible'}</span>
                      </label>
                      <input
                        type="text"
                        value={targetLocation}
                        onChange={(e) => setTargetLocation(e.target.value)}
                        placeholder="Ex: Rayon A1"
                        className="w-full px-2.5 py-2 text-xs font-mono bg-white border border-slate-300 rounded-lg text-slate-900 focus:outline-none focus:ring-2 focus:ring-amber-500/20 focus:border-amber-500"
                      />
                    </div>

                    <div className="sm:col-span-3">
                      <button
                        type="button"
                        onClick={handleAddPieceToQueue}
                        disabled={!isComposerReadyToAdd}
                        className="w-full px-2.5 py-2 text-xs font-bold bg-slate-900 hover:bg-slate-800 disabled:opacity-40 disabled:cursor-not-allowed text-white rounded-lg transition-colors inline-flex items-center justify-center gap-1 cursor-pointer whitespace-nowrap"
                      >
                        <Plus className="w-3.5 h-3.5 text-amber-400" />
                        Ajouter
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </div>

            {/* 4. Queued Multi-Piece Transfer List */}
            {transferItems.length > 0 && (
              <div className="border border-slate-200 rounded-xl overflow-hidden bg-white">
                <div className="px-4 py-2.5 bg-slate-900 text-white flex items-center justify-between gap-2 text-xs">
                  <div className="flex items-center gap-2 font-bold">
                    <Package className="w-4 h-4 text-amber-400" />
                    <span>
                      Pièces à transférer ({transferItems.length} réf. ·{' '}
                      <span className="font-mono text-amber-300 tabular-nums">
                        {totalQueuedUnits}
                      </span>{' '}
                      unité{totalQueuedUnits > 1 ? 's' : ''})
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setTransferItems([])}
                    className="text-[11px] text-slate-300 hover:text-white underline cursor-pointer"
                  >
                    Tout vider
                  </button>
                </div>

                <div className="divide-y divide-slate-200 max-h-60 overflow-y-auto">
                  {transferItems.map((item, idx) => {
                    const rowError = itemValidationErrors[idx];
                    const availInSrc = getAvailableStockInSource(
                      item.articleId,
                      item.brand,
                      item.sourceLocationSlotId
                    );
                    return (
                      <div
                        key={item.key}
                        className={`px-3.5 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 text-xs ${
                          rowError ? 'bg-rose-50/70' : 'bg-white'
                        }`}
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="font-mono font-bold text-slate-900">
                              {item.mainReference}
                            </span>
                            {item.brand !== undefined && (
                              <span className="text-[11px] text-slate-500">
                                · {item.brand || 'Sans marque'}
                              </span>
                            )}
                            <span className="text-[11px] font-mono text-slate-500 tabular-nums">
                              (Dispo : {availInSrc})
                            </span>
                          </div>
                          <div className="text-[11px] text-slate-600 truncate">
                            {item.designation}
                          </div>
                          {(item.sourceSlotLabel || item.targetPackaging) && (
                            <div className="text-[10px] font-mono text-amber-800 mt-0.5 truncate">
                              {item.sourceSlotLabel ? `Départ : ${item.sourceSlotLabel}` : ''}
                              {item.sourceSlotLabel && item.targetPackaging ? ' ➔ ' : ''}
                              {item.targetPackaging ? `Cible : ${item.targetPackaging}` : ''}
                            </div>
                          )}
                          {rowError && (
                            <div className="text-[11px] font-semibold text-rose-700 mt-0.5">
                              {rowError}
                            </div>
                          )}
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          <input
                            type="text"
                            value={item.targetLocation}
                            onChange={(e) =>
                              handleUpdateQueueLocation(item.key, e.target.value)
                            }
                            placeholder="Empl. cible"
                            className="w-28 px-2 py-1 text-[11px] font-mono border border-slate-200 rounded bg-slate-50 focus:bg-white focus:outline-none focus:border-amber-500"
                            title="Emplacement dans le magasin d'arrivée"
                          />

                          <div className="flex items-center gap-1">
                            <NumericInput
                              min={1}
                              max={Math.max(1, availInSrc)}
                              value={item.quantity}
                              onChange={(val) => handleUpdateQueueQty(item.key, val)}
                              className={`w-16 px-2 py-1 text-right font-mono font-bold border rounded tabular-nums focus:outline-none ${
                                rowError
                                  ? 'border-rose-400 text-rose-800 bg-white'
                                  : 'border-slate-300 text-slate-900 bg-white focus:border-amber-500'
                              }`}
                            />
                            <span className="text-[10px] text-slate-500 w-6 truncate">
                              {item.unit}
                            </span>
                          </div>

                          <button
                            type="button"
                            onClick={() => handleRemoveQueueItem(item.key)}
                            className="p-1.5 text-slate-400 hover:text-rose-600 rounded hover:bg-rose-50 transition-colors cursor-pointer"
                            title="Retirer cette pièce"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* 5. Document Ref & Reason */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-1">
              <div>
                <label className="block text-xs font-semibold text-slate-700 uppercase mb-1">
                  N° Bordereau de transfert *
                </label>
                <input
                  type="text"
                  required
                  value={documentRef}
                  onChange={(e) => setDocumentRef(e.target.value)}
                  placeholder="Ex: BT-2026-042"
                  className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-amber-500/20 focus:border-amber-500"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 uppercase mb-1">
                  Motif du transfert
                </label>
                <input
                  type="text"
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  placeholder="Ex: Réapprovisionnement boutique..."
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
            </div>

            {/* Notes */}
            <div>
              <label className="block text-xs font-semibold text-slate-700 uppercase mb-1">
                Transporteur / Véhicule de liaison
              </label>
              <textarea
                rows={2}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Ex: Camionnette liaison Dakar-Thiès, Chauffeur Moussa..."
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
              />
            </div>

            {/* Footer Actions */}
            <div className="pt-4 border-t border-slate-200 flex items-center justify-between gap-3">
              <div className="text-xs text-slate-500">
                {transferItems.length > 0 ? (
                  <span>
                    <strong className="text-slate-900 font-mono">{transferItems.length}</strong>{' '}
                    pièce{transferItems.length > 1 ? 's' : ''} prête{transferItems.length > 1 ? 's' : ''}
                    {selectedArticle && isComposerReadyToAdd ? ' (+1 en cours)' : ''}
                  </span>
                ) : (
                  <span>Ajoutez plusieurs pièces ou validez directement la pièce sélectionnée.</span>
                )}
              </div>

              <div className="flex items-center gap-2.5 shrink-0">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors cursor-pointer"
                >
                  Annuler
                </button>
                <button
                  type="submit"
                  disabled={!canProceedToConfirm}
                  className="px-5 py-2 text-sm font-bold text-slate-950 bg-amber-500 hover:bg-amber-400 disabled:opacity-50 disabled:cursor-not-allowed rounded-lg shadow-xs transition-colors inline-flex items-center gap-1.5 cursor-pointer"
                >
                  Vérifier &amp; Confirmer
                </button>
              </div>
            </div>
          </form>
        ) : (
          /* Confirmation Step 2 */
          <div className="p-6 space-y-4 max-h-[82vh] overflow-y-auto">
            <div className="p-4 bg-amber-50 border border-amber-200 rounded-xl text-amber-950 text-sm space-y-3">
              <div className="flex items-center gap-2 font-bold text-amber-900">
                <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0" />
                <span>
                  Confirmation du transfert ({pendingConfirmItems.length} pièce
                  {pendingConfirmItems.length > 1 ? 's' : ''} · {confirmTotalUnits} unité
                  {confirmTotalUnits > 1 ? 's' : ''})
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 p-3 bg-white rounded-lg border border-amber-200 text-xs">
                <div>
                  <span className="text-slate-500 block text-[10px] uppercase font-semibold">
                    Départ (Source)
                  </span>
                  <strong className="text-slate-900">
                    {sourceWh?.name} ({sourceWh?.code})
                  </strong>
                </div>
                <div>
                  <span className="text-slate-500 block text-[10px] uppercase font-semibold">
                    Destination (Cible)
                  </span>
                  <strong className="text-slate-900">
                    {targetWh?.name} ({targetWh?.code})
                  </strong>
                </div>
                <div>
                  <span className="text-slate-500 block text-[10px] uppercase font-semibold">
                    Bordereau
                  </span>
                  <strong className="font-mono text-slate-900">{documentRef}</strong>
                </div>
              </div>

              {/* Table of all pieces to transfer */}
              <div className="bg-white rounded-lg border border-amber-200 overflow-hidden">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200 text-[10px] uppercase font-semibold text-slate-500">
                    <tr>
                      <th className="py-2 px-3">Référence</th>
                      <th className="py-2 px-3">Désignation</th>
                      <th className="py-2 px-3">Empl. cible</th>
                      <th className="py-2 px-3 text-right">Qté</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {pendingConfirmItems.map((it) => (
                      <tr key={it.key}>
                        <td className="py-2 px-3 font-mono font-bold text-slate-900 whitespace-nowrap">
                          {it.mainReference}
                        </td>
                        <td className="py-2 px-3">
                          <div className="font-medium text-slate-900">{it.designation}</div>
                          {it.brand !== undefined && (
                            <div className="text-[11px] text-slate-500">
                              {it.brand || 'Sans marque'}
                            </div>
                          )}
                        </td>
                        <td className="py-2 px-3 font-mono text-[11px] text-slate-600">
                          {it.targetLocation || '—'}
                        </td>
                        <td className="py-2 px-3 text-right font-mono font-bold text-slate-900 tabular-nums whitespace-nowrap">
                          {it.quantity} {it.unit}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <p className="text-[11px] text-amber-800">
                Les stocks des dépôts source et destination seront mis à jour de manière atomique sous le même bordereau <strong className="font-mono">{documentRef}</strong>.
              </p>
            </div>

            <div className="pt-4 border-t border-slate-200 flex items-center justify-end gap-3">
              <button
                type="button"
                onClick={() => setIsConfirming(false)}
                className="px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer"
              >
                Retour
              </button>
              <button
                type="button"
                onClick={handleExecuteTransfer}
                className="px-5 py-2 text-sm font-bold text-white bg-slate-900 hover:bg-slate-800 rounded-lg shadow-xs inline-flex items-center gap-2 cursor-pointer"
              >
                <ShieldCheck className="w-4 h-4 text-emerald-400" />
                Valider définitivement le transfert
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
