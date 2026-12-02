import { useState, useEffect } from 'react';
import { doc, onSnapshot, setDoc, serverTimestamp } from 'firebase/firestore';
import {
  db,
  isLocalFallbackActive,
  isFallbackFirestoreError,
  isQuotaExceededError,
  activateLocalFallback,
  ensureCloudAvailabilityChecked
} from './firebase';
import { localDb } from './localStorageDb';
import { storage, sessionStorage, safeReload } from './storage';

export function useSystemMetadata() {
  const [lastUpdate, setLastUpdate] = useState<string | null>(() => {
    return storage.getItem('aw_pharmacy_last_update') || localDb.getLastUpdateTime();
  });
  const [isMesaieedHidden, setIsMesaieedHidden] = useState<boolean>(() => {
    return storage.getItem('aw_pharmacy_hide_mesaieed') === 'true';
  });
  const [isCloudActive, setIsCloudActive] = useState<boolean>(() => !isLocalFallbackActive());

  const setMesaieedHidden = async (hidden: boolean) => {
    try {
      storage.setItem('aw_pharmacy_hide_mesaieed', hidden ? 'true' : 'false');
      setIsMesaieedHidden(hidden);
      window.dispatchEvent(new Event('local-storage-update'));

      if (db && !isLocalFallbackActive()) {
        const metaRef = doc(db, 'system', 'metadata');
        await setDoc(metaRef, {
          isMesaieedHidden: hidden,
          lastSettingUpdate: serverTimestamp()
        }, { merge: true });
      } else {
        await fetch('/api/system/metadata/settings', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ isMesaieedHidden: hidden })
        }).catch(err => console.warn('Failed to sync setting to server:', err));
      }
    } catch (e) {
      console.warn('Failed to set Mesaieed hidden setting:', e);
    }
  };

  useEffect(() => {
    const fetchMetadata = () => {
      fetch('/api/system/metadata')
        .then(res => {
          if (res.ok) return res.json();
          throw new Error('Failed to fetch metadata');
        })
        .then(data => {
          if (data && data.quotaExceeded) {
            setIsCloudActive(false);
            activateLocalFallback('server_quota_exceeded', true);
          } else if (data && data.firebaseActive !== undefined) {
            setIsCloudActive(!!data.firebaseActive && !isLocalFallbackActive());
          }

          if (data && data.lastDataUpdate) {
            const dateObj = new Date(data.lastDataUpdate);
            const timestamp = dateObj.toISOString();
            
            const serverCloudActive = data.firebaseActive !== false;
            const isManualLocal = isLocalFallbackActive();
            
            if (serverCloudActive && !isManualLocal) {
              storage.setItem('aw_pharmacy_last_update', timestamp);
              setLastUpdate(timestamp);
            } else {
              const localTime = localDb.getLastUpdateTime();
              if (!localTime || new Date(timestamp) > new Date(localTime)) {
                storage.setItem('aw_pharmacy_last_update', timestamp);
                setLastUpdate(timestamp);
              } else {
                setLastUpdate(localTime);
              }
            }
          }
          if (data && data.isMesaieedHidden !== undefined) {
            const hidden = !!data.isMesaieedHidden;
            if (storage.getItem('aw_pharmacy_hide_mesaieed') !== (hidden ? 'true' : 'false')) {
              storage.setItem('aw_pharmacy_hide_mesaieed', hidden ? 'true' : 'false');
              setIsMesaieedHidden(hidden);
            }
          }

          const isDevOrIframe = typeof window !== 'undefined' && 
            (window.location.hostname === 'localhost' || 
             window.location.hostname.includes('127.0.0.1') || 
             window.location.hostname.includes('.run.app') || 
             window.self !== window.top);

          if (data && data.firebaseActive === false && !isLocalFallbackActive() && !isDevOrIframe) {
            console.warn("[Firebase Auto-Fallback] Server is running in local storage mode. Switching client to match.");
            sessionStorage.setItem('server_fallback', 'true');
            activateLocalFallback("server_fallback_triggered", !!data.quotaExceeded);
            return;
          } else if (data && data.firebaseActive === true && !data.quotaExceeded && !db && sessionStorage.getItem('server_fallback') === 'true') {
            console.info("[Firebase Auto-Recovery] Server's Firestore is active. Switching client back to Cloud DB Mode.");
            sessionStorage.removeItem('firestore_fallback');
            sessionStorage.removeItem('firestore_quota_exceeded');
            sessionStorage.removeItem('server_fallback');
            safeReload("server_recovery_triggered");
            return;
          }
        })
        .catch(err => console.warn('Error fetching metadata:', err));
    };

    fetchMetadata();
    const interval = setInterval(fetchMetadata, 10000);
    return () => clearInterval(interval);
  }, []);

  useEffect(() => {
    const handleLocalUpdate = () => {
      setLastUpdate(storage.getItem('aw_pharmacy_last_update') || localDb.getLastUpdateTime());
      setIsMesaieedHidden(storage.getItem('aw_pharmacy_hide_mesaieed') === 'true');
    };
    window.addEventListener('local-storage-update', handleLocalUpdate);

    const handleSyncUpdate = (e: Event) => {
      const customEvent = e as CustomEvent;
      if (customEvent.detail && customEvent.detail.type === 'metadata') {
        const data = customEvent.detail.data;
        if (data && data.firebaseActive !== undefined) {
          setIsCloudActive(!!data.firebaseActive && !isLocalFallbackActive());
        }

        if (data && data.lastDataUpdate) {
          try {
            const timestamp = new Date(data.lastDataUpdate).toISOString();
            const serverCloudActive = data.firebaseActive !== false;
            const isManualLocal = isLocalFallbackActive();

            if (serverCloudActive && !isManualLocal) {
              storage.setItem('aw_pharmacy_last_update', timestamp);
              setLastUpdate(timestamp);
            } else {
              const localTime = localDb.getLastUpdateTime();
              if (!localTime || new Date(timestamp) > new Date(localTime)) {
                storage.setItem('aw_pharmacy_last_update', timestamp);
                setLastUpdate(timestamp);
              } else {
                setLastUpdate(localTime);
              }
            }
          } catch (err) {
            console.error('Error parsing SSE metadata timestamp:', err);
          }
        }
        if (data && data.isMesaieedHidden !== undefined) {
          const hidden = !!data.isMesaieedHidden;
          storage.setItem('aw_pharmacy_hide_mesaieed', hidden ? 'true' : 'false');
          setIsMesaieedHidden(hidden);
        }
      }
    };
    window.addEventListener('sync-update', handleSyncUpdate);

    let isDisposed = false;
    let unsubscribe: (() => void) | null = null;
    const stopFirestoreListener = () => {
      if (unsubscribe) {
        try { unsubscribe(); } catch {}
        unsubscribe = null;
      }
    };

    const handleFallbackActivated = () => {
      setIsCloudActive(false);
      stopFirestoreListener();
    };
    window.addEventListener('firestore-fallback-activated', handleFallbackActivated);

    const startMetadataListener = async () => {
      if (!db || isLocalFallbackActive()) return;
      const cloudAvailable = await ensureCloudAvailabilityChecked();
      if (isDisposed || !cloudAvailable || !db || isLocalFallbackActive()) return;

      const metaRef = doc(db, 'system', 'metadata');
      unsubscribe = onSnapshot(metaRef, (snapshot) => {
        if (snapshot.exists()) {
          const data = snapshot.data({ serverTimestamps: 'estimate' });
          if (data.lastDataUpdate) {
            try {
              const dateObj = (data.lastDataUpdate as any).toDate ? data.lastDataUpdate.toDate() : new Date(data.lastDataUpdate);
              const timestamp = dateObj.toISOString();
              
              storage.setItem('aw_pharmacy_last_update', timestamp);
              setLastUpdate(timestamp);
            } catch (e) {
              console.error('Error parsing metadata timestamp:', e);
            }
          }
          if (data.isMesaieedHidden !== undefined) {
            const hidden = !!data.isMesaieedHidden;
            if (storage.getItem('aw_pharmacy_hide_mesaieed') !== (hidden ? 'true' : 'false')) {
              storage.setItem('aw_pharmacy_hide_mesaieed', hidden ? 'true' : 'false');
              setIsMesaieedHidden(hidden);
            }
          }
        }
      }, (err) => {
        console.warn('Metadata listener error:', err);
        if (isFallbackFirestoreError(err)) {
          console.warn("[Firestore Auto-Fallback] Metadata listener triggered local fallback:", err.message);
          setIsCloudActive(false);
          activateLocalFallback("client_metadata_fallback", isQuotaExceededError(err));
          stopFirestoreListener();
        }
      });
    };

    startMetadataListener();

    return () => {
      isDisposed = true;
      window.removeEventListener('local-storage-update', handleLocalUpdate);
      window.removeEventListener('sync-update', handleSyncUpdate);
      window.removeEventListener('firestore-fallback-activated', handleFallbackActivated);
      stopFirestoreListener();
    };
  }, [db]);

  return { lastUpdate, isMesaieedHidden, setMesaieedHidden, isCloudActive };
}
