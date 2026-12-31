import { supabase } from './supabase';
import { getSourceDisplayFromJoin } from './leadSourceId';
import {
  collectWhatsAppPhoneVariants,
  whatsAppPhoneLookupNeedle,
  whatsAppPhonesMatch,
} from './whatsappPhone';

export type DuplicateContactMatch = {
  contactId: number;
  contactName: string;
  contactEmail: string | null;
  contactPhone: string | null;
  contactMobile: string | null;
  contactCountry: string | null;
  leadId: string | number;
  leadNumber: string;
  leadName: string;
  leadType: 'new' | 'legacy';
  matchingFields: string[];
  stage: string | number | null;
  stageColour?: string | null;
  category: string | null;
  topic: string | null;
  source: string | null;
  status: string | number | null;
  /** True when this row is the lead the page was opened from. */
  isCurrentLead?: boolean;
};

function getCategoryDisplayFromJoin(lead: any): string | null {
  const cat = lead?.misc_category;
  if (!cat) return null;
  const record = Array.isArray(cat) ? cat[0] : cat;
  if (!record?.name) return null;
  const main = Array.isArray(record.misc_maincategory)
    ? record.misc_maincategory[0]
    : record.misc_maincategory;
  return main?.name ? `${record.name} (${main.name})` : record.name || null;
}

function getStageMetaFromJoin(lead: any): { name: string | null; colour: string | null } {
  const stageJoin = Array.isArray(lead?.lead_stages) ? lead.lead_stages[0] : lead?.lead_stages;
  if (stageJoin?.name) {
    return {
      name: String(stageJoin.name),
      colour: stageJoin.colour ? String(stageJoin.colour) : null,
    };
  }
  if (lead?.stage != null && lead.stage !== '') {
    return { name: String(lead.stage), colour: null };
  }
  return { name: null, colour: null };
}

const DUPLICATE_CONTACTS_CACHE_PREFIX = 'clientsPage_duplicateContacts_v3_';
const INVALID_EMAIL_MARKERS = new Set(['', '---', '--', 'n/a', 'na', 'null', 'undefined', 'none']);
const CONTACT_DUP_SELECT =
  'id, name, email, phone, mobile, additional_emails, additional_phones, country_id, misc_country!country_id(id, name)';

type PhoneIdentity = {
  email?: string | null;
  phone?: string | null;
  mobile?: string | null;
  extraEmails?: string[];
  extraPhones?: string[];
};

export function duplicateContactsSessionKey(storageKey: string): string {
  return `${DUPLICATE_CONTACTS_CACHE_PREFIX}${storageKey}`;
}

function quoteFilterValue(value: string): string {
  return `"${String(value).replace(/"/g, '')}"`;
}

export function sameLeadId(a: unknown, b: unknown): boolean {
  return a != null && b != null && String(a) === String(b);
}

/** Legacy masters often store `master_id` as '' instead of null. */
export function isMasterLeadRow(lead: { master_id?: unknown } | null | undefined): boolean {
  const master = lead?.master_id;
  if (master == null) return true;
  return String(master).trim() === '';
}

export function normalizeDuplicateEmail(value: string | null | undefined): string {
  const raw = String(value || '').trim().toLowerCase();
  if (!raw || INVALID_EMAIL_MARKERS.has(raw)) return '';
  if (!raw.includes('@') || raw.startsWith('@') || raw.endsWith('@')) return '';
  return raw;
}

function parseAdditionalList(value: unknown): string[] {
  if (value == null || value === '') return [];
  if (Array.isArray(value)) return value.flatMap(parseAdditionalList);
  if (typeof value === 'object') return Object.values(value).flatMap(parseAdditionalList);
  const raw = String(value).trim();
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed) || (parsed && typeof parsed === 'object')) {
      return parseAdditionalList(parsed);
    }
  } catch {
    /* delimited string */
  }
  return raw
    .split(/[,;|/]/)
    .map((item) => item.replace(/^additional (?:e-?mail|phone)s?:\s*/i, '').trim())
    .filter(Boolean);
}

function identityEmails(identity: PhoneIdentity): string[] {
  return [
    ...new Set(
      [identity.email, ...(identity.extraEmails || [])]
        .map(normalizeDuplicateEmail)
        .filter(Boolean),
    ),
  ];
}

function identityPhones(identity: PhoneIdentity): string[] {
  return [identity.phone, identity.mobile, ...(identity.extraPhones || [])].filter(
    (value): value is string => Boolean(value && String(value).trim()),
  );
}

function identityFromRow(row: {
  email?: string | null;
  phone?: string | null;
  mobile?: string | null;
  additional_emails?: unknown;
  additional_phones?: unknown;
} | null | undefined): PhoneIdentity {
  return {
    email: row?.email,
    phone: row?.phone,
    mobile: row?.mobile,
    extraEmails: parseAdditionalList(row?.additional_emails).filter(normalizeDuplicateEmail),
    extraPhones: parseAdditionalList(row?.additional_phones),
  };
}

export function matchingIdentityFields(current: PhoneIdentity, other: PhoneIdentity): string[] {
  const matchingFields: string[] = [];
  const currentEmails = identityEmails(current);
  const otherEmails = identityEmails(other);
  if (currentEmails.some((email) => otherEmails.includes(email))) {
    matchingFields.push('email');
  }

  const phoneMatch = whatsAppPhonesMatch(current.phone, other.phone);
  const mobileMatch = whatsAppPhonesMatch(current.mobile, other.mobile);
  const phoneToMobile = whatsAppPhonesMatch(current.phone, other.mobile);
  const mobileToPhone = whatsAppPhonesMatch(current.mobile, other.phone);

  if (phoneMatch) matchingFields.push('phone');
  if (mobileMatch) matchingFields.push('mobile');
  if (phoneToMobile && !phoneMatch) matchingFields.push('phone/mobile');
  if (mobileToPhone && !mobileMatch) matchingFields.push('mobile/phone');

  if (
    !matchingFields.some((field) => field.includes('phone') || field.includes('mobile')) &&
    identityPhones(current).some((left) =>
      identityPhones(other).some((right) => whatsAppPhonesMatch(left, right)),
    )
  ) {
    matchingFields.push('phone');
  }

  return matchingFields;
}

function firstMatchingIdentity(
  currents: PhoneIdentity[],
  other: PhoneIdentity,
): { identity: PhoneIdentity; fields: string[] } | null {
  for (const identity of currents) {
    const fields = matchingIdentityFields(identity, other);
    if (fields.length > 0) return { identity, fields };
  }
  return null;
}

/** Exact stored spellings plus last-7 ilike so dashes / extra 9720 still hit. */
function buildDuplicatePhoneOrClause(
  phones: Array<string | null | undefined>,
  options?: { includeAdditional?: boolean },
): string {
  const clauses = new Set<string>();
  for (const variant of collectWhatsAppPhoneVariants(phones)) {
    if (!variant || /[,()]/.test(variant)) continue;
    const quoted = quoteFilterValue(variant);
    clauses.add(`phone.eq.${quoted}`);
    clauses.add(`mobile.eq.${quoted}`);
  }
  for (const phone of phones) {
    const needle = whatsAppPhoneLookupNeedle(phone);
    if (needle.length < 7) continue;
    const quoted = quoteFilterValue(`%${needle}%`);
    clauses.add(`phone.ilike.${quoted}`);
    clauses.add(`mobile.ilike.${quoted}`);
    if (options?.includeAdditional) {
      clauses.add(`additional_phones.ilike.${quoted}`);
    }
  }
  return Array.from(clauses).join(',');
}

function buildDuplicateEmailOrClause(
  emails: Array<string | null | undefined>,
  options?: { includeAdditional?: boolean },
): string {
  const clauses = new Set<string>();
  for (const email of emails) {
    const normalized = normalizeDuplicateEmail(email);
    if (!normalized) continue;
    const quotedExact = quoteFilterValue(normalized);
    clauses.add(`email.ilike.${quotedExact}`);
    if (options?.includeAdditional) {
      clauses.add(`additional_emails.ilike.${quoteFilterValue(`%${normalized}%`)}`);
    }
  }
  return Array.from(clauses).join(',');
}

function mergeOrClauses(...clauses: Array<string | null | undefined>): string {
  return clauses.filter(Boolean).join(',');
}

function contactCountryName(row: {
  misc_country?: { name?: string } | { name?: string }[] | null;
}): string | null {
  const country = Array.isArray(row.misc_country) ? row.misc_country[0] : row.misc_country;
  return country?.name || null;
}

const NEW_LEAD_DUP_SELECT = `
  id,
  lead_number,
  name,
  email,
  phone,
  mobile,
  stage,
  category,
  category_id,
  master_id,
  status,
  topic,
  source_id,
  misc_category!fk_leads_category_id ( id, name, parent_id, misc_maincategory!parent_id ( id, name ) ),
  misc_leadsource!fk_leads_source_id ( id, name ),
  lead_stages!leads_stage_fkey(name, colour)
`;

const LEGACY_LEAD_DUP_SELECT = `
  id,
  name,
  email,
  phone,
  mobile,
  stage,
  category_id,
  category,
  master_id,
  status,
  topic,
  source_id,
  misc_category!leads_lead_category_id_fkey ( id, name, parent_id, misc_maincategory!parent_id ( id, name ) ),
  misc_leadsource!leads_lead_source_id_fkey ( id, name ),
  lead_stages!fk_leads_lead_stage(name, colour)
`;

function isLegacyLeadClient(client: { id?: string | number; lead_type?: string }): boolean {
  return (
    client.lead_type === 'legacy' ||
    String(client.id ?? '').startsWith('legacy_')
  );
}

/** Persist duplicate list for the clients page badge / warm cache. */
export function persistDuplicateContactsCache(
  storageKey: string,
  duplicates: DuplicateContactMatch[]
): void {
  try {
    sessionStorage.setItem(
      duplicateContactsSessionKey(storageKey),
      JSON.stringify(duplicates)
    );
  } catch {
    // ignore quota / private mode
  }
}

export function readDuplicateContactsCache(
  storageKey: string
): DuplicateContactMatch[] | null {
  try {
    const raw = sessionStorage.getItem(duplicateContactsSessionKey(storageKey));
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as DuplicateContactMatch[]) : null;
  } catch {
    return null;
  }
}

export function getDuplicateContactsStorageKey(client: {
  id?: string | number;
  lead_number?: string | null;
  manual_id?: string | null;
  lead_type?: string;
}): string | undefined {
  if (isLegacyLeadClient(client)) {
    return String(client.id ?? '').replace(/^legacy_/, '') || String(client.id ?? '');
  }
  return (
    client.lead_number ||
    client.manual_id ||
    (client.id != null ? String(client.id) : undefined) ||
    undefined
  );
}

/**
 * Resolve a client by URL lead_number (new lead_number or legacy id / lead_number / manual_id).
 */
export async function resolveClientForDuplicates(
  leadNumberParam: string
): Promise<{
  id: string | number;
  lead_number?: string | null;
  name?: string | null;
  lead_type: 'new' | 'legacy';
  manual_id?: string | null;
} | null> {
  const raw = String(leadNumberParam || '').trim();
  if (!raw) return null;

  const { data: newLead } = await supabase
    .from('leads')
    .select('id, lead_number, name, manual_id')
    .eq('lead_number', raw)
    .maybeSingle();

  if (newLead?.id) {
    return {
      id: newLead.id,
      lead_number: newLead.lead_number,
      name: newLead.name,
      lead_type: 'new',
      manual_id: newLead.manual_id,
    };
  }

  const numericId = /^\d+$/.test(raw) ? Number(raw) : null;
  let legacyQuery = supabase
    .from('leads_lead')
    .select('id, lead_number, name, manual_id')
    .limit(1);

  if (numericId != null && !Number.isNaN(numericId)) {
    legacyQuery = legacyQuery.or(
      `id.eq.${numericId},lead_number.eq.${raw},manual_id.eq.${raw}`
    );
  } else {
    legacyQuery = legacyQuery.or(`lead_number.eq.${raw},manual_id.eq.${raw}`);
  }

  const { data: legacyRows } = await legacyQuery;
  const legacyLead = Array.isArray(legacyRows) ? legacyRows[0] : legacyRows;
  if (legacyLead?.id != null) {
    return {
      id: `legacy_${legacyLead.id}`,
      lead_number: legacyLead.lead_number,
      name: legacyLead.name,
      lead_type: 'legacy',
      manual_id: legacyLead.manual_id,
    };
  }

  return null;
}

/**
 * Find contacts linked to other leads that share email/phone/mobile with the current lead.
 * Phones match across dashes, local vs +972, and the extra Israeli 9720 trunk zero.
 */
export async function findDuplicateContacts(currentClient: {
  id: string | number;
  lead_number?: string | null;
  name?: string | null;
  lead_type?: string;
}): Promise<DuplicateContactMatch[]> {
  if (!currentClient?.id) return [];

  try {
    const isLegacyLead = isLegacyLeadClient(currentClient);
    const currentLeadId = isLegacyLead
      ? String(currentClient.id).replace(/^legacy_/, '')
      : currentClient.id;

    const [leadContactsResult, currentLeadResult] = await Promise.all([
      supabase
        .from('lead_leadcontact')
        .select('contact_id, main, newlead_id, lead_id')
        .or(
          isLegacyLead
            ? `lead_id.eq.${currentLeadId}`
            : `newlead_id.eq.${currentLeadId}`
        ),
      isLegacyLead
        ? supabase
            .from('leads_lead')
            .select('id, name, email, phone, mobile')
            .eq('id', currentLeadId)
            .maybeSingle()
        : supabase
            .from('leads')
            .select('id, name, email, phone, mobile')
            .eq('id', currentLeadId)
            .maybeSingle(),
    ]);

    const leadContacts = leadContactsResult.data || [];
    const contactIds = leadContacts.map((lc) => lc.contact_id).filter(Boolean);
    const currentLeadRow = currentLeadResult.data || null;

    const currentContacts =
      contactIds.length > 0
        ? (
            await supabase
              .from('leads_contact')
              .select(CONTACT_DUP_SELECT)
              .in('id', contactIds)
          ).data || []
        : [];

    const currentIdentities: PhoneIdentity[] = [
      ...currentContacts.map((contact) => identityFromRow(contact)),
      identityFromRow(currentLeadRow),
    ];

    const allCurrentPhones = currentIdentities.flatMap((identity) => identityPhones(identity));
    const allCurrentEmails = currentIdentities.flatMap((identity) => identityEmails(identity));
    const contactPhoneClause = buildDuplicatePhoneOrClause(allCurrentPhones, {
      includeAdditional: true,
    });
    const contactEmailClause = buildDuplicateEmailOrClause(allCurrentEmails, {
      includeAdditional: true,
    });
    const leadPhoneClause = buildDuplicatePhoneOrClause(allCurrentPhones);
    const leadEmailClause = buildDuplicateEmailOrClause(allCurrentEmails);
    const contactOrClause = mergeOrClauses(contactPhoneClause, contactEmailClause);
    const leadOrClause = mergeOrClauses(leadPhoneClause, leadEmailClause);

    if (!contactOrClause && !leadOrClause && contactIds.length === 0) {
      return [];
    }

    const [{ data: allDuplicateContacts }, extraNewLeadsResult, extraLegacyLeadsResult, sharedRelsResult] =
      await Promise.all([
        contactOrClause
          ? supabase
              .from('leads_contact')
              .select(CONTACT_DUP_SELECT)
              .or(contactOrClause)
              .limit(200)
          : Promise.resolve({ data: [] as any[] }),
        leadOrClause
          ? supabase
              .from('leads')
              .select(NEW_LEAD_DUP_SELECT)
              .or(leadOrClause)
              .is('master_id', null)
              .limit(40)
          : Promise.resolve({ data: [] as any[] }),
        leadOrClause
          ? supabase
              .from('leads_lead')
              .select(LEGACY_LEAD_DUP_SELECT)
              .or(leadOrClause)
              .limit(80)
          : Promise.resolve({ data: [] as any[] }),
        contactIds.length > 0
          ? supabase
              .from('lead_leadcontact')
              .select('contact_id, newlead_id, lead_id')
              .in('contact_id', contactIds)
          : Promise.resolve({ data: [] as Array<{ contact_id: number; newlead_id: string | null; lead_id: number | null }> }),
      ]);

    const duplicateContacts = (allDuplicateContacts || []).filter(
      (dc) => !contactIds.includes(dc.id)
    );

    const duplicateContactIds = duplicateContacts.map((dc) => dc.id);
    const { data: otherContactRelationships } =
      duplicateContactIds.length > 0
        ? await supabase
            .from('lead_leadcontact')
            .select('contact_id, newlead_id, lead_id')
            .in('contact_id', duplicateContactIds)
        : { data: [] as Array<{ contact_id: number; newlead_id: string | null; lead_id: number | null }> };

    const sharedRelationships = (sharedRelsResult.data || []).filter((rel) => {
      if (rel.newlead_id && !sameLeadId(rel.newlead_id, currentLeadId)) return true;
      if (rel.lead_id != null && !sameLeadId(rel.lead_id, currentLeadId)) return true;
      return false;
    });

    const relationships = [
      ...(otherContactRelationships || []),
      ...sharedRelationships,
    ];

    const extraLegacyLeads = (extraLegacyLeadsResult.data || []).filter(isMasterLeadRow);

    const newLeadIds = [
      ...new Set(
        [
          ...relationships.map((r) => r.newlead_id),
          ...(extraNewLeadsResult.data || []).map((l: any) => l.id),
        ].filter(Boolean),
      ),
    ] as string[];
    const legacyLeadIds = [
      ...new Set(
        [
          ...relationships.map((r) => r.lead_id),
          ...extraLegacyLeads.map((l: any) => l.id),
        ].filter(Boolean),
      ),
    ] as number[];

    const [newLeadsResult, legacyLeadsResult] = await Promise.all([
      newLeadIds.length > 0
        ? supabase.from('leads').select(NEW_LEAD_DUP_SELECT).in('id', newLeadIds).is('master_id', null)
        : Promise.resolve({ data: [] as any[] }),
      legacyLeadIds.length > 0
        ? supabase.from('leads_lead').select(LEGACY_LEAD_DUP_SELECT).in('id', legacyLeadIds)
        : Promise.resolve({ data: [] as any[] }),
    ]);

    const newLeads = newLeadsResult.data || extraNewLeadsResult.data || [];
    const legacyLeads = (legacyLeadsResult.data || extraLegacyLeads).filter(isMasterLeadRow);

    const duplicateMatches: DuplicateContactMatch[] = [];
    const processedLeads = new Set<string>();

    const pushMatch = (
      kind: 'new' | 'legacy',
      lead: any,
      contact: {
        id?: number;
        name?: string | null;
        email?: string | null;
        phone?: string | null;
        mobile?: string | null;
        additional_emails?: unknown;
        additional_phones?: unknown;
        misc_country?: { name?: string } | { name?: string }[] | null;
      },
    ) => {
      if (!lead) return;
      if (kind === 'legacy' && !isMasterLeadRow(lead)) return;
      if (sameLeadId(lead.id, currentLeadId)) return;
      const processedKey = `${kind}_${lead.id}`;
      if (processedLeads.has(processedKey)) return;

      const match =
        firstMatchingIdentity(currentIdentities, identityFromRow(contact)) ||
        firstMatchingIdentity(currentIdentities, identityFromRow(lead));
      if (!match) return;

      processedLeads.add(processedKey);
      const stageMeta = getStageMetaFromJoin(lead);
      duplicateMatches.push({
        contactId: contact.id ?? 0,
        contactName: contact.name || lead.name || 'Unknown',
        contactEmail: contact.email || lead.email || null,
        contactPhone: contact.phone || lead.phone || null,
        contactMobile: contact.mobile || lead.mobile || null,
        contactCountry: contactCountryName(contact),
        leadId: kind === 'legacy' ? `legacy_${lead.id}` : lead.id,
        leadNumber: kind === 'legacy' ? String(lead.id) : lead.lead_number || String(lead.id),
        leadName: lead.name || 'Unknown',
        leadType: kind,
        matchingFields: match.fields,
        stage: stageMeta.name,
        stageColour: stageMeta.colour,
        category: getCategoryDisplayFromJoin(lead) ?? lead.category ?? null,
        topic: lead.topic || null,
        source: getSourceDisplayFromJoin(lead) ?? null,
        status: lead.status || null,
      });
    };

    const findNewLead = (id: unknown) =>
      newLeads.find((lead: any) => sameLeadId(lead.id, id));
    const findLegacyLead = (id: unknown) =>
      legacyLeads.find((lead: any) => sameLeadId(lead.id, id));

    for (const duplicateContact of duplicateContacts) {
      const contactRelationships = relationships.filter(
        (r) => r.contact_id === duplicateContact.id
      );

      for (const rel of contactRelationships) {
        if (rel.newlead_id) {
          pushMatch('new', findNewLead(rel.newlead_id), duplicateContact);
        }
        if (rel.lead_id) {
          pushMatch('legacy', findLegacyLead(rel.lead_id), duplicateContact);
        }
      }
    }

    for (const rel of sharedRelationships) {
      const sharedContact = currentContacts.find((contact) => contact.id === rel.contact_id) || {};
      if (rel.newlead_id) {
        pushMatch('new', findNewLead(rel.newlead_id), sharedContact);
      }
      if (rel.lead_id) {
        pushMatch('legacy', findLegacyLead(rel.lead_id), sharedContact);
      }
    }

    for (const lead of extraNewLeadsResult.data || []) {
      pushMatch('new', lead, lead);
    }
    for (const lead of extraLegacyLeads) {
      pushMatch('legacy', lead, lead);
    }

    return Array.from(
      new Map(duplicateMatches.map((m) => [m.leadNumber, m])).values()
    );
  } catch (error) {
    console.error('Error finding duplicate contacts:', error);
    return [];
  }
}

/**
 * Load the opened-from lead as a row so the duplicates page can show the full group.
 */
export async function fetchCurrentLeadMatch(currentClient: {
  id: string | number;
  lead_number?: string | null;
  name?: string | null;
  lead_type?: string;
  manual_id?: string | null;
}): Promise<DuplicateContactMatch | null> {
  if (!currentClient?.id) return null;

  try {
    const isLegacyLead = isLegacyLeadClient(currentClient);
    const currentLeadId = isLegacyLead
      ? String(currentClient.id).replace(/^legacy_/, '')
      : currentClient.id;

    const leadContactsResult = await supabase
      .from('lead_leadcontact')
      .select('contact_id, main, newlead_id, lead_id')
      .or(
        isLegacyLead
          ? `lead_id.eq.${currentLeadId}`
          : `newlead_id.eq.${currentLeadId}`
      );

    const leadContacts = leadContactsResult.data || [];
    const mainLink =
      leadContacts.find((lc) => String(lc.main) === 'true' || lc.main === true) ||
      leadContacts[0];
    const contactIds = leadContacts.map((lc) => lc.contact_id).filter(Boolean);

    let contact: {
      id: number;
      name: string | null;
      email: string | null;
      phone: string | null;
      mobile: string | null;
      misc_country?: { name?: string } | { name?: string }[] | null;
    } | null = null;

    if (mainLink?.contact_id) {
      const { data } = await supabase
        .from('leads_contact')
        .select('id, name, email, phone, mobile, country_id, misc_country!country_id(id, name)')
        .eq('id', mainLink.contact_id)
        .maybeSingle();
      contact = data;
    } else if (contactIds.length > 0) {
      const { data } = await supabase
        .from('leads_contact')
        .select('id, name, email, phone, mobile, country_id, misc_country!country_id(id, name)')
        .in('id', contactIds)
        .limit(1)
        .maybeSingle();
      contact = data;
    }

    const countryRel = contact?.misc_country;
    const countryRecord = Array.isArray(countryRel) ? countryRel[0] : countryRel;

    let leadRow: any = null;
    if (isLegacyLead) {
      const { data } = await supabase
        .from('leads_lead')
        .select(
          `
          id, name, stage, category, category_id, status, topic, source_id,
          misc_category!leads_lead_category_id_fkey ( id, name, parent_id, misc_maincategory!parent_id ( id, name ) ),
          misc_leadsource!leads_lead_source_id_fkey ( id, name ),
          lead_stages!fk_leads_lead_stage(name, colour)
        `
        )
        .eq('id', currentLeadId)
        .maybeSingle();
      leadRow = data;
    } else {
      const { data } = await supabase
        .from('leads')
        .select(
          `
          id, lead_number, name, stage, category, category_id, status, topic, source_id,
          misc_category!fk_leads_category_id ( id, name, parent_id, misc_maincategory!parent_id ( id, name ) ),
          misc_leadsource!fk_leads_source_id ( id, name ),
          lead_stages!leads_stage_fkey(name, colour)
        `
        )
        .eq('id', currentLeadId)
        .maybeSingle();
      leadRow = data;
    }

    if (!leadRow) return null;

    const stageMeta = getStageMetaFromJoin(leadRow);
    const leadNumber = isLegacyLead
      ? String(leadRow.id)
      : leadRow.lead_number ||
        currentClient.lead_number ||
        currentClient.manual_id ||
        String(leadRow.id);

    return {
      contactId: contact?.id ?? 0,
      contactName: contact?.name || currentClient.name || 'Unknown',
      contactEmail: contact?.email || null,
      contactPhone: contact?.phone || null,
      contactMobile: contact?.mobile || null,
      contactCountry: countryRecord?.name || null,
      leadId: isLegacyLead ? `legacy_${leadRow.id}` : leadRow.id,
      leadNumber: String(leadNumber),
      leadName: leadRow.name || currentClient.name || 'Unknown',
      leadType: isLegacyLead ? 'legacy' : 'new',
      matchingFields: [],
      stage: stageMeta.name,
      stageColour: stageMeta.colour,
      category: getCategoryDisplayFromJoin(leadRow) ?? leadRow.category ?? null,
      topic: leadRow.topic || null,
      source: getSourceDisplayFromJoin(leadRow) ?? null,
      status: leadRow.status || null,
      isCurrentLead: true,
    };
  } catch (error) {
    console.error('Error fetching current lead for duplicates:', error);
    return null;
  }
}

/**
 * Load duplicates for a URL lead_number; uses session cache when present.
 * When includeCurrentLead is true, prepends the opened-from lead to the list (not cached).
 */
export async function loadDuplicateContactsForLeadNumber(
  leadNumberParam: string,
  options?: { preferCache?: boolean; includeCurrentLead?: boolean }
): Promise<{
  client: Awaited<ReturnType<typeof resolveClientForDuplicates>>;
  duplicates: DuplicateContactMatch[];
  fromCache: boolean;
}> {
  const client = await resolveClientForDuplicates(leadNumberParam);
  if (!client) {
    return { client: null, duplicates: [], fromCache: false };
  }

  const storageKey = getDuplicateContactsStorageKey(client);
  let duplicates: DuplicateContactMatch[] = [];
  let fromCache = false;

  if (options?.preferCache !== false && storageKey) {
    const cached = readDuplicateContactsCache(storageKey);
    if (cached) {
      duplicates = cached.filter((d) => !d.isCurrentLead);
      fromCache = true;
    }
  }

  if (!fromCache) {
    duplicates = await findDuplicateContacts(client);
    if (storageKey) {
      persistDuplicateContactsCache(storageKey, duplicates);
    }
  }

  if (options?.includeCurrentLead) {
    const current = await fetchCurrentLeadMatch(client);
    if (current) {
      const currentKey = String(current.leadNumber);
      duplicates = [
        current,
        ...duplicates.filter((d) => String(d.leadNumber) !== currentKey),
      ];
    }
  }

  return { client, duplicates, fromCache };
}
