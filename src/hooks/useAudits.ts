import { useState, useEffect } from 'react';
import { collection, onSnapshot, query, orderBy, limit } from 'firebase/firestore';
import {
  db,
  handleFirestoreError,
  OperationType,
  isLocalFallbackActive,
  isFallbackFirestoreError,
  isQuotaExceededError,
  activateLocalFallback,
  ensureCloudAvailabilityChecked
} from '../lib/firebase';
import { sharedDb } from '../lib/sharedDb';

export interface AuditLog {
  id: string;
  itemCode: string;
  itemName: string;
  locationId: string;
  physicalCount: number;
  recordedQoh: number;
  variance: number;
  auditedAt: any;
  auditedBy: string;
}

export function useAudits(maxItems: number = 50) {
  const [audits, setAudits] = useState<AuditLog[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let activeUnsubscribe: (() => void) | null = null;
    let pollInterval: ReturnType<typeof setInterval> | null = null;
    let isDisposed = false;

    const mapAudits = (data: any[]): AuditLog[] => {
      const mapped: AuditLog[] = data.map((d: any) => ({
        ...d,
        auditedAt: d.auditedAt
          ? { toDate: () => new Date(d.auditedAt), seconds: Math.floor(new Date(d.auditedAt).getTime() / 1000) }
          : null
      }));
      mapped.sort((a, b) => {
        const dateA = a.auditedAt ? a.auditedAt.toDate().getTime() : 0;
        const dateB = b.auditedAt ? b.auditedAt.toDate().getTime() : 0;
        return dateB - dateA;
      });
      return mapped.slice(0, maxItems);
    };

    const loadSharedAudits = async () => {
      try {
        const data = await sharedDb.getAudits();
        if (!isDisposed) {
          setAudits(mapAudits(data));
          setError(null);
        }
      } catch (err: any) {
        if (!isDisposed) {
          setError(err.message || 'Failed to load local audits.');
        }
      } finally {
        if (!isDisposed) {
          setLoading(false);
        }
      }
    };

    const handleSyncUpdate = (e: Event) => {
      const customEvent = e as CustomEvent;
      if (customEvent.detail && customEvent.detail.type === 'audits') {
        if (customEvent.detail.data) {
          setAudits(mapAudits(customEvent.detail.data));
        } else if (isLocalFallbackActive()) {
          loadSharedAudits();
        }
      }
    };

    const startSharedMode = () => {
      if (activeUnsubscribe) {
        try { activeUnsubscribe(); } catch {}
        activeUnsubscribe = null;
      }
      window.addEventListener('sync-update', handleSyncUpdate);
      loadSharedAudits();
      if (!pollInterval) {
        pollInterval = setInterval(() => {
          const isSseConnected = typeof window !== 'undefined' && (window as any).__sseStatus?.connected;
          if (!isSseConnected) {
            loadSharedAudits();
          }
        }, 15000);
      }
    };

    const handleFallbackEvent = () => {
      startSharedMode();
    };
    window.addEventListener('firestore-fallback-activated', handleFallbackEvent);

    const initSubscription = async () => {
      if (isLocalFallbackActive() || !db) {
        startSharedMode();
        return;
      }

      const cloudAvailable = await ensureCloudAvailabilityChecked();
      if (isDisposed) return;

      if (!cloudAvailable || isLocalFallbackActive() || !db) {
        startSharedMode();
        return;
      }

      const auditsRef = collection(db, 'inventory_audits');
      const q = query(auditsRef, orderBy('auditedAt', 'desc'), limit(maxItems));

      activeUnsubscribe = onSnapshot(
        q,
        (snapshot) => {
          const items: AuditLog[] = [];
          snapshot.forEach((doc) => {
            items.push({ id: doc.id, ...doc.data() } as AuditLog);
          });
          if (!isDisposed) {
            setAudits(items);
            setError(null);
            setLoading(false);
          }
        },
        (err) => {
          if (isFallbackFirestoreError(err)) {
            console.warn('[Firestore Auto-Fallback] Switching audits to local server mode:', err.message);
            activateLocalFallback('client_audits_fallback', isQuotaExceededError(err));
            startSharedMode();
            return;
          }

          if (!isDisposed) {
            setError(err.message);
            setLoading(false);
          }
          handleFirestoreError(err, OperationType.LIST, 'inventory_audits');
        }
      );
    };

    initSubscription();

    return () => {
      isDisposed = true;
      if (activeUnsubscribe) {
        try { activeUnsubscribe(); } catch {}
      }
      if (pollInterval) clearInterval(pollInterval);
      window.removeEventListener('sync-update', handleSyncUpdate);
      window.removeEventListener('firestore-fallback-activated', handleFallbackEvent);
    };
  }, [maxItems]);

  return { audits, loading, error };
}
