import { ReplenishmentQueueItem } from '../types';

export interface IncomingStockFulfillment {
  articleId: string;
  targetWarehouseId: string;
  quantity: number;
  sourceWarehouseId?: string;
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
 * direct stock-in, or supplier order reception), any matching pending queue items
 * for (articleId, targetWarehouseId) are automatically decremented or removed.
 *
 * Matching order when `sourceWarehouseId` is provided:
 *   1. Exact match on (articleId, targetWarehouseId, sourceWarehouseId)
 *   2. Any remaining surplus deducts from other pending entries for (articleId, targetWarehouseId)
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
    let remaining = Math.max(0, Math.floor(Number(entry.quantity) || 0));
    if (!entry.articleId || !entry.targetWarehouseId || remaining <= 0) continue;

    // Pass 1: exact (articleId, targetWarehouseId, sourceWarehouseId) match if transfer
    if (entry.sourceWarehouseId) {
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
