import type { WhatsAppTemplate } from './whatsappTemplates';

export type OutgoingWhatsAppMessageDraft = {
  id: number;
  lead_id?: string | number | null;
  sender_id?: string;
  sender_name: string;
  direction: 'out';
  message: string;
  sent_at: string;
  status: string;
  message_type: 'text';
  whatsapp_status?: 'sent' | 'delivered' | 'read' | 'failed';
  whatsapp_message_id?: string;
  template_id?: number;
  contact_id?: number | null;
  phone_number?: string | null;
};

/** Negative numeric ids mark optimistic rows until the server confirms. */
export function isOptimisticWhatsAppMessage(msg: {
  id?: number;
  whatsapp_message_id?: string | null;
}): boolean {
  if (typeof msg.id === 'number' && msg.id < 0) return true;
  return Boolean(msg.whatsapp_message_id?.startsWith('pending-'));
}

export function resolveOutgoingTemplateDisplayMessage(
  template: WhatsAppTemplate,
  filledContent: string | null | undefined,
  newMessageText: string,
): string {
  const payloadText = (filledContent || '').trim();
  if (
    payloadText &&
    !payloadText.includes('TEMPLATE_MARKER:') &&
    !payloadText.startsWith('[Template:')
  ) {
    return payloadText;
  }

  const templateContent = (template.content || '').trim();
  if (templateContent) return templateContent;

  const typed = newMessageText.trim();
  if (typed) return typed;

  return `Template: ${template.title}`;
}

export function createOptimisticOutgoingWhatsAppMessage(
  draft: Omit<OutgoingWhatsAppMessageDraft, 'id' | 'direction' | 'status' | 'message_type'> & {
    message: string;
  },
): OutgoingWhatsAppMessageDraft {
  const now = Date.now();
  return {
    id: -now,
    direction: 'out',
    status: 'sent',
    message_type: 'text',
    whatsapp_status: 'sent',
    whatsapp_message_id: `pending-${now}`,
    ...draft,
  };
}

const NEAR_DUPLICATE_MS = 15_000;
const KEEP_UNCONFIRMED_MS = 120_000;

type DedupeableWhatsAppMessage = {
  id?: number;
  sent_at: string;
  whatsapp_message_id?: string | null;
  direction?: string;
  message?: string;
  message_type?: string;
  media_id?: string | null;
};

function nearDuplicateSignature(msg: DedupeableWhatsAppMessage): string | null {
  const text = (msg.message || '').replace(/\s+/g, ' ').trim();
  const media = (msg.media_id || '').trim();
  if (!text && !media) return null;
  return `${msg.direction || ''}|${msg.message_type || ''}|${text}|${media}`;
}

function isNearDuplicateMessage(kept: DedupeableWhatsAppMessage, msg: DedupeableWhatsAppMessage): boolean {
  const left = nearDuplicateSignature(kept);
  const right = nearDuplicateSignature(msg);
  if (!left || left !== right) return false;
  const delta = Math.abs(new Date(kept.sent_at).getTime() - new Date(msg.sent_at).getTime());
  return Number.isFinite(delta) && delta <= NEAR_DUPLICATE_MS;
}

function keepWhatsAppMessage<T extends DedupeableWhatsAppMessage>(
  kept: T[],
  msg: T,
  waIds: Set<string>,
  ids: Set<number>,
): boolean {
  if (msg.whatsapp_message_id && waIds.has(msg.whatsapp_message_id)) return false;
  if (typeof msg.id === 'number' && ids.has(msg.id)) return false;
  if (kept.some((existing) => isNearDuplicateMessage(existing, msg))) return false;
  if (msg.whatsapp_message_id) waIds.add(msg.whatsapp_message_id);
  if (typeof msg.id === 'number') ids.add(msg.id);
  kept.push(msg);
  return true;
}

/** Append fetched rows without repeating a message already shown in the thread. */
export function appendWhatsAppMessagesDeduped<T extends DedupeableWhatsAppMessage>(
  previous: T[],
  incoming: T[],
): T[] {
  const kept: T[] = [];
  const waIds = new Set<string>();
  const ids = new Set<number>();
  let dropped = false;
  let added = 0;

  for (const msg of previous) {
    if (!keepWhatsAppMessage(kept, msg, waIds, ids)) dropped = true;
  }
  for (const msg of incoming) {
    if (keepWhatsAppMessage(kept, msg, waIds, ids)) added += 1;
    else dropped = true;
  }

  if (!dropped && added === 0) return previous;
  return sortWhatsAppMessagesBySentAt(kept);
}

export function sortWhatsAppMessagesBySentAt<T extends { sent_at: string }>(messages: T[]): T[] {
  return [...messages].sort(
    (a, b) => new Date(a.sent_at).getTime() - new Date(b.sent_at).getTime(),
  );
}

function fetchedContainsMessage<T extends {
  id?: number;
  sent_at: string;
  whatsapp_message_id?: string | null;
  direction?: string;
  message?: string;
  message_type?: string;
  media_id?: string | null;
}>(fetched: T[], message: T): boolean {
  if (message.whatsapp_message_id && fetched.some((row) => row.whatsapp_message_id === message.whatsapp_message_id)) {
    return true;
  }
  if (typeof message.id === 'number' && message.id > 0 && fetched.some((row) => row.id === message.id)) {
    return true;
  }
  if (fetched.some((row) => isNearDuplicateMessage(row, message))) return true;
  if (message.direction !== 'out') return false;
  return fetched.some((row) => {
    if (row.direction !== 'out') return false;
    const left = nearDuplicateSignature(row);
    const right = nearDuplicateSignature(message);
    if (!left || left !== right) return false;
    const delta = Math.abs(new Date(row.sent_at).getTime() - new Date(message.sent_at).getTime());
    return Number.isFinite(delta) && delta <= KEEP_UNCONFIRMED_MS;
  });
}

function shouldKeepUnconfirmedMessage<T extends {
  id?: number;
  direction?: string;
  sent_at: string;
  whatsapp_message_id?: string | null;
}>(message: T): boolean {
  if (isOptimisticWhatsAppMessage(message)) return true;
  const ageMs = Date.now() - new Date(message.sent_at).getTime();
  return Number.isFinite(ageMs) && ageMs >= 0 && ageMs < KEEP_UNCONFIRMED_MS;
}

export function mergeWhatsAppMessagesWithPendingOutgoing<T extends {
  id?: number;
  direction?: string;
  sent_at: string;
  whatsapp_message_id?: string | null;
  message?: string;
  message_type?: string;
  media_id?: string | null;
}>(fetched: T[], previous: T[]): T[] {
  const merged = [...fetched];
  for (const message of previous) {
    if (fetchedContainsMessage(merged, message)) continue;
    if (!shouldKeepUnconfirmedMessage(message)) continue;
    merged.push(message);
  }

  const deduped: T[] = [];
  const seenWaIds = new Set<string>();
  const seenLocalIds = new Set<number>();
  for (const msg of merged) {
    const waId = msg.whatsapp_message_id;
    if (waId) {
      if (seenWaIds.has(waId)) continue;
      seenWaIds.add(waId);
      deduped.push(msg);
      continue;
    }
    if (typeof msg.id === 'number') {
      if (seenLocalIds.has(msg.id)) continue;
      seenLocalIds.add(msg.id);
    }
    deduped.push(msg);
  }

  return sortWhatsAppMessagesBySentAt(deduped);
}

export function applyWhatsAppFetchedMessages<T extends {
  id?: number;
  direction?: string;
  sent_at: string;
  whatsapp_message_id?: string | null;
  message?: string;
  whatsapp_status?: string;
}>(fetched: T[], previous: T[], isPolling: boolean): T[] {
  const merged = mergeWhatsAppMessagesWithPendingOutgoing(fetched, previous);
  if (!isPolling) return merged;

  const hasChanges =
    merged.length !== previous.length ||
    merged.some((msg, index) => {
      const prev = previous[index];
      return (
        !prev ||
        msg.id !== prev.id ||
        msg.message !== prev.message ||
        msg.whatsapp_status !== prev.whatsapp_status
      );
    });

  return hasChanges ? merged : previous;
}
