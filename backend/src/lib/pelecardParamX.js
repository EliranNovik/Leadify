/**
 * Pelecard ParamX is free text capped at ~19 characters (AdditionalDetailsParamX /
 * “more information” in the merchant UI).
 *
 * Installment-unique value (preferred):
 *   `{leadNumber}-n{payment_plan_id}`  — new payment_plans row
 *   `{leadNumber}-l{payment_plan_id}`  — legacy finances_paymentplanrow
 * Lead is truncated if needed; the `-n`/`-l` + plan id is never truncated so siblings
 * with the same amount cannot share a Pelecard reference.
 *
 * Legacy shared value (older sessions only):
 *   `{leadNumber}-{plan_contact_id}` — same for every installment on a contact.
 * Callbacks still parse this, but reconciliation must not guess among siblings.
 *
 * Fallback: short random code when plan id is missing.
 */

const PELECARD_PARAM_X_MAX = 19;

function clipParamX(raw) {
  const value = String(raw || '').trim();
  if (!value) return null;
  return value.slice(0, PELECARD_PARAM_X_MAX);
}

/** Same rules as payment_links insert / ensurePaymentLinkPlanContact. */
function isLegacyPaymentLink(payment) {
  return (
    payment?.legacy_id != null ||
    payment?.is_legacy_payment_plan === true ||
    String(payment?.client_id || '').startsWith('legacy_')
  );
}

/** Sanitize lead_number for ParamX (no spaces; sublead `/` → `.`). */
function sanitizeLeadNumberForParamX(leadNumber) {
  return String(leadNumber || '')
    .trim()
    .replace(/\s+/g, '')
    .replace(/\//g, '.');
}

function parseLegacyNumericId(raw) {
  if (raw == null || raw === '') return null;
  const digits = String(raw).trim().replace(/^legacy_/, '');
  if (!/^\d+$/.test(digits)) return null;
  const n = parseInt(digits, 10);
  return Number.isFinite(n) ? n : null;
}

function paymentPlanIdForParamX(payment) {
  if (payment?.payment_plan_id == null || String(payment.payment_plan_id).trim() === '') {
    return null;
  }
  const digits = String(payment.payment_plan_id).trim();
  if (!/^\d+$/.test(digits)) return null;
  return digits;
}

/**
 * Sync lead number for ParamX from columns already on the payment_links row / joins.
 * Does not invent values from UUIDs.
 */
function resolveLeadNumberForParamX(payment) {
  if (!payment) return null;

  if (isLegacyPaymentLink(payment)) {
    // Legacy: payment_links.legacy_id = leads_lead.id (the CRM lead number)
    const fromLegacyCol = parseLegacyNumericId(payment.legacy_id);
    if (fromLegacyCol != null) return sanitizeLeadNumberForParamX(fromLegacyCol);

    const fromClient = parseLegacyNumericId(payment.client_id);
    if (fromClient != null) return sanitizeLeadNumberForParamX(fromClient);

    // enrichPaymentRow sets leads.lead_number = String(leads_lead.id)
    if (payment.leads?.lead_number != null && String(payment.leads.lead_number).trim() !== '') {
      const n = parseLegacyNumericId(payment.leads.lead_number);
      if (n != null) return sanitizeLeadNumberForParamX(n);
      return sanitizeLeadNumberForParamX(payment.leads.lead_number);
    }
    return null;
  }

  // New lead: leads.lead_number from leads table (joined on payment_links.client_id)
  const fromJoin = payment.leads?.lead_number;
  if (fromJoin != null && String(fromJoin).trim() !== '') {
    return sanitizeLeadNumberForParamX(fromJoin);
  }
  if (payment.lead_number != null && String(payment.lead_number).trim() !== '') {
    return sanitizeLeadNumberForParamX(payment.lead_number);
  }
  return null;
}

/**
 * When sync resolution fails, load the correct lead number from DB.
 * - New: SELECT lead_number FROM leads WHERE id = payment_links.client_id
 * - Legacy: payment_links.legacy_id / leads_lead.id
 */
async function ensureLeadNumberForParamX(payment, supabase) {
  if (!payment || !supabase) return payment;
  if (resolveLeadNumberForParamX(payment)) return payment;

  if (isLegacyPaymentLink(payment)) {
    const legacyId =
      parseLegacyNumericId(payment.legacy_id) ?? parseLegacyNumericId(payment.client_id);
    if (legacyId == null) return payment;

    const { data, error } = await supabase
      .from('leads_lead')
      .select('id')
      .eq('id', legacyId)
      .maybeSingle();
    if (error) {
      console.warn('[Pelecard] legacy lead lookup for ParamX failed:', error.message || error);
    }
    const id = data?.id != null ? Number(data.id) : legacyId;
    const leadNumber = String(id);
    return {
      ...payment,
      legacy_id: id,
      lead_number: leadNumber,
      leads: { ...(payment.leads || {}), lead_number: leadNumber },
    };
  }

  const clientId = payment.client_id;
  if (!clientId || String(clientId).startsWith('legacy_')) return payment;

  const { data, error } = await supabase
    .from('leads')
    .select('lead_number')
    .eq('id', clientId)
    .maybeSingle();
  if (error) {
    console.warn('[Pelecard] new lead lookup for ParamX failed:', error.message || error);
    return payment;
  }
  const leadNumber = data?.lead_number != null ? String(data.lead_number).trim() : '';
  if (!leadNumber) return payment;

  return {
    ...payment,
    lead_number: leadNumber,
    leads: { ...(payment.leads || {}), lead_number: leadNumber },
  };
}

/**
 * Unique ParamX for one installment: lead (when it fits) + n/l + payment_plan_id.
 * Returns null when payment_plan_id is missing.
 */
function buildLeadPlanInstallmentParamX(payment) {
  const planId = paymentPlanIdForParamX(payment);
  if (!planId) return null;

  const kind = isLegacyPaymentLink(payment) ? 'l' : 'n';
  const suffix = `-${kind}${planId}`;
  if (suffix.length > PELECARD_PARAM_X_MAX) {
    // Plan id alone still uniquely identifies the installment within new vs legacy.
    return clipParamX(`${kind}${planId}`);
  }

  const lead = resolveLeadNumberForParamX(payment);
  if (!lead) return clipParamX(`${kind}${planId}`);

  const maxLead = PELECARD_PARAM_X_MAX - suffix.length;
  if (maxLead < 1) return clipParamX(`${kind}${planId}`);
  return clipParamX(`${lead.slice(0, maxLead)}${suffix}`);
}

/**
 * Older shared format: leadNumber-planContactId (same for every installment on a contact).
 * Kept for parsing historical Pelecard callbacks only — do not use for new sessions.
 */
function buildLeadContactParamX(payment) {
  const contactId = payment?.plan_contact_id;
  if (contactId == null || String(contactId).trim() === '') return null;

  const lead = resolveLeadNumberForParamX(payment);
  if (!lead) return null;

  const contactPart = String(contactId).trim();
  if (!/^\d+$/.test(contactPart)) return null;

  const sep = '-';
  const maxLead = PELECARD_PARAM_X_MAX - contactPart.length - sep.length;
  if (maxLead < 1) return clipParamX(contactPart);

  const leadPart = lead.slice(0, maxLead);
  return clipParamX(`${leadPart}${sep}${contactPart}`);
}

/** @deprecated Use buildLeadPlanInstallmentParamX */
function buildLeadPlanParamX(payment) {
  return buildLeadPlanInstallmentParamX(payment);
}

/**
 * Parse installment-unique ParamX: `{lead}-n{planId}` / `{lead}-l{planId}` / `n{planId}` / `l{planId}`.
 */
function parseLeadPlanInstallmentParamX(raw) {
  const value = clipParamX(raw);
  if (!value) return null;

  const withLead = value.match(/^(.*)-(n|l)(\d+)$/i);
  if (withLead) {
    const leadNumber = String(withLead[1] || '').trim();
    const kind = String(withLead[2] || '').toLowerCase();
    const paymentPlanId = Number(withLead[3]);
    if (!Number.isFinite(paymentPlanId)) return null;
    return {
      leadNumber: leadNumber || null,
      paymentPlanId,
      isLegacyPaymentPlan: kind === 'l',
    };
  }

  const bare = value.match(/^(n|l)(\d+)$/i);
  if (bare) {
    const kind = String(bare[1] || '').toLowerCase();
    const paymentPlanId = Number(bare[2]);
    if (!Number.isFinite(paymentPlanId)) return null;
    return {
      leadNumber: null,
      paymentPlanId,
      isLegacyPaymentPlan: kind === 'l',
    };
  }

  return null;
}

/**
 * Parse older `{lead}-{planContactId}` ParamX. Contact id is the trailing numeric segment.
 * Must run only after installment-unique parse fails (that format also ends in digits).
 */
function parseLeadContactParamX(raw) {
  if (parseLeadPlanInstallmentParamX(raw)) return null;
  const value = clipParamX(raw);
  if (!value) return null;
  const match = value.match(/^(.*)-(\d+)$/);
  if (!match) return null;
  const leadNumber = String(match[1] || '').trim();
  const planContactId = Number(match[2]);
  if (!leadNumber || !Number.isFinite(planContactId)) return null;
  return { leadNumber, planContactId };
}

/** @deprecated Use parseLeadContactParamX / parseLeadPlanInstallmentParamX */
function parseLeadPlanParamX(raw) {
  const installment = parseLeadPlanInstallmentParamX(raw);
  if (installment) {
    return {
      leadNumber: installment.leadNumber,
      paymentPlanId: installment.paymentPlanId,
      planContactId: null,
      isLegacyPaymentPlan: installment.isLegacyPaymentPlan,
    };
  }
  const parsed = parseLeadContactParamX(raw);
  if (!parsed) return null;
  return {
    leadNumber: parsed.leadNumber,
    paymentPlanId: parsed.planContactId,
    planContactId: parsed.planContactId,
  };
}

function generatePelecardParamX() {
  // Legacy fallback e.g. pms4wo4vs0lv64k — always ≤ 19 chars
  const stamp = Date.now().toString(36);
  const rand = Math.random().toString(36).slice(2, 8);
  return clipParamX(`p${stamp}${rand}`);
}

function readStoredParamX(payment) {
  const raw = payment?.pelecard_raw_response;
  if (!raw || typeof raw !== 'object') return null;
  return clipParamX(raw.paramX || raw.initParamX || null);
}

/**
 * Prefer installment-unique lead+plan id. Never send a long secure_token
 * (Pelecard truncates ~19 and used to show clipped `payment_176…` values).
 */
function resolvePelecardParamX(payment, secureToken) {
  const fromInstallment = buildLeadPlanInstallmentParamX(payment);
  if (fromInstallment) return fromInstallment;

  // Only if payment_plan_id is missing — last resort shared contact format / stored / random.
  const fromLeadContact = buildLeadContactParamX(payment);
  if (fromLeadContact) return fromLeadContact;

  const stored = readStoredParamX(payment);
  if (stored) return stored;

  const token = String(secureToken || payment?.secure_token || '').trim();
  if (token && token.length <= PELECARD_PARAM_X_MAX) return token;

  return generatePelecardParamX();
}

function withParamXInRaw(payment, paramX) {
  const previous =
    payment?.pelecard_raw_response && typeof payment.pelecard_raw_response === 'object'
      ? payment.pelecard_raw_response
      : {};
  return {
    ...previous,
    paramX,
    initParamX: paramX,
  };
}

module.exports = {
  PELECARD_PARAM_X_MAX,
  clipParamX,
  isLegacyPaymentLink,
  sanitizeLeadNumberForParamX,
  resolveLeadNumberForParamX,
  ensureLeadNumberForParamX,
  buildLeadPlanInstallmentParamX,
  buildLeadContactParamX,
  buildLeadPlanParamX,
  parseLeadPlanInstallmentParamX,
  parseLeadContactParamX,
  parseLeadPlanParamX,
  generatePelecardParamX,
  readStoredParamX,
  resolvePelecardParamX,
  withParamXInRaw,
};
