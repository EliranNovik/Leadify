import { supabase } from './supabase';
import { buildApiUrl } from './api';
import { canonicalWhatsAppPhone } from './whatsappPhone';

export type WhatsAppIntakeRuntime = {
  enabled: boolean;
  mode: 'disabled' | 'copilot' | 'autopilot';
  testModeEnabled: boolean;
  testPhone: string;
  testPhones?: string[];
  testMode: 'disabled' | 'copilot' | 'autopilot';
  productionAutomationDisabled: boolean;
};

export type WhatsAppIntakeSession = {
  id: string;
  lifecycle: string;
  classification_status: string;
  category_id: number | null;
  category_override_id: number | null;
  inquiry_summary: string | null;
  desired_outcome: string | null;
  client_name?: string | null;
  language?: string | null;
  jurisdiction?: string | null;
  missing_information: string[] | null;
  confirmed_facts: Array<{ text: string; messageIds?: string[] }> | null;
  assumed_facts: Array<{ text: string }> | null;
  important_dates?: Array<string | { text?: string; date?: string }> | null;
  completeness: number | null;
  urgency: string | null;
  handover_reason: string | null;
};

export type WhatsAppIntakeSuggestion = {
  id: string;
  reply_text: string;
  status: string;
};

export type WhatsAppIntakeCategory = {
  id: number;
  name: string;
  misc_maincategory?: { name?: string | null } | Array<{ name?: string | null }> | null;
};

export function formatWhatsAppIntakeCategoryLabel(category?: WhatsAppIntakeCategory | null): string {
  const sub = String(category?.name || '').trim();
  const parent = Array.isArray(category?.misc_maincategory)
    ? category?.misc_maincategory[0]
    : category?.misc_maincategory;
  const main = String(parent?.name || '').trim();
  if (main && sub && main.toLowerCase() !== sub.toLowerCase()) return `${main} · ${sub}`;
  return sub || main || '';
}

export function proposedWhatsAppIntakeCategoryId(
  session: Pick<WhatsAppIntakeSession, 'category_id' | 'category_override_id'> | null | undefined,
): number | null {
  const overrideId = Number(session?.category_override_id);
  if (Number.isFinite(overrideId) && overrideId > 0) return overrideId;
  const categoryId = Number(session?.category_id);
  if (Number.isFinite(categoryId) && categoryId > 0) return categoryId;
  return null;
}

export function filterWhatsAppIntakeCategories(
  categories: WhatsAppIntakeCategory[],
  query: string,
): WhatsAppIntakeCategory[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return categories;
  return categories.filter((category) =>
    formatWhatsAppIntakeCategoryLabel(category).toLowerCase().includes(needle),
  );
}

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

export type WhatsAppIntakeTestConversation = {
  id: number;
  phone_number: string;
  stored_phone_number?: string;
  sender_name: string;
  message: string;
  message_count: number;
  unread_count: number;
  last_message_at: string;
  profile_picture_url?: string | null;
  is_connected: boolean;
  lead_id?: string | null;
  legacy_id?: number | null;
};

export async function fetchWhatsAppIntakeRuntime(): Promise<WhatsAppIntakeRuntime | null> {
  try {
    const json = await intakeFetch('/api/whatsapp-intake/runtime');
    return json.runtime;
  } catch {
    return null;
  }
}

export async function fetchWhatsAppIntakeTestConversation(): Promise<WhatsAppIntakeTestConversation | null> {
  const conversations = await fetchWhatsAppIntakeTestConversations();
  return conversations[0] || null;
}

export async function fetchWhatsAppIntakeTestConversations(): Promise<WhatsAppIntakeTestConversation[]> {
  try {
    const json = await intakeFetch('/api/whatsapp-intake/test-conversation');
    if (Array.isArray(json.conversations)) return json.conversations;
    return json.conversation ? [json.conversation] : [];
  } catch {
    return [];
  }
}

export async function fetchWhatsAppIntakeSession(phone: string) {
  return intakeFetch(`/api/whatsapp-intake/session?phone=${encodeURIComponent(phone)}`);
}

export async function postWhatsAppIntakeAction(path: string, body: Record<string, unknown>) {
  return intakeFetch(path, { method: 'POST', body: JSON.stringify(body) });
}

export async function stopIntakeAfterEmployeeInteraction(opts: {
  leadId?: string | number | null;
  phone?: string | null;
  email?: string | null;
}): Promise<void> {
  const leadId = opts.leadId != null && String(opts.leadId).trim() !== ''
    ? String(opts.leadId)
    : '';
  const phone = String(opts.phone || '').trim();
  const email = String(opts.email || '').trim();
  if (!leadId && !phone && !email) return;
  try {
    await intakeFetch('/api/whatsapp-intake/stop-for-lead', {
      method: 'POST',
      body: JSON.stringify({
        leadId: leadId || null,
        phone: phone || null,
        email: email || null,
      }),
    });
  } catch (error) {
    console.warn('Intake stop after employee interaction failed:', error);
  }
}

function factLines(facts: Array<{ text?: string } | string> | null | undefined): string[] {
  return (facts || [])
    .map((fact) => (typeof fact === 'string' ? fact : String(fact?.text || '')).trim())
    .filter(Boolean);
}

function dateLines(dates: WhatsAppIntakeSession['important_dates']): string[] {
  return (dates || [])
    .map((item) => {
      if (typeof item === 'string') return item.trim();
      return String(item?.text || item?.date || '').trim();
    })
    .filter(Boolean);
}

export function formatWhatsAppIntakeCaseFacts(session: WhatsAppIntakeSession | null | undefined): string {
  if (!session) return '';
  const sections: string[] = [];
  if (session.inquiry_summary?.trim()) sections.push(`Summary: ${session.inquiry_summary.trim()}`);
  if (session.desired_outcome?.trim()) sections.push(`Desired outcome: ${session.desired_outcome.trim()}`);
  if (session.client_name?.trim()) sections.push(`Client name: ${session.client_name.trim()}`);
  if (session.language?.trim()) sections.push(`Language: ${session.language.trim()}`);
  if (session.jurisdiction?.trim()) sections.push(`Jurisdiction: ${session.jurisdiction.trim()}`);
  const confirmed = factLines(session.confirmed_facts);
  if (confirmed.length) sections.push(`Confirmed facts:\n${confirmed.map((line) => `- ${line}`).join('\n')}`);
  const assumed = factLines(session.assumed_facts);
  if (assumed.length) sections.push(`Assumed facts:\n${assumed.map((line) => `- ${line}`).join('\n')}`);
  const missing = (session.missing_information || []).map((item) => String(item || '').trim()).filter(Boolean);
  if (missing.length) sections.push(`Missing information:\n${missing.map((line) => `- ${line}`).join('\n')}`);
  const dates = dateLines(session.important_dates);
  if (dates.length) sections.push(`Important dates:\n${dates.map((line) => `- ${line}`).join('\n')}`);
  if (session.handover_reason?.trim()) sections.push(`Handover: ${session.handover_reason.trim()}`);
  return sections.join('\n');
}

export function intakeTestPhones(runtime: WhatsAppIntakeRuntime | null) {
  if (!runtime?.testModeEnabled) return [];
  const raw = runtime.testPhones?.length ? runtime.testPhones : runtime.testPhone ? [runtime.testPhone] : [];
  const phones: string[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    const canonical = canonicalWhatsAppPhone(item);
    if (!canonical || seen.has(canonical)) continue;
    seen.add(canonical);
    phones.push(canonical);
  }
  return phones;
}

export function isWhatsAppIntakeTestPhone(phone: string | null | undefined, runtime: WhatsAppIntakeRuntime | null) {
  const canonical = canonicalWhatsAppPhone(phone);
  if (!canonical) return false;
  return intakeTestPhones(runtime).includes(canonical);
}
