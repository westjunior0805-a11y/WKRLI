import React, { useMemo, useState, useEffect } from 'react';
import { useStock } from '../../context/StockContext';
import { Customer, LoyaltyPolicyConfig, LoyaltyTierId } from '../../types';
import {
  buildFollowUpMessage,
  computeAllCustomersLoyalty,
  CustomerLoyaltyMetrics,
  DEFAULT_LOYALTY_POLICY,
  getStaleQuotesToFollowUp,
  getTierVisualMeta,
} from '../../utils/customerLoyalty';
import { exportToCSV, formatDate, formatFCFA } from '../../utils/formatters';
import { getCompanyDisplayName } from '../../utils/companyDisplay';
import { fuzzyFilter } from '../../utils/fuzzySearch';
import { SearchField } from '../common/SearchField';
import { NumericInput } from '../common/NumericInput';
import {
  Award,
  Check,
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  Phone,
  RotateCcw,
  Save,
  ShieldAlert,
  Sliders,
  Wrench,
} from 'lucide-react';

interface CustomerLoyaltyViewProps {
  onNavigateToCustomers?: () => void;
  onNavigateToQuotes?: () => void;
  onNotify?: (type: 'success' | 'error' | 'info', title: string, message?: string) => void;
}

type LoyaltySubTab = 'RELANCES' | 'CREDITS' | 'CLASSEMENT' | 'POLICY';

export const CustomerLoyaltyView: React.FC<CustomerLoyaltyViewProps> = ({
  onNavigateToQuotes,
  onNotify,
}) => {
  const {
    customers,
    sales,
    payments,
    quotes,
    companyInfo,
    loyaltyPolicy,
    updateLoyaltyPolicy,
    resetLoyaltyPolicy,
    updateCustomer,
    currentUser,
  } = useStock();

  const canEditPolicy = currentUser.role === 'ADMIN' || currentUser.role === 'RESPONSABLE';

  const [activeTab, setActiveTab] = useState<LoyaltySubTab>('RELANCES');
  const [searchQuery, setSearchQuery] = useState('');
  const [tierFilter, setTierFilter] = useState<'ALL' | LoyaltyTierId>('ALL');
  const [showAllCreditCustomers, setShowAllCreditCustomers] = useState(false);

  // Follow-up inline state
  const [copiedCustomerId, setCopiedCustomerId] = useState<string | null>(null);
  const [followUpModalCustomer, setFollowUpModalCustomer] = useState<Customer | null>(null);
  const [followUpNote, setFollowUpNote] = useState('');

  // Quick credit limit edit state
  const [editingLimitCustomerId, setEditingLimitCustomerId] = useState<string | null>(null);
  const [editingLimitValue, setEditingLimitValue] = useState<number>(0);

  // Policy draft form state
  const [policyDraft, setPolicyDraft] = useState<LoyaltyPolicyConfig>(loyaltyPolicy);
  const [policySavedBanner, setPolicySavedBanner] = useState(false);

  useEffect(() => {
    setPolicyDraft(loyaltyPolicy);
  }, [loyaltyPolicy]);

  // Compute loyalty metrics for every customer
  const loyaltyMap = useMemo(
    () => computeAllCustomersLoyalty(customers, sales, payments, loyaltyPolicy),
    [customers, sales, payments, loyaltyPolicy]
  );

  // Stale quotes to follow up
  const staleQuotes = useMemo(
    () => getStaleQuotesToFollowUp(quotes, loyaltyPolicy),
    [quotes, loyaltyPolicy]
  );

  // Aggregated metrics & action lists
  const overview = useMemo(() => {
    let goldCount = 0;
    let silverCount = 0;
    let standardCount = 0;
    let totalRfa = 0;
    let totalPoints = 0;
    let totalMachines = 0;

    const inactiveList: Array<{ customer: Customer; metrics: CustomerLoyaltyMetrics }> = [];
    const creditRiskList: Array<{ customer: Customer; metrics: CustomerLoyaltyMetrics }> = [];
    const allCreditLimitList: Array<{ customer: Customer; metrics: CustomerLoyaltyMetrics }> = [];

    customers.forEach((c) => {
      const m = loyaltyMap.get(c.id);
      if (!m) return;
      if (m.tierId === 'GOLD') goldCount += 1;
      else if (m.tierId === 'SILVER') silverCount += 1;
      else standardCount += 1;

      totalRfa += m.estimatedRfaAmount;
      totalPoints += m.loyaltyPoints;
      totalMachines += (c.machines || []).length;

      if (m.isInactiveAlert) {
        inactiveList.push({ customer: c, metrics: m });
      }
      if (m.creditLimit > 0) {
        allCreditLimitList.push({ customer: c, metrics: m });
        if (m.isOverCreditLimit || m.isNearCreditLimit) {
          creditRiskList.push({ customer: c, metrics: m });
        }
      }
    });

    inactiveList.sort((a, b) => {
      if (b.metrics.lifetimeSpend !== a.metrics.lifetimeSpend) {
        return b.metrics.lifetimeSpend - a.metrics.lifetimeSpend;
      }
      return (b.metrics.daysSinceLastSale || 0) - (a.metrics.daysSinceLastSale || 0);
    });

    creditRiskList.sort((a, b) => b.metrics.creditUtilizationPercent - a.metrics.creditUtilizationPercent);
    allCreditLimitList.sort((a, b) => b.metrics.creditUtilizationPercent - a.metrics.creditUtilizationPercent);

    return {
      goldCount,
      silverCount,
      standardCount,
      totalRfa,
      totalPoints,
      totalMachines,
      inactiveList,
      creditRiskList,
      allCreditLimitList,
    };
  }, [customers, loyaltyMap]);

  // Filtered ranking table
  const rankedCustomers = useMemo(() => {
    const base = customers
      .map((customer) => ({
        customer,
        metrics: loyaltyMap.get(customer.id)!,
      }))
      .filter((row) => {
        if (!row.metrics) return false;
        if (tierFilter !== 'ALL' && row.metrics.tierId !== tierFilter) return false;
        return true;
      });

    const matched = fuzzyFilter(base, searchQuery, (row) => [
      row.customer.code,
      row.customer.name,
      row.customer.phone,
      row.metrics.tierLabel,
      ...(row.customer.machines || []).map((m) => `${m.brand} ${m.model} ${m.serialNumber || ''}`),
    ]);

    return [...matched].sort((a, b) => {
      const tierWeight = (t: LoyaltyTierId) => (t === 'GOLD' ? 3 : t === 'SILVER' ? 2 : 1);
      const wDiff = tierWeight(b.metrics.tierId) - tierWeight(a.metrics.tierId);
      if (wDiff !== 0) return wDiff;
      if (b.metrics.annualSpend12m !== a.metrics.annualSpend12m) {
        return b.metrics.annualSpend12m - a.metrics.annualSpend12m;
      }
      return b.metrics.salesCount12m - a.metrics.salesCount12m;
    });
  }, [customers, loyaltyMap, tierFilter, searchQuery]);

  const handleCopyFollowUp = async (customer: Customer, metrics: CustomerLoyaltyMetrics) => {
    const msg = buildFollowUpMessage(
      customer,
      metrics,
      getCompanyDisplayName(companyInfo, 'customerMessages', 'notre boutique')
    );
    try {
      await navigator.clipboard.writeText(msg);
      setCopiedCustomerId(customer.id);
      setTimeout(() => {
        setCopiedCustomerId((prev) => (prev === customer.id ? null : prev));
      }, 2200);
      onNotify?.('info', 'Message copié', `Prêt à être collé sur WhatsApp ou SMS pour ${customer.name}.`);
    } catch {
      onNotify?.('info', 'Message prêt', msg);
    }
  };

  const handleConfirmFollowUp = (e: React.FormEvent) => {
    e.preventDefault();
    if (!followUpModalCustomer) return;
    updateCustomer(followUpModalCustomer.id, {
      lastFollowUpAt: new Date().toISOString(),
      lastFollowUpNote:
        followUpNote.trim() || `Relance commerciale / suivi entretien par ${currentUser.name}`,
    });
    onNotify?.(
      'success',
      'Relance enregistrée',
      `${followUpModalCustomer.name} a été marqué comme relancé aujourd'hui.`
    );
    setFollowUpModalCustomer(null);
    setFollowUpNote('');
  };

  const handleSaveCreditLimit = (customerId: string) => {
    updateCustomer(customerId, {
      creditLimit: Math.max(0, Math.round(Number(editingLimitValue) || 0)),
    });
    setEditingLimitCustomerId(null);
    onNotify?.('success', 'Plafond mis à jour', 'Le nouveau plafond de crédit est synchronisé.');
  };

  const handleExportLoyaltyCSV = () => {
    const headers = [
      'Code Client',
      'Client',
      'Téléphone',
      'Palier',
      'Mode Palier',
      'Ventes 12 mois',
      'CA Net 12 mois (FCFA)',
      'Remise Active (%)',
      'Taux RFA (%)',
      'RFA Estimée (FCFA)',
      'Points Fidélité',
      'Délai Paiement (j)',
      'Plafond Crédit (FCFA)',
      'Créance Actuelle (FCFA)',
      'Engins Enregistrés',
      'Dernier Achat',
    ];
    const rows = rankedCustomers.map(({ customer, metrics }) => [
      customer.code,
      customer.name,
      customer.phone || '',
      metrics.tierLabel,
      metrics.isManualTier ? 'Manuel' : 'Automatique',
      metrics.salesCount12m,
      metrics.annualSpend12m,
      metrics.effectiveDiscountPercent,
      metrics.rfaPercent,
      metrics.estimatedRfaAmount,
      metrics.loyaltyPoints,
      metrics.paymentTermsDays,
      metrics.creditLimit,
      metrics.creance,
      (customer.machines || []).map((m) => `${m.brand} ${m.model}`.trim()).join(' | '),
      metrics.lastSaleDate ? formatDate(metrics.lastSaleDate) : 'Aucun',
    ]);
    exportToCSV(`politique_fidelite_clients_${new Date().toISOString().slice(0, 10)}`, headers, rows);
  };

  const handleSavePolicy = (e: React.FormEvent) => {
    e.preventDefault();
    if (!canEditPolicy) return;
    updateLoyaltyPolicy(policyDraft);
    setPolicySavedBanner(true);
    setTimeout(() => setPolicySavedBanner(false), 3000);
    onNotify?.(
      'success',
      'Politique clientèle enregistrée',
      'Les paliers, remises et seuils de relance sont actifs sur tous vos appareils.'
    );
  };

  const handleResetPolicy = () => {
    if (!canEditPolicy) return;
    resetLoyaltyPolicy();
    setPolicyDraft(DEFAULT_LOYALTY_POLICY);
    onNotify?.('info', 'Valeurs par défaut restaurées', 'La politique clientèle standard a été rétablie.');
  };

  const updateTierDraftField = <K extends keyof LoyaltyPolicyConfig['tiers']['GOLD']>(
    tierId: LoyaltyTierId,
    field: K,
    value: LoyaltyPolicyConfig['tiers']['GOLD'][K]
  ) => {
    setPolicyDraft((prev) => ({
      ...prev,
      tiers: {
        ...prev.tiers,
        [tierId]: {
          ...prev.tiers[tierId],
          [field]: value,
        },
      },
    }));
  };

  const totalActionAlerts =
    overview.inactiveList.length + overview.creditRiskList.length + staleQuotes.length;
  const displayedCreditList = showAllCreditCustomers
    ? overview.allCreditLimitList
    : overview.creditRiskList;

  return (
    <div className="space-y-5">
      {/* Top KPI Strip (4 flat cards, single elevation, tabular figures) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="p-4 bg-white border border-[#E0E0E0]">
          <span className="text-[11px] font-semibold text-[#595959] block">
            Comptes Pro — {loyaltyPolicy.tiers.GOLD.label}
          </span>
          <div className="flex items-baseline gap-2 mt-1.5">
            <span className="text-2xl font-bold font-mono tabular-nums text-[#111111]">
              {overview.goldCount}
            </span>
            <span className="text-xs text-[#595959] font-mono tabular-nums">
              -{loyaltyPolicy.tiers.GOLD.discountPercent}% · RFA {loyaltyPolicy.tiers.GOLD.rfaPercent}%
            </span>
          </div>
        </div>

        <div className="p-4 bg-white border border-[#E0E0E0]">
          <span className="text-[11px] font-semibold text-[#595959] block">
            Clients Réguliers — {loyaltyPolicy.tiers.SILVER.label}
          </span>
          <div className="flex items-baseline gap-2 mt-1.5">
            <span className="text-2xl font-bold font-mono tabular-nums text-[#111111]">
              {overview.silverCount}
            </span>
            <span className="text-xs text-[#595959] font-mono tabular-nums">
              -{loyaltyPolicy.tiers.SILVER.discountPercent}% · RFA {loyaltyPolicy.tiers.SILVER.rfaPercent}%
            </span>
          </div>
        </div>

        <div className="p-4 bg-white border border-[#E0E0E0]">
          <span className="text-[11px] font-semibold text-[#595959] block">
            Actions de relance prioritaires
          </span>
          <div className="flex items-baseline gap-2 mt-1.5">
            <span
              className={`text-2xl font-bold font-mono tabular-nums ${
                totalActionAlerts > 0 ? 'text-[#7A5C00]' : 'text-emerald-700'
              }`}
            >
              {totalActionAlerts}
            </span>
            <span className="text-xs text-[#595959] truncate">
              {overview.inactiveList.length} inactifs · {overview.creditRiskList.length} plafonds ·{' '}
              {staleQuotes.length} devis
            </span>
          </div>
        </div>

        <div className="p-4 bg-white border border-[#E0E0E0]">
          <span className="text-[11px] font-semibold text-[#595959] block">
            Ristourne RFA estimée (12 mois)
          </span>
          <div className="flex items-baseline gap-2 mt-1.5">
            <span className="text-xl font-bold font-mono tabular-nums text-[#111111]">
              {formatFCFA(overview.totalRfa)}
            </span>
          </div>
          <span className="text-[11px] text-[#595959] block mt-0.5 font-mono tabular-nums">
            {overview.totalPoints.toLocaleString('fr-FR')} pts cumulés · {overview.totalMachines} engins
          </span>
        </div>
      </div>

      {/* Policy disabled banner */}
      {!loyaltyPolicy.enabled && (
        <div className="p-3.5 bg-[#FFF9DF] border border-[#E5C130] text-xs text-[#111111] flex items-center justify-between gap-3">
          <span>
            La politique clientèle est actuellement désactivée : aucune remise automatique ni alerte
            de relance n’est appliquée au comptoir.
          </span>
          {canEditPolicy && (
            <button
              type="button"
              onClick={() => updateLoyaltyPolicy({ enabled: true })}
              className="px-3 py-1.5 bg-[#111111] text-white font-semibold whitespace-nowrap shrink-0 cursor-pointer"
            >
              Activer la politique
            </button>
          )}
        </div>
      )}

      {/* Segmented Workspace Sub-Navigation */}
      <div className="bg-white border border-[#E0E0E0] p-2 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1">
          <button
            type="button"
            onClick={() => setActiveTab('RELANCES')}
            className={`px-3.5 py-2 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer inline-flex items-center gap-2 ${
              activeTab === 'RELANCES'
                ? 'bg-[#111111] text-white'
                : 'bg-transparent text-[#595959] hover:text-[#111111] hover:bg-[#F4F4F4]'
            }`}
          >
            <Phone className="w-3.5 h-3.5" />
            <span>Relances & Devis</span>
            <span className="font-mono tabular-nums text-[11px] opacity-80">
              ({overview.inactiveList.length + staleQuotes.length})
            </span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('CREDITS')}
            className={`px-3.5 py-2 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer inline-flex items-center gap-2 ${
              activeTab === 'CREDITS'
                ? 'bg-[#111111] text-white'
                : 'bg-transparent text-[#595959] hover:text-[#111111] hover:bg-[#F4F4F4]'
            }`}
          >
            <ShieldAlert className="w-3.5 h-3.5" />
            <span>Plafonds Crédit</span>
            <span className="font-mono tabular-nums text-[11px] opacity-80">
              ({overview.creditRiskList.length})
            </span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('CLASSEMENT')}
            className={`px-3.5 py-2 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer inline-flex items-center gap-2 ${
              activeTab === 'CLASSEMENT'
                ? 'bg-[#111111] text-white'
                : 'bg-transparent text-[#595959] hover:text-[#111111] hover:bg-[#F4F4F4]'
            }`}
          >
            <Award className="w-3.5 h-3.5" />
            <span>Classement & RFA</span>
            <span className="font-mono tabular-nums text-[11px] opacity-80">
              ({customers.length})
            </span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('POLICY')}
            className={`px-3.5 py-2 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer inline-flex items-center gap-2 ${
              activeTab === 'POLICY'
                ? 'bg-[#111111] text-white'
                : 'bg-transparent text-[#595959] hover:text-[#111111] hover:bg-[#F4F4F4]'
            }`}
          >
            <Sliders className="w-3.5 h-3.5" />
            <span>Règles de la Politique</span>
          </button>
        </div>

        <div className="text-[11px] text-[#595959] px-2 hidden xl:flex items-center gap-2 font-mono tabular-nums">
          <span>Inactivité ≥ {loyaltyPolicy.inactiveAlertDays} j</span>
          <span aria-hidden="true">·</span>
          <span>Relance devis ≥ {loyaltyPolicy.quoteFollowUpDays} j</span>
          <span aria-hidden="true">·</span>
          <span>Échange pièce {loyaltyPolicy.returnPolicyDays} j</span>
        </div>
      </div>

      {/* ================================================================= */}
      {/* TAB 1: RELANCES PROACTIVES (INACTIVE CLIENTS + STALE QUOTES)      */}
      {/* ================================================================= */}
      {activeTab === 'RELANCES' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          {/* Inactive Regular / Pro Clients */}
          <div className="lg:col-span-7 bg-white border border-[#E0E0E0]">
            <div className="px-5 py-4 border-b border-[#E0E0E0] flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-bold text-[#111111]">
                  Clients réguliers inactifs à relancer
                </h3>
                <p className="text-xs text-[#595959] mt-0.5">
                  Clients Argent, Or ou ayant déjà passé au moins 2 commandes sans achat depuis{' '}
                  <span className="font-mono font-semibold tabular-nums text-[#111111]">
                    {loyaltyPolicy.inactiveAlertDays} jours
                  </span>
                </p>
              </div>
              <span className="font-mono text-xs font-bold tabular-nums text-[#7A5C00]">
                {overview.inactiveList.length} à contacter
              </span>
            </div>

            {overview.inactiveList.length === 0 ? (
              <div className="p-10 text-center space-y-1.5">
                <CheckCircle2 className="w-7 h-7 text-emerald-600 mx-auto" />
                <p className="text-sm font-semibold text-[#111111]">
                  Aucun client régulier en risque de décrochage
                </p>
                <p className="text-xs text-[#595959] max-w-md mx-auto">
                  Tous vos clients fidèles ont commandé récemment ou ont déjà été relancés dans les
                  14 derniers jours.
                </p>
              </div>
            ) : (
              <div className="divide-y divide-[#EBEBEB]">
                {overview.inactiveList.map(({ customer, metrics }) => {
                  const tierMeta = getTierVisualMeta(metrics.tierId);
                  const isCopied = copiedCustomerId === customer.id;
                  return (
                    <div
                      key={customer.id}
                      className="p-4 hover:bg-[#FAFAFA] transition-colors flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                    >
                      <div className="min-w-0 space-y-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-mono text-xs font-bold text-[#7A5C00]">
                            {customer.code}
                          </span>
                          <span className="text-sm font-bold text-[#111111] truncate">
                            {customer.name}
                          </span>
                          <span className={`text-xs font-semibold ${tierMeta.textClass}`}>
                            · {tierMeta.shortLabel}
                            {metrics.effectiveDiscountPercent > 0
                              ? ` (-${metrics.effectiveDiscountPercent}%)`
                              : ''}
                          </span>
                        </div>

                        <div className="flex items-center flex-wrap gap-x-2 gap-y-0.5 text-xs text-[#595959] font-mono tabular-nums">
                          <span className="font-semibold text-rose-700">
                            {metrics.daysSinceLastSale} j sans achat
                          </span>
                          <span aria-hidden="true">·</span>
                          <span>
                            {metrics.lifetimeSalesCount} vente
                            {metrics.lifetimeSalesCount > 1 ? 's' : ''} ({formatFCFA(metrics.lifetimeSpend)})
                          </span>
                          {customer.phone && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span>{customer.phone}</span>
                            </>
                          )}
                        </div>

                        {customer.machines && customer.machines.length > 0 && (
                          <div className="text-[11px] text-[#595959] flex items-center gap-1.5">
                            <Wrench className="w-3 h-3 text-[#7A5C00] shrink-0" />
                            <span className="truncate">
                              Parc :{' '}
                              {customer.machines
                                .map((m) => `${m.brand} ${m.model}`.trim())
                                .join(' · ')}
                            </span>
                          </div>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => handleCopyFollowUp(customer, metrics)}
                          className="px-2.5 py-1.5 text-xs font-semibold text-[#111111] bg-white hover:bg-[#FFF9DF] border border-[#D4D4D4] inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                          title="Copier un message de relance personnalisé (WhatsApp / SMS)"
                        >
                          {isCopied ? (
                            <>
                              <Check className="w-3.5 h-3.5 text-emerald-700" />
                              <span>Copié</span>
                            </>
                          ) : (
                            <>
                              <Copy className="w-3.5 h-3.5 text-[#595959]" />
                              <span>Message</span>
                            </>
                          )}
                        </button>

                        {customer.phone && (
                          <a
                            href={`tel:${customer.phone.replace(/\s+/g, '')}`}
                            className="px-2.5 py-1.5 text-xs font-semibold text-[#111111] bg-white hover:bg-[#F4F4F4] border border-[#D4D4D4] inline-flex items-center gap-1.5 whitespace-nowrap"
                            title={`Appeler ${customer.phone}`}
                          >
                            <Phone className="w-3.5 h-3.5 text-[#595959]" />
                            <span>Appeler</span>
                          </a>
                        )}

                        <button
                          type="button"
                          onClick={() => {
                            setFollowUpModalCustomer(customer);
                            setFollowUpNote('');
                          }}
                          className="px-3 py-1.5 text-xs font-bold text-[#111111] bg-[#FFCD11] hover:bg-[#E5B700] inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span>Marquer relancé</span>
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Stale Quotes to Follow Up */}
          <div className="lg:col-span-5 bg-white border border-[#E0E0E0]">
            <div className="px-5 py-4 border-b border-[#E0E0E0] flex items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-bold text-[#111111]">Devis en attente à relancer</h3>
                <p className="text-xs text-[#595959] mt-0.5">
                  Proformas non converties depuis ≥{' '}
                  <span className="font-mono font-semibold tabular-nums text-[#111111]">
                    {loyaltyPolicy.quoteFollowUpDays} jours
                  </span>
                </p>
              </div>
              {onNavigateToQuotes && (
                <button
                  type="button"
                  onClick={onNavigateToQuotes}
                  className="text-xs font-semibold text-[#111111] hover:text-[#7A5C00] inline-flex items-center gap-1 whitespace-nowrap cursor-pointer"
                >
                  <span>Tous les devis</span>
                  <ExternalLink className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            {staleQuotes.length === 0 ? (
              <div className="p-8 text-center space-y-1">
                <p className="text-sm font-semibold text-[#111111]">Aucun devis en retard</p>
                <p className="text-xs text-[#595959]">
                  Tous vos devis en attente datent de moins de {loyaltyPolicy.quoteFollowUpDays} jours.
                </p>
              </div>
            ) : (
              <div className="divide-y divide-[#EBEBEB]">
                {staleQuotes.map(({ quote, daysOld }) => (
                  <div
                    key={quote.id}
                    className="p-4 flex items-center justify-between gap-3 hover:bg-[#FAFAFA]"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-xs font-bold text-[#111111]">
                          {quote.quoteNumber}
                        </span>
                        <span className="text-xs font-semibold text-[#7A5C00] font-mono tabular-nums">
                          · {daysOld} j
                        </span>
                      </div>
                      <div className="text-xs font-semibold text-[#111111] truncate mt-0.5">
                        {quote.customerName}
                      </div>
                      <div className="text-[11px] text-[#595959] font-mono tabular-nums">
                        {formatDate(quote.date)}
                        {quote.customerPhone ? ` · ${quote.customerPhone}` : ''}
                      </div>
                    </div>

                    <div className="text-right shrink-0">
                      <div className="font-mono text-xs font-bold tabular-nums text-[#111111]">
                        {formatFCFA(quote.totalAmount)}
                      </div>
                      <div className="text-[11px] text-[#595959]">
                        {quote.status === 'SENT' ? 'Envoyé' : 'Brouillon'}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* ================================================================= */}
      {/* TAB 2: CREDIT LIMIT GUARDRAILS & EXPOSURE                         */}
      {/* ================================================================= */}
      {activeTab === 'CREDITS' && (
        <div className="bg-white border border-[#E0E0E0]">
          <div className="px-5 py-4 border-b border-[#E0E0E0] flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-bold text-[#111111]">
                Surveillance des plafonds d’encours crédit
              </h3>
              <p className="text-xs text-[#595959] mt-0.5">
                Mode au comptoir :{' '}
                <strong className="text-[#111111]">
                  {loyaltyPolicy.creditLimitMode === 'BLOCK'
                    ? 'Blocage strict en cas de dépassement'
                    : loyaltyPolicy.creditLimitMode === 'WARN'
                    ? 'Alerte visuelle sans blocage'
                    : 'Désactivé'}
                </strong>
              </p>
            </div>

            <label className="inline-flex items-center gap-2 text-xs font-medium text-[#111111] cursor-pointer">
              <input
                type="checkbox"
                checked={showAllCreditCustomers}
                onChange={(e) => setShowAllCreditCustomers(e.target.checked)}
                className="accent-[#111111]"
              />
              <span>
                Afficher tous les comptes avec plafond ({overview.allCreditLimitList.length})
              </span>
            </label>
          </div>

          {displayedCreditList.length === 0 ? (
            <div className="p-10 text-center space-y-1.5">
              <CheckCircle2 className="w-7 h-7 text-emerald-600 mx-auto" />
              <p className="text-sm font-semibold text-[#111111]">
                {showAllCreditCustomers
                  ? 'Aucun client n’a encore de plafond de crédit configuré'
                  : 'Aucun dépassement ni tension sur les plafonds de crédit'}
              </p>
              <p className="text-xs text-[#595959]">
                Tous les encours clients restent sous le seuil d’alerte de 80 % de leur plafond.
              </p>
            </div>
          ) : (
            <div className="divide-y divide-[#EBEBEB]">
              {displayedCreditList.map(({ customer, metrics }) => {
                const isEditing = editingLimitCustomerId === customer.id;
                const barWidth = Math.min(100, metrics.creditUtilizationPercent);
                const statusText = metrics.isOverCreditLimit
                  ? `Dépassé · ${metrics.creditUtilizationPercent}%`
                  : metrics.isNearCreditLimit
                  ? `Attention · ${metrics.creditUtilizationPercent}%`
                  : `Maîtrisé · ${metrics.creditUtilizationPercent}%`;
                const barColor = metrics.isOverCreditLimit
                  ? 'bg-rose-600'
                  : metrics.isNearCreditLimit
                  ? 'bg-amber-500'
                  : 'bg-emerald-600';
                const statusColor = metrics.isOverCreditLimit
                  ? 'text-rose-700'
                  : metrics.isNearCreditLimit
                  ? 'text-[#7A5C00]'
                  : 'text-emerald-700';

                return (
                  <div
                    key={customer.id}
                    className="p-4 flex flex-col md:flex-row md:items-center justify-between gap-4 hover:bg-[#FAFAFA]"
                  >
                    <div className="min-w-0 flex-1 space-y-1.5">
                      <div className="flex items-center flex-wrap gap-2">
                        <span className="font-mono text-xs font-bold text-[#7A5C00]">
                          {customer.code}
                        </span>
                        <span className="text-sm font-bold text-[#111111] truncate">
                          {customer.name}
                        </span>
                        <span className="text-xs text-[#595959]">
                          · {metrics.tierLabel} · Échéance{' '}
                          {metrics.paymentTermsDays > 0
                            ? `${metrics.paymentTermsDays} j`
                            : 'Comptant'}
                        </span>
                      </div>

                      <div className="max-w-lg space-y-1">
                        <div className="flex items-center justify-between text-xs font-mono tabular-nums">
                          <span>
                            Encours : <strong>{formatFCFA(metrics.creance)}</strong> / Plafond :{' '}
                            <strong>{formatFCFA(metrics.creditLimit)}</strong>
                          </span>
                          <span className={`font-bold ${statusColor}`}>{statusText}</span>
                        </div>
                        <div className="w-full h-1.5 bg-[#EAEAEA] overflow-hidden">
                          <div
                            className={`h-full transition-all ${barColor}`}
                            style={{ width: `${barWidth}%` }}
                          />
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      {isEditing ? (
                        <div className="flex items-center gap-1.5">
                          <NumericInput
                            min={0}
                            step={50000}
                            value={editingLimitValue}
                            onChange={setEditingLimitValue}
                            className="w-32 px-2.5 py-1.5 text-xs font-mono bg-white border border-[#111111] focus:outline-none"
                          />
                          <button
                            type="button"
                            onClick={() => handleSaveCreditLimit(customer.id)}
                            className="px-3 py-1.5 text-xs font-bold bg-[#FFCD11] text-[#111111] hover:bg-[#E5B700] cursor-pointer whitespace-nowrap"
                          >
                            Valider
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingLimitCustomerId(null)}
                            className="px-2.5 py-1.5 text-xs text-[#595959] border border-[#D4D4D4] hover:text-[#111111] cursor-pointer"
                          >
                            Annuler
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => {
                            setEditingLimitCustomerId(customer.id);
                            setEditingLimitValue(metrics.creditLimit);
                          }}
                          className="px-3 py-1.5 text-xs font-semibold text-[#111111] bg-white hover:bg-[#F4F4F4] border border-[#D4D4D4] whitespace-nowrap cursor-pointer"
                        >
                          Modifier plafond
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* ================================================================= */}
      {/* TAB 3: LOYALTY RANKING & RFA TABLE                                */}
      {/* ================================================================= */}
      {activeTab === 'CLASSEMENT' && (
        <div className="space-y-3">
          <div className="bg-white border border-[#E0E0E0] p-4 flex flex-col lg:flex-row items-stretch lg:items-center justify-between gap-3">
            <SearchField
              value={searchQuery}
              onChange={setSearchQuery}
              className="flex-1"
              placeholder="Rechercher un client, un code ou un engin (ex: 320D, 966H)..."
            />

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <div className="flex items-center bg-[#F4F4F4] p-0.5 border border-[#E0E0E0] text-xs">
                {(
                  [
                    { id: 'ALL', label: 'Tous' },
                    { id: 'GOLD', label: 'Or' },
                    { id: 'SILVER', label: 'Argent' },
                    { id: 'STANDARD', label: 'Standard' },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setTierFilter(opt.id)}
                    className={`px-3 py-1.5 font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                      tierFilter === opt.id
                        ? 'bg-white text-[#111111] shadow-2xs'
                        : 'text-[#595959] hover:text-[#111111]'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>

              <button
                type="button"
                onClick={handleExportLoyaltyCSV}
                className="px-3.5 py-2 text-xs font-semibold text-[#111111] bg-white hover:bg-[#F8F7F4] border border-[#D4D4D4] inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Export Fidélité CSV</span>
              </button>
            </div>
          </div>

          <div className="bg-white border border-[#E0E0E0] overflow-hidden">
            {rankedCustomers.length === 0 ? (
              <div className="p-10 text-center text-xs text-[#595959]">
                Aucun client ne correspond à ce filtre.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-[#F8F7F4] border-b border-[#E0E0E0] text-[#595959] font-semibold">
                    <tr>
                      <th className="py-3 px-3.5">Client</th>
                      <th className="py-3 px-3">Palier</th>
                      <th className="py-3 px-3 text-right">Ventes 12m</th>
                      <th className="py-3 px-3 text-right">CA Net 12m</th>
                      <th className="py-3 px-3 text-right">Remise</th>
                      <th className="py-3 px-3 text-right">RFA estimée</th>
                      <th className="py-3 px-3 text-right">Points</th>
                      <th className="py-3 px-3">Parc engins</th>
                      <th className="py-3 px-3.5 text-right">Dernier achat</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#EBEBEB]">
                    {rankedCustomers.map(({ customer, metrics }) => {
                      const tierMeta = getTierVisualMeta(metrics.tierId);
                      return (
                        <tr key={customer.id} className="hover:bg-[#FAFAFA]">
                          <td className="py-2.5 px-3.5">
                            <div className="font-semibold text-[#111111]">{customer.name}</div>
                            <div className="text-[11px] font-mono text-[#595959]">
                              {customer.code}
                              {customer.phone ? ` · ${customer.phone}` : ''}
                            </div>
                          </td>
                          <td className="py-2.5 px-3">
                            <div className={`font-bold ${tierMeta.textClass}`}>
                              {tierMeta.shortLabel}
                              {metrics.isManualTier && (
                                <span className="text-[10px] font-normal text-[#595959] ml-1">
                                  (Forcé)
                                </span>
                              )}
                            </div>
                            <div className="text-[10px] text-[#595959] font-mono">
                              {metrics.paymentTermsDays > 0
                                ? `Crédit ${metrics.paymentTermsDays} j`
                                : 'Comptant'}
                            </div>
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono font-semibold tabular-nums text-[#111111]">
                            {metrics.salesCount12m}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono font-semibold tabular-nums text-[#111111]">
                            {formatFCFA(metrics.annualSpend12m)}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                            {metrics.effectiveDiscountPercent > 0 ? (
                              <span className="font-bold text-emerald-700">
                                -{metrics.effectiveDiscountPercent}%
                              </span>
                            ) : (
                              <span className="text-[#595959]">0%</span>
                            )}
                            {metrics.isCustomDiscount && (
                              <span className="block text-[10px] text-[#595959]">Négociée</span>
                            )}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono font-semibold tabular-nums text-[#7A5C00]">
                            {metrics.estimatedRfaAmount > 0
                              ? formatFCFA(metrics.estimatedRfaAmount)
                              : '—'}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[#111111]">
                            {metrics.loyaltyPoints.toLocaleString('fr-FR')}
                          </td>
                          <td className="py-2.5 px-3 max-w-[180px]">
                            {customer.machines && customer.machines.length > 0 ? (
                              <div
                                className="text-[11px] text-[#111111] truncate"
                                title={customer.machines
                                  .map((m) => `${m.brand} ${m.model}`.trim())
                                  .join(', ')}
                              >
                                {customer.machines
                                  .slice(0, 2)
                                  .map((m) => `${m.brand} ${m.model}`.trim())
                                  .join(' · ')}
                                {customer.machines.length > 2
                                  ? ` +${customer.machines.length - 2}`
                                  : ''}
                              </div>
                            ) : (
                              <span className="text-[11px] text-[#595959]">—</span>
                            )}
                          </td>
                          <td className="py-2.5 px-3.5 text-right font-mono tabular-nums">
                            {metrics.lastSaleDate ? (
                              <div>
                                <div className="text-[#111111]">
                                  {formatDate(metrics.lastSaleDate)}
                                </div>
                                <div
                                  className={`text-[10px] ${
                                    metrics.isInactiveAlert
                                      ? 'text-rose-700 font-semibold'
                                      : 'text-[#595959]'
                                  }`}
                                >
                                  il y a {metrics.daysSinceLastSale} j
                                </div>
                              </div>
                            ) : (
                              <span className="text-[#595959]">Aucun</span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ================================================================= */}
      {/* TAB 4: POLICY CONFIGURATION (FIRESTORE REAL-TIME SYNC)            */}
      {/* ================================================================= */}
      {activeTab === 'POLICY' && (
        <form onSubmit={handleSavePolicy} className="bg-white border border-[#E0E0E0] divide-y divide-[#E0E0E0]">
          <div className="p-5 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-bold text-[#111111]">
                Paramètres de la politique clientèle
              </h3>
              <p className="text-xs text-[#595959] mt-0.5">
                Règles globales synchronisées en temps réel sur tous les postes de vente.
              </p>
            </div>
            {!canEditPolicy && (
              <span className="text-xs text-[#7A5C00] font-semibold">
                Lecture seule — Modification réservée aux Administrateurs et Responsables
              </span>
            )}
          </div>

          {policySavedBanner && (
            <div className="px-5 py-3 bg-emerald-50 text-emerald-800 text-xs font-semibold flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>Politique clientèle mise à jour et synchronisée.</span>
            </div>
          )}

          {/* Section 1: POS Automation & Credit Controls */}
          <div className="p-5 space-y-4">
            <h4 className="text-xs font-bold text-[#111111]">
              01. Automatisation au comptoir et maîtrise du crédit
            </h4>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
              <label className="flex items-start gap-2.5 cursor-pointer">
                <input
                  type="checkbox"
                  disabled={!canEditPolicy}
                  checked={policyDraft.enabled}
                  onChange={(e) =>
                    setPolicyDraft((prev) => ({ ...prev, enabled: e.target.checked }))
                  }
                  className="mt-0.5 accent-[#111111]"
                />
                <span>
                  <strong className="block text-[#111111]">Politique clientèle active</strong>
                  <span className="text-[#595959]">
                    Calcule les paliers, remises, RFA et alertes de relance.
                  </span>
                </span>
              </label>

              <label className="flex items-start gap-2.5 cursor-pointer">
                <input
                  type="checkbox"
                  disabled={!canEditPolicy}
                  checked={policyDraft.autoApplyDiscountInPos}
                  onChange={(e) =>
                    setPolicyDraft((prev) => ({
                      ...prev,
                      autoApplyDiscountInPos: e.target.checked,
                    }))
                  }
                  className="mt-0.5 accent-[#111111]"
                />
                <span>
                  <strong className="block text-[#111111]">
                    Remise automatique en Nouvelle Vente
                  </strong>
                  <span className="text-[#595959]">
                    Pré-remplit la remise globale dès qu’un client en compte est sélectionné.
                  </span>
                </span>
              </label>

              <div>
                <label className="block font-semibold text-[#111111] mb-1">
                  Contrôle du plafond de crédit en vente
                </label>
                <select
                  disabled={!canEditPolicy}
                  value={policyDraft.creditLimitMode}
                  onChange={(e) =>
                    setPolicyDraft((prev) => ({
                      ...prev,
                      creditLimitMode: e.target.value as 'OFF' | 'WARN' | 'BLOCK',
                    }))
                  }
                  className="w-full px-3 py-2 bg-[#FAFAFA] border border-[#D4D4D4] text-xs font-medium text-[#111111] focus:outline-none focus:border-[#111111]"
                >
                  <option value="WARN">Alerte visuelle si plafond dépassé</option>
                  <option value="BLOCK">Bloquer les nouvelles ventes à crédit hors plafond</option>
                  <option value="OFF">Désactivé</option>
                </select>
              </div>
            </div>
          </div>

          {/* Section 2: Tiers Matrix */}
          <div className="p-5 space-y-4">
            <div>
              <h4 className="text-xs font-bold text-[#111111]">
                02. Seuils et avantages par palier (12 mois glissants)
              </h4>
              <p className="text-xs text-[#595959] mt-0.5">
                Un client accède au palier dès qu’il atteint le nombre minimum de ventes OU le CA
                annuel défini.
              </p>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs border border-[#E0E0E0]">
                <thead className="bg-[#F8F7F4] border-b border-[#E0E0E0] text-[#595959] font-semibold">
                  <tr>
                    <th className="py-2.5 px-3">Palier</th>
                    <th className="py-2.5 px-3">Libellé affiché</th>
                    <th className="py-2.5 px-3 text-right">Min. ventes / 12m</th>
                    <th className="py-2.5 px-3 text-right">OU CA min. 12m (FCFA)</th>
                    <th className="py-2.5 px-3 text-right">Remise (%)</th>
                    <th className="py-2.5 px-3 text-right">RFA (%)</th>
                    <th className="py-2.5 px-3 text-right">Délai (j)</th>
                    <th className="py-2.5 px-3 text-right">Plafond conseillé</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EBEBEB]">
                  {(['STANDARD', 'SILVER', 'GOLD'] as LoyaltyTierId[]).map((tid) => {
                    const rule = policyDraft.tiers[tid];
                    const isBase = tid === 'STANDARD';
                    return (
                      <tr key={tid}>
                        <td className="py-2.5 px-3 font-mono font-bold text-[#111111]">{tid}</td>
                        <td className="py-2.5 px-3">
                          <input
                            type="text"
                            disabled={!canEditPolicy}
                            value={rule.label}
                            onChange={(e) => updateTierDraftField(tid, 'label', e.target.value)}
                            className="w-36 px-2 py-1.5 bg-[#FAFAFA] border border-[#D4D4D4] text-xs font-medium text-[#111111] focus:outline-none focus:border-[#111111]"
                          />
                        </td>
                        <td className="py-2.5 px-3 text-right">
                          <NumericInput
                            disabled={!canEditPolicy || isBase}
                            min={0}
                            value={rule.minSalesCount12m}
                            onChange={(v) => updateTierDraftField(tid, 'minSalesCount12m', v)}
                            className="w-20 px-2 py-1.5 text-right font-mono bg-[#FAFAFA] border border-[#D4D4D4] text-xs"
                          />
                        </td>
                        <td className="py-2.5 px-3 text-right">
                          <NumericInput
                            disabled={!canEditPolicy || isBase}
                            min={0}
                            step={100000}
                            value={rule.minAnnualSpend}
                            onChange={(v) => updateTierDraftField(tid, 'minAnnualSpend', v)}
                            className="w-32 px-2 py-1.5 text-right font-mono bg-[#FAFAFA] border border-[#D4D4D4] text-xs"
                          />
                        </td>
                        <td className="py-2.5 px-3 text-right">
                          <NumericInput
                            disabled={!canEditPolicy}
                            min={0}
                            max={50}
                            step={0.5}
                            value={rule.discountPercent}
                            onChange={(v) => updateTierDraftField(tid, 'discountPercent', v)}
                            className="w-20 px-2 py-1.5 text-right font-mono bg-[#FAFAFA] border border-[#D4D4D4] text-xs"
                          />
                        </td>
                        <td className="py-2.5 px-3 text-right">
                          <NumericInput
                            disabled={!canEditPolicy}
                            min={0}
                            max={25}
                            step={0.5}
                            value={rule.rfaPercent}
                            onChange={(v) => updateTierDraftField(tid, 'rfaPercent', v)}
                            className="w-20 px-2 py-1.5 text-right font-mono bg-[#FAFAFA] border border-[#D4D4D4] text-xs"
                          />
                        </td>
                        <td className="py-2.5 px-3 text-right">
                          <NumericInput
                            disabled={!canEditPolicy}
                            min={0}
                            max={180}
                            value={rule.paymentTermsDays}
                            onChange={(v) => updateTierDraftField(tid, 'paymentTermsDays', v)}
                            className="w-20 px-2 py-1.5 text-right font-mono bg-[#FAFAFA] border border-[#D4D4D4] text-xs"
                          />
                        </td>
                        <td className="py-2.5 px-3 text-right">
                          <NumericInput
                            disabled={!canEditPolicy}
                            min={0}
                            step={100000}
                            value={rule.suggestedCreditLimit}
                            onChange={(v) => updateTierDraftField(tid, 'suggestedCreditLimit', v)}
                            className="w-32 px-2 py-1.5 text-right font-mono bg-[#FAFAFA] border border-[#D4D4D4] text-xs"
                          />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {/* Section 3: Points, Follow-ups & Return Policy */}
          <div className="p-5 space-y-4">
            <h4 className="text-xs font-bold text-[#111111]">
              03. Points fidélité, relances et conditions d’échange
            </h4>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4 text-xs">
              <div>
                <label className="block font-semibold text-[#595959] mb-1">
                  1 point fidélité par (FCFA)
                </label>
                <NumericInput
                  disabled={!canEditPolicy}
                  min={1000}
                  step={1000}
                  value={policyDraft.pointsPerAmount}
                  onChange={(v) => setPolicyDraft((prev) => ({ ...prev, pointsPerAmount: v }))}
                  className="w-full px-3 py-2 font-mono bg-[#FAFAFA] border border-[#D4D4D4]"
                />
              </div>

              <div>
                <label className="block font-semibold text-[#595959] mb-1">
                  Escompte comptant (%)
                </label>
                <NumericInput
                  disabled={!canEditPolicy}
                  min={0}
                  max={20}
                  step={0.5}
                  value={policyDraft.cashPromptDiscountPercent}
                  onChange={(v) =>
                    setPolicyDraft((prev) => ({ ...prev, cashPromptDiscountPercent: v }))
                  }
                  className="w-full px-3 py-2 font-mono bg-[#FAFAFA] border border-[#D4D4D4]"
                />
              </div>

              <div>
                <label className="block font-semibold text-[#595959] mb-1">
                  Alerte inactivité (jours)
                </label>
                <NumericInput
                  disabled={!canEditPolicy}
                  min={7}
                  max={365}
                  value={policyDraft.inactiveAlertDays}
                  onChange={(v) => setPolicyDraft((prev) => ({ ...prev, inactiveAlertDays: v }))}
                  className="w-full px-3 py-2 font-mono bg-[#FAFAFA] border border-[#D4D4D4]"
                />
              </div>

              <div>
                <label className="block font-semibold text-[#595959] mb-1">
                  Relance devis après (jours)
                </label>
                <NumericInput
                  disabled={!canEditPolicy}
                  min={1}
                  max={60}
                  value={policyDraft.quoteFollowUpDays}
                  onChange={(v) => setPolicyDraft((prev) => ({ ...prev, quoteFollowUpDays: v }))}
                  className="w-full px-3 py-2 font-mono bg-[#FAFAFA] border border-[#D4D4D4]"
                />
              </div>

              <div>
                <label className="block font-semibold text-[#595959] mb-1">
                  Délai échange pièce (jours)
                </label>
                <NumericInput
                  disabled={!canEditPolicy}
                  min={0}
                  max={90}
                  value={policyDraft.returnPolicyDays}
                  onChange={(v) => setPolicyDraft((prev) => ({ ...prev, returnPolicyDays: v }))}
                  className="w-full px-3 py-2 font-mono bg-[#FAFAFA] border border-[#D4D4D4]"
                />
              </div>
            </div>
          </div>

          {canEditPolicy && (
            <div className="p-5 flex flex-wrap items-center justify-between gap-3 bg-[#FAFAFA]">
              <button
                type="button"
                onClick={handleResetPolicy}
                className="px-3.5 py-2 text-xs font-semibold text-[#595959] hover:text-[#111111] bg-white border border-[#D4D4D4] inline-flex items-center gap-1.5 cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Valeurs recommandées</span>
              </button>

              <button
                type="submit"
                className="px-5 py-2 text-xs font-bold text-[#111111] bg-[#FFCD11] hover:bg-[#E5B700] inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Save className="w-3.5 h-3.5" />
                <span>Enregistrer la politique clientèle</span>
              </button>
            </div>
          )}
        </form>
      )}

      {/* Quick Follow-Up Confirmation Modal */}
      {followUpModalCustomer && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-xs">
          <div className="bg-white border border-[#E0E0E0] max-w-md w-full p-6 space-y-4 shadow-xl">
            <div>
              <h3 className="text-base font-bold text-[#111111]">Enregistrer la relance client</h3>
              <p className="text-xs text-[#595959] mt-0.5">
                {followUpModalCustomer.code} · <strong>{followUpModalCustomer.name}</strong>
              </p>
            </div>

            <form onSubmit={handleConfirmFollowUp} className="space-y-3 text-xs">
              <div>
                <label className="block font-semibold text-[#595959] mb-1">
                  Compte-rendu de l’échange (facultatif)
                </label>
                <textarea
                  rows={3}
                  value={followUpNote}
                  onChange={(e) => setFollowUpNote(e.target.value)}
                  placeholder="Ex: Appel téléphonique — prévoit une commande de filtres CAT 320D la semaine prochaine..."
                  className="w-full px-3 py-2 bg-[#FAFAFA] border border-[#D4D4D4] text-[#111111] focus:outline-none focus:border-[#111111]"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setFollowUpModalCustomer(null)}
                  className="px-4 py-2 border border-[#D4D4D4] text-[#111111] font-medium hover:bg-[#F4F4F4] cursor-pointer"
                >
                  Annuler
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 bg-[#FFCD11] hover:bg-[#E5B700] text-[#111111] font-bold cursor-pointer"
                >
                  Confirmer la relance
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
