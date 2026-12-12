import {
  Article,
  Sale,
  StockLocationSlot,
  StockMovement,
  Warehouse,
  WarehouseStock,
} from '../types';
import {
  UNBRANDED_MAP_KEY,
  cleanBrandName,
  createLocationSlotId,
  formatSlotDisplayLabel,
  isVirtualLegacySlotId,
  normalizeSlotLocation,
  normalizeSlotPackaging,
  reconcileWarehouseStockFromSlots,
  toBrandMapKey,
} from './articleHelpers';

export interface StockDeltaOp {
  articleId: string;
  warehouseId: string;
  delta: number;
  brand?: string;
  slotId?: string;
  packaging?: string;
  location?: string;
  invoiceNumber?: string;
  createNewSlot?: boolean;
  allowNegative?: boolean;
  /** Optional fallback snapshot used only if the document does not yet exist on Firestore */
  fallbackStockSnapshot?: WarehouseStock;
  /** Optional explicit location override for non-slot records */
  shelfLocationOverride?: string;
}

/**
 * Pure deterministic reconciler ensuring:
 *   - If locationSlots exists: quantity === sum(locationSlots) and brandBreakdown === grouped slot totals
 *   - Otherwise: quantity >= 0 integer and sum(brandBreakdown) === quantity (when brandBreakdown is present)
 */
export function reconcileStockRecordStrict(
  st: WarehouseStock,
  options?: { warehouses?: Warehouse[]; warehouseName?: string }
): WarehouseStock {
  if (st.locationSlots && st.locationSlots.length > 0) {
    const whName =
      options?.warehouseName?.trim() ||
      options?.warehouses?.find((w) => w.id === st.warehouseId)?.name ||
      (st.warehouseId === 'mag_principal' ? 'Magasin' : '');
    const slotBrandTotals: Record<string, number> = {};
    const slotBrandLocLabels = new Map<string, string[]>();
    const slotBrandInvoices = new Map<string, Set<string>>();
    const allFormattedLocs: string[] = [];
    const allPositiveFormattedLocs: string[] = [];
    let slotSum = 0;

    const cleanSlots: StockLocationSlot[] = st.locationSlots.map((sl) => {
      const cb = cleanBrandName(sl.brand);
      const bk = toBrandMapKey(cb);
      const q = Math.max(0, Math.floor(Number(sl.quantity) || 0));
      const cleanPkg = normalizeSlotPackaging(sl.packaging);
      const cleanLoc = normalizeSlotLocation(sl.location, options?.warehouses, whName || undefined);
      const cleanInv = sl.invoiceNumber?.trim() || undefined;

      slotBrandTotals[bk] = (slotBrandTotals[bk] || 0) + q;
      slotSum += q;

      const label = formatSlotDisplayLabel({ packaging: cleanPkg, location: cleanLoc });
      if (label && label !== 'Non renseigné') {
        const formatted = whName ? `${whName} : ${label}` : label;
        const bList = slotBrandLocLabels.get(bk) || [];
        if (!bList.includes(formatted)) bList.push(formatted);
        slotBrandLocLabels.set(bk, bList);
        if (!allFormattedLocs.includes(formatted)) allFormattedLocs.push(formatted);
        if (q > 0 && !allPositiveFormattedLocs.includes(formatted)) {
          allPositiveFormattedLocs.push(formatted);
        }
      }

      if (cleanInv) {
        const invSet = slotBrandInvoices.get(bk) || new Set<string>();
        invSet.add(cleanInv);
        slotBrandInvoices.set(bk, invSet);
      }

      const nextSlot: StockLocationSlot = {
        ...sl,
        brand: cb,
        location: cleanLoc,
        quantity: q,
      };
      if (cleanPkg) nextSlot.packaging = cleanPkg;
      else delete nextSlot.packaging;
      if (cleanInv) nextSlot.invoiceNumber = cleanInv;
      else delete nextSlot.invoiceNumber;
      return nextSlot;
    });

    const nextBrandLocations: Record<string, string> = {};
    for (const k of Object.keys(slotBrandTotals)) {
      const labels = slotBrandLocLabels.get(k);
      nextBrandLocations[k] = labels && labels.length > 0 ? labels.join(' • ') : 'Non renseigné';
    }

    const nextBrandInvoices: Record<string, string> = {};
    for (const [k, invSet] of slotBrandInvoices.entries()) {
      if (invSet.size > 0) nextBrandInvoices[k] = Array.from(invSet).join(', ');
    }

    const nextShelfLocation =
      allPositiveFormattedLocs.length > 0
        ? allPositiveFormattedLocs.join(' • ')
        : allFormattedLocs.length > 0
        ? allFormattedLocs.join(' • ')
        : 'Non renseigné';

    const existingBd = st.brandBreakdown || {};
    const bdKeysMatch =
      Object.keys(slotBrandTotals).length === Object.keys(existingBd).length &&
      Object.keys(slotBrandTotals).every((k) => existingBd[k] === slotBrandTotals[k]);
    const existingBl = st.brandLocations || {};
    const blKeysMatch =
      Object.keys(nextBrandLocations).length === Object.keys(existingBl).length &&
      Object.keys(nextBrandLocations).every((k) => existingBl[k] === nextBrandLocations[k]);
    const slotsClean = st.locationSlots.every(
      (sl, idx) =>
        sl.brand === cleanSlots[idx].brand &&
        sl.quantity === cleanSlots[idx].quantity &&
        (sl.location || '') === (cleanSlots[idx].location || '') &&
        (sl.packaging || '') === (cleanSlots[idx].packaging || '')
    );

    if (
      st.quantity === slotSum &&
      bdKeysMatch &&
      blKeysMatch &&
      slotsClean &&
      (st.shelfLocation || 'Non renseigné') === nextShelfLocation
    ) {
      return st;
    }

    return {
      ...st,
      quantity: slotSum,
      brandBreakdown: slotBrandTotals,
      brandLocations: nextBrandLocations,
      ...(Object.keys(nextBrandInvoices).length > 0 ? { brandInvoices: nextBrandInvoices } : {}),
      shelfLocation: nextShelfLocation,
      locationSlots: cleanSlots,
    };
  }

  const cleanQty = Math.max(0, Math.round(Number(st.quantity) || 0));
  if (!st.brandBreakdown || typeof st.brandBreakdown !== 'object') {
    return st.quantity === cleanQty ? st : { ...st, quantity: cleanQty };
  }

  const rawKeys = Object.keys(st.brandBreakdown);
  if (rawKeys.length === 0) {
    return st.quantity === cleanQty ? st : { ...st, quantity: cleanQty };
  }

  const namedMap = new Map<string, { label: string; qty: number }>();
  let placeholderQty = 0;
  let hadPlaceholderKey = false;

  for (const rawKey of rawKeys) {
    const val = cleanQty === 0 ? 0 : Math.max(0, Math.round(Number(st.brandBreakdown[rawKey]) || 0));
    const cleanKey = cleanBrandName(rawKey);
    if (!cleanKey) {
      hadPlaceholderKey = true;
      placeholderQty += val;
    } else {
      const norm = cleanKey.toLowerCase();
      const existing = namedMap.get(norm);
      if (existing) {
        existing.qty += val;
      } else {
        namedMap.set(norm, { label: cleanKey, qty: val });
      }
    }
  }

  const nextBd: Record<string, number> = {};
  for (const entry of namedMap.values()) {
    nextBd[entry.label] = entry.qty;
  }
  if (namedMap.size > 0) {
    if (hadPlaceholderKey && placeholderQty > 0) {
      nextBd[UNBRANDED_MAP_KEY] = placeholderQty;
    }
  } else if (hadPlaceholderKey) {
    nextBd[UNBRANDED_MAP_KEY] = placeholderQty;
  }

  const finalKeys = Object.keys(nextBd);
  let bdSum = finalKeys.reduce((acc, k) => acc + nextBd[k], 0);

  if (cleanQty === 0) {
    for (const k of finalKeys) nextBd[k] = 0;
  } else if (bdSum > cleanQty) {
    let excess = bdSum - cleanQty;
    if (Object.prototype.hasOwnProperty.call(nextBd, UNBRANDED_MAP_KEY) && nextBd[UNBRANDED_MAP_KEY] > 0) {
      const cut = Math.min(nextBd[UNBRANDED_MAP_KEY], excess);
      nextBd[UNBRANDED_MAP_KEY] -= cut;
      excess -= cut;
    }
    if (excess > 0) {
      const sortedKeys = [...finalKeys].sort((a, b) => (nextBd[b] || 0) - (nextBd[a] || 0));
      for (const k of sortedKeys) {
        if (excess <= 0) break;
        const avail = Math.max(0, nextBd[k] || 0);
        if (avail > 0) {
          const cut = Math.min(avail, excess);
          nextBd[k] = avail - cut;
          excess -= cut;
        }
      }
    }
  } else if (bdSum < cleanQty) {
    const diff = cleanQty - bdSum;
    if (Object.prototype.hasOwnProperty.call(nextBd, UNBRANDED_MAP_KEY)) {
      nextBd[UNBRANDED_MAP_KEY] = (nextBd[UNBRANDED_MAP_KEY] || 0) + diff;
    } else if (finalKeys.length > 0) {
      nextBd[finalKeys[0]] = (nextBd[finalKeys[0]] || 0) + diff;
    } else {
      nextBd[UNBRANDED_MAP_KEY] = diff;
    }
  }

  const normalizedKeys = Object.keys(nextBd);
  const unchanged =
    st.quantity === cleanQty &&
    rawKeys.length === normalizedKeys.length &&
    normalizedKeys.every(
      (k) =>
        Object.prototype.hasOwnProperty.call(st.brandBreakdown, k) &&
        st.brandBreakdown![k] === nextBd[k]
    );

  return unchanged ? st : { ...st, quantity: cleanQty, brandBreakdown: nextBd };
}

/**
 * Pure, deterministic stock delta applicator executed inside Firestore `runTransaction`
 * so concurrent devices apply relative deltas (`-2`, `-3`, `+10`) on top of the LIVE
 * server document instead of overwriting each other with stale local quantities.
 */
export function applyStockDeltaToServerRecord(
  serverRec: WarehouseStock | undefined,
  op: StockDeltaOp,
  options?: {
    warehouses?: Warehouse[];
    warehouseName?: string;
  }
): WarehouseStock {
  const nowIso = new Date().toISOString();
  const baseRaw = serverRec || op.fallbackStockSnapshot;
  const base = baseRaw ? reconcileStockRecordStrict(baseRaw) : undefined;
  const cleanBrand = cleanBrandName(op.brand);
  const normBrand = cleanBrand.toLowerCase();
  const delta = Math.round(Number(op.delta) || 0);
  const whName =
    options?.warehouseName ||
    options?.warehouses?.find((w) => w.id === op.warehouseId)?.name ||
    'Magasin';

  const shouldUseSlots = Boolean(
    (base?.locationSlots && base.locationSlots.length > 0) ||
      (op.slotId && !isVirtualLegacySlotId(op.slotId)) ||
      (op.packaging && op.packaging.trim()) ||
      op.createNewSlot
  );

  if (shouldUseSlots) {
    const cleanPkg = normalizeSlotPackaging(op.packaging);
    const cleanLoc = normalizeSlotLocation(op.location, options?.warehouses, whName);

    const existingSlots: StockLocationSlot[] =
      base?.locationSlots && base.locationSlots.length > 0
        ? base.locationSlots.map((s) => ({
            ...s,
            brand: cleanBrandName(s.brand),
            quantity: Math.max(0, Math.floor(Number(s.quantity) || 0)),
          }))
        : base && base.quantity > 0
        ? Object.entries(
            base.brandBreakdown && Object.keys(base.brandBreakdown).length > 0
              ? base.brandBreakdown
              : { [cleanBrand]: base.quantity }
          ).map(([bk, bq]) => ({
            id: createLocationSlotId(),
            brand: cleanBrandName(bk),
            packaging: '',
            location: normalizeSlotLocation(
              base.brandLocations?.[bk] || base.shelfLocation,
              options?.warehouses,
              whName
            ),
            quantity: Math.max(0, Math.floor(Number(bq) || 0)),
            updatedAt: nowIso,
          }))
        : [];

    let targetIdx = -1;
    if (!op.createNewSlot) {
      if (op.slotId && !isVirtualLegacySlotId(op.slotId)) {
        targetIdx = existingSlots.findIndex((s) => s.id === op.slotId);
      }
      if (targetIdx === -1 && (cleanPkg || cleanLoc)) {
        targetIdx = existingSlots.findIndex(
          (s) =>
            cleanBrandName(s.brand).toLowerCase() === normBrand &&
            normalizeSlotPackaging(s.packaging).toLowerCase() === cleanPkg.toLowerCase() &&
            normalizeSlotLocation(s.location, options?.warehouses, whName).toLowerCase() ===
              cleanLoc.toLowerCase()
        );
      }
      if (targetIdx === -1 && cleanLoc) {
        targetIdx = existingSlots.findIndex(
          (s) =>
            cleanBrandName(s.brand).toLowerCase() === normBrand &&
            formatSlotDisplayLabel(s).toLowerCase() === cleanLoc.toLowerCase()
        );
      }
      if (targetIdx === -1) {
        const brandIndices: number[] = [];
        existingSlots.forEach((s, idx) => {
          if (cleanBrandName(s.brand).toLowerCase() === normBrand) {
            brandIndices.push(idx);
          }
        });
        if (brandIndices.length === 1) {
          const sole = existingSlots[brandIndices[0]];
          const isDifferentNewEntry =
            delta > 0 &&
            ((cleanPkg &&
              normalizeSlotPackaging(sole.packaging).toLowerCase() !== cleanPkg.toLowerCase()) ||
              (cleanLoc &&
                sole.location &&
                sole.location.toLowerCase() !== cleanLoc.toLowerCase()));
          if (!isDifferentNewEntry) {
            targetIdx = brandIndices[0];
          }
        } else if (brandIndices.length > 1) {
          if (delta < 0) {
            const withEnough = brandIndices.find(
              (i) => existingSlots[i].quantity >= Math.abs(delta)
            );
            if (withEnough !== undefined) {
              targetIdx = withEnough;
            } else {
              brandIndices.sort((a, b) => existingSlots[b].quantity - existingSlots[a].quantity);
              targetIdx = brandIndices[0];
            }
          } else {
            targetIdx = brandIndices[0];
          }
        }
      }
    }

    if (targetIdx >= 0) {
      const prevSlot = existingSlots[targetIdx];
      const nextQty = Math.max(0, prevSlot.quantity + delta);
      existingSlots[targetIdx] = {
        ...prevSlot,
        brand: cleanBrand,
        packaging: cleanPkg || prevSlot.packaging || '',
        location: cleanLoc || prevSlot.location || '',
        invoiceNumber: op.invoiceNumber?.trim() || prevSlot.invoiceNumber,
        quantity: nextQty,
        updatedAt: nowIso,
      };
    } else {
      existingSlots.push({
        id:
          op.slotId && !isVirtualLegacySlotId(op.slotId)
            ? op.slotId
            : createLocationSlotId(),
        brand: cleanBrand,
        packaging: cleanPkg,
        location: cleanLoc,
        invoiceNumber: op.invoiceNumber?.trim() || undefined,
        quantity: Math.max(0, delta),
        updatedAt: nowIso,
      });
    }

    const stockShell: WarehouseStock = base || {
      articleId: op.articleId,
      warehouseId: op.warehouseId,
      quantity: 0,
      brandBreakdown: {},
      brandLocations: {},
      shelfLocation: 'Non renseigné',
      lastInventoryDate: nowIso,
      updatedAt: nowIso,
    };

    const reconciled = reconcileWarehouseStockFromSlots(
      stockShell,
      existingSlots,
      whName,
      options?.warehouses
    );
    return {
      ...reconciled,
      lastInventoryDate: nowIso,
      updatedAt: nowIso,
    };
  }

  // Non-slot record
  const brandMapKey = toBrandMapKey(cleanBrand);
  if (base) {
    const prevQty = Math.max(0, Math.round(Number(base.quantity) || 0));
    const newQty = Math.max(0, prevQty + delta);
    const nextBreakdown: Record<string, number> = {};
    for (const [k, v] of Object.entries(base.brandBreakdown || {})) {
      const safeK = toBrandMapKey(k);
      nextBreakdown[safeK] = (nextBreakdown[safeK] || 0) + Math.max(0, Number(v) || 0);
    }
    const existingKeys = Object.keys(nextBreakdown);
    const currentBdSum = existingKeys.reduce(
      (acc, k) => acc + Math.max(0, Number(nextBreakdown[k]) || 0),
      0
    );

    if (currentBdSum < prevQty) {
      const matchKey =
        existingKeys.find((k) => cleanBrandName(k).toLowerCase() === normBrand) || brandMapKey;
      nextBreakdown[matchKey] =
        Math.max(0, Number(nextBreakdown[matchKey]) || 0) + (prevQty - currentBdSum);
    }

    if (delta > 0) {
      const bKey =
        Object.keys(nextBreakdown).find((k) => cleanBrandName(k).toLowerCase() === normBrand) ||
        brandMapKey;
      nextBreakdown[bKey] = Math.max(0, Number(nextBreakdown[bKey]) || 0) + delta;
    } else if (delta < 0) {
      let toDeduct = Math.min(prevQty, Math.abs(delta));
      const targetKey = Object.keys(nextBreakdown).find(
        (k) => cleanBrandName(k).toLowerCase() === normBrand
      );
      if (targetKey !== undefined) {
        const avail = Math.max(0, Number(nextBreakdown[targetKey]) || 0);
        const take = Math.min(avail, toDeduct);
        nextBreakdown[targetKey] = avail - take;
        toDeduct -= take;
      }
      if (toDeduct > 0) {
        for (const k of Object.keys(nextBreakdown)) {
          if (toDeduct <= 0) break;
          const avail = Math.max(0, Number(nextBreakdown[k]) || 0);
          if (avail > 0) {
            const take = Math.min(avail, toDeduct);
            nextBreakdown[k] = avail - take;
            toDeduct -= take;
          }
        }
      }
      if (newQty === 0) {
        for (const k of Object.keys(nextBreakdown)) {
          nextBreakdown[k] = 0;
        }
      }
    }

    const nextBrandLocs: Record<string, string> = {};
    for (const [k, v] of Object.entries(base.brandLocations || {})) {
      if (v) nextBrandLocs[toBrandMapKey(k)] = v;
    }
    const pureOverride = op.shelfLocationOverride
      ? normalizeSlotLocation(op.shelfLocationOverride, options?.warehouses, whName)
      : '';
    let nextShelfLoc = base.shelfLocation || 'Non renseigné';
    if (pureOverride) {
      const bLocKey =
        Object.keys(nextBrandLocs).find((k) => cleanBrandName(k).toLowerCase() === normBrand) ||
        brandMapKey;
      nextBrandLocs[bLocKey] = pureOverride;
      const uniqueLocs = Array.from(
        new Set(
          Object.values(nextBrandLocs)
            .map((v) => normalizeSlotLocation(v, options?.warehouses, whName))
            .filter(Boolean)
        )
      );
      nextShelfLoc = uniqueLocs.length > 0 ? uniqueLocs.join(' • ') : pureOverride;
    }

    return reconcileStockRecordStrict({
      ...base,
      quantity: newQty,
      brandBreakdown: nextBreakdown,
      shelfLocation: nextShelfLoc,
      ...(Object.keys(nextBrandLocs).length > 0 ? { brandLocations: nextBrandLocs } : {}),
      lastInventoryDate: nowIso,
      updatedAt: nowIso,
    });
  }

  const initialQty = Math.max(0, delta);
  const pureOverride = op.shelfLocationOverride
    ? normalizeSlotLocation(op.shelfLocationOverride, options?.warehouses, whName)
    : '';
  const shelfLoc = pureOverride || 'Non renseigné';
  return {
    articleId: op.articleId,
    warehouseId: op.warehouseId,
    quantity: initialQty,
    brandBreakdown: { [brandMapKey]: initialQty },
    shelfLocation: shelfLoc,
    ...(pureOverride ? { brandLocations: { [brandMapKey]: shelfLoc } } : {}),
    lastInventoryDate: nowIso,
    updatedAt: nowIso,
  };
}

// ============================================================================
// STOCK INTEGRITY AUDIT ENGINE
// ============================================================================

export type StockIntegrityIssueType =
  | 'SLOT_SUM_MISMATCH'
  | 'BREAKDOWN_MISMATCH'
  | 'DUPLICATE_RECORD'
  | 'INVALID_OR_ORPHAN'
  | 'LEDGER_DRIFT';

export type StockIntegritySeverity = 'CRITICAL' | 'WARNING';

export interface StockIntegrityIssue {
  id: string;
  type: StockIntegrityIssueType;
  severity: StockIntegritySeverity;
  articleId: string;
  articleRef: string;
  articleDesignation: string;
  warehouseId: string;
  warehouseName: string;
  currentQty: number;
  expectedQty: number;
  diff: number;
  title: string;
  details: string;
  autoFixable: boolean;
  lastMovementDate?: string;
  lastMovementRef?: string;
}

export interface StockIntegrityReport {
  checkedAt: string;
  totalRecordsScanned: number;
  structuralIssuesCount: number;
  ledgerDriftCount: number;
  criticalCount: number;
  warningCount: number;
  isStockFrozen: boolean;
  recentFrozenSalesCount: number;
  issues: StockIntegrityIssue[];
}

export function auditStockIntegrity(params: {
  articles: Article[];
  warehouses: Warehouse[];
  stocks: WarehouseStock[];
  movements: StockMovement[];
  sales: Sale[];
  isStockFrozen: boolean;
}): StockIntegrityReport {
  const { articles, warehouses, stocks, movements, sales, isStockFrozen } = params;
  const articleMap = new Map<string, Article>();
  articles.forEach((a) => articleMap.set(a.id, a));

  const warehouseMap = new Map<string, Warehouse>();
  warehouses.forEach((w) => warehouseMap.set(w.id, w));

  const issues: StockIntegrityIssue[] = [];
  const seenPairCounts = new Map<string, number>();
  const latestStockByPair = new Map<string, WarehouseStock>();
  const totalQtyByArticle = new Map<string, number>();

  for (const st of stocks) {
    if (!st || !st.articleId || !st.warehouseId) continue;
    const pairKey = `${st.articleId}__${st.warehouseId}`;
    seenPairCounts.set(pairKey, (seenPairCounts.get(pairKey) || 0) + 1);

    const prev = latestStockByPair.get(pairKey);
    if (!prev) {
      latestStockByPair.set(pairKey, st);
    } else {
      const prevTs = new Date(prev.updatedAt || prev.lastInventoryDate || 0).getTime();
      const curTs = new Date(st.updatedAt || st.lastInventoryDate || 0).getTime();
      if (curTs >= prevTs) {
        latestStockByPair.set(pairKey, st);
      }
    }
  }

  for (const [pairKey, st] of latestStockByPair.entries()) {
    const qty = Math.max(0, Math.round(Number(st.quantity) || 0));
    if (warehouseMap.has(st.warehouseId)) {
      totalQtyByArticle.set(st.articleId, (totalQtyByArticle.get(st.articleId) || 0) + qty);
    }

    const art = articleMap.get(st.articleId);
    const wh = warehouseMap.get(st.warehouseId);
    const artRef = art?.mainReference || st.articleId;
    const artDesig = art?.designation || 'Article supprimé ou inconnu';
    const whName = wh?.name || `Dépôt inconnu (${st.warehouseId})`;

    // 1. Duplicate records check
    const dupCount = seenPairCounts.get(pairKey) || 1;
    if (dupCount > 1) {
      issues.push({
        id: `dup_${pairKey}`,
        type: 'DUPLICATE_RECORD',
        severity: 'CRITICAL',
        articleId: st.articleId,
        articleRef: artRef,
        articleDesignation: artDesig,
        warehouseId: st.warehouseId,
        warehouseName: whName,
        currentQty: qty,
        expectedQty: qty,
        diff: 0,
        title: `Doublon de fiche stock (${dupCount} entrées)`,
        details: `${dupCount} enregistrements simultanés existent pour ${artRef} dans ${whName}.`,
        autoFixable: true,
      });
    }

    // 2. Invalid / Negative / Orphaned check
    const rawNum = Number(st.quantity);
    if (!Number.isFinite(rawNum) || rawNum < 0 || !wh || !art) {
      issues.push({
        id: `inv_${pairKey}`,
        type: 'INVALID_OR_ORPHAN',
        severity: 'CRITICAL',
        articleId: st.articleId,
        articleRef: artRef,
        articleDesignation: artDesig,
        warehouseId: st.warehouseId,
        warehouseName: whName,
        currentQty: Number.isFinite(rawNum) ? rawNum : 0,
        expectedQty: Math.max(0, Number.isFinite(rawNum) ? Math.round(rawNum) : 0),
        diff: 0,
        title: !wh
          ? 'Stock rattaché à un dépôt supprimé'
          : !art
          ? 'Stock rattaché à un article supprimé'
          : 'Quantité stock invalide ou négative',
        details: !wh
          ? `Ce stock (${qty}) référence un dépôt inexistant (${st.warehouseId}).`
          : !art
          ? `Ce stock (${qty}) référence un article introuvable (${st.articleId}).`
          : `Valeur brute détectée : ${String(st.quantity)}.`,
        autoFixable: true,
      });
      continue;
    }

    // 3. Location Slots vs Quantity consistency
    if (st.locationSlots && st.locationSlots.length > 0) {
      const slotSum = st.locationSlots.reduce(
        (acc, sl) => acc + Math.max(0, Math.floor(Number(sl.quantity) || 0)),
        0
      );
      if (slotSum !== qty) {
        issues.push({
          id: `slot_${pairKey}`,
          type: 'SLOT_SUM_MISMATCH',
          severity: 'CRITICAL',
          articleId: st.articleId,
          articleRef: artRef,
          articleDesignation: artDesig,
          warehouseId: st.warehouseId,
          warehouseName: whName,
          currentQty: qty,
          expectedQty: slotSum,
          diff: slotSum - qty,
          title: 'Écart entre total dépôt et somme des emplacements',
          details: `Total affiché : ${qty} • Somme des ${st.locationSlots.length} emplacement(s) Sachet/Paquet : ${slotSum}.`,
          autoFixable: true,
        });
      }
    } else if (st.brandBreakdown && Object.keys(st.brandBreakdown).length > 0) {
      // 4. Brand breakdown vs Quantity consistency
      const bdSum = Object.values(st.brandBreakdown).reduce(
        (acc, v) => acc + Math.max(0, Math.round(Number(v) || 0)),
        0
      );
      if (bdSum !== qty) {
        issues.push({
          id: `bd_${pairKey}`,
          type: 'BREAKDOWN_MISMATCH',
          severity: 'CRITICAL',
          articleId: st.articleId,
          articleRef: artRef,
          articleDesignation: artDesig,
          warehouseId: st.warehouseId,
          warehouseName: whName,
          currentQty: qty,
          expectedQty: bdSum,
          diff: qty - bdSum,
          title: 'Écart entre total dépôt et ventilation par marque',
          details: `Total dépôt : ${qty} • Somme des marques : ${bdSum}.`,
          autoFixable: true,
        });
      }
    }
  }

  // 5. Latest Movement stockAfter vs current WarehouseStock quantity check
  // Group latest movement per (articleId, warehouseId) where stockAfter is explicitly tracked
  const latestMvtByPair = new Map<string, { mvt: StockMovement; ts: number }>();

  for (const m of movements) {
    if (!m || !m.articleId || m.stockAfter === undefined || m.stockAfter === null) continue;
    if (m.stockScope === 'GLOBAL') continue;
    const ts = new Date(m.date).getTime() || 0;
    if (!ts) continue;

    // Determine which warehouse this movement's stockAfter refers to
    let whId: string | undefined;
    if (m.type === 'ENTREE' || m.type === 'AJUSTEMENT') {
      whId = m.targetWarehouseId || m.sourceWarehouseId;
    } else if (m.type === 'SORTIE') {
      whId = m.sourceWarehouseId;
    } else if (m.type === 'TRANSFERT') {
      // Transfer stockAfter is historically source warehouse remaining stock
      whId = m.sourceWarehouseId;
    }
    if (!whId || !warehouseMap.has(whId)) continue;

    const pairKey = `${m.articleId}__${whId}`;
    const existing = latestMvtByPair.get(pairKey);
    if (!existing || ts > existing.ts) {
      latestMvtByPair.set(pairKey, { mvt: m, ts });
    }
  }

  for (const [pairKey, { mvt, ts }] of latestMvtByPair.entries()) {
    const st = latestStockByPair.get(pairKey);
    const art = articleMap.get(mvt.articleId);
    if (!art) continue;
    const whId =
      mvt.type === 'ENTREE' || mvt.type === 'AJUSTEMENT'
        ? mvt.targetWarehouseId || mvt.sourceWarehouseId || ''
        : mvt.sourceWarehouseId || '';
    const wh = warehouseMap.get(whId);
    if (!wh) continue;

    const currentQty = st ? Math.max(0, Math.round(Number(st.quantity) || 0)) : 0;
    const expectedFromMvt = Math.max(0, Math.round(Number(mvt.stockAfter) || 0));

    if (currentQty === expectedFromMvt) continue;

    // Never confuse a single warehouse's stock (e.g. Magasin = 6) with a legacy movement
    // that recorded the GLOBAL multi-warehouse total (e.g. 22 across all depots) before `stockScope: 'WAREHOUSE'`.
    const globalTotal = totalQtyByArticle.get(mvt.articleId) || 0;
    const otherWarehousesQty = Math.max(0, globalTotal - currentQty);
    if (mvt.stockScope !== 'WAREHOUSE') {
      if (expectedFromMvt === globalTotal) {
        continue;
      }
      if (otherWarehousesQty > 0 && expectedFromMvt > currentQty) {
        const mvtQty = Math.max(0, Math.round(Number(mvt.quantity) || 0));
        const legacyLooksGlobal =
          expectedFromMvt === currentQty + otherWarehousesQty ||
          (mvt.stockBefore !== undefined &&
            Math.round(Number(mvt.stockBefore) || 0) > currentQty + mvtQty);
        if (legacyLooksGlobal) {
          continue;
        }
      }
    }

    // Check if there was a later transfer INTO this warehouse (since transfers log source stockAfter, not target)
    // or any later movement affecting this warehouse without stockAfter
    let hasLaterUncoveredMvt = false;
    for (const other of movements) {
      if (other.articleId !== mvt.articleId || other.id === mvt.id) continue;
      const otherTs = new Date(other.date).getTime() || 0;
      if (otherTs < ts) continue;
      if (other.type === 'TRANSFERT' && other.targetWarehouseId === whId) {
        hasLaterUncoveredMvt = true;
        break;
      }
      if (
        (other.sourceWarehouseId === whId || other.targetWarehouseId === whId) &&
        (other.stockAfter === undefined || other.stockAfter === null || other.stockScope === 'GLOBAL')
      ) {
        hasLaterUncoveredMvt = true;
        break;
      }
    }
    if (hasLaterUncoveredMvt) continue;

    issues.push({
      id: `ledger_${pairKey}`,
      type: 'LEDGER_DRIFT',
      severity: 'WARNING',
      articleId: mvt.articleId,
      articleRef: art.mainReference,
      articleDesignation: art.designation,
      warehouseId: whId,
      warehouseName: wh.name,
      currentQty,
      expectedQty: expectedFromMvt,
      diff: currentQty - expectedFromMvt,
      title: 'Écart entre stock actuel et dernier mouvement enregistré',
      details: `Stock actuel : ${currentQty} • Dernier mouvement (${mvt.documentRef}, ${mvt.type}) indiquait ${expectedFromMvt}. Possible écrasement multi-poste ou modification non tracée.`,
      autoFixable: false,
      lastMovementDate: mvt.date,
      lastMovementRef: mvt.documentRef,
    });
  }

  // Sort critical first, then by absolute diff descending
  issues.sort((a, b) => {
    if (a.severity !== b.severity) return a.severity === 'CRITICAL' ? -1 : 1;
    return Math.abs(b.diff) - Math.abs(a.diff);
  });

  const thirtyDaysAgo = Date.now() - 30 * 24 * 60 * 60 * 1000;
  const recentFrozenSalesCount = sales.filter((s) => {
    if (s.status === 'CANCELLED' || !s.isHistoricalFrozen) return false;
    const ts = new Date(s.date).getTime() || 0;
    return ts >= thirtyDaysAgo;
  }).length;

  return {
    checkedAt: new Date().toISOString(),
    totalRecordsScanned: latestStockByPair.size,
    structuralIssuesCount: issues.filter((i) => i.type !== 'LEDGER_DRIFT').length,
    ledgerDriftCount: issues.filter((i) => i.type === 'LEDGER_DRIFT').length,
    criticalCount: issues.filter((i) => i.severity === 'CRITICAL').length,
    warningCount: issues.filter((i) => i.severity === 'WARNING').length,
    isStockFrozen,
    recentFrozenSalesCount,
    issues,
  };
}
