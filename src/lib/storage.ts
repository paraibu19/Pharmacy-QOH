

// Purge any oversized legacy cookies that cause Google Cloud Run 400 Bad Request
export function purgeOversizedStorageCookies(): void {
  if (typeof document === 'undefined') return;
  try {
    const cookies = document.cookie.split(';');
    for (const c of cookies) {
      const name = c.split('=')[0]?.trim();
      if (name && (name.startsWith('storage_backup_') || name.startsWith('session_backup_') || name.length > 50)) {
        document.cookie = `${name}=; expires=Thu, 01 Jan 1970 00:00:00 UTC; path=/; SameSite=None; Secure`;
        document.cookie = `${name}=; expires=Thu, 01 Jan 1970 00:00:00 UTC; path=/; SameSite=Lax`;
        document.cookie = `${name}=; expires=Thu, 01 Jan 1970 00:00:00 UTC; path=/;`;
      }
    }
  } catch (e) {}
}

if (typeof window !== 'undefined') {
  purgeOversizedStorageCookies();
}

// Safe localStorage wrapper with memory fallback (never write large data to cookies!)
export const storage = {
  isAvailable(): boolean {
    try {
      const testKey = '__storage_test__';
      window.localStorage.setItem(testKey, testKey);
      window.localStorage.removeItem(testKey);
      return true;
    } catch (e) {
      return false;
    }
  },

  getItem(key: string): string | null {
    try {
      const localVal = window.localStorage.getItem(key);
      if (localVal !== null) return localVal;
    } catch (e) {
      console.warn('localStorage is not available:', e);
    }
    
    return (window as any).__mem_storage?.[key] || null;
  },

  setItem(key: string, value: string): void {
    try {
      window.localStorage.setItem(key, value);
    } catch (e) {
      console.warn('localStorage is not available:', e);
    }
    
    if (!(window as any).__mem_storage) (window as any).__mem_storage = {};
    (window as any).__mem_storage[key] = value;
  },

  removeItem(key: string): void {
    try {
      window.localStorage.removeItem(key);
    } catch (e) {
      console.warn('localStorage is not available:', e);
    }
    
    if ((window as any).__mem_storage) delete (window as any).__mem_storage[key];
  }
};

// Safe sessionStorage wrapper for sandbox iframes
export const sessionStorage = {
  isAvailable(): boolean {
    try {
      const testKey = '__session_storage_test__';
      window.sessionStorage.setItem(testKey, testKey);
      window.sessionStorage.removeItem(testKey);
      return true;
    } catch (e) {
      return false;
    }
  },

  getItem(key: string): string | null {
    try {
      const sessionVal = window.sessionStorage.getItem(key);
      if (sessionVal !== null) return sessionVal;
    } catch (e) {
      console.warn('sessionStorage is not available:', e);
    }
    
    return (window as any).__mem_session_storage?.[key] || null;
  },

  setItem(key: string, value: string): void {
    try {
      window.sessionStorage.setItem(key, value);
    } catch (e) {
      console.warn('sessionStorage is not available:', e);
    }
    
    if (!(window as any).__mem_session_storage) (window as any).__mem_session_storage = {};
    (window as any).__mem_session_storage[key] = value;
  },

  removeItem(key: string): void {
    try {
      window.sessionStorage.removeItem(key);
    } catch (e) {
      console.warn('sessionStorage is not available:', e);
    }
    
    if ((window as any).__mem_session_storage) delete (window as any).__mem_session_storage[key];
  }
};

export function safeReload(reason: string): void {
  if (typeof window === 'undefined') return;
  try {
    const now = Date.now();
    const lastReload = Number(sessionStorage.getItem('last_auto_reload_time') || 0);
    if (now - lastReload < 15000) {
      console.error(`[Safeguard] Prevented rapid reload loop for: ${reason}. Last reload was ${(now - lastReload)/1000}s ago.`);
      return;
    }
    sessionStorage.setItem('last_auto_reload_time', String(now));
    console.warn(`[Safeguard] Auto-reloading page: ${reason}`);
    window.location.reload();
  } catch (e) {
    console.error('safeReload failed:', e);
    window.location.reload();
  }
}


