import {
  austrianPortalLeadKey,
  isAustrianPortalStageSlug,
  type AustrianPortalStageSlug,
} from './austrianPortalProgress';
import {
  germanPortalLeadKey,
  isGermanPortalStageSlug,
  type GermanPortalStageSlug,
} from './germanPortalProgress';
import { isAustrianCitizenshipLead, isGermanCitizenshipLead } from './handlingRoles';
import { supabase } from './supabase';

function formatRpcError(error: { message?: string; details?: string; hint?: string; code?: string }): string {
  const parts = [error.message, error.details, error.hint].filter(Boolean);
  if (parts.length) return parts.join(' — ');
  return 'Request failed';
}

function parseRpcJson<T>(data: unknown): T {
  if (data == null) return {} as T;
  if (typeof data === 'string') {
    try {
      return JSON.parse(data) as T;
    } catch {
      return {} as T;
    }
  }
  return data as T;
}

function normalizePortalLeadId(leadId: string): string {
  return String(leadId || '').replace(/^legacy_/, '').trim();
}

type StaffStatus = {
  enabled: boolean;
  has_password: boolean;
  password_plain?: string | null;
  lead_ref: string | null;
  updated_at?: string;
};

type StaffSaveResult = {
  ok: boolean;
  error?: string;
  enabled?: boolean;
  updated_at?: string;
};

const PORTAL_RPC_MIGRATION_HINT =
  'Run sql/client_portal_fix_auth.sql in the Supabase SQL editor, then try again.';

function buildStaffStatusRpcArgs(
  leadId: string,
  leadType: string,
  leadNumber?: string | null,
) {
  const id = normalizePortalLeadId(leadId);
  const num = (leadNumber || '').trim();
  return {
    p_lead_id: id,
    p_lead_type: leadType || 'auto',
    p_lead_number: num || id,
  };
}

function buildStaffSetPasswordRpcArgs(
  leadId: string,
  leadType: string,
  leadNumber: string | null | undefined,
  password: string | null,
  enabled: boolean,
) {
  return {
    ...buildStaffStatusRpcArgs(leadId, leadType, leadNumber),
    p_password: password,
    p_enabled: enabled,
  };
}

export async function portalStaffGetStatus(
  leadId: string,
  leadType: string,
  leadNumber?: string | null,
): Promise<StaffStatus> {
  const id = normalizePortalLeadId(leadId);
  const num = (leadNumber || '').trim();
  const fallbackRef = num || id;

  const { data, error } = await supabase.rpc(
    'portal_staff_get_status',
    buildStaffStatusRpcArgs(leadId, leadType, leadNumber),
  );

  if (error) {
    if (error.code === '42883' || error.code === 'PGRST202') {
      throw new Error(`${PORTAL_RPC_MIGRATION_HINT} (${formatRpcError(error)})`);
    }
    throw new Error(formatRpcError(error));
  }

  const status = parseRpcJson<StaffStatus>(data);
  return {
    enabled: status.enabled !== false,
    has_password: !!status.has_password,
    password_plain: status.password_plain?.trim() || null,
    lead_ref: status.lead_ref || fallbackRef,
    updated_at: status.updated_at,
  };
}

export async function portalStaffEnter(
  leadId: string,
  leadType: string,
  leadNumber?: string | null,
): Promise<{ session_token: string; lead_ref: string }> {
  const { data, error } = await supabase.rpc(
    'portal_staff_enter',
    buildStaffStatusRpcArgs(leadId, leadType, leadNumber),
  );

  if (error) {
    if (error.code === '42883' || error.code === 'PGRST202') {
      throw new Error(
        `Run sql/2026-11-23_portal_staff_enter.sql in the Supabase SQL editor, then try again. (${formatRpcError(error)})`,
      );
    }
    throw new Error(formatRpcError(error));
  }

  const result = parseRpcJson<{ ok?: boolean; error?: string; session_token?: string; lead_ref?: string }>(data);
  if (result.ok === false || !result.session_token) {
    throw new Error(result.error || 'Could not open the client portal');
  }
  return {
    session_token: result.session_token,
    lead_ref: result.lead_ref || (leadNumber || '').trim() || normalizePortalLeadId(leadId),
  };
}

export async function portalStaffSetPassword(
  leadId: string,
  leadType: string,
  options: {
    password?: string | null;
    enabled: boolean;
    leadNumber?: string | null;
  },
): Promise<StaffSaveResult> {
  const password = options.password?.trim() || null;

  const { data, error } = await supabase.rpc(
    'portal_staff_set_password',
    buildStaffSetPasswordRpcArgs(leadId, leadType, options.leadNumber, password, options.enabled),
  );

  if (error) {
    if (error.code === '42883' || error.code === 'PGRST202') {
      throw new Error(`${PORTAL_RPC_MIGRATION_HINT} (${formatRpcError(error)})`);
    }
    throw new Error(formatRpcError(error));
  }

  const result = parseRpcJson<StaffSaveResult>(data);
  if (result.ok === false) {
    throw new Error(result.error || 'Failed to save portal settings');
  }
  return result;
}

export type StaffGermanProgress = {
  isGerman: boolean;
  leadKey: string | null;
  currentStageSlug: GermanPortalStageSlug;
  criminalRecordApplicable: boolean;
};

const GERMAN_CATEGORY_SELECT =
  'category, category_id, misc_category(name, misc_maincategory(name))';

async function loadLeadCategoryRow(rpcLeadId: string, isLegacy: boolean) {
  if (isLegacy) {
    const numericId = Number(rpcLeadId);
    const { data, error } = await supabase
      .from('leads_lead')
      .select(GERMAN_CATEGORY_SELECT)
      .eq('id', Number.isFinite(numericId) ? numericId : rpcLeadId)
      .maybeSingle();
    if (error) throw error;
    return data;
  }
  const { data, error } = await supabase
    .from('leads')
    .select(GERMAN_CATEGORY_SELECT)
    .eq('id', rpcLeadId)
    .maybeSingle();
  if (error) throw error;
  return data;
}

export async function portalStaffLoadGermanProgress(args: {
  leadId: string;
  leadType?: string | null;
  lead?: unknown;
}): Promise<StaffGermanProgress> {
  const isLegacy = args.leadType === 'legacy' || String(args.leadId).startsWith('legacy_');
  const rpcLeadId = normalizePortalLeadId(args.leadId);
  const leadKey = germanPortalLeadKey({
    isLegacy,
    newLeadId: isLegacy ? null : rpcLeadId,
    legacyLeadId: isLegacy ? rpcLeadId : null,
  });

  let german = isGermanCitizenshipLead(args.lead);
  if (!german) {
    try {
      const row = await loadLeadCategoryRow(rpcLeadId, isLegacy);
      german = isGermanCitizenshipLead(row);
    } catch {
      german = false;
    }
  }

  if (!german || !leadKey) {
    return {
      isGerman: false,
      leadKey,
      currentStageSlug: 'file_preparation',
      criminalRecordApplicable: false,
    };
  }

  const { data, error } = await supabase
    .from('portal_lead_german_progress')
    .select('current_stage_slug, criminal_record_applicable')
    .eq('lead_key', leadKey)
    .maybeSingle();

  if (error && error.code !== 'PGRST116' && error.code !== '42P01') {
    throw new Error(formatRpcError(error));
  }

  const slug = isGermanPortalStageSlug(data?.current_stage_slug)
    ? data.current_stage_slug
    : 'file_preparation';

  return {
    isGerman: true,
    leadKey,
    currentStageSlug: slug,
    criminalRecordApplicable: Boolean(data?.criminal_record_applicable),
  };
}

export async function portalStaffSaveGermanProgress(args: {
  leadId: string;
  leadType?: string | null;
  currentStageSlug: GermanPortalStageSlug;
  criminalRecordApplicable: boolean;
  updatedBy?: string | null;
}): Promise<void> {
  const isLegacy = args.leadType === 'legacy' || String(args.leadId).startsWith('legacy_');
  const rpcLeadId = normalizePortalLeadId(args.leadId);
  const leadKey = germanPortalLeadKey({
    isLegacy,
    newLeadId: isLegacy ? null : rpcLeadId,
    legacyLeadId: isLegacy ? rpcLeadId : null,
  });
  if (!leadKey) throw new Error('Missing lead key');

  const payload: Record<string, unknown> = {
    lead_key: leadKey,
    new_lead_id: isLegacy ? null : rpcLeadId,
    legacy_lead_id: isLegacy ? Number(rpcLeadId) : null,
    current_stage_slug: args.currentStageSlug,
    criminal_record_applicable: args.criminalRecordApplicable,
    updated_by: args.updatedBy?.trim() || null,
  };

  const { error } = await supabase.from('portal_lead_german_progress').upsert(payload, {
    onConflict: 'lead_key',
  });
  if (error) throw new Error(formatRpcError(error));
}

export type StaffAustrianProgress = {
  isAustrian: boolean;
  leadKey: string | null;
  currentStageSlug: AustrianPortalStageSlug;
  criminalRecordApplicable: boolean;
};

export async function portalStaffLoadAustrianProgress(args: {
  leadId: string;
  leadType?: string | null;
  lead?: unknown;
}): Promise<StaffAustrianProgress> {
  const isLegacy = args.leadType === 'legacy' || String(args.leadId).startsWith('legacy_');
  const rpcLeadId = normalizePortalLeadId(args.leadId);
  const leadKey = austrianPortalLeadKey({
    isLegacy,
    newLeadId: isLegacy ? null : rpcLeadId,
    legacyLeadId: isLegacy ? rpcLeadId : null,
  });

  let austrian = isAustrianCitizenshipLead(args.lead);
  if (!austrian) {
    try {
      const row = await loadLeadCategoryRow(rpcLeadId, isLegacy);
      austrian = isAustrianCitizenshipLead(row);
    } catch {
      austrian = false;
    }
  }

  if (!austrian || !leadKey) {
    return {
      isAustrian: false,
      leadKey,
      currentStageSlug: 'file_preparation',
      criminalRecordApplicable: false,
    };
  }

  const { data, error } = await supabase
    .from('portal_lead_austrian_progress')
    .select('current_stage_slug, criminal_record_applicable')
    .eq('lead_key', leadKey)
    .maybeSingle();

  if (error && error.code !== 'PGRST116' && error.code !== '42P01') {
    throw new Error(formatRpcError(error));
  }

  const slug = isAustrianPortalStageSlug(data?.current_stage_slug)
    ? data.current_stage_slug
    : 'file_preparation';

  return {
    isAustrian: true,
    leadKey,
    currentStageSlug: slug,
    criminalRecordApplicable: Boolean(data?.criminal_record_applicable),
  };
}

export async function portalStaffSaveAustrianProgress(args: {
  leadId: string;
  leadType?: string | null;
  currentStageSlug: AustrianPortalStageSlug;
  criminalRecordApplicable: boolean;
  updatedBy?: string | null;
}): Promise<void> {
  const isLegacy = args.leadType === 'legacy' || String(args.leadId).startsWith('legacy_');
  const rpcLeadId = normalizePortalLeadId(args.leadId);
  const leadKey = austrianPortalLeadKey({
    isLegacy,
    newLeadId: isLegacy ? null : rpcLeadId,
    legacyLeadId: isLegacy ? rpcLeadId : null,
  });
  if (!leadKey) throw new Error('Missing lead key');

  const payload: Record<string, unknown> = {
    lead_key: leadKey,
    new_lead_id: isLegacy ? null : rpcLeadId,
    legacy_lead_id: isLegacy ? Number(rpcLeadId) : null,
    current_stage_slug: args.currentStageSlug,
    criminal_record_applicable: args.criminalRecordApplicable,
    updated_by: args.updatedBy?.trim() || null,
  };

  const { error } = await supabase.from('portal_lead_austrian_progress').upsert(payload, {
    onConflict: 'lead_key',
  });
  if (error) throw new Error(formatRpcError(error));
}
