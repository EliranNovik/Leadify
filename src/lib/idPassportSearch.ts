import { supabase } from './supabase';
import type { CombinedLead } from './legacyLeadsApi';

const ID_SEARCH_TIMEOUT_MS = 1500;

export function compactIdPassport(value: string | null | undefined): string {
  return String(value || '')
    .replace(/[\s-]/g, '')
    .trim();
}

/** True when the typed query can be a contact ID / passport (not a lead number like L211325). */
export function looksLikeIdPassportQuery(query: string): boolean {
  const raw = String(query || '').trim();
  if (!raw || raw.includes('@') || raw.includes('/')) return false;
  if (/^[LC]\d/i.test(raw)) return false;
  const compact = compactIdPassport(raw);
  if (compact.length < 4 || compact.length > 15) return false;
  if (!/^[A-Za-z0-9]+$/.test(compact)) return false;
  return /\d/.test(compact);
}

export function idPassportMatchesQuery(
  stored: string | null | undefined,
  query: string,
): boolean {
  const compactStored = compactIdPassport(stored).toLowerCase();
  const compactQuery = compactIdPassport(query).toLowerCase();
  if (!compactStored || !compactQuery || compactStored === '---') return false;
  return compactStored.includes(compactQuery);
}

function quoteFilterValue(value: string): string {
  return `"${String(value).replace(/"/g, '')}"`;
}

function emptyLeadShell(
  partial: Pick<CombinedLead, 'id' | 'lead_number' | 'name' | 'lead_type'> & Partial<CombinedLead>,
): CombinedLead {
  return {
    id: partial.id,
    lead_number: partial.lead_number,
    name: partial.name,
    email: partial.email || '',
    phone: partial.phone || '',
    mobile: partial.mobile || '',
    topic: '',
    stage: partial.stage || '',
    source: '',
    created_at: partial.created_at || '',
    updated_at: partial.created_at || '',
    notes: '',
    special_notes: '',
    next_followup: '',
    probability: '',
    category: '',
    language: '',
    balance: '',
    lead_type: partial.lead_type,
    unactivation_reason: null,
    deactivate_note: null,
    isFuzzyMatch: false,
    status: partial.status ?? null,
    master_id: partial.master_id ?? null,
    isContact: partial.isContact,
    contactName: partial.contactName,
    isMainContact: partial.isMainContact,
    contact_id: partial.contact_id ?? null,
    portal_profile_image_path: partial.portal_profile_image_path ?? null,
    id_passport: partial.id_passport ?? null,
    searchMatchKind: 'contact',
    searchMatchHint: partial.searchMatchHint,
  };
}

function isMainFlag(value: unknown): boolean {
  return value === true || value === 'true' || value === 't' || value === 1;
}

async function searchContactsByIdPassportTable(
  query: string,
  limit: number,
): Promise<CombinedLead[]> {
  const compact = compactIdPassport(query);
  const raw = query.trim();
  const patterns = [...new Set([compact, raw].filter((value) => value.length >= 4))];
  if (!patterns.length) return [];

  const orClause = patterns
    .flatMap((pattern) => [
      `id_passport.ilike.${quoteFilterValue(`${pattern}%`)}`,
      `id_passport.ilike.${quoteFilterValue(`%${pattern}%`)}`,
    ])
    .join(',');

  const { data: contacts, error } = await supabase
    .from('leads_contact')
    .select('id, name, email, phone, mobile, id_passport, portal_profile_image_path, newlead_id')
    .not('id_passport', 'is', null)
    .or(orClause)
    .limit(Math.max(limit * 2, 20));

  if (error || !contacts?.length) return [];

  const matched = contacts.filter((row) => idPassportMatchesQuery(row.id_passport, query));
  if (!matched.length) return [];

  const contactIds = matched.map((row) => row.id).filter((id) => id != null);
  const { data: links } = await supabase
    .from('lead_leadcontact')
    .select('contact_id, newlead_id, lead_id, main')
    .in('contact_id', contactIds)
    .limit(150);

  const newIds = [
    ...new Set(
      [
        ...matched.map((row) => row.newlead_id).filter(Boolean),
        ...(links || []).map((row) => row.newlead_id).filter(Boolean),
      ].map(String),
    ),
  ];
  const legacyIds = [
    ...new Set(
      (links || [])
        .map((row) => Number(row.lead_id))
        .filter((id) => Number.isFinite(id) && id > 0),
    ),
  ];

  const [newRes, legacyRes] = await Promise.all([
    newIds.length
      ? supabase
          .from('leads')
          .select('id, lead_number, name, email, phone, mobile, stage, created_at, status, master_id')
          .in('id', newIds)
      : Promise.resolve({ data: [] as Array<Record<string, unknown>> }),
    legacyIds.length
      ? supabase
          .from('leads_lead')
          .select('id, lead_number, name, email, phone, mobile, stage, cdate, status, master_id')
          .in('id', legacyIds)
      : Promise.resolve({ data: [] as Array<Record<string, unknown>> }),
  ]);

  const newById = new Map((newRes.data || []).map((row) => [String(row.id), row]));
  const legacyById = new Map((legacyRes.data || []).map((row) => [String(row.id), row]));
  const linksByContact = new Map<string, Array<{ newlead_id?: unknown; lead_id?: unknown; main?: unknown }>>();
  for (const link of links || []) {
    const key = String(link.contact_id);
    const list = linksByContact.get(key) || [];
    list.push(link);
    linksByContact.set(key, list);
  }

  const out: CombinedLead[] = [];
  const seen = new Set<string>();

  for (const contact of matched) {
    const contactId = String(contact.id);
    const storedId = String(contact.id_passport || '').trim();
    const hint = storedId ? `ID ${storedId}` : 'ID';
    const contactLinks = linksByContact.get(contactId) || [];
    const relatedNewIds = [
      ...new Set(
        [contact.newlead_id, ...contactLinks.map((link) => link.newlead_id)]
          .filter(Boolean)
          .map(String),
      ),
    ];
    const relatedLegacyIds = [
      ...new Set(contactLinks.map((link) => link.lead_id).filter((id) => id != null).map(String)),
    ];

    const pushLead = (
      leadType: 'new' | 'legacy',
      lead: Record<string, unknown> | undefined,
      isMain: boolean,
    ) => {
      if (!lead?.id) return;
      const key = `${leadType}:${lead.id}:contact:${contactId}`;
      if (seen.has(key)) return;
      seen.add(key);
      out.push(
        emptyLeadShell({
          id: String(lead.id),
          lead_number: String(lead.lead_number || lead.id),
          name: String(contact.name || lead.name || ''),
          lead_type: leadType,
          email: String(contact.email || lead.email || ''),
          phone: String(contact.phone || lead.phone || ''),
          mobile: String(contact.mobile || lead.mobile || ''),
          stage: String(lead.stage ?? ''),
          created_at: String(lead.created_at || lead.cdate || ''),
          status: (lead.status as string | number | null) ?? null,
          master_id: (lead.master_id as string | number | null) ?? null,
          isContact: true,
          contactName: String(contact.name || ''),
          isMainContact: isMain,
          contact_id: contactId,
          portal_profile_image_path: contact.portal_profile_image_path || null,
          id_passport: storedId || null,
          searchMatchHint: hint,
        }),
      );
    };

    for (const leadId of relatedNewIds) {
      const isMain = contactLinks.some(
        (link) => String(link.newlead_id) === leadId && isMainFlag(link.main),
      );
      pushLead('new', newById.get(leadId), isMain);
    }
    for (const leadId of relatedLegacyIds) {
      const isMain = contactLinks.some(
        (link) => String(link.lead_id) === leadId && isMainFlag(link.main),
      );
      pushLead('legacy', legacyById.get(leadId), isMain);
    }

    if (out.length >= limit) break;
  }

  return out.slice(0, limit);
}

function mapRpcRows(rows: unknown, query: string): CombinedLead[] {
  if (!Array.isArray(rows)) return [];
  return rows
    .map((row) => {
      if (!row || typeof row !== 'object') return null;
      const item = row as Record<string, unknown>;
      const id = String(item.id || '').replace(/^legacy_/, '');
      if (!id) return null;
      const storedId = String(item.id_passport || '').trim();
      if (storedId && !idPassportMatchesQuery(storedId, query)) return null;
      return emptyLeadShell({
        id,
        lead_number: String(item.lead_number || id),
        name: String(item.contact_name || item.name || ''),
        lead_type: item.lead_type === 'legacy' ? 'legacy' : 'new',
        email: String(item.email || ''),
        phone: String(item.phone || ''),
        mobile: String(item.mobile || ''),
        stage: String(item.stage ?? ''),
        created_at: String(item.created_at || ''),
        status: (item.status as string | number | null) ?? null,
        master_id: (item.master_id as string | number | null) ?? null,
        isContact: true,
        contactName: String(item.contact_name || item.name || ''),
        isMainContact: Boolean(item.is_main_contact),
        contact_id: item.contact_id != null ? String(item.contact_id) : null,
        portal_profile_image_path: item.portal_profile_image_path
          ? String(item.portal_profile_image_path)
          : null,
        id_passport: storedId || null,
        searchMatchHint: storedId ? `ID ${storedId}` : 'ID',
      });
    })
    .filter((row): row is CombinedLead => row != null);
}

export async function searchContactsByIdPassportForHeader(
  query: string,
  options: { limit?: number; signal?: AbortSignal } = {},
): Promise<CombinedLead[]> {
  const trimmed = String(query || '').trim();
  if (!looksLikeIdPassportQuery(trimmed) || options.signal?.aborted) return [];

  const limit = Math.min(Math.max(Number(options.limit) || 20, 1), 40);

  const run = async (): Promise<CombinedLead[]> => {
    try {
      const { data, error } = await supabase.rpc('search_leads_header_by_id', {
        p_query: trimmed,
        p_limit: limit,
      });
      if (!error && data != null) {
        const parsed = typeof data === 'string' ? JSON.parse(data) : data;
        const mapped = mapRpcRows(parsed, trimmed);
        if (mapped.length > 0) return mapped.slice(0, limit);
      }
    } catch {
      // RPC is optional until the SQL file is applied.
    }

    if (options.signal?.aborted) return [];
    return searchContactsByIdPassportTable(trimmed, limit);
  };

  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      run(),
      new Promise<CombinedLead[]>((resolve) => {
        timer = setTimeout(() => resolve([]), ID_SEARCH_TIMEOUT_MS);
      }),
    ]);
  } catch (error) {
    console.warn('[Header search] ID / passport lookup failed', error);
    return [];
  } finally {
    if (timer) clearTimeout(timer);
  }
}
