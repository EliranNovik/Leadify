import { canonicalWhatsAppPhone } from './whatsappPhone';

export const WHATSAPP_COEXISTENCE_CHAT_SELECT =
  'id, phone_number, sender_name, direction, message, sent_at, message_type, business_phone_number_id, ingest_source, lead_id, legacy_id, contact_id, whatsapp_message_id, media_url, media_id, media_filename, media_mime_type, caption, voice_note, is_read';

export const WHATSAPP_COEXISTENCE_CHAT_PAGE_SIZE = 1000;
const WHATSAPP_COEXISTENCE_CHAT_MAX_ROWS = 20000;

type ChatQueryClient = {
  from: (table: string) => any;
};

export function coexistenceChatPhone(phone: string | null | undefined): string {
  return canonicalWhatsAppPhone(phone) || String(phone || '').replace(/\D/g, '');
}

export function isOwnCoexistenceLinePhone(
  phone: string | null | undefined,
  displayPhones: Array<string | null | undefined>,
): boolean {
  const chatPhone = coexistenceChatPhone(phone);
  if (!chatPhone) return false;
  return displayPhones.some((display) => coexistenceChatPhone(display) === chatPhone);
}

export function wabaAccountMenuLabel(
  employeeName: string | null | undefined,
  displayPhone: string | null | undefined,
  formattedPhone: string,
): string {
  const phone = formattedPhone || String(displayPhone || '').trim() || 'Number';
  const name = String(employeeName || '').trim();
  return name ? `${name} · ${phone}` : phone;
}

/**
 * My WhatsApp is the employee's own inbox.
 * Chats stay here even after they are linked to a CRM lead (including auto-created leads).
 * Company /whatsapp is company-line only, so hiding them here would orphan the thread.
 */
export function shouldHideCoexistenceThreadAsWhatsAppLead(
  _linkedLeadCount: number,
  _enteredAsWhatsAppLead: boolean,
): boolean {
  return false;
}

/** CRM-only lines skip Meta history; hide chats that were already on this number before the employee connected. */
export function crmOnlyInboxCutoff(connectedAt: string | null | undefined): string | null {
  const at = Date.parse(String(connectedAt || ''));
  if (!Number.isFinite(at)) return null;
  return new Date(at - 60_000).toISOString();
}

export function rowBelongsInCrmOnlyInbox(
  sentAt: string | null | undefined,
  cutoffIso: string | null | undefined,
): boolean {
  if (!cutoffIso) return true;
  const sent = Date.parse(String(sentAt || ''));
  if (!Number.isFinite(sent)) return true;
  return sent >= Date.parse(cutoffIso);
}

export async function fetchRowsInChunks<T, Id>(
  ids: Id[],
  loadChunk: (chunk: Id[]) => PromiseLike<{ data: T[] | null; error?: { message?: string } | null }>,
  chunkSize = 80,
): Promise<T[]> {
  const rows: T[] = [];
  for (let index = 0; index < ids.length; index += chunkSize) {
    const { data } = await loadChunk(ids.slice(index, index + chunkSize));
    rows.push(...(data || []));
  }
  return rows;
}

export async function fetchCoexistenceChatRows<T>(
  client: ChatQueryClient,
  lineIds: string[],
): Promise<{ rows: T[]; error: { message?: string } | null }> {
  const ids = [...new Set(lineIds.map((id) => String(id || '').trim()).filter(Boolean))];
  if (!ids.length) return { rows: [], error: null };

  const rows: T[] = [];
  for (let from = 0; from < WHATSAPP_COEXISTENCE_CHAT_MAX_ROWS; from += WHATSAPP_COEXISTENCE_CHAT_PAGE_SIZE) {
    const { data, error } = await client
      .from('whatsapp_messages')
      .select(WHATSAPP_COEXISTENCE_CHAT_SELECT)
      .in('business_phone_number_id', ids)
      .order('sent_at', { ascending: false })
      .order('id', { ascending: false })
      .range(from, from + WHATSAPP_COEXISTENCE_CHAT_PAGE_SIZE - 1);
    if (error) return { rows: [], error };
    const page = (data || []) as T[];
    rows.push(...page);
    if (page.length < WHATSAPP_COEXISTENCE_CHAT_PAGE_SIZE) break;
  }
  return { rows, error: null };
}
