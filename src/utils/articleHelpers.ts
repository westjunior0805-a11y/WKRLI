import { Article, ArticleBrandOffer, StockLocationSlot, Warehouse, WarehouseStock } from '../types';
import { formatAED, formatFCFA } from './formatters';

/**
 * Parses a single location segment to separate an optional "<Prefix> :" from the inner shelf code.
 */
function parseLocationSegment(seg: string): { prefix: string | null; innerLoc: string } {
  const trimmed = seg.trim();
  const colonMatch = trimmed.match(/^([^:]{2,45}?)\s*:\s*(.+)$/);
  if (!colonMatch) {
    return { prefix: null, innerLoc: trimmed };
  }
  const prefix = colonMatch[1].trim();
  let innerLoc = colonMatch[2].trim();
  // Strip any accidental repeated prefix inside innerLoc
  while (innerLoc.toLowerCase().startsWith(`${prefix.toLowerCase()} :`)) {
    innerLoc = innerLoc.slice(prefix.length + 2).trim();
  }
  while (innerLoc.toLowerCase().startsWith(`${prefix.toLowerCase()}:`)) {
    innerLoc = innerLoc.slice(prefix.length + 1).trim();
  }
  return { prefix, innerLoc };
}

function isEmptyLocationValue(val: string | undefined | null): boolean {
  if (!val) return true;
  const norm = val.trim().toLowerCase();
  return (
    !norm ||
    norm === 'non renseigné' ||
    norm === 'non renseigne' ||
    norm === 'non spécifié' ||
    norm === 'non specifie' ||
    norm === '-'
  );
}

/**
 * Strips any "<Magasin> :" prefix from a location string to return only the pure shelf/rack code.
 * Used when pre-filling single-warehouse location inputs.
 */
export function stripWarehousePrefix(
  rawLocation: string | undefined | null,
  warehouses?: Warehouse[],
  currentWarehouseName?: string | null
): string {
  if (isEmptyLocationValue(rawLocation)) return '';
  const segments = String(rawLocation)
    .split(/\s*\|\s*|\s*•\s*|\s*;\s*/)
    .map((s) => s.trim())
    .filter((s) => !isEmptyLocationValue(s));

  if (segments.length === 0) return '';

  const knownNames = new Set<string>();
  if (currentWarehouseName?.trim()) {
    knownNames.add(currentWarehouseName.trim().toLowerCase());
  }
  if (warehouses) {
    warehouses.forEach((w) => {
      if (w.name?.trim()) knownNames.add(w.name.trim().toLowerCase());
      if (w.code?.trim()) knownNames.add(w.code.trim().toLowerCase());
    });
  }

  const isLegacyGenericWarehousePrefix = (p: string): boolean => {
    const low = p.toLowerCase().trim();
    return (
      low === 'magasin' ||
      low === 'magasin principal' ||
      low === 'boutique' ||
      low.startsWith('dépôt') ||
      low.startsWith('depot') ||
      low.startsWith('entrepôt') ||
      low.startsWith('entrepot') ||
      low.startsWith('magasin ')
    );
  };

  const pureSegments: string[] = [];
  for (const seg of segments) {
    const { prefix, innerLoc } = parseLocationSegment(seg);
    if (isEmptyLocationValue(innerLoc)) continue;
    const isKnownWhPrefix =
      Boolean(prefix) &&
      (knownNames.has(prefix!.toLowerCase()) ||
        (currentWarehouseName?.toLowerCase().trim() === prefix!.toLowerCase()) ||
        isLegacyGenericWarehousePrefix(prefix!));

    if (isKnownWhPrefix) {
      if (!pureSegments.includes(innerLoc)) pureSegments.push(innerLoc);
    } else {
      // Preserve raw shelf codes cleanly (including user-typed colons like "Zone A : Bas")
      if (!pureSegments.includes(seg)) pureSegments.push(seg);
    }
  }

  return pureSegments.join(' • ');
}

/**
 * Formats a location string for a specific warehouse so every location segment is preceded by its relative warehouse name.
 * Always enforces `warehouseName` as the prefix when saving/formatting for that warehouse, preventing cross-warehouse prefix pollution.
 */
export function prefixLocationWithWarehouse(
  rawLocation: string | undefined | null,
  warehouseName?: string | null,
  warehouses?: Warehouse[]
): string {
  if (isEmptyLocationValue(rawLocation)) return 'Non renseigné';
  const trimmed = String(rawLocation).trim();

  const whName = (warehouseName || 'Magasin').trim() || 'Magasin';

  const segments = trimmed
    .split(/\s*\|\s*|\s*•\s*|\s*;\s*/)
    .map((s) => s.trim())
    .filter((s) => !isEmptyLocationValue(s));

  if (segments.length === 0) return 'Non renseigné';

  const formattedSegments: string[] = [];

  for (const seg of segments) {
    const { prefix, innerLoc } = parseLocationSegment(seg);
    if (isEmptyLocationValue(innerLoc)) continue;

    // If a specific warehouseName is provided, always prefix with whName
    // unless no warehouseName was passed and an existing warehouse prefix exists
    const finalPrefix = warehouseName?.trim()
      ? whName
      : prefix && (!warehouses || warehouses.some((w) => w.name.toLowerCase() === prefix.toLowerCase()))
      ? prefix
      : whName;

    const candidate = `${finalPrefix} : ${innerLoc}`;
    if (!formattedSegments.includes(candidate)) {
      formattedSegments.push(candidate);
    }
  }

  return formattedSegments.length > 0 ? formattedSegments.join(' • ') : 'Non renseigné';
}

export function isPlaceholderBrand(val: string | undefined | null): boolean {
  if (!val) return true;
  const norm = String(val).trim().toLowerCase();
  return (
    !norm ||
    norm === 'non spécifié' ||
    norm === 'non specifie' ||
    norm === 'non renseigné' ||
    norm === 'non renseigne' ||
    norm === 'générique' ||
    norm === 'generique' ||
    norm === 'aucune' ||
    norm === 'sans marque' ||
    norm === '-' ||
    norm === '—' ||
    norm === 'n/a'
  );
}

export function cleanBrandName(val: string | undefined | null): string {
  if (isPlaceholderBrand(val)) return '';
  return String(val).trim();
}

/**
 * Safe non-empty map key for Firestore objects (`brandBreakdown`, `brandLocations`, `brandInvoices`).
 * Firestore strictly forbids empty-string field names (`""`).
 * Because `cleanBrandName('Sans marque')` returns `''`, all brand matching stays 100% consistent.
 */
export const UNBRANDED_MAP_KEY = 'Sans marque';

export function toBrandMapKey(val: string | undefined | null): string {
  return cleanBrandName(val) || UNBRANDED_MAP_KEY;
}

/**
 * Returns all brand offers associated with an article.
 * Guaranteed to return at least one offer (the default brand if none specified),
 * while stripping duplicate or stale placeholder offers when real brands exist.
 */
export function getArticleBrandOffers(article: Article): ArticleBrandOffer[] {
  const cleanPrimaryBrand = cleanBrandName(article.brand);

  if (article.brandOffers && article.brandOffers.length > 0) {
    const normalized = article.brandOffers.map((bo) => ({
      ...bo,
      brand: cleanBrandName(bo.brand),
    }));

    const hasRealBrand = normalized.some((bo) => Boolean(bo.brand)) || Boolean(cleanPrimaryBrand);

    const dedupMap = new Map<string, ArticleBrandOffer>();
    for (const bo of normalized) {
      // Only skip stale zero-stock/zero-price empty placeholder offers if a real named brand exists
      const hasOwnData =
        (bo.stockQuantity || 0) > 0 ||
        (bo.salePrice || 0) > 0 ||
        (bo.purchasePrice || 0) > 0;
      if (
        !bo.brand &&
        !hasOwnData &&
        hasRealBrand &&
        normalized.some((other) => Boolean(other.brand))
      ) {
        continue;
      }
      const key = bo.brand.toLowerCase();
      const existing = dedupMap.get(key);
      if (!existing) {
        dedupMap.set(key, bo);
      } else {
        dedupMap.set(key, {
          ...existing,
          ...bo,
          brand: bo.brand || existing.brand,
          purchasePrice: bo.purchasePrice || existing.purchasePrice,
          salePrice: bo.salePrice || existing.salePrice,
          stockQuantity: Math.max(bo.stockQuantity || 0, existing.stockQuantity || 0),
          location:
            bo.location && bo.location !== 'Non renseigné' ? bo.location : existing.location,
          isDefault: Boolean(existing.isDefault || bo.isDefault),
        });
      }
    }

    const list = Array.from(dedupMap.values());
    if (list.length > 0) {
      return list;
    }
  }

  return [
    {
      id: 'default',
      brand: cleanPrimaryBrand,
      brandReference: article.mainReference,
      purchasePrice: article.purchasePrice || 0,
      salePrice: article.salePrice || 0,
      location: article.defaultLocation,
      invoiceNumber: article.invoiceNumber,
      preferredSupplier: article.preferredSupplier,
      barcode: article.barcode,
      isDefault: true,
    },
  ];
}

/**
 * Gets the default brand offer for an article.
 */
export function getDefaultBrandOffer(article: Article): ArticleBrandOffer {
  const offers = getArticleBrandOffers(article);
  const def = offers.find((o) => o.isDefault);
  return def || offers[0];
}

/**
 * Finds a specific brand offer by brand name.
 * When a specific non-empty brandName is provided, returns only an exact match
 * (never silently falls back to another brand's offer/price).
 */
export function getBrandOffer(article: Article, brandName?: string): ArticleBrandOffer | undefined {
  if (brandName === undefined) return getDefaultBrandOffer(article);
  const cleanTarget = cleanBrandName(brandName).toLowerCase();
  const offers = getArticleBrandOffers(article);
  return offers.find((o) => cleanBrandName(o.brand).toLowerCase() === cleanTarget);
}

/**
 * Returns the list of distinct brand names handled for this article.
 */
export function getArticleAvailableBrands(article: Article): string[] {
  const offers = getArticleBrandOffers(article);
  const brands = offers.map((o) => cleanBrandName(o.brand)).filter(Boolean);
  return Array.from(new Set(brands));
}

/**
 * Formats a clean price string or range for catalogue display.
 * If multiple brand offers have different prices, displays "18 000 — 35 000 FCFA".
 * If only one price, displays "25 000 FCFA".
 */
export function formatSalePriceRange(article: Article): string {
  const offers = getArticleBrandOffers(article);
  const prices = offers.map((o) => o.salePrice).filter((p) => p > 0);
  if (prices.length === 0) {
    return offers.length > 1 ? formatFCFA(0) : formatFCFA(article.salePrice || 0);
  }
  const min = Math.min(...prices);
  const max = Math.max(...prices);
  if (min === max) {
    return formatFCFA(min);
  }
  return `${formatFCFA(min)} — ${formatFCFA(max)}`;
}

/**
 * Formats a clean purchase price string or range in AED for cost analysis.
 */
export function formatPurchasePriceRange(article: Article): string {
  const offers = getArticleBrandOffers(article);
  const prices = offers.map((o) => o.purchasePrice).filter((p) => p > 0);
  if (prices.length === 0) {
    return offers.length > 1 ? formatAED(0) : formatAED(article.purchasePrice || 0);
  }
  const min = Math.min(...prices);
  const max = Math.max(...prices);
  if (min === max) {
    return formatAED(min);
  }
  return `${formatAED(min)} — ${formatAED(max)}`;
}

/**
 * Returns all brand offers for an article, also including any named brand that currently holds
 * positive stock in any warehouse record so no physical stock can ever be hidden from the UI.
 * Any additional brand discovered from stock starts with 0 FCFA / 0 AED when another brand
 * already exists on the article so prices never leak across brands.
 */
export function getEffectiveArticleBrandOffers(
  article: Article,
  articleStocks?: WarehouseStock[]
): ArticleBrandOffer[] {
  const baseOffers = getArticleBrandOffers(article);
  if (!articleStocks || articleStocks.length === 0) return baseOffers;

  const hasRealNamedBaseOffer = baseOffers.some((o) => Boolean(cleanBrandName(o.brand)));
  const existingKeys = new Set(
    baseOffers.map((o) => cleanBrandName(o.brand).toLowerCase())
  );
  const extras: ArticleBrandOffer[] = [];

  let hasPositiveUnbrandedStock = false;
  for (const st of articleStocks) {
    if (st.articleId !== article.id || !st.brandBreakdown) continue;
    for (const [rawKey, rawQty] of Object.entries(st.brandBreakdown)) {
      const qty = Math.max(0, Number(rawQty) || 0);
      if (qty <= 0) continue;
      const cleanKey = cleanBrandName(rawKey);
      if (!cleanKey) hasPositiveUnbrandedStock = true;
      const norm = cleanKey.toLowerCase();
      if (!existingKeys.has(norm)) {
        existingKeys.add(norm);
        const canInheritLegacyRootPrice = !hasRealNamedBaseOffer && extras.length === 0;
        extras.push({
          id: `bo_stock_${article.id}_${norm || 'unbranded'}`,
          brand: cleanKey,
          brandReference: article.mainReference,
          purchasePrice: canInheritLegacyRootPrice ? article.purchasePrice || 0 : 0,
          salePrice: canInheritLegacyRootPrice ? article.salePrice || 0 : 0,
          location: st.brandLocations?.[rawKey] || st.shelfLocation || article.defaultLocation,
          invoiceNumber: st.brandInvoices?.[rawKey] || st.invoiceNumber || article.invoiceNumber,
          stockQuantity: qty,
          isDefault: canInheritLegacyRootPrice,
        });
      }
    }
  }

  if (extras.length === 0) return baseOffers;
  if (!hasRealNamedBaseOffer && !hasPositiveUnbrandedStock) {
    const cleanedBase = baseOffers.filter((o) => Boolean(cleanBrandName(o.brand)));
    return [...cleanedBase, ...extras];
  }
  return [...baseOffers, ...extras];
}

/**
 * Computes the specific physical stock of a given brand inside a single warehouse stock record.
 */
export function getBrandStock(
  stock: WarehouseStock | undefined,
  brandName: string,
  totalQty = 0
): number {
  if (!stock) return 0;
  const whQty = Math.max(0, Number(stock.quantity) || 0);
  if (whQty === 0) return 0;

  const normBrand = cleanBrandName(brandName).toLowerCase();

  if (stock.brandBreakdown && typeof stock.brandBreakdown === 'object') {
    const keys = Object.keys(stock.brandBreakdown);
    const bdSum = keys.reduce(
      (sum, k) => sum + Math.max(0, Number(stock.brandBreakdown![k]) || 0),
      0
    );
    if (bdSum > 0) {
      let matchedSum = 0;
      let foundMatch = false;
      for (const b of keys) {
        if (
          b.toLowerCase().trim() === brandName.toLowerCase().trim() ||
          cleanBrandName(b).toLowerCase() === normBrand
        ) {
          foundMatch = true;
          matchedSum += Math.max(0, Number(stock.brandBreakdown[b]) || 0);
        }
      }
      if (foundMatch) {
        if (bdSum > whQty) {
          return keys.length === 1 ? whQty : Math.round((matchedSum / bdSum) * whQty);
        }
        return matchedSum;
      }
      if (!normBrand && keys.length === 1 && isPlaceholderBrand(keys[0])) {
        return whQty;
      }
      return 0;
    }
  }
  return totalQty;
}

/**
 * Computes the available stock quantity for a specific brand of an article across all (or selected) warehouses.
 */
export function getBrandStockAcrossWarehouses(
  stocks: WarehouseStock[],
  article: Article,
  brandName: string,
  selectedWarehouseId?: string | null
): number {
  // Deduplicate by warehouseId so duplicate records can never double-count
  const byWh = new Map<string, WarehouseStock>();
  for (const s of stocks) {
    if (s.articleId !== article.id) continue;
    if (selectedWarehouseId && s.warehouseId !== selectedWarehouseId) continue;
    const prev = byWh.get(s.warehouseId);
    if (!prev) {
      byWh.set(s.warehouseId, s);
    } else {
      const prevTime = new Date(prev.updatedAt || prev.lastInventoryDate || 0).getTime();
      const curTime = new Date(s.updatedAt || s.lastInventoryDate || 0).getTime();
      if (curTime >= prevTime) {
        byWh.set(s.warehouseId, s);
      }
    }
  }

  const normBrand = cleanBrandName(brandName).toLowerCase();
  const offers = getArticleBrandOffers(article);
  const matchingOffer = offers.find((o) => cleanBrandName(o.brand).toLowerCase() === normBrand);
  const isPrimaryBrand =
    offers.length === 1 ||
    Boolean(matchingOffer?.isDefault) ||
    cleanBrandName(offers[0]?.brand).toLowerCase() === normBrand;

  let totalForBrand = 0;

  for (const st of byWh.values()) {
    const whQty = Math.max(0, Number(st.quantity) || 0);
    if (whQty === 0) continue;

    if (st.brandBreakdown && typeof st.brandBreakdown === 'object') {
      const keys = Object.keys(st.brandBreakdown);
      const bdSum = keys.reduce(
        (sum, k) => sum + Math.max(0, Number(st.brandBreakdown![k]) || 0),
        0
      );
      if (bdSum > 0) {
        let matchedSum = 0;
        let foundMatch = false;
        for (const k of keys) {
          if (
            k.toLowerCase().trim() === brandName.toLowerCase().trim() ||
            cleanBrandName(k).toLowerCase() === normBrand
          ) {
            foundMatch = true;
            matchedSum += Math.max(0, Number(st.brandBreakdown[k]) || 0);
          }
        }
        if (foundMatch) {
          if (bdSum > whQty) {
            totalForBrand +=
              keys.length === 1 ? whQty : Math.round((matchedSum / bdSum) * whQty);
          } else {
            totalForBrand += matchedSum;
          }
        } else if (!normBrand && offers.length === 1 && keys.length === 1 && isPlaceholderBrand(keys[0])) {
          totalForBrand += whQty;
        }
        continue;
      }
    }

    // Fallback when warehouse stock has whQty > 0 but no positive brandBreakdown
    if (isPrimaryBrand) {
      totalForBrand += whQty;
    }
  }

  return totalForBrand;
}

/**
 * Strictly resolves the shelf location of a specific brand inside ONE specific warehouse (`warehouseId`).
 * Prevents locations from other warehouses or global article fields from leaking into secondary/transfer warehouses.
 */
export function getSingleWarehouseBrandLocation(
  st: WarehouseStock | undefined,
  article: Article,
  brandName: string,
  warehouseId: string,
  warehouses?: Warehouse[],
  allArticleStocks?: WarehouseStock[]
): string {
  const normBrand = brandName.toLowerCase().trim();
  const cleanTargetBrand = cleanBrandName(brandName).toLowerCase();
  const whObj = warehouses?.find((w) => w.id === warehouseId);
  const whName =
    whObj?.name?.trim() ||
    (warehouseId === 'mag_principal' ? 'Magasin' : warehouseId || 'Magasin');
  const normWhName = whName.toLowerCase();
  const normWhCode = whObj?.code?.toLowerCase().trim() || '';

  // Checks if a legacy location prefix explicitly names a DIFFERENT warehouse
  const isPrefixFromOtherWarehouse = (prefix: string | null): boolean => {
    if (!prefix) return false;
    const normP = prefix.toLowerCase().trim();
    if (normP === normWhName || (normWhCode && normP === normWhCode)) {
      return false;
    }
    if (warehouses && warehouses.length > 0) {
      const matchesOther = warehouses.some(
        (w) =>
          w.id !== warehouseId &&
          (w.name.toLowerCase().trim() === normP || w.code.toLowerCase().trim() === normP)
      );
      if (matchesOther) return true;
    }
    return false;
  };

  // Checks if a prefix explicitly names THIS warehouse (legacy stored format "Magasin : R1-A2")
  const isPrefixForThisWarehouse = (prefix: string | null): boolean => {
    if (!prefix) return false;
    const normP = prefix.toLowerCase().trim();
    return normP === normWhName || (Boolean(normWhCode) && normP === normWhCode);
  };

  // Helper to extract valid segments belonging to THIS warehouse (supports both new pure raw codes and legacy prefixed data)
  const extractValidShelfForThisWh = (rawVal: string | undefined | null): string | null => {
    if (isEmptyLocationValue(rawVal)) return null;
    const segments = String(rawVal)
      .split(/\s*\|\s*|\s*•\s*|\s*;\s*/)
      .map((s) => s.trim())
      .filter((s) => !isEmptyLocationValue(s));

    const validShelves: string[] = [];
    for (const seg of segments) {
      const { prefix, innerLoc } = parseLocationSegment(seg);
      if (isPrefixFromOtherWarehouse(prefix)) continue;
      const shelfCode = isPrefixForThisWarehouse(prefix) ? innerLoc : seg;
      if (isEmptyLocationValue(shelfCode)) continue;
      if (!validShelves.includes(shelfCode)) {
        validShelves.push(shelfCode);
      }
    }
    if (validShelves.length === 0) return null;
    return validShelves.map((shelf) => `${whName} : ${shelf}`).join(' • ');
  };

  // 0. Check structured locationSlots first (multi-location / packaging aware — only positive-stock slots)
  if (st?.locationSlots && st.locationSlots.length > 0) {
    const matchedSlots = st.locationSlots.filter(
      (slot) => cleanBrandName(slot.brand).toLowerCase() === cleanTargetBrand
    );
    if (matchedSlots.length > 0) {
      const positiveSlots = matchedSlots.filter((slot) => (Number(slot.quantity) || 0) > 0);
      if (positiveSlots.length === 0) {
        return 'Non renseigné';
      }
      const formattedLabels: string[] = [];
      for (const slot of positiveSlots) {
        const label = formatSlotDisplayLabel(slot);
        if (label && label !== 'Non renseigné') {
          const entry = `${whName} : ${label}`;
          if (!formattedLabels.includes(entry)) {
            formattedLabels.push(entry);
          }
        }
      }
      if (formattedLabels.length > 0) {
        return formattedLabels.join(' • ');
      }
      return 'Non renseigné';
    }
  }

  // 1. Check warehouse-specific brandLocations[brand] (supports both legacy keys and 'Sans marque')
  if (st?.brandLocations) {
    const matchKey = Object.keys(st.brandLocations).find(
      (k) =>
        cleanBrandName(k).toLowerCase() === cleanTargetBrand ||
        k.toLowerCase().trim() === normBrand
    );
    if (matchKey) {
      const resolved = extractValidShelfForThisWh(st.brandLocations[matchKey]);
      if (resolved) return resolved;
    }
  }

  // 2. Check warehouse-specific shelfLocation (single source of truth for this warehouse — identical shelf codes across different warehouses are 100% valid)
  if (st?.shelfLocation && !isEmptyLocationValue(st.shelfLocation)) {
    const resolved = extractValidShelfForThisWh(st.shelfLocation);
    if (resolved) return resolved;
  }

  // 3. Read-only legacy fallback (ONLY for older records that have zero location data on WarehouseStock):
  //    Accept segments explicitly prefixed with THIS warehouse's name/code.
  const offers = getArticleBrandOffers(article);
  const matchingOffer = offers.find(
    (o) => cleanBrandName(o.brand).toLowerCase() === cleanTargetBrand
  );
  const candidateGlobalStrings: string[] = [];
  if (matchingOffer?.locations) candidateGlobalStrings.push(...matchingOffer.locations);
  if (matchingOffer?.location) candidateGlobalStrings.push(matchingOffer.location);
  if (article.defaultLocation) candidateGlobalStrings.push(article.defaultLocation);

  const explicitlyMatchedShelves: string[] = [];
  for (const rawStr of candidateGlobalStrings) {
    if (isEmptyLocationValue(rawStr)) continue;
    const segments = String(rawStr)
      .split(/\s*\|\s*|\s*•\s*|\s*;\s*/)
      .map((s) => s.trim())
      .filter((s) => !isEmptyLocationValue(s));

    for (const seg of segments) {
      const { prefix, innerLoc } = parseLocationSegment(seg);
      if (isEmptyLocationValue(innerLoc)) continue;
      if (isPrefixForThisWarehouse(prefix)) {
        const formatted = `${whName} : ${innerLoc}`;
        if (!explicitlyMatchedShelves.includes(formatted)) {
          explicitlyMatchedShelves.push(formatted);
        }
      }
    }
  }
  if (explicitlyMatchedShelves.length > 0) {
    return explicitlyMatchedShelves.join(' • ');
  }

  // 4. Legacy unprefixed fallback: ONLY if this warehouse record has no explicit 'Non renseigné'
  //    AND is the sole warehouse holding stock or the original default warehouse.
  const stocksWithPositiveQty = (allArticleStocks || []).filter(
    (s) => (Number(s.quantity) || 0) > 0
  );
  const isSoleStockWarehouse =
    stocksWithPositiveQty.length === 1 &&
    stocksWithPositiveQty[0].warehouseId === warehouseId;
  const hasMultipleWarehousesWithStock = stocksWithPositiveQty.length > 1;
  const isOriginalArticleWarehouse =
    !hasMultipleWarehousesWithStock &&
    Boolean(article.warehouseLocation) &&
    article.warehouseLocation!.toLowerCase().trim() === normWhName;

  if (
    !(st?.locationSlots && st.locationSlots.length > 0) &&
    (isSoleStockWarehouse || isOriginalArticleWarehouse) &&
    st?.shelfLocation !== 'Non renseigné'
  ) {
    for (const rawStr of candidateGlobalStrings) {
      if (isEmptyLocationValue(rawStr)) continue;
      const segments = String(rawStr)
        .split(/\s*\|\s*|\s*•\s*|\s*;\s*/)
        .map((s) => s.trim())
        .filter((s) => !isEmptyLocationValue(s));
      for (const seg of segments) {
        const { prefix, innerLoc } = parseLocationSegment(seg);
        if (!prefix && !isEmptyLocationValue(innerLoc)) {
          return `${whName} : ${innerLoc}`;
        }
      }
    }
  }

  return 'Non renseigné';
}

/**
 * Returns the location(s) associated with a specific brand for an article,
 * always preceded by the relative warehouse name (e.g. "Magasin : Rayon A1").
 */
export function getBrandLocation(
  stocks: WarehouseStock[],
  article: Article,
  brandName: string,
  selectedWarehouseId?: string | null,
  warehouses?: Warehouse[]
): string {
  const articleStocks = stocks.filter((s) => s.articleId === article.id);

  const resolveWarehouseName = (whId?: string | null): string => {
    if (whId && warehouses && warehouses.length > 0) {
      const found = warehouses.find((w) => w.id === whId);
      if (found) return found.name;
    }
    if (whId === 'mag_principal') return 'Magasin';
    if (warehouses && warehouses.length > 0) {
      const def = warehouses.find((w) => w.isDefault) || warehouses[0];
      if (def) return def.name;
    }
    return article.warehouseLocation?.trim() || 'Magasin';
  };

  // CASE 1: Specific warehouse requested
  if (selectedWarehouseId && selectedWarehouseId !== 'ALL') {
    const st = articleStocks.find((s) => s.warehouseId === selectedWarehouseId);
    const singleLoc = getSingleWarehouseBrandLocation(
      st,
      article,
      brandName,
      selectedWarehouseId,
      warehouses,
      articleStocks
    );
    if (singleLoc !== 'Non renseigné') {
      return singleLoc;
    }
    const whName = resolveWarehouseName(selectedWarehouseId);
    const qtyInWh = st
      ? getBrandStockAcrossWarehouses([st], article, brandName, selectedWarehouseId)
      : 0;
    return qtyInWh > 0 ? `${whName} : Non renseigné` : 'Non renseigné';
  }

  // CASE 2: All warehouses ("Tous les dépôts")
  const locList: string[] = [];
  const warehousesWithBrandStock = articleStocks.filter(
    (st) => getBrandStockAcrossWarehouses([st], article, brandName, st.warehouseId) > 0
  );

  if (warehousesWithBrandStock.length > 0) {
    for (const st of warehousesWithBrandStock) {
      const whName = resolveWarehouseName(st.warehouseId);
      const singleLoc = getSingleWarehouseBrandLocation(
        st,
        article,
        brandName,
        st.warehouseId,
        warehouses,
        articleStocks
      );
      const entry = singleLoc !== 'Non renseigné' ? singleLoc : `${whName} : Non renseigné`;
      if (!locList.includes(entry)) {
        locList.push(entry);
      }
    }
    return locList.join(' • ');
  }

  // Fallback when total stock for this brand is 0 across all warehouses
  for (const st of articleStocks) {
    const singleLoc = getSingleWarehouseBrandLocation(
      st,
      article,
      brandName,
      st.warehouseId,
      warehouses,
      articleStocks
    );
    if (singleLoc !== 'Non renseigné' && !locList.includes(singleLoc)) {
      locList.push(singleLoc);
    }
  }

  if (locList.length > 0) {
    return locList.join(' • ');
  }

  const cleanTargetBrand = cleanBrandName(brandName).toLowerCase();
  const offers = getArticleBrandOffers(article);
  const matchingOffer = offers.find(
    (o) => cleanBrandName(o.brand).toLowerCase() === cleanTargetBrand
  );
  const fallbackWhName = resolveWarehouseName(articleStocks[0]?.warehouseId);

  if (matchingOffer?.location && !isEmptyLocationValue(matchingOffer.location)) {
    return prefixLocationWithWarehouse(matchingOffer.location, fallbackWhName, warehouses);
  }
  if (article.defaultLocation && !isEmptyLocationValue(article.defaultLocation)) {
    return prefixLocationWithWarehouse(article.defaultLocation, fallbackWhName, warehouses);
  }

  return 'Non renseigné';
}

/**
 * Returns the order invoice number(s) (Numéro de facture de commande) associated with a specific brand for an article.
 */
export function getBrandInvoiceNumber(
  stocks: WarehouseStock[],
  article: Article,
  brandName: string,
  selectedWarehouseId?: string | null
): string {
  const normBrand = brandName.toLowerCase().trim();
  const cleanTargetBrand = cleanBrandName(brandName).toLowerCase();
  const offers = getArticleBrandOffers(article);
  const matchingOffer = offers.find(
    (o) => cleanBrandName(o.brand).toLowerCase() === cleanTargetBrand
  );

  const invSet = new Set<string>();

  if (matchingOffer?.invoiceNumbers && matchingOffer.invoiceNumbers.length > 0) {
    matchingOffer.invoiceNumbers.forEach((inv) => {
      if (inv && inv.trim()) invSet.add(inv.trim());
    });
  }
  if (matchingOffer?.invoiceNumber && matchingOffer.invoiceNumber.trim()) {
    matchingOffer.invoiceNumber
      .split(/\s*\|\s*|\s*;\s*|\s*,\s*/)
      .map((s) => s.trim())
      .filter(Boolean)
      .forEach((s) => invSet.add(s));
  }

  const relevantStocks = stocks.filter(
    (s) =>
      s.articleId === article.id &&
      (!selectedWarehouseId || s.warehouseId === selectedWarehouseId)
  );

  for (const st of relevantStocks) {
    if (st.brandInvoices) {
      const matchKey = Object.keys(st.brandInvoices).find(
        (k) =>
          cleanBrandName(k).toLowerCase() === cleanTargetBrand ||
          k.toLowerCase().trim() === normBrand
      );
      if (matchKey && st.brandInvoices[matchKey]?.trim()) {
        st.brandInvoices[matchKey]
          .split(/\s*\|\s*|\s*;\s*|\s*,\s*/)
          .map((s) => s.trim())
          .filter(Boolean)
          .forEach((s) => invSet.add(s));
      }
    }
    if (invSet.size === 0 && st.invoiceNumber && st.invoiceNumber.trim()) {
      invSet.add(st.invoiceNumber.trim());
    }
  }

  if (invSet.size > 0) {
    return Array.from(invSet).join(', ');
  }

  return article.invoiceNumber?.trim() || '-';
}

// ====================================================================
// GESTION MULTI-EMPLACEMENTS & CONDITIONNEMENTS (SACHET / PAQUET / ETC.)
// ====================================================================

export const LEGACY_SLOT_PREFIX = '__legacy__';

export function createLocationSlotId(): string {
  return `slot_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

export function isVirtualLegacySlotId(slotId?: string | null): boolean {
  return Boolean(slotId && slotId.startsWith(LEGACY_SLOT_PREFIX));
}

export function normalizeSlotPackaging(val?: string | null): string {
  return String(val || '').trim();
}

export function normalizeSlotLocation(
  val?: string | null,
  warehouses?: Warehouse[],
  warehouseName?: string | null
): string {
  if (isEmptyLocationValue(val)) return '';
  const stripped = stripWarehousePrefix(val, warehouses, warehouseName);
  return isEmptyLocationValue(stripped) ? '' : stripped.trim();
}

/**
 * Formats a clean human-readable label for a storage slot (e.g. "Sachet · R1-A2", "Paquet", or "R1-A2").
 */
export function formatSlotDisplayLabel(slot?: {
  packaging?: string | null;
  location?: string | null;
}): string {
  if (!slot) return 'Non renseigné';
  const pkg = normalizeSlotPackaging(slot.packaging);
  const loc = isEmptyLocationValue(slot.location) ? '' : String(slot.location).trim();
  if (pkg && loc) return `${pkg} · ${loc}`;
  if (pkg) return pkg;
  if (loc) return loc;
  return 'Non renseigné';
}

/**
 * Returns the effective StockLocationSlot list for ONE specific (article, warehouse, brand).
 * Backward-compatible: synthesizes a deterministic virtual single slot for legacy stock records.
 */
export function getWarehouseBrandLocationSlots(
  stock: WarehouseStock | undefined,
  article: Article,
  brandName: string,
  warehouseIdOrName?: string,
  warehouses?: Warehouse[],
  allArticleStocks?: WarehouseStock[]
): StockLocationSlot[] {
  const cleanBrand = cleanBrandName(brandName);
  const normBrand = cleanBrand.toLowerCase();
  const whObj = warehouses?.find(
    (w) =>
      (stock?.warehouseId && w.id === stock.warehouseId) ||
      (warehouseIdOrName && (w.id === warehouseIdOrName || w.name === warehouseIdOrName))
  );
  const resolvedWarehouseId = stock?.warehouseId || whObj?.id || warehouseIdOrName || '';
  const resolvedWarehouseName =
    whObj?.name ||
    (warehouseIdOrName && warehouseIdOrName !== resolvedWarehouseId ? warehouseIdOrName : undefined);

  if (stock?.locationSlots && stock.locationSlots.length > 0) {
    const matched = stock.locationSlots
      .filter((s) => cleanBrandName(s.brand).toLowerCase() === normBrand)
      .map((s) => ({
        ...s,
        brand: cleanBrand,
        packaging: normalizeSlotPackaging(s.packaging),
        location: normalizeSlotLocation(s.location, warehouses, resolvedWarehouseName),
        quantity: Math.max(0, Math.floor(Number(s.quantity) || 0)),
        invoiceNumber: s.invoiceNumber?.trim() || '',
      }));
    if (matched.length > 0) {
      return matched;
    }
  }

  // Legacy single-slot fallback
  const qty = stock
    ? getBrandStockAcrossWarehouses([stock], article, cleanBrand, resolvedWarehouseId)
    : 0;
  const rawLoc = getSingleWarehouseBrandLocation(
    stock,
    article,
    cleanBrand,
    resolvedWarehouseId,
    warehouses,
    allArticleStocks || (stock ? [stock] : undefined)
  );
  const pureLoc = normalizeSlotLocation(rawLoc, warehouses, resolvedWarehouseName);
  const rawInv = getBrandInvoiceNumber(
    stock ? [stock] : [],
    article,
    cleanBrand,
    resolvedWarehouseId
  );
  const cleanInv = rawInv === '-' ? '' : rawInv;

  return [
    {
      id: `${LEGACY_SLOT_PREFIX}${normBrand || 'unbranded'}`,
      brand: cleanBrand,
      packaging: '',
      location: pureLoc,
      quantity: Math.max(0, Math.floor(Number(qty) || 0)),
      invoiceNumber: cleanInv,
      updatedAt: stock?.updatedAt,
    },
  ];
}

/**
 * Returns all effective StockLocationSlots across ALL brands present in a given warehouse for an article.
 */
export function getAllWarehouseLocationSlots(
  stock: WarehouseStock | undefined,
  article: Article,
  warehouseId: string,
  warehouses?: Warehouse[],
  allArticleStocks?: WarehouseStock[]
): StockLocationSlot[] {
  const whObj = warehouses?.find((w) => w.id === warehouseId);
  const offers = getEffectiveArticleBrandOffers(
    article,
    allArticleStocks || (stock ? [stock] : undefined)
  );

  const brandKeys = new Map<string, string>();
  offers.forEach((o) => {
    const cb = cleanBrandName(o.brand);
    brandKeys.set(cb.toLowerCase(), cb);
  });
  if (stock?.locationSlots) {
    stock.locationSlots.forEach((s) => {
      const cb = cleanBrandName(s.brand);
      brandKeys.set(cb.toLowerCase(), cb);
    });
  }
  if (stock?.brandBreakdown) {
    Object.keys(stock.brandBreakdown).forEach((k) => {
      const cb = cleanBrandName(k);
      brandKeys.set(cb.toLowerCase(), cb);
    });
  }
  if (brandKeys.size === 0) {
    const cb = cleanBrandName(article.brand);
    brandKeys.set(cb.toLowerCase(), cb);
  }

  // If stock already has explicit locationSlots, collect them and append any brand missing from locationSlots
  const result: StockLocationSlot[] = [];
  const coveredBrands = new Set<string>();

  if (stock?.locationSlots && stock.locationSlots.length > 0) {
    for (const s of stock.locationSlots) {
      const cb = cleanBrandName(s.brand);
      coveredBrands.add(cb.toLowerCase());
      result.push({
        ...s,
        brand: cb,
        packaging: normalizeSlotPackaging(s.packaging),
        location: normalizeSlotLocation(s.location, warehouses, whObj?.name),
        quantity: Math.max(0, Math.floor(Number(s.quantity) || 0)),
        invoiceNumber: s.invoiceNumber?.trim() || '',
      });
    }
  }

  for (const [normKey, displayBrand] of brandKeys.entries()) {
    if (coveredBrands.has(normKey)) continue;
    const legacySlots = getWarehouseBrandLocationSlots(
      stock,
      article,
      displayBrand,
      warehouseId,
      warehouses,
      allArticleStocks
    );
    // Only include a legacy slot if it has qty > 0, or a real location, or it's the sole brand
    for (const ls of legacySlots) {
      if (ls.quantity > 0 || ls.location || brandKeys.size === 1) {
        result.push(ls);
      }
    }
  }

  return result;
}

/**
 * Returns true if the given (article, warehouse, brand) has more than 1 storage location/packaging slot.
 */
export function hasMultipleLocationSlots(
  stock: WarehouseStock | undefined,
  article: Article,
  brandName: string,
  warehouseId: string,
  warehouses?: Warehouse[],
  allArticleStocks?: WarehouseStock[]
): boolean {
  const slots = getWarehouseBrandLocationSlots(
    stock,
    article,
    brandName,
    warehouseId,
    warehouses,
    allArticleStocks
  );
  return slots.length > 1;
}

/**
 * Hydrates a WarehouseStock into concrete persisted StockLocationSlot[] (converting virtual legacy IDs into stable IDs)
 * without losing any brand's existing quantity or location.
 */
export function hydrateWarehouseStockSlots(
  stock: WarehouseStock | undefined,
  article: Article,
  warehouseId: string,
  warehouses?: Warehouse[],
  allArticleStocks?: WarehouseStock[]
): StockLocationSlot[] {
  const rawSlots = getAllWarehouseLocationSlots(
    stock,
    article,
    warehouseId,
    warehouses,
    allArticleStocks
  );
  return rawSlots.map((s) => ({
    ...s,
    id: isVirtualLegacySlotId(s.id) ? createLocationSlotId() : s.id,
  }));
}

/**
 * Reconciles all aggregate fields (`quantity`, `brandBreakdown`, `brandLocations`, `brandInvoices`, `shelfLocation`)
 * deterministically from `slots` so every existing view, alert, report, and search remains 100% consistent.
 */
export function reconcileWarehouseStockFromSlots(
  baseStock: WarehouseStock,
  rawSlots: StockLocationSlot[],
  warehouseName?: string | null,
  warehouses?: Warehouse[]
): WarehouseStock {
  const whName =
    warehouseName?.trim() ||
    warehouses?.find((w) => w.id === baseStock.warehouseId)?.name ||
    'Magasin';
  const nowIso = new Date().toISOString();

  const cleanedSlots: StockLocationSlot[] = rawSlots.map((s) => ({
    id: s.id && !isVirtualLegacySlotId(s.id) ? s.id : createLocationSlotId(),
    brand: cleanBrandName(s.brand),
    packaging: normalizeSlotPackaging(s.packaging),
    location: normalizeSlotLocation(s.location, warehouses, whName),
    quantity: Math.max(0, Math.floor(Number(s.quantity) || 0)),
    invoiceNumber: s.invoiceNumber?.trim() || undefined,
    updatedAt: s.updatedAt || nowIso,
  }));

  // Group slots by normalized brand key
  const byBrand = new Map<string, { displayBrand: string; slots: StockLocationSlot[] }>();
  for (const slot of cleanedSlots) {
    const norm = slot.brand.toLowerCase();
    const entry = byBrand.get(norm);
    if (entry) {
      entry.slots.push(slot);
    } else {
      byBrand.set(norm, { displayBrand: slot.brand, slots: [slot] });
    }
  }

  const brandBreakdown: Record<string, number> = {};
  const brandLocations: Record<string, string> = {};
  const brandInvoices: Record<string, string> = {};
  const allFormattedLocs: string[] = [];
  const allPositiveFormattedLocs: string[] = [];
  let totalQuantity = 0;

  let hasAnyMultiSlotBrand = false;
  let hasAnyPackaging = false;

  for (const { displayBrand, slots } of byBrand.values()) {
    if (slots.length > 1) hasAnyMultiSlotBrand = true;
    const brandMapKey = toBrandMapKey(displayBrand);
    const brandQty = slots.reduce((sum, s) => sum + s.quantity, 0);
    totalQuantity += brandQty;
    brandBreakdown[brandMapKey] = (brandBreakdown[brandMapKey] || 0) + brandQty;

    const brandLocLabels: string[] = [];
    const brandInvSet = new Set<string>();

    for (const s of slots) {
      if (s.packaging) hasAnyPackaging = true;
      const label = formatSlotDisplayLabel(s);
      if (label && label !== 'Non renseigné') {
        // Store pure raw location labels in WarehouseStock (warehouse name is added only at display time)
        if (!brandLocLabels.includes(label)) brandLocLabels.push(label);
        if (!allFormattedLocs.includes(label)) allFormattedLocs.push(label);
        if (s.quantity > 0 && !allPositiveFormattedLocs.includes(label)) {
          allPositiveFormattedLocs.push(label);
        }
      }
      if (s.invoiceNumber) {
        brandInvSet.add(s.invoiceNumber);
      }
    }

    brandLocations[brandMapKey] =
      brandLocLabels.length > 0 ? brandLocLabels.join(' • ') : 'Non renseigné';

    if (brandInvSet.size > 0) {
      brandInvoices[brandMapKey] = Array.from(brandInvSet).join(', ');
    }
  }

  const shelfSummary =
    allPositiveFormattedLocs.length > 0
      ? allPositiveFormattedLocs.join(' • ')
      : allFormattedLocs.length > 0
      ? allFormattedLocs.join(' • ')
      : 'Non renseigné';

  const shouldPersistSlots =
    hasAnyMultiSlotBrand ||
    hasAnyPackaging ||
    Boolean(baseStock.locationSlots && baseStock.locationSlots.length > 0 && cleanedSlots.length > 0);

  const nextStock: WarehouseStock = {
    ...baseStock,
    quantity: totalQuantity,
    brandBreakdown,
    brandLocations,
    brandInvoices: Object.keys(brandInvoices).length > 0 ? brandInvoices : undefined,
    shelfLocation: shelfSummary,
    updatedAt: nowIso,
  };

  if (shouldPersistSlots && cleanedSlots.length > 0) {
    nextStock.locationSlots = cleanedSlots.map((s) => {
      const cleanSlot: StockLocationSlot = {
        id: s.id,
        brand: s.brand,
        location: s.location,
        quantity: s.quantity,
        updatedAt: s.updatedAt,
      };
      if (s.packaging) cleanSlot.packaging = s.packaging;
      if (s.invoiceNumber) cleanSlot.invoiceNumber = s.invoiceNumber;
      return cleanSlot;
    });
  } else {
    delete nextStock.locationSlots;
  }

  return nextStock;
}

/**
 * Applies a stock delta (+ or -) to a specific location slot inside a WarehouseStock record,
 * automatically hydrating legacy records when needed and reconciling all aggregate balances.
 */
export function applySlotStockDelta(
  existingStock: WarehouseStock | undefined,
  params: {
    article: Article;
    warehouseId: string;
    warehouseName?: string | null;
    warehouses?: Warehouse[];
    allArticleStocks?: WarehouseStock[];
    brand: string;
    delta: number;
    slotId?: string;
    packaging?: string;
    location?: string;
    invoiceNumber?: string;
    createNewSlot?: boolean;
    allowNegative?: boolean;
  }
): {
  nextStock: WarehouseStock;
  affectedSlot: StockLocationSlot;
  stockBefore: number;
  stockAfter: number;
  slotBefore: number;
  slotAfter: number;
} {
  const {
    article,
    warehouseId,
    warehouseName,
    warehouses,
    allArticleStocks,
    delta,
    slotId,
    invoiceNumber,
    createNewSlot,
    allowNegative,
  } = params;

  const cleanBrand = cleanBrandName(params.brand);
  const normBrand = cleanBrand.toLowerCase();
  const whName =
    warehouseName?.trim() ||
    warehouses?.find((w) => w.id === warehouseId)?.name ||
    'Magasin';

  const cleanPkg = normalizeSlotPackaging(params.packaging);
  const cleanLoc = normalizeSlotLocation(params.location, warehouses, whName);

  const baseStock: WarehouseStock = existingStock || {
    articleId: article.id,
    warehouseId,
    quantity: 0,
    brandBreakdown: {},
    brandLocations: {},
    shelfLocation: 'Non renseigné',
    updatedAt: new Date().toISOString(),
  };

  const stockBefore = Math.max(0, Math.floor(Number(baseStock.quantity) || 0));
  const hydratedSlots = hydrateWarehouseStockSlots(
    existingStock,
    article,
    warehouseId,
    warehouses,
    allArticleStocks
  );

  // Locate the target slot
  let targetIdx = -1;

  if (!createNewSlot) {
    // 1. Exact ID match
    if (slotId && !isVirtualLegacySlotId(slotId)) {
      targetIdx = hydratedSlots.findIndex((s) => s.id === slotId);
    }

    // 2. Match by (brand, packaging, location) when provided
    if (targetIdx === -1 && (cleanPkg || cleanLoc)) {
      targetIdx = hydratedSlots.findIndex(
        (s) =>
          cleanBrandName(s.brand).toLowerCase() === normBrand &&
          normalizeSlotPackaging(s.packaging).toLowerCase() === cleanPkg.toLowerCase() &&
          normalizeSlotLocation(s.location, warehouses, whName).toLowerCase() ===
            cleanLoc.toLowerCase()
      );
    }

    // 3. Match by (brand, formatted label) when sourceLocation was saved as "Sachet · R1-A2"
    if (targetIdx === -1 && cleanLoc) {
      targetIdx = hydratedSlots.findIndex(
        (s) =>
          cleanBrandName(s.brand).toLowerCase() === normBrand &&
          formatSlotDisplayLabel(s).toLowerCase() === cleanLoc.toLowerCase()
      );
    }

    // 4. Fallback to single existing slot for this brand (or first slot with positive qty on deduction)
    if (targetIdx === -1) {
      const brandIndices: number[] = [];
      hydratedSlots.forEach((s, idx) => {
        if (cleanBrandName(s.brand).toLowerCase() === normBrand) {
          brandIndices.push(idx);
        }
      });

      if (brandIndices.length === 1) {
        // Only reuse the single slot if we aren't explicitly adding a different location/packaging on positive entry
        const sole = hydratedSlots[brandIndices[0]];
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
          // Deduction fallback: pick first slot with enough stock, else largest stock
          const withEnough = brandIndices.find(
            (i) => hydratedSlots[i].quantity >= Math.abs(delta)
          );
          if (withEnough !== undefined) {
            targetIdx = withEnough;
          } else {
            brandIndices.sort((a, b) => hydratedSlots[b].quantity - hydratedSlots[a].quantity);
            targetIdx = brandIndices[0];
          }
        } else {
          // Addition fallback without explicit slot: pick first slot for brand
          targetIdx = brandIndices[0];
        }
      }
    }
  }

  const nowIso = new Date().toISOString();
  let slotBefore = 0;
  let slotAfter = 0;
  let affectedSlot: StockLocationSlot;

  if (targetIdx >= 0) {
    const prevSlot = hydratedSlots[targetIdx];
    slotBefore = Math.max(0, Math.floor(Number(prevSlot.quantity) || 0));

    if (delta < 0) {
      let remainingToDeduct = Math.abs(Math.floor(delta));
      const takenPrimary = Math.min(slotBefore, remainingToDeduct);
      const primaryAfter = slotBefore - takenPrimary;
      remainingToDeduct -= takenPrimary;

      slotAfter = allowNegative && remainingToDeduct > 0 ? slotBefore + Math.floor(delta) : primaryAfter;
      affectedSlot = {
        ...prevSlot,
        brand: cleanBrand,
        packaging: cleanPkg || prevSlot.packaging || '',
        location: cleanLoc || prevSlot.location || '',
        invoiceNumber: invoiceNumber?.trim() || prevSlot.invoiceNumber,
        quantity: Math.max(0, primaryAfter),
        updatedAt: nowIso,
      };
      hydratedSlots[targetIdx] = affectedSlot;

      // Cascade remaining deficit across other slots of the same brand (largest first)
      if (remainingToDeduct > 0) {
        const siblingIndices = hydratedSlots
          .map((s, idx) => ({ s, idx }))
          .filter(
            ({ s, idx }) =>
              idx !== targetIdx &&
              cleanBrandName(s.brand).toLowerCase() === normBrand &&
              Math.max(0, Math.floor(Number(s.quantity) || 0)) > 0
          )
          .sort((a, b) => b.s.quantity - a.s.quantity);

        for (const { idx } of siblingIndices) {
          if (remainingToDeduct <= 0) break;
          const cur = hydratedSlots[idx];
          const avail = Math.max(0, Math.floor(Number(cur.quantity) || 0));
          const take = Math.min(avail, remainingToDeduct);
          hydratedSlots[idx] = {
            ...cur,
            quantity: avail - take,
            updatedAt: nowIso,
          };
          remainingToDeduct -= take;
        }

        // If brand was unspecified and stock remains on other slots, cascade across remaining slots
        if (remainingToDeduct > 0 && !normBrand) {
          const anyIndices = hydratedSlots
            .map((s, idx) => ({ s, idx }))
            .filter(
              ({ s, idx }) =>
                idx !== targetIdx && Math.max(0, Math.floor(Number(s.quantity) || 0)) > 0
            )
            .sort((a, b) => b.s.quantity - a.s.quantity);

          for (const { idx } of anyIndices) {
            if (remainingToDeduct <= 0) break;
            const cur = hydratedSlots[idx];
            const avail = Math.max(0, Math.floor(Number(cur.quantity) || 0));
            const take = Math.min(avail, remainingToDeduct);
            hydratedSlots[idx] = {
              ...cur,
              quantity: avail - take,
              updatedAt: nowIso,
            };
            remainingToDeduct -= take;
          }
        }
      }
    } else {
      const rawNext = slotBefore + Math.floor(delta);
      slotAfter = allowNegative ? rawNext : Math.max(0, rawNext);

      affectedSlot = {
        ...prevSlot,
        brand: cleanBrand,
        packaging: cleanPkg || prevSlot.packaging || '',
        location: cleanLoc || prevSlot.location || '',
        invoiceNumber: invoiceNumber?.trim() || prevSlot.invoiceNumber,
        quantity: Math.max(0, slotAfter),
        updatedAt: nowIso,
      };
      hydratedSlots[targetIdx] = affectedSlot;
    }
  } else {
    slotBefore = 0;
    const rawNext = Math.floor(delta);
    slotAfter = allowNegative ? rawNext : Math.max(0, rawNext);
    affectedSlot = {
      id: createLocationSlotId(),
      brand: cleanBrand,
      packaging: cleanPkg,
      location: cleanLoc,
      invoiceNumber: invoiceNumber?.trim() || undefined,
      quantity: Math.max(0, slotAfter),
      updatedAt: nowIso,
    };
    hydratedSlots.push(affectedSlot);
  }

  // Strip accidental zero-qty unbranded placeholder if another real brand slot has stock
  const cleanedSlots =
    hydratedSlots.length > 1
      ? hydratedSlots.filter(
          (s) =>
            s.id === affectedSlot.id ||
            s.quantity > 0 ||
            Boolean(s.brand) ||
            Boolean(s.location) ||
            Boolean(s.packaging)
        )
      : hydratedSlots;

  const nextStock = reconcileWarehouseStockFromSlots(baseStock, cleanedSlots, whName, warehouses);
  return {
    nextStock,
    affectedSlot,
    stockBefore,
    stockAfter: nextStock.quantity,
    slotBefore,
    slotAfter,
  };
}

