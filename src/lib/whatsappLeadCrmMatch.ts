import type { SupabaseClient } from '@supabase/supabase-js';
import {
  canonicalWhatsAppPhone,
  collectWhatsAppPhoneVariants,
  digitsOnlyPhone,
  whatsAppPhoneLookupNeedle,
  whatsAppPhonesMatch,
} from './whatsappPhone';
import { linkUnconnectedWhatsAppMessagesToLead } from './whatsappChatMessages';

export type WhatsAppCrmPhoneMatch = {
  lead_id: string | null;
  legacy_id: number | null;
  contact_id: number | null;
};

export type WhatsAppCrmMatchOptions = {
  fuzzy?: boolean;
};

const CONTACT_SELECT =
  'id, phone, mobile, additional_phones, newlead_id, lead_leadcontact(lead_id, newlead_id, main)';
const LEAD_SELECT = 'id, phone, mobile';
const CHUNK = 80;
const QUERY_CONCURRENCY = 4;
const FUZZY_CONCURRENCY = 2;
const NEGATIVE_CACHE_TTL_MS = 5 * 60 * 1000;

type FuzzyCacheEntry = {
  match: WhatsAppCrmPhoneMatch | null;
  at: number;
};

const fuzzyMatchCache = new Map<string, FuzzyCacheEntry>();

export function whatsAppCrmPhoneKey(phone: string | null | undefined): string {
  return canonicalWhatsAppPhone(phone) || digitsOnlyPhone(phone);
}

export function crmMatchIsConnected(match: WhatsAppCrmPhoneMatch | null | undefined): boolean {
  if (!match) return false;
  return Boolean(match.lead_id || match.legacy_id != null || match.contact_id != null);
}

function emptyMatch(): WhatsAppCrmPhoneMatch {
  return { lead_id: null, legacy_id: null, contact_id: null };
}

function mergeMatch(
  current: WhatsAppCrmPhoneMatch | undefined,
  patch: Partial<WhatsAppCrmPhoneMatch>,
): WhatsAppCrmPhoneMatch {
  const base = current || emptyMatch();
  return {
    lead_id: base.lead_id || patch.lead_id || null,
    legacy_id: base.legacy_id ?? patch.legacy_id ?? null,
    contact_id: base.contact_id ?? patch.contact_id ?? null,
  };
}

function parseAdditionalPhones(value: unknown): string[] {
  if (!value) return [];
  if (Array.isArray(value)) {
    return value.map((item) => String(item || '').trim()).filter(Boolean);
  }
  const raw = String(value).trim();
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return parsed.map((item) => String(item || '').trim()).filter(Boolean);
    }
  } catch {
    /* stored as a delimited string */
  }
  return raw
    .split(/[,;|/]/)
    .map((item) => item.trim())
    .filter(Boolean);
}

function contactPhones(contact: {
  phone?: string | null;
  mobile?: string | null;
  additional_phones?: unknown;
}): string[] {
  return [contact.phone, contact.mobile, ...parseAdditionalPhones(contact.additional_phones)].filter(
    (value): value is string => Boolean(value && String(value).trim()),
  );
}

function leadPhones(lead: { phone?: string | null; mobile?: string | null }): string[] {
  return [lead.phone, lead.mobile].filter((value): value is string => Boolean(value && String(value).trim()));
}

function phonesMatchAny(candidatePhones: string[], targetPhones: string[]): boolean {
  return candidatePhones.some((candidate) =>
    targetPhones.some((target) => whatsAppPhonesMatch(candidate, target)),
  );
}

function chunkValues<T>(values: T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let i = 0; i < values.length; i += size) chunks.push(values.slice(i, i + size));
  return chunks;
}

async function mapPool<T, R>(items: T[], concurrency: number, worker: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = [];
  for (let i = 0; i < items.length; i += concurrency) {
    const batch = await Promise.all(items.slice(i, i + concurrency).map((item) => worker(item)));
    results.push(...batch);
  }
  return results;
}

function rememberPhoneMatch(
  matches: Map<string, WhatsAppCrmPhoneMatch>,
  phones: string[],
  candidatePhones: string[],
  patch: Partial<WhatsAppCrmPhoneMatch>,
) {
  for (const phone of phones) {
    if (!phonesMatchAny([phone], candidatePhones)) continue;
    const key = whatsAppCrmPhoneKey(phone);
    if (!key) continue;
    matches.set(key, mergeMatch(matches.get(key), patch));
  }
}

function contactLeadPatch(contact: {
  id?: number | null;
  newlead_id?: string | null;
  lead_leadcontact?: Array<{ lead_id?: number | null; newlead_id?: string | null; main?: unknown }> | null;
}): Partial<WhatsAppCrmPhoneMatch> {
  const links = Array.isArray(contact.lead_leadcontact) ? contact.lead_leadcontact : [];
  const preferred =
    links.find((link) => link?.main === true || link?.main === 'true' || link?.main === 't' || link?.main === '1') ||
    links.find((link) => link?.newlead_id) ||
    links[0] ||
    null;
  return {
    contact_id: contact.id != null ? Number(contact.id) : null,
    lead_id: contact.newlead_id || preferred?.newlead_id || null,
    legacy_id:
      preferred?.lead_id != null && Number.isFinite(Number(preferred.lead_id))
        ? Number(preferred.lead_id)
        : null,
  };
}

function crmLookupPhoneVariants(phones: string[]): string[] {
  const extra: string[] = [];
  for (const phone of phones) {
    const canonical = canonicalWhatsAppPhone(phone);
    if (!canonical.startsWith('972') || canonical.length < 11) continue;
    const local = `0${canonical.slice(3)}`;
    if (local.length >= 4) extra.push(`${local.slice(0, 3)} ${local.slice(3)}`);
    if (local.length === 10) extra.push(`${local.slice(0, 3)} ${local.slice(3, 6)} ${local.slice(6)}`);
  }
  return [
    ...new Set(
      [...phones, ...phones.map((phone) => canonicalWhatsAppPhone(phone)), ...collectWhatsAppPhoneVariants(phones), ...extra].filter(
        Boolean,
      ),
    ),
  ];
}

function lookupErrorMessage(error: { message?: string } | null | undefined): string {
  return error?.message || 'unknown error';
}

function unmatchedPhones(phones: string[], matches: Map<string, WhatsAppCrmPhoneMatch>): string[] {
  return phones.filter((phone) => !crmMatchIsConnected(matches.get(whatsAppCrmPhoneKey(phone))));
}

function cachedFuzzyMatch(phone: string): WhatsAppCrmPhoneMatch | null | undefined {
  const key = whatsAppCrmPhoneKey(phone);
  if (!key) return null;
  const cached = fuzzyMatchCache.get(key);
  if (!cached) return undefined;
  if (!cached.match && Date.now() - cached.at > NEGATIVE_CACHE_TTL_MS) {
    fuzzyMatchCache.delete(key);
    return undefined;
  }
  return cached.match;
}

function storeFuzzyMatch(phone: string, match: WhatsAppCrmPhoneMatch | null) {
  const key = whatsAppCrmPhoneKey(phone);
  if (!key) return;
  fuzzyMatchCache.set(key, { match, at: Date.now() });
}

async function loadLinkedMessagesForPhones(
  client: SupabaseClient,
  phones: string[],
): Promise<Array<{ phone_number?: string | null; lead_id?: string | null; legacy_id?: number | null; contact_id?: number | null }>> {
  const variants = crmLookupPhoneVariants(phones);
  const rows: Array<{
    phone_number?: string | null;
    lead_id?: string | null;
    legacy_id?: number | null;
    contact_id?: number | null;
  }> = [];
  await mapPool(chunkValues(variants, CHUNK), QUERY_CONCURRENCY, async (chunk) => {
    const { data, error } = await client
      .from('whatsapp_messages')
      .select('phone_number, lead_id, legacy_id, contact_id')
      .in('phone_number', chunk)
      .or('lead_id.not.is.null,legacy_id.not.is.null,contact_id.not.is.null')
      .limit(1000);
    if (error) {
      console.error('WhatsApp leads: linked message lookup failed', lookupErrorMessage(error));
      return;
    }
    rows.push(...(data || []));
  });
  return rows;
}

async function loadLeadRowsByVariants(
  client: SupabaseClient,
  table: 'leads' | 'leads_lead',
  phones: string[],
): Promise<Array<{ id: string | number; phone?: string | null; mobile?: string | null }>> {
  const rows: Array<{ id: string | number; phone?: string | null; mobile?: string | null }> = [];
  const seen = new Set<string>();
  const jobs = chunkValues(crmLookupPhoneVariants(phones), CHUNK).flatMap((chunk) =>
    (['phone', 'mobile'] as const).map((column) => ({ chunk, column })),
  );
  await mapPool(jobs, QUERY_CONCURRENCY, async ({ chunk, column }) => {
    const { data, error } = await client.from(table).select(LEAD_SELECT).in(column, chunk).limit(1000);
    if (error) {
      console.error(`WhatsApp leads: ${table} phone lookup failed`, lookupErrorMessage(error));
      return;
    }
    for (const row of data || []) {
      const key = String(row.id);
      if (seen.has(key)) continue;
      seen.add(key);
      rows.push(row as { id: string | number; phone?: string | null; mobile?: string | null });
    }
  });
  return rows;
}

async function loadContactRowsByVariants(client: SupabaseClient, phones: string[]): Promise<any[]> {
  const byId = new Map<number, any>();
  const jobs = chunkValues(crmLookupPhoneVariants(phones), CHUNK).flatMap((chunk) =>
    (['phone', 'mobile'] as const).map((column) => ({ chunk, column })),
  );
  await mapPool(jobs, QUERY_CONCURRENCY, async ({ chunk, column }) => {
    const { data, error } = await client.from('leads_contact').select(CONTACT_SELECT).in(column, chunk).limit(1000);
    if (error) {
      console.error('WhatsApp leads: contact phone lookup failed', lookupErrorMessage(error));
      return;
    }
    for (const row of data || []) {
      const id = Number(row?.id);
      if (Number.isFinite(id)) byId.set(id, row);
    }
  });
  return Array.from(byId.values());
}

async function loadContactsWithAdditionalPhones(client: SupabaseClient): Promise<any[]> {
  const { data, error } = await client
    .from('leads_contact')
    .select(CONTACT_SELECT)
    .not('additional_phones', 'is', null)
    .neq('additional_phones', '')
    .limit(1000);
  if (error) {
    console.error('WhatsApp leads: contact phone lookup failed', lookupErrorMessage(error));
    return [];
  }
  return data || [];
}

async function lookupFuzzyMatchForPhone(
  client: SupabaseClient,
  phone: string,
): Promise<WhatsAppCrmPhoneMatch | null> {
  const cached = cachedFuzzyMatch(phone);
  if (cached !== undefined) return cached;

  const needle = whatsAppPhoneLookupNeedle(phone);
  if (needle.length < 6) {
    storeFuzzyMatch(phone, null);
    return null;
  }

  const leadFilter = `phone.ilike.%${needle}%,mobile.ilike.%${needle}%`;
  const contactFilter = `phone.ilike.%${needle}%,mobile.ilike.%${needle}%,additional_phones.ilike.%${needle}%`;
  const [newLeads, legacyLeads, contacts] = await Promise.all([
    client.from('leads').select(LEAD_SELECT).or(leadFilter).limit(50),
    client.from('leads_lead').select(LEAD_SELECT).or(leadFilter).limit(50),
    client.from('leads_contact').select(CONTACT_SELECT).or(contactFilter).limit(50),
  ]);

  if (newLeads.error || legacyLeads.error || contacts.error) {
    const message =
      lookupErrorMessage(newLeads.error) ||
      lookupErrorMessage(legacyLeads.error) ||
      lookupErrorMessage(contacts.error);
    console.error('WhatsApp leads: fuzzy phone lookup failed', message);
    return null;
  }

  let match = emptyMatch();
  for (const lead of newLeads.data || []) {
    if (phonesMatchAny([phone], leadPhones(lead))) {
      match = mergeMatch(match, { lead_id: String(lead.id) });
    }
  }
  for (const lead of legacyLeads.data || []) {
    if (phonesMatchAny([phone], leadPhones(lead))) {
      match = mergeMatch(match, { legacy_id: Number(lead.id) });
    }
  }
  for (const contact of contacts.data || []) {
    if (phonesMatchAny([phone], contactPhones(contact))) {
      match = mergeMatch(match, contactLeadPatch(contact));
    }
  }

  const connected = crmMatchIsConnected(match) ? match : null;
  storeFuzzyMatch(phone, connected);
  return connected;
}

function applyLeadRows(
  matches: Map<string, WhatsAppCrmPhoneMatch>,
  phones: string[],
  rows: Array<{ id: string | number; phone?: string | null; mobile?: string | null }>,
  kind: 'lead' | 'legacy',
) {
  for (const lead of rows) {
    rememberPhoneMatch(
      matches,
      phones,
      leadPhones(lead),
      kind === 'lead' ? { lead_id: String(lead.id) } : { legacy_id: Number(lead.id) },
    );
  }
}

function applyContactRows(matches: Map<string, WhatsAppCrmPhoneMatch>, phones: string[], contacts: any[]) {
  for (const contact of contacts) {
    rememberPhoneMatch(matches, phones, contactPhones(contact), contactLeadPatch(contact));
  }
}

export async function findCrmMatchesForWhatsAppPhones(
  client: SupabaseClient,
  phones: Array<string | null | undefined>,
  options?: WhatsAppCrmMatchOptions,
): Promise<Map<string, WhatsAppCrmPhoneMatch>> {
  const uniquePhones = [...new Set(phones.map((phone) => String(phone || '').trim()).filter(Boolean))];
  const matches = new Map<string, WhatsAppCrmPhoneMatch>();
  if (uniquePhones.length === 0) return matches;

  const [linkedMessages, newLeads, legacyLeads, contacts, additionalPhoneContacts] = await Promise.all([
    loadLinkedMessagesForPhones(client, uniquePhones),
    loadLeadRowsByVariants(client, 'leads', uniquePhones),
    loadLeadRowsByVariants(client, 'leads_lead', uniquePhones),
    loadContactRowsByVariants(client, uniquePhones),
    loadContactsWithAdditionalPhones(client),
  ]);

  for (const row of linkedMessages) {
    rememberPhoneMatch(matches, uniquePhones, [String(row.phone_number || '')], {
      lead_id: row.lead_id || null,
      legacy_id: row.legacy_id != null ? Number(row.legacy_id) : null,
      contact_id: row.contact_id != null ? Number(row.contact_id) : null,
    });
  }
  applyLeadRows(matches, uniquePhones, newLeads, 'lead');
  applyLeadRows(matches, uniquePhones, legacyLeads, 'legacy');
  applyContactRows(matches, uniquePhones, contacts);
  applyContactRows(matches, uniquePhones, additionalPhoneContacts);

  if (options?.fuzzy !== false) {
    const pending = unmatchedPhones(uniquePhones, matches);
    await mapPool(pending, FUZZY_CONCURRENCY, async (phone) => {
      const fuzzy = await lookupFuzzyMatchForPhone(client, phone);
      if (!crmMatchIsConnected(fuzzy)) return;
      const key = whatsAppCrmPhoneKey(phone);
      if (!key) return;
      matches.set(key, mergeMatch(matches.get(key), fuzzy || {}));
    });
  }

  for (const [key, match] of [...matches.entries()]) {
    if (!crmMatchIsConnected(match)) matches.delete(key);
  }
  return matches;
}

export function filterWhatsAppLeadsWithoutCrmMatch<T extends { phone_number?: string | null; stored_phone_number?: string | null }>(
  leads: T[],
  matches: Map<string, WhatsAppCrmPhoneMatch>,
): T[] {
  return leads.filter((lead) => {
    const keys = [lead.phone_number, lead.stored_phone_number]
      .map((phone) => whatsAppCrmPhoneKey(phone))
      .filter(Boolean);
    return !keys.some((key) => crmMatchIsConnected(matches.get(key)));
  });
}

export async function autoLinkWhatsAppPhonesToCrmMatches(
  client: SupabaseClient,
  phones: Array<{ phone_number?: string | null; stored_phone_number?: string | null }>,
  matches: Map<string, WhatsAppCrmPhoneMatch>,
): Promise<void> {
  const seen = new Set<string>();
  const jobs: Array<() => Promise<void>> = [];
  for (const row of phones) {
    const phone = row.phone_number || row.stored_phone_number;
    const key = whatsAppCrmPhoneKey(phone);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    const match = matches.get(key) || matches.get(whatsAppCrmPhoneKey(row.stored_phone_number));
    if (!crmMatchIsConnected(match) || !phone) continue;
    const patch = match?.lead_id
      ? { lead_id: match.lead_id, legacy_id: null, contact_id: match.contact_id ?? null }
      : match?.legacy_id != null
        ? { lead_id: null, legacy_id: match.legacy_id, contact_id: match.contact_id ?? null }
        : { lead_id: null, legacy_id: null, contact_id: match?.contact_id ?? null };
    jobs.push(async () => {
      const result = await linkUnconnectedWhatsAppMessagesToLead(
        client,
        phone,
        patch,
        row.stored_phone_number ? [row.stored_phone_number] : [],
      );
      if (result.error) {
        console.error('WhatsApp leads: auto-link failed', result.error);
      }
    });
  }
  for (let i = 0; i < jobs.length; i += 4) {
    await Promise.all(jobs.slice(i, i + 4).map((job) => job()));
  }
}
