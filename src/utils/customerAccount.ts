import { Customer, CustomerDebtAdjustment, PaymentRecord, Sale, SaleItem } from '../types';

export interface EffectiveSaleItem extends SaleItem {
  /** Index d'origine dans sale.items */
  originalIndex: number;
  /** Quantité initiale vendue avant retours */
  originalQuantity: number;
  /** Quantité déjà retournée sur cette ligne */
  returnedQuantity: number;
}

export interface ReturnedItemSummary {
  articleId: string;
  mainReference: string;
  designation: string;
  brand: string;
  quantity: number;
  unitPrice: number;
  totalRefund: number;
  returnNumbers: string[];
  reasons: string[];
}

export interface EffectiveSaleItemsResult {
  /** Lignes actives (quantité restante > 0) avec remise et totalLine proratisés */
  activeItems: EffectiveSaleItem[];
  /** Quantité déjà retournée indexée par position dans sale.items */
  returnedQtyByItemIndex: number[];
  /** Synthèse consolidée des pièces retournées sur cette facture */
  returnedItemsSummary: ReturnedItemSummary[];
  /** Sous-total brut des pièces actives restantes */
  activeSubtotal: number;
  /** Somme des remises ligne proratisées sur les pièces actives */
  activeItemsDiscount: number;
  /** Total net des lignes actives (avant éventuelle remise globale) */
  activeLinesNetTotal: number;
  /** Nombre total d'unités encore actives (non retournées) */
  totalActiveQty: number;
  /** Nombre total d'unités retournées */
  totalReturnedQty: number;
}

const normalizeBrandKey = (brand?: string): string =>
  (brand || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');

/**
 * Calcule de manière canonique et déterministe les lignes actives (non retournées) d'une vente
 * en déduisant exactement toutes les quantités enregistrées dans `sale.returns`.
 * Gère les ventes multi-marques (même articleId, marques ou prix différents) en associant
 * chaque retour en priorité par (articleId + marque + prix unitaire), puis (articleId + marque),
 * puis (articleId).
 */
export function getEffectiveSaleItems(sale: Sale): EffectiveSaleItemsResult {
  const items = sale?.items || [];
  const returnsList = sale?.returns || [];
  const returnedQtyByItemIndex = items.map(() => 0);
  const remainingByIndex = items.map((it) => Math.max(0, Number(it.quantity) || 0));

  const returnedSummaryMap = new Map<string, ReturnedItemSummary>();

  for (const ret of returnsList) {
    const retNum = ret.returnNumber || ret.id;
    for (const ri of ret.items || []) {
      let qtyToAllocate = Math.max(0, Number(ri.quantity) || 0);
      if (qtyToAllocate <= 0) continue;

      const riBrand = normalizeBrandKey(ri.brand);
      const riPrice = Math.round(Number(ri.unitPrice) || 0);

      // Synthèse consolidée des pièces retournées (pour affichage lecture seule / audit)
      const summaryKey = `${ri.articleId}__${riBrand}__${riPrice}`;
      const existingSum = returnedSummaryMap.get(summaryKey);
      if (existingSum) {
        existingSum.quantity += qtyToAllocate;
        existingSum.totalRefund += Number(ri.totalRefund) || 0;
        if (retNum && !existingSum.returnNumbers.includes(retNum)) {
          existingSum.returnNumbers.push(retNum);
        }
        if (ri.reason && !existingSum.reasons.includes(ri.reason)) {
          existingSum.reasons.push(ri.reason);
        }
      } else {
        returnedSummaryMap.set(summaryKey, {
          articleId: ri.articleId,
          mainReference: ri.mainReference || '',
          designation: ri.designation || 'Pièce',
          brand: ri.brand || '',
          quantity: qtyToAllocate,
          unitPrice: riPrice,
          totalRefund: Number(ri.totalRefund) || 0,
          returnNumbers: retNum ? [retNum] : [],
          reasons: ri.reason ? [ri.reason] : [],
        });
      }

      // Allocation en 3 passes pour déduire de la bonne ligne dans sale.items
      const passes: Array<(si: SaleItem) => boolean> = [
        (si) =>
          si.articleId === ri.articleId &&
          normalizeBrandKey(si.brand) === riBrand &&
          (Math.round(Number(si.unitPrice) || 0) === riPrice ||
            Math.round((Number(si.totalLine) || 0) / Math.max(1, Number(si.quantity) || 1)) === riPrice),
        (si) =>
          si.articleId === ri.articleId &&
          normalizeBrandKey(si.brand) === riBrand,
        (si) => si.articleId === ri.articleId,
      ];

      for (const predicate of passes) {
        if (qtyToAllocate <= 0) break;
        for (let idx = 0; idx < items.length; idx++) {
          if (qtyToAllocate <= 0) break;
          if (remainingByIndex[idx] <= 0) continue;
          if (!predicate(items[idx])) continue;

          const take = Math.min(remainingByIndex[idx], qtyToAllocate);
          remainingByIndex[idx] -= take;
          returnedQtyByItemIndex[idx] += take;
          qtyToAllocate -= take;
        }
      }
    }
  }

  const activeItems: EffectiveSaleItem[] = [];
  let activeSubtotal = 0;
  let activeItemsDiscount = 0;
  let activeLinesNetTotal = 0;
  let totalActiveQty = 0;
  let totalReturnedQty = 0;

  items.forEach((item, idx) => {
    const origQty = Math.max(0, Number(item.quantity) || 0);
    const retQty = returnedQtyByItemIndex[idx] || 0;
    const remQty = Math.max(0, origQty - retQty);
    totalReturnedQty += retQty;

    if (remQty <= 0) return;

    const unitPrice = Math.max(0, Number(item.unitPrice) || 0);
    const grossActive = remQty * unitPrice;
    const origDisc = Math.max(0, Number(item.discountAmount) || 0);
    const proratedDiscount =
      remQty === origQty
        ? origDisc
        : origQty > 0
        ? Math.min(grossActive, Math.round((origDisc * remQty) / origQty))
        : 0;
    const totalLineActive = Math.max(0, grossActive - proratedDiscount);
    const discountPercent =
      grossActive > 0 ? Math.round((proratedDiscount / grossActive) * 1000) / 10 : 0;

    activeSubtotal += grossActive;
    activeItemsDiscount += proratedDiscount;
    activeLinesNetTotal += totalLineActive;
    totalActiveQty += remQty;

    activeItems.push({
      ...item,
      quantity: remQty,
      discountAmount: proratedDiscount,
      discountPercent,
      totalLine: totalLineActive,
      originalIndex: idx,
      originalQuantity: origQty,
      returnedQuantity: retQty,
    });
  });

  return {
    activeItems,
    returnedQtyByItemIndex,
    returnedItemsSummary: Array.from(returnedSummaryMap.values()),
    activeSubtotal,
    activeItemsDiscount,
    activeLinesNetTotal,
    totalActiveQty,
    totalReturnedQty,
  };
}

/**
 * Calcule le coût d'achat net (COGS) d'une vente en excluant les pièces retournées
 * ainsi que les ventes annulées ou intégralement remboursées.
 */
export function getNetSaleCost(sale: Sale): number {
  if (!sale || sale.status === 'CANCELLED' || sale.status === 'REFUNDED') {
    return 0;
  }
  const { activeItems } = getEffectiveSaleItems(sale);
  return activeItems.reduce(
    (sum, item) => sum + (Number(item.quantity) || 0) * (Number(item.unitCost) || 0),
    0
  );
}

export interface CustomerCreditSummary {
  /** Achats à crédit (non payés directement au comptoir) */
  creditSales: Sale[];
  /** Acomptes et règlements (acomptes initiaux sur achats à crédit + versements ultérieurs, hors achats payés directement) */
  acomptePayments: PaymentRecord[];
  /** Ajustements manuels de créance (solde initial, report de dette, remise ou régularisation) */
  debtAdjustments: CustomerDebtAdjustment[];
  /** Somme des achats issus des factures à crédit seules */
  salesPurchasesTotal: number;
  /** Somme nette des ajustements de créance (+/-) */
  totalAdjustments: number;
  /** Somme totale des achats à crédit et ajustements (nette des retours éventuels) */
  totalPurchases: number;
  /** Somme totale des acomptes et règlements versés */
  totalAcomptes: number;
  /** Montant de la créance = max(0, Somme des achats - Somme des acomptes) */
  creance: number;
  /** Avance / Avoir disponible si la somme des acomptes et avoirs dépasse la somme des achats */
  avanceDisponible: number;
}

export interface SaleReturnBreakdown {
  /** Valeur totale des pièces retournées sur cette vente */
  totalReturned: number;
  /** Montant effectivement remboursé au client (Espèces, Wave, Orange Money) */
  reimbursedAmount: number;
  /** Montant conservé en Avoir / Crédit sur le compte client (AVOIR_CLIENT) */
  avoirAmount: number;
  /** Montant imputé en réduction directe de la dette sur cette facture */
  debtDeductedAmount: number;
}

/**
 * Ventile les retours d'une vente entre :
 * - Remboursement effectif au client (ESPECES, WAVE, ORANGE_MONEY)
 * - Avoir client (AVOIR_CLIENT)
 * - Déduction directe sur le reste à payer de la facture (debtDeducted)
 */
export function getSaleReturnBreakdown(sale: Sale): SaleReturnBreakdown {
  const returnsList = sale.returns || [];
  if (returnsList.length === 0) {
    const fallbackRefund = Number(sale.refundedAmount) || 0;
    return {
      totalReturned: fallbackRefund,
      reimbursedAmount: fallbackRefund,
      avoirAmount: 0,
      debtDeductedAmount: 0,
    };
  }

  let totalReturned = 0;
  let reimbursedAmount = 0;
  let avoirAmount = 0;
  let debtDeductedAmount = 0;

  for (const ret of returnsList) {
    const retTotal = Number(ret.totalRefundAmount) || 0;
    const debtDed = Number(ret.debtDeducted) || 0;
    const surplus =
      ret.cashRefunded !== undefined
        ? Number(ret.cashRefunded) || 0
        : Math.max(0, retTotal - debtDed);

    totalReturned += retTotal;
    debtDeductedAmount += debtDed;

    if (ret.refundMethod === 'AVOIR_CLIENT') {
      avoirAmount += surplus;
    } else if (
      ret.refundMethod === 'ESPECES' ||
      ret.refundMethod === 'WAVE' ||
      ret.refundMethod === 'ORANGE_MONEY'
    ) {
      reimbursedAmount += surplus;
    }
  }

  return {
    totalReturned,
    reimbursedAmount,
    avoirAmount,
    debtDeductedAmount,
  };
}

/**
 * Calcule le montant net d'une vente après déduction des pièces retournées.
 */
export function getNetSaleAmount(sale: Sale): number {
  const { totalReturned } = getSaleReturnBreakdown(sale);
  return Math.max(0, (Number(sale.totalAmount) || 0) - totalReturned);
}

/**
 * Calcule le montant net total et le prix unitaire net effectif d'une ligne de vente
 * en tenant compte des remises ligne et éventuelle remise globale de la vente.
 */
export function getSaleItemNetTotals(
  sale: Sale,
  saleItem: Sale['items'][number]
): { netLineTotal: number; netUnitPrice: number } {
  const qty = Math.max(0, Number(saleItem.quantity) || 0);
  if (qty <= 0) {
    return { netLineTotal: 0, netUnitPrice: 0 };
  }

  const rawLine = qty * (Number(saleItem.unitPrice) || 0);
  const itemLineNet =
    saleItem.totalLine !== undefined
      ? Math.max(0, Number(saleItem.totalLine) || 0)
      : Math.max(0, rawLine - (Number(saleItem.discountAmount) || 0));

  const sumItemsLineNet = (sale.items || []).reduce((sum, si) => {
    const q = Math.max(0, Number(si.quantity) || 0);
    const raw = q * (Number(si.unitPrice) || 0);
    const net =
      si.totalLine !== undefined
        ? Math.max(0, Number(si.totalLine) || 0)
        : Math.max(0, raw - (Number(si.discountAmount) || 0));
    return sum + net;
  }, 0);

  const saleNetTotal = Math.max(0, Number(sale.totalAmount) || 0);
  let effectiveLineNet = itemLineNet;

  if (sumItemsLineNet > saleNetTotal && sumItemsLineNet > 0) {
    effectiveLineNet = (itemLineNet / sumItemsLineNet) * saleNetTotal;
  }

  return {
    netLineTotal: Math.round(effectiveLineNet),
    netUnitPrice: Math.round(effectiveLineNet / qty),
  };
}

/**
 * Calcule la valeur exacte de remboursement / avoir pour une quantité retournée d'une ligne de vente
 * (calculée sur le montant net après remise, et non sur le prix brut avant réduction).
 */
export function getSaleItemReturnRefund(
  sale: Sale,
  saleItem: Sale['items'][number],
  returnQty: number
): { lineRefund: number; netUnitPrice: number } {
  const qty = Math.max(0, Number(saleItem.quantity) || 0);
  const clampedReturnQty = Math.min(Math.max(0, returnQty), qty);
  if (qty <= 0 || clampedReturnQty <= 0) {
    return { lineRefund: 0, netUnitPrice: 0 };
  }

  const { netLineTotal, netUnitPrice } = getSaleItemNetTotals(sale, saleItem);
  const lineRefund =
    clampedReturnQty === qty
      ? netLineTotal
      : Math.round((netLineTotal / qty) * clampedReturnQty);

  return {
    lineRefund,
    netUnitPrice,
  };
}

/**
 * Détermine si une vente est un achat à crédit (non payé directement au comptoir).
 * Les achats payés intégralement lors de la vente (paymentStatus === 'PAID' et remainingDue <= 0)
 * sont des achats payés directement et ne doivent pas être listés dans les créances.
 */
export function isCreditPurchase(sale: Sale): boolean {
  if (!sale || sale.status === 'CANCELLED' || sale.status === 'REFUNDED') {
    return false;
  }
  const netAmount = getNetSaleAmount(sale);
  if (netAmount <= 0) {
    return false;
  }
  const paidAtSale = Number(sale.totalPaid) || 0;
  const remaining = Number(sale.remainingDue) || 0;
  // Un achat est à crédit s'il n'a pas été payé intégralement directement au comptoir
  return remaining > 0 || paidAtSale < netAmount || sale.paymentStatus !== 'PAID';
}

/**
 * Normalise un nom client (minuscules, sans accents ni espaces superflus)
 * pour la correspondance canonique des archives sans `customerId`.
 */
export function normalizeCustomerName(str?: string): string {
  return (str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

function buildCustomerNameIndex(customers: Customer[]): Map<string, string[]> {
  const index = new Map<string, string[]>();
  for (const c of customers || []) {
    if (!c?.id) continue;
    const norm = normalizeCustomerName(c.name);
    if (!norm) continue;
    const list = index.get(norm) || [];
    list.push(c.id);
    index.set(norm, list);
  }
  return index;
}

/**
 * Résout de manière canonique l'identifiant client d'une vente ou d'un règlement :
 * 1. `customerId` explicite en priorité absolue
 * 2. À défaut, repli sur correspondance exacte par nom normalisé uniquement si le nom est unique.
 */
export function resolveCustomerIdForRecord(
  record: { customerId?: string; customerName?: string },
  nameIndex: Map<string, string[]>
): string | undefined {
  if (record.customerId) return record.customerId;
  const norm = normalizeCustomerName(record.customerName);
  if (!norm) return undefined;
  const matches = nameIndex.get(norm);
  return matches && matches.length === 1 ? matches[0] : undefined;
}

/**
 * Calcule de manière stricte la situation crédit d'un client :
 * - Utilise exactement la même règle d'attribution client que `computeEffectiveSaleCreditMap`
 * - Exclut tous les achats payés directement au comptoir
 * - Les remboursements (Espèces, Wave, Orange Money) sur retour de pièce ne sont JAMAIS comptabilisés en avoir
 * - Seuls les retours avec modalité AVOIR_CLIENT créent un avoir sur le compte client
 */
export function getCustomerCreditSummary(
  customer: Customer,
  sales: Sale[],
  payments: PaymentRecord[],
  allCustomers?: Customer[]
): CustomerCreditSummary {
  const targetNormName = normalizeCustomerName(customer.name);
  const nameIndex = allCustomers ? buildCustomerNameIndex(allCustomers) : null;
  const isUniqueTargetName =
    Boolean(targetNormName) &&
    (!nameIndex || (nameIndex.get(targetNormName)?.length ?? 0) === 1);

  const belongsToCustomer = (rec: { customerId?: string; customerName?: string }): boolean => {
    if (rec.customerId) {
      return rec.customerId === customer.id;
    }
    if (!isUniqueTargetName) return false;
    return normalizeCustomerName(rec.customerName) === targetNormName;
  };

  const customerSales = (sales || []).filter(
    (s) => s && s.status !== 'CANCELLED' && belongsToCustomer(s)
  );

  // 1. Filtrer uniquement les achats non payés directement (achats à crédit)
  const creditSales = customerSales
    .filter((s) => isCreditPurchase(s))
    .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());

  const creditSaleIds = new Set(creditSales.map((s) => s.id));
  const creditSaleMap = new Map(creditSales.map((s) => [s.id, s]));

  // 2. Calculer la somme des achats à crédit (nette des pièces retournées) + ajustements de créances
  const salesPurchasesTotal = creditSales.reduce((sum, s) => sum + getNetSaleAmount(s), 0);
  const debtAdjustments = [...(customer.debtAdjustments || [])].sort(
    (a, b) => new Date(b.date).getTime() - new Date(a.date).getTime()
  );
  const totalAdjustments = debtAdjustments.reduce((sum, adj) => sum + (Number(adj.amount) || 0), 0);
  const totalPurchases = Math.max(0, salesPurchasesTotal + totalAdjustments);

  // 3. Collecter les acomptes :
  //    a) Versements / acomptes autonomes (!p.saleId) enregistrés pour ce client
  //    b) Acomptes initiaux versés lors d'un achat à crédit (p.saleId dans creditSaleIds),
  //       diminués de tout remboursement effectif (Espèces/Wave/OM) effectué sur cette vente
  const rawPayments = (payments || []).filter((p) => {
    if (!p || (Number(p.amount) || 0) <= 0) return false;
    if (!p.saleId) {
      return belongsToCustomer(p);
    }
    return creditSaleIds.has(p.saleId);
  });

  // Calculer par vente à crédit le montant éventuellement remboursé au client (hors avoir)
  // au cas où d'anciennes écritures de paiement n'auraient pas encore été réduites du remboursement
  const reimbursedToDeductBySaleId = new Map<string, number>();
  creditSales.forEach((s) => {
    const { reimbursedAmount } = getSaleReturnBreakdown(s);
    const recordedForSale = rawPayments
      .filter((p) => p.saleId === s.id)
      .reduce((sum, p) => sum + (Number(p.amount) || 0), 0);
    // Si la somme des PaymentRecords de la vente dépasse le totalPaid net (ou n'a pas déduit le remboursement),
    // on déduit la part remboursée pour qu'elle ne devienne jamais un avoir
    const maxRetainedPaid = Math.max(0, recordedForSale - reimbursedAmount);
    const currentPaidProp = Number(s.totalPaid) || 0;
    const targetNetPaid = Math.min(currentPaidProp, maxRetainedPaid);
    const excessInPayments = Math.max(0, recordedForSale - targetNetPaid);
    if (excessInPayments > 0) {
      reimbursedToDeductBySaleId.set(s.id, excessInPayments);
    }
  });

  const acomptePayments: PaymentRecord[] = [];
  for (const p of rawPayments) {
    if (p.saleId && creditSaleMap.has(p.saleId)) {
      const linkedSale = creditSaleMap.get(p.saleId)!;
      const toDeduct = reimbursedToDeductBySaleId.get(p.saleId) || 0;
      const rawAmt = Number(p.amount) || 0;
      const deductedHere = Math.min(rawAmt, toDeduct);
      if (deductedHere > 0) {
        reimbursedToDeductBySaleId.set(p.saleId, toDeduct - deductedHere);
      }
      const netAmt = rawAmt - deductedHere;
      if (netAmt <= 0) continue;

      acomptePayments.push({
        ...p,
        amount: netAmt,
        customerId: customer.id,
        customerName: customer.name,
        paymentType: 'ACOMPTE_CLIENT',
        reference: p.reference || linkedSale.receiptNumber,
        notes: p.notes || `Acompte initial sur facture ${linkedSale.receiptNumber}`,
      });
    } else {
      acomptePayments.push(p);
    }
  }

  // Vérifier que si un achat à crédit a un totalPaid > 0 sans PaymentRecord correspondant,
  // l'acompte initial (net de tout remboursement) est bien inclus
  creditSales.forEach((s) => {
    const initialPaid = Math.max(0, Number(s.totalPaid) || 0);
    if (initialPaid > 0) {
      const recordedForSale = acomptePayments
        .filter((p) => p.saleId === s.id)
        .reduce((sum, p) => sum + (Number(p.amount) || 0), 0);
      const missingInitialAcompte = Math.max(0, initialPaid - recordedForSale);
      if (missingInitialAcompte > 0) {
        acomptePayments.push({
          id: `ACP-INIT-${s.id}`,
          date: s.date,
          saleId: s.id,
          customerId: customer.id,
          customerName: customer.name,
          paymentType: 'ACOMPTE_CLIENT',
          warehouseId: s.warehouseId,
          method: 'ESPECES',
          amount: missingInitialAcompte,
          userId: s.userId,
          userName: s.userName,
          reference: s.receiptNumber,
          notes: `Acompte initial sur facture ${s.receiptNumber}`,
        });
      }
    }
  });

  // 4. Ajouter uniquement les vrais AVOIRS CLIENTS (refundMethod === 'AVOIR_CLIENT')
  //    provenant de ventes qui ne sont plus dans creditSales (ex: vente comptant ou entièrement retournée en avoir).
  //    Les remboursements (ESPECES, WAVE, ORANGE_MONEY) sont strictement exclus.
  customerSales.forEach((s) => {
    if (creditSaleIds.has(s.id)) return;
    (s.returns || []).forEach((ret) => {
      if (ret.refundMethod !== 'AVOIR_CLIENT') return;
      const avoirSurplus =
        ret.cashRefunded !== undefined
          ? Number(ret.cashRefunded) || 0
          : Math.max(0, (Number(ret.totalRefundAmount) || 0) - (Number(ret.debtDeducted) || 0));
      if (avoirSurplus > 0) {
        acomptePayments.push({
          id: `AVOIR-${ret.id}`,
          date: ret.date,
          customerId: customer.id,
          customerName: customer.name,
          paymentType: 'ACOMPTE_CLIENT',
          warehouseId: ret.warehouseId,
          method: 'ESPECES',
          amount: avoirSurplus,
          userId: ret.userId,
          userName: ret.userName,
          reference: ret.returnNumber,
          notes: `Avoir client sur retour facture ${s.receiptNumber}`,
        });
      }
    });
  });

  acomptePayments.sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());

  // 5. Somme des acomptes et différence (Montant de la créance = Somme des achats - Somme des acomptes)
  const totalAcomptes = acomptePayments.reduce((sum, p) => sum + (Number(p.amount) || 0), 0);
  const creance = Math.max(0, totalPurchases - totalAcomptes);
  const avanceDisponible = Math.max(0, totalAcomptes - totalPurchases);

  return {
    creditSales,
    acomptePayments,
    debtAdjustments,
    salesPurchasesTotal,
    totalAdjustments,
    totalPurchases,
    totalAcomptes,
    creance,
    avanceDisponible,
  };
}

export interface EffectiveSaleCreditInfo {
  saleId: string;
  /** Montant net de la vente après déduction des pièces retournées */
  netSaleAmount: number;
  /** Montant versé directement lors de la vente (plafonné au netSaleAmount) */
  paidAtSale: number;
  /** Crédit initialement accordé lors de la vente (netSaleAmount - paidAtSale) */
  initialCreditGranted: number;
  /** Part de ce crédit déjà réglée ultérieurement par acomptes/règlements clients ou avoirs (imputation FIFO) */
  allocatedSettlement: number;
  /** Total effectivement réglé sur cette facture (paidAtSale + allocatedSettlement) */
  effectivePaid: number;
  /** Véritable reste dû actuel sur cette facture (initialCreditGranted - allocatedSettlement) */
  effectiveRemainingDue: number;
  /** Statut de paiement effectif tenant compte des acomptes/règlements ultérieurs */
  effectivePaymentStatus: 'PAID' | 'PARTIALLY_PAID' | 'UNPAID';
}

/**
 * Calcule le reste dû effectif de chaque vente en :
 * 1. Utilisant le montant net réel après retours (`getNetSaleAmount`) au lieu d'un `remainingDue` potentiellement obsolète
 * 2. Imputant en FIFO (des plus anciennes factures à crédit aux plus récentes) les acomptes/règlements autonomes (!p.saleId),
 *    avoirs clients (`AVOIR_CLIENT`) et ajustements manuels de dette de chaque client.
 *
 * Invariant comptable garanti : pour chaque client sans ajustement positif non soldé,
 * la somme des `effectiveRemainingDue` de ses ventes à crédit est strictement égale à `getCustomerCreditSummary(...).creance`.
 */
export function computeEffectiveSaleCreditMap(
  customers: Customer[],
  sales: Sale[],
  payments: PaymentRecord[]
): Map<string, EffectiveSaleCreditInfo> {
  const result = new Map<string, EffectiveSaleCreditInfo>();
  const customerById = new Map<string, Customer>();
  (customers || []).forEach((c) => {
    if (c?.id) customerById.set(c.id, c);
  });
  const customerIdsByNormalizedName = buildCustomerNameIndex(customers || []);

  // 1. Calcul de base pour toutes les ventes + regroupement des ventes à crédit par client
  const creditSalesByCustomer = new Map<string, Sale[]>();
  const nonCreditSalesByCustomer = new Map<string, Sale[]>();

  for (const s of sales || []) {
    if (!s || !s.id) continue;
    const resolvedCustomerId = resolveCustomerIdForRecord(s, customerIdsByNormalizedName);

    if (s.status === 'CANCELLED' || s.status === 'REFUNDED') {
      result.set(s.id, {
        saleId: s.id,
        netSaleAmount: 0,
        paidAtSale: 0,
        initialCreditGranted: 0,
        allocatedSettlement: 0,
        effectivePaid: 0,
        effectiveRemainingDue: 0,
        effectivePaymentStatus: 'PAID',
      });
      // Une vente REFUNDED en AVOIR_CLIENT génère un avoir utilisable sur les autres créances (cohérent avec getCustomerCreditSummary)
      if (s.status === 'REFUNDED' && resolvedCustomerId) {
        const list = nonCreditSalesByCustomer.get(resolvedCustomerId) || [];
        list.push(s);
        nonCreditSalesByCustomer.set(resolvedCustomerId, list);
      }
      continue;
    }

    const netSaleAmount = getNetSaleAmount(s);
    const rawPaidAtSale = Math.max(0, Number(s.totalPaid) || 0);
    const paidAtSale = Math.min(netSaleAmount, rawPaidAtSale);
    const initialCreditGranted = Math.max(0, netSaleAmount - paidAtSale);

    const baseInfo: EffectiveSaleCreditInfo = {
      saleId: s.id,
      netSaleAmount,
      paidAtSale,
      initialCreditGranted,
      allocatedSettlement: 0,
      effectivePaid: paidAtSale,
      effectiveRemainingDue: initialCreditGranted,
      effectivePaymentStatus:
        initialCreditGranted <= 0
          ? 'PAID'
          : paidAtSale > 0
          ? 'PARTIALLY_PAID'
          : 'UNPAID',
    };
    result.set(s.id, baseInfo);

    if (resolvedCustomerId) {
      if (isCreditPurchase(s)) {
        const list = creditSalesByCustomer.get(resolvedCustomerId) || [];
        list.push(s);
        creditSalesByCustomer.set(resolvedCustomerId, list);
      } else {
        const list = nonCreditSalesByCustomer.get(resolvedCustomerId) || [];
        list.push(s);
        nonCreditSalesByCustomer.set(resolvedCustomerId, list);
      }
    }
  }

  // 2. Collecter les acomptes / règlements autonomes (!p.saleId) par client (règle unifiée)
  const standalonePaymentRecordsByCustomer = new Map<string, PaymentRecord[]>();
  for (const p of payments || []) {
    if (!p || p.saleId) continue;
    const amt = Number(p.amount) || 0;
    if (amt <= 0) continue;

    const targetCustomerId = resolveCustomerIdForRecord(p, customerIdsByNormalizedName);
    if (!targetCustomerId) continue;

    const list = standalonePaymentRecordsByCustomer.get(targetCustomerId) || [];
    list.push(p);
    standalonePaymentRecordsByCustomer.set(targetCustomerId, list);
  }

  // 3. Imputation ciblée (si référence/note mentionne explicitement un N° de reçu) puis FIFO pour chaque client
  for (const [customerId, custCreditSales] of creditSalesByCustomer.entries()) {
    const customer = customerById.get(customerId);
    const custStandalonePayments = standalonePaymentRecordsByCustomer.get(customerId) || [];

    // Construire un index rapide pour détecter les règlements ciblant explicitement une facture (par receiptNumber ou id)
    const remainingToAllocateBySaleId = new Map<string, number>();
    for (const s of custCreditSales) {
      const info = result.get(s.id);
      if (info && info.initialCreditGranted > 0) {
        remainingToAllocateBySaleId.set(s.id, info.initialCreditGranted);
      }
    }

    const allocatedBySaleId = new Map<string, number>();
    let generalPool = 0;

    // Passe A : règlements autonomes citant explicitement une facture -> imputés en priorité sur cette facture
    for (const p of custStandalonePayments) {
      let amt = Number(p.amount) || 0;
      if (amt <= 0) continue;

      const haystack = `${p.reference || ''} ${p.notes || ''}`.toUpperCase();
      if (haystack.trim()) {
        const matchedSale = custCreditSales.find((s) => {
          const rem = remainingToAllocateBySaleId.get(s.id) || 0;
          if (rem <= 0) return false;
          const rec = (s.receiptNumber || '').trim().toUpperCase();
          const sid = (s.id || '').trim().toUpperCase();
          return (rec.length >= 4 && haystack.includes(rec)) || (sid.length >= 4 && haystack.includes(sid));
        });

        if (matchedSale) {
          const rem = remainingToAllocateBySaleId.get(matchedSale.id) || 0;
          const directAlloc = Math.min(rem, amt);
          if (directAlloc > 0) {
            allocatedBySaleId.set(
              matchedSale.id,
              (allocatedBySaleId.get(matchedSale.id) || 0) + directAlloc
            );
            remainingToAllocateBySaleId.set(matchedSale.id, rem - directAlloc);
            amt -= directAlloc;
          }
        }
      }

      if (amt > 0) {
        generalPool += amt;
      }
    }

    // Ajouter les avoirs clients (AVOIR_CLIENT) issus des ventes hors crédit (y compris ventes 100% REFUNDED en avoir)
    const nonCreditSales = nonCreditSalesByCustomer.get(customerId) || [];
    for (const s of nonCreditSales) {
      for (const ret of s.returns || []) {
        if (ret.refundMethod !== 'AVOIR_CLIENT') continue;
        const avoirSurplus =
          ret.cashRefunded !== undefined
            ? Number(ret.cashRefunded) || 0
            : Math.max(0, (Number(ret.totalRefundAmount) || 0) - (Number(ret.debtDeducted) || 0));
        if (avoirSurplus > 0) {
          generalPool += avoirSurplus;
        }
      }
    }

    // Ajouter un éventuel trop-perçu sur une vente à crédit (ex: retour sans remboursement cash)
    for (const s of custCreditSales) {
      const netAmt = getNetSaleAmount(s);
      const rawPaid = Math.max(0, Number(s.totalPaid) || 0);
      if (rawPaid > netAmt) {
        generalPool += rawPaid - netAmt;
      }
    }

    // Tenir compte des ajustements manuels de dette (solde antérieur positif réglé en priorité sur le pool général, ou remise négative réduisant la dette)
    const totalAdjustments = (customer?.debtAdjustments || []).reduce(
      (sum, adj) => sum + (Number(adj.amount) || 0),
      0
    );

    let poolForSales = generalPool;
    if (totalAdjustments > 0) {
      const settledOnAdjustments = Math.min(totalAdjustments, generalPool);
      poolForSales = Math.max(0, generalPool - settledOnAdjustments);
    } else if (totalAdjustments < 0) {
      poolForSales = generalPool + Math.abs(totalAdjustments);
    }

    // Passe B : imputer le reste du pool en ordre chronologique FIFO (plus ancienne vente à crédit réglée en premier)
    if (poolForSales > 0) {
      const sortedCreditSales = [...custCreditSales].sort((a, b) => {
        const diff = new Date(a.date).getTime() - new Date(b.date).getTime();
        if (diff !== 0) return diff;
        return (a.id || '').localeCompare(b.id || '');
      });

      for (const s of sortedCreditSales) {
        if (poolForSales <= 0) break;
        const rem = remainingToAllocateBySaleId.get(s.id) || 0;
        if (rem <= 0) continue;

        const fifoAlloc = Math.min(rem, poolForSales);
        poolForSales -= fifoAlloc;
        allocatedBySaleId.set(s.id, (allocatedBySaleId.get(s.id) || 0) + fifoAlloc);
        remainingToAllocateBySaleId.set(s.id, rem - fifoAlloc);
      }
    }

    // Appliquer les allocations finales à chaque vente à crédit du client
    for (const s of custCreditSales) {
      const allocatedSettlement = allocatedBySaleId.get(s.id) || 0;
      if (allocatedSettlement <= 0) continue;
      const info = result.get(s.id);
      if (!info) continue;

      const effectivePaid = info.paidAtSale + allocatedSettlement;
      const effectiveRemainingDue = Math.max(0, info.initialCreditGranted - allocatedSettlement);
      const effectivePaymentStatus: 'PAID' | 'PARTIALLY_PAID' | 'UNPAID' =
        effectiveRemainingDue <= 0
          ? 'PAID'
          : effectivePaid > 0
          ? 'PARTIALLY_PAID'
          : 'UNPAID';

      result.set(s.id, {
        ...info,
        allocatedSettlement,
        effectivePaid,
        effectiveRemainingDue,
        effectivePaymentStatus,
      });
    }
  }

  return result;
}

/**
 * Retourne les informations de crédit effectif d'une vente depuis la map précalculée
 * (avec repli sécurisé si la map n'est pas fournie).
 */
export function getEffectiveSaleCreditInfo(
  sale: Sale,
  creditMap?: Map<string, EffectiveSaleCreditInfo>
): EffectiveSaleCreditInfo {
  const existing = creditMap?.get(sale.id);
  if (existing) return existing;

  if (sale.status === 'CANCELLED' || sale.status === 'REFUNDED') {
    return {
      saleId: sale.id,
      netSaleAmount: 0,
      paidAtSale: 0,
      initialCreditGranted: 0,
      allocatedSettlement: 0,
      effectivePaid: 0,
      effectiveRemainingDue: 0,
      effectivePaymentStatus: 'PAID',
    };
  }

  const netSaleAmount = getNetSaleAmount(sale);
  const paidAtSale = Math.min(netSaleAmount, Math.max(0, Number(sale.totalPaid) || 0));
  const initialCreditGranted = Math.max(0, netSaleAmount - paidAtSale);

  return {
    saleId: sale.id,
    netSaleAmount,
    paidAtSale,
    initialCreditGranted,
    allocatedSettlement: 0,
    effectivePaid: paidAtSale,
    effectiveRemainingDue: initialCreditGranted,
    effectivePaymentStatus:
      initialCreditGranted <= 0
        ? 'PAID'
        : paidAtSale > 0
        ? 'PARTIALLY_PAID'
        : 'UNPAID',
  };
}


