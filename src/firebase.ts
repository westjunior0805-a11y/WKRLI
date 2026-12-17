import { initializeApp, getApps, getApp } from 'firebase/app';
import {
  getAuth,
  signInWithPopup,
  GoogleAuthProvider,
  onAuthStateChanged,
  connectAuthEmulator,
  User,
} from 'firebase/auth';
import {
  initializeFirestore,
  getFirestore,
  connectFirestoreEmulator,
  setLogLevel,
  LogLevel,
  doc,
  getDocFromServer,
  persistentLocalCache,
  persistentMultipleTabManager,
  Firestore,
} from 'firebase/firestore';
import defaultAppletConfig from '../firebase-applet-config.json';

// Use 'warn' by default so real Firestore permission/index/network anomalies are visible in console,
// while remaining overridable via VITE_FIREBASE_LOG_LEVEL ('debug' | 'error' | 'silent' | 'warn').
try {
  const rawLevel = ((import.meta.env.VITE_FIREBASE_LOG_LEVEL as string | undefined) || 'warn')
    .trim()
    .toLowerCase();
  const validLevels: LogLevel[] = ['debug', 'error', 'silent', 'warn'];
  const effectiveLevel: LogLevel = validLevels.includes(rawLevel as LogLevel)
    ? (rawLevel as LogLevel)
    : 'warn';
  setLogLevel(effectiveLevel);
} catch {
  // Ignore if unsupported
}

export type FirebaseEnvironmentMode = 'AI_STUDIO_DEMO' | 'DEPLOYED_APP';

export interface FirebaseEnvironmentInfo {
  mode: FirebaseEnvironmentMode;
  label: string;
  projectId: string;
  firestoreDatabaseId: string;
  authDomain: string;
  storageBucket: string;
  isAiStudioPreview: boolean;
  isSyncAllowed: boolean;
  mismatchError: null;
}

/**
 * Séparation stricte AI Studio vs Application Déployée :
 * Dans Google AI Studio (aperçu dev/partagé ou localhost), Firebase est totalement
 * déconnecté (aucune initialisation SDK, aucune lecture/écriture Cloud Firestore).
 * Seule l'application déployée (Vercel, Firebase Hosting, domaine de production)
 * se connecte à Cloud Firestore et synchronise les données réelles.
 */
export function isAiStudioPreviewEnvironment(): boolean {
  if (typeof window === 'undefined') return false;
  const host = (window.location.hostname || '').toLowerCase();
  const href = (window.location.href || '').toLowerCase();
  const referrer = (typeof document !== 'undefined' ? document.referrer || '' : '').toLowerCase();

  if (
    host.startsWith('ais-dev-') ||
    host.startsWith('ais-pre-') ||
    host.includes('aistudio.google.com') ||
    host.includes('googleusercontent.com') ||
    host.includes('webcontainer') ||
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === '0.0.0.0'
  ) {
    return true;
  }

  if (referrer.includes('aistudio.google.com') || href.includes('aistudio.google.com')) {
    return true;
  }

  return false;
}

const useFirebaseEmulator =
  String(import.meta.env.VITE_USE_FIREBASE_EMULATOR || '').trim().toLowerCase() === 'true';
const configuredAppEnv = String(import.meta.env.VITE_APP_ENV || '').trim().toUpperCase();

// Read Vite environment variables if configured, otherwise use firebase-applet-config.json directly
const envApiKey = (import.meta.env.VITE_FIREBASE_API_KEY || '').trim();
const envAuthDomain = (import.meta.env.VITE_FIREBASE_AUTH_DOMAIN || '').trim();
const envProjectId = (import.meta.env.VITE_FIREBASE_PROJECT_ID || '').trim();
const envStorageBucket = (import.meta.env.VITE_FIREBASE_STORAGE_BUCKET || '').trim();
const envMessagingSenderId = (import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID || '').trim();
const envAppId = (import.meta.env.VITE_FIREBASE_APP_ID || '').trim();
const envDatabaseId = (import.meta.env.VITE_FIREBASE_DATABASE_ID || '').trim();

const defaultDatabaseId = (defaultAppletConfig as { firestoreDatabaseId?: string })
  .firestoreDatabaseId;

const hasCompleteEnvConfig = Boolean(envApiKey && envProjectId && envAppId);

const resolvedFirebaseConfig = hasCompleteEnvConfig
  ? {
      apiKey: envApiKey,
      authDomain: envAuthDomain || `${envProjectId}.firebaseapp.com`,
      projectId: envProjectId,
      storageBucket: envStorageBucket || `${envProjectId}.firebasestorage.app`,
      messagingSenderId: envMessagingSenderId,
      appId: envAppId,
      // Si VITE_FIREBASE_DATABASE_ID n'est pas défini dans Vercel, utiliser automatiquement
      // le firestoreDatabaseId de firebase-applet-config.json pour éviter de pointer vers une base (default) vide.
      firestoreDatabaseId:
        envDatabaseId && envDatabaseId !== '(default)'
          ? envDatabaseId
          : !envProjectId || envProjectId === defaultAppletConfig.projectId
          ? defaultDatabaseId
          : undefined,
    }
  : {
      ...defaultAppletConfig,
      firestoreDatabaseId: defaultDatabaseId,
    };

export function getFirebaseEnvironmentInfo(): FirebaseEnvironmentInfo {
  const isPreview = isAiStudioPreviewEnvironment();
  const projectId = resolvedFirebaseConfig.projectId || 'non-configure';
  const dbId = resolvedFirebaseConfig.firestoreDatabaseId || '(default)';

  if (isPreview) {
    return {
      mode: 'AI_STUDIO_DEMO',
      label: 'Firebase déconnecté (Aperçu Démo AI Studio)',
      projectId,
      firestoreDatabaseId: dbId,
      authDomain: resolvedFirebaseConfig.authDomain || '',
      storageBucket: resolvedFirebaseConfig.storageBucket || '',
      isAiStudioPreview: true,
      isSyncAllowed: false,
      mismatchError: null,
    };
  }

  const envSuffix = useFirebaseEmulator
    ? ' (Émulateur Local)'
    : configuredAppEnv === 'TEST' || configuredAppEnv === 'STAGING'
    ? ` (${configuredAppEnv})`
    : '';

  return {
    mode: 'DEPLOYED_APP',
    label: `Cloud Firestore Temps Réel Actif${envSuffix}`,
    projectId,
    firestoreDatabaseId: dbId,
    authDomain: resolvedFirebaseConfig.authDomain || '',
    storageBucket: resolvedFirebaseConfig.storageBucket || '',
    isAiStudioPreview: false,
    isSyncAllowed: true,
    mismatchError: null,
  };
}

export function isFirebaseSyncAllowed(): boolean {
  return !isAiStudioPreviewEnvironment() || useFirebaseEmulator;
}

export function isFirebaseAuthenticated(): boolean {
  if (isAiStudioPreviewEnvironment()) {
    return Boolean(auth.currentUser);
  }
  const sdkUser = firebaseAuth?.currentUser;
  return Boolean(sdkUser && sdkUser.emailVerified);
}

export async function getFirebaseIdToken(forceRefresh: boolean = false): Promise<string | null> {
  if (isAiStudioPreviewEnvironment() || !firebaseAuth?.currentUser) {
    return null;
  }
  try {
    return await firebaseAuth.currentUser.getIdToken(forceRefresh);
  } catch {
    return null;
  }
}

export interface FirebaseUser {
  uid: string;
  email: string | null;
  displayName: string | null;
  photoURL: string | null;
  emailVerified?: boolean;
  isAnonymous?: boolean;
  tenantId?: string | null;
  providerData?: Array<{ providerId?: string | null; email?: string | null }>;
}

const isPreviewEnv = isAiStudioPreviewEnvironment() && !useFirebaseEmulator;
const app = isPreviewEnv
  ? null
  : getApps().length > 0
  ? getApp()
  : initializeApp(resolvedFirebaseConfig);
const firebaseAuth = app ? getAuth(app) : null;

const provider = new GoogleAuthProvider();
provider.setCustomParameters({
  prompt: 'select_account',
});

function createFirestoreInstance(firebaseApp: ReturnType<typeof initializeApp>): Firestore {
  const dbId = resolvedFirebaseConfig.firestoreDatabaseId;
  let instance: Firestore;
  try {
    instance = initializeFirestore(
      firebaseApp,
      {
        experimentalForceLongPolling: true,
        localCache: persistentLocalCache({
          tabManager: persistentMultipleTabManager(),
        }),
      },
      dbId
    );
  } catch {
    try {
      instance = initializeFirestore(
        firebaseApp,
        {
          experimentalForceLongPolling: true,
        },
        dbId
      );
    } catch {
      instance = dbId ? getFirestore(firebaseApp, dbId) : getFirestore(firebaseApp);
    }
  }

  if (useFirebaseEmulator) {
    try {
      const fsHost = (import.meta.env.VITE_FIRESTORE_EMULATOR_HOST || '127.0.0.1').trim();
      const fsPort = Number(import.meta.env.VITE_FIRESTORE_EMULATOR_PORT) || 8080;
      connectFirestoreEmulator(instance, fsHost, fsPort);
    } catch {
      // Ignore if emulator already connected
    }
  }

  return instance;
}

if (useFirebaseEmulator && firebaseAuth) {
  try {
    const authUrl = (import.meta.env.VITE_AUTH_EMULATOR_URL || 'http://127.0.0.1:9099').trim();
    connectAuthEmulator(firebaseAuth, authUrl, { disableWarnings: true });
  } catch {
    // Ignore if emulator already connected
  }
}

export const db: Firestore | null = app ? createFirestoreInstance(app) : null;
export const auth: { currentUser: FirebaseUser | null } = { currentUser: null };

const LOCAL_AUTH_STORAGE_KEY = 'equipstock_local_auth_user_v1';
const authListeners = new Set<(user: FirebaseUser | null) => void>();
let initialAuthResolved = isPreviewEnv || !firebaseAuth;
const authReadyListeners = new Set<(ready: boolean) => void>();

function markInitialAuthResolved() {
  if (!initialAuthResolved) {
    initialAuthResolved = true;
    authReadyListeners.forEach((cb) => {
      try {
        cb(true);
      } catch {
        // Ignore listener errors
      }
    });
  }
}

export function onFirebaseAuthReady(callback: (ready: boolean) => void): () => void {
  authReadyListeners.add(callback);
  callback(initialAuthResolved);
  return () => {
    authReadyListeners.delete(callback);
  };
}

function mapFirebaseSdkUser(u: User | null): FirebaseUser | null {
  if (!u) return null;
  return {
    uid: u.uid,
    email: u.email,
    displayName: u.displayName || u.email?.split('@')[0] || 'Utilisateur',
    photoURL: u.photoURL,
    emailVerified: u.emailVerified,
    isAnonymous: u.isAnonymous,
    tenantId: u.tenantId,
    providerData: (u.providerData || []).map((p) => ({
      providerId: p.providerId,
      email: p.email,
    })),
  };
}

function notifyAuthListeners(user: FirebaseUser | null) {
  auth.currentUser = user;
  authListeners.forEach((cb) => {
    try {
      cb(user);
    } catch {
      // Ignore listener errors
    }
  });
}

// On deployed hosts, keep auth.currentUser synchronized strictly with real Firebase Auth
if (firebaseAuth && !isPreviewEnv) {
  try {
    localStorage.removeItem(LOCAL_AUTH_STORAGE_KEY);
  } catch {
    // Ignore storage cleanup errors
  }
  onAuthStateChanged(firebaseAuth, (sdkUser: User | null) => {
    notifyAuthListeners(mapFirebaseSdkUser(sdkUser));
    markInitialAuthResolved();
  });
}

function loadStoredLocalUser(): FirebaseUser | null {
  if (!isPreviewEnv) {
    return auth.currentUser;
  }
  if (typeof window === 'undefined') return null;
  try {
    const raw = localStorage.getItem(LOCAL_AUTH_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as FirebaseUser;
    auth.currentUser = parsed;
    return parsed;
  } catch {
    return null;
  }
}

function saveStoredLocalUser(user: FirebaseUser | null) {
  if (isPreviewEnv && typeof window !== 'undefined') {
    try {
      if (user) {
        localStorage.setItem(LOCAL_AUTH_STORAGE_KEY, JSON.stringify(user));
      } else {
        localStorage.removeItem(LOCAL_AUTH_STORAGE_KEY);
      }
    } catch {
      // Ignore storage errors
    }
  }
  notifyAuthListeners(user);
}

let quotaExceeded = false;
const quotaListeners = new Set<(exceeded: boolean) => void>();

export function isQuotaErrorObject(error: unknown): boolean {
  const msg = (error instanceof Error ? error.message : String(error || '')).toLowerCase();
  const code =
    typeof error === 'object' && error !== null
      ? String((error as { code?: unknown }).code || '').toLowerCase()
      : '';
  return (
    code === 'resource-exhausted' ||
    code.includes('resource-exhausted') ||
    msg.includes('quota exceeded') ||
    msg.includes('resource_exhausted') ||
    msg.includes('resource-exhausted') ||
    msg.includes('free daily')
  );
}

export function setQuotaExceededFlag(val: boolean = true) {
  if (quotaExceeded !== val) {
    quotaExceeded = val;
    quotaListeners.forEach((cb) => {
      try {
        cb(quotaExceeded);
      } catch {
        // Ignore listener errors
      }
    });
  }
}

export function isQuotaExceeded(): boolean {
  return quotaExceeded;
}

export function subscribeToQuotaExceeded(cb: (exceeded: boolean) => void) {
  quotaListeners.add(cb);
  cb(quotaExceeded);
  return () => {
    quotaListeners.delete(cb);
  };
}

export function onAuthChanged(callback: (user: FirebaseUser | null) => void) {
  authListeners.add(callback);
  if (firebaseAuth && !isPreviewEnv) {
    const current = mapFirebaseSdkUser(firebaseAuth.currentUser) || auth.currentUser;
    callback(current);
  } else {
    const initialUser = loadStoredLocalUser();
    callback(initialUser);
  }
  return () => {
    authListeners.delete(callback);
  };
}

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  isQuotaExceeded?: boolean;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): FirestoreErrorInfo {
  const message = error instanceof Error ? error.message : String(error);
  const quotaHit = isQuotaErrorObject(error);
  if (quotaHit) {
    setQuotaExceededFlag(true);
  }
  const errInfo: FirestoreErrorInfo = {
    error: message,
    operationType,
    path,
    isQuotaExceeded: quotaHit,
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((p) => ({
          providerId: p.providerId,
          email: p.email,
        })) || [],
    },
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  return errInfo;
}

export async function testFirestoreConnection(timeoutMs: number = 4500): Promise<boolean> {
  if (!db || !isFirebaseSyncAllowed()) return false;
  try {
    const checkPromise = getDocFromServer(doc(db, 'test', 'connection')).then(() => true);
    const timeoutPromise = new Promise<boolean>((resolve) => {
      setTimeout(() => resolve(false), timeoutMs);
    });
    return await Promise.race([checkPromise, timeoutPromise]);
  } catch {
    return false;
  }
}

export async function signInWithGoogle(): Promise<{ user: FirebaseUser }> {
  if (isAiStudioPreviewEnvironment()) {
    const demoUser: FirebaseUser = {
      uid: 'demo_preview_user',
      email: 'demo@wkrli.local',
      displayName: 'Mode Démo AI Studio',
      photoURL: null,
      emailVerified: true,
    };
    saveStoredLocalUser(demoUser);
    return { user: demoUser };
  }

  if (!firebaseAuth) {
    throw new Error('Service d’authentification Firebase indisponible.');
  }

  try {
    const result = await signInWithPopup(firebaseAuth, provider);
    const mappedUser = mapFirebaseSdkUser(result.user);
    if (!mappedUser) {
      throw new Error('Impossible de récupérer le profil utilisateur Google.');
    }
    notifyAuthListeners(mappedUser);
    return { user: mappedUser };
  } catch (err: any) {
    const code = String(err?.code || '');
    const rawMessage = String(err?.message || '');
    if (code === 'auth/unauthorized-domain' || rawMessage.includes('auth/unauthorized-domain')) {
      const currentHost = typeof window !== 'undefined' ? window.location.hostname : 'ce domaine';
      const projectId = resolvedFirebaseConfig.projectId || 'fair-ability-gc70r';
      throw new Error(
        `Domaine non autorisé par Firebase Auth (auth/unauthorized-domain) : "${currentHost}". Ajoutez "${currentHost}" dans Firebase Console (${projectId}) → Authentication → Settings → Domaines autorisés.`
      );
    }
    if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
      throw new Error('Fenêtre de connexion Google fermée avant validation.');
    }
    if (code === 'auth/popup-blocked') {
      throw new Error('La fenêtre Google a été bloquée par le navigateur. Autorisez les pop-ups puis réessayez.');
    }
    throw new Error(rawMessage || 'Échec de la connexion Google.');
  }
}

export async function signInWithEmail(email: string, _pass: string): Promise<{ user: FirebaseUser }> {
  if (!isAiStudioPreviewEnvironment()) {
    throw new Error('Veuillez utiliser la connexion Google pour activer la synchronisation Cloud.');
  }
  const user: FirebaseUser = {
    uid: `demo_${email.replace(/[^a-zA-Z0-9]/g, '_')}`,
    email,
    displayName: email.split('@')[0],
    photoURL: null,
    emailVerified: true,
  };
  saveStoredLocalUser(user);
  return { user };
}

export async function signUpWithEmail(email: string, _pass: string): Promise<{ user: FirebaseUser }> {
  if (!isAiStudioPreviewEnvironment()) {
    throw new Error('Veuillez utiliser la connexion Google pour activer la synchronisation Cloud.');
  }
  const user: FirebaseUser = {
    uid: `demo_${email.replace(/[^a-zA-Z0-9]/g, '_')}`,
    email,
    displayName: email.split('@')[0],
    photoURL: null,
    emailVerified: true,
  };
  saveStoredLocalUser(user);
  return { user };
}

export async function logoutUser(): Promise<void> {
  try {
    if (firebaseAuth) {
      await firebaseAuth.signOut();
    }
  } catch {
    // Ignore
  }
  saveStoredLocalUser(null);
}

