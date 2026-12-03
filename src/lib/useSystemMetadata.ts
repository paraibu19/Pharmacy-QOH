import { useState, useEffect } from 'react';
import {
  isLocalFallbackActive,
  activateLocalFallback,
  clearLocalFallback
} from './firebase';
import { localDb } from './localStorageDb';
import { storage, sessionStorage } from './storage';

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

      await fetch('/api/system/metadata/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ isMesaieedHidden: hidden })
      }).catch(err => console.warn('Failed to sync setting to server:', err));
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
          const isManualLocal = typeof window !== 'undefined' && sessionStorage.getItem('manual_local_mode') === 'true';

          if (data && data.quotaExceeded) {
            setIsCloudActive(false);
            activateLocalFallback('server_quota_exceeded', true);
          } else if (data && data.firebaseActive === true && !data.quotaExceeded) {
            if (!isManualLocal) {
              clearLocalFallback();
              setIsCloudActive(true);
            } else {
              setIsCloudActive(false);
            }
          } else if (data && data.firebaseActive === false) {
            setIsCloudActive(false);
          }

          if (data && data.lastDataUpdate) {
            const dateObj = new Date(data.lastDataUpdate);
            const timestamp = dateObj.toISOString();

            const serverCloudActive = data.firebaseActive !== false && !data.quotaExceeded;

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
        const isManualLocal = typeof window !== 'undefined' && sessionStorage.getItem('manual_local_mode') === 'true';

        if (data && data.firebaseActive !== undefined) {
          setIsCloudActive(!!data.firebaseActive && !data.quotaExceeded && !isManualLocal);
        }

        if (data && data.lastDataUpdate) {
          try {
            const timestamp = new Date(data.lastDataUpdate).toISOString();
            const serverCloudActive = data.firebaseActive !== false && !data.quotaExceeded;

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

    const handleFallbackActivated = () => {
      setIsCloudActive(false);
    };
    const handleCloudRecovered = () => {
      const isManualLocal = typeof window !== 'undefined' && sessionStorage.getItem('manual_local_mode') === 'true';
      if (!isManualLocal) {
        setIsCloudActive(true);
      }
    };
    window.addEventListener('firestore-fallback-activated', handleFallbackActivated);
    window.addEventListener('firestore-cloud-recovered', handleCloudRecovered);

    return () => {
      window.removeEventListener('local-storage-update', handleLocalUpdate);
      window.removeEventListener('sync-update', handleSyncUpdate);
      window.removeEventListener('firestore-fallback-activated', handleFallbackActivated);
      window.removeEventListener('firestore-cloud-recovered', handleCloudRecovered);
    };
  }, []);

  return { lastUpdate, isMesaieedHidden, setMesaieedHidden, isCloudActive };
}
