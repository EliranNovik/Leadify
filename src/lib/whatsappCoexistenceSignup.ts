export type SignupInfo = {
  phone_number_id?: string;
  waba_id?: string;
  business_id?: string;
  cancelled?: boolean;
  finished?: boolean;
};

/** Employee line connect: Business app coexistence vs CRM-only Cloud API. */
export type WhatsAppEmployeeConnectionMode = 'coexistence' | 'cloud_api';

const CONNECTION_MODE_STORAGE_KEY = 'wa_connection_mode';

export function normalizeWhatsAppEmployeeConnectionMode(
  value: string | null | undefined,
): WhatsAppEmployeeConnectionMode {
  return String(value || '').trim().toLowerCase() === 'cloud_api' ? 'cloud_api' : 'coexistence';
}

/** CRM-only Cloud API lines send from My WhatsApp. Coexistence still uses the phone app. */
export function employeeLineCanComposeInCrm(
  value: string | null | undefined,
): boolean {
  return normalizeWhatsAppEmployeeConnectionMode(value) === 'cloud_api';
}

export function metaConfigIdForConnectionMode(
  mode: WhatsAppEmployeeConnectionMode,
  coexistenceConfigId: string,
  cloudApiConfigId: string,
): string {
  if (mode === 'cloud_api' && String(cloudApiConfigId || '').trim()) {
    return String(cloudApiConfigId).trim();
  }
  return String(coexistenceConfigId || '').trim();
}

/** Meta Embedded Signup extras — coexistence vs standard Cloud API onboarding. */
export function metaSignupExtras(mode: WhatsAppEmployeeConnectionMode): Record<string, string> {
  if (mode === 'coexistence') {
    return {
      featureType: 'whatsapp_business_app_onboarding',
      sessionInfoVersion: '3',
    };
  }
  return { sessionInfoVersion: '3' };
}

export function persistConnectionModeChoice(mode: WhatsAppEmployeeConnectionMode) {
  try {
    sessionStorage.setItem(CONNECTION_MODE_STORAGE_KEY, mode);
  } catch {
    /* ignore */
  }
}

export function readStoredConnectionModeChoice(): WhatsAppEmployeeConnectionMode {
  try {
    return normalizeWhatsAppEmployeeConnectionMode(sessionStorage.getItem(CONNECTION_MODE_STORAGE_KEY));
  } catch {
    return 'coexistence';
  }
}

export function clearStoredConnectionModeChoice() {
  try {
    sessionStorage.removeItem(CONNECTION_MODE_STORAGE_KEY);
  } catch {
    /* ignore */
  }
}

export const WHATSAPP_SYNC_MODAL_MAX_MS = 8 * 60 * 1000;
export const WHATSAPP_SYNC_MODAL_DISMISS_KEY = 'wa_sync_modal_dismissed';

export function syncModalStartedAt(
  connectedAt: string | null | undefined,
  watchStartedAt: number | null | undefined,
  now = Date.now(),
): number {
  const connectedMs = Date.parse(String(connectedAt || ''));
  if (Number.isFinite(connectedMs)) return connectedMs;
  if (watchStartedAt && Number.isFinite(watchStartedAt)) return watchStartedAt;
  return now;
}

export function syncModalTimedOut(startedAt: number, now = Date.now(), maxMs = WHATSAPP_SYNC_MODAL_MAX_MS): boolean {
  return Number.isFinite(startedAt) && now - startedAt >= maxMs;
}

export function historySyncKind(status: string | null | undefined): 'done' | 'failed' | 'syncing' | 'pending' {
  const value = String(status || '').trim().toLowerCase();
  if (!value || value === 'test number') return 'done';
  if (value === 'complete' || value === 'empty' || value === 'crm_only') return 'done';
  if (value === 'declined' || value === 'error') return 'failed';
  if (value === 'pending') return 'pending';
  return 'syncing';
}

export function isEmbeddedSignupFinished(eventName: string | null | undefined): boolean {
  const value = String(eventName || '').trim().toUpperCase();
  return value === 'FINISH'
    || value === 'FINISH_ONLY_WABA'
    || value === 'FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING'
    || value.startsWith('FINISH_');
}

export function facebookOrigin(origin: string) {
  return origin.endsWith('facebook.com') || origin.endsWith('facebook.net');
}

export function readSignupPayload(event: { origin?: string; data?: unknown }, signup: SignupInfo) {
  if (!facebookOrigin(String(event.origin || ''))) return;
  let payload: any = event.data;
  if (typeof payload === 'string') {
    try { payload = JSON.parse(payload); } catch { return; }
  }
  if (payload?.type !== 'WA_EMBEDDED_SIGNUP') return;
  if (payload.event === 'CANCEL') signup.cancelled = true;
  if (isEmbeddedSignupFinished(payload.event)) signup.finished = true;
  const data = payload.data || payload;
  if (data.phone_number_id) signup.phone_number_id = String(data.phone_number_id);
  if (data.waba_id) signup.waba_id = String(data.waba_id);
  if (!signup.waba_id && Array.isArray(data.waba_ids) && data.waba_ids[0]) {
    signup.waba_id = String(data.waba_ids[0]);
  }
  if (data.business_id) signup.business_id = String(data.business_id);
}

export function metaSignupReadyToSave(code: string, signup: SignupInfo): boolean {
  if (!String(code || '').trim()) return false;
  if (signup.cancelled && !signup.waba_id && !signup.phone_number_id) return false;
  return Boolean(signup.finished || (signup.waba_id && signup.phone_number_id));
}
