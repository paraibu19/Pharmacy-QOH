import { useState, useEffect, useMemo, useCallback } from 'react';
import { collection, onSnapshot, query, orderBy, getDocs } from 'firebase/firestore';
import {
  db,
  auth,
  OperationType,
  isLocalFallbackActive,
  isFallbackFirestoreError,
  isQuotaExceededError,
  activateLocalFallback,
  ensureCloudAvailabilityChecked
} from '../lib/firebase';
import { Medication, PharmacyLocation } from '../types';
import { sharedDb } from '../lib/sharedDb';
import { localDb } from '../lib/localStorageDb';
import { sessionStorage } from '../lib/storage';

interface SharedMedsState {
  items: Medication[];
  loading: boolean;
  error: string | null;
  lastSynced: Date;
  isSyncing: boolean;
  isQuotaFallback: boolean;
  hasInitialData: boolean;
}

const sharedState: SharedMedsState = {
  items: [],
  loading: true,
  error: null,
  lastSynced: new Date(),
  isSyncing: false,
  isQuotaFallback: typeof window !== 'undefined' && sessionStorage.getItem('firestore_quota_exceeded') === 'true',
  hasInitialData: false
};

const subscribers = new Set<() => void>();
let activeCloudUnsubscribe: (() => void) | null = null;
let fallbackInterval: ReturnType<typeof setInterval> | null = null;
let globalListenersAttached = false;
let isFetchingShared = false;
let isStartingCloud = false;

function notifySubscribers() {
  subscribers.forEach(cb => cb());
}

async function loadFromSharedFallback(showLoading = false) {
  if (isFetchingShared) return;
  isFetchingShared = true;
  if (showLoading) {
    sharedState.isSyncing = true;
    notifySubscribers();
  }
  try {
    let items = await sharedDb.getMedications();
    if (!items || items.length === 0) {
      try {
        const localCached = localDb.getMedications();
        if (localCached && localCached.length > 0) {
          items = localCached;
        }
      } catch {}
    }
    items.sort((a, b) => (a.itemName || '').localeCompare(b.itemName || ''));
    sharedState.items = items;
    sharedState.lastSynced = new Date();
    sharedState.hasInitialData = true;
    sharedState.error = null;
  } catch (err: any) {
    console.warn('Shared fallback medications fetch failed:', err?.message || err);
    sharedState.error = err?.message || 'Failed to load medications.';
  } finally {
    sharedState.loading = false;
    sharedState.isSyncing = false;
    isFetchingShared = false;
    notifySubscribers();
  }
}

function stopCloudSubscription() {
  if (activeCloudUnsubscribe) {
    try {
      activeCloudUnsubscribe();
    } catch {}
    activeCloudUnsubscribe = null;
  }
}

function startFallbackPolling() {
  if (fallbackInterval) return;
  fallbackInterval = setInterval(() => {
    const isSseConnected = typeof window !== 'undefined' && (window as any).__sseStatus?.connected;
    if (!isSseConnected) {
      loadFromSharedFallback(false);
    }
  }, 15000);
}

function stopFallbackPolling() {
  if (fallbackInterval) {
    clearInterval(fallbackInterval);
    fallbackInterval = null;
  }
}

function handleSyncUpdateEvent(e: Event) {
  const customEvent = e as CustomEvent;
  if (customEvent.detail && customEvent.detail.type === 'medications') {
    if (Array.isArray(customEvent.detail.data)) {
      const items = [...(customEvent.detail.data as Medication[])];
      items.sort((a, b) => (a.itemName || '').localeCompare(b.itemName || ''));
      sharedState.items = items;
      sharedState.lastSynced = new Date();
      sharedState.hasInitialData = true;
      sharedState.loading = false;
      sharedState.error = null;
      notifySubscribers();
    } else if (isLocalFallbackActive()) {
      loadFromSharedFallback(false);
    }
  }
}

function handleFallbackActivatedEvent(e: Event) {
  const detail = (e as CustomEvent)?.detail;
  if (detail?.isQuota) {
    sharedState.isQuotaFallback = true;
  }
  stopCloudSubscription();
  startFallbackPolling();
  loadFromSharedFallback(false);
}

function ensureGlobalWindowListeners() {
  if (typeof window === 'undefined' || globalListenersAttached) return;
  globalListenersAttached = true;
  window.addEventListener('sync-update', handleSyncUpdateEvent);
  window.addEventListener('firestore-fallback-activated', handleFallbackActivatedEvent);
}

async function ensureSubscription() {
  ensureGlobalWindowListeners();

  if (isLocalFallbackActive() || !db) {
    stopCloudSubscription();
    startFallbackPolling();
    if (!sharedState.hasInitialData) {
      loadFromSharedFallback(false);
    }
    return;
  }

  if (activeCloudUnsubscribe || isStartingCloud) return;
  isStartingCloud = true;

  if (!sharedState.hasInitialData) {
    sharedState.loading = true;
    notifySubscribers();
  }

  const cloudAvailable = await ensureCloudAvailabilityChecked();
  isStartingCloud = false;

  if (subscribers.size === 0) return;

  if (!cloudAvailable || isLocalFallbackActive() || !db) {
    stopCloudSubscription();
    startFallbackPolling();
    if (!sharedState.hasInitialData) {
      loadFromSharedFallback(false);
    }
    return;
  }

  if (activeCloudUnsubscribe) return;

  stopFallbackPolling();

  const medsRef = collection(db, 'medications');
  const q = query(medsRef, orderBy('itemName', 'asc'));

  activeCloudUnsubscribe = onSnapshot(
    q,
    (snapshot) => {
      const items: Medication[] = [];
      snapshot.forEach((doc) => {
        items.push({ id: doc.id, ...doc.data() } as Medication);
      });
      sharedState.items = items;
      if (sharedState.hasInitialData) {
        sharedState.lastSynced = new Date();
      }
      sharedState.hasInitialData = true;
      sharedState.loading = false;
      sharedState.error = null;
      sharedState.isQuotaFallback = false;
      notifySubscribers();
    },
    (err) => {
      if (isFallbackFirestoreError(err)) {
        const isQuota = isQuotaExceededError(err);
        console.warn('[Firestore Auto-Fallback] Switching medications to local server mode:', err.message);
        sharedState.isQuotaFallback = isQuota || sharedState.isQuotaFallback;
        sharedState.error = null;
        activateLocalFallback('client_medications_fallback', isQuota);
        stopCloudSubscription();
        startFallbackPolling();
        loadFromSharedFallback(false);
        return;
      }

      console.error('Firestore onSnapshot error:', err);
      sharedState.error = err.message;
      sharedState.loading = false;
      const errInfo = {
        error: err.message,
        operationType: OperationType.LIST,
        path: 'medications',
        authInfo: {
          userId: auth?.currentUser?.uid,
          email: auth?.currentUser?.email,
        }
      };
      console.error('Firestore Error Details: ', JSON.stringify(errInfo));
      notifySubscribers();
    }
  );
}

export function useMedications(locationId?: PharmacyLocation) {
  const [, setTick] = useState(0);

  useEffect(() => {
    const onUpdate = () => setTick(t => t + 1);
    subscribers.add(onUpdate);
    ensureSubscription();

    return () => {
      subscribers.delete(onUpdate);
      if (subscribers.size === 0) {
        stopCloudSubscription();
        stopFallbackPolling();
      }
    };
  }, []);

  const refresh = useCallback(async (showLoading = false) => {
    if (showLoading) {
      sharedState.isSyncing = true;
      notifySubscribers();
    }

    const cloudAvailable = await ensureCloudAvailabilityChecked();
    if (!cloudAvailable || isLocalFallbackActive() || !db) {
      await loadFromSharedFallback(showLoading);
      return;
    }

    try {
      const medsRef = collection(db, 'medications');
      const q = query(medsRef, orderBy('itemName', 'asc'));
      const snap = await getDocs(q);
      const items: Medication[] = [];
      snap.forEach((doc) => {
        items.push({ id: doc.id, ...doc.data() } as Medication);
      });
      sharedState.items = items;
      sharedState.lastSynced = new Date();
      sharedState.hasInitialData = true;
      sharedState.error = null;
      sharedState.isQuotaFallback = false;
    } catch (err: any) {
      if (isFallbackFirestoreError(err)) {
        const isQuota = isQuotaExceededError(err);
        console.warn('Manual Firestore refresh hit fallback trigger, using local server:', err?.message);
        sharedState.isQuotaFallback = isQuota || sharedState.isQuotaFallback;
        activateLocalFallback('manual_refresh_fallback', isQuota);
        await loadFromSharedFallback(showLoading);
        return;
      }
      console.warn('Manual Firestore refresh failed:', err);
    } finally {
      sharedState.isSyncing = false;
      notifySubscribers();
    }
  }, []);

  const medications = useMemo(() => {
    if (!locationId) return sharedState.items;
    return sharedState.items.filter(m => m.locationId === locationId);
  }, [locationId, sharedState.items]);

  return {
    medications,
    loading: sharedState.loading,
    error: sharedState.error,
    refresh,
    lastSynced: sharedState.lastSynced,
    isSyncing: sharedState.isSyncing,
    isQuotaFallback: sharedState.isQuotaFallback
  };
}
