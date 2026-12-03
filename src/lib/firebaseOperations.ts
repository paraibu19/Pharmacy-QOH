import { Medication, PharmacyLocation } from '../types';
import { sharedDb } from './sharedDb';
import { localDb } from './localStorageDb';

function rearrangeMedicationExpiries(med: any) {
  if (med.expiration1 === undefined && med.expiration2 === undefined && med.expiration3 === undefined) {
    return null;
  }

  const origExp1 = med.expiration1 || '';
  const origExp2 = med.expiration2 || '';
  const origExp3 = med.expiration3 || '';

  return {
    expiration1: origExp1,
    expiration2: origExp2,
    expiration3: origExp3,
    originalExp1: origExp1,
    originalExp2: origExp2,
    originalExp3: origExp3,
    wasRearranged: false
  };
}

export const medicationOps = {
  async add(med: Omit<Medication, 'id' | 'addedAt' | 'lastUpdatedAt'>) {
    const rearranged = rearrangeMedicationExpiries(med);
    const dataToSave = rearranged ? { ...med, ...rearranged } : med;
    return sharedDb.addMedication(dataToSave);
  },

  async update(id: string, data: Partial<Medication>, _skipSync = false) {
    const rearranged = rearrangeMedicationExpiries(data);
    const dataToSave = rearranged ? { ...data, ...rearranged } : data;
    return sharedDb.updateMedication(id, dataToSave);
  },

  async bulkUpdate(updates: { id: string; data: Partial<Medication> }[]) {
    if (updates.length === 0) return;
    const normalized = updates.map(u => {
      const rearranged = rearrangeMedicationExpiries(u.data);
      return {
        id: u.id,
        data: rearranged ? { ...u.data, ...rearranged } : u.data
      };
    });
    await sharedDb.bulkUpdate(normalized);
  },

  async delete(id: string) {
    return sharedDb.deleteMedication(id);
  },

  async bulkAdd(
    meds: Omit<Medication, 'id' | 'addedAt' | 'lastUpdatedAt'>[],
    options: { photoStrategy: 'keep' | 'remove' } = { photoStrategy: 'keep' },
    onProgress?: (progress: { current: number; total: number; stage: string }) => void
  ) {
    if (meds.length === 0) return;
    if (onProgress) {
      onProgress({ current: 50, total: 100, stage: 'Syncing medications with server cache & Cloud Firestore...' });
    }
    const res = await sharedDb.bulkAdd(meds, options);
    if (onProgress) {
      onProgress({ current: 100, total: 100, stage: 'Data successfully recorded!' });
    }
    return res;
  }
};

export const auditOps = {
  async reconcille(
    medId: string,
    physicalCount: number,
    locationId: PharmacyLocation,
    itemCode: string,
    itemName: string,
    recordedQoh: number,
    auditedBy: string = 'System',
    correctionTimestamp?: string
  ) {
    const days = ['SUNDAY', 'MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY'];
    const now = new Date();
    const dayName = days[now.getDay()];
    const dd = String(now.getDate()).padStart(2, '0');
    const mm = String(now.getMonth() + 1).padStart(2, '0');
    const yyyy = now.getFullYear();
    let hours = now.getHours();
    const minutes = String(now.getMinutes()).padStart(2, '0');
    const ampm = hours >= 12 ? 'PM' : 'AM';
    hours = hours % 12;
    hours = hours ? hours : 12;
    const hh = String(hours).padStart(2, '0');
    const defaultTimestamp = `${dayName}, ${dd}-${mm}-${yyyy} ${hh}:${minutes} ${ampm}`;

    const timestampStr = correctionTimestamp || defaultTimestamp;

    await sharedDb.updateMedication(medId, { qoh: physicalCount });
    return sharedDb.addAudit({
      itemCode,
      itemName,
      locationId,
      physicalCount,
      recordedQoh,
      variance: physicalCount - recordedQoh,
      auditedBy,
      correctionTimestamp: timestampStr,
    });
  }
};

export const systemOps = {
  async syncGlobalMetadata() {
    localDb.updateLastUpdateTime();
  },

  async resetAll() {
    return sharedDb.reset();
  }
};

export const technicianAuthOps = {
  async getPassword(portal: 'pharmacist' | 'order'): Promise<string> {
    return sharedDb.getPortalPassword(portal);
  },

  async updatePassword(portal: 'pharmacist' | 'order', newPassword: string): Promise<void> {
    return sharedDb.updatePortalPassword(portal, newPassword);
  }
};

export async function getTranslationHash(text: string): Promise<string> {
  const clean = (text || '').trim().toLowerCase();
  if (!clean) return '';
  try {
    const msg = new TextEncoder().encode(clean);
    const hashBuffer = await crypto.subtle.digest('SHA-256', msg);
    const hashArray = Array.from(new Uint8Array(hashBuffer));
    return 'tc_' + hashArray.map(b => b.toString(16).padStart(2, '0')).join('').slice(0, 50);
  } catch {
    let h1 = 5381;
    let h2 = 127;
    for (let i = 0; i < clean.length; i++) {
      const char = clean.charCodeAt(i);
      h1 = (h1 * 33) ^ char;
      h2 = (h2 * 37) ^ char;
    }
    return 'tcfb_' + Math.abs(h1).toString(36) + '_' + Math.abs(h2).toString(36);
  }
}

export const translationCacheOps = {
  async getTranslations(texts: string[]): Promise<Record<string, any>> {
    try {
      const res = await fetch(`/api/translation_cache?t=${Date.now()}`);
      const serverCache = await res.json();
      const result: Record<string, any> = {};
      for (const text of texts) {
        const hash = await getTranslationHash(text);
        if (hash && serverCache[hash]) {
          result[text] = serverCache[hash];
        }
      }
      return result;
    } catch (err) {
      console.warn('Failed to fetch translation cache from server:', err);
      return {};
    }
  },

  async saveTranslations(entries: Record<string, any>) {
    try {
      const serverPayload: Record<string, any> = {};
      for (const [text, data] of Object.entries(entries)) {
        const hash = await getTranslationHash(text);
        if (hash) {
          serverPayload[hash] = {
            ...data,
            sourceText: text
          };
        }
      }
      if (Object.keys(serverPayload).length > 0) {
        await fetch('/api/translation_cache', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(serverPayload)
        });
      }
    } catch (err) {
      console.warn('Failed to write translation cache to server:', err);
    }
  }
};
