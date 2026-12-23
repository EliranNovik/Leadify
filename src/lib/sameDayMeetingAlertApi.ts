import { supabase } from './supabase';
import { buildApiUrl } from './api';

export type SameDayMeetingAlert = {
  id: number;
  meetingId: number;
  leadNumber: string | null;
  clientName: string;
  meetingDate: string;
  meetingTime: string;
  meetingLocation: string;
  leadPath: string | null;
  createdAt: string;
};

async function authHeaders(): Promise<HeadersInit> {
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  return {
    'Content-Type': 'application/json',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };
}

async function alertFetch(path: string, init?: RequestInit) {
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

export async function fetchPendingSameDayMeetingAlerts(): Promise<SameDayMeetingAlert[]> {
  const json = await alertFetch('/api/same-day-meeting-alerts/pending');
  return Array.isArray(json.alerts) ? json.alerts : [];
}

export async function confirmSameDayMeetingAlert(alertId: number): Promise<void> {
  await alertFetch(`/api/same-day-meeting-alerts/${alertId}/confirm`, { method: 'POST' });
}

export async function fetchCurrentEmployeeId(): Promise<number | null> {
  const { data: sessionData } = await supabase.auth.getSession();
  const authId = sessionData.session?.user?.id;
  const email = sessionData.session?.user?.email;
  if (authId) {
    const { data } = await supabase.from('users').select('employee_id').eq('auth_id', authId).maybeSingle();
    if (data?.employee_id != null) return Number(data.employee_id);
  }
  if (email) {
    const { data } = await supabase.from('users').select('employee_id').eq('email', email).maybeSingle();
    if (data?.employee_id != null) return Number(data.employee_id);
  }
  return null;
}
