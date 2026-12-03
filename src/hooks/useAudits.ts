import { useState, useEffect } from 'react';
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
          setError(err.message || 'Failed to load audits.');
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
        if (Array.isArray(customEvent.detail.data)) {
          setAudits(mapAudits(customEvent.detail.data));
          setError(null);
          setLoading(false);
        } else {
          loadSharedAudits();
        }
      }
    };

    window.addEventListener('sync-update', handleSyncUpdate);
    loadSharedAudits();
    pollInterval = setInterval(() => {
      const isSseConnected = typeof window !== 'undefined' && (window as any).__sseStatus?.connected;
      if (!isSseConnected) {
        loadSharedAudits();
      }
    }, 15000);

    return () => {
      isDisposed = true;
      if (pollInterval) clearInterval(pollInterval);
      window.removeEventListener('sync-update', handleSyncUpdate);
    };
  }, [maxItems]);

  return { audits, loading, error };
}
