import type { SupabaseClient } from '@supabase/supabase-js';
import { messageSenderKeys, staffSenderKeys, type ConversationStaffActor } from './staffConversationMatch';
import { COMPANY_WHATSAPP_MESSAGE_OR_FILTER, isCompanyWhatsAppBusinessNumber } from './whatsappBusinessLine';

export const WHATSAPP_MESSAGE_INDEX_SELECT =
  'lead_id, contact_id, legacy_id, phone_number, sent_at, direction, is_read, message, message_type, caption, voice_note, media_filename, sender_id, sender_name, business_phone_number_id';

export type WhatsAppMessagePreviewFields = {
  message?: string | null;
  message_type?: string | null;
  caption?: string | null;
  voice_note?: boolean | null;
  media_filename?: string | null;
};

export type WhatsAppLastMessagePreviewEntry = {
  text: string;
  direction?: 'in' | 'out';
  sentAt: string;
};

export function formatWhatsAppMessagePreview(msg: WhatsAppMessagePreviewFields): string {
  const type = String(msg.message_type || 'text').toLowerCase();
  const caption = String(msg.caption || '').trim();
  const body = String(msg.message || '').trim().replace(/\s+/g, ' ');
  const filename = String(msg.media_filename || '').trim();
  let text: string;
  if (type === 'image') text = caption || '📷 Photo';
  else if (type === 'video') text = caption || '🎥 Video';
  else if (type === 'audio' || msg.voice_note) text = '🎤 Voice message';
  else if (type === 'document') text = caption || filename || '📎 Document';
  else if (type === 'location') text = '📍 Location';
  else if (type === 'contact') text = '👤 Contact';
  else if (type === 'button_response' || type === 'list_response') text = body || 'Response';
  else text = body || 'Message';
  if (text.length > 120) return `${text.slice(0, 119)}…`;
  return text;
}

const MESSAGE_INDEX_FALLBACK_LIMIT = 2000;

/** Lightweight recent-message index when the conversation-summary RPC is unavailable. */
export async function fetchWhatsAppMessageIndex(
  client: SupabaseClient,
): Promise<any[]> {
  const { data, error } = await client
    .from('whatsapp_messages')
    .select(WHATSAPP_MESSAGE_INDEX_SELECT)
    .or(COMPANY_WHATSAPP_MESSAGE_OR_FILTER)
    .order('sent_at', { ascending: false })
    .limit(MESSAGE_INDEX_FALLBACK_LIMIT);

  if (error) {
    console.error('WhatsApp: message index fallback error', error);
    return [];
  }

  return data || [];
}

/** tenants_employee.id is numeric — never pass legacy text/slug role values to .in('id', …). */
export function parseNumericEmployeeIds(values: unknown[]): number[] {
  return [
    ...new Set(
      values
        .map((v) => {
          if (v == null || v === '' || v === '\\N' || v === 'EMPTY') return NaN;
          if (typeof v === 'bigint') return Number(v);
          if (typeof v === 'number') return v;
          const s = String(v).trim();
          if (!/^\d+$/.test(s)) return NaN;
          return Number(s);
        })
        .filter((n): n is number => Number.isFinite(n) && n > 0),
    ),
  ];
}

export function normalizeUuidKey(v: unknown): string {
  return String(v ?? '')
    .trim()
    .replace(/-/g, '')
    .toLowerCase();
}

export function sameNewLeadId(a: unknown, b: unknown): boolean {
  const ka = normalizeUuidKey(a);
  const kb = normalizeUuidKey(b);
  return ka !== '' && ka === kb;
}

export function buildNormalizedNewLeadIdSet(leads: { id?: unknown }[]): Set<string> {
  const s = new Set<string>();
  for (const l of leads) {
    const k = normalizeUuidKey(l?.id);
    if (k) s.add(k);
  }
  return s;
}

export type WhatsAppConversationSummaryRow = {
  entity_type: string;
  entity_id: string;
  legacy_id: number | null;
  last_sent_at: string | null;
  unread_count: number | string | null;
  sort_rank?: number | string | null;
  last_message_preview?: string | null;
  last_message_direction?: string | null;
};

export type WhatsAppConversationEmployeeFilter = {
  employeeId?: number | null;
  employeeName?: string | null;
  newLeadIds?: string[];
  legacyIds?: number[];
  contactIds?: number[];
};

export type WhatsAppOutgoingParticipation = {
  leadIds: Set<string>;
  contactIds: Set<number>;
  legacyIds: Set<number>;
};

export type WhatsAppConversationIndexState = {
  uniqueLeadIds: Set<string>;
  uniqueContactIds: Set<number>;
  uniqueLegacyIdsFromMessages: Set<number>;
  contactToLegacyIdMap: Map<number, number>;
  unreadByLeadId: Map<string, number>;
  unreadByContactId: Map<number, number>;
  unreadByLegacyId: Map<number, number>;
  lastSentAtByLeadId: Map<string, string>;
  lastSentAtByContactId: Map<number, string>;
  lastSentAtByLegacyId: Map<number, string>;
  lastPreviewByLeadId: Map<string, WhatsAppLastMessagePreviewEntry>;
  lastPreviewByContactId: Map<number, WhatsAppLastMessagePreviewEntry>;
  lastPreviewByLegacyId: Map<number, WhatsAppLastMessagePreviewEntry>;
  lastIncomingAtByLeadId?: Map<string, string>;
  lastIncomingAtByContactId?: Map<number, string>;
  lastIncomingAtByLegacyId?: Map<number, string>;
  /** DB sort order from whatsapp_conversation_summary (lower = higher in sidebar). */
  sortRankByEntityKey: Map<string, number>;
  outgoingBySenderKey: Map<string, WhatsAppOutgoingParticipation>;
};

export function conversationSummaryEntityKey(entityType: string, entityId: string): string {
  return `${entityType}:${entityId}`;
}

/** Stable key matching whatsapp_conversation_summary entity_type/entity_id. */
export function clientConversationEntityKey(client: {
  isContact?: boolean;
  contact_id?: number | null;
  lead_type?: string;
  id?: unknown;
  lead_id?: unknown;
}): string {
  if (client.isContact && client.contact_id != null) {
    return conversationSummaryEntityKey('contact', String(client.contact_id));
  }
  if (client.lead_type === 'legacy' || String(client.id ?? '').startsWith('legacy_')) {
    const raw = String(client.id ?? '').replace('legacy_', '');
    return conversationSummaryEntityKey('legacy', raw);
  }
  const leadKey = String(client.lead_id || client.id || '');
  return conversationSummaryEntityKey('lead', leadKey);
}

function leadIndexLookupKeys(entityId: string): string[] {
  const id = String(entityId).trim();
  if (!id) return [];
  const nk = normalizeUuidKey(id);
  return nk && nk !== id ? [id, nk] : [id];
}

export function getEntitySortRank(
  index: WhatsAppConversationIndexState | null | undefined,
  client: {
    isContact?: boolean;
    contact_id?: number | null;
    lead_type?: string;
    id?: unknown;
    lead_id?: unknown;
  },
): number | undefined {
  if (!index?.sortRankByEntityKey.size) return undefined;
  const primary = index.sortRankByEntityKey.get(clientConversationEntityKey(client));
  if (primary != null) return primary;
  if (client.isContact || client.lead_type === 'legacy' || String(client.id ?? '').startsWith('legacy_')) {
    return undefined;
  }
  const raw = String(client.lead_id || client.id || '').trim();
  if (!raw) return undefined;
  for (const k of leadIndexLookupKeys(raw)) {
    const rank = index.sortRankByEntityKey.get(conversationSummaryEntityKey('lead', k));
    if (rank != null) return rank;
  }
  return undefined;
}

export type WhatsAppSidebarSortableClient = {
  isContact?: boolean;
  contact_id?: number | null;
  lead_type?: string;
  id?: unknown;
  lead_id?: unknown;
  unreadCount?: number;
  lastMessageAt?: string;
  lastMessagePreview?: string;
  lastMessageDirection?: 'in' | 'out';
  groupedMembers?: WhatsAppSidebarSortableClient[];
};

export function whatsAppSidebarMembers(
  client: WhatsAppSidebarSortableClient,
): WhatsAppSidebarSortableClient[] {
  return client.groupedMembers?.length ? [client, ...client.groupedMembers] : [client];
}

export type WhatsAppReadFilter = 'all' | 'unread' | 'read' | 'unanswered';

export function clientMatchesReadFilter(
  client: WhatsAppSidebarSortableClient,
  filter: WhatsAppReadFilter,
): boolean {
  if (filter === 'all') return true;
  if (filter === 'unanswered') return client.lastMessageDirection === 'in';
  const unread = Number(client.unreadCount) || 0;
  if (filter === 'unread') return unread > 0;
  return unread === 0 && !!client.lastMessageAt;
}

export function isSameWhatsAppSidebarClient(
  a: WhatsAppSidebarSortableClient & { id?: unknown; lead_id?: unknown },
  b: WhatsAppSidebarSortableClient & { id?: unknown; lead_id?: unknown },
): boolean {
  return clientConversationEntityKey(a) === clientConversationEntityKey(b);
}

function markUnreadForSingleClientInIndex(
  index: WhatsAppConversationIndexState,
  client: WhatsAppSidebarSortableClient & { lead_id?: unknown },
  count: number,
): void {
  const n = Math.max(1, count);
  if (client.isContact && client.contact_id != null) {
    index.unreadByContactId.set(Number(client.contact_id), n);
    return;
  }
  if (client.lead_type === 'legacy' || String(client.id ?? '').startsWith('legacy_')) {
    const raw = String(client.id ?? '').replace('legacy_', '') || String(client.lead_id ?? '');
    const lid = Number(raw);
    if (!Number.isNaN(lid)) {
      index.unreadByLegacyId.set(lid, n);
    }
    for (const k of leadIndexLookupKeys(raw)) {
      index.unreadByLeadId.set(k, n);
      const nk = normalizeUuidKey(k);
      if (nk && nk !== k) index.unreadByLeadId.set(nk, n);
    }
    return;
  }
  const leadKey = String(client.lead_id || client.id || '');
  for (const k of leadIndexLookupKeys(leadKey)) {
    index.unreadByLeadId.set(k, n);
    const nk = normalizeUuidKey(k);
    if (nk && nk !== k) index.unreadByLeadId.set(nk, n);
  }
}

function clearUnreadForSingleClientInIndex(
  index: WhatsAppConversationIndexState,
  client: WhatsAppSidebarSortableClient & { lead_id?: unknown },
): void {
  if (client.isContact && client.contact_id != null) {
    index.unreadByContactId.delete(Number(client.contact_id));
    return;
  }
  if (client.lead_type === 'legacy' || String(client.id ?? '').startsWith('legacy_')) {
    const raw = String(client.id ?? '').replace('legacy_', '') || String(client.lead_id ?? '');
    const lid = Number(raw);
    if (!Number.isNaN(lid)) {
      index.unreadByLegacyId.delete(lid);
    }
    for (const k of leadIndexLookupKeys(raw)) {
      index.unreadByLeadId.delete(k);
      const nk = normalizeUuidKey(k);
      if (nk && nk !== k) index.unreadByLeadId.delete(nk);
    }
    return;
  }
  const leadKey = String(client.lead_id || client.id || '');
  for (const k of leadIndexLookupKeys(leadKey)) {
    index.unreadByLeadId.delete(k);
    const nk = normalizeUuidKey(k);
    if (nk && nk !== k) index.unreadByLeadId.delete(nk);
  }
}

/** Sets sidebar unread count for one conversation (optimistic mark-as-unread). */
export function markUnreadForClientInIndex(
  index: WhatsAppConversationIndexState,
  client: WhatsAppSidebarSortableClient & { lead_id?: unknown },
  count = 1,
): void {
  for (const member of whatsAppSidebarMembers(client)) {
    markUnreadForSingleClientInIndex(index, member, count);
  }
}

/** Clears sidebar unread counts for one conversation (optimistic, before DB mark-read completes). */
export function clearUnreadForClientInIndex(
  index: WhatsAppConversationIndexState,
  client: WhatsAppSidebarSortableClient & { lead_id?: unknown },
): void {
  for (const member of whatsAppSidebarMembers(client)) {
    clearUnreadForSingleClientInIndex(index, member);
  }
}

export function whatsAppConversationReadTargets(client: WhatsAppSidebarSortableClient): {
  contactIds: number[];
  leadIds: string[];
  legacyIds: number[];
} {
  const contactIds = new Set<number>();
  const leadIds = new Set<string>();
  const legacyIds = new Set<number>();
  for (const member of whatsAppSidebarMembers(client)) {
    if (member.contact_id != null && Number.isFinite(Number(member.contact_id))) {
      contactIds.add(Number(member.contact_id));
    }
    if (member.lead_type === 'legacy' || String(member.id ?? '').startsWith('legacy_')) {
      const raw = Number(String(member.id ?? '').replace(/^legacy_/, '') || member.lead_id);
      if (Number.isFinite(raw) && raw > 0) legacyIds.add(raw);
    } else if (!member.isContact) {
      const leadId = String(member.lead_id || member.id || '').trim();
      if (leadId) leadIds.add(leadId);
    }
  }
  return {
    contactIds: [...contactIds],
    leadIds: [...leadIds],
    legacyIds: [...legacyIds],
  };
}

function incomingMessageBelongsToSingleSidebarClient(
  msg: {
    direction?: string;
    is_read?: boolean | null;
    lead_id?: unknown;
    contact_id?: number | null;
    legacy_id?: number | null;
  },
  client: WhatsAppSidebarSortableClient & { lead_id?: unknown },
): boolean {
  if (msg.direction !== 'in') return false;
  if (client.isContact && client.contact_id != null) {
    return Number(msg.contact_id) === Number(client.contact_id);
  }
  if (client.lead_type === 'legacy' || String(client.id ?? '').startsWith('legacy_')) {
    const raw = String(client.id ?? '').replace('legacy_', '') || String(client.lead_id ?? '');
    const lid = Number(raw);
    if (!Number.isNaN(lid) && Number(msg.legacy_id) === lid) {
      return msg.contact_id == null || msg.contact_id === undefined;
    }
    const msgLead = String(msg.lead_id ?? '');
    for (const k of leadIndexLookupKeys(raw)) {
      if (msgLead === k || normalizeUuidKey(msgLead) === normalizeUuidKey(k)) {
        return msg.contact_id == null || msg.contact_id === undefined;
      }
    }
    return false;
  }
  if (msg.contact_id != null && msg.contact_id !== undefined) return false;
  const leadKey = String(client.lead_id || client.id || '');
  const msgLead = String(msg.lead_id ?? '');
  for (const k of leadIndexLookupKeys(leadKey)) {
    if (msgLead === k || normalizeUuidKey(msgLead) === normalizeUuidKey(k)) return true;
  }
  return false;
}

export function incomingMessageBelongsToSidebarClient(
  msg: {
    direction?: string;
    is_read?: boolean | null;
    lead_id?: unknown;
    contact_id?: number | null;
    legacy_id?: number | null;
  },
  client: WhatsAppSidebarSortableClient & { lead_id?: unknown },
): boolean {
  return whatsAppSidebarMembers(client).some((member) =>
    incomingMessageBelongsToSingleSidebarClient(msg, member),
  );
}

/** Newest message first; clients with no activity sink to the bottom. */
export function compareClientsForSidebar(
  a: WhatsAppSidebarSortableClient,
  b: WhatsAppSidebarSortableClient,
  index?: WhatsAppConversationIndexState | null,
): number {
  const sentA = a.lastMessageAt ? new Date(a.lastMessageAt).getTime() : 0;
  const sentB = b.lastMessageAt ? new Date(b.lastMessageAt).getTime() : 0;
  const validA = !Number.isNaN(sentA) && sentA > 0;
  const validB = !Number.isNaN(sentB) && sentB > 0;
  if (validA && !validB) return -1;
  if (validB && !validA) return 1;
  if (validA && validB && sentA !== sentB) return sentB - sentA;

  const rankA = getEntitySortRank(index, a);
  const rankB = getEntitySortRank(index, b);
  if (rankA != null && rankB != null && rankA !== rankB) return rankA - rankB;
  if (rankA != null && rankB == null) return -1;
  if (rankB != null && rankA == null) return 1;

  return 0;
}

export function sortClientsForSidebar<T extends WhatsAppSidebarSortableClient>(
  clients: T[],
  index?: WhatsAppConversationIndexState | null,
): T[] {
  return [...clients].sort((a, b) => compareClientsForSidebar(a, b, index));
}

/** @deprecated Use sortClientsForSidebar — kept for existing imports. */
export function sortClientsByDbConversationRank<T extends WhatsAppSidebarSortableClient>(
  clients: T[],
  index: WhatsAppConversationIndexState | null | undefined,
): T[] {
  return sortClientsForSidebar(clients, index);
}

export function emptyConversationIndexState(): WhatsAppConversationIndexState {
  return {
    uniqueLeadIds: new Set(),
    uniqueContactIds: new Set(),
    uniqueLegacyIdsFromMessages: new Set(),
    contactToLegacyIdMap: new Map(),
    unreadByLeadId: new Map(),
    unreadByContactId: new Map(),
    unreadByLegacyId: new Map(),
    lastSentAtByLeadId: new Map(),
    lastSentAtByContactId: new Map(),
    lastSentAtByLegacyId: new Map(),
    lastPreviewByLeadId: new Map(),
    lastPreviewByContactId: new Map(),
    lastPreviewByLegacyId: new Map(),
    lastIncomingAtByLeadId: new Map(),
    lastIncomingAtByContactId: new Map(),
    lastIncomingAtByLegacyId: new Map(),
    sortRankByEntityKey: new Map(),
    outgoingBySenderKey: new Map(),
  };
}

function keepLatestSentAt(map: Map<string | number, string>, key: string | number, sentAt: string) {
  const prev = map.get(key);
  if (!prev || new Date(sentAt).getTime() > new Date(prev).getTime()) {
    map.set(key, sentAt);
  }
}

function recordIncomingSentAt(state: WhatsAppConversationIndexState, msg: any, sentAt: string) {
  if (!sentAt || String(msg?.direction || '').toLowerCase() !== 'in') return;
  if (!state.lastIncomingAtByLeadId) state.lastIncomingAtByLeadId = new Map();
  if (!state.lastIncomingAtByContactId) state.lastIncomingAtByContactId = new Map();
  if (!state.lastIncomingAtByLegacyId) state.lastIncomingAtByLegacyId = new Map();
  if (msg.lead_id && (msg.contact_id == null || msg.contact_id === undefined)) {
    for (const key of leadIndexLookupKeys(String(msg.lead_id))) {
      keepLatestSentAt(state.lastIncomingAtByLeadId, key, sentAt);
    }
  }
  if (msg.contact_id) {
    const cid = Number(msg.contact_id);
    if (!Number.isNaN(cid)) keepLatestSentAt(state.lastIncomingAtByContactId, cid, sentAt);
  }
  if (msg.legacy_id && !msg.lead_id && !msg.contact_id) {
    const lid = Number(msg.legacy_id);
    if (!Number.isNaN(lid)) keepLatestSentAt(state.lastIncomingAtByLegacyId, lid, sentAt);
  }
}

export function mergeLatestIncomingAt(
  target: WhatsAppConversationIndexState,
  source: WhatsAppConversationIndexState,
) {
  if (!target.lastIncomingAtByLeadId) target.lastIncomingAtByLeadId = new Map();
  if (!target.lastIncomingAtByContactId) target.lastIncomingAtByContactId = new Map();
  if (!target.lastIncomingAtByLegacyId) target.lastIncomingAtByLegacyId = new Map();
  source.lastIncomingAtByLeadId?.forEach((sentAt, key) => {
    keepLatestSentAt(target.lastIncomingAtByLeadId, key, sentAt);
  });
  source.lastIncomingAtByContactId?.forEach((sentAt, key) => {
    keepLatestSentAt(target.lastIncomingAtByContactId, key, sentAt);
  });
  source.lastIncomingAtByLegacyId?.forEach((sentAt, key) => {
    keepLatestSentAt(target.lastIncomingAtByLegacyId, key, sentAt);
  });
}

function keepLatestPreview<K extends string | number>(
  map: Map<K, WhatsAppLastMessagePreviewEntry>,
  key: K,
  sentAt: string,
  msg: WhatsAppMessagePreviewFields & { direction?: string | null },
) {
  if (!sentAt) return;
  const sentMs = new Date(sentAt).getTime();
  if (Number.isNaN(sentMs)) return;
  const prev = map.get(key);
  if (prev && new Date(prev.sentAt).getTime() >= sentMs) return;
  const direction = msg.direction === 'out' ? 'out' : msg.direction === 'in' ? 'in' : undefined;
  map.set(key, {
    text: formatWhatsAppMessagePreview(msg),
    direction,
    sentAt,
  });
}

function setPreviewFromSummary(
  state: WhatsAppConversationIndexState,
  entityType: 'lead' | 'contact' | 'legacy',
  entityId: string | number,
  sentAt: string,
  preview: string | null | undefined,
  direction: string | null | undefined,
) {
  if (!sentAt || !preview) return;
  const entry: WhatsAppLastMessagePreviewEntry = {
    text: preview,
    direction: direction === 'out' ? 'out' : direction === 'in' ? 'in' : undefined,
    sentAt,
  };
  if (entityType === 'lead') {
    for (const key of leadIndexLookupKeys(String(entityId))) {
      state.lastPreviewByLeadId.set(key, entry);
    }
  } else if (entityType === 'contact') {
    state.lastPreviewByContactId.set(Number(entityId), entry);
  } else {
    state.lastPreviewByLegacyId.set(Number(entityId), entry);
  }
}

function emptyOutgoingParticipation(): WhatsAppOutgoingParticipation {
  return {
    leadIds: new Set(),
    contactIds: new Set(),
    legacyIds: new Set(),
  };
}

function recordOutgoingParticipation(state: WhatsAppConversationIndexState, msg: any) {
  if (String(msg?.direction || '').toLowerCase() !== 'out') return;
  for (const key of messageSenderKeys(msg.sender_id, msg.sender_name)) {
    let bucket = state.outgoingBySenderKey.get(key);
    if (!bucket) {
      bucket = emptyOutgoingParticipation();
      state.outgoingBySenderKey.set(key, bucket);
    }
    if (msg.lead_id) bucket.leadIds.add(String(msg.lead_id));
    const contactId = Number(msg.contact_id);
    if (!Number.isNaN(contactId) && msg.contact_id != null && msg.contact_id !== '') {
      bucket.contactIds.add(contactId);
    }
    const legacyId = Number(msg.legacy_id);
    if (!Number.isNaN(legacyId) && msg.legacy_id != null && msg.legacy_id !== '') {
      bucket.legacyIds.add(legacyId);
    }
  }
}

export function mergeOutgoingParticipation(
  target: WhatsAppConversationIndexState,
  source: WhatsAppConversationIndexState,
) {
  source.outgoingBySenderKey.forEach((bucket, key) => {
    let dest = target.outgoingBySenderKey.get(key);
    if (!dest) {
      dest = emptyOutgoingParticipation();
      target.outgoingBySenderKey.set(key, dest);
    }
    bucket.leadIds.forEach((id) => dest.leadIds.add(id));
    bucket.contactIds.forEach((id) => dest.contactIds.add(id));
    bucket.legacyIds.forEach((id) => dest.legacyIds.add(id));
  });
}

export function participationForActor(
  state: WhatsAppConversationIndexState | null | undefined,
  actor: ConversationStaffActor,
): WhatsAppOutgoingParticipation {
  const out = emptyOutgoingParticipation();
  if (!state) return out;
  for (const key of staffSenderKeys(actor)) {
    const bucket = state.outgoingBySenderKey.get(key);
    if (!bucket) continue;
    bucket.leadIds.forEach((id) => out.leadIds.add(id));
    bucket.contactIds.forEach((id) => out.contactIds.add(id));
    bucket.legacyIds.forEach((id) => out.legacyIds.add(id));
  }
  return out;
}

export function leadIdIsParticipated(participation: WhatsAppOutgoingParticipation, leadId: unknown): boolean {
  const raw = String(leadId || '').trim();
  if (!raw) return false;
  if (participation.leadIds.has(raw)) return true;
  const normalized = normalizeUuidKey(raw);
  if (!normalized) return false;
  for (const id of participation.leadIds) {
    if (normalizeUuidKey(id) === normalized) return true;
  }
  return false;
}

export function applyMessageRowsToIndexState(messages: any[]): WhatsAppConversationIndexState {
  const state = emptyConversationIndexState();
  for (const msg of messages) {
    if (!isCompanyWhatsAppBusinessNumber(msg.business_phone_number_id)) continue;
    recordOutgoingParticipation(state, msg);
    const sentAt = msg.sent_at ? String(msg.sent_at) : '';
    recordIncomingSentAt(state, msg, sentAt);
    if (msg.lead_id) {
      const id = String(msg.lead_id);
      state.uniqueLeadIds.add(id);
      if (msg.contact_id == null || msg.contact_id === undefined) {
        if (sentAt) {
          for (const key of leadIndexLookupKeys(id)) {
            keepLatestSentAt(state.lastSentAtByLeadId, key, sentAt);
            keepLatestPreview(state.lastPreviewByLeadId, key, sentAt, msg);
          }
        }
        if (msg.direction === 'in' && !msg.is_read) {
          state.unreadByLeadId.set(id, (state.unreadByLeadId.get(id) || 0) + 1);
        }
      }
    }
    if (msg.contact_id) {
      const cid = Number(msg.contact_id);
      if (!Number.isNaN(cid)) {
        state.uniqueContactIds.add(cid);
        if (msg.legacy_id) {
          state.contactToLegacyIdMap.set(cid, Number(msg.legacy_id));
        }
        if (sentAt) {
          keepLatestSentAt(state.lastSentAtByContactId, cid, sentAt);
          keepLatestPreview(state.lastPreviewByContactId, cid, sentAt, msg);
        }
        if (msg.direction === 'in' && !msg.is_read) {
          state.unreadByContactId.set(cid, (state.unreadByContactId.get(cid) || 0) + 1);
        }
      }
    }
    if (msg.legacy_id && !msg.lead_id && !msg.contact_id) {
      const lid = Number(msg.legacy_id);
      if (!Number.isNaN(lid)) {
        state.uniqueLegacyIdsFromMessages.add(lid);
        if (sentAt) {
          keepLatestSentAt(state.lastSentAtByLegacyId, lid, sentAt);
          keepLatestPreview(state.lastPreviewByLegacyId, lid, sentAt, msg);
        }
        if (msg.direction === 'in' && !msg.is_read) {
          state.unreadByLegacyId.set(lid, (state.unreadByLegacyId.get(lid) || 0) + 1);
        }
      }
    }
  }
  return state;
}

export function applySummaryRowsToIndexState(
  rows: WhatsAppConversationSummaryRow[],
): WhatsAppConversationIndexState {
  const state = emptyConversationIndexState();
  rows.forEach((row, index) => {
    const unread = Number(row.unread_count) || 0;
    const sentAt = row.last_sent_at ? String(row.last_sent_at) : '';
    if (row.entity_type && row.entity_id) {
      const rank = Number(row.sort_rank) || index + 1;
      state.sortRankByEntityKey.set(
        conversationSummaryEntityKey(row.entity_type, row.entity_id),
        rank,
      );
    }
    if (row.entity_type === 'lead' && row.entity_id) {
      state.uniqueLeadIds.add(row.entity_id);
      if (sentAt) {
        for (const key of leadIndexLookupKeys(row.entity_id)) {
          keepLatestSentAt(state.lastSentAtByLeadId, key, sentAt);
        }
      }
      if (unread > 0) state.unreadByLeadId.set(row.entity_id, unread);
      setPreviewFromSummary(
        state,
        'lead',
        row.entity_id,
        sentAt,
        row.last_message_preview,
        row.last_message_direction,
      );
    } else if (row.entity_type === 'contact' && row.entity_id) {
      const cid = Number(row.entity_id);
      if (Number.isNaN(cid)) return;
      state.uniqueContactIds.add(cid);
      if (row.legacy_id != null && !Number.isNaN(Number(row.legacy_id))) {
        state.contactToLegacyIdMap.set(cid, Number(row.legacy_id));
      }
      if (sentAt) keepLatestSentAt(state.lastSentAtByContactId, cid, sentAt);
      if (unread > 0) state.unreadByContactId.set(cid, unread);
      setPreviewFromSummary(
        state,
        'contact',
        cid,
        sentAt,
        row.last_message_preview,
        row.last_message_direction,
      );
    } else if (row.entity_type === 'legacy' && row.entity_id) {
      const lid = Number(row.entity_id);
      if (Number.isNaN(lid)) return;
      state.uniqueLegacyIdsFromMessages.add(lid);
      if (sentAt) keepLatestSentAt(state.lastSentAtByLegacyId, lid, sentAt);
      if (unread > 0) state.unreadByLegacyId.set(lid, unread);
      setPreviewFromSummary(
        state,
        'legacy',
        lid,
        sentAt,
        row.last_message_preview,
        row.last_message_direction,
      );
    }
  });
  return state;
}

/** Fast path: one RPC instead of paginating every whatsapp_messages row. */
export async function fetchWhatsAppConversationSummary(
  client: SupabaseClient,
  employeeFilter?: WhatsAppConversationEmployeeFilter,
): Promise<WhatsAppConversationSummaryRow[] | null> {
  const employeeId =
    employeeFilter?.employeeId != null && Number.isFinite(Number(employeeFilter.employeeId))
      ? Number(employeeFilter.employeeId)
      : null;
  const employeeName = (employeeFilter?.employeeName || '').trim() || null;
  const newLeadIds = (employeeFilter?.newLeadIds || [])
    .map((id) => {
      const raw = String(id).trim();
      if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(raw)) return raw;
      const hex = raw.replace(/-/g, '');
      if (!/^[0-9a-f]{32}$/i.test(hex)) return '';
      return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
    })
    .filter(Boolean);
  const legacyIds = [...new Set((employeeFilter?.legacyIds || []).filter((n) => Number.isFinite(n)))];
  const contactIds = [...new Set((employeeFilter?.contactIds || []).filter((n) => Number.isFinite(n) && n > 0))];
  const hasIds = newLeadIds.length + legacyIds.length + contactIds.length > 0;

  const controller = new AbortController();
  const abortTimer = setTimeout(() => controller.abort(), 8000);
  try {
    const params: Record<string, unknown> = {
      p_employee_id: employeeId,
      p_employee_name: employeeName,
    };
    if (hasIds) {
      params.p_new_lead_ids = newLeadIds;
      params.p_legacy_ids = legacyIds;
      params.p_contact_ids = contactIds;
    }
    const { data, error } = await client.rpc(
      'whatsapp_conversation_summary',
      params,
      { abortSignal: controller.signal },
    );
    if (error) {
      console.warn(
        'WhatsApp: conversation summary RPC unavailable, using recent-message index fallback',
        error.message,
      );
      return null;
    }
    return (data || []) as WhatsAppConversationSummaryRow[];
  } catch (err) {
    console.warn(
      'WhatsApp: conversation summary RPC unavailable, using recent-message index fallback',
      err instanceof Error ? err.message : err,
    );
    return null;
  } finally {
    clearTimeout(abortTimer);
  }
}

export function maxSentAtMsFromConversationIndex(
  idx: WhatsAppConversationIndexState | null | undefined,
): number {
  if (!idx) return 0;
  let latest = 0;
  const consider = (sentAt: string | undefined) => {
    if (!sentAt) return;
    const t = new Date(sentAt).getTime();
    if (!Number.isNaN(t) && t > latest) latest = t;
  };
  for (const sentAt of idx.lastSentAtByLeadId.values()) consider(sentAt);
  for (const sentAt of idx.lastSentAtByContactId.values()) consider(sentAt);
  for (const sentAt of idx.lastSentAtByLegacyId.values()) consider(sentAt);
  return latest;
}

/** Fallback sort when RPC is missing: last message time only (client-side). */
export function applyFallbackSortRanks(state: WhatsAppConversationIndexState): void {
  type Row = { key: string; sentAt: number };
  const byKey = new Map<string, number>();
  const addRow = (entityType: string, entityId: string, sentAt: string) => {
    const key = conversationSummaryEntityKey(entityType, entityId);
    const ms = new Date(sentAt).getTime();
    if (Number.isNaN(ms)) return;
    const prev = byKey.get(key);
    if (prev == null || ms > prev) byKey.set(key, ms);
  };
  state.lastSentAtByLeadId.forEach((sentAt, id) => addRow('lead', id, sentAt));
  state.lastSentAtByContactId.forEach((sentAt, id) => addRow('contact', String(id), sentAt));
  state.lastSentAtByLegacyId.forEach((sentAt, id) => addRow('legacy', String(id), sentAt));
  const rows = [...byKey.entries()]
    .map(([key, sentAt]) => ({ key, sentAt }))
    .sort((a, b) => b.sentAt - a.sentAt);
  state.sortRankByEntityKey.clear();
  rows.forEach((r, i) => state.sortRankByEntityKey.set(r.key, i + 1));
}

/** Last 24 hours of company-line client replies, used for the closing-window rail filter. */
export async function fetchRecentCompanyLineIncoming(
  client: SupabaseClient,
): Promise<any[]> {
  const since = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  const { data, error } = await client
    .from('whatsapp_messages')
    .select('lead_id, contact_id, legacy_id, sent_at, direction, business_phone_number_id')
    .eq('direction', 'in')
    .or(COMPANY_WHATSAPP_MESSAGE_OR_FILTER)
    .gte('sent_at', since)
    .order('sent_at', { ascending: false })
    .limit(5000);

  if (error) {
    console.error('WhatsApp: recent incoming index error', error);
    return [];
  }
  return data || [];
}

export async function loadWhatsAppConversationIndexState(
  client: SupabaseClient,
  employeeFilter?: WhatsAppConversationEmployeeFilter,
): Promise<WhatsAppConversationIndexState> {
  const summary = await fetchWhatsAppConversationSummary(client, employeeFilter);
  const state = summary
    ? applySummaryRowsToIndexState(summary)
    : applyMessageRowsToIndexState(await fetchWhatsAppMessageIndex(client));
  if (!summary) applyFallbackSortRanks(state);
  mergeLatestIncomingAt(state, applyMessageRowsToIndexState(await fetchRecentCompanyLineIncoming(client)));
  return state;
}

/** My Contacts: only load contacts linked to leads the user can see (not every WA contact_id). */
export async function fetchContactIdsLinkedToLeads(
  client: SupabaseClient,
  newLeadIds: string[],
  legacyLeadIds: number[],
): Promise<number[]> {
  const out = new Set<number>();
  const CHUNK = 80;

  const uniqNew = [...new Set(newLeadIds.map((x) => String(x).trim()).filter(Boolean))];
  for (let i = 0; i < uniqNew.length; i += CHUNK) {
    const chunk = uniqNew.slice(i, i + CHUNK);
    const { data, error } = await client
      .from('lead_leadcontact')
      .select('contact_id')
      .in('newlead_id', chunk);
    if (error) {
      console.error('WhatsApp: lead_leadcontact (newlead) batch error', error);
      continue;
    }
    for (const r of data || []) {
      if (r.contact_id != null) out.add(Number(r.contact_id));
    }
  }

  const uniqLegacy = [...new Set(legacyLeadIds.filter((n) => !Number.isNaN(n)))];
  for (let i = 0; i < uniqLegacy.length; i += CHUNK) {
    const chunk = uniqLegacy.slice(i, i + CHUNK);
    const { data, error } = await client
      .from('lead_leadcontact')
      .select('contact_id')
      .in('lead_id', chunk);
    if (error) {
      console.error('WhatsApp: lead_leadcontact (legacy) batch error', error);
      continue;
    }
    for (const r of data || []) {
      if (r.contact_id != null) out.add(Number(r.contact_id));
    }
  }

  return Array.from(out);
}

/** Local midnight at the start of yesterday. Used to paint recent chats first. */
export function startOfYesterdayLocal(now = new Date()): Date {
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
}

export function isSentAtOnOrAfter(sentAt: string | null | undefined, since: Date): boolean {
  if (!sentAt) return false;
  const ms = new Date(sentAt).getTime();
  return Number.isFinite(ms) && ms >= since.getTime();
}

function lastSentAtForLead(index: WhatsAppConversationIndexState, leadId: string): string | undefined {
  for (const key of leadIndexLookupKeys(leadId)) {
    const sentAt = index.lastSentAtByLeadId.get(key);
    if (sentAt) return sentAt;
  }
  return undefined;
}

export type WhatsAppConversationIdScope = {
  newLeadIds: string[];
  uniqueLeadIds: Set<string>;
  uniqueLegacyIds: Set<string>;
  uniqueContactIds: Set<number>;
};

export function splitConversationIdsByRecency(
  index: WhatsAppConversationIndexState,
  scope: WhatsAppConversationIdScope,
  since: Date,
  alwaysInclude?: {
    newLeadIds?: string[];
    legacyIds?: Array<string | number>;
    contactIds?: number[];
  },
): { recent: WhatsAppConversationIdScope; older: WhatsAppConversationIdScope } {
  const pinnedNew = new Set((alwaysInclude?.newLeadIds || []).map((id) => String(id)));
  const pinnedLegacy = new Set((alwaysInclude?.legacyIds || []).map((id) => String(id)));
  const pinnedContacts = new Set((alwaysInclude?.contactIds || []).map((id) => Number(id)));

  const recent: WhatsAppConversationIdScope = {
    newLeadIds: [],
    uniqueLeadIds: new Set(),
    uniqueLegacyIds: new Set(),
    uniqueContactIds: new Set(),
  };
  const older: WhatsAppConversationIdScope = {
    newLeadIds: [],
    uniqueLeadIds: new Set(),
    uniqueLegacyIds: new Set(),
    uniqueContactIds: new Set(),
  };

  for (const id of scope.newLeadIds) {
    const keepRecent = pinnedNew.has(String(id)) || isSentAtOnOrAfter(lastSentAtForLead(index, id), since);
    (keepRecent ? recent : older).newLeadIds.push(id);
    (keepRecent ? recent : older).uniqueLeadIds.add(id);
  }
  for (const id of scope.uniqueLeadIds) {
    if (recent.uniqueLeadIds.has(id) || older.uniqueLeadIds.has(id)) continue;
    const keepRecent = pinnedNew.has(String(id)) || isSentAtOnOrAfter(lastSentAtForLead(index, id), since);
    (keepRecent ? recent : older).uniqueLeadIds.add(id);
    if (keepRecent) recent.newLeadIds.push(id);
    else older.newLeadIds.push(id);
  }
  for (const id of scope.uniqueLegacyIds) {
    const numeric = Number(id);
    const sentAt = Number.isFinite(numeric) ? index.lastSentAtByLegacyId.get(numeric) : undefined;
    const keepRecent = pinnedLegacy.has(String(id)) || isSentAtOnOrAfter(sentAt, since);
    (keepRecent ? recent : older).uniqueLegacyIds.add(String(id));
  }
  for (const id of scope.uniqueContactIds) {
    const sentAt = index.lastSentAtByContactId.get(Number(id));
    const keepRecent = pinnedContacts.has(Number(id)) || isSentAtOnOrAfter(sentAt, since);
    (keepRecent ? recent : older).uniqueContactIds.add(Number(id));
  }

  return { recent, older };
}

export function conversationIdScopeCount(scope: WhatsAppConversationIdScope): number {
  return scope.newLeadIds.length + scope.uniqueLegacyIds.size + scope.uniqueContactIds.size;
}

export const WHATSAPP_OLDER_CHAT_BATCH_SIZE = 20;

function emptyConversationIdScope(): WhatsAppConversationIdScope {
  return {
    newLeadIds: [],
    uniqueLeadIds: new Set(),
    uniqueLegacyIds: new Set(),
    uniqueContactIds: new Set(),
  };
}

function sentAtMs(sentAt: string | undefined): number {
  if (!sentAt) return 0;
  const ms = new Date(sentAt).getTime();
  return Number.isFinite(ms) ? ms : 0;
}

function addScopeItem(
  scope: WhatsAppConversationIdScope,
  kind: 'lead' | 'legacy' | 'contact',
  id: string,
) {
  if (kind === 'lead') {
    if (!scope.uniqueLeadIds.has(id)) scope.newLeadIds.push(id);
    scope.uniqueLeadIds.add(id);
    return;
  }
  if (kind === 'legacy') {
    scope.uniqueLegacyIds.add(id);
    return;
  }
  scope.uniqueContactIds.add(Number(id));
}

/** Next older-chat batch, newest remaining conversations first. Parent leads of batched contacts stay with that batch. */
export function takeNextConversationIdScopeBatch(
  index: WhatsAppConversationIndexState,
  scope: WhatsAppConversationIdScope,
  batchSize = WHATSAPP_OLDER_CHAT_BATCH_SIZE,
  parentRels?: Array<{
    contact_id?: number | null;
    newlead_id?: string | null;
    lead_id?: string | number | null;
  }>,
): { batch: WhatsAppConversationIdScope; remaining: WhatsAppConversationIdScope } {
  const items: Array<{ kind: 'lead' | 'legacy' | 'contact'; id: string; sentAt: number }> = [];
  const seenLeads = new Set<string>();
  for (const id of scope.newLeadIds) {
    if (seenLeads.has(id)) continue;
    seenLeads.add(id);
    items.push({ kind: 'lead', id, sentAt: sentAtMs(lastSentAtForLead(index, id)) });
  }
  for (const id of scope.uniqueLeadIds) {
    if (seenLeads.has(id)) continue;
    seenLeads.add(id);
    items.push({ kind: 'lead', id, sentAt: sentAtMs(lastSentAtForLead(index, id)) });
  }
  for (const id of scope.uniqueLegacyIds) {
    const numeric = Number(id);
    const sentAt = Number.isFinite(numeric) ? index.lastSentAtByLegacyId.get(numeric) : undefined;
    items.push({ kind: 'legacy', id: String(id), sentAt: sentAtMs(sentAt) });
  }
  for (const id of scope.uniqueContactIds) {
    items.push({
      kind: 'contact',
      id: String(id),
      sentAt: sentAtMs(index.lastSentAtByContactId.get(Number(id))),
    });
  }
  items.sort((a, b) => b.sentAt - a.sentAt || a.id.localeCompare(b.id));

  const chosen = new Set(
    items.slice(0, Math.max(1, batchSize)).map((item) => `${item.kind}:${item.id}`),
  );
  const chosenContacts = new Set(
    items
      .filter((item) => item.kind === 'contact' && chosen.has(`contact:${item.id}`))
      .map((item) => Number(item.id)),
  );
  for (const rel of parentRels || []) {
    if (rel?.contact_id == null || !chosenContacts.has(Number(rel.contact_id))) continue;
    if (rel.newlead_id) {
      const id = String(rel.newlead_id);
      if (scope.uniqueLeadIds.has(id) || scope.newLeadIds.includes(id)) chosen.add(`lead:${id}`);
    }
    if (rel.lead_id != null && rel.lead_id !== '') {
      const id = String(rel.lead_id);
      if (scope.uniqueLegacyIds.has(id)) chosen.add(`legacy:${id}`);
    }
  }

  const batch = emptyConversationIdScope();
  const remaining = emptyConversationIdScope();
  for (const item of items) {
    addScopeItem(chosen.has(`${item.kind}:${item.id}`) ? batch : remaining, item.kind, item.id);
  }
  return { batch, remaining };
}
