import React, { useMemo, useState } from 'react';
import {
  ShieldCheck,
  ShieldAlert,
  AlertTriangle,
  X,
  RefreshCw,
  Wrench,
  CheckCircle2,
  Snowflake,
  ArrowRight,
} from 'lucide-react';
import { useStock } from '../../context/StockContext';
import { StockIntegrityIssue } from '../../utils/stockIntegrity';
import { formatDate } from '../../utils/formatters';

interface StockIntegrityModalProps {
  onClose: () => void;
  onInspectArticle?: (articleId: string) => void;
}

export const StockIntegrityModal: React.FC<StockIntegrityModalProps> = ({
  onClose,
  onInspectArticle,
}) => {
  const {
    runStockIntegrityAudit,
    repairStructuralStockIntegrity,
    applyStockAuditCorrections,
    anchorLedgerToCurrentStock,
    toggleStockFreeze,
    currentPermissions,
  } = useStock();

  const [refreshTick, setRefreshTick] = useState(0);
  const [filterMode, setFilterMode] = useState<'ALL' | 'STRUCTURAL' | 'LEDGER'>('ALL');
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const report = useMemo(() => {
    void refreshTick;
    return runStockIntegrityAudit();
  }, [runStockIntegrityAudit, refreshTick]);

  const filteredIssues = useMemo(() => {
    if (filterMode === 'STRUCTURAL') {
      return report.issues.filter((i) => i.type !== 'LEDGER_DRIFT');
    }
    if (filterMode === 'LEDGER') {
      return report.issues.filter((i) => i.type === 'LEDGER_DRIFT');
    }
    return report.issues;
  }, [report.issues, filterMode]);

  const handleRepairAllStructural = () => {
    const res = repairStructuralStockIntegrity();
    setRefreshTick((t) => t + 1);
    if (res.fixedCount === 0 && res.removedOrphans === 0) {
      setFeedback({ type: 'success', text: 'Aucune anomalie structurelle à corriger.' });
    } else {
      setFeedback({
        type: 'success',
        text: `Structure réparée et synchronisée (${res.fixedCount} fiche(s) réconciliée(s), ${res.removedOrphans} orphelin(s) nettoyé(s)).`,
      });
    }
  };

  const handleRealignSingleDrift = (issue: StockIntegrityIssue) => {
    const res = applyStockAuditCorrections([
      {
        articleId: issue.articleId,
        warehouseId: issue.warehouseId,
        targetQty: issue.expectedQty,
        scope: issue.scope || 'WAREHOUSE',
        reason: `Réalignement intégrité (${issue.lastMovementRef || 'Journal'}) : ${issue.currentQty} ➔ ${issue.expectedQty}`,
      },
    ]);
    setRefreshTick((t) => t + 1);
    if (res.success) {
      setFeedback({
        type: 'success',
        text: `${issue.articleRef} (${issue.warehouseName}) réaligné sur ${issue.expectedQty} avec mouvement d'ajustement tracé.`,
      });
    } else {
      setFeedback({ type: 'error', text: res.error || 'Échec du réalignement.' });
    }
  };

  const handleConfirmSingleCurrentStock = (issue: StockIntegrityIssue) => {
    const res = anchorLedgerToCurrentStock([
      {
        articleId: issue.articleId,
        warehouseId: issue.warehouseId,
        note: `Validation stock réel (${issue.warehouseName}) : ${issue.currentQty} conservé (ancien solde journal : ${issue.expectedQty})`,
      },
    ]);
    setRefreshTick((t) => t + 1);
    if (res.success) {
      setFeedback({
        type: 'success',
        text: `${issue.articleRef} (${issue.warehouseName}) : stock actuel (${issue.currentQty}) confirmé comme référence dans le journal.`,
      });
    } else {
      setFeedback({ type: 'error', text: res.error || 'Échec de la confirmation.' });
    }
  };

  const handleConfirmAllLedgerDrifts = () => {
    const ledgerIssues = report.issues.filter((i) => i.type === 'LEDGER_DRIFT');
    if (ledgerIssues.length === 0) return;
    const res = anchorLedgerToCurrentStock(
      ledgerIssues.map((i) => ({
        articleId: i.articleId,
        warehouseId: i.warehouseId,
        note: `Point de départ fiable (${i.warehouseName}) : stock actuel ${i.currentQty} confirmé`,
      }))
    );
    setRefreshTick((t) => t + 1);
    if (res.success) {
      setFeedback({
        type: 'success',
        text: `${res.anchoredCount} fiche(s) ancrée(s) sur le stock actuel comme référence de départ fiable.`,
      });
    } else {
      setFeedback({ type: 'error', text: res.error || 'Échec de la validation groupée.' });
    }
  };

  const isHealthy = report.issues.length === 0 && !report.isStockFrozen;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-[1px]">
      <div className="flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-xl border border-[#E5E7EB] bg-white shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-[#E5E7EB] px-6 py-4">
          <div className="flex items-center gap-3">
            <div
              className={`flex h-9 w-9 items-center justify-center rounded-lg ${
                isHealthy
                  ? 'bg-emerald-50 text-emerald-700'
                  : report.criticalCount > 0
                  ? 'bg-red-50 text-red-700'
                  : 'bg-amber-50 text-amber-700'
              }`}
            >
              {isHealthy ? <ShieldCheck className="h-5 w-5" /> : <ShieldAlert className="h-5 w-5" />}
            </div>
            <div>
              <h2 className="text-base font-bold text-[#111111]">Contrôle d’Intégrité du Stock</h2>
              <p className="text-xs text-[#6B7280]">
                Vérification en temps réel des totaux, emplacements Sachet/Paquet, marques et journal des mouvements
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setFeedback(null);
                setRefreshTick((t) => t + 1);
              }}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#E5E7EB] bg-white px-3 py-1.5 text-xs font-semibold text-[#374151] hover:bg-[#F9FAFB]"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Revérifier
            </button>
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg p-1.5 text-[#6B7280] hover:bg-[#F3F4F6] hover:text-[#111111]"
              aria-label="Fermer"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-6 py-5 space-y-5">
          {/* Frozen Stock Alert */}
          {report.isStockFrozen && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-sky-200 bg-sky-50 px-4 py-3">
              <div className="flex items-center gap-2.5 text-xs text-sky-900">
                <Snowflake className="h-4 w-4 shrink-0 text-sky-600" />
                <div>
                  <span className="font-bold">Mode Gel de Stock actuellement actif :</span> les ventes enregistrées en ce moment ne déduisent aucune quantité du stock.
                </div>
              </div>
              {currentPermissions.canManageStockMovements && (
                <button
                  type="button"
                  onClick={() => {
                    toggleStockFreeze();
                    setRefreshTick((t) => t + 1);
                  }}
                  className="rounded-md bg-sky-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-sky-800"
                >
                  Désactiver le gel
                </button>
              )}
            </div>
          )}

          {/* Feedback banner */}
          {feedback && (
            <div
              className={`flex items-center justify-between rounded-lg border px-4 py-2.5 text-xs font-medium ${
                feedback.type === 'success'
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                  : 'border-red-200 bg-red-50 text-red-800'
              }`}
            >
              <span>{feedback.text}</span>
              <button
                type="button"
                onClick={() => setFeedback(null)}
                className="ml-3 opacity-70 hover:opacity-100"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

          {/* KPI Summary Strip */}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div className="rounded-lg border border-[#E5E7EB] bg-[#F9FAFB] p-3.5">
              <div className="text-[11px] font-semibold uppercase tracking-wide text-[#6B7280]">
                Fiches vérifiées
              </div>
              <div className="mt-1 text-xl font-bold tabular-nums text-[#111111]">
                {report.totalRecordsScanned}
              </div>
            </div>
            <div className="rounded-lg border border-[#E5E7EB] bg-[#F9FAFB] p-3.5">
              <div className="text-[11px] font-semibold uppercase tracking-wide text-[#6B7280]">
                Écarts structure
              </div>
              <div
                className={`mt-1 text-xl font-bold tabular-nums ${
                  report.structuralIssuesCount > 0 ? 'text-red-600' : 'text-emerald-600'
                }`}
              >
                {report.structuralIssuesCount}
              </div>
            </div>
            <div className="rounded-lg border border-[#E5E7EB] bg-[#F9FAFB] p-3.5">
              <div className="text-[11px] font-semibold uppercase tracking-wide text-[#6B7280]">
                Dérives journal
              </div>
              <div
                className={`mt-1 text-xl font-bold tabular-nums ${
                  report.ledgerDriftCount > 0 ? 'text-amber-600' : 'text-emerald-600'
                }`}
              >
                {report.ledgerDriftCount}
              </div>
            </div>
            <div className="rounded-lg border border-[#E5E7EB] bg-[#F9FAFB] p-3.5">
              <div className="text-[11px] font-semibold uppercase tracking-wide text-[#6B7280]">
                Ventes gelées (30j)
              </div>
              <div className="mt-1 text-xl font-bold tabular-nums text-[#111111]">
                {report.recentFrozenSalesCount}
              </div>
            </div>
          </div>

          {/* Filter & Bulk Structural Repair Bar */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E5E7EB] pb-3">
            <div className="flex items-center gap-1.5">
              {(
                [
                  { id: 'ALL', label: `Toutes (${report.issues.length})` },
                  { id: 'STRUCTURAL', label: `Structure (${report.structuralIssuesCount})` },
                  { id: 'LEDGER', label: `Journal vs Stock (${report.ledgerDriftCount})` },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setFilterMode(tab.id)}
                  className={`rounded-md px-3 py-1.5 text-xs font-semibold transition-colors ${
                    filterMode === tab.id
                      ? 'bg-[#111111] text-white'
                      : 'bg-[#F3F4F6] text-[#374151] hover:bg-[#E5E7EB]'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {report.structuralIssuesCount > 0 && currentPermissions.canManageStockMovements && (
                <button
                  type="button"
                  onClick={handleRepairAllStructural}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#111111] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#262626]"
                >
                  <Wrench className="h-3.5 w-3.5" />
                  Réparer toute la structure ({report.structuralIssuesCount})
                </button>
              )}
              {report.ledgerDriftCount > 0 && currentPermissions.canManageStockMovements && (
                <button
                  type="button"
                  onClick={handleConfirmAllLedgerDrifts}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-300 bg-emerald-50 px-3.5 py-2 text-xs font-semibold text-emerald-800 hover:bg-emerald-100"
                  title="Confirme que les quantités actuellement affichées en stock sont exactes et crée un point de contrôle dans le journal"
                >
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  Valider le stock actuel comme référence ({report.ledgerDriftCount})
                </button>
              )}
            </div>
          </div>

          {/* Issues list or Clean state */}
          {filteredIssues.length === 0 ? (
            <div className="flex flex-col items-center justify-center rounded-xl border border-emerald-200 bg-emerald-50/50 px-6 py-10 text-center">
              <CheckCircle2 className="h-10 w-10 text-emerald-600" />
              <h3 className="mt-3 text-sm font-bold text-emerald-950">
                Aucune anomalie détectée dans cette vue
              </h3>
              <p className="mt-1 max-w-md text-xs text-emerald-800">
                Tous les totaux par dépôt, répartitions par marque, emplacements Sachet/Paquet et mouvements récents sont cohérents.
              </p>
            </div>
          ) : (
            <div className="divide-y divide-[#E5E7EB] rounded-lg border border-[#E5E7EB]">
              {filteredIssues.map((issue) => (
                <div
                  key={issue.id}
                  className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`inline-flex items-center gap-1 rounded px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide ${
                          issue.severity === 'CRITICAL'
                            ? 'bg-red-100 text-red-800'
                            : 'bg-amber-100 text-amber-800'
                        }`}
                      >
                        <AlertTriangle className="h-3 w-3" />
                        {issue.severity === 'CRITICAL' ? 'Structure' : 'Journal'}
                      </span>
                      <span className="font-mono text-xs font-bold text-[#111111]">
                        {issue.articleRef}
                      </span>
                      <span className="truncate text-xs text-[#374151]">
                        {issue.articleDesignation}
                      </span>
                      <span className="text-xs font-semibold text-[#6B7280]">
                        · {issue.warehouseName}
                      </span>
                    </div>
                    <p className="text-xs font-semibold text-[#111111]">{issue.title}</p>
                    <p className="text-xs text-[#6B7280]">
                      {issue.details}
                      {issue.lastMovementDate && (
                        <span> (Dernier mouvement le {formatDate(issue.lastMovementDate)})</span>
                      )}
                    </p>
                  </div>

                  <div className="flex shrink-0 flex-wrap items-center gap-2">
                    <div className="rounded-md border border-[#E5E7EB] bg-[#F9FAFB] px-2.5 py-1 text-right text-xs tabular-nums">
                      <div className="text-[10px] text-[#6B7280]">Actuel → Attendu</div>
                      <div className="font-bold text-[#111111]">
                        {issue.currentQty}{' '}
                        <ArrowRight className="inline h-3 w-3 text-[#6B7280]" />{' '}
                        <span className="text-emerald-700">{issue.expectedQty}</span>
                      </div>
                    </div>

                    {issue.type === 'LEDGER_DRIFT' && currentPermissions.canManageStockMovements && (
                      <>
                        <button
                          type="button"
                          onClick={() => handleConfirmSingleCurrentStock(issue)}
                          className="rounded-md border border-emerald-300 bg-emerald-50 px-2.5 py-1.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-100"
                          title="Le stock actuel est juste : ancrer le journal sur cette quantité sans modifier le stock"
                        >
                          Garder {issue.currentQty}
                        </button>
                        <button
                          type="button"
                          onClick={() => handleRealignSingleDrift(issue)}
                          className="rounded-md bg-[#111111] px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-[#262626]"
                          title="Ajuster le stock du dépôt pour qu'il corresponde au dernier mouvement du journal"
                        >
                          Appliquer {issue.expectedQty}
                        </button>
                      </>
                    )}

                    {onInspectArticle && issue.type !== 'INVALID_OR_ORPHAN' && (
                      <button
                        type="button"
                        onClick={() => {
                          onClose();
                          onInspectArticle(issue.articleId);
                        }}
                        className="rounded-md border border-[#E5E7EB] bg-white px-2.5 py-1.5 text-xs font-semibold text-[#374151] hover:bg-[#F9FAFB]"
                      >
                        Fiche
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Active protections summary */}
          <div className="rounded-lg border border-[#E5E7EB] bg-[#F9FAFB] p-4">
            <div className="text-xs font-bold text-[#111111]">
              Protections actives contre les erreurs de stock
            </div>
            <ul className="mt-2 grid grid-cols-1 gap-1.5 text-xs text-[#4B5563] sm:grid-cols-2">
              <li>• Transactions Cloud atomiques multi-appareils (deltas sur stock serveur)</li>
              <li>• Déduction stricte sur le dépôt choisi au guichet (aucun débordement caché)</li>
              <li>• Contrôle cumulé du panier par dépôt et par emplacement Sachet/Paquet</li>
              <li>• Synchronisation verrouillée entre édition rapide et emplacements</li>
              <li>• Inventaires protégés : les lignes non comptées n’écrasent jamais les ventes</li>
              <li>• Alerte immédiate en cas d’échec ou de quota Cloud Firestore</li>
            </ul>
          </div>
        </div>
      </div>
    </div>
  );
};
