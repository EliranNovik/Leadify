import type { SupabaseClient } from '@supabase/supabase-js';
import { buildContactBridgeRoute } from './contactBridgeApi';
import { isCompanyWhatsAppBusinessNumber } from './whatsappBusinessLine';
import { canonicalWhatsAppPhone, pickWhatsAppPhoneFromContactFields } from './whatsappPhone';

export type WhatsAppPanelLead = {
  key: string;
  name: string;
  number: string;
  path: string;
  stage: string;
  inactive: boolean;
};

export type WhatsAppPanelContact = {
  id: number;
  name: string;
  path: string;
};

export type WhatsAppPanelMember = {
  id: string;
  isContact?: boolean;
  contact_id?: number | null;
  lead_id?: string | null;
  lead_type?: 'legacy' | 'new';
  lead_number?: string;
  name?: string;
  phone?: string;
  mobile?: string;
  stage?: string;
  status?: string;
};

export type WhatsAppPanelClient = WhatsAppPanelMember & {
  crmName?: string;
  whatsappName?: string;
  displayPhone?: string;
  connectedLeads?: WhatsAppPanelLead[];
  connectedContacts?: WhatsAppPanelContact[];
  groupedMembers?: WhatsAppPanelMember[];
  panelCollapsed?: boolean;
  lastMessageAt?: string;
  unreadCount?: number;
  lastMessagePreview?: string;
  lastMessageDirection?: 'in' | 'out';
  whatsapp_profile_picture_url?: string | null;
};

export type WhatsAppContactPanelMeta = {
  whatsappNamesByPhone: Record<string, string>;
  whatsappNamesByContactId: Record<number, string>;
  crmContactNames: Record<number, string>;
  leadNames: Record<string, string>;
  legacyNames: Record<number, string>;
  leadContactIds: Record<string, number>;
  legacyContactIds: Record<number, number>;
  phonesByContactId?: Record<number, string>;
};

const MESSAGE_NAME_CHUNK = 80;
const CONTACT_FETCH_CHUNK = 100;

export function phoneDigits(value: string | null | undefined): string {
  return String(value || '').replace(/\D/g, '');
}

export function formatWhatsAppContactNumber(phone: string | null | undefined): string {
  const digits = canonicalWhatsAppPhone(phone) || phoneDigits(phone);
  if (!digits) return '';
  if (digits.startsWith('972') && digits.length === 12) {
    return `+972 ${digits.slice(3, 5)}-${digits.slice(5, 8)}-${digits.slice(8)}`;
  }
  if (digits.startsWith('44') && digits.length === 12) {
    return `+44 ${digits.slice(2, 6)} ${digits.slice(6)}`;
  }
  if (digits.startsWith('1') && digits.length === 11) {
    return `+1 ${digits.slice(1, 4)}-${digits.slice(4, 7)}-${digits.slice(7)}`;
  }
  return `+${digits}`;
}

export function titleIsPhoneNumber(title: string, phone: string): boolean {
  const titleDigits = phoneDigits(title);
  const phoneNumberDigits = phoneDigits(phone);
  return Boolean(titleDigits && phoneNumberDigits && titleDigits === phoneNumberDigits);
}

export function usableWhatsAppProfileName(name: string | null | undefined, phone: string | null | undefined): string {
  const trimmed = String(name || '').trim();
  if (!trimmed) return '';
  const digits = phoneDigits(phone);
  if (trimmed === phone || (digits && phoneDigits(trimmed) === digits) || /^\+?[\d\s-]+$/.test(trimmed)) return '';
  if (trimmed.startsWith('WhatsApp User')) return '';
  if (trimmed === 'Unknown Client' || trimmed === 'Unknown contact' || trimmed === 'Unknown') return '';
  if (trimmed.toLowerCase() === 'whatsapp business') return '';
  return trimmed;
}

export function usableCrmContactName(name: string | null | undefined, phone: string | null | undefined): string {
  const trimmed = String(name || '').trim();
  if (!trimmed) return '';
  if (titleIsPhoneNumber(trimmed, phone || '')) return '';
  if (/^contact\s+\d+$/i.test(trimmed)) return '';
  return trimmed;
}

export function resolveWhatsAppContactTitle(opts: {
  whatsappName?: string | null;
  crmContactName?: string | null;
  crmLeadName?: string | null;
  phone?: string | null;
}): string {
  const phone = opts.phone || '';
  return (
    usableWhatsAppProfileName(opts.whatsappName, phone)
    || usableCrmContactName(opts.crmContactName, phone)
    || usableCrmContactName(opts.crmLeadName, phone)
    || formatWhatsAppContactNumber(phone)
    || 'Unknown contact'
  );
}

export function clientPhone(client: WhatsAppPanelMember): string {
  return pickWhatsAppPhoneFromContactFields(client.phone, client.mobile);
}

function legacyPanelId(client: WhatsAppPanelMember): number | null {
  const legacy = client.lead_type === 'legacy' || String(client.id || '').startsWith('legacy_');
  if (!legacy) return null;
  const raw = Number(String(client.id || '').replace(/^legacy_/i, '') || String(client.lead_id || '').replace(/^legacy_/i, ''));
  return Number.isFinite(raw) && raw > 0 ? raw : null;
}

function linkedContactId(client: WhatsAppPanelMember, meta?: WhatsAppContactPanelMeta): number | null {
  if (client.contact_id != null && Number.isFinite(Number(client.contact_id))) {
    return Number(client.contact_id);
  }
  if (!meta) return null;
  const legacyId = legacyPanelId(client);
  if (legacyId != null) return meta.legacyContactIds[legacyId] ?? null;
  const leadId = String(client.lead_id || client.id || '').trim();
  return leadId ? meta.leadContactIds[leadId] ?? null : null;
}

export function resolveWhatsAppPanelPhone(
  client: WhatsAppPanelMember,
  phonesByContactId: Record<number, string> = {},
  meta?: WhatsAppContactPanelMeta,
): string {
  const own = clientPhone(client);
  if (canonicalWhatsAppPhone(own)) return own;
  const contactId = linkedContactId(client, meta);
  if (contactId != null) {
    const linked = pickWhatsAppPhoneFromContactFields(phonesByContactId[contactId], '');
    if (canonicalWhatsAppPhone(linked)) return linked;
  }
  return own;
}

export function whatsAppContactGroupKey(
  client: WhatsAppPanelMember,
  phonesByContactId: Record<number, string> = {},
  meta?: WhatsAppContactPanelMeta,
): string {
  const phone = canonicalWhatsAppPhone(resolveWhatsAppPanelPhone(client, phonesByContactId, meta));
  if (phone) return `p:${phone}`;
  if (client.isContact && client.contact_id != null) return `c:${client.contact_id}`;
  return `id:${client.id}`;
}

export function whatsAppPanelsNeedCollapse(clients: WhatsAppPanelClient[]): boolean {
  if (!clients.length) return false;
  if (clients.some((client) => !client.panelCollapsed)) return true;
  const phones = new Set<string>();
  for (const client of clients) {
    const phone = canonicalWhatsAppPhone(clientPhone(client));
    if (!phone) continue;
    if (phones.has(phone)) return true;
    phones.add(phone);
  }
  return false;
}

function isLeadInactive(status: string | number | null | undefined, legacy: boolean): boolean {
  const value = String(status ?? '').trim().toLowerCase();
  if (value === 'inactive' || value === 'unactivated') return true;
  return legacy && value === '10';
}

function leadPath(client: WhatsAppPanelMember): string {
  const legacy = client.lead_type === 'legacy' || String(client.id).startsWith('legacy_');
  const number = String(client.lead_number || '').trim();
  if (legacy) {
    const raw = String(client.id).replace(/^legacy_/i, '') || String(client.lead_id || '').replace(/^legacy_/i, '');
    return `/clients/${encodeURIComponent(number || raw)}`;
  }
  if (client.isContact && client.lead_id) {
    return `/clients/${encodeURIComponent(number || String(client.lead_id))}`;
  }
  return `/clients/${encodeURIComponent(number || String(client.id))}`;
}

function leadKey(client: WhatsAppPanelMember): string | null {
  if (client.lead_type === 'legacy' || String(client.id).startsWith('legacy_')) {
    const raw = String(client.id).replace(/^legacy_/i, '') || String(client.lead_id || '').replace(/^legacy_/i, '');
    return raw ? `legacy:${raw}` : null;
  }
  if (client.isContact && client.lead_id) return `lead:${client.lead_id}`;
  if (!client.isContact) return `lead:${client.id}`;
  return null;
}

function pickPrimary(members: WhatsAppPanelClient[]): WhatsAppPanelClient {
  const contacts = members.filter((member) => member.isContact && member.contact_id != null);
  const pool = contacts.length ? contacts : members;
  return [...pool].sort((a, b) => String(b.lastMessageAt || '').localeCompare(String(a.lastMessageAt || '')))[0];
}

function latestMember(members: WhatsAppPanelClient[]): WhatsAppPanelClient {
  return [...members].sort((a, b) => String(b.lastMessageAt || '').localeCompare(String(a.lastMessageAt || '')))[0];
}

export function collectWhatsAppPanelConnections(
  members: WhatsAppPanelClient[],
  meta: WhatsAppContactPanelMeta,
): { leads: WhatsAppPanelLead[]; contacts: WhatsAppPanelContact[] } {
  const leads: WhatsAppPanelLead[] = [];
  const contacts: WhatsAppPanelContact[] = [];
  const seenLeads = new Set<string>();
  const seenContacts = new Set<number>();

  const addContact = (contactId: number | null | undefined, fallbackName?: string) => {
    if (contactId == null || seenContacts.has(contactId)) return;
    seenContacts.add(contactId);
    contacts.push({
      id: contactId,
      name: meta.crmContactNames[contactId] || fallbackName || 'Contact',
      path: buildContactBridgeRoute(contactId),
    });
  };

  for (const member of members) {
    const key = leadKey(member);
    if (key && !seenLeads.has(key)) {
      seenLeads.add(key);
      const legacy = key.startsWith('legacy:');
      const number = String(member.lead_number || '').trim() || key.split(':')[1];
      leads.push({
        key,
        name:
          usableCrmContactName(member.isContact ? '' : member.name, clientPhone(member))
          || (key.startsWith('legacy:') ? meta.legacyNames[Number(key.slice('legacy:'.length))] : meta.leadNames[key.slice('lead:'.length)])
          || number,
        number,
        path: leadPath(member),
        stage: member.stage ? String(member.stage) : '',
        inactive: isLeadInactive(member.status, legacy),
      });
    }
    if (member.contact_id != null) addContact(Number(member.contact_id), member.isContact ? member.name : undefined);
    if (!member.isContact && key?.startsWith('lead:')) {
      addContact(meta.leadContactIds[String(member.id)] ?? meta.leadContactIds[String(member.lead_id || '')]);
    }
    if (!member.isContact && key?.startsWith('legacy:')) {
      const raw = Number(key.slice('legacy:'.length));
      if (Number.isFinite(raw)) addContact(meta.legacyContactIds[raw]);
    }
  }

  leads.sort((a, b) => a.number.localeCompare(b.number, undefined, { numeric: true }));
  contacts.sort((a, b) => a.name.localeCompare(b.name));
  return { leads, contacts };
}

export function collapseWhatsAppContactClients<T extends WhatsAppPanelClient>(
  clients: T[],
  meta: WhatsAppContactPanelMeta,
): T[] {
  const phonesByContactId: Record<number, string> = { ...(meta.phonesByContactId || {}) };
  for (const client of clients) {
    if (client.contact_id == null) continue;
    const phone = clientPhone(client);
    if (canonicalWhatsAppPhone(phone)) phonesByContactId[Number(client.contact_id)] = phone;
  }

  const groups = new Map<string, T[]>();
  for (const client of clients) {
    const key = whatsAppContactGroupKey(client, phonesByContactId, meta);
    const list = groups.get(key) || [];
    list.push(client);
    groups.set(key, list);
  }

  return Array.from(groups.values()).map((members) => {
    const primary = pickPrimary(members);
    const latest = latestMember(members);
    const phone =
      members.map((member) => resolveWhatsAppPanelPhone(member, phonesByContactId, meta)).find((value) => canonicalWhatsAppPhone(value))
      || '';
    const canonical = canonicalWhatsAppPhone(phone);
    const connections = collectWhatsAppPanelConnections(members, meta);
    const crmContactName =
      (primary.contact_id != null ? meta.crmContactNames[Number(primary.contact_id)] : '')
      || connections.contacts[0]?.name
      || members.find((member) => member.isContact)?.name
      || '';
    const crmLeadName = members.find((member) => !member.isContact)?.name || '';
    const whatsappName =
      (canonical && meta.whatsappNamesByPhone[canonical])
      || (primary.contact_id != null ? meta.whatsappNamesByContactId[Number(primary.contact_id)] : '')
      || '';
    const title = resolveWhatsAppContactTitle({
      whatsappName,
      crmContactName,
      crmLeadName,
      phone,
    });
    const unreadCount = members.reduce(
      (max, member) => Math.max(max, Number(member.unreadCount) || 0),
      0,
    );

    return {
      ...primary,
      name: title,
      crmName: usableCrmContactName(crmContactName, phone) || usableCrmContactName(crmLeadName, phone) || primary.name,
      whatsappName: usableWhatsAppProfileName(whatsappName, phone) || undefined,
      displayPhone: formatWhatsAppContactNumber(phone) || undefined,
      phone: phone || primary.phone,
      mobile: primary.mobile || phone,
      connectedLeads: connections.leads,
      connectedContacts: connections.contacts,
      groupedMembers: members.map((member) => ({
        id: member.id,
        isContact: member.isContact,
        contact_id: member.contact_id,
        lead_id: member.lead_id,
        lead_type: member.lead_type,
        lead_number: member.lead_number,
        name: member.name,
        phone: member.phone,
        mobile: member.mobile,
        stage: member.stage,
        status: member.status,
      })),
      panelCollapsed: true,
      lastMessageAt: latest.lastMessageAt || primary.lastMessageAt,
      lastMessagePreview: latest.lastMessagePreview || primary.lastMessagePreview,
      lastMessageDirection: latest.lastMessageDirection || primary.lastMessageDirection,
      unreadCount,
      whatsapp_profile_picture_url:
        primary.whatsapp_profile_picture_url
        || members.find((member) => member.whatsapp_profile_picture_url)?.whatsapp_profile_picture_url
        || null,
    };
  });
}

export function whatsAppPanelContainsClient(panel: WhatsAppPanelClient, candidate: WhatsAppPanelMember | null | undefined): boolean {
  if (!candidate) return false;
  if (panel.id === candidate.id) return true;
  if (panel.contact_id != null && candidate.contact_id != null && Number(panel.contact_id) === Number(candidate.contact_id)) {
    return true;
  }
  return Boolean(panel.groupedMembers?.some((member) => (
    member.id === candidate.id
    || (member.contact_id != null && candidate.contact_id != null && Number(member.contact_id) === Number(candidate.contact_id))
  )));
}

export function whatsAppPanelSearchText(client: WhatsAppPanelClient): string {
  const leadText = (client.connectedLeads || []).map((lead) => `${lead.name} ${lead.number}`).join(' ');
  const contactText = (client.connectedContacts || []).map((contact) => contact.name).join(' ');
  return [
    client.name,
    client.crmName,
    client.whatsappName,
    client.displayPhone,
    client.phone,
    client.mobile,
    client.lead_number,
    leadText,
    contactText,
  ].filter(Boolean).join(' ').toLowerCase();
}

async function fetchInChunks<T>(
  ids: T[],
  size: number,
  loader: (chunk: T[]) => Promise<void>,
) {
  for (let i = 0; i < ids.length; i += size) {
    await loader(ids.slice(i, i + size));
  }
}

function rememberWhatsAppName(
  meta: WhatsAppContactPanelMeta,
  row: { phone_number?: string | null; contact_id?: number | null; sender_name?: string | null },
) {
  const name = usableWhatsAppProfileName(row.sender_name, row.phone_number);
  if (!name) return;
  const phone = canonicalWhatsAppPhone(row.phone_number);
  if (phone && !meta.whatsappNamesByPhone[phone]) meta.whatsappNamesByPhone[phone] = name;
  const contactId = Number(row.contact_id);
  if (Number.isFinite(contactId) && contactId > 0 && !meta.whatsappNamesByContactId[contactId]) {
    meta.whatsappNamesByContactId[contactId] = name;
  }
}

export async function loadWhatsAppContactPanelMeta(
  client: SupabaseClient,
  rows: WhatsAppPanelMember[],
): Promise<WhatsAppContactPanelMeta> {
  const meta: WhatsAppContactPanelMeta = {
    whatsappNamesByPhone: {},
    whatsappNamesByContactId: {},
    crmContactNames: {},
    leadNames: {},
    legacyNames: {},
    leadContactIds: {},
    legacyContactIds: {},
    phonesByContactId: {},
  };

  const contactIds = new Set<number>();
  const newLeadIds = new Set<string>();
  const legacyIds = new Set<number>();

  for (const row of rows) {
    if (row.contact_id != null) contactIds.add(Number(row.contact_id));
    const legacy = row.lead_type === 'legacy' || String(row.id).startsWith('legacy_');
    if (legacy) {
      const raw = Number(String(row.id).replace(/^legacy_/i, '') || String(row.lead_id || '').replace(/^legacy_/i, ''));
      if (Number.isFinite(raw) && raw > 0) legacyIds.add(raw);
    } else if (row.isContact && row.lead_id) {
      newLeadIds.add(String(row.lead_id));
    } else if (!row.isContact && row.id) {
      newLeadIds.add(String(row.id));
    }
  }

  await fetchInChunks([...newLeadIds], CONTACT_FETCH_CHUNK, async (chunk) => {
    const { data } = await client.from('lead_leadcontact').select('contact_id, newlead_id, main').in('newlead_id', chunk);
    for (const link of data || []) {
      if (link.contact_id == null || !link.newlead_id) continue;
      const leadId = String(link.newlead_id);
      if (link.main || meta.leadContactIds[leadId] == null) meta.leadContactIds[leadId] = Number(link.contact_id);
      contactIds.add(Number(link.contact_id));
    }
  });

  await fetchInChunks([...legacyIds], CONTACT_FETCH_CHUNK, async (chunk) => {
    const { data } = await client.from('lead_leadcontact').select('contact_id, lead_id, main').in('lead_id', chunk);
    for (const link of data || []) {
      if (link.contact_id == null || link.lead_id == null) continue;
      const leadId = Number(link.lead_id);
      if (link.main || meta.legacyContactIds[leadId] == null) meta.legacyContactIds[leadId] = Number(link.contact_id);
      contactIds.add(Number(link.contact_id));
    }
  });

  await fetchInChunks([...contactIds], CONTACT_FETCH_CHUNK, async (chunk) => {
    const { data } = await client.from('leads_contact').select('id, name, phone, mobile').in('id', chunk);
    for (const contact of data || []) {
      if (contact.name) meta.crmContactNames[Number(contact.id)] = String(contact.name);
      const phone = pickWhatsAppPhoneFromContactFields(contact.phone, contact.mobile);
      if (canonicalWhatsAppPhone(phone)) meta.phonesByContactId![Number(contact.id)] = phone;
    }
  });

  await fetchInChunks([...newLeadIds], CONTACT_FETCH_CHUNK, async (chunk) => {
    const { data } = await client.from('leads').select('id, name').in('id', chunk);
    for (const lead of data || []) {
      if (lead.name) meta.leadNames[String(lead.id)] = String(lead.name);
    }
  });

  await fetchInChunks([...legacyIds], CONTACT_FETCH_CHUNK, async (chunk) => {
    const { data } = await client.from('leads_lead').select('id, name').in('id', chunk);
    for (const lead of data || []) {
      if (lead.name) meta.legacyNames[Number(lead.id)] = String(lead.name);
    }
  });

  await fetchInChunks([...contactIds], MESSAGE_NAME_CHUNK, async (chunk) => {
    const { data } = await client
      .from('whatsapp_messages')
      .select('phone_number, contact_id, sender_name, sent_at, business_phone_number_id')
      .eq('direction', 'in')
      .in('contact_id', chunk)
      .or('business_phone_number_id.is.null,business_phone_number_id.eq.601524413037232')
      .order('sent_at', { ascending: false })
      .limit(chunk.length * 8);
    for (const row of data || []) rememberWhatsAppName(meta, row);
  });

  await fetchInChunks([...newLeadIds], MESSAGE_NAME_CHUNK, async (chunk) => {
    const { data } = await client
      .from('whatsapp_messages')
      .select('phone_number, contact_id, sender_name, sent_at, business_phone_number_id')
      .eq('direction', 'in')
      .in('lead_id', chunk)
      .or('business_phone_number_id.is.null,business_phone_number_id.eq.601524413037232')
      .order('sent_at', { ascending: false })
      .limit(chunk.length * 8);
    for (const row of data || []) rememberWhatsAppName(meta, row);
  });

  await fetchInChunks([...legacyIds], MESSAGE_NAME_CHUNK, async (chunk) => {
    const { data } = await client
      .from('whatsapp_messages')
      .select('phone_number, contact_id, sender_name, sent_at, business_phone_number_id')
      .eq('direction', 'in')
      .in('legacy_id', chunk)
      .or('business_phone_number_id.is.null,business_phone_number_id.eq.601524413037232')
      .order('sent_at', { ascending: false })
      .limit(chunk.length * 8);
    for (const row of data || []) rememberWhatsAppName(meta, row);
  });

  return meta;
}

export function collectWhatsAppPanelIdentity(clients: WhatsAppPanelClient[]) {
  const contactIds = new Set<number>();
  const leadIds = new Set<string>();
  const legacyIds = new Set<number>();
  const phones = new Set<string>();

  const addMember = (member: WhatsAppPanelMember) => {
    if (member.contact_id != null && Number.isFinite(Number(member.contact_id))) {
      contactIds.add(Number(member.contact_id));
    }
    const legacy = member.lead_type === 'legacy' || String(member.id || '').startsWith('legacy_');
    if (legacy) {
      const raw = Number(String(member.id || '').replace(/^legacy_/, '') || member.lead_id);
      if (Number.isFinite(raw) && raw > 0) legacyIds.add(raw);
    } else if (!member.isContact) {
      const leadId = String(member.lead_id || member.id || '').trim();
      if (leadId) leadIds.add(leadId);
    }
    const phone = canonicalWhatsAppPhone(clientPhone(member));
    if (phone) phones.add(phone);
  };

  for (const client of clients) {
    addMember(client);
    for (const member of client.groupedMembers || []) addMember(member);
  }

  return { contactIds, leadIds, legacyIds, phones };
}

export function whatsAppPanelMetaFromClients(clients: WhatsAppPanelClient[]): WhatsAppContactPanelMeta {
  const meta: WhatsAppContactPanelMeta = {
    whatsappNamesByPhone: {},
    whatsappNamesByContactId: {},
    crmContactNames: {},
    leadNames: {},
    legacyNames: {},
    leadContactIds: {},
    legacyContactIds: {},
    phonesByContactId: {},
  };
  for (const client of clients) {
    const members = client.groupedMembers?.length ? [client, ...client.groupedMembers] : [client];
    const phone = canonicalWhatsAppPhone(clientPhone(client));
    if (phone && client.whatsappName) meta.whatsappNamesByPhone[phone] = client.whatsappName;
    if (client.contact_id != null && client.crmName) {
      meta.crmContactNames[Number(client.contact_id)] = client.crmName;
    }
    for (const member of members) {
      const memberPhone = clientPhone(member) || clientPhone(client);
      if (member.contact_id != null && canonicalWhatsAppPhone(memberPhone)) {
        meta.phonesByContactId![Number(member.contact_id)] = memberPhone;
      }
      const legacyId = legacyPanelId(member);
      if (legacyId != null && member.contact_id != null) {
        meta.legacyContactIds[legacyId] = Number(member.contact_id);
      } else if (!member.isContact && member.id && member.contact_id != null) {
        meta.leadContactIds[String(member.id)] = Number(member.contact_id);
      }
    }
    if (!client.isContact && client.lead_type !== 'legacy' && client.id) {
      meta.leadNames[String(client.id)] = client.crmName || client.name || '';
    }
    for (const contact of client.connectedContacts || []) {
      if (contact.name) meta.crmContactNames[Number(contact.id)] = contact.name;
    }
  }
  return meta;
}

export function expandWhatsAppPanelClients<T extends WhatsAppPanelClient>(rows: T[]): T[] {
  const expanded: T[] = [];
  for (const row of rows) {
    if (row.panelCollapsed && row.groupedMembers?.length) {
      for (const member of row.groupedMembers) {
        expanded.push({
          ...row,
          ...member,
          panelCollapsed: false,
          groupedMembers: undefined,
          connectedLeads: undefined,
          connectedContacts: undefined,
          lastMessageAt: undefined,
          lastMessagePreview: undefined,
          lastMessageDirection: undefined,
          unreadCount: undefined,
        });
      }
    } else {
      expanded.push(row);
    }
  }
  return expanded;
}

export type CompanyLineConversationKeys = {
  phones: Set<string>;
  contactIds: Set<number>;
  leadIds: Set<string>;
  legacyIds: Set<number>;
};

export function emptyCompanyLineConversationKeys(): CompanyLineConversationKeys {
  return {
    phones: new Set(),
    contactIds: new Set(),
    leadIds: new Set(),
    legacyIds: new Set(),
  };
}

export function addCompanyLineConversationMessage(
  keys: CompanyLineConversationKeys,
  message: {
    phone_number?: string | null;
    contact_id?: number | null;
    lead_id?: string | null;
    legacy_id?: number | null;
    business_phone_number_id?: string | null;
  },
) {
  if (!isCompanyWhatsAppBusinessNumber(message.business_phone_number_id)) return;
  const phone = canonicalWhatsAppPhone(message.phone_number);
  if (phone) keys.phones.add(phone);
  const contactId = Number(message.contact_id);
  if (Number.isFinite(contactId) && contactId > 0) keys.contactIds.add(contactId);
  if (message.lead_id) keys.leadIds.add(String(message.lead_id));
  const legacyId = Number(message.legacy_id);
  if (Number.isFinite(legacyId) && legacyId > 0) keys.legacyIds.add(legacyId);
}

export async function loadCompanyLineConversationKeys(
  client: SupabaseClient,
  opts?: { since?: Date },
): Promise<{ keys: CompanyLineConversationKeys; ok: boolean }> {
  const keys = emptyCompanyLineConversationKeys();
  const pageSize = 1000;
  let from = 0;
  for (;;) {
    let query = client
      .from('whatsapp_messages')
      .select('phone_number, contact_id, lead_id, legacy_id, business_phone_number_id')
      .order('id', { ascending: true })
      .range(from, from + pageSize - 1);
    if (opts?.since) {
      query = query.gte('sent_at', opts.since.toISOString());
    }
    const { data, error } = await query;
    if (error) {
      console.error('WhatsApp: company line conversation keys failed', error);
      return { keys, ok: false };
    }
    for (const row of data || []) addCompanyLineConversationMessage(keys, row);
    if (!data || data.length < pageSize) break;
    from += pageSize;
  }
  return { keys, ok: true };
}

export function cloneCompanyLineConversationKeys(
  keys: CompanyLineConversationKeys,
): CompanyLineConversationKeys {
  return {
    phones: new Set(keys.phones),
    contactIds: new Set(keys.contactIds),
    leadIds: new Set(keys.leadIds),
    legacyIds: new Set(keys.legacyIds),
  };
}

export function clientMatchesCompanyLineConversations(
  client: WhatsAppPanelClient,
  keys: CompanyLineConversationKeys,
): boolean {
  const members = client.groupedMembers?.length ? [client, ...client.groupedMembers] : [client];
  for (const member of members) {
    const phone = canonicalWhatsAppPhone(clientPhone(member) || client.displayPhone);
    if (phone && keys.phones.has(phone)) return true;
    if (member.contact_id != null && keys.contactIds.has(Number(member.contact_id))) return true;
    if (member.lead_id && keys.leadIds.has(String(member.lead_id))) return true;
    const legacy = member.lead_type === 'legacy' || String(member.id || '').startsWith('legacy_');
    if (legacy) {
      const raw = Number(String(member.id || '').replace(/^legacy_/i, '') || String(member.lead_id || '').replace(/^legacy_/i, ''));
      if (Number.isFinite(raw) && keys.legacyIds.has(raw)) return true;
    } else if (!member.isContact && member.id && keys.leadIds.has(String(member.id))) {
      return true;
    }
  }
  return false;
}

export async function applyWhatsAppContactPanel<T extends WhatsAppPanelClient>(
  client: SupabaseClient,
  rows: T[],
): Promise<T[]> {
  if (!rows.length) return rows;
  if (!whatsAppPanelsNeedCollapse(rows)) return rows;
  const expanded = expandWhatsAppPanelClients(rows);
  const meta = await loadWhatsAppContactPanelMeta(client, expanded);
  return collapseWhatsAppContactClients(expanded, meta);
}
