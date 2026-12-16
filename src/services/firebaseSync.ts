import {
  collection,
  doc,
  setDoc,
  deleteDoc,
  getDocs,
  writeBatch,
  onSnapshot,
  runTransaction,
  query,
  where,
  orderBy,
  limit,
  QueryConstraint,
} from 'firebase/firestore';
import {
  StockDeltaOp,
  applyStockDeltaToServerRecord,
  applyCashSessionDelta,
  applyCustomerBalanceDelta,
} from '../utils/stockIntegrity';
import {
  db,
  testFirestoreConnection,
  handleFirestoreError,
  OperationType,
  isFirebaseSyncAllowed,
  isFirebaseAuthenticated,
  isQuotaExceeded,
  isQuotaErrorObject,
  setQuotaExceededFlag,
} from '../firebase';
import {
  Article,
  Warehouse,
  WarehouseStock,
  StockMovement,
  Customer,
  Sale,
  PaymentRecord,
  CashSession,
  CashMovement,
  InventorySession,
  Supplier,
  SupplierOrder,
  Quote,
  SaleReturn,
  CompanyInfo,
  UserProfile,
  ReplenishmentQueueItem,
  SavedSaleDraft,
} from '../types';

export interface SnapshotSyncMeta {
  fromCache: boolean;
  hasPendingWrites: boolean;
}

export { testFirestoreConnection, where, orderBy, limit };

export interface FirebaseSyncStats {
  articles: number;
  warehouses: number;
  stocks: number;
  movements: number;
  customers: number;
  sales: number;
  payments: number;
  cashSessions: number;
  cashMovements: number;
  suppliers: number;
  supplierOrders: number;
  quotes: number;
  returns?: number;
  replenishmentQueue?: number;
  users?: number;
}

/**
 * Recursively strips undefined values and sanitizes illegal empty map keys ("")
 * before writing to Firestore (Firestore strictly rejects empty field names like brandBreakdown.``).
 */
export function cleanForFirestore<T>(data: T): T {
  if (data === null || data === undefined) return data;
  if (Array.isArray(data)) {
    return data.map((item) => cleanForFirestore(item)) as unknown as T;
  }
  if (typeof data === 'object' && !(data instanceof Date)) {
    const cleaned: Record<string, any> = {};
    for (const [key, value] of Object.entries(data as Record<string, any>)) {
      if (value === undefined) continue;
      const safeKey = key.trim() === '' ? 'Sans marque' : key;
      const cleanedValue = cleanForFirestore(value);
      if (safeKey !== key && Object.prototype.hasOwnProperty.call(cleaned, safeKey)) {
        if (typeof cleaned[safeKey] === 'number' && typeof cleanedValue === 'number') {
          cleaned[safeKey] = cleaned[safeKey] + cleanedValue;
        }
      } else {
        cleaned[safeKey] = cleanedValue;
      }
    }
    return cleaned as T;
  }
  return data;
}

const inFlightStockKeys = new Map<string, number>();

const markStockKeysInFlight = (keys: Iterable<string>) => {
  for (const k of keys) {
    inFlightStockKeys.set(k, (inFlightStockKeys.get(k) || 0) + 1);
  }
};

const releaseStockKeysInFlight = (keys: Iterable<string>) => {
  for (const k of keys) {
    const next = (inFlightStockKeys.get(k) || 1) - 1;
    if (next <= 0) inFlightStockKeys.delete(k);
    else inFlightStockKeys.set(k, next);
  }
};

/**
 * Returns true while an atomic stock transaction/batch for (articleId, warehouseId)
 * is currently in flight so incoming pre-commit snapshots never overwrite local state.
 */
export function isStockKeyInFlight(articleId: string, warehouseId: string): boolean {
  return (inFlightStockKeys.get(`${articleId}_${warehouseId}`) || 0) > 0;
}

/**
 * Central write gate for non-transactional Firestore sync helpers:
 * never fires background writes before Firebase Auth is verified (eliminates
 * boot-race and remembered-PIN false permission-denied alerts).
 */
export function canWriteToCloud(options?: { ignoreQuotaSkip?: boolean }): boolean {
  if (!db || !isFirebaseSyncAllowed() || !isFirebaseAuthenticated()) return false;
  if (!options?.ignoreQuotaSkip && isQuotaExceeded()) return false;
  return true;
}

/**
 * Normalizes a Customer record so legacy imports (numeric phone, null email/creditLimit,
 * NaN balances, overlong strings) always satisfy Firestore security rules (`isValidCustomer`).
 */
export function sanitizeCustomerForFirestore(cust: Customer): Customer {
  const raw = { ...cust } as Record<string, any>;
  const safeId = String(cust.id || '').trim().slice(0, 128);
  const safeName = String(cust.name || '').trim().slice(0, 200) || 'Client';

  const next: Record<string, any> = {
    ...raw,
    id: safeId,
    name: safeName,
    outstandingBalance: Number.isFinite(Number(cust.outstandingBalance))
      ? Number(cust.outstandingBalance)
      : 0,
    depositBalance: Number.isFinite(Number(cust.depositBalance))
      ? Number(cust.depositBalance)
      : 0,
  };

  if (cust.phone !== undefined && cust.phone !== null && String(cust.phone).trim() !== '') {
    next.phone = String(cust.phone).trim().slice(0, 64);
  } else {
    delete next.phone;
  }

  if (cust.email !== undefined && cust.email !== null && String(cust.email).trim() !== '') {
    next.email = String(cust.email).trim().slice(0, 200);
  } else {
    delete next.email;
  }

  const parsedCreditLimit =
    cust.creditLimit !== undefined && cust.creditLimit !== null && String(cust.creditLimit).trim() !== ''
      ? Number(cust.creditLimit)
      : NaN;
  if (Number.isFinite(parsedCreditLimit) && parsedCreditLimit >= 0) {
    next.creditLimit = parsedCreditLimit;
  } else {
    delete next.creditLimit;
  }

  return cleanForFirestore(next as Customer);
}

async function commitBatchedItems<T>(
  collectionName: string,
  items: T[],
  getId: (item: T) => string,
  options?: { ignoreQuotaSkip?: boolean; replaceDoc?: boolean }
): Promise<void> {
  if (!canWriteToCloud({ ignoreQuotaSkip: options?.ignoreQuotaSkip }) || !items || items.length === 0) return;
  const shouldReplace =
    options?.replaceDoc !== undefined ? Boolean(options.replaceDoc) : true;
  const CHUNK_SIZE = 400;
  for (let i = 0; i < items.length; i += CHUNK_SIZE) {
    const chunk = items.slice(i, i + CHUNK_SIZE);
    const batch = writeBatch(db!);
    for (const item of chunk) {
      const docId = getId(item);
      if (!docId) continue;
      const safeId = docId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120);
      const ref = doc(db!, collectionName, safeId);
      const payload =
        collectionName === 'customers'
          ? sanitizeCustomerForFirestore(item as unknown as Customer)
          : cleanForFirestore(item);
      if (shouldReplace) {
        batch.set(ref, payload as any);
      } else {
        batch.set(ref, payload as any, { merge: true });
      }
    }
    await batch.commit();
  }
}

export async function uploadAllToFirebase(data: {
  articles: Article[];
  warehouses: Warehouse[];
  stocks: WarehouseStock[];
  movements: StockMovement[];
  customers: Customer[];
  sales: Sale[];
  payments: PaymentRecord[];
  cashSessions: CashSession[];
  cashMovements: CashMovement[];
  inventories: InventorySession[];
  suppliers: Supplier[];
  supplierOrders: SupplierOrder[];
  quotes: Quote[];
  returns?: SaleReturn[];
  pendingSales?: SavedSaleDraft[];
  replenishmentQueue?: ReplenishmentQueueItem[];
  users?: UserProfile[];
  companyInfo?: CompanyInfo;
}): Promise<FirebaseSyncStats> {
  if (!isFirebaseSyncAllowed()) {
    throw new Error(
      'Synchronisation Cloud bloquée dans Google AI Studio (réservée exclusivement à l’application déployée).'
    );
  }
  if (!isFirebaseAuthenticated()) {
    throw new Error(
      'Session Google Cloud non connectée. Connectez-vous avec Google avant de synchroniser vers le Cloud.'
    );
  }
  try {
    await Promise.all([
      commitBatchedItems('articles', data.articles, (a) => a.id, { ignoreQuotaSkip: true }),
      commitBatchedItems('warehouses', data.warehouses, (w) => w.id, { ignoreQuotaSkip: true }),
      commitBatchedItems('stocks', data.stocks, (s) => `${s.articleId}_${s.warehouseId}`, { ignoreQuotaSkip: true }),
      commitBatchedItems('movements', data.movements, (m) => m.id, { ignoreQuotaSkip: true }),
      commitBatchedItems('customers', data.customers, (c) => c.id, { ignoreQuotaSkip: true }),
      commitBatchedItems('sales', data.sales, (s) => s.id, { ignoreQuotaSkip: true }),
      commitBatchedItems('payments', data.payments, (p) => p.id, { ignoreQuotaSkip: true }),
      commitBatchedItems('cashSessions', data.cashSessions, (cs) => cs.id, { ignoreQuotaSkip: true }),
      commitBatchedItems('cashMovements', data.cashMovements, (cm) => cm.id, { ignoreQuotaSkip: true }),
      commitBatchedItems('inventories', data.inventories, (inv) => inv.id, { ignoreQuotaSkip: true }),
      commitBatchedItems('suppliers', data.suppliers, (sup) => sup.id, { ignoreQuotaSkip: true }),
      commitBatchedItems('supplierOrders', data.supplierOrders, (po) => po.id, { ignoreQuotaSkip: true }),
      commitBatchedItems('quotes', data.quotes, (q) => q.id, { ignoreQuotaSkip: true }),
      ...(Array.isArray(data.returns)
        ? [commitBatchedItems('returns', data.returns, (r) => r.id, { ignoreQuotaSkip: true })]
        : []),
      ...(Array.isArray(data.pendingSales) && data.pendingSales.length > 0
        ? [
            commitBatchedItems(
              'pendingSales',
              data.pendingSales.map(sanitizePendingSaleForFirestore),
              (d) => d.id,
              { ignoreQuotaSkip: true, replaceDoc: true }
            ),
          ]
        : []),
      ...(Array.isArray(data.replenishmentQueue) && data.replenishmentQueue.length > 0
        ? [
            commitBatchedItems(
              'replenishmentQueue',
              data.replenishmentQueue.map((it) => ({
                ...it,
                id: it.id.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120),
              })),
              (it) => it.id,
              { ignoreQuotaSkip: true, replaceDoc: true }
            ),
          ]
        : []),
      ...(Array.isArray(data.users) && data.users.length > 0
        ? [commitBatchedItems('users', data.users, (u) => u.id, { ignoreQuotaSkip: true })]
        : []),
      ...(data.companyInfo
        ? [saveCompanyInfoToFirebase(data.companyInfo)]
        : []),
    ]);
    setQuotaExceededFlag(false);
  } catch (err) {
    const info = handleFirestoreError(err, OperationType.WRITE, 'batch_upload');
    if (info.isQuotaExceeded || isQuotaErrorObject(err)) {
      throw new Error(
        'Quota quotidien gratuit Firebase (Cloud Firestore) dépassé (Quota exceeded). Vos données restent enregistrées en local et le quota gratuit se réinitialise demain.'
      );
    }
    throw err instanceof Error ? err : new Error(info.error);
  }

  return {
    articles: data.articles.length,
    warehouses: data.warehouses.length,
    stocks: data.stocks.length,
    movements: data.movements.length,
    customers: data.customers.length,
    sales: data.sales.length,
    payments: data.payments.length,
    cashSessions: data.cashSessions.length,
    cashMovements: data.cashMovements.length,
    suppliers: data.suppliers.length,
    supplierOrders: data.supplierOrders.length,
    quotes: data.quotes.length,
    returns: data.returns ? data.returns.length : 0,
    replenishmentQueue: data.replenishmentQueue ? data.replenishmentQueue.length : 0,
    users: data.users ? data.users.length : 0,
  };
}

function reportNonTransactionalWriteError(
  err: unknown,
  opType: OperationType,
  path: string,
  operationLabel: string
): void {
  const info = handleFirestoreError(err, opType, path);
  const isQuota = Boolean(info.isQuotaExceeded || isQuotaErrorObject(err));
  const errLower = String(info.error || '').toLowerCase();
  const isPermission =
    errLower.includes('permission') || errLower.includes('unauthenticated');
  if (isQuota || isPermission) {
    const authHint = !isFirebaseAuthenticated()
      ? 'Votre session Google Cloud n’est pas connectée. Cliquez sur « Connecter Google Cloud ».'
      : `Vérifiez que votre compte Google (${info.authInfo.email || 'inconnu'}) est bien autorisé dans le Cloud.`;
    notifyStockSyncError({
      id: `sync_err_${Date.now()}`,
      operationLabel,
      message: isQuota
        ? `Quota Cloud Firestore dépassé lors de "${operationLabel}".`
        : `Synchronisation Cloud refusée sur "${operationLabel}" (${info.error}). ${authHint}`,
      isQuota,
      isOfflineFallback: false,
      timestamp: new Date().toISOString(),
    });
  }
}

export async function saveArticleToFirebase(art: Article): Promise<void> {
  if (!canWriteToCloud() || !art?.id) return;
  try {
    const safeId = art.id.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120);
    await setDoc(doc(db!, 'articles', safeId), cleanForFirestore(art));
  } catch (err) {
    reportNonTransactionalWriteError(err, OperationType.WRITE, `articles/${art.id}`, `Enregistrement article ${art.mainReference || art.id}`);
  }
}

export async function saveMultipleArticlesToFirebase(articlesList: Article[]): Promise<void> {
  if (!canWriteToCloud() || !articlesList || articlesList.length === 0) return;
  try {
    await commitBatchedItems('articles', articlesList, (a) => a.id);
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'articles/batch');
  }
}

export async function deleteArticleFromFirebase(articleId: string): Promise<void> {
  if (!canWriteToCloud({ ignoreQuotaSkip: true }) || !articleId) return;
  try {
    const safeId = articleId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120);
    await deleteDoc(doc(db!, 'articles', safeId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `articles/${articleId}`);
  }
}

export async function deleteStocksForArticleFromFirebase(
  articleId: string,
  warehouseIds: string[]
): Promise<void> {
  if (!canWriteToCloud({ ignoreQuotaSkip: true }) || !articleId || !warehouseIds || warehouseIds.length === 0) return;
  try {
    const batch = writeBatch(db!);
    for (const whId of warehouseIds) {
      const rawId = `${articleId}_${whId}`;
      const safeId = rawId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120);
      batch.delete(doc(db!, 'stocks', safeId));
    }
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `stocks/${articleId}`);
  }
}

export async function deleteMovementsFromFirebase(movementIds: string[]): Promise<void> {
  if (!canWriteToCloud({ ignoreQuotaSkip: true }) || !movementIds || movementIds.length === 0) return;
  try {
    const CHUNK_SIZE = 400;
    for (let i = 0; i < movementIds.length; i += CHUNK_SIZE) {
      const chunk = movementIds.slice(i, i + CHUNK_SIZE);
      const batch = writeBatch(db!);
      for (const mId of chunk) {
        if (!mId) continue;
        const safeId = mId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120);
        batch.delete(doc(db!, 'movements', safeId));
      }
      await batch.commit();
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, 'movements/batch_delete');
  }
}

export interface StockSyncErrorEvent {
  id: string;
  operationLabel: string;
  message: string;
  isQuota: boolean;
  isOfflineFallback: boolean;
  timestamp: string;
}

const stockSyncErrorListeners = new Set<(evt: StockSyncErrorEvent | null) => void>();
let lastStockSyncError: StockSyncErrorEvent | null = null;

export function notifyStockSyncError(evt: StockSyncErrorEvent | null): void {
  lastStockSyncError = evt;
  stockSyncErrorListeners.forEach((cb) => {
    try {
      cb(evt);
    } catch {
      // ignore listener errors
    }
  });
}

export function subscribeToStockSyncErrors(
  cb: (evt: StockSyncErrorEvent | null) => void
): () => void {
  stockSyncErrorListeners.add(cb);
  cb(lastStockSyncError);
  return () => {
    stockSyncErrorListeners.delete(cb);
  };
}

export interface AtomicStockOperationPayload {
  operationLabel: string;
  /** Relative stock deltas applied inside Firestore runTransaction on top of live server state */
  stockDeltas?: StockDeltaOp[];
  /** Absolute stock replacements (e.g. physical inventory count or structural repair) */
  stockReplacements?: WarehouseStock[];
  /** Optional stock doc IDs (articleId_warehouseId) to delete */
  deleteStockKeys?: Array<{ articleId: string; warehouseId: string }>;
  movements?: StockMovement[];
  deleteMovementIds?: string[];
  sale?: Sale;
  deleteSaleId?: string;
  payments?: PaymentRecord[];
  deletePaymentIds?: string[];
  cashMovements?: CashMovement[];
  deleteCashMovementIds?: string[];
  cashSession?: CashSession;
  /** Incremental physical-cash delta applied atomically on top of live server CashSession via tx.get */
  cashSessionDelta?: {
    sessionId: string;
    theoreticalCashDelta: number;
    fallbackSession?: CashSession;
  };
  customer?: Customer;
  /** Incremental net credit delta applied atomically on top of live server Customer via tx.get */
  customerBalanceDelta?: {
    customerId: string;
    netCreditDelta: number;
    updatedAt: string;
    fallbackCustomer?: Customer;
  };
  saleReturn?: SaleReturn;
  deleteReturnIds?: string[];
  inventory?: InventorySession;
  supplierOrder?: SupplierOrder;
  article?: Article;
  warehouses?: Warehouse[];
}

function makeSafeDocId(rawId: string): string {
  return rawId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120);
}

function isNetworkOrOfflineError(err: unknown): boolean {
  const code =
    typeof err === 'object' && err !== null
      ? String((err as { code?: unknown }).code || '').toLowerCase()
      : '';
  const msg = (err instanceof Error ? err.message : String(err || '')).toLowerCase();
  return (
    code === 'unavailable' ||
    code === 'failed-precondition' ||
    msg.includes('offline') ||
    msg.includes('network') ||
    msg.includes('failed to get document because the client is offline')
  );
}

/**
 * Atomically commits stock deltas + movements + related sale/payment/cash/inventory documents
 * in a SINGLE Firestore `runTransaction`.
 *
 * Why this prevents recurring stock errors:
 * 1. Multi-device safety: reads live server stock docs via `tx.get(...)` and applies relative
 *    deltas (`-2`, `-3`, `+10`), so two concurrent devices NEVER overwrite each other's sales.
 * 2. All-or-nothing atomicity: a sale/transfer/return can NEVER be saved without its stock
 *    deduction and movement ledger entry.
 * 3. Offline resilience: if offline, falls back to a single atomic `writeBatch` queued by
 *    Firestore persistentLocalCache; if quota/permission fails, surfaces an explicit alert.
 */
export async function commitAtomicStockOperationToFirebase(
  payload: AtomicStockOperationPayload
): Promise<{ ok: boolean; usedTransaction: boolean; error?: string }> {
  if (!db || !isFirebaseSyncAllowed()) {
    return { ok: true, usedTransaction: false };
  }
  if (!isFirebaseAuthenticated()) {
    const authErr =
      'Session Google Cloud non connectée. Reconnectez votre compte Google pour synchroniser cette opération dans le Cloud.';
    notifyStockSyncError({
      id: `sync_err_${Date.now()}`,
      operationLabel: payload.operationLabel,
      message: `Synchronisation Cloud bloquée pour "${payload.operationLabel}" : ${authErr}`,
      isQuota: false,
      isOfflineFallback: false,
      timestamp: new Date().toISOString(),
    });
    return { ok: false, usedTransaction: false, error: authErr };
  }
  if (isQuotaExceeded()) {
    notifyStockSyncError({
      id: `sync_err_${Date.now()}`,
      operationLabel: payload.operationLabel,
      message: `Quota Cloud Firestore dépassé : "${payload.operationLabel}" enregistré en local uniquement.`,
      isQuota: true,
      isOfflineFallback: false,
      timestamp: new Date().toISOString(),
    });
    return { ok: false, usedTransaction: false, error: 'Quota Firestore dépassé' };
  }

  const deltas = payload.stockDeltas || [];
  const replacements = payload.stockReplacements || [];
  const deleteStockKeys = payload.deleteStockKeys || [];
  const movements = payload.movements || [];
  const deleteMovementIds = payload.deleteMovementIds || [];
  const payments = payload.payments || [];
  const deletePaymentIds = payload.deletePaymentIds || [];
  const cashMovements = payload.cashMovements || [];
  const deleteCashMovementIds = payload.deleteCashMovementIds || [];
  const deleteReturnIds = payload.deleteReturnIds || [];

  // Group deltas by unique stock doc key while preserving operation order
  const deltasByKey = new Map<string, { articleId: string; warehouseId: string; ops: StockDeltaOp[] }>();
  for (const op of deltas) {
    if (!op.articleId || !op.warehouseId || op.delta === 0) continue;
    const key = `${op.articleId}_${op.warehouseId}`;
    const bucket = deltasByKey.get(key) || {
      articleId: op.articleId,
      warehouseId: op.warehouseId,
      ops: [],
    };
    bucket.ops.push(op);
    deltasByKey.set(key, bucket);
  }

  // Count total Firestore document ops (limit is 500 per transaction/batch)
  const totalWriteOps =
    deltasByKey.size +
    replacements.length +
    deleteStockKeys.length +
    movements.length +
    deleteMovementIds.length +
    (payload.sale ? 1 : 0) +
    (payload.deleteSaleId ? 1 : 0) +
    payments.length +
    deletePaymentIds.length +
    cashMovements.length +
    deleteCashMovementIds.length +
    (payload.cashSession || payload.cashSessionDelta ? 1 : 0) +
    (payload.customer || payload.customerBalanceDelta ? 1 : 0) +
    (payload.saleReturn ? 1 : 0) +
    deleteReturnIds.length +
    (payload.inventory ? 1 : 0) +
    (payload.supplierOrder ? 1 : 0) +
    (payload.article ? 1 : 0);

  if (totalWriteOps === 0) {
    return { ok: true, usedTransaction: false };
  }

  const trackedStockKeys = new Set<string>();
  for (const rawKey of deltasByKey.keys()) trackedStockKeys.add(rawKey);
  for (const rep of replacements) {
    if (rep?.articleId && rep?.warehouseId) {
      trackedStockKeys.add(`${rep.articleId}_${rep.warehouseId}`);
    }
  }
  for (const delKey of deleteStockKeys) {
    if (delKey?.articleId && delKey?.warehouseId) {
      trackedStockKeys.add(`${delKey.articleId}_${delKey.warehouseId}`);
    }
  }

  const resolveMovementStockKey = (mvt: StockMovement): string | null => {
    if (!mvt?.articleId) return null;
    const whId =
      mvt.type === 'ENTREE'
        ? mvt.targetWarehouseId
        : mvt.type === 'SORTIE' || mvt.type === 'TRANSFERT'
        ? mvt.sourceWarehouseId
        : mvt.targetWarehouseId || mvt.sourceWarehouseId;
    return whId ? `${mvt.articleId}_${whId}` : null;
  };

  markStockKeysInFlight(trackedStockKeys);
  try {
    // Path A: Single atomic Firestore runTransaction (all normal sales, entries, exits, transfers, returns, edits)
    if (totalWriteOps <= 450) {
      try {
        await runTransaction(db, async (tx) => {
          // PHASE 1: ALL READS FIRST (Firestore transaction requirement)
          const serverStocksMap = new Map<string, WarehouseStock | undefined>();
          const readEntries = Array.from(deltasByKey.entries());
          for (const [rawKey] of readEntries) {
            const ref = doc(db!, 'stocks', makeSafeDocId(rawKey));
            const snap = await tx.get(ref);
            serverStocksMap.set(rawKey, snap.exists() ? (snap.data() as WarehouseStock) : undefined);
          }

          let serverCashSession: CashSession | undefined;
          if (payload.cashSessionDelta?.sessionId) {
            const sessionSnap = await tx.get(
              doc(db!, 'cashSessions', makeSafeDocId(payload.cashSessionDelta.sessionId))
            );
            serverCashSession = sessionSnap.exists()
              ? (sessionSnap.data() as CashSession)
              : undefined;
          }

          let serverCustomer: Customer | undefined;
          if (payload.customerBalanceDelta?.customerId) {
            const custSnap = await tx.get(
              doc(db!, 'customers', makeSafeDocId(payload.customerBalanceDelta.customerId))
            );
            serverCustomer = custSnap.exists() ? (custSnap.data() as Customer) : undefined;
          }

          // PHASE 2: COMPUTE NEW STOCK / CASH / CUSTOMER DOCUMENTS FROM LIVE SERVER STATE
          let resolvedCashSessionToWrite: CashSession | undefined = payload.cashSession;
          if (payload.cashSessionDelta?.sessionId) {
            if (serverCashSession) {
              resolvedCashSessionToWrite = applyCashSessionDelta(
                serverCashSession,
                payload.cashSessionDelta.theoreticalCashDelta
              );
            } else if (payload.cashSessionDelta.fallbackSession) {
              resolvedCashSessionToWrite = payload.cashSessionDelta.fallbackSession;
            }
          }

          let resolvedCustomerToWrite: Customer | undefined = payload.customer;
          if (payload.customerBalanceDelta?.customerId) {
            if (serverCustomer) {
              resolvedCustomerToWrite = applyCustomerBalanceDelta(
                serverCustomer,
                payload.customerBalanceDelta.netCreditDelta,
                payload.customerBalanceDelta.updatedAt
              );
            } else if (payload.customerBalanceDelta.fallbackCustomer) {
              resolvedCustomerToWrite = payload.customerBalanceDelta.fallbackCustomer;
            }
          }
          const computedStockWrites: Array<{ rawKey: string; record: WarehouseStock }> = [];
          const serverBeforeQtyByKey = new Map<string, number>();
          const serverAfterQtyByKey = new Map<string, number>();

          for (const [rawKey, bucket] of readEntries) {
            let currentRec = serverStocksMap.get(rawKey);
            const liveBeforeQty = currentRec
              ? Math.max(0, Math.round(Number(currentRec.quantity) || 0))
              : 0;
            serverBeforeQtyByKey.set(rawKey, liveBeforeQty);

            const whObj = payload.warehouses?.find((w) => w.id === bucket.warehouseId);
            for (const op of bucket.ops) {
              currentRec = applyStockDeltaToServerRecord(currentRec, op, {
                warehouses: payload.warehouses,
                warehouseName: whObj?.name,
              });
            }
            if (currentRec) {
              serverAfterQtyByKey.set(
                rawKey,
                Math.max(0, Math.round(Number(currentRec.quantity) || 0))
              );
              computedStockWrites.push({ rawKey, record: currentRec });
            }
          }

          // Count how many movements touch each delta stock key so multi-line transactions step accurately
          const mvtTotalCountByKey = new Map<string, number>();
          for (const mvt of movements) {
            const k = resolveMovementStockKey(mvt);
            if (k && serverBeforeQtyByKey.has(k)) {
              mvtTotalCountByKey.set(k, (mvtTotalCountByKey.get(k) || 0) + 1);
            }
          }
          const mvtRunningQtyByKey = new Map<string, number>(serverBeforeQtyByKey);
          const mvtSeenCountByKey = new Map<string, number>();

          // PHASE 3: ALL WRITES ATOMICALLY
          for (const { rawKey, record } of computedStockWrites) {
            tx.set(doc(db!, 'stocks', makeSafeDocId(rawKey)), cleanForFirestore(record) as any);
          }
          for (const rep of replacements) {
            if (!rep?.articleId || !rep?.warehouseId) continue;
            const rawKey = `${rep.articleId}_${rep.warehouseId}`;
            tx.set(doc(db!, 'stocks', makeSafeDocId(rawKey)), cleanForFirestore(rep) as any);
          }
          for (const delKey of deleteStockKeys) {
            if (!delKey?.articleId || !delKey?.warehouseId) continue;
            const rawKey = `${delKey.articleId}_${delKey.warehouseId}`;
            tx.delete(doc(db!, 'stocks', makeSafeDocId(rawKey)));
          }
          for (const mvt of movements) {
            if (!mvt?.id) continue;
            let stampedMvt: StockMovement = {
              ...mvt,
              stockScope: mvt.stockScope || 'WAREHOUSE',
            };
            const mvtKey = resolveMovementStockKey(mvt);
            if (mvtKey && serverBeforeQtyByKey.has(mvtKey) && serverAfterQtyByKey.has(mvtKey)) {
              const totalForKey = mvtTotalCountByKey.get(mvtKey) || 1;
              const seenIdx = (mvtSeenCountByKey.get(mvtKey) || 0) + 1;
              mvtSeenCountByKey.set(mvtKey, seenIdx);

              if (totalForKey === 1) {
                stampedMvt = {
                  ...stampedMvt,
                  stockBefore: serverBeforeQtyByKey.get(mvtKey)!,
                  stockAfter: serverAfterQtyByKey.get(mvtKey)!,
                  stockScope: 'WAREHOUSE',
                };
              } else {
                const beforeHere = mvtRunningQtyByKey.get(mvtKey) ?? serverBeforeQtyByKey.get(mvtKey)!;
                const qty = Math.max(0, Math.round(Number(mvt.quantity) || 0));
                let afterHere = beforeHere;
                if (seenIdx === totalForKey) {
                  afterHere = serverAfterQtyByKey.get(mvtKey)!;
                } else if (mvt.type === 'ENTREE') {
                  afterHere = beforeHere + qty;
                } else if (mvt.type === 'SORTIE' || mvt.type === 'TRANSFERT') {
                  afterHere = Math.max(0, beforeHere - qty);
                } else if (mvt.type === 'AJUSTEMENT') {
                  afterHere = mvt.targetWarehouseId ? beforeHere + qty : Math.max(0, beforeHere - qty);
                }
                mvtRunningQtyByKey.set(mvtKey, afterHere);
                stampedMvt = {
                  ...stampedMvt,
                  stockBefore: beforeHere,
                  stockAfter: afterHere,
                  stockScope: 'WAREHOUSE',
                };
              }
            }
            tx.set(doc(db!, 'movements', makeSafeDocId(stampedMvt.id)), cleanForFirestore(stampedMvt) as any);
          }
          for (const delMvtId of deleteMovementIds) {
            if (!delMvtId) continue;
            tx.delete(doc(db!, 'movements', makeSafeDocId(delMvtId)));
          }
          if (payload.sale?.id) {
            tx.set(doc(db!, 'sales', makeSafeDocId(payload.sale.id)), cleanForFirestore(payload.sale) as any);
          }
          if (payload.deleteSaleId) {
            tx.delete(doc(db!, 'sales', makeSafeDocId(payload.deleteSaleId)));
          }
          for (const pay of payments) {
            if (!pay?.id) continue;
            tx.set(doc(db!, 'payments', makeSafeDocId(pay.id)), cleanForFirestore(pay) as any);
          }
          for (const delPayId of deletePaymentIds) {
            if (!delPayId) continue;
            tx.delete(doc(db!, 'payments', makeSafeDocId(delPayId)));
          }
          for (const cm of cashMovements) {
            if (!cm?.id) continue;
            tx.set(doc(db!, 'cashMovements', makeSafeDocId(cm.id)), cleanForFirestore(cm) as any);
          }
          for (const delCmId of deleteCashMovementIds) {
            if (!delCmId) continue;
            tx.delete(doc(db!, 'cashMovements', makeSafeDocId(delCmId)));
          }
          if (resolvedCashSessionToWrite?.id) {
            tx.set(
              doc(db!, 'cashSessions', makeSafeDocId(resolvedCashSessionToWrite.id)),
              cleanForFirestore(resolvedCashSessionToWrite) as any
            );
          }
          if (resolvedCustomerToWrite?.id) {
            tx.set(
              doc(db!, 'customers', makeSafeDocId(resolvedCustomerToWrite.id)),
              sanitizeCustomerForFirestore(resolvedCustomerToWrite) as any
            );
          }
          if (payload.saleReturn?.id) {
            tx.set(
              doc(db!, 'returns', makeSafeDocId(payload.saleReturn.id)),
              cleanForFirestore(payload.saleReturn) as any
            );
          }
          for (const delRetId of deleteReturnIds) {
            if (!delRetId) continue;
            tx.delete(doc(db!, 'returns', makeSafeDocId(delRetId)));
          }
          if (payload.inventory?.id) {
            tx.set(
              doc(db!, 'inventories', makeSafeDocId(payload.inventory.id)),
              cleanForFirestore(payload.inventory) as any
            );
          }
          if (payload.supplierOrder?.id) {
            tx.set(
              doc(db!, 'supplierOrders', makeSafeDocId(payload.supplierOrder.id)),
              cleanForFirestore(payload.supplierOrder) as any
            );
          }
          if (payload.article?.id) {
            tx.set(
              doc(db!, 'articles', makeSafeDocId(payload.article.id)),
              cleanForFirestore(payload.article) as any
            );
          }
        });

        // Clear any previous transient stock sync error once a transaction succeeds
        if (lastStockSyncError && !lastStockSyncError.isQuota) {
          notifyStockSyncError(null);
        }
        return { ok: true, usedTransaction: true };
      } catch (err) {
        const info = handleFirestoreError(err, OperationType.WRITE, `transaction/${payload.operationLabel}`);
        if (info.isQuotaExceeded || isQuotaErrorObject(err)) {
          notifyStockSyncError({
            id: `sync_err_${Date.now()}`,
            operationLabel: payload.operationLabel,
            message: `Quota Cloud Firestore dépassé lors de "${payload.operationLabel}". Vérifiez votre synchronisation.`,
            isQuota: true,
            isOfflineFallback: false,
            timestamp: new Date().toISOString(),
          });
          return { ok: false, usedTransaction: false, error: info.error };
        }

        // If offline, fall through to Path B (atomic writeBatch queued in Firestore offline cache).
        // CRITICAL: For ANY non-network error (permission-denied, aborted contention, invalid-argument),
        // STOP immediately so we NEVER overwrite concurrent server stock with a stale local snapshot.
        if (!isNetworkOrOfflineError(err)) {
          notifyStockSyncError({
            id: `sync_err_${Date.now()}`,
            operationLabel: payload.operationLabel,
            message: `Erreur de synchronisation Cloud sur "${payload.operationLabel}" : ${info.error}`,
            isQuota: false,
            isOfflineFallback: false,
            timestamp: new Date().toISOString(),
          });
          return { ok: false, usedTransaction: false, error: info.error };
        }
      }
    }

    // Path B: Chunked atomic writeBatch fallback (large inventories > 450 ops or offline mode)
    try {
      const ops: Array<
        | { kind: 'set'; col: string; id: string; data: any }
        | { kind: 'delete'; col: string; id: string }
      > = [];

      for (const [rawKey, bucket] of deltasByKey.entries()) {
        const snap = bucket.ops[bucket.ops.length - 1]?.fallbackStockSnapshot;
        if (snap) {
          ops.push({ kind: 'set', col: 'stocks', id: rawKey, data: snap });
        }
      }
      for (const rep of replacements) {
        if (rep?.articleId && rep?.warehouseId) {
          ops.push({ kind: 'set', col: 'stocks', id: `${rep.articleId}_${rep.warehouseId}`, data: rep });
        }
      }
      for (const delKey of deleteStockKeys) {
        if (delKey?.articleId && delKey?.warehouseId) {
          ops.push({ kind: 'delete', col: 'stocks', id: `${delKey.articleId}_${delKey.warehouseId}` });
        }
      }
      for (const mvt of movements) {
        if (mvt?.id) {
          ops.push({
            kind: 'set',
            col: 'movements',
            id: mvt.id,
            data: { ...mvt, stockScope: mvt.stockScope || 'WAREHOUSE' },
          });
        }
      }
      for (const id of deleteMovementIds) {
        if (id) ops.push({ kind: 'delete', col: 'movements', id });
      }
      if (payload.sale?.id) ops.push({ kind: 'set', col: 'sales', id: payload.sale.id, data: payload.sale });
      if (payload.deleteSaleId) ops.push({ kind: 'delete', col: 'sales', id: payload.deleteSaleId });
      for (const pay of payments) {
        if (pay?.id) ops.push({ kind: 'set', col: 'payments', id: pay.id, data: pay });
      }
      for (const id of deletePaymentIds) {
        if (id) ops.push({ kind: 'delete', col: 'payments', id });
      }
      for (const cm of cashMovements) {
        if (cm?.id) ops.push({ kind: 'set', col: 'cashMovements', id: cm.id, data: cm });
      }
      for (const id of deleteCashMovementIds) {
        if (id) ops.push({ kind: 'delete', col: 'cashMovements', id });
      }
      const fallbackCashSession = payload.cashSession || payload.cashSessionDelta?.fallbackSession;
      if (fallbackCashSession?.id) {
        ops.push({ kind: 'set', col: 'cashSessions', id: fallbackCashSession.id, data: fallbackCashSession });
      }
      const fallbackCustomer = payload.customer || payload.customerBalanceDelta?.fallbackCustomer;
      if (fallbackCustomer?.id) {
        ops.push({
          kind: 'set',
          col: 'customers',
          id: fallbackCustomer.id,
          data: sanitizeCustomerForFirestore(fallbackCustomer),
        });
      }
      if (payload.saleReturn?.id) {
        ops.push({ kind: 'set', col: 'returns', id: payload.saleReturn.id, data: payload.saleReturn });
      }
      for (const id of deleteReturnIds) {
        if (id) ops.push({ kind: 'delete', col: 'returns', id });
      }
      if (payload.inventory?.id) {
        ops.push({ kind: 'set', col: 'inventories', id: payload.inventory.id, data: payload.inventory });
      }
      if (payload.supplierOrder?.id) {
        ops.push({ kind: 'set', col: 'supplierOrders', id: payload.supplierOrder.id, data: payload.supplierOrder });
      }
      if (payload.article?.id) {
        ops.push({ kind: 'set', col: 'articles', id: payload.article.id, data: payload.article });
      }

      const CHUNK = 400;
      for (let i = 0; i < ops.length; i += CHUNK) {
        const batch = writeBatch(db);
        for (const item of ops.slice(i, i + CHUNK)) {
          const ref = doc(db, item.col, makeSafeDocId(item.id));
          if (item.kind === 'delete') {
            batch.delete(ref);
          } else {
            batch.set(ref, cleanForFirestore(item.data) as any);
          }
        }
        await batch.commit();
      }

      return { ok: true, usedTransaction: false };
    } catch (err) {
      const info = handleFirestoreError(err, OperationType.WRITE, `batch/${payload.operationLabel}`);
      notifyStockSyncError({
        id: `sync_err_${Date.now()}`,
        operationLabel: payload.operationLabel,
        message: `Échec d'enregistrement Cloud pour "${payload.operationLabel}" : ${info.error}`,
        isQuota: Boolean(info.isQuotaExceeded || isQuotaErrorObject(err)),
        isOfflineFallback: false,
        timestamp: new Date().toISOString(),
      });
      return { ok: false, usedTransaction: false, error: info.error };
    }
  } finally {
    releaseStockKeysInFlight(trackedStockKeys);
  }
}

export async function saveStockToFirebase(st: WarehouseStock): Promise<void> {
  if (!canWriteToCloud({ ignoreQuotaSkip: true }) || !st?.articleId || !st?.warehouseId) return;
  try {
    const rawId = `${st.articleId}_${st.warehouseId}`;
    const safeId = rawId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120);
    // Replace stock document atomically (no merge:true) so dropped/zeroed brandBreakdown keys are never resurrected
    await setDoc(doc(db!, 'stocks', safeId), cleanForFirestore(st));
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `stocks/${st.articleId}_${st.warehouseId}`);
  }
}

/**
 * Concurrency-safe location-only update for an existing WarehouseStock document.
 * Preserves live server `quantity` and `brandBreakdown` so editing a shelf location on one device
 * can NEVER clobber a concurrent sale, transfer, or stock entry from another device.
 */
export async function saveStockLocationFieldsToFirebase(st: WarehouseStock): Promise<void> {
  if (!canWriteToCloud({ ignoreQuotaSkip: true }) || !st?.articleId || !st?.warehouseId) return;
  const rawId = `${st.articleId}_${st.warehouseId}`;
  const safeId = rawId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120);
  const stockRef = doc(db!, 'stocks', safeId);
  const nowIso = new Date().toISOString();
  try {
    await runTransaction(db!, async (tx) => {
      const snap = await tx.get(stockRef);
      if (!snap.exists()) {
        tx.set(stockRef, cleanForFirestore({ ...st, updatedAt: nowIso }));
        return;
      }
      const serverData = snap.data() as WarehouseStock;
      const merged: WarehouseStock = {
        ...serverData,
        shelfLocation: st.shelfLocation,
        brandLocations: st.brandLocations,
        updatedAt: nowIso,
      };
      if (st.locationSlots && st.locationSlots.length > 0) {
        const localById = new Map(st.locationSlots.map((sl) => [sl.id, sl]));
        const serverSlots = Array.isArray(serverData.locationSlots) ? serverData.locationSlots : [];
        if (serverSlots.length > 0) {
          const updatedServerSlots = serverSlots.map((srvSlot) => {
            const localMatch = localById.get(srvSlot.id);
            return localMatch
              ? { ...srvSlot, location: localMatch.location, updatedAt: nowIso }
              : srvSlot;
          });
          // Append any brand-new 0-qty location slot created locally that doesn't exist on server yet
          const serverIds = new Set(serverSlots.map((s) => s.id));
          for (const localSlot of st.locationSlots) {
            if (!serverIds.has(localSlot.id)) {
              updatedServerSlots.push({ ...localSlot, quantity: 0, updatedAt: nowIso });
            }
          }
          merged.locationSlots = updatedServerSlots;
        } else {
          merged.locationSlots = st.locationSlots;
        }
      }
      tx.set(stockRef, cleanForFirestore(merged));
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `stocks/${st.articleId}_${st.warehouseId}`);
  }
}

export async function saveMultipleStocksToFirebase(stocksList: WarehouseStock[]): Promise<void> {
  if (!canWriteToCloud({ ignoreQuotaSkip: true }) || !stocksList || stocksList.length === 0) return;
  try {
    await commitBatchedItems('stocks', stocksList, (s) => `${s.articleId}_${s.warehouseId}`, {
      replaceDoc: true,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'stocks/batch');
  }
}

export async function saveMovementToFirebase(mvt: StockMovement): Promise<void> {
  if (!canWriteToCloud() || !mvt?.id) return;
  try {
    const safeId = mvt.id.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120);
    await setDoc(doc(db!, 'movements', safeId), cleanForFirestore(mvt));
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `movements/${mvt.id}`);
  }
}

export async function saveMultipleMovementsToFirebase(movementsList: StockMovement[]): Promise<void> {
  if (!canWriteToCloud() || !movementsList || movementsList.length === 0) return;
  try {
    await commitBatchedItems('movements', movementsList, (m) => m.id);
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'movements/batch');
  }
}

export async function saveWarehouseToFirebase(wh: Warehouse): Promise<void> {
  if (!canWriteToCloud() || !wh?.id) return;
  try {
    const safeId = wh.id.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120);
    await setDoc(doc(db!, 'warehouses', safeId), cleanForFirestore(wh));
  } catch (err) {
    reportNonTransactionalWriteError(err, OperationType.WRITE, `warehouses/${wh.id}`, `Magasin ${wh.name || wh.id}`);
  }
}

export async function deleteWarehouseFromFirebase(warehouseId: string): Promise<void> {
  if (!canWriteToCloud() || !warehouseId) return;
  try {
    const safeId = warehouseId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120);
    await deleteDoc(doc(db!, 'warehouses', safeId));
  } catch (err) {
    reportNonTransactionalWriteError(err, OperationType.DELETE, `warehouses/${warehouseId}`, `Suppression magasin ${warehouseId}`);
  }
}

export async function saveCustomerToFirebase(cust: Customer): Promise<void> {
  if (!canWriteToCloud() || !cust?.id) return;
  try {
    const safeId = cust.id.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120);
    await setDoc(doc(db!, 'customers', safeId), sanitizeCustomerForFirestore(cust));
  } catch (err) {
    reportNonTransactionalWriteError(err, OperationType.WRITE, `customers/${cust.id}`, `Client ${cust.name || cust.id}`);
  }
}

export async function saveMultipleCustomersToFirebase(customersList: Customer[]): Promise<void> {
  if (!canWriteToCloud() || !customersList || customersList.length === 0) return;
  try {
    await commitBatchedItems('customers', customersList, (c) => c.id);
  } catch (err) {
    reportNonTransactionalWriteError(err, OperationType.WRITE, 'customers/batch', 'Import clients');
  }
}

export async function deleteCustomerFromFirebase(customerId: string): Promise<void> {
  if (!canWriteToCloud() || !customerId) return;
  try {
    const safeId = customerId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120);
    await deleteDoc(doc(db!, 'customers', safeId));
  } catch (err) {
    reportNonTransactionalWriteError(err, OperationType.DELETE, `customers/${customerId}`, `Suppression client ${customerId}`);
  }
}

export async function saveSaleToFirebase(sale: Sale): Promise<void> {
  if (!canWriteToCloud() || !sale?.id) return;
  try {
    const safeId = sale.id.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120);
    await setDoc(doc(db!, 'sales', safeId), cleanForFirestore(sale));
  } catch (err) {
    reportNonTransactionalWriteError(err, OperationType.WRITE, `sales/${sale.id}`, `Vente ${sale.receiptNumber || sale.id}`);
  }
}

export async function deleteSaleFromFirebase(saleId: string): Promise<void> {
  if (!canWriteToCloud() || !saleId) return;
  try {
    const safeId = saleId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120);
    await deleteDoc(doc(db!, 'sales', safeId));
  } catch (err) {
    reportNonTransactionalWriteError(err, OperationType.DELETE, `sales/${saleId}`, `Suppression vente ${saleId}`);
  }
}

export async function savePaymentToFirebase(pay: PaymentRecord): Promise<void> {
  if (!canWriteToCloud() || !pay?.id) return;
  try {
    const safeId = pay.id.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120);
    await setDoc(doc(db!, 'payments', safeId), cleanForFirestore(pay));
  } catch (err) {
    reportNonTransactionalWriteError(err, OperationType.WRITE, `payments/${pay.id}`, `Règlement ${pay.id}`);
  }
}

export async function deletePaymentsFromFirebase(paymentIds: string[]): Promise<void> {
  if (!canWriteToCloud() || !paymentIds || paymentIds.length === 0) return;
  try {
    const CHUNK_SIZE = 400;
    for (let i = 0; i < paymentIds.length; i += CHUNK_SIZE) {
      const chunk = paymentIds.slice(i, i + CHUNK_SIZE);
      const batch = writeBatch(db!);
      for (const id of chunk) {
        if (!id) continue;
        const safeId = id.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120);
        batch.delete(doc(db!, 'payments', safeId));
      }
      await batch.commit();
    }
  } catch (err) {
    reportNonTransactionalWriteError(err, OperationType.DELETE, 'payments/batch_delete', 'Suppression règlements');
  }
}

export async function saveCashSessionToFirebase(cs: CashSession): Promise<void> {
  if (!canWriteToCloud() || !cs?.id) return;
  try {
    const safeId = cs.id.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120);
    await setDoc(doc(db!, 'cashSessions', safeId), cleanForFirestore(cs));
  } catch (err) {
    reportNonTransactionalWriteError(err, OperationType.WRITE, `cashSessions/${cs.id}`, `Session caisse ${cs.id}`);
  }
}

export async function saveCashMovementToFirebase(cm: CashMovement): Promise<void> {
  if (!canWriteToCloud() || !cm?.id) return;
  try {
    const safeId = cm.id.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120);
    await setDoc(doc(db!, 'cashMovements', safeId), cleanForFirestore(cm));
  } catch (err) {
    reportNonTransactionalWriteError(err, OperationType.WRITE, `cashMovements/${cm.id}`, `Mouvement caisse ${cm.id}`);
  }
}

export async function deleteCashMovementsFromFirebase(movementIds: string[]): Promise<void> {
  if (!canWriteToCloud({ ignoreQuotaSkip: true }) || !movementIds || movementIds.length === 0) return;
  try {
    const CHUNK_SIZE = 400;
    for (let i = 0; i < movementIds.length; i += CHUNK_SIZE) {
      const chunk = movementIds.slice(i, i + CHUNK_SIZE);
      const batch = writeBatch(db!);
      for (const id of chunk) {
        if (!id) continue;
        const safeId = id.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120);
        batch.delete(doc(db!, 'cashMovements', safeId));
      }
      await batch.commit();
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, 'cashMovements/batch_delete');
  }
}

export async function saveSupplierToFirebase(supp: Supplier): Promise<void> {
  if (!canWriteToCloud() || !supp?.id) return;
  try {
    const safeId = supp.id.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120);
    await setDoc(doc(db!, 'suppliers', safeId), cleanForFirestore(supp));
  } catch (err) {
    reportNonTransactionalWriteError(err, OperationType.WRITE, `suppliers/${supp.id}`, `Fournisseur ${supp.name || supp.id}`);
  }
}

export async function deleteSupplierFromFirebase(supplierId: string): Promise<void> {
  if (!canWriteToCloud() || !supplierId) return;
  try {
    const safeId = supplierId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120);
    await deleteDoc(doc(db!, 'suppliers', safeId));
  } catch (err) {
    reportNonTransactionalWriteError(err, OperationType.DELETE, `suppliers/${supplierId}`, `Suppression fournisseur ${supplierId}`);
  }
}

export async function saveSupplierOrderToFirebase(po: SupplierOrder): Promise<void> {
  if (!canWriteToCloud() || !po?.id) return;
  try {
    const safeId = po.id.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120);
    await setDoc(doc(db!, 'supplierOrders', safeId), cleanForFirestore(po));
  } catch (err) {
    reportNonTransactionalWriteError(err, OperationType.WRITE, `supplierOrders/${po.id}`, `Commande fournisseur ${po.orderNumber || po.id}`);
  }
}

export async function deleteSupplierOrderFromFirebase(orderId: string): Promise<void> {
  if (!canWriteToCloud() || !orderId) return;
  try {
    const safeId = orderId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120);
    await deleteDoc(doc(db!, 'supplierOrders', safeId));
  } catch (err) {
    reportNonTransactionalWriteError(err, OperationType.DELETE, `supplierOrders/${orderId}`, `Suppression commande ${orderId}`);
  }
}

export async function saveQuoteToFirebase(quote: Quote): Promise<void> {
  if (!canWriteToCloud() || !quote?.id) return;
  try {
    const safeId = quote.id.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120);
    await setDoc(doc(db!, 'quotes', safeId), cleanForFirestore(quote));
  } catch (err) {
    reportNonTransactionalWriteError(err, OperationType.WRITE, `quotes/${quote.id}`, `Devis ${quote.quoteNumber || quote.id}`);
  }
}

export async function deleteQuoteFromFirebase(quoteId: string): Promise<void> {
  if (!canWriteToCloud() || !quoteId) return;
  try {
    const safeId = quoteId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120);
    await deleteDoc(doc(db!, 'quotes', safeId));
  } catch (err) {
    reportNonTransactionalWriteError(err, OperationType.DELETE, `quotes/${quoteId}`, `Suppression devis ${quoteId}`);
  }
}

export async function saveInventoryToFirebase(inv: InventorySession): Promise<void> {
  if (!canWriteToCloud() || !inv?.id) return;
  try {
    const safeId = inv.id.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120);
    await setDoc(doc(db!, 'inventories', safeId), cleanForFirestore(inv));
  } catch (err) {
    reportNonTransactionalWriteError(err, OperationType.WRITE, `inventories/${inv.id}`, `Inventaire ${inv.code || inv.id}`);
  }
}

export async function deleteInventoryFromFirebase(inventoryId: string): Promise<void> {
  if (!canWriteToCloud() || !inventoryId) return;
  try {
    const safeId = inventoryId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120);
    await deleteDoc(doc(db!, 'inventories', safeId));
  } catch (err) {
    reportNonTransactionalWriteError(err, OperationType.DELETE, `inventories/${inventoryId}`, `Suppression inventaire ${inventoryId}`);
  }
}

export async function saveReturnToFirebase(ret: SaleReturn): Promise<void> {
  if (!canWriteToCloud() || !ret?.id) return;
  try {
    const safeId = ret.id.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120);
    await setDoc(doc(db!, 'returns', safeId), cleanForFirestore(ret));
  } catch (err) {
    reportNonTransactionalWriteError(err, OperationType.WRITE, `returns/${ret.id}`, `Retour ${ret.returnNumber || ret.id}`);
  }
}

export async function deleteReturnFromFirebase(returnId: string): Promise<void> {
  if (!canWriteToCloud() || !returnId) return;
  try {
    const safeId = returnId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120);
    await deleteDoc(doc(db!, 'returns', safeId));
  } catch (err) {
    reportNonTransactionalWriteError(err, OperationType.DELETE, `returns/${returnId}`, `Suppression retour ${returnId}`);
  }
}

export async function saveCompanyInfoToFirebase(info: CompanyInfo): Promise<void> {
  if (!canWriteToCloud() || !info) return;
  try {
    await setDoc(
      doc(db!, 'companyInfo', 'main'),
      cleanForFirestore({ ...info, id: 'main', updatedAt: info.updatedAt || new Date().toISOString() }),
      { merge: true }
    );
  } catch (err) {
    reportNonTransactionalWriteError(err, OperationType.WRITE, 'companyInfo/main', 'Paramètres entreprise');
  }
}

export async function saveSharedSettingsToFirebase(partial: {
  isStockFrozen?: boolean;
  boutiqueWarehouseId?: string;
}): Promise<void> {
  if (!canWriteToCloud()) return;
  try {
    await setDoc(
      doc(db!, 'companyInfo', 'main'),
      cleanForFirestore({
        ...partial,
        id: 'main',
        updatedAt: new Date().toISOString(),
      }),
      { merge: true }
    );
  } catch (err) {
    reportNonTransactionalWriteError(err, OperationType.WRITE, 'companyInfo/main', 'Paramètres partagés');
  }
}

export function sanitizePendingSaleForFirestore(draft: SavedSaleDraft): SavedSaleDraft {
  const safeId = String(draft.id || `ATT-${Date.now().toString().slice(-6)}`)
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .slice(0, 120);
  const sanitized: SavedSaleDraft = {
    id: safeId,
    createdAt: String(draft.createdAt || new Date().toISOString()).slice(0, 64),
    customerType: draft.customerType === 'REGISTERED' ? 'REGISTERED' : 'WALK_IN',
    selectedCustomerId: String(draft.selectedCustomerId || '').slice(0, 128),
    customerDisplayName: String(draft.customerDisplayName || 'Client Comptoir').slice(0, 200),
    walkInName: String(draft.walkInName || '').slice(0, 150),
    walkInPhone: String(draft.walkInPhone || '').slice(0, 50),
    orderRef: String(draft.orderRef || '').slice(0, 120),
    saleNotes: String(draft.saleNotes || '').slice(0, 1000),
    globalDiscountMode: draft.globalDiscountMode === 'MANUAL' ? 'MANUAL' : 'PERCENT',
    globalDiscountPercent: Math.min(100, Math.max(0, Number(draft.globalDiscountPercent) || 0)),
    globalDiscountManual: Math.max(0, Number(draft.globalDiscountManual) || 0),
    items: (Array.isArray(draft.items) ? draft.items : [])
      .slice(0, 200)
      .map((item) => cleanForFirestore(item)),
    subtotal: Math.max(0, Number(draft.subtotal) || 0),
    netTotal: Math.max(0, Number(draft.netTotal) || 0),
  };
  if (draft.updatedAt) {
    sanitized.updatedAt = String(draft.updatedAt).slice(0, 64);
  }
  if (draft.createdByUserId) {
    sanitized.createdByUserId = String(draft.createdByUserId).slice(0, 128);
  }
  if (draft.createdByUserName) {
    sanitized.createdByUserName = String(draft.createdByUserName).slice(0, 120);
  }
  return cleanForFirestore(sanitized);
}

export async function savePendingSaleToFirebase(draft: SavedSaleDraft): Promise<void> {
  if (!canWriteToCloud({ ignoreQuotaSkip: true }) || !draft?.id || !Array.isArray(draft.items) || draft.items.length === 0) {
    return;
  }
  try {
    const sanitized = sanitizePendingSaleForFirestore(draft);
    await setDoc(doc(db!, 'pendingSales', sanitized.id), sanitized);
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `pendingSales/${draft.id}`);
  }
}

export async function saveMultiplePendingSalesToFirebase(drafts: SavedSaleDraft[]): Promise<void> {
  if (!canWriteToCloud({ ignoreQuotaSkip: true }) || !drafts || drafts.length === 0) return;
  const valid = drafts
    .filter((d) => d && d.id && Array.isArray(d.items) && d.items.length > 0)
    .map(sanitizePendingSaleForFirestore);
  if (valid.length === 0) return;
  try {
    await commitBatchedItems('pendingSales', valid, (d) => d.id, { replaceDoc: true });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'pendingSales/batch');
  }
}

export async function deletePendingSaleFromFirebase(draftId: string): Promise<void> {
  if (!canWriteToCloud({ ignoreQuotaSkip: true }) || !draftId) return;
  try {
    const safeId = draftId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120);
    await deleteDoc(doc(db!, 'pendingSales', safeId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `pendingSales/${draftId}`);
  }
}

export async function saveReplenishmentQueueItemToFirebase(
  item: ReplenishmentQueueItem
): Promise<void> {
  if (!canWriteToCloud({ ignoreQuotaSkip: true }) || !item?.id) return;
  try {
    const safeId = item.id.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120);
    await setDoc(doc(db!, 'replenishmentQueue', safeId), cleanForFirestore({ ...item, id: safeId }));
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `replenishmentQueue/${item.id}`);
  }
}

export async function saveMultipleReplenishmentQueueItemsToFirebase(
  items: ReplenishmentQueueItem[]
): Promise<void> {
  if (!canWriteToCloud({ ignoreQuotaSkip: true }) || !items || items.length === 0) return;
  try {
    await commitBatchedItems(
      'replenishmentQueue',
      items.map((it) => ({
        ...it,
        id: it.id.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120),
      })),
      (it) => it.id,
      { replaceDoc: true }
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'replenishmentQueue');
  }
}

export async function deleteReplenishmentQueueItemFromFirebase(itemId: string): Promise<void> {
  if (!canWriteToCloud({ ignoreQuotaSkip: true }) || !itemId) return;
  try {
    const safeId = itemId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120);
    await deleteDoc(doc(db!, 'replenishmentQueue', safeId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `replenishmentQueue/${itemId}`);
  }
}

export async function deleteMultipleReplenishmentQueueItemsFromFirebase(
  itemIds: string[]
): Promise<void> {
  if (!canWriteToCloud({ ignoreQuotaSkip: true }) || !itemIds || itemIds.length === 0) return;
  try {
    const CHUNK_SIZE = 400;
    for (let i = 0; i < itemIds.length; i += CHUNK_SIZE) {
      const chunk = itemIds.slice(i, i + CHUNK_SIZE);
      const batch = writeBatch(db!);
      for (const rawId of chunk) {
        if (!rawId) continue;
        const safeId = rawId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120);
        batch.delete(doc(db!, 'replenishmentQueue', safeId));
      }
      await batch.commit();
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, 'replenishmentQueue');
  }
}

export function subscribeToCollection<T>(
  collectionName: string,
  onData: (items: T[], meta: SnapshotSyncMeta) => void,
  onError?: (err: any) => void,
  constraints?: QueryConstraint[]
): () => void {
  if (!db || !isFirebaseSyncAllowed()) return () => {};
  try {
    const colRef = collection(db, collectionName);
    const targetQuery =
      constraints && constraints.length > 0 ? query(colRef, ...constraints) : colRef;
    return onSnapshot(
      targetQuery,
      (snap) => {
        const list = snap.docs.map((d) => d.data() as T);
        onData(list, {
          fromCache: snap.metadata.fromCache,
          hasPendingWrites: snap.metadata.hasPendingWrites,
        });
      },
      (err) => {
        handleFirestoreError(err, OperationType.LIST, collectionName);
        if (onError) onError(err);
      }
    );
  } catch (err) {
    if (onError) onError(err);
    return () => {};
  }
}

async function fetchCollectionSafely<T>(
  collectionName: string,
  timeoutMs: number = 20000,
  options?: { rethrowQuotaError?: boolean; rethrowErrors?: boolean }
): Promise<T[]> {
  if (!db || !isFirebaseSyncAllowed()) return [];
  try {
    const fetchPromise = getDocs(collection(db, collectionName)).then((snap) =>
      snap.docs.map((d) => d.data() as T)
    );
    const timeoutPromise = new Promise<T[]>((resolve, reject) => {
      setTimeout(() => {
        if (options?.rethrowErrors) {
          reject(new Error(`Délai d’attente dépassé lors de la lecture Cloud (${collectionName}).`));
        } else {
          resolve([]);
        }
      }, timeoutMs);
    });
    return await Promise.race([fetchPromise, timeoutPromise]);
  } catch (err) {
    const info = handleFirestoreError(err, OperationType.LIST, collectionName);
    if ((options?.rethrowQuotaError || options?.rethrowErrors) && (info.isQuotaExceeded || isQuotaErrorObject(err))) {
      throw new Error(
        'Quota quotidien gratuit Firebase (Cloud Firestore) dépassé (Quota exceeded). Les lectures Cloud sont temporairement bloquées jusqu’à demain.'
      );
    }
    if (options?.rethrowErrors) {
      throw err instanceof Error ? err : new Error(info.error);
    }
    return [];
  }
}

export async function downloadAllFromFirebase() {
  if (!isFirebaseSyncAllowed()) {
    return {
      articles: [] as Article[],
      warehouses: [] as Warehouse[],
      stocks: [] as WarehouseStock[],
      movements: [] as StockMovement[],
      customers: [] as Customer[],
      sales: [] as Sale[],
      payments: [] as PaymentRecord[],
      cashSessions: [] as CashSession[],
      cashMovements: [] as CashMovement[],
      inventories: [] as InventorySession[],
      suppliers: [] as Supplier[],
      supplierOrders: [] as SupplierOrder[],
      quotes: [] as Quote[],
      returns: [] as SaleReturn[],
      pendingSales: [] as SavedSaleDraft[],
      replenishmentQueue: [] as ReplenishmentQueueItem[],
      companyInfoList: [] as CompanyInfo[],
      users: [] as UserProfile[],
    };
  }
  if (!isFirebaseAuthenticated()) {
    throw new Error(
      'Session Google Cloud non connectée. Veuillez vous connecter avec Google pour actualiser depuis Cloud Firestore.'
    );
  }

  const [
    articles,
    warehouses,
    stocks,
    movements,
    customers,
    sales,
    payments,
    cashSessions,
    cashMovements,
    inventories,
    suppliers,
    supplierOrders,
    quotes,
    returns,
    pendingSales,
    replenishmentQueue,
    companyInfoList,
    users,
  ] = await Promise.all([
    fetchCollectionSafely<Article>('articles', 20000, { rethrowErrors: true }),
    fetchCollectionSafely<Warehouse>('warehouses', 20000, { rethrowErrors: true }),
    fetchCollectionSafely<WarehouseStock>('stocks', 20000, { rethrowErrors: true }),
    fetchCollectionSafely<StockMovement>('movements', 20000, { rethrowErrors: true }),
    fetchCollectionSafely<Customer>('customers', 20000, { rethrowErrors: true }),
    fetchCollectionSafely<Sale>('sales', 20000, { rethrowErrors: true }),
    fetchCollectionSafely<PaymentRecord>('payments', 20000, { rethrowErrors: true }),
    fetchCollectionSafely<CashSession>('cashSessions', 20000, { rethrowErrors: true }),
    fetchCollectionSafely<CashMovement>('cashMovements', 20000, { rethrowErrors: true }),
    fetchCollectionSafely<InventorySession>('inventories', 20000, { rethrowErrors: true }),
    fetchCollectionSafely<Supplier>('suppliers', 20000, { rethrowErrors: true }),
    fetchCollectionSafely<SupplierOrder>('supplierOrders', 20000, { rethrowErrors: true }),
    fetchCollectionSafely<Quote>('quotes', 20000, { rethrowErrors: true }),
    fetchCollectionSafely<SaleReturn>('returns', 20000, { rethrowErrors: true }),
    fetchCollectionSafely<SavedSaleDraft>('pendingSales', 20000, { rethrowErrors: true }),
    fetchCollectionSafely<ReplenishmentQueueItem>('replenishmentQueue', 20000, { rethrowErrors: true }),
    fetchCollectionSafely<CompanyInfo>('companyInfo', 20000, { rethrowErrors: true }),
    fetchCollectionSafely<UserProfile>('users', 20000, { rethrowErrors: true }),
  ]);

  return {
    articles,
    warehouses,
    stocks,
    movements,
    customers,
    sales,
    payments,
    cashSessions,
    cashMovements,
    inventories,
    suppliers,
    supplierOrders,
    quotes,
    returns,
    pendingSales,
    replenishmentQueue,
    companyInfoList,
    users,
  };
}

export async function wipeCollectionFromFirebase(
  collectionName: string
): Promise<{ success: boolean; deletedCount: number; error?: string }> {
  if (!db || !isFirebaseSyncAllowed() || !collectionName) return { success: true, deletedCount: 0 };
  try {
    const snap = await getDocs(collection(db, collectionName));
    const docs = snap.docs;
    let deletedCount = 0;
    for (let i = 0; i < docs.length; i += 400) {
      const batch = writeBatch(db);
      const chunk = docs.slice(i, i + 400);
      chunk.forEach((d) => batch.delete(d.ref));
      await batch.commit();
      deletedCount += chunk.length;
    }
    return { success: true, deletedCount };
  } catch (err: any) {
    return {
      success: false,
      deletedCount: 0,
      error: err?.message || String(err),
    };
  }
}

export async function wipeAllFromFirebase(options?: {
  keepWarehouses?: boolean;
  wipeLegacyUsers?: boolean;
}): Promise<{ success: boolean; error?: string }> {
  if (!db || !isFirebaseSyncAllowed()) return { success: true };
  try {
    const cols = [
      'articles',
      'stocks',
      'movements',
      'customers',
      'sales',
      'payments',
      'cashSessions',
      'cashMovements',
      'inventories',
      'suppliers',
      'supplierOrders',
      'quotes',
      'returns',
      'replenishmentQueue',
      'pendingSales',
    ];
    if (!options?.keepWarehouses) cols.push('warehouses');

    await Promise.all(cols.map((cName) => wipeCollectionFromFirebase(cName)));
    return { success: true };
  } catch (err: any) {
    return { success: false, error: err?.message || String(err) };
  }
}

export async function saveUserToFirebase(user: UserProfile): Promise<boolean> {
  if (!canWriteToCloud({ ignoreQuotaSkip: true }) || !user?.id) return false;
  try {
    const safeId = user.id.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120);
    await setDoc(doc(db!, 'users', safeId), cleanForFirestore(user));
    return true;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `users/${user.id}`);
    return false;
  }
}

export async function deleteUserFromFirebase(userId: string): Promise<boolean> {
  if (!canWriteToCloud({ ignoreQuotaSkip: true }) || !userId) return false;
  try {
    const safeId = userId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120);
    await deleteDoc(doc(db!, 'users', safeId));
    return true;
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `users/${userId}`);
    return false;
  }
}

export async function downloadUsersFromFirebase(): Promise<UserProfile[]> {
  return fetchCollectionSafely<UserProfile>('users');
}

function normalizeEmailDocId(email?: string | null): string {
  return String(email || '').trim().toLowerCase();
}

export async function syncAuthorizedEmailToFirebase(user: UserProfile): Promise<boolean> {
  if (!db || !isFirebaseSyncAllowed() || !isFirebaseAuthenticated()) return false;
  const emailKey = normalizeEmailDocId(user?.email);
  if (!emailKey || !/^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/.test(emailKey)) return false;
  try {
    await setDoc(
      doc(db, 'authorizedEmails', emailKey),
      cleanForFirestore({
        email: emailKey,
        role: user.role,
        isActive: user.isActive !== false,
        userId: String(user.id || '').slice(0, 128),
        name: String(user.name || '').slice(0, 150),
        updatedAt: new Date().toISOString(),
      })
    );
    return true;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `authorizedEmails/${emailKey}`);
    return false;
  }
}

export async function deleteAuthorizedEmailFromFirebase(email: string): Promise<boolean> {
  if (!db || !isFirebaseSyncAllowed() || !isFirebaseAuthenticated()) return false;
  const emailKey = normalizeEmailDocId(email);
  if (!emailKey || !/^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/.test(emailKey)) return false;
  try {
    await deleteDoc(doc(db, 'authorizedEmails', emailKey));
    return true;
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `authorizedEmails/${emailKey}`);
    return false;
  }
}

export async function syncAllAuthorizedEmailsToFirebase(usersList: UserProfile[]): Promise<void> {
  if (!db || !isFirebaseSyncAllowed() || !isFirebaseAuthenticated() || !Array.isArray(usersList)) {
    return;
  }
  const seen = new Set<string>();
  for (const u of usersList) {
    const emailKey = normalizeEmailDocId(u?.email);
    if (!emailKey || seen.has(emailKey)) continue;
    seen.add(emailKey);
    await syncAuthorizedEmailToFirebase(u);
  }
}

