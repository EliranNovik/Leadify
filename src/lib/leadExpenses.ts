import { supabase } from './supabase';
import { convertToNIS, ensureBoiRatesReady } from './boiCurrencyConversion';
import type { LeadFeeIdentity } from './leadSubcontractorFees';
import { resolveLeadFeeIdentity } from './leadSubcontractorFees';
import { currencyFieldsForPaymentSave } from './paymentPlanCurrency';
import { calculatePaymentPlanVatAmount } from './paymentPlanVat';
import { isExpenseNoVatPayment } from './proformaVat';

export { resolveLeadFeeIdentity };
export type { LeadFeeIdentity };

/** Finances payment_order / display label for expense rows (order 99). */
export const LEAD_EXPENSE_PAYMENT_ORDER = 'Expense' as const;

export type LeadExpensePaidBy = 'firm' | 'client';

export type LeadExpenseTypeRow = {
  id: string;
  code: string;
  label: string;
  sort_order: number;
  is_active: boolean;
};

export type LeadExpenseRow = {
  id: number;
  created_at: string;
  updated_at: string;
  lead_type: 'new' | 'legacy' | null;
  new_lead_id: string | null;
  legacy_lead_id: number | null;
  lead_number: string | null;
  expense_type_id: string;
  amount: number;
  currency_id: number | null;
  expense_date: string | null;
  notes: string | null;
  include_vat: boolean;
  paid_by: LeadExpensePaidBy;
  is_reimbursable: boolean;
  is_reimbursed: boolean;
  contact_id: number | null;
  payment_plan_id: number | null;
  legacy_payment_plan_row_id: number | null;
  paid: boolean;
  created_by: string | null;
  created_by_display_name?: string | null;
  lead_expense_types?: { id: string; code: string; label: string } | null;
  accounting_currencies?: { id: number; name: string; iso_code: string | null } | null;
  leads_contact?: { id: number; name: string | null } | null;
};

export type LeadExpenseContactOption = {
  id: number;
  name: string;
  isMain?: boolean;
};

export type SplitLeadExpenseTarget = {
  identity: LeadFeeIdentity;
  contactId: number;
};

const EXPENSE_SELECT = `
  id,
  created_at,
  updated_at,
  lead_type,
  new_lead_id,
  legacy_lead_id,
  lead_number,
  expense_type_id,
  amount,
  currency_id,
  expense_date,
  notes,
  include_vat,
  paid_by,
  is_reimbursable,
  is_reimbursed,
  contact_id,
  payment_plan_id,
  legacy_payment_plan_row_id,
  created_by,
  lead_expense_types:expense_type_id ( id, code, label ),
  accounting_currencies:currency_id ( id, name, iso_code ),
  leads_contact:contact_id ( id, name )
`;

function normalizeExpenseRow(row: any): LeadExpenseRow {
  const typeJoin = Array.isArray(row.lead_expense_types)
    ? row.lead_expense_types[0]
    : row.lead_expense_types;
  const currencyJoin = Array.isArray(row.accounting_currencies)
    ? row.accounting_currencies[0]
    : row.accounting_currencies;
  const contactJoin = Array.isArray(row.leads_contact)
    ? row.leads_contact[0]
    : row.leads_contact;
  const paidBy = row.paid_by === 'firm' ? 'firm' : 'client';

  return {
    id: Number(row.id),
    created_at: String(row.created_at),
    updated_at: String(row.updated_at),
    lead_type: row.lead_type === 'legacy' ? 'legacy' : row.lead_type === 'new' ? 'new' : null,
    new_lead_id: row.new_lead_id != null ? String(row.new_lead_id) : null,
    legacy_lead_id: row.legacy_lead_id != null ? Number(row.legacy_lead_id) : null,
    lead_number: row.lead_number != null ? String(row.lead_number) : null,
    expense_type_id: String(row.expense_type_id),
    amount: Number(row.amount) || 0,
    currency_id: row.currency_id != null ? Number(row.currency_id) : null,
    expense_date: row.expense_date != null ? String(row.expense_date).slice(0, 10) : null,
    notes: row.notes != null ? String(row.notes) : null,
    include_vat: Boolean(row.include_vat),
    paid_by: paidBy,
    is_reimbursable: Boolean(row.is_reimbursable),
    is_reimbursed: Boolean(row.is_reimbursed),
    contact_id: row.contact_id != null ? Number(row.contact_id) : null,
    payment_plan_id: row.payment_plan_id != null ? Number(row.payment_plan_id) : null,
    legacy_payment_plan_row_id:
      row.legacy_payment_plan_row_id != null ? Number(row.legacy_payment_plan_row_id) : null,
    paid: Boolean(row.paid),
    created_by: row.created_by != null ? String(row.created_by) : null,
    created_by_display_name: row.created_by_display_name != null ? String(row.created_by_display_name) : null,
    lead_expense_types: typeJoin
      ? {
          id: String(typeJoin.id),
          code: String(typeJoin.code ?? ''),
          label: String(typeJoin.label ?? ''),
        }
      : null,
    accounting_currencies: currencyJoin
      ? {
          id: Number(currencyJoin.id),
          name: String(currencyJoin.name ?? ''),
          iso_code: currencyJoin.iso_code ?? null,
        }
      : null,
    leads_contact: contactJoin
      ? {
          id: Number(contactJoin.id),
          name: contactJoin.name != null ? String(contactJoin.name) : null,
        }
      : null,
  };
}

function normalizePaidFlags(input: {
  paidBy: LeadExpensePaidBy;
  isReimbursable: boolean;
  isReimbursed: boolean;
}): { paid_by: LeadExpensePaidBy; is_reimbursable: boolean; is_reimbursed: boolean } {
  const isReimbursable = Boolean(input.isReimbursable);
  const isReimbursed = Boolean(input.isReimbursed) && isReimbursable;
  return {
    paid_by: input.paidBy === 'firm' ? 'firm' : 'client',
    is_reimbursable: isReimbursable,
    is_reimbursed: isReimbursed,
  };
}

function buildFinanceNotes(params: {
  typeLabel?: string | null;
  notes?: string | null;
}): string {
  const parts: string[] = [];
  if (params.typeLabel?.trim()) parts.push(params.typeLabel.trim());
  if (params.notes?.trim()) parts.push(params.notes.trim());
  return parts.join('\n');
}

function resolveExpenseVatAmount(params: {
  amount: number;
  includeVat: boolean;
  expenseDate?: string | null;
}): number {
  return calculatePaymentPlanVatAmount(
    params.amount,
    Boolean(params.includeVat),
    params.expenseDate || null,
  );
}

export function leadExpenseVatAmount(row: {
  amount?: number | string | null;
  include_vat?: boolean | null;
  expense_date?: string | null;
}): number {
  return resolveExpenseVatAmount({
    amount: Number(row.amount) || 0,
    includeVat: Boolean(row.include_vat),
    expenseDate: row.expense_date,
  });
}

export function leadExpenseGrossAmount(row: {
  amount?: number | string | null;
  include_vat?: boolean | null;
  expense_date?: string | null;
}): number {
  const amount = Number(row.amount) || 0;
  return Math.round((amount + leadExpenseVatAmount(row)) * 100) / 100;
}

export function dispatchPaymentPlanChanged(leadId: string | number | null | undefined) {
  if (typeof window === 'undefined' || leadId == null) return;
  window.dispatchEvent(
    new CustomEvent('paymentPlan:changed', { detail: { leadId: String(leadId) } }),
  );
}

async function resolveCreatedByDisplayName(): Promise<string> {
  try {
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user?.email) return 'System User';
    const { data } = await supabase
      .from('users')
      .select('full_name, first_name, last_name, email')
      .eq('email', user.email)
      .maybeSingle();
    if (!data) return user.email;
    const full = String((data as any).full_name || '').trim();
    if (full) return full;
    const first = String((data as any).first_name || '').trim();
    const last = String((data as any).last_name || '').trim();
    return [first, last].filter(Boolean).join(' ') || user.email;
  } catch {
    return 'System User';
  }
}

async function resolveContactName(contactId: number): Promise<string> {
  const { data, error } = await supabase
    .from('leads_contact')
    .select('id, name')
    .eq('id', contactId)
    .maybeSingle();
  if (error) throw error;
  const name = String(data?.name || '').trim();
  return name || `Contact #${contactId}`;
}

async function resolveExpenseTypeLabel(expenseTypeId: string): Promise<string> {
  const { data, error } = await supabase
    .from('lead_expense_types')
    .select('label')
    .eq('id', expenseTypeId)
    .maybeSingle();
  if (error) throw error;
  return String(data?.label || '').trim() || 'Expense';
}

async function createFinanceExpenseRow(input: {
  identity: LeadFeeIdentity;
  contactId: number;
  contactName: string;
  amount: number;
  currencyId: number | null;
  /** ISO code, name, or symbol the user picked. Kept beside the id so refresh does not fall back to ₪. */
  currency?: string | null;
  expenseDate?: string | null;
  includeVat: boolean;
  paidBy: LeadExpensePaidBy;
  notes: string;
}): Promise<{ paymentPlanId: number | null; legacyPaymentPlanRowId: number | null }> {
  const savedCurrency = currencyFieldsForPaymentSave({
    currency: input.currency,
    currencyId: input.currencyId,
  });
  const currencyId = savedCurrency.currency_id;
  const currency = savedCurrency.currency;
  const vatValue = resolveExpenseVatAmount({
    amount: input.amount,
    includeVat: input.includeVat,
    expenseDate: input.expenseDate,
  });
  const expensePaidBy = input.paidBy === 'firm' ? 'firm' : 'client';
  const today = new Date().toISOString().slice(0, 10);

  if (input.identity.leadType === 'legacy' && input.identity.legacyLeadId != null) {
    const paymentId = Date.now() + Math.floor(Math.random() * 1_000_000);
    const payload = {
      id: paymentId,
      cdate: today,
      udate: today,
      date: input.expenseDate || null,
      value: input.amount,
      vat_value: vatValue,
      lead_id: input.identity.legacyLeadId,
      notes: input.notes,
      due_date: null,
      due_percent: '0%',
      order: 99, // Expense
      currency_id: currencyId,
      client_id: input.contactId,
      expense_paid_by: expensePaidBy,
    };
    const { data, error } = await supabase
      .from('finances_paymentplanrow')
      .insert(payload)
      .select('id')
      .single();
    if (error) throw error;
    return {
      paymentPlanId: null,
      legacyPaymentPlanRowId: Number(data.id),
    };
  }

  if (!input.identity.newLeadId) {
    throw new Error('Invalid lead identity for finance expense row');
  }

  const createdBy = await resolveCreatedByDisplayName();
  const payload: Record<string, unknown> = {
    lead_id: input.identity.newLeadId,
    due_percent: 0,
    percent: 0,
    due_date: input.expenseDate || null,
    value: input.amount,
    value_vat: vatValue,
    client_name: input.contactName,
    client_id: input.contactId,
    payment_order: LEAD_EXPENSE_PAYMENT_ORDER,
    notes: input.notes,
    currency,
    currency_id: currencyId,
    created_by: createdBy,
    expense_paid_by: expensePaidBy,
  };

  const { data, error } = await supabase
    .from('payment_plans')
    .insert(payload)
    .select('id')
    .single();
  if (error) throw error;
  return {
    paymentPlanId: Number(data.id),
    legacyPaymentPlanRowId: null,
  };
}

async function updateFinanceExpenseRow(input: {
  identity: LeadFeeIdentity;
  paymentPlanId: number | null;
  legacyPaymentPlanRowId: number | null;
  contactId: number;
  contactName: string;
  amount: number;
  currencyId: number | null;
  currency?: string | null;
  expenseDate?: string | null;
  includeVat: boolean;
  paidBy: LeadExpensePaidBy;
  notes: string;
}): Promise<{ paymentPlanId: number | null; legacyPaymentPlanRowId: number | null }> {
  if (
    (input.identity.leadType === 'legacy' && input.legacyPaymentPlanRowId == null) ||
    (input.identity.leadType === 'new' && input.paymentPlanId == null)
  ) {
    return createFinanceExpenseRow(input);
  }

  const savedCurrency = currencyFieldsForPaymentSave({
    currency: input.currency,
    currencyId: input.currencyId,
  });
  const currencyId = savedCurrency.currency_id;
  const currency = savedCurrency.currency;
  const vatValue = resolveExpenseVatAmount({
    amount: input.amount,
    includeVat: input.includeVat,
    expenseDate: input.expenseDate,
  });
  const expensePaidBy = input.paidBy === 'firm' ? 'firm' : 'client';

  if (input.identity.leadType === 'legacy' && input.legacyPaymentPlanRowId != null) {
    const { error } = await supabase
      .from('finances_paymentplanrow')
      .update({
        udate: new Date().toISOString().slice(0, 10),
        date: input.expenseDate || null,
        value: input.amount,
        vat_value: vatValue,
        notes: input.notes,
        order: 99,
        currency_id: currencyId,
        client_id: input.contactId,
        expense_paid_by: expensePaidBy,
      })
      .eq('id', input.legacyPaymentPlanRowId);
    if (error) throw error;
    return {
      paymentPlanId: null,
      legacyPaymentPlanRowId: input.legacyPaymentPlanRowId,
    };
  }

  if (input.paymentPlanId == null) {
    return createFinanceExpenseRow(input);
  }

  const { error } = await supabase
    .from('payment_plans')
    .update({
      due_percent: 0,
      percent: 0,
      due_date: input.expenseDate || null,
      value: input.amount,
      value_vat: vatValue,
      client_name: input.contactName,
      client_id: input.contactId,
      payment_order: LEAD_EXPENSE_PAYMENT_ORDER,
      notes: input.notes,
      currency,
      currency_id: currencyId,
      expense_paid_by: expensePaidBy,
    })
    .eq('id', input.paymentPlanId);
  if (error) throw error;
  return {
    paymentPlanId: input.paymentPlanId,
    legacyPaymentPlanRowId: null,
  };
}

async function deleteFinanceExpenseRow(input: {
  paymentPlanId: number | null;
  legacyPaymentPlanRowId: number | null;
}): Promise<void> {
  if (input.legacyPaymentPlanRowId != null) {
    const { error } = await supabase
      .from('finances_paymentplanrow')
      .delete()
      .eq('id', input.legacyPaymentPlanRowId);
    if (error) throw error;
  }
  if (input.paymentPlanId != null) {
    const { error } = await supabase.from('payment_plans').delete().eq('id', input.paymentPlanId);
    if (error) throw error;
  }
}

export async function fetchLeadExpenseTypes(): Promise<LeadExpenseTypeRow[]> {
  const { data, error } = await supabase
    .from('lead_expense_types')
    .select('id, code, label, sort_order, is_active')
    .eq('is_active', true)
    .order('sort_order', { ascending: true });
  if (error) throw error;
  return (data || []).map((row: any) => ({
    id: String(row.id),
    code: String(row.code ?? ''),
    label: String(row.label ?? ''),
    sort_order: Number(row.sort_order) || 0,
    is_active: Boolean(row.is_active),
  }));
}

/** Stable machine key from a display label (same rules as Admin → Lead expense types). */
export function leadExpenseTypeCodeFromLabel(label: string): string {
  const underscored = String(label ?? '')
    .trim()
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .replace(/_+/g, '_');
  return underscored || 'expense_type';
}

/**
 * Create an active category used by lead + office expenses (`lead_expense_types`).
 * Reuses an existing row when the label already matches (case-insensitive).
 */
export async function createLeadExpenseType(input: {
  label: string;
}): Promise<LeadExpenseTypeRow> {
  const label = String(input.label ?? '').trim();
  if (!label) throw new Error('Enter a category name');
  if (label.length > 200) throw new Error('Category name is too long');

  const { data: existingRows, error: existingError } = await supabase
    .from('lead_expense_types')
    .select('id, code, label, sort_order, is_active')
    .ilike('label', label)
    .limit(5);
  if (existingError) throw existingError;
  const exact = (existingRows || []).find(
    (row: any) => String(row.label ?? '').trim().toLowerCase() === label.toLowerCase(),
  );
  if (exact) {
    if (!exact.is_active) {
      const { data: reactivated, error: reactivateError } = await supabase
        .from('lead_expense_types')
        .update({ is_active: true })
        .eq('id', exact.id)
        .select('id, code, label, sort_order, is_active')
        .single();
      if (reactivateError) throw reactivateError;
      return {
        id: String(reactivated.id),
        code: String(reactivated.code ?? ''),
        label: String(reactivated.label ?? ''),
        sort_order: Number(reactivated.sort_order) || 0,
        is_active: Boolean(reactivated.is_active),
      };
    }
    return {
      id: String(exact.id),
      code: String(exact.code ?? ''),
      label: String(exact.label ?? ''),
      sort_order: Number(exact.sort_order) || 0,
      is_active: Boolean(exact.is_active),
    };
  }

  const { data: maxRow } = await supabase
    .from('lead_expense_types')
    .select('sort_order')
    .order('sort_order', { ascending: false })
    .limit(1)
    .maybeSingle();
  const sortOrder = (Number(maxRow?.sort_order) || 0) + 10;

  const baseCode = leadExpenseTypeCodeFromLabel(label);
  let code = baseCode;
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const candidate = attempt === 0 ? baseCode : `${baseCode}_${attempt + 1}`;
    const { data, error } = await supabase
      .from('lead_expense_types')
      .insert({
        code: candidate,
        label,
        sort_order: sortOrder,
        is_active: true,
      })
      .select('id, code, label, sort_order, is_active')
      .single();
    if (!error && data) {
      return {
        id: String(data.id),
        code: String(data.code ?? ''),
        label: String(data.label ?? ''),
        sort_order: Number(data.sort_order) || 0,
        is_active: Boolean(data.is_active),
      };
    }
    // Unique violation on code — try the next suffix.
    if (error && (error as { code?: string }).code === '23505') {
      code = candidate;
      continue;
    }
    if (error) throw error;
  }
  throw new Error(`Could not create category (code conflict for ${code})`);
}

export async function fetchLeadExpenses(identity: LeadFeeIdentity): Promise<LeadExpenseRow[]> {
  let query = supabase
    .from('lead_expenses')
    .select(EXPENSE_SELECT)
    .order('created_at', { ascending: false });

  if (identity.leadType === 'legacy' && identity.legacyLeadId != null) {
    query = query.eq('legacy_lead_id', identity.legacyLeadId);
  } else if (identity.newLeadId) {
    query = query.eq('new_lead_id', identity.newLeadId);
  } else {
    return [];
  }

  const { data, error } = await query;
  if (error) throw error;
  const rows = (data || []).map(normalizeExpenseRow);
  await attachExpensePaidStatus(rows);
  return enrichExpensesWithCreatorNames(rows);
}

async function enrichExpensesWithCreatorNames(rows: LeadExpenseRow[]): Promise<LeadExpenseRow[]> {
  const authIds = Array.from(
    new Set(rows.map((r) => r.created_by).filter((id): id is string => Boolean(id))),
  );
  if (authIds.length === 0) return rows;

  const { data: usersData, error: usersError } = await supabase
    .from('users')
    .select('auth_id, employee_id, full_name, first_name, last_name')
    .in('auth_id', authIds);
  if (usersError) {
    console.warn('[leadExpenses] creator users lookup:', usersError);
    return rows;
  }

  const users = usersData || [];
  const employeeIds = Array.from(
    new Set(
      users
        .map((u: any) => u.employee_id)
        .filter((id: unknown) => id != null && id !== '')
        .map((id: any) => Number(id))
        .filter((id: number) => Number.isFinite(id)),
    ),
  );

  const employeeNameById = new Map<number, string>();
  if (employeeIds.length > 0) {
    const { data: employees, error: empError } = await supabase
      .from('tenants_employee')
      .select('id, display_name')
      .in('id', employeeIds);
    if (empError) {
      console.warn('[leadExpenses] creator employees lookup:', empError);
    } else {
      for (const emp of employees || []) {
        const name = String((emp as any).display_name || '').trim();
        if (name) employeeNameById.set(Number((emp as any).id), name);
      }
    }
  }

  const nameByAuthId = new Map<string, string>();
  for (const u of users) {
    const authId = String((u as any).auth_id || '');
    if (!authId) continue;
    const empId = (u as any).employee_id != null ? Number((u as any).employee_id) : NaN;
    const fromEmployee = Number.isFinite(empId) ? employeeNameById.get(empId) : null;
    const fromUser =
      String((u as any).full_name || '').trim() ||
      [String((u as any).first_name || '').trim(), String((u as any).last_name || '').trim()]
        .filter(Boolean)
        .join(' ');
    const name = fromEmployee || fromUser;
    if (name) nameByAuthId.set(authId, name);
  }

  return rows.map((row) => ({
    ...row,
    created_by_display_name: row.created_by ? nameByAuthId.get(row.created_by) || null : null,
  }));
}

export type LeadExpensePlanPaidMeta = {
  paid: boolean;
  paidAt: string | null;
  /** Person name who marked the plan paid (`payment_plans.paid_by`). */
  paidByName: string | null;
  /** Client vs firm cost bearer on Expense plan rows. */
  expensePaidBy: LeadExpensePaidBy | null;
};

function normalizePlanExpensePaidBy(value: unknown): LeadExpensePaidBy | null {
  const raw = String(value || '').trim().toLowerCase();
  if (raw === 'firm' || raw === 'client') return raw;
  return null;
}

/** Load paid / paid_at / paid_by / expense_paid_by for linked payment-plan Expense rows. */
export async function fetchLeadExpensePlanPaidMeta(
  rows: Array<{
    payment_plan_id?: number | null;
    legacy_payment_plan_row_id?: number | null;
  }>,
): Promise<{
  byPlanId: Map<number, LeadExpensePlanPaidMeta>;
  byLegacyId: Map<number, LeadExpensePlanPaidMeta>;
}> {
  const planIds = [
    ...new Set(rows.map((row) => row.payment_plan_id).filter((id): id is number => id != null)),
  ];
  const legacyIds = [
    ...new Set(
      rows
        .map((row) => row.legacy_payment_plan_row_id)
        .filter((id): id is number => id != null),
    ),
  ];
  const byPlanId = new Map<number, LeadExpensePlanPaidMeta>();
  const byLegacyId = new Map<number, LeadExpensePlanPaidMeta>();

  if (planIds.length > 0) {
    const { data } = await supabase
      .from('payment_plans')
      .select('id, paid, paid_at, paid_by, expense_paid_by')
      .in('id', planIds);
    (data || []).forEach((row: any) => {
      const paid = Boolean(row.paid);
      byPlanId.set(Number(row.id), {
        paid,
        paidAt: paid && row.paid_at ? String(row.paid_at).slice(0, 10) : null,
        paidByName: row.paid_by != null ? String(row.paid_by).trim() || null : null,
        expensePaidBy: normalizePlanExpensePaidBy(row.expense_paid_by),
      });
    });
  }
  if (legacyIds.length > 0) {
    const { data } = await supabase
      .from('finances_paymentplanrow')
      .select('id, paid, actual_date, expense_paid_by')
      .in('id', legacyIds);
    (data || []).forEach((row: any) => {
      const actualDate =
        row.actual_date != null ? String(row.actual_date).slice(0, 10) : null;
      // Legacy Finances treats actual_date as the paid signal.
      const paid = Boolean(row.paid) || Boolean(actualDate);
      byLegacyId.set(Number(row.id), {
        paid,
        paidAt: paid ? actualDate : null,
        paidByName: null,
        expensePaidBy: normalizePlanExpensePaidBy(row.expense_paid_by),
      });
    });
  }

  return { byPlanId, byLegacyId };
}

async function attachExpensePaidStatus(rows: LeadExpenseRow[]): Promise<void> {
  const { byPlanId, byLegacyId } = await fetchLeadExpensePlanPaidMeta(rows);
  rows.forEach((row) => {
    if (row.payment_plan_id != null) {
      row.paid = byPlanId.get(row.payment_plan_id)?.paid ?? false;
    } else if (row.legacy_payment_plan_row_id != null) {
      row.paid = byLegacyId.get(row.legacy_payment_plan_row_id)?.paid ?? false;
    } else {
      row.paid = false;
    }
  });
}

export async function fetchLeadExpenseContacts(
  identity: LeadFeeIdentity,
): Promise<LeadExpenseContactOption[]> {
  let query = supabase.from('lead_leadcontact').select(`
    main,
    contact_id,
    leads_contact!inner ( id, name )
  `);

  if (identity.leadType === 'legacy' && identity.legacyLeadId != null) {
    query = query.eq('lead_id', identity.legacyLeadId);
  } else if (identity.newLeadId) {
    query = query.eq('newlead_id', identity.newLeadId);
  } else {
    return [];
  }

  const { data, error } = await query;
  if (error) throw error;

  return (data || [])
    .map((row: any) => {
      const contact = Array.isArray(row.leads_contact) ? row.leads_contact[0] : row.leads_contact;
      const id = Number(contact?.id ?? row.contact_id);
      if (!Number.isFinite(id)) return null;
      return {
        id,
        name: String(contact?.name || '').trim() || `Contact #${id}`,
        isMain: row.main === true || row.main === 'true',
      } satisfies LeadExpenseContactOption;
    })
    .filter((c): c is LeadExpenseContactOption => c != null)
    .sort((a, b) => {
      if (a.isMain && !b.isMain) return -1;
      if (!a.isMain && b.isMain) return 1;
      return a.name.localeCompare(b.name);
    });
}

export async function insertLeadExpense(input: {
  identity: LeadFeeIdentity;
  expenseTypeId: string;
  amount: number;
  currencyId: number | null;
  currency?: string | null;
  expenseDate?: string | null;
  notes?: string | null;
  includeVat?: boolean;
  paidBy: LeadExpensePaidBy;
  isReimbursable: boolean;
  isReimbursed: boolean;
  contactId: number;
  createdBy?: string | null;
}): Promise<LeadExpenseRow> {
  if (!Number.isFinite(input.contactId)) {
    throw new Error('Select a related client contact');
  }

  const includeVat = Boolean(input.includeVat);
  const flags = normalizePaidFlags(input);
  const [contactName, typeLabel] = await Promise.all([
    resolveContactName(input.contactId),
    resolveExpenseTypeLabel(input.expenseTypeId),
  ]);
  const financeNotes = buildFinanceNotes({
    typeLabel,
    notes: input.notes,
  });

  const savedCurrency = currencyFieldsForPaymentSave({
    currency: input.currency,
    currencyId: input.currencyId,
  });

  const financeIds = await createFinanceExpenseRow({
    identity: input.identity,
    contactId: input.contactId,
    contactName,
    amount: input.amount,
    currencyId: savedCurrency.currency_id,
    currency: savedCurrency.currency,
    expenseDate: input.expenseDate,
    includeVat,
    paidBy: flags.paid_by,
    notes: financeNotes,
  });

  const payload = {
    lead_type: input.identity.leadType,
    new_lead_id: input.identity.leadType === 'new' ? input.identity.newLeadId : null,
    legacy_lead_id: input.identity.leadType === 'legacy' ? input.identity.legacyLeadId : null,
    lead_number: input.identity.leadNumber || null,
    expense_type_id: input.expenseTypeId,
    amount: input.amount,
    currency_id: savedCurrency.currency_id,
    expense_date: input.expenseDate?.trim() || null,
    notes: input.notes?.trim() || null,
    include_vat: includeVat,
    ...flags,
    contact_id: input.contactId,
    payment_plan_id: financeIds.paymentPlanId,
    legacy_payment_plan_row_id: financeIds.legacyPaymentPlanRowId,
    created_by: input.createdBy || null,
    updated_by: input.createdBy || null,
  };

  const { data, error } = await supabase
    .from('lead_expenses')
    .insert(payload)
    .select(EXPENSE_SELECT)
    .single();

  if (error) {
    try {
      await deleteFinanceExpenseRow(financeIds);
    } catch (cleanupErr) {
      console.warn('[leadExpenses] finance row cleanup failed after expense insert error', cleanupErr);
    }
    throw error;
  }

  const leadId =
    input.identity.leadType === 'legacy'
      ? `legacy_${input.identity.legacyLeadId}`
      : input.identity.newLeadId;
  dispatchPaymentPlanChanged(leadId);

  return normalizeExpenseRow(data);
}

/** Split an amount in cents so every share is exact and the shares always equal the total. */
export function splitExpenseAmountEvenly(total: number, count: number): number[] {
  if (!Number.isFinite(total) || total < 0 || !Number.isInteger(count) || count <= 0) return [];
  const totalCents = Math.round(total * 100);
  const baseCents = Math.floor(totalCents / count);
  const remainder = totalCents % count;
  return Array.from(
    { length: count },
    (_, index) => (baseCents + (index < remainder ? 1 : 0)) / 100,
  );
}

/**
 * Atomically create one expense + Finances row for each selected lead/contact.
 * Requires sql/2026-07-29_split_lead_expenses.sql.
 */
export async function insertSplitLeadExpenses(input: {
  targets: SplitLeadExpenseTarget[];
  expenseTypeId: string;
  totalAmount: number;
  currencyId: number | null;
  currency?: string | null;
  expenseDate?: string | null;
  notes?: string | null;
  includeVat?: boolean;
  paidBy: LeadExpensePaidBy;
  isReimbursable: boolean;
  isReimbursed: boolean;
}): Promise<void> {
  if (input.targets.length < 2) {
    throw new Error('Select at least two lead contacts to split the expense');
  }

  const uniqueTargets = new Map<string, SplitLeadExpenseTarget>();
  for (const target of input.targets) {
    const leadKey =
      target.identity.leadType === 'legacy'
        ? `legacy:${target.identity.legacyLeadId}`
        : `new:${target.identity.newLeadId}`;
    const key = `${leadKey}:contact:${target.contactId}`;
    if (uniqueTargets.has(key)) throw new Error('The same lead contact was selected more than once');
    uniqueTargets.set(key, target);
  }

  const targets = [...uniqueTargets.values()];
  const amounts = splitExpenseAmountEvenly(input.totalAmount, targets.length);
  if (amounts.length !== targets.length || amounts.some((share) => share <= 0)) {
    throw new Error('The total must allow at least 0.01 for every selected contact');
  }

  const includeVat = Boolean(input.includeVat);
  const flags = normalizePaidFlags(input);
  const savedCurrency = currencyFieldsForPaymentSave({
    currency: input.currency,
    currencyId: input.currencyId,
  });
  const currencyId = savedCurrency.currency_id;
  const currency = savedCurrency.currency;
  const [typeLabel, createdByDisplay] = await Promise.all([
    resolveExpenseTypeLabel(input.expenseTypeId),
    resolveCreatedByDisplayName(),
  ]);
  const financeNotes = buildFinanceNotes({
    typeLabel,
    notes: input.notes,
  });

  const lines = targets.map((target, index) => ({
    lead_type: target.identity.leadType,
    new_lead_id: target.identity.leadType === 'new' ? target.identity.newLeadId : null,
    legacy_lead_id:
      target.identity.leadType === 'legacy' ? target.identity.legacyLeadId : null,
    lead_number: target.identity.leadNumber || null,
    contact_id: target.contactId,
    amount: amounts[index],
    vat_amount: resolveExpenseVatAmount({
      amount: amounts[index],
      includeVat,
      expenseDate: input.expenseDate,
    }),
  }));

  const { error } = await supabase.rpc('create_split_lead_expenses', {
    p_lines: lines,
    p_expense_type_id: input.expenseTypeId,
    p_currency_id: currencyId,
    p_currency: currency,
    p_expense_date: input.expenseDate?.trim() || null,
    p_notes: input.notes?.trim() || null,
    p_finance_notes: financeNotes,
    p_include_vat: includeVat,
    p_paid_by: flags.paid_by,
    p_is_reimbursable: flags.is_reimbursable,
    p_is_reimbursed: flags.is_reimbursed,
    p_created_by_display: createdByDisplay,
  });
  if (error) {
    if (String((error as any).code || '') === 'PGRST202') {
      throw new Error('Split expense database migration has not been installed');
    }
    throw error;
  }

  for (const target of targets) {
    const leadId =
      target.identity.leadType === 'legacy'
        ? `legacy_${target.identity.legacyLeadId}`
        : target.identity.newLeadId;
    dispatchPaymentPlanChanged(leadId);
  }
}

export async function updateLeadExpense(input: {
  expenseId: number;
  identity: LeadFeeIdentity;
  expenseTypeId: string;
  amount: number;
  currencyId: number | null;
  currency?: string | null;
  expenseDate?: string | null;
  notes?: string | null;
  includeVat?: boolean;
  paidBy: LeadExpensePaidBy;
  isReimbursable: boolean;
  isReimbursed: boolean;
  contactId: number;
  updatedBy?: string | null;
}): Promise<void> {
  if (!Number.isFinite(input.contactId)) {
    throw new Error('Select a related client contact');
  }

  const { data: existing, error: fetchErr } = await supabase
    .from('lead_expenses')
    .select('payment_plan_id, legacy_payment_plan_row_id')
    .eq('id', input.expenseId)
    .single();
  if (fetchErr) throw fetchErr;

  const includeVat = Boolean(input.includeVat);
  const flags = normalizePaidFlags(input);
  const [contactName, typeLabel] = await Promise.all([
    resolveContactName(input.contactId),
    resolveExpenseTypeLabel(input.expenseTypeId),
  ]);
  const financeNotes = buildFinanceNotes({
    typeLabel,
    notes: input.notes,
  });
  const savedCurrency = currencyFieldsForPaymentSave({
    currency: input.currency,
    currencyId: input.currencyId,
  });

  const financeIds = await updateFinanceExpenseRow({
    identity: input.identity,
    paymentPlanId:
      existing?.payment_plan_id != null ? Number(existing.payment_plan_id) : null,
    legacyPaymentPlanRowId:
      existing?.legacy_payment_plan_row_id != null
        ? Number(existing.legacy_payment_plan_row_id)
        : null,
    contactId: input.contactId,
    contactName,
    amount: input.amount,
    currencyId: savedCurrency.currency_id,
    currency: savedCurrency.currency,
    expenseDate: input.expenseDate,
    includeVat,
    paidBy: flags.paid_by,
    notes: financeNotes,
  });

  const { error } = await supabase
    .from('lead_expenses')
    .update({
      expense_type_id: input.expenseTypeId,
      amount: input.amount,
      currency_id: savedCurrency.currency_id,
      expense_date: input.expenseDate?.trim() || null,
      notes: input.notes?.trim() || null,
      include_vat: includeVat,
      ...flags,
      contact_id: input.contactId,
      payment_plan_id: financeIds.paymentPlanId,
      legacy_payment_plan_row_id: financeIds.legacyPaymentPlanRowId,
      updated_at: new Date().toISOString(),
      updated_by: input.updatedBy || null,
    })
    .eq('id', input.expenseId);
  if (error) throw error;

  const leadId =
    input.identity.leadType === 'legacy'
      ? `legacy_${input.identity.legacyLeadId}`
      : input.identity.newLeadId;
  dispatchPaymentPlanChanged(leadId);
}

export async function deleteLeadExpense(
  expenseId: number,
  identity?: LeadFeeIdentity | null,
): Promise<void> {
  const { data: existing, error: fetchErr } = await supabase
    .from('lead_expenses')
    .select('payment_plan_id, legacy_payment_plan_row_id, new_lead_id, legacy_lead_id, lead_type')
    .eq('id', expenseId)
    .single();
  if (fetchErr) throw fetchErr;

  const { error } = await supabase.from('lead_expenses').delete().eq('id', expenseId);
  if (error) throw error;

  try {
    await deleteFinanceExpenseRow({
      paymentPlanId:
        existing?.payment_plan_id != null ? Number(existing.payment_plan_id) : null,
      legacyPaymentPlanRowId:
        existing?.legacy_payment_plan_row_id != null
          ? Number(existing.legacy_payment_plan_row_id)
          : null,
    });
  } catch (err) {
    console.warn('[leadExpenses] finance row delete failed after expense delete', err);
  }

  const leadId =
    identity?.leadType === 'legacy'
      ? identity.legacyLeadId != null
        ? `legacy_${identity.legacyLeadId}`
        : null
      : identity?.newLeadId ||
        (existing?.new_lead_id != null
          ? String(existing.new_lead_id)
          : existing?.legacy_lead_id != null
            ? `legacy_${existing.legacy_lead_id}`
            : null);
  dispatchPaymentPlanChanged(leadId);
}

export function sumLeadExpenseAmounts(
  expenses: Array<{ amount?: number | string | null }>,
): number {
  return expenses.reduce((sum, row) => {
    const n = Number(row.amount ?? 0);
    return sum + (Number.isFinite(n) ? n : 0);
  }, 0);
}

export function paidByLabel(paidBy: LeadExpensePaidBy): string {
  return paidBy === 'client' ? 'Paid by client' : 'Paid by firm';
}

/** Firm-paid expenses reduce lead total value; client-paid do not (and never inflate contract total). */
export function expenseReducesLeadTotal(paidBy: LeadExpensePaidBy | string | null | undefined): boolean {
  return String(paidBy || '').toLowerCase() === 'firm';
}

/** Amount to subtract from lead total for one expense row (amount + VAT when include_vat). */
export function leadExpenseReductionAmount(row: {
  amount?: number | string | null;
  include_vat?: boolean | null;
  expense_date?: string | null;
  paid_by?: LeadExpensePaidBy | string | null;
}): number {
  if (!expenseReducesLeadTotal(row.paid_by)) return 0;
  const amount = Number(row.amount) || 0;
  if (!Number.isFinite(amount) || amount <= 0) return 0;
  const vat = resolveExpenseVatAmount({
    amount,
    includeVat: Boolean(row.include_vat),
    expenseDate: row.expense_date,
  });
  return Math.round((amount + vat) * 100) / 100;
}

/** Sum of firm-paid expenses that should reduce lead total value (original currencies, unconverted). */
export async function fetchFirmPaidExpenseReductionTotal(
  identity: LeadFeeIdentity,
): Promise<number> {
  let query = supabase
    .from('lead_expenses')
    .select('amount, include_vat, expense_date, paid_by')
    .eq('paid_by', 'firm');

  if (identity.leadType === 'legacy' && identity.legacyLeadId != null) {
    query = query.eq('legacy_lead_id', identity.legacyLeadId);
  } else if (identity.newLeadId) {
    query = query.eq('new_lead_id', identity.newLeadId);
  } else {
    return 0;
  }

  const { data, error } = await query;
  if (error) throw error;
  return Math.round(
    (data || []).reduce((sum, row) => sum + leadExpenseReductionAmount(row as any), 0) * 100,
  ) / 100;
}

/**
 * Firm-paid expense reduction in NIS (each row converted via BOI rates).
 * Use for employee-cost / budget caps — not for header display in lead currency.
 */
export async function fetchFirmPaidExpenseReductionTotalNis(
  identity: LeadFeeIdentity,
): Promise<number> {
  let query = supabase
    .from('lead_expenses')
    .select('amount, include_vat, expense_date, paid_by, currency_id')
    .eq('paid_by', 'firm');

  if (identity.leadType === 'legacy' && identity.legacyLeadId != null) {
    query = query.eq('legacy_lead_id', identity.legacyLeadId);
  } else if (identity.newLeadId) {
    query = query.eq('new_lead_id', identity.newLeadId);
  } else {
    return 0;
  }

  const { data, error } = await query;
  if (error) throw error;

  const snapshot = await ensureBoiRatesReady();

  let sumNis = 0;
  for (const row of data || []) {
    const amount = leadExpenseReductionAmount(row as any);
    if (!(amount > 0)) continue;
    const currencyId =
      (row as { currency_id?: number | null }).currency_id != null
        ? Number((row as { currency_id?: number | null }).currency_id)
        : 1;
    sumNis += convertToNIS(amount, currencyId > 0 ? currencyId : 1, snapshot);
  }
  return Math.round(sumNis * 100) / 100;
}

/** Payment-plan row helper: firm-paid Expense rows reduce lead total; client-paid do not. */
export function isFirmPaidExpensePlanRow(row: {
  order?: string | number | null;
  payment_order?: string | number | null;
  expense_paid_by?: string | null;
  expensePaidBy?: string | null;
}): boolean {
  const order = row.payment_order ?? row.order;
  if (!isExpenseNoVatPayment(order)) return false;
  const paidBy = row.expense_paid_by ?? row.expensePaidBy;
  return expenseReducesLeadTotal(paidBy);
}
