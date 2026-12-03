import { Medication, InventoryAudit } from '../types';

async function parseErrorMessage(res: Response, fallbackPrefix: string): Promise<string> {
  const errText = await res.text().catch(() => '');
  if (errText) {
    try {
      const parsed = JSON.parse(errText);
      if (parsed?.error) return String(parsed.error);
    } catch {}
    return `${fallbackPrefix}: ${errText}`;
  }
  return `${fallbackPrefix} (Status ${res.status})`;
}

export const sharedDb = {
  async getMedications(): Promise<Medication[]> {
    const res = await fetch(`/api/medications?t=${Date.now()}`);
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new Error(`Failed to fetch medications (Status ${res.status}): ${text || res.statusText}`);
    }
    const text = await res.text();
    try {
      return JSON.parse(text);
    } catch {
      throw new Error(`Invalid JSON response for medications: ${text.substring(0, 100)}`);
    }
  },

  async addMedication(med: Omit<Medication, 'id' | 'addedAt' | 'lastUpdatedAt'>): Promise<Medication> {
    const res = await fetch('/api/medications', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(med)
    });
    if (!res.ok) {
      throw new Error(await parseErrorMessage(res, 'Server failed to add medication'));
    }
    const text = await res.text();
    try {
      return JSON.parse(text);
    } catch {
      throw new Error(`Invalid JSON response for adding medication: ${text.substring(0, 100)}`);
    }
  },

  async updateMedication(id: string, data: Partial<Medication>): Promise<Medication> {
    const res = await fetch(`/api/medications/${id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data)
    });
    if (!res.ok) {
      throw new Error(await parseErrorMessage(res, 'Server failed to update medication'));
    }
    const text = await res.text();
    try {
      return JSON.parse(text);
    } catch {
      throw new Error(`Invalid JSON response for updating medication: ${text.substring(0, 100)}`);
    }
  },

  async bulkUpdate(updates: { id: string; data: Partial<Medication> }[]): Promise<void> {
    if (updates.length === 0) return;
    const res = await fetch('/api/medications/bulk-update', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ updates })
    });
    if (!res.ok) {
      throw new Error(await parseErrorMessage(res, 'Server failed to bulk update medications'));
    }
  },

  async deleteMedication(id: string): Promise<void> {
    const res = await fetch(`/api/medications/${id}`, { method: 'DELETE' });
    if (!res.ok) {
      throw new Error(await parseErrorMessage(res, 'Server failed to delete medication'));
    }
  },

  async bulkAdd(
    meds: Omit<Medication, 'id' | 'addedAt' | 'lastUpdatedAt'>[],
    options: { photoStrategy: 'keep' | 'remove' } = { photoStrategy: 'keep' }
  ): Promise<void> {
    const res = await fetch('/api/medications/bulk', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ items: meds, options })
    });
    if (!res.ok) {
      throw new Error(await parseErrorMessage(res, 'Server failed to bulk add medications'));
    }
  },

  async getAudits(): Promise<InventoryAudit[]> {
    const res = await fetch(`/api/audits?t=${Date.now()}`);
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new Error(`Failed to fetch audits (Status ${res.status}): ${text || res.statusText}`);
    }
    const text = await res.text();
    try {
      return JSON.parse(text);
    } catch {
      throw new Error(`Invalid JSON response for audits: ${text.substring(0, 100)}`);
    }
  },

  async addAudit(audit: Omit<InventoryAudit, 'id' | 'auditedAt'>): Promise<InventoryAudit> {
    const res = await fetch('/api/audits', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(audit)
    });
    if (!res.ok) {
      throw new Error(await parseErrorMessage(res, 'Server failed to add audit'));
    }
    const text = await res.text();
    try {
      return JSON.parse(text);
    } catch {
      throw new Error(`Invalid JSON response for adding audit: ${text.substring(0, 100)}`);
    }
  },

  async getPortalPassword(portal: 'pharmacist' | 'order'): Promise<string> {
    const defaultPass = portal === 'pharmacist' ? 'pharmacist123' : 'order123';
    try {
      const res = await fetch(`/api/auth/portal-password/${portal}?t=${Date.now()}`);
      if (!res.ok) return defaultPass;
      const data = await res.json();
      return data?.password || defaultPass;
    } catch {
      return defaultPass;
    }
  },

  async updatePortalPassword(portal: 'pharmacist' | 'order', newPassword: string): Promise<void> {
    const res = await fetch(`/api/auth/portal-password/${portal}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ newPassword })
    });
    if (!res.ok) {
      throw new Error(await parseErrorMessage(res, `Server failed to update ${portal} password`));
    }
  },

  async reset(): Promise<void> {
    const res = await fetch('/api/system/reset', { method: 'POST' });
    if (!res.ok) {
      throw new Error(await parseErrorMessage(res, 'Server failed to reset system'));
    }
  }
};
