import { Article, Warehouse, WarehouseStock } from '../types';

export const MAX_EQUIVALENT_REFERENCES = 100;

/**
 * Normalizes a spare-part reference for equivalence matching:
 * trims, uppercases, and strips spaces and hyphens (e.g. "1R-0716" -> "1R0716").
 */
export function normalizeEquivalenceRef(ref: string | undefined | null): string {
  if (!ref) return '';
  return String(ref)
    .trim()
    .toUpperCase()
    .replace(/[\s-]+/g, '');
}

/**
 * Deduplicates and cleans a list of equivalent references while preserving user display formatting,
 * excluding empty values and self-references, and respecting the Firestore 100-item rule limit.
 */
export function sanitizeEquivalentReferences(
  refs: string[] | undefined | null,
  selfMainReference?: string
): string[] {
  if (!Array.isArray(refs) || refs.length === 0) return [];
  const selfNorm = normalizeEquivalenceRef(selfMainReference);
  const seen = new Set<string>();
  const cleaned: string[] = [];

  for (const raw of refs) {
    const trimmed = String(raw ?? '').trim();
    const norm = normalizeEquivalenceRef(trimmed);
    if (!norm) continue;
    if (selfNorm && norm === selfNorm) continue;
    if (seen.has(norm)) continue;
    seen.add(norm);
    cleaned.push(trimmed);
    if (cleaned.length >= MAX_EQUIVALENT_REFERENCES) break;
  }

  return cleaned;
}

function areEquivalenceArraysEqual(a: string[] | undefined, b: string[] | undefined): boolean {
  const arrA = a || [];
  const arrB = b || [];
  if (arrA.length !== arrB.length) return false;
  for (let i = 0; i < arrA.length; i++) {
    if (arrA[i] !== arrB[i]) return false;
  }
  return true;
}

export interface ReciprocalSyncParams {
  sourceArticle: Article;
  previousEquivalentReferences?: string[];
  previousMainReference?: string;
  allArticles: Article[];
  syncReciprocal: boolean;
  nowIso: string;
}

export interface ReciprocalSyncResult {
  nextArticles: Article[];
  changedArticles: Article[];
  linkedCount: number;
  unlinkedCount: number;
}

/**
 * Computes reciprocal equivalence updates across existing catalog articles when a source
 * article is created or edited.
 * - Never modifies sourceArticle itself (caller already updated it).
 * - Only returns articles whose equivalentReferences actually changed (zero no-op writes).
 * - Respects the 100-entry Firestore security rule cap.
 */
export function computeReciprocalEquivalenceUpdates(
  params: ReciprocalSyncParams
): ReciprocalSyncResult {
  const {
    sourceArticle,
    previousEquivalentReferences,
    previousMainReference,
    allArticles,
    syncReciprocal,
    nowIso,
  } = params;

  if (!syncReciprocal) {
    return {
      nextArticles: allArticles,
      changedArticles: [],
      linkedCount: 0,
      unlinkedCount: 0,
    };
  }

  const sourceMainRef = sourceArticle.mainReference.trim();
  const sourceNormMain = normalizeEquivalenceRef(sourceMainRef);
  if (!sourceNormMain) {
    return {
      nextArticles: allArticles,
      changedArticles: [],
      linkedCount: 0,
      unlinkedCount: 0,
    };
  }

  const prevMainNorm = previousMainReference
    ? normalizeEquivalenceRef(previousMainReference)
    : sourceNormMain;
  const mainRefWasRenamed = Boolean(prevMainNorm && prevMainNorm !== sourceNormMain);

  const nextEqNorms = new Set(
    sanitizeEquivalentReferences(sourceArticle.equivalentReferences, sourceMainRef).map(
      normalizeEquivalenceRef
    )
  );
  const prevEqNorms = new Set(
    sanitizeEquivalentReferences(
      previousEquivalentReferences || [],
      previousMainReference || sourceMainRef
    ).map(normalizeEquivalenceRef)
  );

  const removedEqNorms = new Set<string>();
  for (const prevNorm of prevEqNorms) {
    if (!nextEqNorms.has(prevNorm)) {
      removedEqNorms.add(prevNorm);
    }
  }

  const changedArticles: Article[] = [];
  let linkedCount = 0;
  let unlinkedCount = 0;

  const nextArticles = allArticles.map((art) => {
    if (art.id === sourceArticle.id) return art;

    const artNormMain = normalizeEquivalenceRef(art.mainReference);
    if (!artNormMain) return art;

    const currentEqs = art.equivalentReferences || [];
    let updatedEqs = [...currentEqs];
    let didLink = false;
    let didUnlink = false;

    // 1. If source article's mainReference was renamed, keep existing pointers in sync
    if (mainRefWasRenamed) {
      const hasOldRef = updatedEqs.some((eq) => normalizeEquivalenceRef(eq) === prevMainNorm);
      if (hasOldRef) {
        updatedEqs = updatedEqs.map((eq) =>
          normalizeEquivalenceRef(eq) === prevMainNorm ? sourceMainRef : eq
        );
      }
    }

    // 2. If this article is listed as an equivalent of sourceArticle -> ensure sourceMainRef is in this article
    if (nextEqNorms.has(artNormMain)) {
      const alreadyHasSource = updatedEqs.some(
        (eq) => normalizeEquivalenceRef(eq) === sourceNormMain
      );
      if (!alreadyHasSource && updatedEqs.length < MAX_EQUIVALENT_REFERENCES) {
        updatedEqs.push(sourceMainRef);
        didLink = true;
      }
    }

    // 3. If this article was removed from sourceArticle's equivalences -> symmetrically unlink
    if (removedEqNorms.has(artNormMain)) {
      const beforeLen = updatedEqs.length;
      updatedEqs = updatedEqs.filter((eq) => {
        const n = normalizeEquivalenceRef(eq);
        return n !== sourceNormMain && n !== prevMainNorm;
      });
      if (updatedEqs.length < beforeLen) {
        didUnlink = true;
      }
    }

    const sanitized = sanitizeEquivalentReferences(updatedEqs, art.mainReference);
    if (areEquivalenceArraysEqual(currentEqs, sanitized)) {
      return art;
    }

    if (didLink) linkedCount += 1;
    if (didUnlink) unlinkedCount += 1;

    const nextArt: Article = {
      ...art,
      equivalentReferences: sanitized,
      updatedAt: nowIso,
    };
    changedArticles.push(nextArt);
    return nextArt;
  });

  return {
    nextArticles,
    changedArticles,
    linkedCount,
    unlinkedCount,
  };
}

export interface CatalogBackfillPlan {
  nextArticles: Article[];
  changedArticles: Article[];
  missingLinkCount: number;
}

/**
 * Scans all active catalog articles and builds a complete reciprocal backfill plan
 * adding missing reverse links wherever A lists B.mainReference in A.equivalentReferences.
 */
export function computeCatalogReciprocalBackfill(
  articles: Article[],
  nowIso: string
): CatalogBackfillPlan {
  const activeByNormMain = new Map<string, Article[]>();
  for (const art of articles) {
    if (art.status === 'archived') continue;
    const normMain = normalizeEquivalenceRef(art.mainReference);
    if (!normMain) continue;
    const bucket = activeByNormMain.get(normMain);
    if (bucket) bucket.push(art);
    else activeByNormMain.set(normMain, [art]);
  }

  // Map targetArticleId -> list of source mainReferences to add
  const additionsByTargetId = new Map<string, string[]>();

  for (const source of articles) {
    if (source.status === 'archived') continue;
    const sourceMainRef = source.mainReference.trim();
    const sourceNormMain = normalizeEquivalenceRef(sourceMainRef);
    if (!sourceNormMain) continue;

    for (const eq of source.equivalentReferences || []) {
      const eqNorm = normalizeEquivalenceRef(eq);
      if (!eqNorm || eqNorm === sourceNormMain) continue;

      const targets = activeByNormMain.get(eqNorm);
      if (!targets) continue;

      for (const target of targets) {
        if (target.id === source.id) continue;
        const alreadyHas = (target.equivalentReferences || []).some(
          (tEq) => normalizeEquivalenceRef(tEq) === sourceNormMain
        );
        if (alreadyHas) continue;

        const list = additionsByTargetId.get(target.id);
        if (list) {
          if (!list.some((r) => normalizeEquivalenceRef(r) === sourceNormMain)) {
            list.push(sourceMainRef);
          }
        } else {
          additionsByTargetId.set(target.id, [sourceMainRef]);
        }
      }
    }
  }

  if (additionsByTargetId.size === 0) {
    return {
      nextArticles: articles,
      changedArticles: [],
      missingLinkCount: 0,
    };
  }

  const changedArticles: Article[] = [];
  let missingLinkCount = 0;

  const nextArticles = articles.map((art) => {
    const toAdd = additionsByTargetId.get(art.id);
    if (!toAdd || toAdd.length === 0) return art;

    const currentEqs = art.equivalentReferences || [];
    const merged = sanitizeEquivalentReferences([...currentEqs, ...toAdd], art.mainReference);
    if (areEquivalenceArraysEqual(currentEqs, merged)) {
      return art;
    }

    const addedDelta = Math.max(0, merged.length - currentEqs.length);
    if (addedDelta === 0) return art;

    missingLinkCount += addedDelta;
    const updated: Article = {
      ...art,
      equivalentReferences: merged,
      updatedAt: nowIso,
    };
    changedArticles.push(updated);
    return updated;
  });

  return {
    nextArticles,
    changedArticles,
    missingLinkCount,
  };
}

/**
 * Counts how many reciprocal equivalence links are currently missing across active articles.
 */
export function countAsymmetricEquivalenceLinks(articles: Article[]): {
  missingLinkCount: number;
  affectedArticlesCount: number;
} {
  const plan = computeCatalogReciprocalBackfill(articles, '');
  return {
    missingLinkCount: plan.missingLinkCount,
    affectedArticlesCount: plan.changedArticles.length,
  };
}

export interface EquivalentWarehouseStock {
  warehouseId: string;
  warehouseName: string;
  warehouseCode: string;
  quantity: number;
}

export interface InStockEquivalentItem {
  articleId: string;
  mainReference: string;
  designation: string;
  brand: string;
  totalStock: number;
  warehouses: EquivalentWarehouseStock[];
  matchReason: 'DIRECT' | 'REVERSE' | 'SHARED_REF';
}

export interface InStockEquivalentsIndex {
  getForArticle: (articleId: string) => InStockEquivalentItem[];
  hasInStockEquivalent: (articleId: string) => boolean;
}

/**
 * Builds an O(1) lookup index resolving, for any active catalog article,
 * all distinct active equivalent articles currently having physical stock > 0
 * (via direct link A->B, reverse link B->A, or shared external cross-reference).
 */
export function buildInStockEquivalentsIndex(
  articles: Article[],
  stocks: WarehouseStock[],
  warehouses: Warehouse[]
): InStockEquivalentsIndex {
  const activeArticles = articles.filter((a) => a.status !== 'archived');
  const articleById = new Map<string, Article>();
  const warehouseById = new Map<string, Warehouse>();

  for (const w of warehouses) {
    warehouseById.set(w.id, w);
  }

  // Per-article positive stock breakdown
  const stockSummaryByArticleId = new Map<
    string,
    { totalStock: number; warehouses: EquivalentWarehouseStock[] }
  >();

  for (const s of stocks) {
    const qty = Math.max(0, Number(s.quantity) || 0);
    if (qty <= 0) continue;
    const wh = warehouseById.get(s.warehouseId);
    const entry = stockSummaryByArticleId.get(s.articleId);
    const whEntry: EquivalentWarehouseStock = {
      warehouseId: s.warehouseId,
      warehouseName: wh?.name || s.warehouseId,
      warehouseCode: wh?.code || wh?.name || s.warehouseId,
      quantity: qty,
    };
    if (entry) {
      entry.totalStock += qty;
      entry.warehouses.push(whEntry);
    } else {
      stockSummaryByArticleId.set(s.articleId, {
        totalStock: qty,
        warehouses: [whEntry],
      });
    }
  }

  for (const summary of stockSummaryByArticleId.values()) {
    summary.warehouses.sort((a, b) => b.quantity - a.quantity);
  }

  // Reference indexes across active articles
  const byNormMainRef = new Map<string, Article[]>();
  const byNormEqRef = new Map<string, Article[]>();

  for (const art of activeArticles) {
    articleById.set(art.id, art);
    const normMain = normalizeEquivalenceRef(art.mainReference);
    if (normMain) {
      const list = byNormMainRef.get(normMain);
      if (list) list.push(art);
      else byNormMainRef.set(normMain, [art]);
    }

    for (const eq of art.equivalentReferences || []) {
      const normEq = normalizeEquivalenceRef(eq);
      if (!normEq || normEq === normMain) continue;
      const list = byNormEqRef.get(normEq);
      if (list) list.push(art);
      else byNormEqRef.set(normEq, [art]);
    }
  }

  const cache = new Map<string, InStockEquivalentItem[]>();

  const computeForArticle = (articleId: string): InStockEquivalentItem[] => {
    const cached = cache.get(articleId);
    if (cached) return cached;

    const art = articleById.get(articleId);
    if (!art) {
      cache.set(articleId, []);
      return [];
    }

    const reasonPriority: Record<'DIRECT' | 'REVERSE' | 'SHARED_REF', number> = {
      DIRECT: 0,
      REVERSE: 1,
      SHARED_REF: 2,
    };

    const candidateMap = new Map<string, { article: Article; reason: 'DIRECT' | 'REVERSE' | 'SHARED_REF' }>();
    const addCandidate = (other: Article, reason: 'DIRECT' | 'REVERSE' | 'SHARED_REF') => {
      if (other.id === art.id) return;
      const stockSummary = stockSummaryByArticleId.get(other.id);
      if (!stockSummary || stockSummary.totalStock <= 0) return;
      const prev = candidateMap.get(other.id);
      if (!prev || reasonPriority[reason] < reasonPriority[prev.reason]) {
        candidateMap.set(other.id, { article: other, reason });
      }
    };

    const selfNormMain = normalizeEquivalenceRef(art.mainReference);

    // 1. DIRECT: art.equivalentReferences -> other.mainReference
    // 3. SHARED_REF: art.equivalentReferences -> other.equivalentReferences
    for (const eq of art.equivalentReferences || []) {
      const normEq = normalizeEquivalenceRef(eq);
      if (!normEq || normEq === selfNormMain) continue;

      const directMatches = byNormMainRef.get(normEq);
      if (directMatches) {
        for (const other of directMatches) {
          addCandidate(other, 'DIRECT');
        }
      }

      const sharedMatches = byNormEqRef.get(normEq);
      if (sharedMatches) {
        for (const other of sharedMatches) {
          addCandidate(other, 'SHARED_REF');
        }
      }
    }

    // 2. REVERSE: other.equivalentReferences -> art.mainReference
    if (selfNormMain) {
      const reverseMatches = byNormEqRef.get(selfNormMain);
      if (reverseMatches) {
        for (const other of reverseMatches) {
          addCandidate(other, 'REVERSE');
        }
      }
    }

    const items: InStockEquivalentItem[] = Array.from(candidateMap.values())
      .map(({ article: other, reason }) => {
        const stockSummary = stockSummaryByArticleId.get(other.id)!;
        return {
          articleId: other.id,
          mainReference: other.mainReference,
          designation: other.designation,
          brand: other.brand || '',
          totalStock: stockSummary.totalStock,
          warehouses: stockSummary.warehouses,
          matchReason: reason,
        };
      })
      .sort((a, b) => {
        if (b.totalStock !== a.totalStock) return b.totalStock - a.totalStock;
        return a.mainReference.localeCompare(b.mainReference, 'fr');
      });

    cache.set(articleId, items);
    return items;
  };

  return {
    getForArticle: computeForArticle,
    hasInStockEquivalent: (articleId: string) => computeForArticle(articleId).length > 0,
  };
}

/**
 * Formats a concise single-line summary for compact table/order displays.
 * Example: "P551313 (8) · LF3349 (4)" or "P551313 (8 · Dépôt Central)"
 */
export function formatEquivalentCompactSummary(
  items: InStockEquivalentItem[],
  options?: { maxShown?: number; includeSingleWarehouse?: boolean }
): string {
  if (!items || items.length === 0) return '';
  const maxShown = options?.maxShown ?? 2;
  const includeSingleWarehouse = options?.includeSingleWarehouse ?? false;

  const shown = items.slice(0, maxShown).map((it) => {
    if (includeSingleWarehouse && it.warehouses.length > 0) {
      const topWh = it.warehouses[0];
      const whSuffix =
        it.warehouses.length === 1
          ? ` · ${topWh.warehouseName}`
          : ` · ${topWh.warehouseName} +${it.warehouses.length - 1}`;
      return `${it.mainReference} (${it.totalStock}${whSuffix})`;
    }
    return `${it.mainReference} (${it.totalStock})`;
  });

  const remaining = items.length - shown.length;
  return remaining > 0 ? `${shown.join(' · ')} +${remaining}` : shown.join(' · ');
}

/**
 * Builds a structured hover tooltip with full per-warehouse breakdown.
 */
export function formatEquivalentDetailedTooltip(items: InStockEquivalentItem[]): string {
  if (!items || items.length === 0) return '';
  return items
    .map((it) => {
      const whDetails = it.warehouses
        .map((w) => `${w.warehouseName}: ${w.quantity}`)
        .join(', ');
      return `${it.mainReference} (${it.designation}) — ${it.totalStock} en stock (${whDetails})`;
    })
    .join('\n');
}
