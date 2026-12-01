import {
  CompanyInfo,
  Customer,
  LoyaltyPolicyConfig,
  LoyaltyTierId,
  LoyaltyTierRule,
  PaymentRecord,
  Quote,
  Sale,
} from '../types';
import { getCustomerCreditSummary, getNetSaleAmount } from './customerAccount';

export const DEFAULT_LOYALTY_POLICY: LoyaltyPolicyConfig = {
  enabled: true,
  autoApplyDiscountInPos: true,
  creditLimitMode: 'WARN',
  cashPromptDiscountPercent: 2,
  pointsPerAmount: 10000,
  inactiveAlertDays: 45,
  quoteFollowUpDays: 3,
  returnPolicyDays: 14,
  tiers: {
    STANDARD: {
      id: 'STANDARD',
      label: 'Standard',
      minSalesCount12m: 0,
      minAnnualSpend: 0,
      discountPercent: 0,
      rfaPercent: 0,
      paymentTermsDays: 0,
      suggestedCreditLimit: 0,
    },
    SILVER: {
      id: 'SILVER',
      label: 'Argent (Régulier)',
      minSalesCount12m: 5,
      minAnnualSpend: 1500000,
      discountPercent: 4,
      rfaPercent: 2,
      paymentTermsDays: 15,
      suggestedCreditLimit: 1000000,
    },
    GOLD: {
      id: 'GOLD',
      label: 'Or (Compte Pro)',
      minSalesCount12m: 12,
      minAnnualSpend: 5000000,
      discountPercent: 8,
      rfaPercent: 3.5,
      paymentTermsDays: 30,
      suggestedCreditLimit: 3000000,
    },
  },
};

export function normalizeLoyaltyPolicy(
  raw?: Partial<LoyaltyPolicyConfig> | null
): LoyaltyPolicyConfig {
  if (!raw || typeof raw !== 'object') {
    return DEFAULT_LOYALTY_POLICY;
  }

  const mergeTier = (id: LoyaltyTierId): LoyaltyTierRule => {
    const def = DEFAULT_LOYALTY_POLICY.tiers[id];
    const incoming = raw.tiers?.[id];
    if (!incoming) return def;
    return {
      id,
      label: (incoming.label || def.label).trim() || def.label,
      minSalesCount12m: Math.max(0, Math.round(Number(incoming.minSalesCount12m ?? def.minSalesCount12m) || 0)),
      minAnnualSpend: Math.max(0, Math.round(Number(incoming.minAnnualSpend ?? def.minAnnualSpend) || 0)),
      discountPercent: Math.min(50, Math.max(0, Number(incoming.discountPercent ?? def.discountPercent) || 0)),
      rfaPercent: Math.min(25, Math.max(0, Number(incoming.rfaPercent ?? def.rfaPercent) || 0)),
      paymentTermsDays: Math.min(180, Math.max(0, Math.round(Number(incoming.paymentTermsDays ?? def.paymentTermsDays) || 0))),
      suggestedCreditLimit: Math.max(0, Math.round(Number(incoming.suggestedCreditLimit ?? def.suggestedCreditLimit) || 0)),
    };
  };

  const creditLimitMode: 'OFF' | 'WARN' | 'BLOCK' =
    raw.creditLimitMode === 'OFF' ||
    raw.creditLimitMode === 'WARN' ||
    raw.creditLimitMode === 'BLOCK'
      ? raw.creditLimitMode
      : DEFAULT_LOYALTY_POLICY.creditLimitMode;

  return {
    enabled: raw.enabled !== undefined ? Boolean(raw.enabled) : DEFAULT_LOYALTY_POLICY.enabled,
    autoApplyDiscountInPos:
      raw.autoApplyDiscountInPos !== undefined
        ? Boolean(raw.autoApplyDiscountInPos)
        : DEFAULT_LOYALTY_POLICY.autoApplyDiscountInPos,
    creditLimitMode,
    cashPromptDiscountPercent: Math.min(
      20,
      Math.max(0, Number(raw.cashPromptDiscountPercent ?? DEFAULT_LOYALTY_POLICY.cashPromptDiscountPercent) || 0)
    ),
    pointsPerAmount: Math.max(
      1000,
      Math.round(Number(raw.pointsPerAmount ?? DEFAULT_LOYALTY_POLICY.pointsPerAmount) || DEFAULT_LOYALTY_POLICY.pointsPerAmount)
    ),
    inactiveAlertDays: Math.min(
      365,
      Math.max(7, Math.round(Number(raw.inactiveAlertDays ?? DEFAULT_LOYALTY_POLICY.inactiveAlertDays) || DEFAULT_LOYALTY_POLICY.inactiveAlertDays))
    ),
    quoteFollowUpDays: Math.min(
      60,
      Math.max(1, Math.round(Number(raw.quoteFollowUpDays ?? DEFAULT_LOYALTY_POLICY.quoteFollowUpDays) || DEFAULT_LOYALTY_POLICY.quoteFollowUpDays))
    ),
    returnPolicyDays: Math.min(
      90,
      Math.max(0, Math.round(Number(raw.returnPolicyDays ?? DEFAULT_LOYALTY_POLICY.returnPolicyDays) || DEFAULT_LOYALTY_POLICY.returnPolicyDays))
    ),
    tiers: {
      STANDARD: mergeTier('STANDARD'),
      SILVER: mergeTier('SILVER'),
      GOLD: mergeTier('GOLD'),
    },
    updatedAt: raw.updatedAt,
  };
}

export function getEffectiveLoyaltyPolicy(companyInfo?: CompanyInfo | null): LoyaltyPolicyConfig {
  return normalizeLoyaltyPolicy(companyInfo?.loyaltyPolicy);
}

export interface CustomerLoyaltyMetrics {
  customerId: string;
  tierId: LoyaltyTierId;
  tierLabel: string;
  isManualTier: boolean;
  /** Remise permanente effective en % (remise personnalisée client prioritaire si définie) */
  effectiveDiscountPercent: number;
  isCustomDiscount: boolean;
  /** Taux de ristourne RFA (%) */
  rfaPercent: number;
  /** Montant estimé de la ristourne annuelle RFA sur le CA 12 mois glissants (FCFA) */
  estimatedRfaAmount: number;
  /** Délai de paiement effectif en jours */
  paymentTermsDays: number;
  /** Nombre de ventes valides sur les 12 derniers mois */
  salesCount12m: number;
  /** CA net total sur les 12 derniers mois (toutes ventes confondues : comptant + crédit) */
  annualSpend12m: number;
  /** Nombre total de ventes valides depuis l'ouverture du compte */
  lifetimeSalesCount: number;
  /** CA net total cumulé */
  lifetimeSpend: number;
  /** Points fidélité cumulés */
  loyaltyPoints: number;
  /** Date ISO du dernier achat valide */
  lastSaleDate: string | null;
  /** Jours écoulés depuis le dernier achat */
  daysSinceLastSale: number | null;
  /** Vrai si le client régulier/pro est inactif depuis >= inactiveAlertDays et non relancé récemment */
  isInactiveAlert: boolean;
  /** Jours écoulés depuis la dernière relance */
  daysSinceLastFollowUp: number | null;
  /** Créance actuelle */
  creance: number;
  /** Plafond crédit configuré */
  creditLimit: number;
  /** Taux d'utilisation du plafond crédit en % (0 si plafond non défini) */
  creditUtilizationPercent: number;
  /** Dépassement du plafond crédit */
  isOverCreditLimit: boolean;
  /** Proche du plafond (>= 80% et <= 100%) */
  isNearCreditLimit: boolean;
  /** Progression vers le palier supérieur (null si déjà Or) */
  nextTierHint: {
    targetTierLabel: string;
    remainingSales: number;
    remainingSpend: number;
    progressPercent: number;
  } | null;
}

const MS_PER_DAY = 24 * 60 * 60 * 1000;

export function getTierVisualMeta(tierId: LoyaltyTierId): {
  shortLabel: string;
  textClass: string;
  subtleBgClass: string;
  borderClass: string;
} {
  switch (tierId) {
    case 'GOLD':
      return {
        shortLabel: 'Or',
        textClass: 'text-[#7A5C00]',
        subtleBgClass: 'bg-[#FFF9DF]',
        borderClass: 'border-[#E5C130]',
      };
    case 'SILVER':
      return {
        shortLabel: 'Argent',
        textClass: 'text-slate-700',
        subtleBgClass: 'bg-slate-100',
        borderClass: 'border-slate-300',
      };
    default:
      return {
        shortLabel: 'Standard',
        textClass: 'text-[#595959]',
        subtleBgClass: 'bg-[#F4F4F4]',
        borderClass: 'border-[#E0E0E0]',
      };
  }
}

export function computeCustomerLoyaltyMetrics(
  customer: Customer,
  sales: Sale[],
  payments: PaymentRecord[],
  policy: LoyaltyPolicyConfig,
  nowMs: number = Date.now()
): CustomerLoyaltyMetrics {
  const cutoff12m = nowMs - 365 * MS_PER_DAY;
  const validSales = (sales || []).filter(
    (s) =>
      s &&
      s.customerId === customer.id &&
      s.status !== 'CANCELLED' &&
      s.status !== 'REFUNDED'
  );

  let salesCount12m = 0;
  let annualSpend12m = 0;
  let lifetimeSalesCount = 0;
  let lifetimeSpend = 0;
  let lastSaleMs = 0;
  let lastSaleDate: string | null = null;

  for (const s of validSales) {
    const netAmt = getNetSaleAmount(s);
    const saleMs = new Date(s.date).getTime();
    lifetimeSalesCount += 1;
    lifetimeSpend += netAmt;
    if (!Number.isNaN(saleMs)) {
      if (saleMs >= cutoff12m) {
        salesCount12m += 1;
        annualSpend12m += netAmt;
      }
      if (saleMs > lastSaleMs) {
        lastSaleMs = saleMs;
        lastSaleDate = s.date;
      }
    }
  }

  // Détermination automatique du palier (critère fréquence OU volume annuel)
  const goldRule = policy.tiers.GOLD;
  const silverRule = policy.tiers.SILVER;

  const qualifiesGold =
    (goldRule.minSalesCount12m > 0 && salesCount12m >= goldRule.minSalesCount12m) ||
    (goldRule.minAnnualSpend > 0 && annualSpend12m >= goldRule.minAnnualSpend);

  const qualifiesSilver =
    (silverRule.minSalesCount12m > 0 && salesCount12m >= silverRule.minSalesCount12m) ||
    (silverRule.minAnnualSpend > 0 && annualSpend12m >= silverRule.minAnnualSpend);

  const autoTierId: LoyaltyTierId = qualifiesGold
    ? 'GOLD'
    : qualifiesSilver
    ? 'SILVER'
    : 'STANDARD';

  const isManualTier =
    customer.manualTier === 'STANDARD' ||
    customer.manualTier === 'SILVER' ||
    customer.manualTier === 'GOLD';

  const tierId: LoyaltyTierId = isManualTier
    ? (customer.manualTier as LoyaltyTierId)
    : autoTierId;

  const tierRule = policy.tiers[tierId];

  const isCustomDiscount =
    customer.customDiscountPercent !== undefined &&
    customer.customDiscountPercent !== null &&
    Number.isFinite(Number(customer.customDiscountPercent)) &&
    Number(customer.customDiscountPercent) >= 0;

  const effectiveDiscountPercent = policy.enabled
    ? isCustomDiscount
      ? Math.min(50, Math.max(0, Number(customer.customDiscountPercent)))
      : tierRule.discountPercent
    : 0;

  const rfaPercent = policy.enabled ? tierRule.rfaPercent : 0;
  const estimatedRfaAmount = Math.round((annualSpend12m * rfaPercent) / 100);

  const paymentTermsDays =
    customer.paymentTermsDays !== undefined && Number.isFinite(Number(customer.paymentTermsDays))
      ? Math.max(0, Math.round(Number(customer.paymentTermsDays)))
      : tierRule.paymentTermsDays;

  const loyaltyPoints =
    policy.pointsPerAmount > 0 ? Math.floor(lifetimeSpend / policy.pointsPerAmount) : 0;

  const daysSinceLastSale =
    lastSaleMs > 0 ? Math.max(0, Math.floor((nowMs - lastSaleMs) / MS_PER_DAY)) : null;

  const lastFollowUpMs = customer.lastFollowUpAt ? new Date(customer.lastFollowUpAt).getTime() : 0;
  const daysSinceLastFollowUp =
    lastFollowUpMs > 0 && !Number.isNaN(lastFollowUpMs)
      ? Math.max(0, Math.floor((nowMs - lastFollowUpMs) / MS_PER_DAY))
      : null;

  // Un client est signalé inactif s'il a déjà commandé au moins 2 fois (ou est Argent/Or),
  // n'a pas acheté depuis >= inactiveAlertDays, et n'a pas été relancé dans les 14 derniers jours
  const isRepeatCustomer =
    tierId === 'GOLD' || tierId === 'SILVER' || lifetimeSalesCount >= 2;
  const recentlyFollowedUp = daysSinceLastFollowUp !== null && daysSinceLastFollowUp < 14;
  const isInactiveAlert =
    policy.enabled &&
    isRepeatCustomer &&
    daysSinceLastSale !== null &&
    daysSinceLastSale >= policy.inactiveAlertDays &&
    !recentlyFollowedUp;

  const creditSummary = getCustomerCreditSummary(customer, sales, payments);
  const creance = creditSummary.creance;
  const creditLimit = Math.max(0, Number(customer.creditLimit) || 0);
  const creditUtilizationPercent =
    creditLimit > 0 ? Math.round((creance / creditLimit) * 100) : 0;
  const isOverCreditLimit = creditLimit > 0 && creance > creditLimit;
  const isNearCreditLimit = creditLimit > 0 && creance <= creditLimit && creditUtilizationPercent >= 80;

  let nextTierHint: CustomerLoyaltyMetrics['nextTierHint'] = null;
  if (tierId === 'STANDARD') {
    const remSales = Math.max(0, silverRule.minSalesCount12m - salesCount12m);
    const remSpend = Math.max(0, silverRule.minAnnualSpend - annualSpend12m);
    const salesRatio = silverRule.minSalesCount12m > 0 ? salesCount12m / silverRule.minSalesCount12m : 0;
    const spendRatio = silverRule.minAnnualSpend > 0 ? annualSpend12m / silverRule.minAnnualSpend : 0;
    nextTierHint = {
      targetTierLabel: silverRule.label,
      remainingSales: remSales,
      remainingSpend: remSpend,
      progressPercent: Math.min(99, Math.round(Math.max(salesRatio, spendRatio) * 100)),
    };
  } else if (tierId === 'SILVER') {
    const remSales = Math.max(0, goldRule.minSalesCount12m - salesCount12m);
    const remSpend = Math.max(0, goldRule.minAnnualSpend - annualSpend12m);
    const salesRatio = goldRule.minSalesCount12m > 0 ? salesCount12m / goldRule.minSalesCount12m : 0;
    const spendRatio = goldRule.minAnnualSpend > 0 ? annualSpend12m / goldRule.minAnnualSpend : 0;
    nextTierHint = {
      targetTierLabel: goldRule.label,
      remainingSales: remSales,
      remainingSpend: remSpend,
      progressPercent: Math.min(99, Math.round(Math.max(salesRatio, spendRatio) * 100)),
    };
  }

  return {
    customerId: customer.id,
    tierId,
    tierLabel: tierRule.label,
    isManualTier,
    effectiveDiscountPercent,
    isCustomDiscount,
    rfaPercent,
    estimatedRfaAmount,
    paymentTermsDays,
    salesCount12m,
    annualSpend12m,
    lifetimeSalesCount,
    lifetimeSpend,
    loyaltyPoints,
    lastSaleDate,
    daysSinceLastSale,
    isInactiveAlert,
    daysSinceLastFollowUp,
    creance,
    creditLimit,
    creditUtilizationPercent,
    isOverCreditLimit,
    isNearCreditLimit,
    nextTierHint,
  };
}

export function computeAllCustomersLoyalty(
  customers: Customer[],
  sales: Sale[],
  payments: PaymentRecord[],
  policy: LoyaltyPolicyConfig
): Map<string, CustomerLoyaltyMetrics> {
  const nowMs = Date.now();
  const map = new Map<string, CustomerLoyaltyMetrics>();
  (customers || []).forEach((c) => {
    map.set(c.id, computeCustomerLoyaltyMetrics(c, sales, payments, policy, nowMs));
  });
  return map;
}

export interface StaleQuoteAlert {
  quote: Quote;
  daysOld: number;
}

export function getStaleQuotesToFollowUp(
  quotes: Quote[],
  policy: LoyaltyPolicyConfig,
  nowMs: number = Date.now()
): StaleQuoteAlert[] {
  if (!policy.enabled) return [];
  const list: StaleQuoteAlert[] = [];
  for (const q of quotes || []) {
    if (!q || (q.status !== 'DRAFT' && q.status !== 'SENT')) continue;
    const qMs = new Date(q.date || q.createdAt).getTime();
    if (Number.isNaN(qMs)) continue;
    const daysOld = Math.max(0, Math.floor((nowMs - qMs) / MS_PER_DAY));
    if (daysOld >= policy.quoteFollowUpDays) {
      list.push({ quote: q, daysOld });
    }
  }
  return list.sort((a, b) => b.daysOld - a.daysOld);
}

export function buildFollowUpMessage(
  customer: Customer,
  metrics: CustomerLoyaltyMetrics,
  companyName: string
): string {
  const machinesText =
    customer.machines && customer.machines.length > 0
      ? ` pour vos engins (${customer.machines.slice(0, 3).map((m) => `${m.brand} ${m.model}`.trim()).join(', ')})`
      : '';
  const discountText =
    metrics.effectiveDiscountPercent > 0
      ? ` Votre avantage fidélité ${metrics.tierLabel} (-${metrics.effectiveDiscountPercent}%) est toujours actif.`
      : '';
  return `Bonjour ${customer.name}, toute l'équipe ${companyName || 'notre boutique'} espère que vos chantiers se déroulent bien ! N'hésitez pas si vous avez besoin de pièces de rechange ou de kits d'entretien${machinesText}.${discountText} Nous restons disponibles pour vous servir rapidement.`;
}
