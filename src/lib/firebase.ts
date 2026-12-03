import { initializeApp, getApp, getApps } from 'firebase/app';
import { getAuth, GoogleAuthProvider } from 'firebase/auth';
import { initializeFirestore, doc, getDocFromServer, setLogLevel } from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';
import { storage, sessionStorage } from './storage';

if (typeof window !== 'undefined') {
  try {
    setLogLevel('error');
  } catch {}
}

// Check if user manually opted to use Local Server Mode or if Firestore is over quota
const checkQuotaOver = () => {
  if (typeof window !== 'undefined') {
    // Clear legacy permanent local storage fallback so they aren't stuck across sessions
    if (storage.getItem('firestore_fallback') === 'true') {
      storage.removeItem('firestore_fallback');
    }

    return sessionStorage.getItem('firestore_fallback') === 'true';
  }
  return false;
};

export const isFallbackMode = checkQuotaOver();

// Initialize Firebase only if config is valid and not in local fallback mode
const isConfigValid = firebaseConfig && firebaseConfig.apiKey && firebaseConfig.apiKey !== "" && !isFallbackMode;

export const app = isConfigValid 
  ? (getApps().length > 0 ? getApp() : initializeApp(firebaseConfig))
  : null;

export const db = app 
  ? initializeFirestore(app, {}, firebaseConfig.firestoreDatabaseId) 
  : null;
export const auth = app ? getAuth(app) : null;
export const googleProvider = new GoogleAuthProvider();

// Offline persistence is disabled to prevent sticky offline write queue stream exhaustion in iframe environments

export function isFallbackFirestoreError(error: unknown): boolean {
  const errMsg = error instanceof Error ? error.message : String(error || '');
  const lowerMsg = errMsg.toLowerCase();
  const code = (error as any)?.code;
  return (
    lowerMsg.includes('quota') ||
    lowerMsg.includes('limit') ||
    lowerMsg.includes('exhausted') ||
    lowerMsg.includes('resource_exhausted') ||
    lowerMsg.includes('unavailable') ||
    lowerMsg.includes('could not reach') ||
    lowerMsg.includes('offline') ||
    lowerMsg.includes('timeout') ||
    lowerMsg.includes('permission_denied') ||
    lowerMsg.includes('permission-denied') ||
    lowerMsg.includes('insufficient permissions') ||
    code === 'unavailable' ||
    code === 'resource-exhausted' ||
    code === 'permission-denied'
  );
}

export function isQuotaExceededError(error: unknown): boolean {
  const errMsg = error instanceof Error ? error.message : String(error || '');
  const lowerMsg = errMsg.toLowerCase();
  const code = (error as any)?.code;
  return (
    lowerMsg.includes('quota') ||
    lowerMsg.includes('exhausted') ||
    lowerMsg.includes('resource_exhausted') ||
    lowerMsg.includes('free daily read units') ||
    code === 'resource-exhausted'
  );
}

export function isLocalFallbackActive(): boolean {
  if (typeof window === 'undefined') return !db;
  return !db || sessionStorage.getItem('firestore_fallback') === 'true';
}

let fallbackDispatched = false;
let cloudCheckConfirmed: boolean | null = null;
let cloudCheckPromise: Promise<boolean> | null = null;

export function activateLocalFallback(reason: string, isQuota = false): void {
  cloudCheckConfirmed = false;
  if (typeof window === 'undefined') return;
  try {
    sessionStorage.setItem('firestore_fallback', 'true');
    if (isQuota) {
      sessionStorage.setItem('firestore_quota_exceeded', 'true');
    }
    if (!fallbackDispatched) {
      fallbackDispatched = true;
      window.dispatchEvent(new CustomEvent('firestore-fallback-activated', { detail: { reason, isQuota } }));
    }
  } catch (e) {
    console.warn('Failed to activate local fallback:', e);
  }
}

export function clearLocalFallback(): void {
  fallbackDispatched = false;
  if (db) {
    cloudCheckConfirmed = true;
  }
  if (typeof window === 'undefined') return;
  try {
    const hadFallback =
      sessionStorage.getItem('firestore_fallback') === 'true' ||
      sessionStorage.getItem('firestore_quota_exceeded') === 'true' ||
      sessionStorage.getItem('server_fallback') === 'true';

    sessionStorage.removeItem('firestore_fallback');
    sessionStorage.removeItem('firestore_quota_exceeded');
    sessionStorage.removeItem('server_fallback');

    if (hadFallback) {
      window.dispatchEvent(new CustomEvent('firestore-cloud-recovered'));
    }
  } catch (e) {
    console.warn('Failed to clear local fallback:', e);
  }
}

/**
 * Checks /api/system/metadata before allowing browser Firestore listeners/queries
 * so a newly opened tab doesn't fire doomed Firestore requests when the server
 * already knows quota is exceeded or Firestore is in fallback mode.
 */
export async function ensureCloudAvailabilityChecked(): Promise<boolean> {
  if (typeof window === 'undefined') return !!db;
  if (!db || isLocalFallbackActive()) {
    cloudCheckConfirmed = false;
    return false;
  }
  if (cloudCheckConfirmed !== null) {
    return cloudCheckConfirmed && !isLocalFallbackActive();
  }
  if (cloudCheckPromise) {
    return cloudCheckPromise;
  }

  cloudCheckPromise = (async () => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 2500);
    try {
      const res = await fetch('/api/system/metadata', { signal: controller.signal });
      if (res.ok) {
        const data = await res.json();
        if (data?.quotaExceeded || data?.firebaseActive === false) {
          activateLocalFallback(
            data.quotaExceeded ? 'server_quota_exceeded' : 'server_fallback_active',
            !!data.quotaExceeded
          );
          cloudCheckConfirmed = false;
          return false;
        }
        cloudCheckConfirmed = true;
        return !isLocalFallbackActive();
      }
    } catch {
      // Metadata check timed out or failed transiently; allow normal connection test/fallback
    } finally {
      clearTimeout(timer);
      cloudCheckPromise = null;
    }
    return !isLocalFallbackActive();
  })();

  return cloudCheckPromise;
}

// Connection test - Runs only after verifying the server is not already in quota/fallback mode
async function testConnection() {
  const cloudAvailable = await ensureCloudAvailabilityChecked();
  if (!cloudAvailable || !app || !db || isLocalFallbackActive()) {
    return;
  }

  try {
    // Attempt to fetch from server with a timeout to prevent hanging when offline/exhausted
    const connectionPromise = getDocFromServer(doc(db, 'system', 'metadata'));
    const timeoutPromise = new Promise<never>((_, reject) => 
      setTimeout(() => reject(new Error('Connection timeout - Firestore service took too long to respond')), 4500)
    );
    
    await Promise.race([connectionPromise, timeoutPromise]);
    console.log("Firebase connection active");
  } catch (error: any) {
    const errMsg = error?.message || String(error);
    if (isFallbackFirestoreError(error)) {
      console.warn("[Firestore Auto-Fallback] Startup connection test failed. Activating in-place local fallback:", errMsg);
      activateLocalFallback("startup_connection_failed", isQuotaExceededError(error));
    }
  }
}

if (isConfigValid) {
  testConnection();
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
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
  }
}

export function handleFirestoreError(error: unknown, operationType: OperationType, path: string | null) {
  const errMsg = error instanceof Error ? error.message : String(error);
  const isFallbackTrigger = isFallbackFirestoreError(error);

  if (isFallbackTrigger) {
    console.warn("[Firestore Auto-Fallback] Firestore operation triggered local fallback:", errMsg);
    activateLocalFallback("client_critical_fallback_" + operationType, isQuotaExceededError(error));
    return;
  }

  const errInfo: FirestoreErrorInfo = {
    error: errMsg,
    authInfo: {
      userId: auth ? auth.currentUser?.uid : null,
      email: auth ? auth.currentUser?.email : null,
      emailVerified: auth ? auth.currentUser?.emailVerified : null,
    },
    operationType,
    path
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}
