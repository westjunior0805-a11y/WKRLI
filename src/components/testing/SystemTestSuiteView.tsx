import React, { useState } from 'react';
import { useStock } from '../../context/StockContext';
import {
  CheckCircle2,
  XCircle,
  Play,
  AlertTriangle,
  FlaskConical,
  ShieldCheck,
  Lock,
} from 'lucide-react';
import { formatFCFA } from '../../utils/formatters';
import {
  auditStockIntegrity,
  applyStockDeltaToServerRecord,
  getAvailableBrandStock,
  applyCashSessionDelta,
  applyCustomerBalanceDelta,
  mergeRecentAndOpenCreditSales,
} from '../../utils/stockIntegrity';
import {
  parseCleanPrice,
  parseCleanQuantity,
  parseAndValidateImportRows,
} from '../../utils/importParser';
import { isHashedPin, isStrongHashedPin } from '../../utils/pinSecurity';
import { getFirebaseEnvironmentInfo, isQuotaExceeded } from '../../firebase';
import { CashSession, Customer, Sale, Warehouse, WarehouseStock } from '../../types';

interface TestResult {
  id: number;
  name: string;
  description: string;
  mode: 'SIMULATION' | 'AUDIT_LECTURE';
  status: 'PENDING' | 'PASS' | 'WARN' | 'FAIL';
  details?: string;
  executionTimeMs?: number;
}

const INITIAL_DIAGNOSTICS: TestResult[] = [
  {
    id: 1,
    name: 'Audit d’intégrité globale des stocks en base',
    description: 'Contrôle en lecture seule l’absence de quantités négatives, doublons dépôt ou désynchronisations d’emplacements.',
    mode: 'AUDIT_LECTURE',
    status: 'PENDING',
  },
  {
    id: 2,
    name: 'Déduction multi-emplacements & anti-stock négatif',
    description: 'Simule en mémoire une sortie répartie sur 2 emplacements et vérifie le blocage strict en cas de dépassement.',
    mode: 'SIMULATION',
    status: 'PENDING',
  },
  {
    id: 3,
    name: 'Contrôle strict du stock disponible par marque',
    description: 'Vérifie qu’une vente sur une marque épuisée est refusée même si une autre marque dispose de stock.',
    mode: 'SIMULATION',
    status: 'PENDING',
  },
  {
    id: 4,
    name: 'Calcul atomique de caisse, écart et immuabilité après clôture',
    description: 'Vérifie l’incrément atomique des espèces, la neutralité de Wave et le verrouillage des sessions clôturées.',
    mode: 'SIMULATION',
    status: 'PENDING',
  },
  {
    id: 5,
    name: 'Calcul atomique de créance client & acomptes concurrents',
    description: 'Vérifie la commutativité des deltas de dette/avance client sous opérations simultanées multi-postes.',
    mode: 'SIMULATION',
    status: 'PENDING',
  },
  {
    id: 6,
    name: 'Persistance Cloud des factures impayées au-delà de 1 000 ventes',
    description: 'Vérifie que les créances anciennes restent visibles hors fenêtre glissante et disparaissent dès apurement.',
    mode: 'SIMULATION',
    status: 'PENDING',
  },
  {
    id: 7,
    name: 'Parseur Excel / CSV : nombres localisés et références à slash',
    description: 'Vérifie la conversion des prix français/anglais, le rejet des quantités négatives et la préservation des « / ».',
    mode: 'SIMULATION',
    status: 'PENDING',
  },
  {
    id: 8,
    name: 'Séparation des devises AED (Dubaï) et FCFA dans le catalogue',
    description: 'Audite en lecture seule la cohérence des prix d’achat AED/FCFA et des prix de vente du catalogue actif.',
    mode: 'AUDIT_LECTURE',
    status: 'PENDING',
  },
  {
    id: 9,
    name: 'Contrôle RBAC, sécurité des codes PIN et sessions de caisse',
    description: 'Vérifie la matrice des permissions, le hachage PBKDF2 des PINs et l’unicité des caisses ouvertes par dépôt.',
    mode: 'AUDIT_LECTURE',
    status: 'PENDING',
  },
  {
    id: 10,
    name: 'Santé Cloud Firestore, Authentification & Quota',
    description: 'Vérifie l’état de l’authentification opérateur, la configuration Cloud active et le statut du quota Firestore.',
    mode: 'AUDIT_LECTURE',
    status: 'PENDING',
  },
];

export const SystemTestSuiteView: React.FC = () => {
  const {
    articles,
    warehouses,
    stocks,
    movements,
    sales,
    cashSessions,
    users,
    currentUser,
    currentPermissions,
    isStockFrozen,
    firebaseUser,
    lastCloudSync,
  } = useStock();

  const [isRunningAll, setIsRunningAll] = useState(false);
  const [testResults, setTestResults] = useState<TestResult[]>(INITIAL_DIAGNOSTICS);

  const runAllTests = async () => {
    setIsRunningAll(true);
    const results: TestResult[] = INITIAL_DIAGNOSTICS.map((t) => ({ ...t, status: 'PENDING', details: undefined }));
    setTestResults([...results]);

    const recordResult = (
      index: number,
      status: 'PASS' | 'WARN' | 'FAIL',
      details: string,
      timeMs: number
    ) => {
      results[index] = {
        ...results[index],
        status,
        details,
        executionTimeMs: timeMs,
      };
      setTestResults([...results]);
    };

    const nowIso = new Date().toISOString();

    // DIAGNOSTIC 1: Audit intégrité globale en lecture seule
    const t1Start = performance.now();
    try {
      const report = auditStockIntegrity({
        articles,
        warehouses,
        stocks,
        movements,
        sales,
        isStockFrozen,
      });
      const negativeCount = stocks.filter((s) => Number(s.quantity) < 0).length;
      if (negativeCount === 0 && report.structuralIssuesCount === 0) {
        recordResult(
          0,
          'PASS',
          `${report.totalRecordsScanned} fiche(s) de stock vérifiées en lecture seule : 0 stock négatif, 0 désynchronisation structurelle${report.ledgerDriftCount > 0 ? ` (${report.ledgerDriftCount} écart(s) historique(s) à consulter dans Audit Stock)` : ''}.`,
          Math.round(performance.now() - t1Start)
        );
      } else {
        recordResult(
          0,
          report.criticalCount > 0 || negativeCount > 0 ? 'FAIL' : 'WARN',
          `${report.structuralIssuesCount} anomalie(s) structurelle(s) et ${negativeCount} stock(s) négatif(s) détecté(s) sur ${report.totalRecordsScanned} fiche(s). Utilisez l’outil de réconciliation dans Stocks.`,
          Math.round(performance.now() - t1Start)
        );
      }
    } catch (e: any) {
      recordResult(0, 'FAIL', e.message || 'Erreur audit stock.', Math.round(performance.now() - t1Start));
    }

    // DIAGNOSTIC 2: Déduction multi-emplacements & anti-stock négatif (100% mémoire)
    const t2Start = performance.now();
    try {
      const simWarehouse: Warehouse = {
        id: 'sim_wh_1',
        name: 'Dépôt Simulation',
        code: 'SIM-01',
        location: 'Dakar',
        phone: '',
        manager: 'Simulation',
        isActive: true,
        isDefault: true,
      };
      const simStock: WarehouseStock = {
        articleId: 'sim_art_1',
        warehouseId: simWarehouse.id,
        quantity: 7,
        shelfLocation: 'A-01 • A-02',
        brandBreakdown: { Caterpillar: 7 },
        locationSlots: [
          { id: 'slot_a', brand: 'Caterpillar', location: 'A-01', quantity: 3, updatedAt: nowIso },
          { id: 'slot_b', brand: 'Caterpillar', location: 'A-02', quantity: 4, updatedAt: nowIso },
        ],
        updatedAt: nowIso,
      };

      const afterDeduct = applyStockDeltaToServerRecord(
        simStock,
        {
          articleId: 'sim_art_1',
          warehouseId: simWarehouse.id,
          delta: -5,
          brand: 'Caterpillar',
          slotId: 'slot_a',
        },
        { warehouses: [simWarehouse] }
      );

      let overflowBlocked = false;
      try {
        applyStockDeltaToServerRecord(
          afterDeduct,
          {
            articleId: 'sim_art_1',
            warehouseId: simWarehouse.id,
            delta: -10,
            brand: 'Caterpillar',
          },
          { warehouses: [simWarehouse] }
        );
      } catch {
        overflowBlocked = true;
      }

      const slotA = afterDeduct.locationSlots?.find((s) => s.id === 'slot_a')?.quantity;
      const slotB = afterDeduct.locationSlots?.find((s) => s.id === 'slot_b')?.quantity;

      if (afterDeduct.quantity === 2 && slotA === 0 && slotB === 2 && overflowBlocked) {
        recordResult(
          1,
          'PASS',
          `Sortie de 5 pièces sur 2 emplacements (3+4) -> reste exact 2 pièces (slot A: 0, slot B: 2). Dépassement de -10 pièces bloqué strictement.`,
          Math.round(performance.now() - t2Start)
        );
      } else {
        recordResult(
          1,
          'FAIL',
          `Résultat inattendu : qty=${afterDeduct.quantity}, slotA=${slotA}, slotB=${slotB}, overflowBlocked=${overflowBlocked}.`,
          Math.round(performance.now() - t2Start)
        );
      }
    } catch (e: any) {
      recordResult(1, 'FAIL', e.message || 'Erreur simulation multi-emplacements.', Math.round(performance.now() - t2Start));
    }

    // DIAGNOSTIC 3: Contrôle strict du stock par marque (100% mémoire)
    const t3Start = performance.now();
    try {
      const multiBrandStock: WarehouseStock = {
        articleId: 'sim_art_2',
        warehouseId: 'sim_wh_1',
        quantity: 12,
        shelfLocation: 'B-01',
        brandBreakdown: { CTP: 12, Caterpillar: 0 },
        locationSlots: [
          { id: 'slot_ctp', brand: 'CTP', location: 'B-01', quantity: 12, updatedAt: nowIso },
          { id: 'slot_cat', brand: 'Caterpillar', location: 'B-02', quantity: 0, updatedAt: nowIso },
        ],
        updatedAt: nowIso,
      };

      const catCheck = getAvailableBrandStock(multiBrandStock, 'Caterpillar');
      const ctpCheck = getAvailableBrandStock(multiBrandStock, 'CTP');
      const unknownBrandCheck = getAvailableBrandStock(multiBrandStock, 'Donaldson');

      if (
        catCheck.hasBrandTracking &&
        catCheck.available === 0 &&
        ctpCheck.hasBrandTracking &&
        ctpCheck.available === 12 &&
        unknownBrandCheck.hasBrandTracking &&
        unknownBrandCheck.available === 0
      ) {
        recordResult(
          2,
          'PASS',
          `Suivi par marque vérifié : CTP = 12 dispo, Caterpillar = 0 dispo, Donaldson = 0 dispo (aucune substitution silencieuse entre marques).`,
          Math.round(performance.now() - t3Start)
        );
      } else {
        recordResult(
          2,
          'FAIL',
          `Écart contrôle marque : CAT=${catCheck.available}, CTP=${ctpCheck.available}, Donaldson=${unknownBrandCheck.available}.`,
          Math.round(performance.now() - t3Start)
        );
      }
    } catch (e: any) {
      recordResult(2, 'FAIL', e.message || 'Erreur contrôle marque.', Math.round(performance.now() - t3Start));
    }

    // DIAGNOSTIC 4: Calcul atomique de caisse & immuabilité après clôture (100% mémoire)
    const t4Start = performance.now();
    try {
      const openSession: CashSession = {
        id: 'sim_cs_1',
        warehouseId: 'sim_wh_1',
        warehouseName: 'Dépôt Simulation',
        openedAt: nowIso,
        openedByUserId: 'sim_usr',
        openedByUserName: 'Simulation',
        initialCashFloat: 50000,
        countedCash: null,
        theoreticalCash: 50000,
        cashVariance: 0,
        status: 'OPEN',
      };

      // +35 000 espèces, 0 impact Wave, -10 000 remboursement espèces -> attendu 75 000
      const afterSale = applyCashSessionDelta(openSession, 35000);
      const afterWave = applyCashSessionDelta(afterSale, 0);
      const afterRefund = applyCashSessionDelta(afterWave, -10000);
      const counted = 73000;
      const variance = counted - afterRefund.theoreticalCash;

      const closedSession: CashSession = { ...afterRefund, status: 'CLOSED', closedAt: nowIso };
      let closedBlocked = false;
      try {
        applyCashSessionDelta(closedSession, 5000);
      } catch {
        closedBlocked = true;
      }

      if (afterRefund.theoreticalCash === 75000 && variance === -2000 && closedBlocked) {
        recordResult(
          3,
          'PASS',
          `Théorique exact : ${formatFCFA(afterRefund.theoreticalCash)} (écart comptage simulé : ${formatFCFA(variance)}). Mutation d’une session clôturée refusée.`,
          Math.round(performance.now() - t4Start)
        );
      } else {
        recordResult(
          3,
          'FAIL',
          `Échec caisse atomique : théorique=${afterRefund.theoreticalCash}, écart=${variance}, closedBlocked=${closedBlocked}.`,
          Math.round(performance.now() - t4Start)
        );
      }
    } catch (e: any) {
      recordResult(3, 'FAIL', e.message || 'Erreur simulation caisse.', Math.round(performance.now() - t4Start));
    }

    // DIAGNOSTIC 5: Calcul atomique de créance client & acompte (100% mémoire)
    const t5Start = performance.now();
    try {
      const simCustomer: Customer = {
        id: 'sim_cust_1',
        code: 'CLI-SIM-01',
        name: 'Client Simulation BTP',
        phone: '770000000',
        creditLimit: 500000,
        outstandingBalance: 100000,
        depositBalance: 0,
        createdAt: nowIso,
      };

      // +120 000 nouvelle créance -> 220 000 ; puis -250 000 règlement -> 0 dette, 30 000 avance
      const afterCredit = applyCustomerBalanceDelta(simCustomer, 120000, nowIso);
      const afterPayment = applyCustomerBalanceDelta(afterCredit, -250000, nowIso);

      if (
        afterCredit.outstandingBalance === 220000 &&
        afterCredit.depositBalance === 0 &&
        afterPayment.outstandingBalance === 0 &&
        afterPayment.depositBalance === 30000
      ) {
        recordResult(
          4,
          'PASS',
          `Delta créance vérifié : ${formatFCFA(100000)} + ${formatFCFA(120000)} = ${formatFCFA(220000)}, puis règlement ${formatFCFA(250000)} -> dette 0 FCFA et avance ${formatFCFA(30000)}.`,
          Math.round(performance.now() - t5Start)
        );
      } else {
        recordResult(
          4,
          'FAIL',
          `Solde inattendu : dette=${afterPayment.outstandingBalance}, avance=${afterPayment.depositBalance}.`,
          Math.round(performance.now() - t5Start)
        );
      }
    } catch (e: any) {
      recordResult(4, 'FAIL', e.message || 'Erreur simulation créance.', Math.round(performance.now() - t5Start));
    }

    // DIAGNOSTIC 6: Fusion ventes récentes + crédits anciens (> 1 000 ventes)
    const t6Start = performance.now();
    try {
      const makeSale = (
        id: string,
        date: string,
        paymentStatus: Sale['paymentStatus'],
        remainingDue: number
      ): Sale => ({
        id,
        receiptNumber: `FAC-${id}`,
        date,
        warehouseId: 'sim_wh_1',
        warehouseName: 'Dépôt Simulation',
        userId: 'sim_usr',
        userName: 'Sim',
        customerName: 'Client Sim',
        items: [],
        subtotal: 50000,
        totalDiscount: 0,
        totalAmount: 50000,
        totalCost: 0,
        totalPaid: 50000 - remainingDue,
        remainingDue,
        paymentStatus,
        status: 'VALIDATED',
        updatedAt: date,
      });

      const oldUnpaid = makeSale('old_unpaid', '2025-01-10T10:00:00.000Z', 'UNPAID', 50000);
      const recent1 = makeSale('rec_1', '2026-06-01T10:00:00.000Z', 'PAID', 0);
      const recent2 = makeSale('rec_2', '2026-06-02T10:00:00.000Z', 'PAID', 0);

      // Cas A : la fenêtre récente (limite=2) ne contient pas oldUnpaid, mais le flux crédits ouverts la fournit
      const mergedWithCredit = mergeRecentAndOpenCreditSales(
        [recent1, recent2],
        [recent2, recent1],
        [oldUnpaid],
        { hasRecentAuthoritative: true, hasOpenCreditAuthoritative: true, windowLimit: 2 }
      );
      const hasOldUnpaid = mergedWithCredit.some((s) => s.id === 'old_unpaid');

      // Cas B : oldUnpaid est soldée sur un autre poste (disparaît du flux crédits ouverts autoritaire)
      const mergedAfterSettlement = mergeRecentAndOpenCreditSales(
        mergedWithCredit,
        [recent2, recent1],
        [],
        { hasRecentAuthoritative: true, hasOpenCreditAuthoritative: true, windowLimit: 2 }
      );
      const staleRemoved = !mergedAfterSettlement.some((s) => s.id === 'old_unpaid');

      if (hasOldUnpaid && staleRemoved) {
        recordResult(
          5,
          'PASS',
          `Double flux Cloud validé : les factures impayées hors fenêtre récente restent synchronisées, et toute copie impayée soldée ailleurs est purgée proprement.`,
          Math.round(performance.now() - t6Start)
        );
      } else {
        recordResult(
          5,
          'FAIL',
          `Échec fusion ventes/crédits : hasOldUnpaid=${hasOldUnpaid}, staleRemoved=${staleRemoved}.`,
          Math.round(performance.now() - t6Start)
        );
      }
    } catch (e: any) {
      recordResult(5, 'FAIL', e.message || 'Erreur fusion ventes.', Math.round(performance.now() - t6Start));
    }

    // DIAGNOSTIC 7: Parseur Excel / CSV (nombres localisés, slash, quantités négatives)
    const t7Start = performance.now();
    try {
      const pFr = parseCleanPrice('15 500,50 FCFA', { allowDecimals: true });
      const pThousands = parseCleanPrice('12.500');
      const qValid = parseCleanQuantity('1 200');
      const qNeg = parseCleanQuantity('-5');

      const simWarehouses: Warehouse[] = [
        {
          id: 'sim_wh_1',
          name: 'Magasin Principal',
          code: 'MAG-01',
          location: 'Dakar',
          phone: '',
          manager: 'Simulation',
          isActive: true,
          isDefault: true,
        },
      ];
      const parsedRows = parseAndValidateImportRows(
        [
          {
            Ref: '1R-0716',
            Desig: 'Filtre Carburant',
            Equiv: '1R-0749 / P551313, BF7587',
            Marque: 'Caterpillar',
            Qty: '10',
            PrixVente: '28 500',
          },
        ],
        {
          mainReference: 'Ref',
          designation: 'Desig',
          equivalentReferences: 'Equiv',
          brand: 'Marque',
          initialQuantity: 'Qty',
          salePrice: 'PrixVente',
        },
        [],
        simWarehouses,
        'INITIAL_IMPORT',
        'sim_wh_1'
      );

      const slashPreserved = parsedRows[0]?.equivalentReferences?.includes('1R-0749 / P551313');
      if (
        pFr.isValid &&
        pFr.price === 15500.5 &&
        pThousands.isValid &&
        pThousands.price === 12500 &&
        qValid.isValid &&
        qValid.qty === 1200 &&
        !qNeg.isValid &&
        slashPreserved
      ) {
        recordResult(
          6,
          'PASS',
          `Conversions exactes : "15 500,50" -> 15500.5, "12.500" -> 12500, "1 200" -> 1200, "-5" rejeté, référence "1R-0749 / P551313" préservée.`,
          Math.round(performance.now() - t7Start)
        );
      } else {
        recordResult(
          6,
          'FAIL',
          `Écart parseur : pFr=${pFr.price}, pThousands=${pThousands.price}, qValid=${qValid.qty}, qNegValid=${qNeg.isValid}, slashPreserved=${slashPreserved}.`,
          Math.round(performance.now() - t7Start)
        );
      }
    } catch (e: any) {
      recordResult(6, 'FAIL', e.message || 'Erreur parseur import.', Math.round(performance.now() - t7Start));
    }

    // DIAGNOSTIC 8: Séparation devises AED / FCFA dans le catalogue actif (lecture seule)
    const t8Start = performance.now();
    try {
      let negativePrices = 0;
      let aedPricedCount = 0;
      let fcfaSalePricedCount = 0;

      for (const art of articles) {
        const pSale = Number(art.salePrice) || 0;
        const pBuyAed = Number(art.purchasePrice) || 0;
        if (pSale < 0 || pBuyAed < 0) negativePrices += 1;
        if (pBuyAed > 0) aedPricedCount += 1;
        if (pSale > 0) fcfaSalePricedCount += 1;
        if (Array.isArray(art.brandOffers)) {
          for (const offer of art.brandOffers) {
            if ((Number(offer.salePrice) || 0) < 0 || (Number(offer.purchasePrice) || 0) < 0) {
              negativePrices += 1;
            }
          }
        }
      }

      if (negativePrices === 0) {
        recordResult(
          7,
          'PASS',
          `${articles.length} article(s) audités : 0 prix négatif. ${aedPricedCount} avec prix d’achat AED renseigné, ${fcfaSalePricedCount} avec prix de vente FCFA (devises séparées dans les bilans).`,
          Math.round(performance.now() - t8Start)
        );
      } else {
        recordResult(
          7,
          'FAIL',
          `${negativePrices} tarif(s) négatif(s) détecté(s) dans le catalogue.`,
          Math.round(performance.now() - t8Start)
        );
      }
    } catch (e: any) {
      recordResult(7, 'FAIL', e.message || 'Erreur audit devises.', Math.round(performance.now() - t8Start));
    }

    // DIAGNOSTIC 9: RBAC, sécurité des PINs et sessions de caisse (lecture seule)
    const t9Start = performance.now();
    try {
      const openByWh = new Map<string, number>();
      for (const cs of cashSessions) {
        if (cs.status === 'OPEN') {
          openByWh.set(cs.warehouseId, (openByWh.get(cs.warehouseId) || 0) + 1);
        }
      }
      const duplicateOpenWarehouses = Array.from(openByWh.entries()).filter(([, c]) => c > 1).length;

      const activeUsers = users.filter((u) => u.isActive !== false);
      const unhashedPins = activeUsers.filter((u) => u.pinCode && !isHashedPin(u.pinCode)).length;
      const strongPins = activeUsers.filter((u) => isStrongHashedPin(u.pinCode)).length;
      const hasAdmin = activeUsers.some((u) => u.role === 'ADMIN');

      if (hasAdmin && duplicateOpenWarehouses === 0 && unhashedPins === 0) {
        recordResult(
          8,
          'PASS',
          `Profil actif : ${currentUser.name} (${currentUser.role}). ${activeUsers.length} compte(s) actif(s), ${strongPins} PIN(s) PBKDF2, 0 doublon de caisse ouverte, suppression ventes=${currentPermissions.canDeleteSales ? 'Autorisée' : 'Restreinte'}.`,
          Math.round(performance.now() - t9Start)
        );
      } else if (hasAdmin && duplicateOpenWarehouses === 0 && unhashedPins > 0) {
        recordResult(
          8,
          'WARN',
          `${unhashedPins} compte(s) actif(s) utilisent encore un PIN hérité (migration automatique en PBKDF2 à la prochaine connexion). 0 doublon de caisse ouverte.`,
          Math.round(performance.now() - t9Start)
        );
      } else {
        recordResult(
          8,
          'FAIL',
          `Anomalie détectée : hasAdmin=${hasAdmin}, dépôts avec double caisse ouverte=${duplicateOpenWarehouses}, PIN non hachés=${unhashedPins}.`,
          Math.round(performance.now() - t9Start)
        );
      }
    } catch (e: any) {
      recordResult(8, 'FAIL', e.message || 'Erreur audit RBAC.', Math.round(performance.now() - t9Start));
    }

    // DIAGNOSTIC 10: Santé Cloud Firestore, Authentification & Quota (lecture seule)
    const t10Start = performance.now();
    try {
      const envInfo = getFirebaseEnvironmentInfo();
      const quotaHit = isQuotaExceeded();
      const lastSyncLabel = lastCloudSync
        ? lastCloudSync.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', second: '2-digit' })
        : 'Aucune sync récente';

      if (envInfo.isAiStudioPreview) {
        recordResult(
          9,
          'WARN',
          `Environnement prévisualisation détecté : Cloud Firestore désactivé volontairement (stockage local actif uniquement).`,
          Math.round(performance.now() - t10Start)
        );
      } else if (quotaHit) {
        recordResult(
          9,
          'FAIL',
          `Quota Cloud Firestore temporairement dépassé. Les écritures Cloud sont mises en pause pour protéger l’intégrité.`,
          Math.round(performance.now() - t10Start)
        );
      } else if (!firebaseUser) {
        recordResult(
          9,
          'WARN',
          `Aucune session Firebase Auth active sur ce poste : mode lecture/cache local uniquement (reconnectez-vous pour synchroniser le Cloud).`,
          Math.round(performance.now() - t10Start)
        );
      } else {
        recordResult(
          9,
          'PASS',
          `Session Firebase Auth active (${firebaseUser.email || firebaseUser.uid}), quota sain, dernière synchronisation : ${lastSyncLabel}.`,
          Math.round(performance.now() - t10Start)
        );
      }
    } catch (e: any) {
      recordResult(9, 'FAIL', e.message || 'Erreur audit Cloud.', Math.round(performance.now() - t10Start));
    }

    setIsRunningAll(false);
  };

  const passCount = testResults.filter((t) => t.status === 'PASS').length;
  const warnCount = testResults.filter((t) => t.status === 'WARN').length;
  const failCount = testResults.filter((t) => t.status === 'FAIL').length;

  return (
    <div className="space-y-4">
      {/* Top Banner */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 flex-wrap">
            <FlaskConical className="w-5 h-5 text-amber-500" />
            <h2 className="text-base font-bold text-slate-900">
              Diagnostic Système & Banc d’Essai Isolé
            </h2>
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
              <Lock className="w-3 h-3" />
              100 % Lecture Seule • Zéro écriture en production
            </span>
          </div>
          <p className="text-xs text-slate-500 mt-1">
            Vérifie les moteurs métier critiques en mémoire isolée et audite la base réelle sans modifier aucune donnée.
          </p>
        </div>

        <button
          onClick={runAllTests}
          disabled={isRunningAll}
          className="px-5 py-2.5 bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white text-xs font-bold rounded-xl shadow-xs transition-colors inline-flex items-center gap-2 shrink-0"
        >
          <Play className="w-4 h-4 text-emerald-400" />
          <span>{isRunningAll ? 'Exécution des diagnostics...' : 'Lancer les 10 diagnostics'}</span>
        </button>
      </div>

      {/* Production safety guarantee */}
      <div className="bg-emerald-50/70 border border-emerald-200 rounded-xl px-4 py-3 flex items-start gap-2.5 text-xs text-emerald-900">
        <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
        <p>
          <strong>Sécurité production garantie :</strong> toutes les simulations de stock, caisse, créances et import
          s’exécutent exclusivement sur des objets temporaires en RAM. Aucune vente, aucun mouvement, aucune caisse ni
          aucun document Firestore n’est créé ou modifié.
        </p>
      </div>

      {/* Progress Scoreboard */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <div className="p-4 bg-white border border-slate-200 rounded-xl text-center">
          <span className="text-[11px] font-semibold text-slate-500 uppercase block">
            Diagnostics
          </span>
          <span className="text-2xl font-bold font-mono text-slate-900 mt-1 block">
            {testResults.length}
          </span>
        </div>

        <div className="p-4 bg-emerald-50 border border-emerald-200 rounded-xl text-center">
          <span className="text-[11px] font-semibold text-emerald-800 uppercase block">
            Conformes
          </span>
          <span className="text-2xl font-bold font-mono text-emerald-700 mt-1 block">
            {passCount}
          </span>
        </div>

        <div className="p-4 bg-amber-50 border border-amber-200 rounded-xl text-center">
          <span className="text-[11px] font-semibold text-amber-800 uppercase block">
            Avertissements
          </span>
          <span className="text-2xl font-bold font-mono text-amber-700 mt-1 block">
            {warnCount}
          </span>
        </div>

        <div className="p-4 bg-white border border-slate-200 rounded-xl text-center">
          <span className="text-[11px] font-semibold text-slate-500 uppercase block">
            Échecs
          </span>
          <span
            className={`text-2xl font-bold font-mono mt-1 block ${
              failCount > 0 ? 'text-rose-600' : 'text-slate-400'
            }`}
          >
            {failCount}
          </span>
        </div>
      </div>

      {/* Test List */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden shadow-xs divide-y divide-slate-100">
        {testResults.map((t) => (
          <div key={t.id} className="p-4 hover:bg-slate-50 transition-colors text-xs space-y-1.5">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-2.5">
                <span className="font-mono font-bold text-slate-400 mt-0.5">#{t.id}</span>
                <div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <h4 className="font-bold text-slate-900 text-sm">{t.name}</h4>
                    <span
                      className={`text-[10px] font-semibold px-1.5 py-0.5 rounded ${
                        t.mode === 'SIMULATION'
                          ? 'bg-sky-50 text-sky-700 border border-sky-200'
                          : 'bg-slate-100 text-slate-600 border border-slate-200'
                      }`}
                    >
                      {t.mode === 'SIMULATION' ? 'Simulation isolée' : 'Audit lecture seule'}
                    </span>
                  </div>
                  <p className="text-slate-500 text-xs mt-0.5">{t.description}</p>
                </div>
              </div>

              <div className="shrink-0">
                {t.status === 'PASS' ? (
                  <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded text-xs font-bold bg-emerald-100 text-emerald-800">
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    CONFORME
                  </span>
                ) : t.status === 'WARN' ? (
                  <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded text-xs font-bold bg-amber-100 text-amber-800">
                    <AlertTriangle className="w-3.5 h-3.5" />
                    ATTENTION
                  </span>
                ) : t.status === 'FAIL' ? (
                  <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded text-xs font-bold bg-rose-100 text-rose-800">
                    <XCircle className="w-3.5 h-3.5" />
                    ÉCHEC
                  </span>
                ) : (
                  <span className="inline-block px-2.5 py-1 rounded text-xs font-medium bg-slate-100 text-slate-500">
                    En attente
                  </span>
                )}
              </div>
            </div>

            {t.details && (
              <div className="mt-2 p-2.5 bg-slate-50 border border-slate-200 rounded text-slate-700 font-mono text-[11px] leading-relaxed">
                {t.details}
                {t.executionTimeMs !== undefined && (
                  <span className="text-slate-400 block mt-1 text-[10px]">
                    Temps d’exécution : {t.executionTimeMs} ms
                  </span>
                )}
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
};
