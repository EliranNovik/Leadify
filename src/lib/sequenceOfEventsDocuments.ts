import {
  CASE_DOCUMENTS_SIGNED_URL_SECONDS,
  CASE_DOCUMENTS_STORAGE_BUCKET,
  buildCaseDocumentStoragePath,
  resolveCaseDocumentUploadContentType,
} from './caseDocumentsStorage';
import { expandLeadCaseDocumentLeadNumbers } from './leadCaseDocumentKeys';
import { CLIENT_HEADER_ONEDRIVE_SUBFOLDER } from './leadOneDrivePaths';
import type { DocumentFolderScope } from './documentFolders';
import {
  leadSubEffortSavedUpdatedBy,
  resolveLeadSubEffortIdentityFromRefs,
} from './leadSubEfforts';
import {
  isContractClassification,
  isExpertClassification,
  isLegalClaimsClassification,
  isSequenceOfEventsClassification,
  mergeContractClassifications,
  mergeExpertClassifications,
  mergeLegalClaimsClassifications,
  mergeSequenceOfEventsClassifications,
} from './staffMeetingDocuments';
import { normalizeStorageKey, normalizeSubEffortDocItems, subEffortDocUploadedAt } from './subEffortDocumentAttach';
import { supabase } from './supabase';
import {
  newCaseDocumentSummaryFields,
  requestAutomaticCaseDocumentSummary,
} from './caseDocumentSummaryPolicy';
import { resolveUploaderDisplayByKey } from './uploaderDisplay';
import {
  EMAIL_ATTACHMENTS_STORAGE_BUCKET,
  createStorageSignedUrlMap,
  emailAttachmentUploaderLabel,
  fetchLeadEmailAttachmentStoragePaths,
  fetchLeadEmailAttachments,
  isEmailAttachmentsBucket,
  isLeadEmailAttachmentId,
} from './leadEmailAttachments';

export type CaseCategoryDocument = {
  id: string;
  name: string;
  url: string;
  fileType: string;
  lastModified: string;
  storagePath: string | null;
  uploadedByName: string | null;
  /** Staff photo when uploader resolved to an employee; null for clients / unknown. */
  uploadedByPhotoUrl: string | null;
  /** True when uploaded via client portal (contact name), not staff. */
  isClientPortalUpload: boolean;
  /** Document type id from lead_case_documents (portal / assigned type). */
  documentTypeId: string | null;
  /** Document type the client selected when uploading via portal. */
  documentTypeName: string | null;
  /** Storage bucket when the file is not in `lead-sub-efforts-documents`. */
  storageBucket?: string;
  source?: 'case' | 'subeffort' | 'email';
  /**
   * The folder this file is filed in, shared with the drive and the case documents drawer. Null
   * for a file that has no case document row of its own — a sub-effort upload from before
   * sql/2026-10-28_sub_effort_documents_into_case_documents.sql, or an email attachment — which
   * has nowhere to record a folder and so shows at the top.
   */
  folderId?: string | null;
  /** False only when someone has closed this file to the client portal. */
  clientVisible?: boolean;
};

/** @deprecated Prefer CaseCategoryDocument */
export type SequenceOfEventsDocument = CaseCategoryDocument;

export type CaseDocumentCategoryKey =
  | 'sequence_of_events'
  | 'legal_claims'
  | 'expert'
  | 'contract';

export const CASE_DOCUMENT_CATEGORY_META: Record<
  CaseDocumentCategoryKey,
  { title: string; emptyLabel: string }
> = {
  sequence_of_events: {
    title: 'Sequence of Events',
    emptyLabel: 'No Sequence of Events documents for this lead.',
  },
  legal_claims: {
    title: 'Legal Claims',
    emptyLabel: 'No Legal Claims documents for this lead.',
  },
  expert: {
    title: 'Expert',
    emptyLabel: 'No Expert documents for this lead.',
  },
  contract: {
    title: 'Contract',
    emptyLabel: 'No Contract documents for this lead.',
  },
};

type ClassificationRow = { id: string; slug: string; label: string; sort_order?: number };

/** Short-lived cache so opening SOE / Legal / Expert / Contract doesn't re-fetch classifications each time. */
let classificationRowsCache: { at: number; rows: ClassificationRow[] } | null = null;
const CLASSIFICATION_ROWS_CACHE_MS = 60_000;

type CaseDocRow = {
  id: string;
  storage_path: string;
  file_name: string;
  mime_type: string | null;
  uploaded_by: string | null;
  contact_id: number | null;
  document_type_id: string | null;
  created_at: string;
  onedrive_subfolder: string | null;
  classification_id: string | null;
  /** The `document_folders` row this file sits in, which is the drive's and the drawer's tree. */
  folder_id?: string | null;
  /** False only when someone has closed this file to the client portal. */
  client_visible?: boolean | null;
};

const CASE_DOC_BASE_SELECT =
  'id, storage_path, file_name, mime_type, uploaded_by, contact_id, document_type_id, created_at, onedrive_subfolder, classification_id';

/*
 * Flipped off for the session the first time Postgres says there is no such column, i.e. the app is
 * running ahead of sql/2026-10-21_document_folders.sql or sql/2026-10-28_client_visible_documents.sql.
 * Reads then go back to the older column list rather than failing, and the part of the screen that
 * needed it leaves itself out.
 */
let caseDocHasFolderColumn = true;
let caseDocHasClientVisibleColumn = true;

const caseDocSelect = () =>
  [
    CASE_DOC_BASE_SELECT,
    caseDocHasFolderColumn ? 'folder_id' : null,
    caseDocHasClientVisibleColumn ? 'client_visible' : null,
  ]
    .filter(Boolean)
    .join(', ');

/** The name of the column Postgres says is missing, if that is what went wrong. */
function missingCaseDocColumn(
  error: { code?: string; message?: string } | null,
): 'folder_id' | 'client_visible' | null {
  if (!error) return null;
  const code = String(error.code || '');
  if (code !== '42703' && code !== 'PGRST204' && code !== 'PGRST202') return null;
  const message = String(error.message || '');
  if (message.includes('folder_id')) return 'folder_id';
  if (message.includes('client_visible')) return 'client_visible';
  return null;
}

/** True once the column list was narrowed, which is the caller's cue to read again. */
function dropMissingCaseDocColumn(error: { code?: string; message?: string } | null): boolean {
  const missing = missingCaseDocColumn(error);
  if (missing === 'folder_id' && caseDocHasFolderColumn) {
    caseDocHasFolderColumn = false;
    return true;
  }
  if (missing === 'client_visible' && caseDocHasClientVisibleColumn) {
    caseDocHasClientVisibleColumn = false;
    return true;
  }
  return false;
}

function categoryMatchers(category: CaseDocumentCategoryKey) {
  switch (category) {
    case 'legal_claims':
      return { isMatch: isLegalClaimsClassification, merge: mergeLegalClaimsClassifications };
    case 'expert':
      return { isMatch: isExpertClassification, merge: mergeExpertClassifications };
    case 'contract':
      return { isMatch: isContractClassification, merge: mergeContractClassifications };
    case 'sequence_of_events':
    default:
      return {
        isMatch: isSequenceOfEventsClassification,
        merge: mergeSequenceOfEventsClassifications,
      };
  }
}

async function fetchCategoryClassificationMeta(category: CaseDocumentCategoryKey): Promise<{
  classificationIds: string[];
  canonicalIdByAlias: Map<string, string>;
  /** The id the category's one tab is known by, once its duplicate spellings are merged. */
  canonicalId: string | null;
}> {
  const { isMatch, merge } = categoryMatchers(category);
  const now = Date.now();
  let rowsAll: ClassificationRow[];
  if (
    classificationRowsCache &&
    now - classificationRowsCache.at < CLASSIFICATION_ROWS_CACHE_MS
  ) {
    rowsAll = classificationRowsCache.rows;
  } else {
    const { data, error } = await supabase
      .from('case_document_classifications')
      .select('id, slug, label, sort_order');
    if (error) throw error;
    rowsAll = (data ?? []) as ClassificationRow[];
    classificationRowsCache = { at: now, rows: rowsAll };
  }

  const rows = rowsAll.filter((r) => isMatch(r));
  const merged = merge(rows);
  const classificationIds = [...new Set(rows.map((r) => r.id))];
  return {
    classificationIds,
    canonicalIdByAlias: merged.canonicalIdByAlias,
    canonicalId: merged.tabs[0]?.id ?? classificationIds[0] ?? null,
  };
}

/**
 * The folder tree a category's documents belong to: the case's one tree, which the drive, the
 * drawer and the sub-effort modal all show, so a folder made in any of them is a folder in all of
 * them (see applyScope in src/lib/documentFolders.ts).
 *
 * The category and the area here are what a folder made from this tab is tagged with, not a
 * filter. The area is the drawer's, which is also where
 * sql/2026-10-28_sub_effort_documents_into_case_documents.sql files sub-effort uploads.
 *
 * Null while the lead or the category cannot be resolved, which is the caller's cue to leave the
 * folder view out rather than show an empty root.
 */
export async function fetchCaseCategoryFolderScope(
  category: CaseDocumentCategoryKey,
  leadNumber: string,
): Promise<DocumentFolderScope | null> {
  const lead = String(leadNumber ?? '').trim();
  if (!lead) return null;
  const { canonicalId } = await fetchCategoryClassificationMeta(category);
  if (!canonicalId) return null;
  return {
    scopeType: 'lead',
    scopeKey: lead,
    classificationId: canonicalId,
    area: CLIENT_HEADER_ONEDRIVE_SUBFOLDER,
  };
}

/** The same tree, for a sub-effort that knows its category by classification id. */
export function caseClassificationFolderScope(
  leadNumber: string,
  classificationId: string | null | undefined,
): DocumentFolderScope | null {
  const lead = String(leadNumber ?? '').trim();
  const classification = String(classificationId ?? '').trim();
  if (!lead || !classification) return null;
  return {
    scopeType: 'lead',
    scopeKey: lead,
    classificationId: classification,
    area: CLIENT_HEADER_ONEDRIVE_SUBFOLDER,
  };
}

function inferMime(name: string, fallback?: string | null): string {
  const t = (fallback || '').trim();
  if (t) return t;
  const ext = name.split('.').pop()?.toLowerCase() || '';
  if (ext === 'pdf') return 'application/pdf';
  if (ext === 'png') return 'image/png';
  if (ext === 'jpg' || ext === 'jpeg') return 'image/jpeg';
  if (ext === 'gif') return 'image/gif';
  if (ext === 'webp') return 'image/webp';
  return 'application/octet-stream';
}

function normalizeDocItems(
  raw: unknown,
): { path?: string; url?: string; name?: string; mimeType?: string }[] {
  if (!raw) return [];
  if (Array.isArray(raw)) return raw as any[];
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed as any[];
    } catch {
      /* ignore */
    }
    return [{ url: raw }];
  }
  if (typeof raw === 'object') return [raw as any];
  return [];
}

function isInternalFolder(onedriveSubfolder: string | null | undefined): boolean {
  const sub = (onedriveSubfolder || '').trim();
  return Boolean(sub && sub.toLowerCase().includes('internal'));
}

/** Batch-sign storage paths (much faster than N individual createSignedUrl calls). */
async function createSignedUrlMap(paths: string[]): Promise<Map<string, string>> {
  const unique = [...new Set(paths.map((p) => String(p ?? '').trim()).filter(Boolean))];
  const out = new Map<string, string>();
  if (!unique.length) return out;

  const storageBucket: any = supabase.storage.from(CASE_DOCUMENTS_STORAGE_BUCKET) as any;
  const CHUNK = 80;

  if (typeof storageBucket.createSignedUrls === 'function') {
    for (let i = 0; i < unique.length; i += CHUNK) {
      const chunk = unique.slice(i, i + CHUNK);
      const { data, error } = await storageBucket.createSignedUrls(
        chunk,
        CASE_DOCUMENTS_SIGNED_URL_SECONDS,
      );
      if (error) throw error;
      for (const item of data ?? []) {
        const path = typeof item?.path === 'string' ? item.path.trim() : '';
        const url = typeof item?.signedUrl === 'string' ? item.signedUrl.trim() : '';
        if (path && url) out.set(path, url);
      }
    }
    return out;
  }

  const results = await Promise.all(
    unique.map(async (p) => {
      const { data } = await storageBucket.createSignedUrl(p, CASE_DOCUMENTS_SIGNED_URL_SECONDS);
      return [p, data?.signedUrl?.trim() || ''] as const;
    }),
  );
  for (const [p, url] of results) {
    if (url) out.set(p, url);
  }
  return out;
}

async function createSignedUrlMapForItems(
  items: Array<{ path?: string | null; bucket?: string | null }>,
): Promise<Map<string, string>> {
  const byBucket = new Map<string, string[]>();
  for (const it of items) {
    const path = String(it.path ?? '').trim();
    if (!path) continue;
    const bucket = isEmailAttachmentsBucket(it.bucket)
      ? EMAIL_ATTACHMENTS_STORAGE_BUCKET
      : CASE_DOCUMENTS_STORAGE_BUCKET;
    const list = byBucket.get(bucket) ?? [];
    list.push(path);
    byBucket.set(bucket, list);
  }

  const out = new Map<string, string>();
  await Promise.all(
    [...byBucket.entries()].map(async ([bucket, paths]) => {
      const signed =
        bucket === EMAIL_ATTACHMENTS_STORAGE_BUCKET
          ? await createStorageSignedUrlMap(bucket, paths)
          : await createSignedUrlMap(paths);
      for (const [path, url] of signed) out.set(path, url);
    }),
  );
  return out;
}

function mapEmailAttachmentsToCaseDocuments(
  files: Awaited<ReturnType<typeof fetchLeadEmailAttachments>>,
): CaseCategoryDocument[] {
  return files.map((file) => ({
    id: file.id,
    name: file.name,
    url: file.url,
    fileType: file.fileType,
    lastModified: file.lastModified,
    storagePath: file.storagePath,
    uploadedByName: emailAttachmentUploaderLabel(file.subject),
    uploadedByPhotoUrl: null,
    isClientPortalUpload: false,
    documentTypeId: null,
    documentTypeName: 'Email attachment',
    storageBucket: EMAIL_ATTACHMENTS_STORAGE_BUCKET,
    source: 'email' as const,
  }));
}

/**
 * One row per file, keeping the newest.
 *
 * Reading every spelling of the lead number can turn up the same file twice, because a document
 * filed again later (a Smart Scan re-run, say) is a second row pointing at the same object.
 * Expects the rows newest-first, which is how they are fetched.
 */
export function dedupeCaseRowsByStoragePath<T extends { storage_path: string }>(rows: T[]): T[] {
  const seen = new Set<string>();
  const out: T[] = [];
  for (const row of rows) {
    const key = normalizeStorageKey(row.storage_path);
    if (!key) {
      out.push(row);
      continue;
    }
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(row);
  }
  return out;
}

async function fetchCaseCategoryRows(leadNumber: string, classificationIds: string[]): Promise<CaseDocRow[]> {
  /*
   * Every spelling of the lead number, not just the one this screen happens to hold.
   * `lead_case_documents.lead_number` is text, and what gets written there depends on who wrote the
   * row: Smart Scan files a legacy lead under its bare id, the client page uses `L123`, a master
   * lead is shown as `123/1`. Matching one string exactly hides whole uploaders from the list, which
   * is why the document viewer has always expanded them.
   */
  const { data: rows, error } = await supabase
    .from('lead_case_documents')
    .select(caseDocSelect())
    .in('lead_number', expandLeadCaseDocumentLeadNumbers(leadNumber))
    .in('classification_id', classificationIds)
    .not('storage_path', 'is', null)
    .order('created_at', { ascending: false });

  if (error) {
    if (dropMissingCaseDocColumn(error)) {
      return fetchCaseCategoryRows(leadNumber, classificationIds);
    }
    throw error;
  }

  return dedupeCaseRowsByStoragePath(
    ((rows ?? []) as unknown as CaseDocRow[]).filter(
      (r) => !isInternalFolder(r.onedrive_subfolder) && r.contact_id == null,
    ),
  );
}

async function mapCaseRowsToDocuments(list: CaseDocRow[]): Promise<CaseCategoryDocument[]> {
  if (!list.length) return [];

  const contactIds = [
    ...new Set(
      list
        .map((r) => r.contact_id)
        .filter((id): id is number => id != null && Number.isFinite(Number(id))),
    ),
  ];
  const contactNameById = new Map<number, string>();
  if (contactIds.length > 0) {
    const { data: contacts } = await supabase
      .from('leads_contact')
      .select('id, name')
      .in('id', contactIds);
    for (const c of (contacts ?? []) as { id: number; name: string | null }[]) {
      const n = c.name?.trim();
      if (n) contactNameById.set(Number(c.id), n);
    }
  }

  const documentTypeIds = [
    ...new Set(
      list
        .map((r) => (typeof r.document_type_id === 'string' ? r.document_type_id.trim() : ''))
        .filter(Boolean),
    ),
  ];
  const documentTypeNameById = new Map<string, string>();
  if (documentTypeIds.length > 0) {
    const { data: types } = await supabase
      .from('lead_case_document_types')
      .select('id, name')
      .in('id', documentTypeIds);
    for (const t of (types ?? []) as { id: string; name: string | null }[]) {
      const n = t.name?.trim();
      if (n) documentTypeNameById.set(String(t.id), n);
    }
  }

  const uploaderKeys = [...new Set(list.map((r) => r.uploaded_by?.trim()).filter(Boolean))] as string[];
  const [uploaderMap, signedByPath] = await Promise.all([
    resolveUploaderDisplayByKey(uploaderKeys),
    createSignedUrlMap(list.map((r) => r.storage_path)),
  ]);

  return list.map((r) => {
    const url = signedByPath.get(r.storage_path.trim()) || '';
    const rawUploader = r.uploaded_by?.trim() || null;
    const fromContact =
      r.contact_id != null ? contactNameById.get(Number(r.contact_id)) ?? null : null;
    const resolved = rawUploader ? uploaderMap.get(rawUploader) : undefined;
    const staffMatched = Boolean(resolved?.matched);
    const isClientPortalUpload = Boolean(fromContact) || Boolean(rawUploader && !staffMatched);
    const uploadedByName = fromContact || resolved?.name || rawUploader || null;
    const uploadedByPhotoUrl =
      !isClientPortalUpload && resolved?.photoUrl ? resolved.photoUrl : null;
    const typeId = typeof r.document_type_id === 'string' ? r.document_type_id.trim() : '';
    const documentTypeName = typeId ? documentTypeNameById.get(typeId) ?? null : null;

    return {
      id: r.id,
      name: r.file_name,
      url,
      fileType: inferMime(r.file_name, r.mime_type),
      lastModified: r.created_at || new Date().toISOString(),
      storagePath: r.storage_path,
      uploadedByName,
      uploadedByPhotoUrl,
      isClientPortalUpload,
      documentTypeId: typeId || null,
      documentTypeName,
      storageBucket: CASE_DOCUMENTS_STORAGE_BUCKET,
      source: 'case' as const,
      folderId: r.folder_id ?? null,
      clientVisible: r.client_visible !== false,
    };
  });
}

async function collectSubEffortCategoryItems(params: {
  classificationIds: Set<string>;
  canonicalIdByAlias: Map<string, string>;
  clientId?: string | null;
  leadNumber: string;
}): Promise<
  {
    id: string;
    name: string;
    path: string | null;
    url: string | null;
    mimeType: string | null;
    lastModified: string;
    uploadedByName: string | null;
    uploadedByPhotoUrl: string | null;
    bucket?: string | null;
  }[]
> {
  const { legacyLeadId, newLeadId } = await resolveLeadSubEffortIdentityFromRefs(supabase, {
    clientId: params.clientId,
    leadNumber: params.leadNumber,
  });
  if (!newLeadId && !legacyLeadId) return [];

  let q = supabase
    .from('lead_sub_efforts')
    .select(
      `id, created_at, created_by, updated_by, updated_at, document_url,
       sub_efforts ( id, name, case_document_classification_id )`,
    )
    .order('created_at', { ascending: false })
    .limit(200);

  if (legacyLeadId) q = q.eq('legacy_lead_id', legacyLeadId);
  else if (newLeadId) q = q.eq('new_lead_id', newLeadId);

  const { data: seRows, error } = await q;
  if (error) {
    console.warn('case category sub-efforts fetch:', error.message);
    return [];
  }

  const seUploaderKeys = [
    ...new Set(
      ((seRows || []) as any[])
        .map((r) => leadSubEffortSavedUpdatedBy(r) || String(r?.created_by ?? '').trim() || '')
        .filter(Boolean),
    ),
  ];
  const seUploaderMap = await resolveUploaderDisplayByKey(seUploaderKeys);
  const out: {
    id: string;
    name: string;
    path: string | null;
    url: string | null;
    mimeType: string | null;
    lastModified: string;
    uploadedByName: string | null;
    uploadedByPhotoUrl: string | null;
    bucket?: string | null;
  }[] = [];

  for (const r of (seRows || []) as any[]) {
    const rawCategoryId = r?.sub_efforts?.case_document_classification_id ?? null;
    if (!rawCategoryId) continue;
    const categoryId = params.canonicalIdByAlias.get(rawCategoryId) ?? rawCategoryId;
    if (!params.classificationIds.has(String(rawCategoryId)) && !params.classificationIds.has(categoryId)) {
      continue;
    }

    const whoRaw = leadSubEffortSavedUpdatedBy(r) || String(r?.created_by ?? '').trim() || null;
    const resolvedWho = whoRaw ? seUploaderMap.get(whoRaw) : undefined;
    const who = resolvedWho?.name ?? whoRaw;
    const photoUrl =
      resolvedWho?.matched && resolvedWho.photoUrl ? resolvedWho.photoUrl : null;
    /*
     * Deliberately not the row's `updated_at`: that is when the sub-effort was last edited, so every
     * document under it would be dated to the moment anything on the case changed. The real upload
     * time comes from the file itself, with the row's creation as a floor for the few entries whose
     * object name predates that convention.
     */
    const rowCreatedAt = r?.created_at ? String(r.created_at) : '';
    const items = normalizeDocItems(r?.document_url);

    for (const it of items) {
      const path = typeof (it as any)?.path === 'string' ? String((it as any).path).trim() : '';
      const rawUrl = typeof (it as any)?.url === 'string' ? String((it as any).url).trim() : '';
      if (!path && !rawUrl) continue;
      const uploadedAt = subEffortDocUploadedAt({ path, url: rawUrl }) || rowCreatedAt;
      const name =
        ((it as any)?.name as string | undefined)?.trim() ||
        (path ? path.split('/').pop() : rawUrl ? rawUrl.split('/').pop() : '') ||
        'Document';

      const bucket =
        typeof (it as any)?.bucket === 'string' ? String((it as any).bucket).trim() : '';
      out.push({
        id: `subeffort:${String(r?.id ?? '')}:${path || rawUrl}`,
        name,
        path: path || null,
        url: rawUrl || null,
        mimeType: ((it as any)?.mimeType as string | null | undefined) ?? null,
        lastModified: uploadedAt,
        uploadedByName: who ? String(who) : null,
        uploadedByPhotoUrl: photoUrl,
        bucket: bucket || null,
      });
    }
  }

  return out;
}

export async function fetchCaseCategoryDocumentCount(
  category: CaseDocumentCategoryKey,
  leadNumber: string,
  clientId?: string | null,
): Promise<number> {
  const lead = leadNumber.trim();
  if (!lead) return 0;

  const { classificationIds, canonicalIdByAlias } = await fetchCategoryClassificationMeta(category);
  if (classificationIds.length === 0) return 0;

  const [caseRows, subItems] = await Promise.all([
    fetchCaseCategoryRows(lead, classificationIds),
    collectSubEffortCategoryItems({
      classificationIds: new Set(classificationIds),
      canonicalIdByAlias,
      clientId,
      leadNumber: lead,
    }),
  ]);
  const casePaths = new Set(caseRows.map((r) => r.storage_path.trim()).filter(Boolean));

  const uniqueSub = subItems.filter((d) => {
    const p = d.path?.trim();
    if (p && casePaths.has(p)) return false;
    return true;
  });

  let emailCount = 0;
  if (category === 'sequence_of_events') {
    const emailPaths = await fetchLeadEmailAttachmentStoragePaths({ clientId, leadNumber: lead });
    const known = new Set([
      ...casePaths,
      ...uniqueSub.map((d) => d.path?.trim()).filter((p): p is string => Boolean(p)),
    ]);
    const caseNames = new Set(
      caseRows.map((row) => String(row.file_name || '').trim().toLowerCase()).filter(Boolean),
    );
    emailCount = emailPaths.filter((p) => !known.has(p)).length;
    if (caseNames.size) {
      const emailFiles = await fetchLeadEmailAttachments({ clientId, leadNumber: lead });
      emailCount = emailFiles.filter((file) => {
        const path = String(file.storagePath || '').trim();
        if (path && known.has(path)) return false;
        const name = String(file.name || '').trim().toLowerCase();
        return !name || !caseNames.has(name);
      }).length;
    }
  }

  return caseRows.length + uniqueSub.length + emailCount;
}

export async function fetchCaseCategoryDocuments(
  category: CaseDocumentCategoryKey,
  leadNumber: string,
  clientId?: string | null,
): Promise<CaseCategoryDocument[]> {
  const lead = leadNumber.trim();
  if (!lead) return [];

  const { classificationIds, canonicalIdByAlias } = await fetchCategoryClassificationMeta(category);
  if (classificationIds.length === 0) return [];

  const classificationIdSet = new Set(classificationIds);
  const [caseRows, subItems] = await Promise.all([
    fetchCaseCategoryRows(lead, classificationIds),
    collectSubEffortCategoryItems({
      classificationIds: classificationIdSet,
      canonicalIdByAlias,
      clientId,
      leadNumber: lead,
    }),
  ]);

  const casePaths = new Set(
    caseRows.map((r) => r.storage_path?.trim()).filter(Boolean) as string[],
  );

  const pendingSubItems = subItems.filter((it) => {
    const p = it.path?.trim();
    if (p && casePaths.has(p)) return false;
    return Boolean(p || it.url);
  });

  const subPaths = pendingSubItems
    .map((it) => it.path?.trim())
    .filter((p): p is string => Boolean(p));

  const [caseDocs, signedByPath, portalMetaByPath, emailFiles] = await Promise.all([
    mapCaseRowsToDocuments(caseRows),
    createSignedUrlMapForItems(pendingSubItems),
    subPaths.length > 0
      ? fetchCaseDocPortalMetaByPaths(lead, subPaths)
      : Promise.resolve(
          new Map() as Awaited<ReturnType<typeof fetchCaseDocPortalMetaByPaths>>,
        ),
    category === 'sequence_of_events'
      ? fetchLeadEmailAttachments({ clientId, leadNumber: lead })
      : Promise.resolve([]),
  ]);

  const subEffortDocs: CaseCategoryDocument[] = [];
  for (const it of pendingSubItems) {
    const p = it.path?.trim() || '';
    let signedUrl = '';
    if (p) signedUrl = signedByPath.get(p) || '';
    else if (it.url) signedUrl = it.url.trim();
    if (!signedUrl) continue;

    const doc: CaseCategoryDocument = {
      id: it.id,
      name: it.name,
      url: signedUrl,
      fileType: inferMime(it.name, it.mimeType),
      lastModified: it.lastModified,
      storagePath: p || null,
      uploadedByName: it.uploadedByName,
      uploadedByPhotoUrl: it.uploadedByPhotoUrl,
      isClientPortalUpload: false,
      documentTypeId: null,
      documentTypeName: null,
      storageBucket: isEmailAttachmentsBucket(it.bucket)
        ? EMAIL_ATTACHMENTS_STORAGE_BUCKET
        : CASE_DOCUMENTS_STORAGE_BUCKET,
      source: 'subeffort' as const,
    };

    if (p) {
      const meta = portalMetaByPath.get(normalizeStorageKey(p));
      if (meta) {
        if (meta.documentTypeId) doc.documentTypeId = meta.documentTypeId;
        if (meta.documentTypeName) doc.documentTypeName = meta.documentTypeName;
        if (meta.isClientPortalUpload) {
          doc.isClientPortalUpload = true;
          if (meta.uploadedByName) doc.uploadedByName = meta.uploadedByName;
          doc.uploadedByPhotoUrl = null;
        }
      }
    }

    subEffortDocs.push(doc);
  }

  const knownPaths = new Set(
    [...caseDocs, ...subEffortDocs]
      .map((d) => d.storagePath?.trim())
      .filter((p): p is string => Boolean(p)),
  );
  const knownNames = new Set(
    [...caseDocs, ...subEffortDocs]
      .map((d) => String(d.name || '').trim().toLowerCase())
      .filter(Boolean),
  );
  const emailDocs = mapEmailAttachmentsToCaseDocuments(emailFiles).filter((d) => {
    const p = d.storagePath?.trim();
    if (p && knownPaths.has(p)) return false;
    const name = String(d.name || '').trim().toLowerCase();
    return !name || !knownNames.has(name);
  });

  return [...caseDocs, ...subEffortDocs, ...emailDocs].sort(
    (a, b) => new Date(b.lastModified).getTime() - new Date(a.lastModified).getTime(),
  );
}

/** Look up portal / case-doc metadata for storage paths (document type, client upload). */
async function fetchCaseDocPortalMetaByPaths(
  leadNumber: string,
  paths: string[],
): Promise<
  Map<
    string,
    {
      documentTypeId: string | null;
      documentTypeName: string | null;
      isClientPortalUpload: boolean;
      uploadedByName: string | null;
    }
  >
> {
  const unique = [...new Set(paths.map((p) => normalizeStorageKey(p)).filter(Boolean))];
  const out = new Map<
    string,
    {
      documentTypeId: string | null;
      documentTypeName: string | null;
      isClientPortalUpload: boolean;
      uploadedByName: string | null;
    }
  >();
  if (!unique.length) return out;

  const { data: rows, error } = await supabase
    .from('lead_case_documents')
    .select('storage_path, contact_id, document_type_id, uploaded_by')
    .in('lead_number', expandLeadCaseDocumentLeadNumbers(leadNumber))
    .in('storage_path', unique);
  if (error || !rows?.length) return out;

  const typed = rows as {
    storage_path: string;
    contact_id: number | null;
    document_type_id: string | null;
    uploaded_by: string | null;
  }[];

  const documentTypeIds = [
    ...new Set(
      typed
        .map((r) => (typeof r.document_type_id === 'string' ? r.document_type_id.trim() : ''))
        .filter(Boolean),
    ),
  ];
  const documentTypeNameById = new Map<string, string>();
  if (documentTypeIds.length > 0) {
    const { data: types } = await supabase
      .from('lead_case_document_types')
      .select('id, name')
      .in('id', documentTypeIds);
    for (const t of (types ?? []) as { id: string; name: string | null }[]) {
      const n = t.name?.trim();
      if (n) documentTypeNameById.set(String(t.id), n);
    }
  }

  const contactIds = [
    ...new Set(
      typed
        .map((r) => r.contact_id)
        .filter((id): id is number => id != null && Number.isFinite(Number(id))),
    ),
  ];
  const contactNameById = new Map<number, string>();
  if (contactIds.length > 0) {
    const { data: contacts } = await supabase
      .from('leads_contact')
      .select('id, name')
      .in('id', contactIds);
    for (const c of (contacts ?? []) as { id: number; name: string | null }[]) {
      const n = c.name?.trim();
      if (n) contactNameById.set(Number(c.id), n);
    }
  }

  for (const r of typed) {
    const key = normalizeStorageKey(r.storage_path);
    if (!key) continue;
    const typeId = typeof r.document_type_id === 'string' ? r.document_type_id.trim() : '';
    const fromContact =
      r.contact_id != null ? contactNameById.get(Number(r.contact_id)) ?? null : null;
    out.set(key, {
      documentTypeId: typeId || null,
      documentTypeName: typeId ? documentTypeNameById.get(typeId) ?? null : null,
      isClientPortalUpload: r.contact_id != null,
      uploadedByName: fromContact,
    });
  }
  return out;
}

async function fetchAttachedStoragePathSet(
  leadNumber: string,
  clientId?: string | null,
): Promise<Set<string>> {
  const { legacyLeadId, newLeadId } = await resolveLeadSubEffortIdentityFromRefs(supabase, {
    clientId,
    leadNumber,
  });
  if (!newLeadId && !legacyLeadId) return new Set();

  let q = supabase.from('lead_sub_efforts').select('document_url').limit(500);
  if (legacyLeadId) q = q.eq('legacy_lead_id', legacyLeadId);
  else if (newLeadId) q = q.eq('new_lead_id', newLeadId);

  const { data: seRows, error } = await q;
  if (error || !seRows) return new Set();

  const attached = new Set<string>();
  for (const row of seRows as { document_url?: unknown }[]) {
    for (const it of normalizeSubEffortDocItems(row.document_url)) {
      const path = normalizeStorageKey(it.path);
      if (path) attached.add(path);
    }
  }
  return attached;
}

async function fetchClientPortalCaseRows(leadNumber: string): Promise<CaseDocRow[]> {
  const { data: rows, error } = await supabase
    .from('lead_case_documents')
    .select(caseDocSelect())
    .in('lead_number', expandLeadCaseDocumentLeadNumbers(leadNumber))
    .not('contact_id', 'is', null)
    .not('storage_path', 'is', null)
    .order('created_at', { ascending: false });

  if (error) {
    if (dropMissingCaseDocColumn(error)) return fetchClientPortalCaseRows(leadNumber);
    throw error;
  }

  return dedupeCaseRowsByStoragePath(
    ((rows ?? []) as unknown as CaseDocRow[]).filter((r) => !isInternalFolder(r.onedrive_subfolder)),
  );
}

export async function fetchClientPortalUploadCount(
  leadNumber: string,
  clientId?: string | null,
): Promise<number> {
  const lead = leadNumber.trim();
  if (!lead) return 0;
  const rows = await fetchClientPortalCaseRows(lead);
  if (rows.length === 0) return 0;
  const attached = await fetchAttachedStoragePathSet(lead, clientId);
  return rows.filter((r) => {
    const path = normalizeStorageKey(r.storage_path);
    if (!path) return true;
    return !attached.has(path);
  }).length;
}

export async function fetchClientPortalUploadDocuments(
  leadNumber: string,
): Promise<CaseCategoryDocument[]> {
  const lead = leadNumber.trim();
  if (!lead) return [];
  const rows = await fetchClientPortalCaseRows(lead);
  const docs = await mapCaseRowsToDocuments(rows);
  return docs.sort(
    (a, b) => new Date(b.lastModified).getTime() - new Date(a.lastModified).getTime(),
  );
}

/** Delete a case / portal / sub-effort document: storage + DB row + strip from all sub efforts. */
export async function deleteCaseCategoryDocument(params: {
  leadNumber: string;
  clientId?: string | null;
  storagePath: string | null | undefined;
  documentId?: string | null;
}): Promise<void> {
  const lead = params.leadNumber.trim();
  const path = normalizeStorageKey(params.storagePath);
  if (!lead) throw new Error('Missing lead number');
  if (!path) throw new Error('Missing storage path for this document');
  if (isLeadEmailAttachmentId(params.documentId)) {
    throw new Error('Email attachments stay with the email and cannot be deleted here.');
  }

  const { error: rmErr } = await supabase.storage.from(CASE_DOCUMENTS_STORAGE_BUCKET).remove([path]);
  if (rmErr) throw rmErr;

  const id = params.documentId?.trim();
  if (id && !id.startsWith('subeffort:')) {
    const { error: delById } = await supabase.from('lead_case_documents').delete().eq('id', id);
    if (delById) throw delById;
  } else {
    const { error: delByPath } = await supabase
      .from('lead_case_documents')
      .delete()
      .in('lead_number', expandLeadCaseDocumentLeadNumbers(lead))
      .eq('storage_path', path);
    if (delByPath) throw delByPath;
  }

  const { legacyLeadId, newLeadId } = await resolveLeadSubEffortIdentityFromRefs(supabase, {
    clientId: params.clientId,
    leadNumber: lead,
  });
  if (!newLeadId && !legacyLeadId) return;

  let q = supabase.from('lead_sub_efforts').select('id, document_url');
  if (legacyLeadId) q = q.eq('legacy_lead_id', legacyLeadId);
  else if (newLeadId) q = q.eq('new_lead_id', newLeadId);

  const { data: seRows, error: seErr } = await q;
  if (seErr) {
    console.warn('lead_sub_efforts strip on delete:', seErr.message);
    return;
  }

  for (const row of (seRows || []) as { id: number; document_url: unknown }[]) {
    const items = normalizeSubEffortDocItems(row.document_url);
    if (!items.some((it) => normalizeStorageKey(it.path) === path)) continue;
    const next = items.filter((it) => normalizeStorageKey(it.path) !== path);
    const { error: seUpdErr } = await supabase
      .from('lead_sub_efforts')
      .update({ document_url: next })
      .eq('id', row.id);
    if (seUpdErr) throw seUpdErr;
  }
}

export async function fetchSequenceOfEventsDocumentCount(
  leadNumber: string,
  clientId?: string | null,
): Promise<number> {
  return fetchCaseCategoryDocumentCount('sequence_of_events', leadNumber, clientId);
}

export async function fetchSequenceOfEventsDocuments(
  leadNumber: string,
  clientId?: string | null,
): Promise<CaseCategoryDocument[]> {
  return fetchCaseCategoryDocuments('sequence_of_events', leadNumber, clientId);
}

export async function fetchLegalClaimsDocumentCount(
  leadNumber: string,
  clientId?: string | null,
): Promise<number> {
  return fetchCaseCategoryDocumentCount('legal_claims', leadNumber, clientId);
}

export async function fetchLegalClaimsDocuments(
  leadNumber: string,
  clientId?: string | null,
): Promise<CaseCategoryDocument[]> {
  return fetchCaseCategoryDocuments('legal_claims', leadNumber, clientId);
}

export async function fetchExpertDocumentCount(
  leadNumber: string,
  clientId?: string | null,
): Promise<number> {
  return fetchCaseCategoryDocumentCount('expert', leadNumber, clientId);
}

export async function fetchExpertDocuments(
  leadNumber: string,
  clientId?: string | null,
): Promise<CaseCategoryDocument[]> {
  return fetchCaseCategoryDocuments('expert', leadNumber, clientId);
}

export async function fetchContractDocumentCount(
  leadNumber: string,
  clientId?: string | null,
): Promise<number> {
  return fetchCaseCategoryDocumentCount('contract', leadNumber, clientId);
}

export async function fetchContractDocuments(
  leadNumber: string,
  clientId?: string | null,
): Promise<CaseCategoryDocument[]> {
  return fetchCaseCategoryDocuments('contract', leadNumber, clientId);
}

/** Canonical Contract tab id used by the case-documents drawer. */
export async function resolveContractClassificationId(): Promise<string | null> {
  const { classificationIds, canonicalIdByAlias } = await fetchCategoryClassificationMeta('contract');
  if (!classificationIds.length) return null;
  const first = classificationIds[0];
  return canonicalIdByAlias.get(first) ?? first;
}

/**
 * Upload a physical contract into the same Case documents → Contract tab
 * as Contact Info / Client Header (`ClientHeaderDocuments` + contract classification).
 */
export async function uploadContractCaseDocument(params: {
  leadNumber: string;
  file: File;
  uploadedBy: string;
}): Promise<void> {
  const lead = params.leadNumber.trim();
  if (!lead) throw new Error('Add a lead number before uploading the physical contract.');

  const classificationId = await resolveContractClassificationId();
  if (!classificationId) {
    throw new Error('The Contract document category is not configured. Please contact an administrator.');
  }

  const storagePath = buildCaseDocumentStoragePath(
    lead,
    CLIENT_HEADER_ONEDRIVE_SUBFOLDER,
    params.file.name,
  );
  const contentType = resolveCaseDocumentUploadContentType(params.file);

  const { error: storageErr } = await supabase.storage
    .from(CASE_DOCUMENTS_STORAGE_BUCKET)
    .upload(storagePath, params.file, { contentType, upsert: false });
  if (storageErr) throw storageErr;

  const { data: inserted, error: insErr } = await supabase
    .from('lead_case_documents')
    .insert({
      lead_number: lead,
      onedrive_subfolder: CLIENT_HEADER_ONEDRIVE_SUBFOLDER,
      onedrive_item_id: null,
      storage_path: storagePath,
      file_name: params.file.name,
      file_size: params.file.size,
      mime_type: contentType,
      classification_id: classificationId,
      uploaded_by: params.uploadedBy,
      ...(await newCaseDocumentSummaryFields()),
    })
    .select('id')
    .single();

  if (insErr) {
    await supabase.storage.from(CASE_DOCUMENTS_STORAGE_BUCKET).remove([storagePath]).catch(() => undefined);
    throw insErr;
  }

  if (inserted?.id) {
    void requestAutomaticCaseDocumentSummary(String(inserted.id));
  }
}
