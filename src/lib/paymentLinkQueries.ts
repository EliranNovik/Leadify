import { supabase } from './supabase';
import { resolvePaymentPlanContact } from './resolvePaymentPlanContact';
import {
  buildPaymentLinkLeadRef,
  isLegacyLeadRef,
  parseLegacyLeadNumericId,
} from './paymentLinkLeadRef';
import { extractPelecardCodeFromText } from './pelecardErrors';
import { normalizeWizcloudIncomeAccountKey } from './wizcloudAccountTypes';

export type PaymentHistoryEntry = {
  id: string | number;
  created_at: string | null;
  amount: number | null;
  payment_method: string | null;
  status: string | null;
  error_message?: string | null;
  status_code?: string | null;
  currency?: string | null;
};

export type InsertPaymentLinkInput = {
  paymentPlanId: number;
  leadId: string | number;
  leadType?: string | null;
  isLegacyPaymentPlan?: boolean;
  /** Contact id from payment_plans.client_id / finances_paymentplanrow.client_id */
  planContactId?: number | null;
  secureToken: string;
  amount: number;
  vatAmount: number;
  totalAmount: number;
  currency: string;
  description: string;
  expiresAt: string;
  status?: string;
};

export async function readPlanIncomeAccountKey(
  paymentPlanId: number,
  isLegacyPaymentPlan: boolean,
): Promise<string> {
  if (!Number.isFinite(paymentPlanId)) return '';
  const table = isLegacyPaymentPlan ? 'finances_paymentplanrow' : 'payment_plans';
  const { data, error } = await supabase
    .from(table)
    .select('wizcloud_income_account_key')
    .eq('id', paymentPlanId)
    .maybeSingle();
  if (error) return '';
  return normalizeWizcloudIncomeAccountKey(data?.wizcloud_income_account_key, { allowDefault: false });
}

export async function snapshotIncomeAccountKeyOnPaymentLinks(options: {
  paymentPlanId: number;
  incomeAccountKey: string;
}): Promise<void> {
  const key = normalizeWizcloudIncomeAccountKey(options.incomeAccountKey, { allowDefault: false });
  if (!key || !Number.isFinite(options.paymentPlanId)) return;
  const { error } = await supabase
    .from('payment_links')
    .update({ wizcloud_income_account_key: key })
    .eq('payment_plan_id', options.paymentPlanId)
    .in('status', ['pending', 'processing', 'failed', 'cancelled', 'expired']);
  if (error && !/wizcloud_income_account_key/i.test(error.message || '')) {
    console.warn('[payment-link] snapshot income account:', error);
  }
}

/** Insert payment_links with required lead ref (client_id or legacy_id) + plan_contact_id from payment plan row. */
export async function insertPaymentLinkRecord(input: InsertPaymentLinkInput) {
  const leadRef = buildPaymentLinkLeadRef({
    leadId: input.leadId,
    leadType: input.leadType,
    isLegacyPaymentPlan: input.isLegacyPaymentPlan,
  });

  if (!leadRef.client_id && leadRef.legacy_id == null) {
    throw new Error('Payment link requires lead id (client_id or legacy_id)');
  }

  let planContactId =
    input.planContactId != null ? Number(input.planContactId) : null;
  if (planContactId == null || !Number.isFinite(planContactId)) {
    const table = input.isLegacyPaymentPlan ? 'finances_paymentplanrow' : 'payment_plans';
    const { data: planRow } = await supabase
      .from(table)
      .select('client_id')
      .eq('id', input.paymentPlanId)
      .maybeSingle();
    const fromPlan = planRow?.client_id != null ? Number(planRow.client_id) : NaN;
    if (Number.isFinite(fromPlan)) {
      planContactId = fromPlan;
    }
  }

  const row: Record<string, unknown> = {
    payment_plan_id: input.paymentPlanId,
    ...leadRef,
    secure_token: input.secureToken,
    amount: input.amount,
    vat_amount: input.vatAmount,
    total_amount: input.totalAmount,
    currency: input.currency || '₪',
    description: input.description,
    status: input.status ?? 'pending',
    expires_at: input.expiresAt,
  };

  if (planContactId != null && Number.isFinite(planContactId)) {
    row.plan_contact_id = planContactId;

    try {
      const billing = await resolvePaymentPlanContact({
        leadId: input.leadId,
        clientId: planContactId,
        clientNameFallback:
          input.description?.split(' - ')[1]?.split(' (#')[0]?.trim() || null,
      });
      if (billing.email?.trim()) {
        row.billing_contact_email = billing.email.trim();
      }
      if (billing.name?.trim()) {
        row.billing_contact_name = billing.name.trim();
      }
    } catch (err) {
      console.warn('[insertPaymentLinkRecord] billing contact snapshot failed:', err);
    }
  }

  const incomeAccountKey = await readPlanIncomeAccountKey(
    input.paymentPlanId,
    Boolean(input.isLegacyPaymentPlan),
  );
  if (incomeAccountKey) {
    row.wizcloud_income_account_key = incomeAccountKey;
  }

  const inserted = await supabase.from('payment_links').insert(row).select().single();
  if (inserted.error && /wizcloud_income_account_key/i.test(inserted.error.message || '')) {
    const { wizcloud_income_account_key: _income, ...rest } = row;
    return supabase.from('payment_links').insert(rest).select().single();
  }
  return inserted;
}

/** Paid payment plan ids from Pelecard links (by plan row ids + lead ref fallback). */
export async function loadPaidPaymentLinkPlanIds(options: {
  leadId: string | number;
  leadType?: string | null;
  paymentPlanIds?: Array<number | string>;
}): Promise<Set<number>> {
  const result = new Set<number>();
  const planIds = [
    ...new Set(
      (options.paymentPlanIds ?? [])
        .map((id) => Number(id))
        .filter((id) => Number.isFinite(id)),
    ),
  ];

  if (planIds.length) {
    const { data, error } = await supabase
      .from('payment_links')
      .select('payment_plan_id')
      .in('payment_plan_id', planIds)
      .eq('status', 'paid')
      .not('payment_plan_id', 'is', null);
    if (error) throw error;
    for (const row of data ?? []) {
      if (row.payment_plan_id != null) result.add(Number(row.payment_plan_id));
    }
  }

  const legacyId = parseLegacyLeadNumericId(options.leadId);
  let leadQuery = supabase
    .from('payment_links')
    .select('payment_plan_id')
    .eq('status', 'paid')
    .not('payment_plan_id', 'is', null);

  if (legacyId != null || isLegacyLeadRef(options.leadType, options.leadId)) {
    if (legacyId == null) return result;
    leadQuery = leadQuery.eq('legacy_id', legacyId);
  } else {
    leadQuery = leadQuery.eq('client_id', String(options.leadId));
  }

  const { data: leadRows, error: leadErr } = await leadQuery;
  if (leadErr) throw leadErr;
  for (const row of leadRows ?? []) {
    if (row.payment_plan_id != null) result.add(Number(row.payment_plan_id));
  }

  return result;
}

export type PaymentPlanTaxReceiptInfo = {
  secure_token: string | null;
  payper_invoice_link: string | null;
  payper_invoice_number: string | null;
  payper_invoice_status: string | null;
  payper_invoice_created_at: string | null;
  wizcloud_invoice_link: string | null;
  wizcloud_invoice_number: string | null;
  wizcloud_invoice_status: string | null;
};

/**
 * Identifies the payment row a tax receipt belongs to.
 *
 * The id on its own is not enough. A payment lives in `payment_plans` for a new lead and in
 * `finances_paymentplanrow` for a legacy one, and the two id spaces overlap, so one number can name
 * two different payments. `payment_links.is_legacy_payment_plan` says which table a receipt is for.
 *
 * Callers working within a single lead can keep using plain ids, since every payment under one lead
 * is the same kind. Anything pooling rows across leads must key on this.
 */
export function taxReceiptRowKey(isLegacy: boolean, paymentPlanId: number | string): string {
  return `${isLegacy ? 'legacy' : 'new'}:${Number(paymentPlanId)}`;
}

type TaxReceiptLinkRow = {
  secure_token?: string | null;
  payment_plan_id?: number | null;
  is_legacy_payment_plan?: boolean | null;
  payper_invoice_link?: string | null;
  payper_invoice_number?: string | null;
  payper_invoice_status?: string | null;
  payper_invoice_created_at?: string | null;
  wizcloud_invoice_link?: string | null;
  wizcloud_invoice_number?: string | null;
  wizcloud_invoice_status?: string | null;
  status?: string | null;
  paid_at?: string | null;
};

function taxReceiptHref(row: TaxReceiptLinkRow) {
  return (row.wizcloud_invoice_link || row.payper_invoice_link || '').trim();
}

function taxReceiptReady(row: TaxReceiptLinkRow) {
  return (
    row.wizcloud_invoice_status === 'success' ||
    row.payper_invoice_status === 'success' ||
    Boolean(taxReceiptHref(row))
  );
}

function toTaxReceiptInfo(row: TaxReceiptLinkRow): PaymentPlanTaxReceiptInfo {
  return {
    secure_token: row.secure_token ?? null,
    payper_invoice_link: row.payper_invoice_link ?? null,
    payper_invoice_number: row.payper_invoice_number ?? null,
    payper_invoice_status: row.payper_invoice_status ?? null,
    payper_invoice_created_at: row.payper_invoice_created_at ?? null,
    wizcloud_invoice_link: row.wizcloud_invoice_link ?? null,
    wizcloud_invoice_number: row.wizcloud_invoice_number ?? null,
    wizcloud_invoice_status: row.wizcloud_invoice_status ?? null,
  };
}

const TAX_RECEIPT_BASE_COLS =
  'secure_token, payment_plan_id, is_legacy_payment_plan, payper_invoice_link, payper_invoice_number, payper_invoice_status, payper_invoice_created_at, status, paid_at';
const TAX_RECEIPT_COLS = `${TAX_RECEIPT_BASE_COLS}, wizcloud_invoice_link, wizcloud_invoice_number, wizcloud_invoice_status`;

async function selectTaxReceiptRows(
  build: (cols: string) => PromiseLike<{ data: TaxReceiptLinkRow[] | null; error: { message?: string } | null }>,
) {
  let result = await build(TAX_RECEIPT_COLS);
  if (result.error && /wizcloud_invoice/i.test(result.error.message || '')) {
    result = await build(TAX_RECEIPT_BASE_COLS);
  }
  if (result.error) throw result.error;
  return result.data;
}

function pickPreferredTaxReceiptRow(
  current: TaxReceiptLinkRow | undefined,
  candidate: TaxReceiptLinkRow,
): TaxReceiptLinkRow {
  if (!current) return candidate;

  const currentSuccess = taxReceiptReady(current);
  const candidateSuccess = taxReceiptReady(candidate);
  if (candidateSuccess && !currentSuccess) return candidate;
  if (currentSuccess && !candidateSuccess) return current;

  const currentHasLink = Boolean(taxReceiptHref(current));
  const candidateHasLink = Boolean(taxReceiptHref(candidate));
  if (candidateHasLink && !currentHasLink) return candidate;
  if (currentHasLink && !candidateHasLink) return current;

  const currentPaid = current.paid_at ? new Date(current.paid_at).getTime() : 0;
  const candidatePaid = candidate.paid_at ? new Date(candidate.paid_at).getTime() : 0;
  return candidatePaid >= currentPaid ? candidate : current;
}

/** Latest Payper tax receipt per payment plan (from paid payment_links). */
export async function loadPaymentPlanTaxReceipts(options: {
  leadId: string | number;
  leadType?: string | null;
  paymentPlanIds?: Array<number | string>;
  /** When true and paymentPlanIds is non-empty, skip lead-scoped fallback query. */
  planIdsOnly?: boolean;
  /**
   * Restrict to receipts for one kind of payment row. Required when `paymentPlanIds` pools ids from
   * both tables, where an id alone can match the wrong payment — see `taxReceiptRowKey`.
   */
  isLegacy?: boolean;
}): Promise<Map<number, PaymentPlanTaxReceiptInfo>> {
  const result = new Map<number, PaymentPlanTaxReceiptInfo>();
  const planIds = [
    ...new Set(
      (options.paymentPlanIds ?? [])
        .map((id) => Number(id))
        .filter((id) => Number.isFinite(id)),
    ),
  ];

  const rowByPlanId = new Map<number, TaxReceiptLinkRow>();

  const ingestRows = (rows: TaxReceiptLinkRow[] | null | undefined) => {
    for (const row of rows ?? []) {
      const planId = row.payment_plan_id != null ? Number(row.payment_plan_id) : NaN;
      if (!Number.isFinite(planId)) continue;
      rowByPlanId.set(planId, pickPreferredTaxReceiptRow(rowByPlanId.get(planId), row));
    }
  };

  if (planIds.length) {
    const planRows = await selectTaxReceiptRows((cols) => {
      let planQuery = supabase
        .from('payment_links')
        .select(cols)
        .in('payment_plan_id', planIds)
        .eq('status', 'paid');
      if (options.isLegacy !== undefined) {
        planQuery = planQuery.eq('is_legacy_payment_plan', options.isLegacy);
      }
      return planQuery;
    });
    ingestRows(planRows);

    if (options.planIdsOnly) {
      for (const [planId, row] of rowByPlanId) {
        result.set(planId, toTaxReceiptInfo(row));
      }
      return result;
    }
  }

  const legacyId = parseLegacyLeadNumericId(options.leadId);

  if (legacyId != null || isLegacyLeadRef(options.leadType, options.leadId)) {
    if (legacyId == null) {
      for (const [planId, row] of rowByPlanId) {
        result.set(planId, toTaxReceiptInfo(row));
      }
      return result;
    }
  }

  const leadRows = await selectTaxReceiptRows((cols) => {
    let leadQuery = supabase
      .from('payment_links')
      .select(cols)
      .eq('status', 'paid')
      .not('payment_plan_id', 'is', null);
    if (legacyId != null || isLegacyLeadRef(options.leadType, options.leadId)) {
      leadQuery = leadQuery.eq('legacy_id', legacyId as number);
    } else {
      leadQuery = leadQuery.eq('client_id', String(options.leadId));
    }
    return leadQuery;
  });
  ingestRows(leadRows);

  for (const [planId, row] of rowByPlanId) {
    result.set(planId, toTaxReceiptInfo(row));
  }

  return result;
}

type PaymentLinkRow = {
  id: string | number;
  status?: string | null;
  paid_at?: string | null;
  total_amount?: number | null;
  payment_method?: string | null;
  created_at?: string | null;
  payment_plan_id?: number | null;
  plan_contact_id?: number | null;
  pelecard_status_code?: string | null;
  currency?: string | null;
};

/**
 * Payment history for one contact — uses payment_plan_id (primary) so links without
 * client_id still appear; optional plan_contact_id filter when column is populated.
 */
export async function fetchContactPaymentHistory(options: {
  paymentPlanIds: Array<number | string>;
  leadId: string | number;
  leadType?: string | null;
  planContactId?: number | null;
}): Promise<PaymentHistoryEntry[]> {
  const planIds = [
    ...new Set(
      options.paymentPlanIds.map((id) => Number(id)).filter((id) => Number.isFinite(id)),
    ),
  ];
  const contactId =
    options.planContactId != null ? Number(options.planContactId) : null;

  const linkMap = new Map<string | number, PaymentLinkRow>();

  const selectCols =
    'id, status, paid_at, total_amount, payment_method, created_at, payment_plan_id, plan_contact_id, pelecard_status_code, currency';

  if (planIds.length) {
    const { data, error } = await supabase
      .from('payment_links')
      .select(selectCols)
      .in('payment_plan_id', planIds);
    if (error) throw error;
    for (const row of (data ?? []) as PaymentLinkRow[]) {
      linkMap.set(row.id, row);
    }
  }

  if (contactId != null && Number.isFinite(contactId)) {
    const legacyId = parseLegacyLeadNumericId(options.leadId);
    let contactQuery = supabase.from('payment_links').select(selectCols).eq('plan_contact_id', contactId);
    if (legacyId != null || isLegacyLeadRef(options.leadType, options.leadId)) {
      if (legacyId != null) contactQuery = contactQuery.eq('legacy_id', legacyId);
    } else {
      contactQuery = contactQuery.eq('client_id', String(options.leadId));
    }
    const { data: contactLinks, error: contactErr } = await contactQuery;
    if (contactErr) throw contactErr;
    for (const row of (contactLinks ?? []) as PaymentLinkRow[]) {
      linkMap.set(row.id, row);
    }
  }

  const links = [...linkMap.values()];
  if (!links.length) return [];

  const linkIds = links.map((l) => l.id);
  const { data: transactions, error: txError } = await supabase
    .from('payment_transactions')
    .select('*')
    .in('payment_link_id', linkIds)
    .order('created_at', { ascending: false });
  if (txError) throw txError;

  const txLinkIds = new Set((transactions ?? []).map((t: { payment_link_id?: string | number }) => t.payment_link_id));
  const linkById = new Map(links.map((l) => [String(l.id), l]));

  const fromTransactions: PaymentHistoryEntry[] = (transactions ?? []).map((t: Record<string, unknown>) => {
    const link = linkById.get(String(t.payment_link_id ?? ''));
    const errorMessage =
      typeof t.error_message === 'string' && t.error_message.trim() ? t.error_message.trim() : null;
    const directCode = String(
      t.status_code || t.pelecard_status_code || t.error_code || '',
    ).trim();
    const fromMessage = extractPelecardCodeFromText(errorMessage);
    return {
      id: (t.id as string | number) ?? '',
      created_at: typeof t.created_at === 'string' ? t.created_at : null,
      amount: t.amount != null ? Number(t.amount) : null,
      payment_method: typeof t.payment_method === 'string' ? t.payment_method : null,
      status: typeof t.status === 'string' ? t.status : null,
      error_message: errorMessage,
      status_code: directCode || fromMessage || link?.pelecard_status_code || null,
      currency: link?.currency || '₪',
    };
  });

  const synthetic: PaymentHistoryEntry[] = links
    .filter((l) => {
      const status = (l.status || '').toLowerCase();
      return (status === 'paid' || status === 'processing') && !txLinkIds.has(l.id);
    })
    .map((l) => ({
      id: `link-${l.id}`,
      created_at: l.paid_at || l.created_at || null,
      amount: l.total_amount != null ? Number(l.total_amount) : null,
      payment_method: l.payment_method || 'pelecard',
      status: l.status || 'paid',
      error_message: null,
      status_code: l.pelecard_status_code || null,
      currency: l.currency || '₪',
    }));

  const merged: PaymentHistoryEntry[] = [...fromTransactions, ...synthetic];

  merged.sort((a, b) => {
    const aTs = a.created_at ? new Date(a.created_at).getTime() : 0;
    const bTs = b.created_at ? new Date(b.created_at).getTime() : 0;
    return bTs - aTs;
  });

  return merged;
}
