import { useState, useEffect, useMemo, useCallback } from 'react';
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
let pollingInterval: ReturnType<typeof setInterval> | null = null;
let globalListenersAttached = false;
let isFetchingShared = false;

function notifySubscribers() {
  subscribers.forEach(cb => cb());
}

async function loadFromServerCache(showLoading = false) {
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
    console.warn('Server cache medications fetch failed:', err?.message || err);
    sharedState.error = err?.message || 'Failed to load medications.';
  } finally {
    sharedState.loading = false;
    sharedState.isSyncing = false;
    isFetchingShared = false;
    notifySubscribers();
  }
}

function startPolling() {
  if (pollingInterval) return;
  pollingInterval = setInterval(() => {
    const isSseConnected = typeof window !== 'undefined' && (window as any).__sseStatus?.connected;
    if (!isSseConnected) {
      loadFromServerCache(false);
    }
  }, 15000);
}

function stopPolling() {
  if (pollingInterval) {
    clearInterval(pollingInterval);
    pollingInterval = null;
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
    } else {
      loadFromServerCache(false);
    }
  }
}

function handleFallbackActivatedEvent(e: Event) {
  const detail = (e as CustomEvent)?.detail;
  if (detail?.isQuota) {
    sharedState.isQuotaFallback = true;
    notifySubscribers();
  }
}

function handleCloudRecoveredEvent() {
  if (sharedState.isQuotaFallback) {
    sharedState.isQuotaFallback = false;
    notifySubscribers();
  }
}

function ensureGlobalWindowListeners() {
  if (typeof window === 'undefined' || globalListenersAttached) return;
  globalListenersAttached = true;
  window.addEventListener('sync-update', handleSyncUpdateEvent);
  window.addEventListener('firestore-fallback-activated', handleFallbackActivatedEvent);
  window.addEventListener('firestore-cloud-recovered', handleCloudRecoveredEvent);
}

function ensureSubscription() {
  ensureGlobalWindowListeners();
  startPolling();
  if (!sharedState.hasInitialData) {
    loadFromServerCache(false);
  }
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
        stopPolling();
      }
    };
  }, []);

  const refresh = useCallback(async (showLoading = false) => {
    await loadFromServerCache(showLoading);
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
