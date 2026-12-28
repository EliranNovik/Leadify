import { supabase } from './supabase';
import { canonicalWhatsAppPhone } from './whatsappPhone';

export type WhatsAppArchiveContact = {
  id?: string | null;
  phone?: string | null;
  mobile?: string | null;
  displayPhone?: string | null;
  contact_id?: number | null;
  groupedMembers?: Array<{
    id?: string | null;
    phone?: string | null;
    mobile?: string | null;
    contact_id?: number | null;
  }>;
};

export function whatsAppContactArchiveKeys(client: WhatsAppArchiveContact | null | undefined): string[] {
  if (!client) return [];
  const keys = new Set<string>();
  const members = client.groupedMembers?.length ? [client, ...client.groupedMembers] : [client];

  for (const member of members) {
    const phone = canonicalWhatsAppPhone(member.phone || member.mobile || client.displayPhone);
    if (phone) keys.add(phone);
    if (member.contact_id != null && Number.isFinite(Number(member.contact_id))) {
      keys.add(`contact:${Number(member.contact_id)}`);
    }
  }

  if (keys.size === 0 && client.id) {
    keys.add(`id:${String(client.id)}`);
  }

  return Array.from(keys);
}

export function whatsAppContactIsArchived(
  client: WhatsAppArchiveContact | null | undefined,
  archivedKeys: Set<string>,
): boolean {
  return whatsAppContactArchiveKeys(client).some((key) => archivedKeys.has(key));
}

export async function fetchArchivedWhatsAppContactKeys(): Promise<Set<string>> {
  const { data, error } = await supabase
    .from('whatsapp_contacts_archive')
    .select('archive_key');

  if (error) {
    console.error('Error fetching archived WhatsApp contacts:', error);
    throw error;
  }

  return new Set(
    (data ?? [])
      .map((row) => row.archive_key)
      .filter((key): key is string => !!key),
  );
}

export async function archiveWhatsAppContact(client: WhatsAppArchiveContact): Promise<string[]> {
  const keys = whatsAppContactArchiveKeys(client);
  if (keys.length === 0) {
    throw new Error('This contact has no phone or id to archive');
  }

  const {
    data: { user },
  } = await supabase.auth.getUser();

  const phone = canonicalWhatsAppPhone(client.phone || client.mobile || client.displayPhone) || null;
  const contactId = client.contact_id != null ? Number(client.contact_id) : null;
  const archivedAt = new Date().toISOString();

  const { error } = await supabase.from('whatsapp_contacts_archive').upsert(
    keys.map((archive_key) => ({
      archive_key,
      phone_number: archive_key.startsWith('contact:') || archive_key.startsWith('id:') ? phone : archive_key,
      contact_id: contactId,
      archived_at: archivedAt,
      archived_by: user?.id ?? null,
    })),
    { onConflict: 'archive_key' },
  );

  if (error) {
    console.error('Error archiving WhatsApp contact:', error);
    throw error;
  }

  return keys;
}

export async function unarchiveWhatsAppContact(client: WhatsAppArchiveContact): Promise<string[]> {
  const keys = whatsAppContactArchiveKeys(client);
  if (keys.length === 0) {
    throw new Error('This contact has no phone or id to restore');
  }

  const { error } = await supabase
    .from('whatsapp_contacts_archive')
    .delete()
    .in('archive_key', keys);

  if (error) {
    console.error('Error restoring WhatsApp contact from archive:', error);
    throw error;
  }

  const phones = keys.filter((key) => !key.startsWith('contact:') && !key.startsWith('id:'));
  if (phones.length > 0) {
    const { error: phoneError } = await supabase
      .from('whatsapp_contacts_archive')
      .delete()
      .in('phone_number', phones);
    if (phoneError) {
      console.error('Error restoring WhatsApp contact phones from archive:', phoneError);
      throw phoneError;
    }
  }

  const contactIds = keys
    .filter((key) => key.startsWith('contact:'))
    .map((key) => Number(key.slice('contact:'.length)))
    .filter((id) => Number.isFinite(id));
  if (contactIds.length > 0) {
    const { error: contactError } = await supabase
      .from('whatsapp_contacts_archive')
      .delete()
      .in('contact_id', contactIds);
    if (contactError) {
      console.error('Error restoring WhatsApp contact ids from archive:', contactError);
      throw contactError;
    }
  }

  return keys;
}

export function whatsAppContactsArchiveMissingTable(error: unknown): boolean {
  const message = String((error as { message?: string } | null)?.message || error || '').toLowerCase();
  return message.includes('whatsapp_contacts_archive') && (
    message.includes('does not exist')
    || message.includes('schema cache')
    || message.includes('could not find')
  );
}
