import {
  dedupePortalSubEffortRows,
  normalizePortalSubEffortFolders,
  type PortalSubEffortRow,
} from './portalSubEfforts';
import { supabase } from './supabase';
import { getPortalSessionToken } from './portalSession';
import { requestAutomaticCaseDocumentSummary } from './caseDocumentSummaryPolicy';

export type PortalLeadSummary = {
  is_legacy: boolean;
  new_lead_id: string | null;
  legacy_lead_id: number | null;
  lead_number: string;
  display_name: string;
  stage: string | number | null;
  stage_name: string | null;
};

export type PortalContact = {
  id: number;
  name: string;
  email: string | null;
  portal_profile_image_path?: string | null;
};

export type PortalSessionContext = {
  ok: boolean;
  session_token?: string;
  lead_summary?: PortalLeadSummary;
  contact?: PortalContact;
  expires_at?: string;
};

export type PortalProformaRow = {
  id: number;
  public_token: string;
  is_legacy: boolean;
  paid_at?: string | null;
  value?: number | null;
  value_vat?: number | null;
  currency?: string | null;
  created_at?: string | null;
};

export type PortalPaymentRow = {
  id: number;
  due_date: string | null;
  value: number;
  value_vat: number;
  paid: boolean;
  paid_at: string | null;
  currency: string | null;
  secure_token: string | null;
  link_status: string | null;
  public_token: string | null;
  is_legacy: boolean;
  proforma_id: number | null;
  payper_invoice_link?: string | null;
  payper_invoice_number?: string | null;
  has_proforma?: boolean;
  order?: string | number | null;
  /** Files a handler attached as the tax invoice for this payment row. */
  tax_invoice_documents?: PortalTaxInvoiceDocument[];
};

export type PortalTaxInvoiceDocument = {
  id: number;
  file_name: string;
  mime_type?: string | null;
  storage_path: string;
};

export type PortalDocumentClassification = {
  id: string;
  slug: string;
  label: string;
  sort_order?: number;
};

/**
 * A folder of the case as the client sees it: one of the drive's own case folders, which nest, or
 * one of the older sub-effort folders, which do not. Anything the CRM marked as not viewable by
 * the client never reaches here.
 */
export type PortalDocumentFolder = {
  id: string;
  title: string;
  note?: string | null;
  /** Null at the top of the case; set for a folder inside another folder. */
  parent_id?: string | null;
  sort_order?: number;
  created_at?: string;
  created_by?: string | null;
  lead_sub_effort_id?: number | null;
  sub_effort_name?: string | null;
  classification_id?: string | null;
  classification_slug?: string | null;
  classification_label?: string | null;
};

export type PortalDocumentRow = {
  id: string;
  file_name: string;
  storage_path: string | null;
  download_url?: string | null;
  mime_type: string | null;
  file_size: number | null;
  created_at: string;
  uploaded_by?: string | null;
  classification_id?: string | null;
  classification_slug?: string | null;
  classification_label?: string | null;
  contact_id?: number | null;
  document_type_id?: string | null;
  document_type_name?: string | null;
  contact_name?: string | null;
  source?: 'case' | 'subeffort';
  /** Set when the file lives in a CRM sub-effort folder. */
  folder_id?: string | null;
  lead_sub_effort_id?: number | null;
  sub_effort_name?: string | null;
};

export type PortalLeadCaseDocumentType = {
  id: string;
  name: string;
  sort_order: number;
};

function tokenOrThrow(): string {
  const t = getPortalSessionToken();
  if (!t) throw new Error('Not logged in');
  return t;
}

function inferImageMimeType(file: File): string {
  const trimmed = file.type?.trim();
  if (trimmed) return trimmed;
  const ext = file.name.split('.').pop()?.toLowerCase();
  const byExt: Record<string, string> = {
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    png: 'image/png',
    gif: 'image/gif',
    webp: 'image/webp',
  };
  return byExt[ext || ''] || 'image/jpeg';
}

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = reader.result;
      if (typeof result !== 'string') {
        reject(new Error('Failed to read file'));
        return;
      }
      const base64 = result.includes(',') ? result.split(',')[1] : result;
      resolve(base64 || '');
    };
    reader.onerror = () => reject(reader.error ?? new Error('Failed to read file'));
    reader.readAsDataURL(file);
  });
}

export async function portalLogin(leadRef: string, email: string, password: string) {
  const normalizedRef = decodeURIComponent(leadRef).trim();
  const { data, error } = await supabase.rpc('portal_login', {
    p_lead_ref: normalizedRef,
    p_email: email.trim(),
    p_password: password,
  });
  if (error) throw error;
  return data as {
    ok: boolean;
    error?: string;
    session_token?: string;
    lead_ref?: string;
    lead_summary?: PortalLeadSummary;
    contact?: PortalContact;
  };
}

export async function portalValidateSession(token?: string): Promise<PortalSessionContext> {
  const t = token ?? getPortalSessionToken();
  if (!t) return { ok: false };
  const { data, error } = await supabase.rpc('portal_validate_session', { p_token: t });
  if (error) throw error;
  return (data ?? { ok: false }) as PortalSessionContext;
}

export async function portalLogout(): Promise<void> {
  const t = getPortalSessionToken();
  if (t) {
    await supabase.rpc('portal_logout', { p_token: t });
  }
}

export type PortalTeamContact = {
  email?: string | null;
  phone?: string | null;
  mobile?: string | null;
};

export type PortalHandlingRolePerson = {
  role: string;
  name: string | null;
  name_he?: string | null;
  photo_url?: string | null;
};

export async function portalGetCaseSummary() {
  const { data, error } = await supabase.rpc('portal_get_case_summary', {
    p_token: tokenOrThrow(),
  });
  if (error) throw error;
  return data as {
    lead: PortalLeadSummary;
    handler_name: string | null;
    handler_name_he?: string | null;
    handler_photo_url?: string | null;
    handler_contact?: PortalTeamContact | null;
    handler_department?: string | null;
    retainer_handler_name: string | null;
    retainer_handler_name_he?: string | null;
    retainer_handler_photo_url?: string | null;
    retainer_handler_contact?: PortalTeamContact | null;
    retainer_handler_department?: string | null;
    department_manager_name: string | null;
    department_manager_name_he?: string | null;
    department_manager_photo_url?: string | null;
    department_manager_contact?: PortalTeamContact | null;
    department_manager_department?: string | null;
    main_category_name?: string | null;
    category: string | null;
    active_handler_type?: number | null;
    handling_roles?: PortalHandlingRolePerson[] | null;
  } | null;
}

export type PortalGermanDashboardStage = {
  slug: string;
  sort_order: number;
  label_en: string;
  label_he: string;
  optional: boolean;
};

export type PortalGermanDashboard = {
  is_german: boolean;
  family_name?: string | null;
  file_number?: string | null;
  applicant_count?: number | null;
  aktenzeichen?: string | null;
  section?: string | null;
  current_stage_slug?: string | null;
  criminal_record_applicable?: boolean;
  stages?: PortalGermanDashboardStage[];
};

export async function portalGetGermanDashboard(): Promise<PortalGermanDashboard | null> {
  const { data, error } = await supabase.rpc('portal_get_german_dashboard', {
    p_token: tokenOrThrow(),
  });
  if (error) throw error;
  if (data == null) return null;
  if (typeof data === 'string') {
    try {
      return JSON.parse(data) as PortalGermanDashboard;
    } catch {
      return null;
    }
  }
  return data as PortalGermanDashboard;
}

export type PortalAustrianDashboardStage = PortalGermanDashboardStage;

export type PortalAustrianDashboard = {
  is_austrian: boolean;
  family_name?: string | null;
  file_number?: string | null;
  applicant_count?: number | null;
  aktenzeichen?: string | null;
  current_stage_slug?: string | null;
  criminal_record_applicable?: boolean;
  stages?: PortalAustrianDashboardStage[];
};

export type PortalExpertNote = {
  id?: string;
  content?: string;
  timestamp?: string;
  edited_by?: string;
  edited_at?: string;
};

export type PortalExpertDocument = {
  id: string;
  file_name: string;
  storage_path: string | null;
  mime_type?: string | null;
  file_size?: number | null;
  created_at?: string | null;
  uploaded_by?: string | null;
  classification_slug?: string | null;
  classification_label?: string | null;
};

export type PortalExpert = {
  expert_name?: string | null;
  expert_name_he?: string | null;
  expert_photo_url?: string | null;
  section_eligibility?: string | null;
  eligibility_status?: string | null;
  expert_notes?: PortalExpertNote[] | string | null;
  expert_opinion?: string | null;
  documents?: PortalExpertDocument[];
};

export async function portalGetExpert(): Promise<PortalExpert | null> {
  const { data, error } = await supabase.rpc('portal_get_expert', {
    p_token: tokenOrThrow(),
  });
  if (error) {
    const code = String(error.code || '');
    const message = String(error.message || '').toLowerCase();
    if (
      code === '42883' ||
      code === 'PGRST202' ||
      code === 'PGRST204' ||
      message.includes('could not find the function') ||
      message.includes('does not exist')
    ) {
      return null;
    }
    throw error;
  }
  if (data == null) return null;
  if (typeof data === 'string') {
    try {
      return JSON.parse(data) as PortalExpert;
    } catch {
      return null;
    }
  }
  return data as PortalExpert;
}

export type PortalCaseHandlingSheet = {
  id?: string;
  name?: string;
  columns?: string[] | null;
  rtl?: boolean;
  cells?: Array<{ rowIndex: number; colIndex: number; value: string }>;
};

export type PortalCaseHandlingSheetsResult = {
  ok: boolean;
  sheets: PortalCaseHandlingSheet[];
  hiddenKeys: string[];
  error?: string;
};

function parseRpcJson<T>(data: unknown): T | null {
  if (data == null) return null;
  if (typeof data === 'string') {
    try {
      return JSON.parse(data) as T;
    } catch {
      return null;
    }
  }
  return data as T;
}

export async function portalGetCaseHandlingSheets(): Promise<PortalCaseHandlingSheetsResult> {
  const { data, error } = await supabase.rpc('portal_get_case_handling_sheets', {
    p_token: tokenOrThrow(),
  });
  if (error) {
    const code = String(error.code || '');
    const message = String(error.message || '').toLowerCase();
    if (
      code === '42883' ||
      code === 'PGRST202' ||
      message.includes('could not find the function') ||
      message.includes('does not exist')
    ) {
      return { ok: false, sheets: [], hiddenKeys: [], error: 'missing_rpc' };
    }
    throw error;
  }
  const parsed = parseRpcJson<PortalCaseHandlingSheetsResult & { hidden_keys?: string[] }>(data);
  if (!parsed || parsed.ok === false) {
    return {
      ok: false,
      sheets: parsed?.sheets || [],
      hiddenKeys: [],
      error: parsed?.error || 'unavailable',
    };
  }
  const sheets = Array.isArray(parsed.sheets) ? parsed.sheets : [];
  const hiddenKeys = Array.isArray(parsed.hidden_keys)
    ? parsed.hidden_keys.map((key) => String(key || '').trim()).filter(Boolean)
    : Array.isArray(parsed.hiddenKeys)
      ? parsed.hiddenKeys.map((key) => String(key || '').trim()).filter(Boolean)
      : [];
  return { ok: true, sheets, hiddenKeys };
}

export type PortalStaffHideApplicantResult = {
  ok: boolean;
  hidden?: boolean;
  applicant_key?: string;
  error?: string;
};

export async function portalStaffSetCaseHandlingApplicantHidden(args: {
  applicantKey: string;
  hidden: boolean;
}): Promise<PortalStaffHideApplicantResult> {
  const { data, error } = await supabase.rpc('portal_staff_set_case_handling_applicant_hidden', {
    p_token: tokenOrThrow(),
    p_applicant_key: args.applicantKey,
    p_hidden: args.hidden,
  });
  if (error) {
    if (
      error.code === '42883' ||
      error.code === 'PGRST202' ||
      String(error.message || '').includes('could not find the function')
    ) {
      return {
        ok: false,
        error: 'Run sql/2026-12-07_portal_case_handling_applicants.sql in the Supabase SQL editor.',
      };
    }
    return { ok: false, error: error.message };
  }
  const parsed = parseRpcJson<PortalStaffHideApplicantResult>(data);
  if (!parsed) return { ok: false, error: 'Save failed' };
  return parsed;
}

export async function portalGetAustrianDashboard(): Promise<PortalAustrianDashboard | null> {
  const { data, error } = await supabase.rpc('portal_get_austrian_dashboard', {
    p_token: tokenOrThrow(),
  });
  if (error) throw error;
  if (data == null) return null;
  if (typeof data === 'string') {
    try {
      return JSON.parse(data) as PortalAustrianDashboard;
    } catch {
      return null;
    }
  }
  return data as PortalAustrianDashboard;
}

/** True only when the browser has a signed-in CRM employee (not a client portal login). */
export async function portalStaffCanEdit(): Promise<boolean> {
  try {
    const { data, error } = await supabase.rpc('portal_staff_can_edit', {
      p_token: tokenOrThrow(),
    });
    if (error) return false;
    return data === true;
  } catch {
    return false;
  }
}

export type PortalStaffCitizenshipFieldsResult = {
  ok: boolean;
  error?: string;
  aktenzeichen?: string | null;
  applicant_count?: number;
};

export async function portalStaffUpdateCitizenshipFields(args: {
  aktenzeichen: string | null;
  applicantCount: number;
}): Promise<PortalStaffCitizenshipFieldsResult> {
  const { data, error } = await supabase.rpc('portal_staff_update_citizenship_fields', {
    p_token: tokenOrThrow(),
    p_aktenzeichen: args.aktenzeichen,
    p_applicant_count: args.applicantCount,
  });
  if (error) {
    if (
      error.code === '42883' ||
      error.code === 'PGRST202' ||
      String(error.message || '').includes('could not find the function')
    ) {
      return {
        ok: false,
        error: 'Run sql/2026-12-06_portal_staff_edit_citizenship_fields.sql in the Supabase SQL editor.',
      };
    }
    return { ok: false, error: error.message };
  }
  if (data == null) return { ok: false, error: 'Save failed' };
  if (typeof data === 'string') {
    try {
      return JSON.parse(data) as PortalStaffCitizenshipFieldsResult;
    } catch {
      return { ok: false, error: 'Save failed' };
    }
  }
  return data as PortalStaffCitizenshipFieldsResult;
}

export async function portalGetSubEfforts() {
  const { data, error } = await supabase.rpc('portal_get_sub_efforts', {
    p_token: tokenOrThrow(),
  });
  if (error) throw error;
  const payload = data as {
    rows?: Array<Record<string, unknown>>;
    sub_efforts?: Array<Record<string, unknown>>;
    category_id?: number | null;
    folders?: unknown;
  } | null;
  if (!payload) return null;
  const rawRows = payload.rows ?? payload.sub_efforts ?? [];
  return {
    rows: dedupePortalSubEffortRows(rawRows),
    category_id: payload.category_id ?? null,
    folders: normalizePortalSubEffortFolders(payload.folders),
  };
}

export type { PortalSubEffortRow, PortalSubEffortFolder } from './portalSubEfforts';

export async function portalGetFinances() {
  const { data, error } = await supabase.rpc('portal_get_finances', {
    p_token: tokenOrThrow(),
  });
  if (error) throw error;
  return data as {
    payments: PortalPaymentRow[];
    proformas: PortalProformaRow[];
    is_legacy: boolean;
  } | null;
}

export async function portalGetDocuments() {
  const { data, error } = await supabase.rpc('portal_get_documents', {
    p_token: tokenOrThrow(),
  });
  if (error) throw error;
  return data as {
    documents: PortalDocumentRow[];
    folders?: PortalDocumentFolder[];
    classifications: PortalDocumentClassification[];
    lead_number: string;
  } | null;
}

const PORTAL_TAX_INVOICE_BUCKET = 'payment-plan-tax-invoice-documents';

/** Signed links for tax invoice files that belong to this portal case. */
export async function portalGetTaxInvoiceDocumentUrls(
  storagePaths: string[],
): Promise<Record<string, string>> {
  const sessionToken = tokenOrThrow();
  const { data, error } = await supabase.functions.invoke('portal-documents', {
    body: {
      session_token: sessionToken,
      storage_paths: storagePaths,
      bucket: PORTAL_TAX_INVOICE_BUCKET,
    },
  });
  if (error) throw error;
  if (!data?.ok) throw new Error(data?.error || 'Failed to get tax invoice URLs');
  return (data.urls ?? {}) as Record<string, string>;
}

export async function portalGetDocumentSignedUrls(storagePaths: string[]): Promise<Record<string, string>> {
  const sessionToken = tokenOrThrow();
  const { data, error } = await supabase.functions.invoke('portal-documents', {
    body: { session_token: sessionToken, storage_paths: storagePaths },
  });
  if (error) throw error;
  if (!data?.ok) throw new Error(data?.error || 'Failed to get document URLs');
  return (data.urls ?? {}) as Record<string, string>;
}

export type PortalNeededDocument = {
  id: string;
  name: string;
  status: string;
};

/** Documents the office still needs from this client. Empty until the SQL function is installed. */
export async function portalGetClientNeededDocuments(): Promise<PortalNeededDocument[]> {
  const { data, error } = await supabase.rpc('portal_get_client_needed_documents', {
    p_token: tokenOrThrow(),
  });
  if (error) {
    // Missing RPC in a given env (404 / undefined_function) must not break the portal.
    const code = String(error.code || '');
    const message = String(error.message || '').toLowerCase();
    if (
      code === '42883' ||
      code === 'PGRST202' ||
      code === 'PGRST204' ||
      message.includes('could not find the function') ||
      message.includes('does not exist')
    ) {
      return [];
    }
    throw error;
  }
  if (!data || data.ok === false) return [];
  const rows = (data.documents || []) as Array<{ id?: string; name?: string; status?: string }>;
  return rows
    .map((row) => ({
      id: String(row.id ?? ''),
      name: String(row.name ?? '').trim(),
      status: String(row.status ?? ''),
    }))
    .filter((row) => row.id && row.name);
}

export async function portalGetLeadCaseDocumentTypes(): Promise<PortalLeadCaseDocumentType[]> {
  const { data, error } = await supabase.rpc('portal_get_lead_case_document_types', {
    p_token: tokenOrThrow(),
  });
  if (error) throw error;
  const types = (data as { types?: PortalLeadCaseDocumentType[] } | null)?.types ?? [];
  return types.map((t) => ({
    id: String(t.id),
    name: String(t.name ?? ''),
    sort_order: Number(t.sort_order ?? 0),
  }));
}

export async function portalPrepareDocumentUpload(
  fileName: string,
  mimeType?: string,
  fileSize?: number,
  contactId?: number,
  documentTypeId?: string,
) {
  const { data, error } = await supabase.rpc('portal_prepare_document_upload', {
    p_token: tokenOrThrow(),
    p_file_name: fileName,
    p_mime_type: mimeType ?? null,
    p_file_size: fileSize ?? null,
    p_contact_id: contactId ?? null,
    p_document_type_id: documentTypeId ?? null,
  });
  if (error) throw error;
  return data as {
    ok: boolean;
    error?: string;
    storage_path?: string;
    bucket?: string;
  };
}

export async function portalFinalizeDocumentUpload(storagePath: string) {
  const { data, error } = await supabase.rpc('portal_finalize_document_upload', {
    p_token: tokenOrThrow(),
    p_storage_path: storagePath,
  });
  if (error) throw error;
  return data as { ok: boolean; error?: string; document_id?: number };
}

export async function portalUploadDocument(
  file: File,
  opts?: { contactId?: number; documentTypeId?: string },
): Promise<{ documentId?: string }> {
  const prep = await portalPrepareDocumentUpload(
    file.name,
    file.type || undefined,
    file.size,
    opts?.contactId,
    opts?.documentTypeId,
  );
  if (!prep.ok || !prep.storage_path || !prep.bucket) {
    throw new Error(prep.error || 'Upload preparation failed');
  }

  const { error: uploadErr } = await supabase.storage
    .from(prep.bucket)
    .upload(prep.storage_path, file, {
      contentType: file.type?.trim() || undefined,
      upsert: false,
    });
  if (uploadErr) throw uploadErr;

  const fin = await portalFinalizeDocumentUpload(prep.storage_path);
  if (!fin.ok) {
    await supabase.storage.from(prep.bucket).remove([prep.storage_path]).catch(() => undefined);
    throw new Error(fin.error || 'Failed to register document');
  }

  const documentId = fin.document_id != null ? String(fin.document_id) : undefined;
  if (documentId) {
    void requestAutomaticCaseDocumentSummary(documentId);
  }

  return { documentId };
}

export async function portalUploadDocuments(
  files: File[],
  opts?: { contactId?: number; documentTypeId?: string },
): Promise<void> {
  for (const file of files) {
    await portalUploadDocument(file, opts);
  }
}

export async function portalGetContactProfileSignedUrls(storagePaths: string[]): Promise<Record<string, string>> {
  const sessionToken = tokenOrThrow();
  const { data, error } = await supabase.functions.invoke('portal-contact-profiles', {
    body: { session_token: sessionToken, storage_paths: storagePaths },
  });
  if (error) throw error;
  if (!data?.ok) throw new Error(data?.error || 'Failed to get profile URLs');
  return (data.urls ?? {}) as Record<string, string>;
}

export async function portalPrepareContactProfileUpload(
  contactId: number,
  fileName: string,
  mimeType?: string,
  fileSize?: number,
) {
  const { data, error } = await supabase.rpc('portal_prepare_contact_profile_upload', {
    p_token: tokenOrThrow(),
    p_contact_id: contactId,
    p_file_name: fileName,
    p_mime_type: mimeType ?? null,
    p_file_size: fileSize ?? null,
  });
  if (error) throw error;
  return data as {
    ok: boolean;
    error?: string;
    storage_path?: string;
    bucket?: string;
  };
}

export async function portalFinalizeContactProfileUpload(contactId: number, storagePath: string) {
  const { data, error } = await supabase.rpc('portal_finalize_contact_profile_upload', {
    p_token: tokenOrThrow(),
    p_contact_id: contactId,
    p_storage_path: storagePath,
  });
  if (error) throw error;
  return data as {
    ok: boolean;
    error?: string;
    contact_id?: number;
    portal_profile_image_path?: string;
  };
}

export async function portalUploadContactProfile(contactId: number, file: File) {
  const mimeType = inferImageMimeType(file);
  const prep = await portalPrepareContactProfileUpload(
    contactId,
    file.name,
    mimeType,
    file.size,
  );
  if (!prep.ok || !prep.storage_path || !prep.bucket) {
    throw new Error(prep.error || 'Upload preparation failed');
  }

  const sessionToken = tokenOrThrow();
  const fileBase64 = await fileToBase64(file);
  const { data: uploadData, error: uploadErr } = await supabase.functions.invoke('portal-contact-profiles', {
    body: {
      action: 'upload',
      session_token: sessionToken,
      contact_id: contactId,
      storage_path: prep.storage_path,
      content_type: mimeType,
      file_base64: fileBase64,
    },
  });

  if (uploadErr) {
    throw new Error(uploadErr.message || 'Upload failed');
  }
  if (!uploadData?.ok) {
    throw new Error(uploadData?.error || 'Upload failed');
  }

  const fin = await portalFinalizeContactProfileUpload(contactId, prep.storage_path);
  if (!fin.ok) throw new Error(fin.error || 'Failed to save profile photo');
  return fin;
}

export async function portalGetContacts() {
  const { data, error } = await supabase.rpc('portal_get_contacts', {
    p_token: tokenOrThrow(),
  });
  if (error) throw error;
  return data as {
    contacts: Array<{
      id: number;
      name: string;
      mobile: string | null;
      phone: string | null;
      email: string | null;
      address: string | null;
      id_passport: string | null;
      country_id: number | null;
      is_main: boolean;
      portal_profile_image_path: string | null;
    }>;
  } | null;
}

export type PortalContactPoaRow = {
  id: string;
  secure_token: string;
  status: 'pending' | 'sent' | 'viewed' | 'signed' | 'cancelled' | string;
  type_name: string | null;
  signed_at: string | null;
  created_at: string;
};

export async function portalGetContactPoas(contactId: number): Promise<PortalContactPoaRow[]> {
  const { data, error } = await supabase.rpc('portal_poa_list_for_contact', {
    p_token: tokenOrThrow(),
    p_contact_id: contactId,
  });
  if (error) throw error;
  if (!data || data.ok === false) {
    throw new Error((data && data.error) || 'Failed to load POAs');
  }
  return (data.poas || []) as PortalContactPoaRow[];
}

export type PortalNotificationType =
  | 'poa_new'
  | 'poa_signed'
  | 'contract_new'
  | 'contract_signed'
  | 'contact_new'
  | 'meeting_new'
  | 'document_new'
  | 'status_new'
  | 'status_updated'
  | string;

export type PortalNotificationRow = {
  id: string;
  type: PortalNotificationType;
  title: string;
  subtitle: string | null;
  ts: string;
  tab: 'summary' | 'stages' | 'finance' | 'documents' | 'contacts' | 'meetings' | string;
};

export async function portalGetNotifications(limit = 50): Promise<PortalNotificationRow[]> {
  const { data, error } = await supabase.rpc('portal_get_notifications', {
    p_token: tokenOrThrow(),
    p_limit: limit,
  });
  if (error) throw error;
  if (!data || data.ok === false) {
    throw new Error((data && data.error) || 'Failed to load notifications');
  }
  return (data.notifications || []) as PortalNotificationRow[];
}

export type PortalContactContractRow = {
  id: string;
  public_token: string;
  status: 'draft' | 'signed' | string;
  is_legacy: boolean;
  title: string | null;
  signed_at: string | null;
  created_at: string | null;
};

export async function portalGetContactContracts(
  contactId: number,
): Promise<PortalContactContractRow[]> {
  const { data, error } = await supabase.rpc('portal_contract_list_for_contact', {
    p_token: tokenOrThrow(),
    p_contact_id: contactId,
  });
  if (error) throw error;
  if (!data || data.ok === false) {
    throw new Error((data && data.error) || 'Failed to load contracts');
  }
  return (data.contracts || []) as PortalContactContractRow[];
}

export async function portalCreateContact(fields: Record<string, unknown>) {
  const { data, error } = await supabase.rpc('portal_create_contact', {
    p_token: tokenOrThrow(),
    p_fields: fields,
  });
  if (error) {
    if (error.code === '42883' || error.code === 'PGRST202') {
      throw new Error('Run sql/2026-11-23_portal_create_contact.sql to enable new contacts.');
    }
    throw error;
  }
  return data as { ok: boolean; error?: string; id?: number };
}

export async function portalUpdateContact(contactId: number, fields: Record<string, unknown>) {
  const { data, error } = await supabase.rpc('portal_update_contact', {
    p_token: tokenOrThrow(),
    p_contact_id: contactId,
    p_fields: fields,
  });
  if (error) throw error;
  return data as { ok: boolean; error?: string };
}

export type PortalMeetingRow = {
  id: number | string;
  meeting_date: string | null;
  meeting_time: string | null;
  meeting_location: string | null;
  is_physical_meeting?: boolean;
  meeting_address?: string | null;
  meeting_subject: string | null;
  join_url: string | null;
  status: string;
  created_at: string | null;
};

export type PortalMeetingRequestRow = {
  id: number;
  preferred_date: string;
  preferred_time_range: string | null;
  notes: string | null;
  status: 'pending' | 'confirmed' | 'cancelled' | string;
  created_at: string;
  updated_at: string;
};

export async function portalGetBookingAccess() {
  const { data, error } = await supabase.rpc('portal_get_booking_access', {
    p_token: tokenOrThrow(),
  });
  if (error) throw error;
  return data as { ok: boolean; error?: string; booking_token?: string } | null;
}

export async function portalGetMeetings() {
  const { data, error } = await supabase.rpc('portal_get_meetings', {
    p_token: tokenOrThrow(),
  });
  if (error) throw error;
  return data as {
    meetings: PortalMeetingRow[];
    requests: PortalMeetingRequestRow[];
  } | null;
}

export async function portalCreateMeetingRequest(payload: {
  preferred_date: string;
  preferred_time_range?: string;
  notes?: string;
}) {
  const { data, error } = await supabase.rpc('portal_create_meeting_request', {
    p_token: tokenOrThrow(),
    p_payload: payload,
  });
  if (error) throw error;
  return data as { ok: boolean; error?: string; id?: number };
}

export async function portalStaffGetStatus(
  leadId: string,
  leadType: string,
  leadNumber?: string | null,
) {
  const { portalStaffGetStatus: getStatus } = await import('./portalStaffApi');
  return getStatus(leadId, leadType, leadNumber);
}

export async function portalStaffSetPassword(
  leadId: string,
  leadType: string,
  options: {
    password?: string | null;
    enabled: boolean;
    leadNumber?: string | null;
  },
) {
  const { portalStaffSetPassword: setPassword } = await import('./portalStaffApi');
  return setPassword(leadId, leadType, options);
}

export function buildPortalUrl(leadRef: string): string {
  const ref = encodeURIComponent(leadRef);
  return `${window.location.origin}/portal/${ref}`;
}
