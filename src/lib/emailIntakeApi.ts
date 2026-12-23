import { supabase } from './supabase';
import { buildApiUrl } from './api';
import type { WhatsAppIntakeSession, WhatsAppIntakeSuggestion } from './whatsappIntakeApi';

export type EmailIntakeRuntime = {
  enabled: boolean;
  mode: 'disabled' | 'copilot' | 'autopilot';
  testModeEnabled: boolean;
  testEmail: string;
  testEmails?: string[];
  testMode: 'disabled' | 'copilot' | 'autopilot';
  productionAutomationDisabled: boolean;
  officeMailboxConnected?: boolean;
};

async function authHeaders(): Promise<HeadersInit> {
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  return {
    'Content-Type': 'application/json',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };
}

async function intakeFetch(path: string, init?: RequestInit) {
  const response = await fetch(buildApiUrl(path), {
    ...init,
    cache: 'no-store',
    headers: {
      ...(await authHeaders()),
      ...(init?.headers || {}),
    },
  });
  const json = await response.json().catch(() => ({}));
  if (!response.ok || json.success === false) {
    throw new Error(json.error || `Request failed (${response.status})`);
  }
  return json;
}

export async function fetchEmailIntakeRuntime(): Promise<EmailIntakeRuntime | null> {
  try {
    const json = await intakeFetch('/api/email-intake/runtime');
    return json.runtime;
  } catch {
    return null;
  }
}

export async function fetchEmailIntakeSession(email: string) {
  return intakeFetch(`/api/email-intake/session?email=${encodeURIComponent(email)}`);
}

export async function postEmailIntakeAction(path: string, body: Record<string, unknown>) {
  return intakeFetch(path, { method: 'POST', body: JSON.stringify(body) });
}

export type EmailIntakeSession = WhatsAppIntakeSession & {
  skip_reason?: string | null;
};

export type EmailIntakeSuggestion = WhatsAppIntakeSuggestion;
