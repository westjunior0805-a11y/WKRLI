import { Article, ReplenishmentQueueItem, WarehouseStock } from '../types';

export interface IncomingStockFulfillment {
  articleId: string;
  targetWarehouseId: string;
  quantity: number;
  sourceWarehouseId?: string;
  /** Optional post-operation stock quantity in targetWarehouseId */
  newTargetStock?: number;
  /** Optional minimum threshold for targetWarehouseId (if > 0 and newTargetStock >= threshold, entry is fully satisfied) */
  targetMinThreshold?: number;
}

export interface ReplenishmentReconcileResult {
  nextQueue: ReplenishmentQueueItem[];
  updatedItems: ReplenishmentQueueItem[];
  deletedIds: string[];
  changed: boolean;
}

/**
 * Pure, deterministic reconciler for the shared Boutique replenishment queue.
 * Whenever stock enters a target warehouse (via manual transfer, batch transfer,
 * direct stock-in, supplier reception, quick edit, or inventory validation),
 * matching pending queue items for (articleId, targetWarehouseId) are decremented
 * or removed — and completely removed whenever `newTargetStock >= targetMinThreshold`.
 */
export function reconcileReplenishmentQueueForIncomingStock(
  currentQueue: ReplenishmentQueueItem[],
  fulfillments: IncomingStockFulfillment[],
  nowIso: string = new Date().toISOString()
): ReplenishmentReconcileResult {
  if (!currentQueue || currentQueue.length === 0 || !fulfillments || fulfillments.length === 0) {
    return {
      nextQueue: currentQueue || [],
      updatedItems: [],
      deletedIds: [],
      changed: false,
    };
  }

  const working = new Map<string, ReplenishmentQueueItem>();
  for (const item of currentQueue) {
    working.set(item.id, { ...item });
  }

  const deletedIdSet = new Set<string>();
  const updatedIdSet = new Set<string>();

  const applyDeduction = (item: ReplenishmentQueueItem, qtyToDeduct: number): number => {
    const currentQty = Math.max(0, Math.floor(Number(item.quantity) || 0));
    const take = Math.min(currentQty, qtyToDeduct);
    if (take <= 0) return qtyToDeduct;

    const nextQty = currentQty - take;
    if (nextQty <= 0) {
      working.delete(item.id);
      updatedIdSet.delete(item.id);
      deletedIdSet.add(item.id);
    } else {
      working.set(item.id, {
        ...item,
        quantity: nextQty,
        updatedAt: nowIso,
      });
      updatedIdSet.add(item.id);
    }
    return qtyToDeduct - take;
  };

  for (const entry of fulfillments) {
    if (!entry.articleId || !entry.targetWarehouseId) continue;
    let remaining = Math.max(0, Math.floor(Number(entry.quantity) || 0));

    // Pass 1: exact (articleId, targetWarehouseId, sourceWarehouseId) match if transfer
    if (remaining > 0 && entry.sourceWarehouseId) {
      for (const item of Array.from(working.values())) {
        if (remaining <= 0) break;
        if (
          item.articleId === entry.articleId &&
          item.targetWarehouseId === entry.targetWarehouseId &&
          item.sourceWarehouseId === entry.sourceWarehouseId
        ) {
          remaining = applyDeduction(item, remaining);
        }
      }
    }

    // Pass 2: deduct any remaining delivered qty from other pending entries targeting the same warehouse
    if (remaining > 0) {
      const siblingEntries = Array.from(working.values())
        .filter(
          (item) =>
            item.articleId === entry.articleId &&
            item.targetWarehouseId === entry.targetWarehouseId
        )
        .sort((a, b) =>
          (a.addedAt || a.updatedAt || '').localeCompare(b.addedAt || b.updatedAt || '')
        );

      for (const item of siblingEntries) {
        if (remaining <= 0) break;
        remaining = applyDeduction(item, remaining);
      }
    }

    // Pass 3: enforce threshold satisfaction if newTargetStock & targetMinThreshold are known
    if (
      entry.targetMinThreshold !== undefined &&
      entry.targetMinThreshold > 0 &&
      entry.newTargetStock !== undefined
    ) {
      const missingNeeded = Math.max(
        0,
        Math.floor(entry.targetMinThreshold) - Math.max(0, Math.floor(entry.newTargetStock))
      );
      const matchingItems = Array.from(working.values())
        .filter(
          (item) =>
            item.articleId === entry.articleId &&
            item.targetWarehouseId === entry.targetWarehouseId
        )
        .sort((a, b) =>
          (b.updatedAt || b.addedAt || '').localeCompare(a.updatedAt || a.addedAt || '')
        );

      if (missingNeeded <= 0) {
        for (const item of matchingItems) {
          working.delete(item.id);
          updatedIdSet.delete(item.id);
          deletedIdSet.add(item.id);
        }
      } else {
        const totalQueued = matchingItems.reduce(
          (sum, it) => sum + Math.max(0, Math.floor(Number(it.quantity) || 0)),
          0
        );
        let excess = totalQueued - missingNeeded;
        for (const item of matchingItems) {
          if (excess <= 0) break;
          const prevQty = Math.max(0, Math.floor(Number(item.quantity) || 0));
          const cut = Math.min(prevQty, excess);
          applyDeduction(item, cut);
          excess -= cut;
        }
      }
    }
  }

  if (deletedIdSet.size === 0 && updatedIdSet.size === 0) {
    return {
      nextQueue: currentQueue,
      updatedItems: [],
      deletedIds: [],
      changed: false,
    };
  }

  const nextQueue = Array.from(working.values()).sort((a, b) =>
    (b.updatedAt || b.addedAt || '').localeCompare(a.updatedAt || a.addedAt || '')
  );
  const updatedItems = Array.from(updatedIdSet)
    .map((id) => working.get(id))
    .filter((it): it is ReplenishmentQueueItem => Boolean(it));
  const deletedIds = Array.from(deletedIdSet);

  return {
    nextQueue,
    updatedItems,
    deletedIds,
    changed: true,
  };
}

/**
 * Automatically prunes any replenishmentQueue entries whose target warehouse stock
 * is already at or above the configured minimum threshold (norm > 0 && stock >= norm).
 */
export function pruneSatisfiedReplenishmentQueue(
  currentQueue: ReplenishmentQueueItem[],
  articles: Article[],
  stocks: WarehouseStock[],
  getMinThreshold: (article: Article, warehouseId?: string) => number,
  nowIso: string = new Date().toISOString()
): ReplenishmentReconcileResult {
  if (!currentQueue || currentQueue.length === 0 || !articles || articles.length === 0) {
    return {
      nextQueue: currentQueue || [],
      updatedItems: [],
      deletedIds: [],
      changed: false,
    };
  }

  const articleById = new Map<string, Article>();
  for (const a of articles) {
    if (a?.id) articleById.set(a.id, a);
  }

  const stockQtyByPair = new Map<string, number>();
  for (const s of stocks || []) {
    const key = `${s.articleId}__${s.warehouseId}`;
    stockQtyByPair.set(key, (stockQtyByPair.get(key) || 0) + Math.max(0, Number(s.quantity) || 0));
  }

  // Deduplicate (articleId, targetWarehouseId) pairs present in the queue
  const checkedPairs = new Set<string>();
  const fulfillments: IncomingStockFulfillment[] = [];

  for (const item of currentQueue) {
    const pairKey = `${item.articleId}__${item.targetWarehouseId}`;
    if (checkedPairs.has(pairKey)) continue;
    checkedPairs.add(pairKey);

    const art = articleById.get(item.articleId);
    if (!art) continue;
    const norm = Math.max(0, Math.floor(Number(getMinThreshold(art, item.targetWarehouseId)) || 0));
    if (norm <= 0) continue;

    const currentTargetQty = stockQtyByPair.get(pairKey) || 0;
    if (currentTargetQty >= norm) {
      fulfillments.push({
        articleId: item.articleId,
        targetWarehouseId: item.targetWarehouseId,
        quantity: 0,
        newTargetStock: currentTargetQty,
        targetMinThreshold: norm,
      });
    }
  }

  if (fulfillments.length === 0) {
    return {
      nextQueue: currentQueue,
      updatedItems: [],
      deletedIds: [],
      changed: false,
    };
  }

  return reconcileReplenishmentQueueForIncomingStock(currentQueue, fulfillments, nowIso);
}
