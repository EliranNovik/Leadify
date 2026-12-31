import { duplicateContactsSessionKey } from './duplicateContactsApi';

/** SessionStorage helpers for client lead cache (Clients page fast path). */

export function getClientStorageKey(client: any, leadNumber?: string): string | undefined {
  if (leadNumber) return leadNumber;
  const isLegacy = client?.lead_type === 'legacy' || client?.id?.toString().startsWith('legacy_');
  if (isLegacy) {
    return client?.id?.toString().replace('legacy_', '') || client?.id?.toString();
  }
  return client?.lead_number || client?.manual_id || client?.id?.toString();
}

export function buildClientRoute(manualId?: string | null, leadNumberValue?: string | null): string {
  const manualString = manualId != null ? String(manualId).trim() : '';
  const leadString = leadNumberValue != null ? String(leadNumberValue).trim() : '';

  if (manualString !== '' && leadString !== '' && manualString !== leadString) {
    const query = leadString !== '' ? `?lead=${encodeURIComponent(leadString)}` : '';
    return `/clients/${encodeURIComponent(manualString)}` + query;
  }

  if (leadString !== '') {
    return `/clients/${encodeURIComponent(leadString)}`;
  }

  if (manualString !== '') {
    return `/clients/${encodeURIComponent(manualString)}`;
  }

  return '/clients';
}

export function persistClientToSessionStorage(client: any, leadNumber?: string): void {
  try {
    const keyToUse = getClientStorageKey(client, leadNumber);
    if (!keyToUse) return;
    sessionStorage.setItem(`clientsPage_clientData_${keyToUse}`, JSON.stringify(client));
    sessionStorage.setItem(`clientsPage_clientData_timestamp_${keyToUse}`, String(Date.now()));
    const route = buildClientRoute((client as any)?.manual_id, client?.lead_number);
    if (route && route !== '/clients') {
      sessionStorage.setItem('clientsPage_lastLeadRoute', route);
    }
  } catch {
    /* ignore quota / private mode */
  }
}

function sessionKeyCandidates(client: any): string[] {
  const keys = new Set<string>();
  const push = (value: unknown) => {
    const text = value == null ? '' : String(value).trim();
    if (text) keys.add(text);
  };
  push(getClientStorageKey(client));
  push(client?.lead_number);
  push(client?.manual_id);
  push(client?.id);
  const id = client?.id != null ? String(client.id) : '';
  if (id.startsWith('legacy_')) push(id.replace(/^legacy_/, ''));
  return [...keys];
}

/** Drop the deleted lead's session snapshots so the next open cannot paint it. */
export function clearClientSessionCache(client: any): void {
  if (typeof sessionStorage === 'undefined' || !client) return;
  try {
    for (const key of sessionKeyCandidates(client)) {
      sessionStorage.removeItem(`clientsPage_clientData_${key}`);
      sessionStorage.removeItem(`clientsPage_clientData_timestamp_${key}`);
      sessionStorage.removeItem(`clientsPage_duplicateContacts_${key}`);
      sessionStorage.removeItem(`clientsPage_duplicateContacts_v2_${key}`);
      sessionStorage.removeItem(duplicateContactsSessionKey(key));
    }
    if (client?.id != null) {
      sessionStorage.removeItem(`interactions_${client.id}`);
    }
    const lastRoute = sessionStorage.getItem('clientsPage_lastLeadRoute') || '';
    if (!lastRoute) return;
    const leadNumber = String(client?.lead_number || '').trim();
    const manualId = String(client?.manual_id || '').trim();
    const id = client?.id != null ? String(client.id) : '';
    const pointsAtDeleted =
      (leadNumber && (lastRoute.includes(`/clients/${encodeURIComponent(leadNumber)}`) || lastRoute.includes(`/clients/${leadNumber}`)))
      || (manualId && (lastRoute.includes(`/clients/${encodeURIComponent(manualId)}`) || lastRoute.includes(`/clients/${manualId}`)))
      || (id && lastRoute.includes(id));
    if (pointsAtDeleted) sessionStorage.removeItem('clientsPage_lastLeadRoute');
  } catch {
    /* ignore quota / private mode */
  }
}
