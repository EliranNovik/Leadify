import { supabase } from './supabase';
import {
  searchCaseHandlingApplicantsForHeader,
  type HeaderCaseHandlingApplicantHit,
} from './caseSheetApi';
import { fetchDocumentIndex } from './documentIndex';
import { looksLikeAktenzeichenQuery, searchLeads, type CombinedLead } from './legacyLeadsApi';
import { looksLikePhoneSearchQuery } from './phoneSearchUtils';
import { searchContactsByIdPassportForHeader } from './idPassportSearch';

export type HeaderSearchMatchKind =
  | 'lead'
  | 'contact'
  | 'email'
  | 'phone'
  | 'case_handling_applicant'
  | 'document';

const HEADER_DOC_HIT_LIMIT = 5;
const HEADER_DOC_TIMEOUT_MS = 400;
/** Case Handling fuzzy (variant ilike + resolve) needs more than a tight 400ms budget. */
const HEADER_SECONDARY_TIMEOUT_MS = 1200;

type UnifiedSearchOptions = {
  limit?: number;
  signal?: AbortSignal;
  /** Soft budget for Case Handling + document_index (default 400ms). */
  secondaryTimeoutMs?: number;
};

function isAbortError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const name = (err as { name?: string }).name;
  return name === 'AbortError' || name === 'AbortedError';
}

function isEmailLikeQuery(query: string): boolean {
  return query.trim().includes('@');
}

function withSoftTimeout<T>(promise: Promise<T>, ms: number, fallback: T): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    promise.finally(() => {
      if (timer) clearTimeout(timer);
    }),
    new Promise<T>((resolve) => {
      timer = setTimeout(() => resolve(fallback), ms);
    }),
  ]);
}

function emptyLeadShell(
  partial: Pick<CombinedLead, 'id' | 'lead_number' | 'name' | 'lead_type'> &
    Partial<CombinedLead>,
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
    created_at: '',
    updated_at: '',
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
    isFuzzyMatch: Boolean(partial.isFuzzyMatch),
    status: partial.status ?? null,
    searchMatchKind: partial.searchMatchKind,
    searchMatchHint: partial.searchMatchHint,
  };
}

function applicantHitToLead(hit: HeaderCaseHandlingApplicantHit): CombinedLead {
  return emptyLeadShell({
    id: hit.leadId,
    lead_number: hit.leadNumber,
    name: hit.leadName,
    lead_type: hit.leadType,
    email: hit.email,
    phone: hit.phone,
    mobile: hit.mobile,
    stage: hit.stage,
    status: hit.status,
    isFuzzyMatch: hit.fuzzy,
    searchMatchKind: 'case_handling_applicant',
    searchMatchHint: `Applicant: ${hit.matchedApplicant}`,
  });
}

async function resolveLeadsByLeadNumbers(
  leadNumbers: string[],
): Promise<Map<string, CombinedLead>> {
  const unique = [
    ...new Set(leadNumbers.map((n) => String(n || '').trim()).filter(Boolean)),
  ];
  const byNumber = new Map<string, CombinedLead>();
  if (unique.length === 0) return byNumber;

  const [newRes, legacyRes] = await Promise.all([
    supabase
      .from('leads')
      .select('id, lead_number, name, email, phone, mobile, topic, stage, created_at, status')
      .in('lead_number', unique),
    supabase
      .from('leads_lead')
      .select('id, name, email, phone, mobile, topic, stage, cdate, master_id, status, lead_number')
      .in('lead_number', unique),
  ]);

  for (const row of newRes.data ?? []) {
    const number = String((row as any).lead_number || '').trim();
    if (!number || byNumber.has(number)) continue;
    byNumber.set(
      number,
      emptyLeadShell({
        id: String((row as any).id),
        lead_number: number,
        name: String((row as any).name || ''),
        lead_type: 'new',
        email: String((row as any).email || ''),
        phone: String((row as any).phone || ''),
        mobile: String((row as any).mobile || ''),
        stage: String((row as any).stage || ''),
        status: (row as any).status ?? null,
      }),
    );
  }

  for (const row of legacyRes.data ?? []) {
    const number =
      String((row as any).lead_number || '').trim() || String((row as any).id);
    if (!number || byNumber.has(number)) continue;
    byNumber.set(
      number,
      emptyLeadShell({
        id: String((row as any).id),
        lead_number: number,
        name: String((row as any).name || ''),
        lead_type: 'legacy',
        email: String((row as any).email || ''),
        phone: String((row as any).phone || ''),
        mobile: String((row as any).mobile || ''),
        stage: String((row as any).stage || ''),
        status: (row as any).status ?? null,
      }),
    );
  }

  return byNumber;
}

/**
 * document_index filename / title / path hits → lead (scope_key is lead_number).
 * Metadata only — not OCR body text.
 */
export async function searchDocumentIndexLeadsForHeader(
  query: string,
  options: { limit?: number; timeoutMs?: number } = {},
): Promise<CombinedLead[]> {
  const trimmed = String(query || '').replace(/\s+/g, ' ').trim();
  if (trimmed.length < 2) return [];

  const hitLimit = Math.min(
    HEADER_DOC_HIT_LIMIT,
    Math.max(1, Number(options.limit) || HEADER_DOC_HIT_LIMIT),
  );
  const timeoutMs = Math.max(100, Number(options.timeoutMs) || HEADER_DOC_TIMEOUT_MS);

  const run = async (): Promise<CombinedLead[]> => {
    const { rows } = await fetchDocumentIndex({
      sources: ['lead'],
      search: trimmed,
      page: 0,
      pageSize: Math.max(hitLimit * 3, 12),
      sort: 'created_at',
      ascending: false,
    });

    const bestByScope = new Map<string, { leadNumber: string; fileName: string }>();
    for (const row of rows) {
      const leadNumber = String(row.scope_key || '').trim();
      if (!leadNumber) continue;
      if (bestByScope.has(leadNumber)) continue;
      const fileName = String(row.file_name || row.scope_label || '').trim() || leadNumber;
      bestByScope.set(leadNumber, { leadNumber, fileName });
      if (bestByScope.size >= hitLimit) break;
    }

    if (bestByScope.size === 0) return [];

    const leadsByNumber = await resolveLeadsByLeadNumbers(
      [...bestByScope.keys()],
    );

    const out: CombinedLead[] = [];
    for (const { leadNumber, fileName } of bestByScope.values()) {
      const lead = leadsByNumber.get(leadNumber);
      if (!lead) continue;
      out.push({
        ...lead,
        searchMatchKind: 'document',
        searchMatchHint: `Doc: ${fileName}`,
      });
      if (out.length >= hitLimit) break;
    }
    return out;
  };

  try {
    return await withSoftTimeout(run(), timeoutMs, []);
  } catch (error) {
    console.warn('[Header search] document_index failed', error);
    return [];
  }
}

function leadDedupeKey(lead: CombinedLead): string {
  if (lead.isContact && lead.contact_id) return `contact:${lead.contact_id}`;
  return `${lead.lead_type}:${lead.id}`;
}

function annotatePrimaryLead(lead: CombinedLead, query: string): CombinedLead {
  if (lead.searchMatchKind) return lead;
  if (lead.isContact) {
    return { ...lead, searchMatchKind: 'contact' };
  }
  if (isEmailLikeQuery(query)) {
    return { ...lead, searchMatchKind: 'email' };
  }
  if (looksLikePhoneSearchQuery(query)) {
    return { ...lead, searchMatchKind: 'phone' };
  }
  return { ...lead, searchMatchKind: 'lead' };
}

function sourceRank(lead: CombinedLead): number {
  switch (lead.searchMatchKind) {
    case 'contact':
      return 0;
    case 'lead':
      return lead.matchType === 'exact' ? 1 : lead.matchType === 'prefix' ? 2 : 3;
    case 'email':
    case 'phone':
      return 4;
    case 'case_handling_applicant':
      return 5;
    case 'document':
      return 6;
    default:
      return 3;
  }
}

/**
 * Merge primary contact search with Case Handling applicants + document filenames.
 * Dedupe by lead (or contact id); keep higher-ranked source.
 */
export function mergeHeaderSearchSources(
  primary: CombinedLead[],
  secondary: CombinedLead[],
  query: string,
): CombinedLead[] {
  const annotatedPrimary = primary.map((lead) => annotatePrimaryLead(lead, query));
  const byKey = new Map<string, CombinedLead>();

  for (const lead of annotatedPrimary) {
    byKey.set(leadDedupeKey(lead), lead);
  }

  for (const lead of secondary) {
    const key = leadDedupeKey(lead);
    const existing = byKey.get(key);
    if (!existing) {
      byKey.set(key, lead);
      continue;
    }
    // Primary contact/lead hits win; only enrich subtitle if missing.
    if (!existing.searchMatchHint && lead.searchMatchHint) {
      byKey.set(key, {
        ...existing,
        searchMatchHint: lead.searchMatchHint,
        id_passport: existing.id_passport || lead.id_passport,
      });
    } else if (!existing.id_passport && lead.id_passport) {
      byKey.set(key, { ...existing, id_passport: lead.id_passport });
    }
  }

  return [...byKey.values()].sort((a, b) => sourceRank(a) - sourceRank(b));
}

/**
 * Deterministic multi-source Header search: contacts/leads + Case Handling applicants + docs.
 * Secondary sources are skipped for phone/email intents and soft-capped for latency.
 */
export async function unifiedHeaderLeadSearch(
  query: string,
  options: UnifiedSearchOptions = {},
): Promise<CombinedLead[]> {
  const trimmed = query.trim();
  if (!trimmed) return [];

  const limit = options.limit ?? 20;
  const secondaryTimeout =
    options.secondaryTimeoutMs != null
      ? Math.max(100, options.secondaryTimeoutMs)
      : HEADER_SECONDARY_TIMEOUT_MS;

  const primaryPromise = searchLeads(trimmed, {
    limit: trimmed.length <= 2 ? Math.min(limit, 12) : limit,
    signal: options.signal,
    timeoutMs: looksLikeAktenzeichenQuery(trimmed)
      ? 4000
      : isEmailLikeQuery(trimmed)
        ? 2800
      : trimmed.length <= 2
        ? 900
        : 1500,
  });

  const skipSecondary =
    isEmailLikeQuery(trimmed) ||
    looksLikePhoneSearchQuery(trimmed) ||
    looksLikeAktenzeichenQuery(trimmed) ||
    trimmed.length < 2;

  const secondaryPromise = skipSecondary
    ? Promise.resolve({ applicants: [] as CombinedLead[], docs: [] as CombinedLead[] })
    : Promise.all([
        searchCaseHandlingApplicantsForHeader(supabase, trimmed, {
          limit: HEADER_DOC_HIT_LIMIT,
          timeoutMs: secondaryTimeout,
        }).then((hits) => hits.map(applicantHitToLead)),
        searchDocumentIndexLeadsForHeader(trimmed, {
          limit: HEADER_DOC_HIT_LIMIT,
          timeoutMs: secondaryTimeout,
        }),
      ]).then(([applicants, docs]) => ({ applicants, docs }));

  const idPromise = searchContactsByIdPassportForHeader(trimmed, {
    limit,
    signal: options.signal,
  });

  try {
    const [primary, secondary, idHits] = await Promise.all([
      primaryPromise,
      secondaryPromise,
      idPromise,
    ]);
    if (options.signal?.aborted) return primary;

    return mergeHeaderSearchSources(
      [...primary, ...idHits],
      [...secondary.applicants, ...secondary.docs],
      trimmed,
    ).slice(0, limit);
  } catch (error) {
    if (isAbortError(error) || options.signal?.aborted) {
      throw error;
    }
    const idHits = await idPromise.catch(() => [] as CombinedLead[]);
    // If primary failed, still try ID / applicant / doc hits so the typed value can surface.
    if (skipSecondary) {
      if (idHits.length > 0) {
        return mergeHeaderSearchSources([], idHits, trimmed).slice(0, limit);
      }
      throw error;
    }
    const [applicants, docs] = await Promise.all([
      searchCaseHandlingApplicantsForHeader(supabase, trimmed, {
        limit: HEADER_DOC_HIT_LIMIT,
        timeoutMs: secondaryTimeout,
      }).then((hits) => hits.map(applicantHitToLead)),
      searchDocumentIndexLeadsForHeader(trimmed, {
        limit: HEADER_DOC_HIT_LIMIT,
        timeoutMs: secondaryTimeout,
      }),
    ]);
    return mergeHeaderSearchSources([], [...idHits, ...applicants, ...docs], trimmed).slice(0, limit);
  }
}
