import { inboxCutoffForLine, lineUsesFreshInbox } from './whatsappCoexistenceChats';
import { employeeLineCanComposeInCrm } from './whatsappCoexistenceSignup';

export const MY_WHATSAPP_UNREAD_CHANGED_EVENT = 'my-whatsapp-unread-changed';

type QueryClient = {
  from: (table: string) => any;
};

export type WhatsAppUnreadLine = {
  phone_number_id?: string | null;
  connection_mode?: string | null;
  status?: string | null;
  connected_at?: string | null;
  display_phone_number?: string | null;
};

export type WhatsAppUnreadRow = {
  id?: number | null;
  direction?: string | null;
  is_read?: boolean | null;
};

export function cloudApiLineIdsFromNumbers(numbers: WhatsAppUnreadLine[] | null | undefined): string[] {
  return [...new Set(
    (numbers || [])
      .filter((item) => (
        employeeLineCanComposeInCrm(item.connection_mode)
        && String(item.status || '').toLowerCase() !== 'pending'
      ))
      .map((item) => String(item.phone_number_id || '').trim())
      .filter((id) => id && !id.startsWith('pending:')),
  )];
}

export function cloudApiUnreadSinceFromNumbers(numbers: WhatsAppUnreadLine[] | null | undefined): string | null {
  const cutoffs = (numbers || [])
    .filter((item) => lineUsesFreshInbox(item) && String(item.status || '').toLowerCase() !== 'pending')
    .map((item) => inboxCutoffForLine(item))
    .filter((value): value is string => Boolean(value))
    .sort();
  return cutoffs[0] || null;
}

export function isUnreadIncomingWhatsApp(row: WhatsAppUnreadRow | null | undefined): boolean {
  if (!row) return false;
  return String(row.direction || '').toLowerCase() === 'in' && row.is_read !== true;
}

export function unreadIncomingWhatsAppCount(rows: WhatsAppUnreadRow[] | null | undefined): number {
  return (rows || []).reduce((count, row) => count + (isUnreadIncomingWhatsApp(row) ? 1 : 0), 0);
}

export function unreadIncomingWhatsAppIds(rows: WhatsAppUnreadRow[] | null | undefined): number[] {
  return [...new Set(
    (rows || [])
      .filter(isUnreadIncomingWhatsApp)
      .map((row) => Number(row.id))
      .filter((id) => Number.isFinite(id) && id > 0),
  )];
}

export function formatWhatsAppUnreadBadge(count: number): string {
  if (count <= 0) return '';
  return count > 99 ? '99+' : String(count);
}

export function markLocalMessagesRead<T extends { id: number }>(rows: T[], ids: Iterable<number>): T[] {
  const idSet = ids instanceof Set ? ids : new Set(ids);
  if (!idSet.size) return rows;
  return rows.map((row) => (idSet.has(row.id) ? { ...row, is_read: true } : row));
}

export function notifyMyWhatsAppUnreadChanged() {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new Event(MY_WHATSAPP_UNREAD_CHANGED_EVENT));
}

export async function countUnreadOnCloudApiLines(
  client: QueryClient,
  lineIds: string[],
  sinceIso?: string | null,
): Promise<number> {
  const ids = [...new Set(lineIds.map((id) => String(id || '').trim()).filter(Boolean))];
  if (!ids.length) return 0;
  let query = client
    .from('whatsapp_messages')
    .select('id', { count: 'exact', head: true })
    .eq('direction', 'in')
    .in('business_phone_number_id', ids)
    .not('is_read', 'is', true);
  if (sinceIso) query = query.gte('sent_at', sinceIso);
  const { count, error } = await query;
  if (error) throw error;
  return count || 0;
}

export async function markWhatsAppMessagesRead(
  client: QueryClient,
  messageIds: number[],
  readAt = new Date().toISOString(),
): Promise<void> {
  const ids = [...new Set(messageIds.filter((id) => Number.isFinite(id) && id > 0))];
  if (!ids.length) return;
  const { error } = await client
    .from('whatsapp_messages')
    .update({
      is_read: true,
      read_at: readAt,
    })
    .in('id', ids)
    .eq('direction', 'in')
    .not('is_read', 'is', true);
  if (error) throw error;
}
