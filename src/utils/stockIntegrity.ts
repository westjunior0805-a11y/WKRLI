import {
  StockLocationSlot,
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
export function reconcileStockRecordStrict(st: WarehouseStock): WarehouseStock {
  if (st.locationSlots && st.locationSlots.length > 0) {
    const slotBrandTotals: Record<string, number> = {};
    let slotSum = 0;
    const cleanSlots: StockLocationSlot[] = st.locationSlots.map((sl) => {
      const cb = cleanBrandName(sl.brand);
      const mapKey = cb || UNBRANDED_MAP_KEY;
      const q = Math.max(0, Math.floor(Number(sl.quantity) || 0));
      slotBrandTotals[mapKey] = (slotBrandTotals[mapKey] || 0) + q;
      slotSum += q;
      return {
        ...sl,
        brand: cb,
        quantity: q,
      };
    });
    const existingBd = st.brandBreakdown || {};
    const bdKeysMatch =
      Object.keys(slotBrandTotals).length === Object.keys(existingBd).length &&
      Object.keys(slotBrandTotals).every((k) => existingBd[k] === slotBrandTotals[k]);
    const slotsClean = st.locationSlots.every(
      (sl, idx) => sl.brand === cleanSlots[idx].brand && sl.quantity === cleanSlots[idx].quantity
    );
    if (st.quantity === slotSum && bdKeysMatch && slotsClean) {
      return st;
    }
    return {
      ...st,
      quantity: slotSum,
      brandBreakdown: slotBrandTotals,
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
  if (base) {
    const prevQty = Math.max(0, Math.round(Number(base.quantity) || 0));
    const newQty = Math.max(0, prevQty + delta);
    const nextBreakdown: Record<string, number> = { ...(base.brandBreakdown || {}) };
    const existingKeys = Object.keys(nextBreakdown);
    const currentBdSum = existingKeys.reduce(
      (acc, k) => acc + Math.max(0, Number(nextBreakdown[k]) || 0),
      0
    );

    const brandMapKey = toBrandMapKey(cleanBrand);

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

    const nextBrandLocs = { ...(base.brandLocations || {}) };
    let nextShelfLoc = base.shelfLocation || 'Non renseigné';
    if (op.shelfLocationOverride) {
      const bLocKey =
        Object.keys(nextBrandLocs).find((k) => cleanBrandName(k).toLowerCase() === normBrand) ||
        brandMapKey;
      nextBrandLocs[bLocKey] = op.shelfLocationOverride;
      nextShelfLoc = op.shelfLocationOverride;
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
  const shelfLoc = op.shelfLocationOverride || 'Non renseigné';
  const brandMapKey = toBrandMapKey(cleanBrand);
  return {
    articleId: op.articleId,
    warehouseId: op.warehouseId,
    quantity: initialQty,
    brandBreakdown: { [brandMapKey]: initialQty },
    shelfLocation: shelfLoc,
    ...(op.shelfLocationOverride ? { brandLocations: { [brandMapKey]: shelfLoc } } : {}),
    lastInventoryDate: nowIso,
    updatedAt: nowIso,
  };
}
