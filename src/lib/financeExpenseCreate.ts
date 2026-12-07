import type { ElementType } from 'react';
import {
  BuildingOffice2Icon,
  BuildingOfficeIcon,
  CreditCardIcon,
  HandRaisedIcon,
  HomeModernIcon,
  MegaphoneIcon,
  UserGroupIcon,
  UserIcon,
  WrenchScrewdriverIcon,
} from '@heroicons/react/24/outline';
import { supabase } from './supabase';
import {
  dispatchPaymentPlanChanged,
  insertLeadExpense,
  updateLeadExpense,
  deleteLeadExpense,
  fetchLeadExpensePlanPaidMeta,
  type LeadExpensePaidBy,
} from './leadExpenses';
import { getVatRateForLegacyLead } from './legacyProformaVat';
import {
  insertLeadSubcontractorFee,
  updateLeadSubcontractorFee,
  deleteLeadSubcontractorFee,
  type LeadFeeIdentity,
} from './leadSubcontractorFees';
import { FIRM_MANAGEMENT_DEFAULT_CURRENCY, toBillingMonthStart } from './firmManagementCosts';
import {
  fetchFinanceExpenseDocumentsForEntries,
  deleteFinanceExpenseDocumentsForEntry,
  type FinanceExpenseDocumentRow,
} from './financeExpenseDocuments';
import { EXPENSE_TYPE_CODE_MARKETING } from './expenseTypes';
import { resolveEmployeePhotoUrl } from './employeePhotoUrl';
import { parseSuperuserFlag } from './userRole';
import { insertWithNextNumericId } from './employeeUserLink';

/** Marketing management lives in firm_management_costs but displays as Marketing. */
export function isMarketingManagementFinanceRow(row: {
  kind: FinanceExpenseKind;
  destination_table: string;
}): boolean {
  return row.kind === 'marketing' && row.destination_table === 'firm_management_costs';
}

export type FinanceExpenseKind =
  | 'lead'
  | 'subcontractor'
  | 'other_firm'
  | 'office'
  | 'marketing'
  | 'rent'
  | 'partner_draws'
  | 'loan'
  | 'paid_by_office';

export const FINANCE_EXPENSE_KIND_LABEL: Record<FinanceExpenseKind, string> = {
  lead: 'Client',
  subcontractor: 'Subcontractor',
  other_firm: 'Other firm',
  office: 'Office',
  marketing: 'Marketing',
  rent: 'Rent',
  partner_draws: 'Partner draws',
  loan: 'Loan',
  paid_by_office: 'Paid by office',
};

/**
 * The icon each kind is recognised by. Kept beside the labels so the drawer that picks a kind and
 * the summary cards that total it cannot drift onto different icons for the same thing.
 */
export const FINANCE_EXPENSE_KIND_ICON: Record<FinanceExpenseKind, ElementType> = {
  lead: UserIcon,
  subcontractor: WrenchScrewdriverIcon,
  other_firm: BuildingOffice2Icon,
  office: BuildingOfficeIcon,
  marketing: MegaphoneIcon,
  rent: HomeModernIcon,
  partner_draws: UserGroupIcon,
  loan: CreditCardIcon,
  paid_by_office: HandRaisedIcon,
};

/** Marketing, rent, partner draws and loans: add only for superuser / collection. */
export const FINANCE_EXPENSE_ADD_RESTRICTED_KINDS: FinanceExpenseKind[] = [
  'marketing',
  'rent',
  'partner_draws',
  'loan',
];

export function canAddFinanceExpenseKind(
  kind: FinanceExpenseKind,
  canManageRestricted: boolean,
): boolean {
  if (FINANCE_EXPENSE_ADD_RESTRICTED_KINDS.includes(kind)) return canManageRestricted;
  return true;
}

export function canViewFinanceExpenseKind(
  kind: FinanceExpenseKind,
  canManageRestricted: boolean,
): boolean {
  if (kind === 'partner_draws') return canManageRestricted;
  return true;
}

export function canEditFinanceExpenseKind(
  kind: FinanceExpenseKind,
  canManageRestricted: boolean,
): boolean {
  if (FINANCE_EXPENSE_ADD_RESTRICTED_KINDS.includes(kind)) return canManageRestricted;
  return true;
}

/** Kinds that expose an editable paid flag in create/edit and the expenses table. */
export function financeExpenseKindSupportsPaid(kind: FinanceExpenseKind): boolean {
  return (
    kind === 'office' ||
    kind === 'loan' ||
    kind === 'paid_by_office' ||
    kind === 'subcontractor' ||
    kind === 'marketing'
  );
}

/**
 * Kinds that show Paid / Paid by on the expenses report.
 * Client (`lead`) is included but read-only — values come from the linked payment-plan row.
 */
export function financeExpenseKindShowsPaid(kind: FinanceExpenseKind): boolean {
  return financeExpenseKindSupportsPaid(kind) || kind === 'lead';
}

/** Client expenses: paid status is driven by the payment plan and cannot be edited here. */
export function financeExpenseKindPaidIsReadOnly(kind: FinanceExpenseKind): boolean {
  return kind === 'lead';
}

function financeExpensePaidDestinationTable(
  row: Pick<FinanceExpenseEntryRow, 'kind' | 'destination_table'>,
): string | null {
  if (row.destination_table === 'lead_subcontractor_fees') return 'lead_subcontractor_fees';
  if (row.destination_table === 'source_media_expense') return 'source_media_expense';
  if (row.destination_table === 'firm_management_costs' && row.kind === 'marketing') {
    return 'firm_management_costs';
  }
  if (row.kind === 'office') return 'office_expenses';
  if (row.kind === 'loan') return 'loan_payment_expense';
  if (row.kind === 'paid_by_office') return 'paid_by_office_expense';
  if (row.kind === 'subcontractor') return 'lead_subcontractor_fees';
  if (row.kind === 'marketing') return 'source_media_expense';
  return null;
}

export type FinanceExpensePaymentMethod = 'credit_card' | 'bank_transfer' | 'cash';

export const FINANCE_EXPENSE_PAYMENT_METHODS: FinanceExpensePaymentMethod[] = [
  'credit_card',
  'bank_transfer',
  'cash',
];

export const FINANCE_EXPENSE_PAYMENT_METHOD_LABEL: Record<FinanceExpensePaymentMethod, string> = {
  credit_card: 'Credit card',
  bank_transfer: 'Bank transfer',
  cash: 'Cash',
};

export function normalizeFinanceExpensePaymentMethod(
  value: unknown,
): FinanceExpensePaymentMethod | null {
  const raw = String(value || '').trim();
  if (raw === 'credit_card' || raw === 'bank_transfer' || raw === 'cash') return raw;
  return null;
}

export async function updateFinanceExpensePaid(
  row: FinanceExpenseEntryRow,
  input: {
    paid: boolean;
    /** Pass explicitly to set/clear; omit to leave the stored method unchanged when paid. */
    paymentMethod?: FinanceExpensePaymentMethod | null;
  },
): Promise<void> {
  if (!financeExpenseKindSupportsPaid(row.kind)) {
    throw new Error('This expense type does not support paid status');
  }
  if (String(row.destination_id || '').startsWith('lead_column:')) {
    throw new Error('Migrate this lead fee into a fee line before marking paid');
  }
  const paid = Boolean(input.paid);
  const paidAt = paid ? new Date().toISOString().slice(0, 10) : null;
  const paymentMethod = !paid
    ? null
    : Object.prototype.hasOwnProperty.call(input, 'paymentMethod')
      ? normalizeFinanceExpensePaymentMethod(input.paymentMethod)
      : undefined;
  const patch: Record<string, unknown> = { paid };
  if (
    row.kind === 'office' ||
    row.kind === 'subcontractor' ||
    row.kind === 'marketing' ||
    row.destination_table === 'source_media_expense' ||
    row.destination_table === 'firm_management_costs'
  ) {
    patch.paid_at = paidAt;
  }
  if (paymentMethod !== undefined) {
    patch.payment_method = paymentMethod;
  } else if (!paid) {
    patch.payment_method = null;
  }

  const table = financeExpensePaidDestinationTable(row);
  if (!table) throw new Error('This expense type does not support paid status');
  const { error } = await supabase.from(table).update(patch).eq('id', row.destination_id);
  if (error) throw error;

  // Keep registry in sync for Future Payments / list enrichment.
  const registryPatch: Record<string, unknown> = {
    paid,
    payment_method: paymentMethod === undefined ? (paid ? undefined : null) : paymentMethod,
    updated_at: new Date().toISOString(),
  };
  if (registryPatch.payment_method === undefined) delete registryPatch.payment_method;
  if (row.id > 0) {
    const { error: regErr } = await supabase
      .from('finance_expense_entries')
      .update(registryPatch)
      .eq('id', row.id);
    if (regErr && !/paid|payment_method|schema cache|column/i.test(regErr.message || '')) {
      console.warn('[updateFinanceExpensePaid] registry:', regErr);
    }
  } else {
    const { error: regErr } = await supabase
      .from('finance_expense_entries')
      .update(registryPatch)
      .eq('destination_table', table)
      .eq('destination_id', String(row.destination_id));
    if (regErr && !/paid|payment_method|schema cache|column/i.test(regErr.message || '')) {
      console.warn('[updateFinanceExpensePaid] registry:', regErr);
    }
  }
}

export type FinanceExpenseRecurrenceFrequency = 'weekly' | 'monthly' | 'yearly';
export type FinanceExpenseRecurrenceMode = 'first_only' | 'generate_future';

/** Kinds keyed by calendar month — weekly recurrence is not offered for these. */
export const FINANCE_EXPENSE_MONTH_KEYED_KINDS: FinanceExpenseKind[] = [
  'other_firm',
  'marketing',
  'rent',
  'partner_draws',
  'loan',
];

export function financeExpenseKindSupportsWeeklyRecurrence(kind: FinanceExpenseKind): boolean {
  return !FINANCE_EXPENSE_MONTH_KEYED_KINDS.includes(kind);
}

export const FINANCE_EXPENSE_RECURRENCE_FREQUENCY_LABEL: Record<
  FinanceExpenseRecurrenceFrequency,
  string
> = {
  weekly: 'Weekly',
  monthly: 'Monthly',
  yearly: 'Yearly',
};

/** Default save / project window: ~2 years ahead (weekly×104, monthly×24; yearly keeps 5). */
export const FINANCE_EXPENSE_RECURRENCE_HORIZON: Record<FinanceExpenseRecurrenceFrequency, number> = {
  weekly: 104,
  monthly: 24,
  yearly: 5,
};

export type FinanceExpenseEntryRow = {
  id: number;
  listKey: string;
  created_at: string;
  kind: FinanceExpenseKind;
  destination_table: string;
  destination_id: string;
  expense_date: string | null;
  amount: number;
  /** When true, amount already includes VAT; VAT column extracts it (does not add). */
  include_vat: boolean;
  /** Office / loan / paid-by-office / subcontractor / marketing; Client from linked payment plan. */
  paid: boolean;
  /** When the expense was marked paid (office paid_at; Client from payment plan; others may fall back). */
  paid_at: string | null;
  /** How paid was settled; only for office / loan / paid-by-office / subcontractor / marketing when paid. */
  payment_method: FinanceExpensePaymentMethod | null;
  /**
   * Client (lead) expenses: who bears the cost (`client` | `firm`), from the expense /
   * linked payment-plan Expense row. Read-only on the expenses report.
   */
  lead_paid_by: LeadExpensePaidBy | null;
  /** User-flagged important — stored on finance_expense_entries. */
  important: boolean;
  currency_code: string | null;
  firm_id: string | null;
  /** Firm logo when the row is tied to a firm (subcontractor / other firm / office). */
  firm_image_url: string | null;
  new_lead_id: string | null;
  legacy_lead_id: number | null;
  category_label: string | null;
  vendor_label: string | null;
  lead_number: string | null;
  notes: string | null;
  /** Due date for this occurrence when recurring (from finance_expense_entries). */
  due_date: string | null;
  recurrence_frequency: FinanceExpenseRecurrenceFrequency | null;
  recurrence_mode: FinanceExpenseRecurrenceMode | null;
  recurrence_group_id: string | null;
  created_by: string | null;
  created_by_name: string | null;
  created_by_photo: string | null;
  documents: FinanceExpenseDocumentRow[];
};

/**
 * VAT portion when the row is marked include_vat.
 * Amount is treated as VAT-inclusive, so VAT is taken out: amount × rate / (1 + rate).
 */
export function financeExpenseVatAmount(row: {
  amount?: number | string | null;
  include_vat?: boolean | null;
  expense_date?: string | null;
}): number {
  if (!row.include_vat) return 0;
  const amount = Number(row.amount) || 0;
  if (amount <= 0) return 0;
  const rate = getVatRateForLegacyLead(row.expense_date);
  if (rate <= 0) return 0;
  return Math.round(((amount * rate) / (1 + rate)) * 100) / 100;
}

/** Stored amount is the total (VAT already included when include_vat). Used for Total NIS. */
export function financeExpenseAmountInclVat(row: {
  amount?: number | string | null;
}): number {
  return Number(row.amount) || 0;
}

/** Which date the expenses From/To filter uses. */
export type FinanceExpenseDateBasis = 'record' | 'due' | 'payment';

export const FINANCE_EXPENSE_DATE_BASIS_LABEL: Record<FinanceExpenseDateBasis, string> = {
  record: 'Record date',
  due: 'Due date',
  payment: 'Payment date',
};

export type FinanceExpenseListFilters = {
  kind?: FinanceExpenseKind | '';
  search?: string;
  dateFrom?: string;
  dateTo?: string;
  /** Defaults to record (expense / billing / created date). */
  dateBasis?: FinanceExpenseDateBasis;
  hidePartnerDraws?: boolean;
};

const KIND_TABLE: Record<FinanceExpenseKind, string> = {
  lead: 'lead_expenses',
  subcontractor: 'lead_subcontractor_fees',
  other_firm: 'firm_management_costs',
  office: 'office_expenses',
  marketing: 'source_media_expense',
  rent: 'office_rent_expense',
  partner_draws: 'partner_draw_expense',
  loan: 'loan_payment_expense',
  paid_by_office: 'paid_by_office_expense',
};

function monthStart(value: string): string {
  const fromLib = toBillingMonthStart(value);
  if (fromLib) return fromLib;
  const s = value.trim().slice(0, 10);
  const m = s.match(/^(\d{4})-(\d{2})/);
  if (!m) throw new Error('Enter a valid month');
  return `${m[1]}-${m[2]}-01`;
}

async function currentAuthUserId(): Promise<string | null> {
  const { data } = await supabase.auth.getUser();
  return data.user?.id ?? null;
}

function isCollectionFlag(value: unknown): boolean {
  return value === true || value === 't' || value === 'true' || value === 1;
}

async function currentUserCanManageRestrictedFinanceExpenses(): Promise<boolean> {
  const { data: auth } = await supabase.auth.getUser();
  const user = auth.user;
  if (!user) return false;

  let { data: userData } = await supabase
    .from('users')
    .select('is_superuser, employee_id')
    .eq('auth_id', user.id)
    .maybeSingle();

  if (!userData && user.email) {
    const { data: byEmail } = await supabase
      .from('users')
      .select('is_superuser, employee_id')
      .eq('email', user.email)
      .maybeSingle();
    userData = byEmail;
  }

  if (parseSuperuserFlag(userData?.is_superuser)) return true;
  if (!userData?.employee_id) return false;

  const { data: emp } = await supabase
    .from('tenants_employee')
    .select('is_collection')
    .eq('id', userData.employee_id)
    .maybeSingle();

  return isCollectionFlag(emp?.is_collection);
}

async function assertCanManageRestrictedFinanceExpenses(action: string): Promise<void> {
  const ok = await currentUserCanManageRestrictedFinanceExpenses();
  if (!ok) {
    throw new Error(`Only superusers and collection users can ${action}`);
  }
}

async function upsertRegistry(row: {
  kind: FinanceExpenseKind;
  destinationId: string | number;
  expenseDate: string | null;
  amount: number;
  currencyCode: string | null;
  firmId?: string | null;
  newLeadId?: string | null;
  legacyLeadId?: number | null;
  categoryLabel?: string | null;
  vendorLabel?: string | null;
  notes?: string | null;
  dueDate?: string | null;
  recurrenceFrequency?: FinanceExpenseRecurrenceFrequency | null;
  recurrenceMode?: FinanceExpenseRecurrenceMode | null;
  recurrenceGroupId?: string | null;
  /** Prefer fee/expense author; falls back to the signed-in user. */
  createdBy?: string | null;
}): Promise<number | null> {
  const createdBy =
    (row.createdBy != null && String(row.createdBy).trim()) ||
    (await currentAuthUserId());
  const payload: Record<string, unknown> = {
    kind: row.kind,
    destination_table: KIND_TABLE[row.kind],
    destination_id: String(row.destinationId),
    expense_date: row.expenseDate,
    amount: row.amount,
    currency_code: row.currencyCode,
    firm_id: row.firmId || null,
    new_lead_id: row.newLeadId || null,
    legacy_lead_id: row.legacyLeadId ?? null,
    category_label: row.categoryLabel || null,
    vendor_label: row.vendorLabel || null,
    notes: row.notes || null,
    updated_at: new Date().toISOString(),
  };
  if (createdBy) payload.created_by = createdBy;
  if (row.dueDate !== undefined) payload.due_date = row.dueDate || null;
  if (row.recurrenceFrequency !== undefined) {
    payload.recurrence_frequency = row.recurrenceFrequency || null;
  }
  if (row.recurrenceMode !== undefined) payload.recurrence_mode = row.recurrenceMode || null;
  if (row.recurrenceGroupId !== undefined) {
    payload.recurrence_group_id = row.recurrenceGroupId || null;
  }

  const { data, error } = await supabase
    .from('finance_expense_entries')
    .upsert(payload, { onConflict: 'destination_table,destination_id' })
    .select('id')
    .maybeSingle();
  if (error) {
    console.warn('[financeExpenseCreate] registry upsert failed:', error.message || error);
    return null;
  }
  return data?.id != null ? Number(data.id) : null;
}

function parseIsoDateParts(iso: string): { y: number; m: number; d: number } | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || '').trim());
  if (!m) return null;
  return { y: Number(m[1]), m: Number(m[2]), d: Number(m[3]) };
}

function formatIsoDate(y: number, m: number, d: number): string {
  return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

/** Shift a YYYY-MM-DD by whole weeks / months / years without UTC drift. */
export function shiftFinanceExpenseDueDate(
  isoDate: string,
  steps: number,
  frequency: FinanceExpenseRecurrenceFrequency,
): string {
  const parts = parseIsoDateParts(isoDate);
  if (!parts) return isoDate;
  if (frequency === 'weekly') {
    const utc = new Date(Date.UTC(parts.y, parts.m - 1, parts.d));
    utc.setUTCDate(utc.getUTCDate() + steps * 7);
    return formatIsoDate(utc.getUTCFullYear(), utc.getUTCMonth() + 1, utc.getUTCDate());
  }
  if (frequency === 'yearly') {
    const targetYear = parts.y + steps;
    const dim = new Date(Date.UTC(targetYear, parts.m, 0)).getUTCDate();
    return formatIsoDate(targetYear, parts.m, Math.min(parts.d, dim));
  }
  const totalMonths = parts.y * 12 + (parts.m - 1) + steps;
  const y = Math.floor(totalMonths / 12);
  const m = (totalMonths % 12) + 1;
  const dim = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return formatIsoDate(y, m, Math.min(parts.d, dim));
}

/** Next calendar month bounds (local), e.g. for the future-payments summary. */
export function nextCalendarMonthRange(from = new Date()): {
  start: string;
  end: string;
  label: string;
} {
  const next = new Date(from.getFullYear(), from.getMonth() + 1, 1);
  const y = next.getFullYear();
  const m = next.getMonth() + 1;
  const last = new Date(y, m, 0).getDate();
  return {
    start: formatIsoDate(y, m, 1),
    end: formatIsoDate(y, m, last),
    label: next.toLocaleDateString('en-GB', { month: 'short', year: 'numeric' }),
  };
}

/** How many times a series lands inside [rangeStart, rangeEnd] from its first due date. */
export function countRecurrenceOccurrencesInRange(
  anchorDueDate: string,
  frequency: FinanceExpenseRecurrenceFrequency,
  rangeStart: string,
  rangeEnd: string,
  endDate?: string | null,
): number {
  const anchor = String(anchorDueDate || '').trim().slice(0, 10);
  const start = String(rangeStart || '').trim().slice(0, 10);
  const end = String(rangeEnd || '').trim().slice(0, 10);
  const stop = endDate ? String(endDate).trim().slice(0, 10) : '';
  if (!parseIsoDateParts(anchor) || !start || !end || start > end) return 0;
  let count = 0;
  for (let i = 0; i < 600; i += 1) {
    const next = shiftFinanceExpenseDueDate(anchor, i, frequency);
    if (next > end) break;
    if (stop && next >= stop) break;
    if (next >= start) count += 1;
  }
  return count;
}

export type RecurringFinanceExpenseTemplate = {
  key: string;
  kind: FinanceExpenseKind;
  frequency: FinanceExpenseRecurrenceFrequency;
  anchorDueDate: string;
  amount: number;
  currencyCode: string | null;
  endDate: string | null;
};

export type FutureFinancePaymentRow = {
  listKey: string;
  entryId: number;
  groupId: string;
  kind: FinanceExpenseKind;
  destination_table: string;
  destination_id: string;
  firm_id: string | null;
  firm_image_url: string | null;
  vendor_label: string | null;
  lead_number: string | null;
  category_label: string | null;
  due_date: string;
  expense_date: string | null;
  amount: number;
  include_vat: boolean;
  paid: boolean;
  payment_method: FinanceExpensePaymentMethod | null;
  currency_code: string | null;
  frequency: FinanceExpenseRecurrenceFrequency;
  mode: FinanceExpenseRecurrenceMode | null;
  end_date: string | null;
  /** Projected from first_only series — not a separate destination row yet. */
  isProjected: boolean;
  documents: FinanceExpenseDocumentRow[];
};

const DESTINATION_AMOUNT_NIS_TABLES = new Set([
  'office_rent_expense',
  'partner_draw_expense',
  'loan_payment_expense',
]);

function todayIsoLocal(d = new Date()): string {
  return formatIsoDate(d.getFullYear(), d.getMonth() + 1, d.getDate());
}

/**
 * One row per recurring series (deduped by recurrence_group_id) for projecting future dues.
 */
export async function fetchRecurringFinanceExpenseTemplates(): Promise<
  RecurringFinanceExpenseTemplate[]
> {
  const selectWithEnd =
    'id, kind, destination_table, destination_id, amount, currency_code, due_date, expense_date, category_label, recurrence_frequency, recurrence_group_id, recurrence_end_date';
  const selectBase =
    'id, kind, destination_table, destination_id, amount, currency_code, due_date, expense_date, category_label, recurrence_frequency, recurrence_group_id';
  let { data, error } = await supabase
    .from('finance_expense_entries')
    .select(selectWithEnd)
    .not('recurrence_frequency', 'is', null)
    .limit(2000);
  if (error && /recurrence_end_date|schema cache|column/i.test(error.message || '')) {
    ({ data, error } = await supabase
      .from('finance_expense_entries')
      .select(selectBase)
      .not('recurrence_frequency', 'is', null)
      .limit(2000));
  }
  if (error) {
    if (/due_date|recurrence_|schema cache|does not exist/i.test(error.message || '')) {
      return [];
    }
    throw error;
  }

  const firmCostIds = (data || [])
    .filter((row: any) => String(row.destination_table || '') === 'firm_management_costs')
    .map((row: any) => String(row.destination_id));
  // Templates select may omit destination_table on older queries — also re-resolve by id when present.
  const { marketingIds: marketingFirmCostIds } = await loadFirmManagementCostMeta([
    ...firmCostIds,
    ...(data || [])
      .filter((row: any) => String(row.kind || '') === 'other_firm')
      .map((row: any) => String(row.destination_id || '')),
  ]);

  const byKey = new Map<string, RecurringFinanceExpenseTemplate>();
  (data || []).forEach((row: any) => {
    const frequency = normalizeRecurrenceFrequency(row.recurrence_frequency);
    if (!frequency) return;
    const anchor =
      (row.due_date != null ? String(row.due_date).slice(0, 10) : '') ||
      (row.expense_date != null ? String(row.expense_date).slice(0, 10) : '');
    if (!parseIsoDateParts(anchor)) return;
    const groupId =
      row.recurrence_group_id != null ? String(row.recurrence_group_id) : `entry:${row.id}`;
    const endDate =
      row.recurrence_end_date != null ? String(row.recurrence_end_date).slice(0, 10) : null;
    const existing = byKey.get(groupId);
    if (existing && existing.anchorDueDate <= anchor) return;
    byKey.set(groupId, {
      key: groupId,
      kind: resolveFinanceDisplayKind({
        kind: row.kind,
        destinationTable: row.destination_table || KIND_TABLE[row.kind as FinanceExpenseKind],
        destinationId: row.destination_id,
        categoryLabel: row.category_label,
        marketingFirmCostIds,
      }),
      frequency,
      anchorDueDate: anchor,
      amount: Number(row.amount) || 0,
      currencyCode: row.currency_code != null ? String(row.currency_code) : null,
      endDate,
    });
  });
  return [...byKey.values()];
}

/**
 * Marketing management is stored on firm_management_costs / registry kind other_firm,
 * but Finance UI shows it as Marketing (same as the expenses list).
 */
function resolveFinanceDisplayKind(input: {
  kind: unknown;
  destinationTable: unknown;
  destinationId: unknown;
  categoryLabel: unknown;
  marketingFirmCostIds?: Set<string>;
}): FinanceExpenseKind {
  const kind = input.kind as FinanceExpenseKind;
  const table = String(input.destinationTable || '');
  const destId = String(input.destinationId || '');
  const category = String(input.categoryLabel || '')
    .trim()
    .toLowerCase();
  if (
    table === 'firm_management_costs' &&
    (input.marketingFirmCostIds?.has(destId) ||
      category === 'management expense' ||
      category === 'marketing expense' ||
      category.includes('marketing'))
  ) {
    return 'marketing';
  }
  return kind;
}

async function loadFirmManagementCostMeta(destinationIds: string[]): Promise<{
  marketingIds: Set<string>;
  firmIdByCostId: Map<string, string>;
}> {
  const ids = [...new Set(destinationIds.map((id) => String(id || '').trim()).filter(Boolean))];
  const empty = { marketingIds: new Set<string>(), firmIdByCostId: new Map<string, string>() };
  if (!ids.length) return empty;
  const { data, error } = await supabase
    .from('firm_management_costs')
    .select('id, firm_id, expense_types:expense_type_id ( code )')
    .in('id', ids)
    .limit(2000);
  if (error) {
    console.warn('[financeExpenseCreate] firm management costs meta:', error.message || error);
    return empty;
  }
  const marketingIds = new Set<string>();
  const firmIdByCostId = new Map<string, string>();
  (data || []).forEach((row: any) => {
    const costId = String(row.id);
    if (row.firm_id != null) firmIdByCostId.set(costId, String(row.firm_id));
    const code = (joinLabel(row.expense_types, 'code') || '').toLowerCase();
    if (code === EXPENSE_TYPE_CODE_MARKETING) marketingIds.add(costId);
  });
  return { marketingIds, firmIdByCostId };
}

/** Load include_vat flags from destination expense tables (keyed table:id). */
async function loadIncludeVatByDestination(
  pairs: Array<{ table: string; id: string }>,
): Promise<Map<string, boolean>> {
  const byTable = new Map<string, Set<string>>();
  pairs.forEach(({ table, id }) => {
    const t = String(table || '').trim();
    const destId = String(id || '').trim();
    if (!t || !destId) return;
    const set = byTable.get(t) || new Set<string>();
    set.add(destId);
    byTable.set(t, set);
  });
  const out = new Map<string, boolean>();
  await Promise.all(
    [...byTable.entries()].map(async ([table, ids]) => {
      const idList = [...ids];
      if (!idList.length) return;
      const { data, error } = await supabase
        .from(table)
        .select('id, include_vat')
        .in('id', idList)
        .limit(2000);
      if (error) {
        if (!/include_vat|schema cache|column|does not exist/i.test(error.message || '')) {
          console.warn(`[financeExpenseCreate] include_vat ${table}:`, error.message || error);
        }
        return;
      }
      (data || []).forEach((row: any) => {
        out.set(`${table}:${row.id}`, Boolean(row.include_vat));
      });
    }),
  );
  return out;
}

const PAID_DESTINATION_TABLES = new Set([
  'office_expenses',
  'loan_payment_expense',
  'paid_by_office_expense',
  'lead_subcontractor_fees',
  'source_media_expense',
  'firm_management_costs',
]);

/** Load paid + payment_method from destination tables that support them. */
async function loadPaidByDestination(
  pairs: Array<{ table: string; id: string }>,
): Promise<Map<string, { paid: boolean; payment_method: FinanceExpensePaymentMethod | null }>> {
  const byTable = new Map<string, Set<string>>();
  pairs.forEach(({ table, id }) => {
    const t = String(table || '').trim();
    const destId = String(id || '').trim();
    if (!t || !destId || !PAID_DESTINATION_TABLES.has(t)) return;
    const set = byTable.get(t) || new Set<string>();
    set.add(destId);
    byTable.set(t, set);
  });
  const out = new Map<
    string,
    { paid: boolean; payment_method: FinanceExpensePaymentMethod | null }
  >();
  await Promise.all(
    [...byTable.entries()].map(async ([table, ids]) => {
      const idList = [...ids];
      if (!idList.length) return;
      const { data, error } = await supabase
        .from(table)
        .select('id, paid, payment_method')
        .in('id', idList)
        .limit(2000);
      if (error) {
        if (!/paid|payment_method|schema cache|column|does not exist/i.test(error.message || '')) {
          console.warn(`[financeExpenseCreate] paid ${table}:`, error.message || error);
        }
        return;
      }
      (data || []).forEach((row: any) => {
        const paid = Boolean(row.paid);
        out.set(`${table}:${row.id}`, {
          paid,
          payment_method: paid
            ? normalizeFinanceExpensePaymentMethod(row.payment_method)
            : null,
        });
      });
    }),
  );
  return out;
}

/** Future recurring payments (materialized + first_only projections) for the manage page. */
export async function fetchFutureFinancePayments(): Promise<FutureFinancePaymentRow[]> {
  const selectWithPaid =
    'id, kind, destination_table, destination_id, firm_id, amount, currency_code, due_date, expense_date, category_label, vendor_label, notes, recurrence_frequency, recurrence_mode, recurrence_group_id, recurrence_end_date, paid, payment_method, new_lead_id, legacy_lead_id';
  const selectWithEnd =
    'id, kind, destination_table, destination_id, firm_id, amount, currency_code, due_date, expense_date, category_label, vendor_label, notes, recurrence_frequency, recurrence_mode, recurrence_group_id, recurrence_end_date, new_lead_id, legacy_lead_id';
  const selectBase =
    'id, kind, destination_table, destination_id, firm_id, amount, currency_code, due_date, expense_date, category_label, vendor_label, notes, recurrence_frequency, recurrence_mode, recurrence_group_id, new_lead_id, legacy_lead_id';
  let { data, error } = await supabase
    .from('finance_expense_entries')
    .select(selectWithPaid)
    .not('recurrence_frequency', 'is', null)
    .limit(4000);
  if (error && /paid|payment_method|schema cache|column/i.test(error.message || '')) {
    ({ data, error } = await supabase
      .from('finance_expense_entries')
      .select(selectWithEnd)
      .not('recurrence_frequency', 'is', null)
      .limit(4000));
  }
  if (error && /recurrence_end_date|schema cache|column/i.test(error.message || '')) {
    ({ data, error } = await supabase
      .from('finance_expense_entries')
      .select(selectBase)
      .not('recurrence_frequency', 'is', null)
      .limit(4000));
  }
  if (error) {
    if (/due_date|recurrence_|schema cache|does not exist/i.test(error.message || '')) {
      return [];
    }
    throw error;
  }

  const firmCostIds = (data || [])
    .filter((row: any) => String(row.destination_table || '') === 'firm_management_costs')
    .map((row: any) => String(row.destination_id));
  const { marketingIds: marketingFirmCostIds, firmIdByCostId } =
    await loadFirmManagementCostMeta(firmCostIds);

  const destPairs = (data || []).map((row: any) => ({
    table: String(row.destination_table || ''),
    id: String(row.destination_id || ''),
  }));
  const [includeVatByDest, paidByDest] = await Promise.all([
    loadIncludeVatByDestination(destPairs),
    loadPaidByDestination(destPairs),
  ]);

  const firmIds = [
    ...new Set(
      [
        ...(data || []).map((row: any) => (row.firm_id != null ? String(row.firm_id) : '')),
        ...firmIdByCostId.values(),
      ].filter(Boolean),
    ),
  ];
  const firmImageById = new Map<string, string>();
  if (firmIds.length) {
    const { data: firms, error: firmsError } = await supabase
      .from('firms')
      .select('id, profile_image_url')
      .in('id', firmIds)
      .limit(2000);
    if (firmsError) {
      console.warn('[financeExpenseCreate] firm images:', firmsError.message || firmsError);
    } else {
      (firms || []).forEach((firm: any) => {
        const url = String(firm.profile_image_url || '').trim();
        if (url) firmImageById.set(String(firm.id), url);
      });
    }
  }

  const today = todayIsoLocal();
  const rows: FutureFinancePaymentRow[] = [];
  const groups = new Map<string, any[]>();

  (data || []).forEach((row: any) => {
    const frequency = normalizeRecurrenceFrequency(row.recurrence_frequency);
    if (!frequency) return;
    const groupId =
      row.recurrence_group_id != null ? String(row.recurrence_group_id) : `entry:${row.id}`;
    const list = groups.get(groupId) || [];
    list.push(row);
    groups.set(groupId, list);
  });

  for (const [groupId, groupRows] of groups) {
    const sorted = [...groupRows].sort((a, b) => {
      const da =
        (a.due_date != null ? String(a.due_date).slice(0, 10) : '') ||
        (a.expense_date != null ? String(a.expense_date).slice(0, 10) : '');
      const db =
        (b.due_date != null ? String(b.due_date).slice(0, 10) : '') ||
        (b.expense_date != null ? String(b.expense_date).slice(0, 10) : '');
      return da.localeCompare(db);
    });
    const template = sorted[0];
    const frequency = normalizeRecurrenceFrequency(template.recurrence_frequency)!;
    const mode = normalizeRecurrenceMode(template.recurrence_mode);
    const endDate =
      template.recurrence_end_date != null
        ? String(template.recurrence_end_date).slice(0, 10)
        : null;
    const resolveKind = (row: any) =>
      resolveFinanceDisplayKind({
        kind: row.kind,
        destinationTable: row.destination_table,
        destinationId: row.destination_id,
        categoryLabel: row.category_label,
        marketingFirmCostIds,
      });
    const resolveCategory = (row: any, kind: FinanceExpenseKind) => {
      if (kind === 'marketing' && String(row.destination_table || '') === 'firm_management_costs') {
        return 'Management expense';
      }
      return row.category_label != null ? String(row.category_label) : null;
    };
    const resolveIncludeVat = (table: string, destId: string) =>
      includeVatByDest.get(`${table}:${destId}`) === true;
    const resolvePaid = (row: any) => {
      const destTable = String(row.destination_table || '');
      const destId = String(row.destination_id || '');
      const fromDest = paidByDest.get(`${destTable}:${destId}`);
      const registryHasPaid = Object.prototype.hasOwnProperty.call(row, 'paid');
      const paid = registryHasPaid ? Boolean(row.paid) : Boolean(fromDest?.paid);
      const payment_method = paid
        ? normalizeFinanceExpensePaymentMethod(
            row.payment_method != null ? row.payment_method : fromDest?.payment_method,
          )
        : null;
      return { paid, payment_method };
    };

    if (mode === 'generate_future' || sorted.length > 1) {
      sorted.forEach((row) => {
        const due =
          (row.due_date != null ? String(row.due_date).slice(0, 10) : '') ||
          (row.expense_date != null ? String(row.expense_date).slice(0, 10) : '');
        if (!due || due < today) return;
        if (endDate && due >= endDate) return;
        const kind = resolveKind(row);
        const destTable = String(row.destination_table);
        const destId = String(row.destination_id);
        const firmId =
          (row.firm_id != null ? String(row.firm_id) : null) ||
          firmIdByCostId.get(destId) ||
          null;
        const expenseDate =
          row.expense_date != null ? String(row.expense_date).slice(0, 10) : due;
        const paidMeta = resolvePaid(row);
        rows.push({
          listKey: `entry:${row.id}`,
          entryId: Number(row.id),
          groupId,
          kind,
          destination_table: destTable,
          destination_id: destId,
          firm_id: firmId,
          firm_image_url: firmId ? firmImageById.get(firmId) || null : null,
          vendor_label: row.vendor_label != null ? String(row.vendor_label) : null,
          lead_number: null,
          category_label: resolveCategory(row, kind),
          due_date: due,
          expense_date: expenseDate,
          amount: Number(row.amount) || 0,
          include_vat: resolveIncludeVat(destTable, destId),
          paid: paidMeta.paid,
          payment_method: paidMeta.payment_method,
          currency_code: row.currency_code != null ? String(row.currency_code) : null,
          frequency,
          mode,
          end_date: endDate,
          isProjected: false,
          documents: [],
        });
      });
      continue;
    }

    // first_only: project remaining horizon from the template anchor
    const anchor =
      (template.due_date != null ? String(template.due_date).slice(0, 10) : '') ||
      (template.expense_date != null ? String(template.expense_date).slice(0, 10) : '');
    if (!parseIsoDateParts(anchor)) continue;
    const kind = resolveKind(template);
    const destTable = String(template.destination_table);
    const destId = String(template.destination_id);
    const firmId =
      (template.firm_id != null ? String(template.firm_id) : null) ||
      firmIdByCostId.get(destId) ||
      null;
    const firmImageUrl = firmId ? firmImageById.get(firmId) || null : null;
    const includeVat = resolveIncludeVat(destTable, destId);
    const paidMeta = resolvePaid(template);
    const templateExpenseDate =
      template.expense_date != null ? String(template.expense_date).slice(0, 10) : null;
    const horizon = FINANCE_EXPENSE_RECURRENCE_HORIZON[frequency];
    for (let i = 0; i < horizon; i += 1) {
      const due = shiftFinanceExpenseDueDate(anchor, i, frequency);
      if (due < today) continue;
      if (endDate && due >= endDate) break;
      const isFirst = i === 0 && anchor >= today;
      const isProjected = !(isFirst && String(template.due_date || '').slice(0, 10) === due);
      rows.push({
        listKey: isFirst ? `entry:${template.id}` : `projected:${groupId}:${due}`,
        entryId: Number(template.id),
        groupId,
        kind,
        destination_table: destTable,
        destination_id: destId,
        firm_id: firmId,
        firm_image_url: firmImageUrl,
        vendor_label: template.vendor_label != null ? String(template.vendor_label) : null,
        lead_number: null,
        category_label: resolveCategory(template, kind),
        due_date: due,
        expense_date: templateExpenseDate || due,
        amount: Number(template.amount) || 0,
        include_vat: includeVat,
        // Projected rows are not yet persisted — paid only applies to the materialized occurrence.
        paid: isProjected ? false : paidMeta.paid,
        payment_method: isProjected ? null : paidMeta.payment_method,
        currency_code: template.currency_code != null ? String(template.currency_code) : null,
        frequency,
        mode,
        end_date: endDate,
        isProjected,
        documents: [],
      });
    }
  }

  const entryIds = [
    ...new Set(rows.map((row) => row.entryId).filter((id) => Number.isFinite(id) && id > 0)),
  ];
  if (entryIds.length) {
    const docsByEntry = await fetchFinanceExpenseDocumentsForEntries(entryIds);
    rows.forEach((row) => {
      row.documents = docsByEntry.get(row.entryId) || [];
    });
  }

  return rows.sort((a, b) => a.due_date.localeCompare(b.due_date) || a.listKey.localeCompare(b.listKey));
}

async function updateDestinationExpenseAmount(
  destinationTable: string,
  destinationId: string,
  amount: number,
): Promise<void> {
  const column = DESTINATION_AMOUNT_NIS_TABLES.has(destinationTable) ? 'amount_nis' : 'amount';
  const { error } = await supabase
    .from(destinationTable)
    .update({ [column]: amount })
    .eq('id', destinationId);
  if (error) throw error;
}

/** Update amount for one future payment (and its destination expense). */
export async function updateFutureFinancePaymentAmount(input: {
  entryId: number;
  destinationTable: string;
  destinationId: string;
  amount: number;
}): Promise<void> {
  const amount = Number(input.amount);
  if (!Number.isFinite(amount) || amount < 0) throw new Error('Enter a valid amount');
  await updateDestinationExpenseAmount(input.destinationTable, input.destinationId, amount);
  const { error } = await supabase
    .from('finance_expense_entries')
    .update({ amount, updated_at: new Date().toISOString() })
    .eq('id', input.entryId);
  if (error) throw error;
}

/** Mark a materialized future payment paid / unpaid (registry + destination when supported). */
export async function updateFutureFinancePaymentPaid(input: {
  entryId: number;
  kind: FinanceExpenseKind;
  destinationTable: string;
  destinationId: string;
  paid: boolean;
  paymentMethod?: FinanceExpensePaymentMethod | null;
}): Promise<void> {
  const paid = Boolean(input.paid);
  const paymentMethod = paid
    ? normalizeFinanceExpensePaymentMethod(input.paymentMethod)
    : null;
  const patch: Record<string, unknown> = {
    paid,
    payment_method: paymentMethod,
    updated_at: new Date().toISOString(),
  };
  const { error } = await supabase
    .from('finance_expense_entries')
    .update(patch)
    .eq('id', input.entryId);
  if (error) {
    if (/paid|payment_method|schema cache|column/i.test(error.message || '')) {
      throw new Error(
        'Run sql/2026-12-02_finance_expense_entries_paid.sql to enable paid on future payments',
      );
    }
    throw error;
  }

  if (financeExpenseKindSupportsPaid(input.kind)) {
    await updateFinanceExpensePaid(
      {
        id: input.entryId,
        listKey: `${input.destinationTable}:${input.destinationId}`,
        created_at: '',
        kind: input.kind,
        destination_table: input.destinationTable,
        destination_id: input.destinationId,
        expense_date: null,
        amount: 0,
        include_vat: false,
        paid,
        payment_method: paymentMethod,
        currency_code: null,
        firm_id: null,
        firm_image_url: null,
        new_lead_id: null,
        legacy_lead_id: null,
        category_label: null,
        vendor_label: null,
        lead_number: null,
        notes: null,
        due_date: null,
        recurrence_frequency: null,
        recurrence_mode: null,
        recurrence_group_id: null,
        created_by: null,
        created_by_name: null,
        created_by_photo: null,
        documents: [],
      },
      { paid, paymentMethod },
    );
  }
}

/** Apply the same amount to many future payments (by entry id, deduped). */
export async function bulkUpdateFutureFinancePaymentAmounts(
  rows: Array<Pick<FutureFinancePaymentRow, 'entryId' | 'destination_table' | 'destination_id'>>,
  amount: number,
): Promise<number> {
  const unique = new Map<number, { destination_table: string; destination_id: string }>();
  rows.forEach((row) => {
    if (!unique.has(row.entryId)) {
      unique.set(row.entryId, {
        destination_table: row.destination_table,
        destination_id: row.destination_id,
      });
    }
  });
  let updated = 0;
  for (const [entryId, dest] of unique) {
    await updateFutureFinancePaymentAmount({
      entryId,
      destinationTable: dest.destination_table,
      destinationId: dest.destination_id,
      amount,
    });
    updated += 1;
  }
  return updated;
}

function futurePaymentDeleteStub(row: {
  id: number | string;
  kind: FinanceExpenseKind;
  destination_table: string;
  destination_id: string;
  expense_date?: string | null;
  due_date?: string | null;
  amount?: number;
  currency_code?: string | null;
  category_label?: string | null;
  vendor_label?: string | null;
  lead_number?: string | null;
  frequency?: FinanceExpenseRecurrenceFrequency | null;
  mode?: FinanceExpenseRecurrenceMode | null;
  groupId?: string | null;
}): FinanceExpenseEntryRow {
  return {
    id: Number(row.id),
    listKey: `${row.destination_table}:${row.destination_id}`,
    created_at: '',
    kind: row.kind,
    destination_table: row.destination_table,
    destination_id: row.destination_id,
    expense_date: row.expense_date ? String(row.expense_date).slice(0, 10) : null,
    amount: Number(row.amount) || 0,
    include_vat: false,
    paid: false,
    paid_at: null,
    payment_method: null,
    lead_paid_by: null,
    important: false,
    currency_code: row.currency_code || null,
    firm_id: null,
    firm_image_url: null,
    new_lead_id: null,
    legacy_lead_id: null,
    category_label: row.category_label || null,
    vendor_label: row.vendor_label || null,
    lead_number: row.lead_number || null,
    notes: null,
    due_date: row.due_date ? String(row.due_date).slice(0, 10) : null,
    recurrence_frequency: row.frequency || null,
    recurrence_mode: row.mode || null,
    recurrence_group_id: row.groupId || null,
    created_by: null,
    created_by_name: null,
    created_by_photo: null,
    documents: [],
  };
}

/** Stop a series from a date: end projections + delete materialized rows on/after that date. */
export async function stopFutureFinancePaymentsFromDate(input: {
  groupId: string;
  fromDate: string;
}): Promise<{ deleted: number }> {
  const fromDate = String(input.fromDate || '').trim().slice(0, 10);
  if (!parseIsoDateParts(fromDate)) throw new Error('Choose a valid stop date');

  const isSynthetic = input.groupId.startsWith('entry:');
  const entryId = isSynthetic ? Number(input.groupId.slice('entry:'.length)) : null;

  let data: any[] | null = null;
  let error: { message?: string } | null = null;
  if (isSynthetic && Number.isFinite(entryId)) {
    const res = await supabase
      .from('finance_expense_entries')
      .select('id, kind, destination_table, destination_id, due_date, expense_date, recurrence_group_id')
      .eq('id', entryId)
      .limit(1);
    data = res.data;
    error = res.error;
  } else {
    const res = await supabase
      .from('finance_expense_entries')
      .select('id, kind, destination_table, destination_id, due_date, expense_date, recurrence_group_id')
      .eq('recurrence_group_id', input.groupId)
      .limit(2000);
    data = res.data;
    error = res.error;
  }
  if (error) throw error;

  const toDelete = (data || []).filter((row: any) => {
    const due =
      (row.due_date != null ? String(row.due_date).slice(0, 10) : '') ||
      (row.expense_date != null ? String(row.expense_date).slice(0, 10) : '');
    return due && due >= fromDate;
  });

  for (const row of toDelete) {
    await deleteFinanceExpense(
      futurePaymentDeleteStub({
        id: row.id,
        kind: row.kind as FinanceExpenseKind,
        destination_table: String(row.destination_table),
        destination_id: String(row.destination_id),
        expense_date: row.expense_date,
        due_date: row.due_date,
        groupId: row.recurrence_group_id != null ? String(row.recurrence_group_id) : input.groupId,
      }),
    );
  }

  // Stamp end date on survivors so first_only projections stop even if the template remains.
  if (isSynthetic && Number.isFinite(entryId)) {
    const { error: endErr } = await supabase
      .from('finance_expense_entries')
      .update({ recurrence_end_date: fromDate, updated_at: new Date().toISOString() })
      .eq('id', entryId);
    if (endErr && !/recurrence_end_date|schema cache|column/i.test(endErr.message || '')) {
      throw endErr;
    }
  } else {
    const { data: remaining } = await supabase
      .from('finance_expense_entries')
      .select('id')
      .eq('recurrence_group_id', input.groupId)
      .limit(500);
    if (remaining?.length) {
      const { error: endErr } = await supabase
        .from('finance_expense_entries')
        .update({ recurrence_end_date: fromDate, updated_at: new Date().toISOString() })
        .eq('recurrence_group_id', input.groupId);
      if (endErr && !/recurrence_end_date|schema cache|column/i.test(endErr.message || '')) {
        throw endErr;
      }
    }
  }

  return { deleted: toDelete.length };
}

/** Delete selected future payment rows (materialized). Projected-only selections stop from that date. */
export async function bulkRemoveFutureFinancePayments(
  rows: FutureFinancePaymentRow[],
): Promise<{ deleted: number; stoppedGroups: number }> {
  let deleted = 0;
  let stoppedGroups = 0;
  const projectedByGroup = new Map<string, string>();
  const materialized = rows.filter((row) => !row.isProjected);

  for (const row of materialized) {
    await deleteFinanceExpense(
      futurePaymentDeleteStub({
        id: row.entryId,
        kind: row.kind,
        destination_table: row.destination_table,
        destination_id: row.destination_id,
        expense_date: row.due_date,
        due_date: row.due_date,
        amount: row.amount,
        currency_code: row.currency_code,
        category_label: row.category_label,
        vendor_label: row.vendor_label,
        lead_number: row.lead_number,
        frequency: row.frequency,
        mode: row.mode,
        groupId: row.groupId,
      }),
    );
    deleted += 1;
  }

  rows
    .filter((row) => row.isProjected)
    .forEach((row) => {
      const prev = projectedByGroup.get(row.groupId);
      if (!prev || row.due_date < prev) projectedByGroup.set(row.groupId, row.due_date);
    });

  for (const [groupId, fromDate] of projectedByGroup) {
    await stopFutureFinancePaymentsFromDate({ groupId, fromDate });
    stoppedGroups += 1;
  }

  return { deleted, stoppedGroups };
}

async function createFinanceExpenseOccurrenceFromDetails(input: {
  kind: FinanceExpenseKind;
  destinationTable: string;
  details: FinanceExpenseEditDetails;
  dueDate: string;
  expenseDate: string;
  vendorLabel: string | null;
  categoryLabel: string | null;
}): Promise<{ destinationId: string; skipped: boolean } | null> {
  const details = input.details;
  const expenseDate = input.expenseDate;
  const month = expenseDate.slice(0, 7);
  const amount = Number(details.amount) || 0;
  const includeVat = Boolean(details.includeVat);
  const notes = details.notes || null;
  const vendorLabel = input.vendorLabel;
  const categoryLabel = input.categoryLabel;
  const identity: LeadFeeIdentity | null =
    details.leadType === 'legacy' && details.legacyLeadId != null
      ? { leadType: 'legacy', legacyLeadId: details.legacyLeadId }
      : details.leadType === 'new' && details.newLeadId
        ? { leadType: 'new', newLeadId: details.newLeadId }
        : null;

  const kind =
    input.kind === 'marketing' && input.destinationTable === 'firm_management_costs'
      ? 'other_firm'
      : input.kind;

  if (kind === 'lead') {
    if (!identity || !details.expenseTypeId || details.contactId == null) return null;
    const result = await createLeadFinanceExpense({
      identity,
      expenseTypeId: details.expenseTypeId,
      expenseTypeLabel: categoryLabel || 'Expense',
      amount,
      currencyId: details.currencyId,
      currencyCode: details.currencyCode,
      expenseDate,
      notes,
      includeVat,
      paidBy: details.paidBy || 'client',
      contactId: details.contactId,
      vendorLabel,
    });
    return { destinationId: result.destinationId, skipped: false };
  }

  if (kind === 'subcontractor') {
    if (!identity || !details.firmId) return null;
    const result = await createSubcontractorFinanceExpense({
      identity,
      firmId: details.firmId,
      firmName: vendorLabel || 'Firm',
      amount,
      currencyId: details.currencyId,
      currencyCode: details.currencyCode,
      notes,
      expenseDate,
      includeVat,
    });
    return { destinationId: result.destinationId, skipped: false };
  }

  if (kind === 'other_firm') {
    if (!details.firmId || !details.expenseTypeId) return null;
    const result = await createOtherFirmFinanceExpense({
      firmId: details.firmId,
      firmName: vendorLabel || 'Firm',
      billingMonth: month,
      amount,
      currencyCode: details.currencyCode,
      expenseTypeId: details.expenseTypeId,
      expenseTypeLabel: categoryLabel || 'Management expense',
      notes,
      includeVat,
    });
    return { destinationId: result.destinationId, skipped: false };
  }

  if (kind === 'office') {
    if (!details.firmId || !details.expenseTypeId) return null;
    const result = await createOfficeFinanceExpense({
      firmId: details.firmId,
      firmName: vendorLabel || 'Firm',
      amount,
      currencyCode: details.currencyCode,
      expenseTypeId: details.expenseTypeId,
      expenseTypeLabel: categoryLabel || 'Office',
      description: notes,
      paid: false,
      expenseDate,
      includeVat,
    });
    return { destinationId: result.destinationId, skipped: false };
  }

  if (kind === 'marketing') {
    const result = await createMarketingFinanceExpense({
      channelId: details.channelId,
      channelName: vendorLabel,
      leadSourceId: details.channelId ? null : details.leadSourceId,
      leadSourceName: details.channelId ? null : vendorLabel,
      expenseMonth: month,
      amount,
      includeVat,
      confirmUpdate: false,
    });
    if (result.needsConfirm) return { destinationId: result.destinationId, skipped: true };
    return { destinationId: result.destinationId, skipped: false };
  }

  if (kind === 'rent') {
    if (details.rentOfficeId == null) return null;
    const result = await createRentFinanceExpense({
      officeId: details.rentOfficeId,
      officeName: vendorLabel || 'Office',
      expenseMonth: month,
      amount,
      includeVat,
      confirmUpdate: false,
    });
    if (result.needsConfirm) return { destinationId: result.destinationId, skipped: true };
    return { destinationId: result.destinationId, skipped: false };
  }

  if (kind === 'partner_draws') {
    if (details.employeeId == null) return null;
    const result = await createPartnerDrawFinanceExpense({
      employeeId: details.employeeId,
      employeeName: vendorLabel || 'Partner',
      expenseMonth: month,
      amount,
      includeVat,
      confirmUpdate: false,
    });
    if (result.needsConfirm) return { destinationId: result.destinationId, skipped: true };
    return { destinationId: result.destinationId, skipped: false };
  }

  if (kind === 'loan') {
    if (!details.loanId) return null;
    const result = await createLoanFinanceExpense({
      loanId: details.loanId,
      lender: vendorLabel || 'Lender',
      expenseMonth: month,
      amount,
      dueDate: input.dueDate,
      paid: false,
      notes,
      includeVat,
      confirmUpdate: false,
    });
    if (result.needsConfirm) return { destinationId: result.destinationId, skipped: true };
    return { destinationId: result.destinationId, skipped: false };
  }

  if (kind === 'paid_by_office') {
    if (!identity) return null;
    const result = await createPaidByOfficeFinanceExpense({
      identity,
      leadNumber: details.leadNumber,
      clientName: vendorLabel,
      amount,
      currencyCode: details.currencyCode,
      expenseDate,
      description: notes,
      paid: false,
      includeVat,
    });
    return { destinationId: result.destinationId, skipped: false };
  }

  return null;
}

function futurePaymentToEntryRow(
  row: FutureFinancePaymentRow,
  overrides?: Partial<FinanceExpenseEntryRow>,
): FinanceExpenseEntryRow {
  return {
    id: row.entryId,
    listKey: `${row.destination_table}:${row.destination_id}`,
    created_at: '',
    kind: row.kind,
    destination_table: row.destination_table,
    destination_id: row.destination_id,
    expense_date: row.expense_date,
    amount: row.amount,
    include_vat: row.include_vat,
    paid: Boolean(row.paid),
    paid_at: null,
    payment_method: row.payment_method || null,
    lead_paid_by: null,
    important: false,
    currency_code: row.currency_code,
    firm_id: row.firm_id,
    firm_image_url: row.firm_image_url,
    new_lead_id: null,
    legacy_lead_id: null,
    category_label: row.category_label,
    vendor_label: row.vendor_label,
    lead_number: row.lead_number,
    notes: null,
    due_date: row.due_date,
    recurrence_frequency: row.frequency,
    recurrence_mode: row.mode,
    recurrence_group_id: row.groupId.startsWith('entry:') ? null : row.groupId,
    created_by: null,
    created_by_name: null,
    created_by_photo: null,
    documents: row.documents || [],
    ...overrides,
  };
}

/**
 * Ensure a future payment row is a real destination expense (not only a projection),
 * so the full expense drawer can edit that occurrence independently.
 */
export async function materializeFutureFinancePayment(
  row: FutureFinancePaymentRow,
): Promise<FinanceExpenseEntryRow> {
  if (!row.isProjected) {
    return futurePaymentToEntryRow(row);
  }

  const { data: template, error } = await supabase
    .from('finance_expense_entries')
    .select(
      'id, kind, destination_table, destination_id, firm_id, amount, currency_code, due_date, expense_date, category_label, vendor_label, notes, recurrence_frequency, recurrence_mode, recurrence_group_id, new_lead_id, legacy_lead_id',
    )
    .eq('id', row.entryId)
    .maybeSingle();
  if (error) throw error;
  if (!template) throw new Error('Recurring series template not found');

  const frequency =
    normalizeRecurrenceFrequency(template.recurrence_frequency) || row.frequency;
  let groupId =
    template.recurrence_group_id != null
      ? String(template.recurrence_group_id)
      : row.groupId.startsWith('entry:')
        ? crypto.randomUUID()
        : row.groupId;
  if (!groupId || groupId.startsWith('entry:')) {
    groupId = crypto.randomUUID();
  }

  const { error: groupErr } = await supabase
    .from('finance_expense_entries')
    .update({
      recurrence_group_id: groupId,
      recurrence_frequency: frequency,
      recurrence_mode: 'generate_future',
      updated_at: new Date().toISOString(),
    })
    .eq('id', row.entryId);
  if (groupErr && !/recurrence_|schema cache|column/i.test(groupErr.message || '')) {
    throw groupErr;
  }

  const stub = futurePaymentDeleteStub({
    id: Number(template.id),
    kind: (template.kind as FinanceExpenseKind) || row.kind,
    destination_table: String(template.destination_table || row.destination_table),
    destination_id: String(template.destination_id || row.destination_id),
    expense_date: template.expense_date,
    due_date: template.due_date,
    amount: Number(template.amount) || row.amount,
    currency_code:
      template.currency_code != null ? String(template.currency_code) : row.currency_code,
    category_label:
      template.category_label != null ? String(template.category_label) : row.category_label,
    vendor_label:
      template.vendor_label != null ? String(template.vendor_label) : row.vendor_label,
    frequency,
    mode: 'generate_future',
    groupId,
  });
  const details = await fetchFinanceExpenseEditDetails(stub);
  const monthKeyed = FINANCE_EXPENSE_MONTH_KEYED_KINDS.includes(row.kind);
  const dueDate = String(row.due_date).slice(0, 10);
  const expenseDate = monthKeyed ? `${dueDate.slice(0, 7)}-01` : dueDate;

  const created = await createFinanceExpenseOccurrenceFromDetails({
    kind: row.kind,
    destinationTable: row.destination_table,
    details,
    dueDate,
    expenseDate,
    vendorLabel: row.vendor_label,
    categoryLabel: row.category_label,
  });
  if (!created) {
    throw new Error('Could not create this payment for editing');
  }

  const stampKind =
    row.kind === 'marketing' && row.destination_table === 'firm_management_costs'
      ? 'other_firm'
      : row.kind;
  const destTable = KIND_TABLE[stampKind];

  // Even if the month already existed (skipped insert), attach it to this series and open it.
  await stampFinanceExpenseRecurrence({
    kind: stampKind,
    destinations: [
      {
        destinationId: created.destinationId,
        dueDate,
        expenseDate,
      },
    ],
    frequency,
    mode: 'generate_future',
    groupId,
  });

  const { data: entry } = await supabase
    .from('finance_expense_entries')
    .select('id, paid, payment_method, amount, include_vat')
    .eq('destination_table', destTable)
    .eq('destination_id', String(created.destinationId))
    .maybeSingle();

  return futurePaymentToEntryRow(row, {
    id: entry?.id != null ? Number(entry.id) : 0,
    listKey: `${destTable}:${created.destinationId}`,
    kind: row.kind,
    destination_table: destTable,
    destination_id: String(created.destinationId),
    expense_date: expenseDate,
    due_date: dueDate,
    amount: entry?.amount != null ? Number(entry.amount) : row.amount,
    include_vat:
      entry?.include_vat != null ? Boolean(entry.include_vat) : row.include_vat,
    paid: Boolean(entry?.paid),
    payment_method: normalizeFinanceExpensePaymentMethod(entry?.payment_method),
    recurrence_frequency: frequency,
    recurrence_mode: 'generate_future',
    recurrence_group_id: groupId,
    documents: [],
  });
}

/**
 * Append another horizon (~2 years) of materialized payments after the series' last due date.
 * Clears any stop date so projections continue as well.
 */
export async function extendFutureFinancePaymentSeries(input: {
  groupId: string;
  /** Extra periods; defaults to FINANCE_EXPENSE_RECURRENCE_HORIZON for the series frequency. */
  extraCount?: number;
}): Promise<{ created: number; skipped: number }> {
  const isSynthetic = input.groupId.startsWith('entry:');
  const entryId = isSynthetic ? Number(input.groupId.slice('entry:'.length)) : null;

  let data: any[] | null = null;
  let error: { message?: string } | null = null;
  if (isSynthetic && Number.isFinite(entryId)) {
    const res = await supabase
      .from('finance_expense_entries')
      .select(
        'id, kind, destination_table, destination_id, firm_id, amount, currency_code, due_date, expense_date, category_label, vendor_label, notes, recurrence_frequency, recurrence_mode, recurrence_group_id, recurrence_end_date, new_lead_id, legacy_lead_id',
      )
      .eq('id', entryId)
      .limit(1);
    data = res.data;
    error = res.error;
  } else {
    const res = await supabase
      .from('finance_expense_entries')
      .select(
        'id, kind, destination_table, destination_id, firm_id, amount, currency_code, due_date, expense_date, category_label, vendor_label, notes, recurrence_frequency, recurrence_mode, recurrence_group_id, recurrence_end_date, new_lead_id, legacy_lead_id',
      )
      .eq('recurrence_group_id', input.groupId)
      .limit(4000);
    data = res.data;
    error = res.error;
  }
  if (error) throw error;
  if (!data?.length) throw new Error('Recurring series not found');

  const sorted = [...data].sort((a, b) => {
    const da =
      (a.due_date != null ? String(a.due_date).slice(0, 10) : '') ||
      (a.expense_date != null ? String(a.expense_date).slice(0, 10) : '');
    const db =
      (b.due_date != null ? String(b.due_date).slice(0, 10) : '') ||
      (b.expense_date != null ? String(b.expense_date).slice(0, 10) : '');
    return da.localeCompare(db);
  });
  const template = sorted[sorted.length - 1];
  const frequency = normalizeRecurrenceFrequency(template.recurrence_frequency);
  if (!frequency) throw new Error('This series has no recurrence frequency');

  const lastDue =
    (template.due_date != null ? String(template.due_date).slice(0, 10) : '') ||
    (template.expense_date != null ? String(template.expense_date).slice(0, 10) : '');
  if (!parseIsoDateParts(lastDue)) throw new Error('Series has no valid due date to extend from');

  const extraCount = Math.max(
    1,
    Math.min(
      400,
      input.extraCount != null && Number.isFinite(input.extraCount)
        ? Math.floor(Number(input.extraCount))
        : FINANCE_EXPENSE_RECURRENCE_HORIZON[frequency],
    ),
  );

  let groupId =
    template.recurrence_group_id != null
      ? String(template.recurrence_group_id)
      : isSynthetic
        ? crypto.randomUUID()
        : input.groupId;
  if (!groupId || groupId.startsWith('entry:')) {
    groupId = crypto.randomUUID();
  }

  // Clear stop date and ensure every existing row shares the group id.
  const clearPatch = {
    recurrence_end_date: null as string | null,
    recurrence_group_id: groupId,
    recurrence_frequency: frequency,
    recurrence_mode: 'generate_future' as FinanceExpenseRecurrenceMode,
    updated_at: new Date().toISOString(),
  };
  if (isSynthetic && Number.isFinite(entryId)) {
    const { error: clearErr } = await supabase
      .from('finance_expense_entries')
      .update(clearPatch)
      .eq('id', entryId);
    if (clearErr && !/recurrence_end_date|schema cache|column/i.test(clearErr.message || '')) {
      throw clearErr;
    }
  } else {
    const { error: clearErr } = await supabase
      .from('finance_expense_entries')
      .update(clearPatch)
      .eq('recurrence_group_id', input.groupId);
    if (clearErr && !/recurrence_end_date|schema cache|column/i.test(clearErr.message || '')) {
      // Fallback if end_date column missing — still stamp group/mode.
      const { error: fallbackErr } = await supabase
        .from('finance_expense_entries')
        .update({
          recurrence_group_id: groupId,
          recurrence_frequency: frequency,
          recurrence_mode: 'generate_future',
          updated_at: clearPatch.updated_at,
        })
        .eq('recurrence_group_id', input.groupId);
      if (fallbackErr) throw fallbackErr;
    }
  }

  const stub = futurePaymentDeleteStub({
    id: Number(template.id),
    kind: template.kind as FinanceExpenseKind,
    destination_table: String(template.destination_table),
    destination_id: String(template.destination_id),
    expense_date: template.expense_date,
    due_date: template.due_date,
    amount: Number(template.amount) || 0,
    currency_code: template.currency_code != null ? String(template.currency_code) : null,
    category_label: template.category_label != null ? String(template.category_label) : null,
    vendor_label: template.vendor_label != null ? String(template.vendor_label) : null,
    frequency,
    mode: 'generate_future',
    groupId,
  });
  const details = await fetchFinanceExpenseEditDetails(stub);
  const monthKeyed = FINANCE_EXPENSE_MONTH_KEYED_KINDS.includes(stub.kind);
  const seenMonths = new Set<string>();
  sorted.forEach((row) => {
    const d =
      (row.due_date != null ? String(row.due_date).slice(0, 10) : '') ||
      (row.expense_date != null ? String(row.expense_date).slice(0, 10) : '');
    if (d) seenMonths.add(d.slice(0, 7));
  });

  const destinations: Array<{ destinationId: string; dueDate: string; expenseDate: string }> = [];
  let created = 0;
  let skipped = 0;

  for (let i = 1; i <= extraCount; i += 1) {
    const dueDate = shiftFinanceExpenseDueDate(lastDue, i, frequency);
    const expenseDate = monthKeyed ? `${dueDate.slice(0, 7)}-01` : dueDate;
    if (monthKeyed) {
      const month = expenseDate.slice(0, 7);
      if (seenMonths.has(month)) {
        skipped += 1;
        continue;
      }
      seenMonths.add(month);
    }
    const result = await createFinanceExpenseOccurrenceFromDetails({
      kind: stub.kind,
      destinationTable: stub.destination_table,
      details,
      dueDate,
      expenseDate,
      vendorLabel: stub.vendor_label,
      categoryLabel: stub.category_label,
    });
    if (!result) {
      skipped += 1;
      continue;
    }
    if (result.skipped) {
      skipped += 1;
      continue;
    }
    destinations.push({
      destinationId: result.destinationId,
      dueDate,
      expenseDate,
    });
    created += 1;
  }

  if (destinations.length) {
    const stampKind =
      stub.kind === 'marketing' && stub.destination_table === 'firm_management_costs'
        ? 'other_firm'
        : stub.kind;
    await stampFinanceExpenseRecurrence({
      kind: stampKind,
      destinations,
      frequency,
      mode: 'generate_future',
      groupId,
    });
  }

  if (!created && !skipped) {
    throw new Error('Could not extend this series — missing fields on the template expense');
  }

  return { created, skipped };
}

/** Extend each unique series in the selection by another ~2-year horizon. */
export async function bulkExtendFutureFinancePayments(
  rows: FutureFinancePaymentRow[],
): Promise<{ created: number; skipped: number; series: number }> {
  const byGroup = new Map<string, FutureFinancePaymentRow>();
  rows.forEach((row) => {
    if (!byGroup.has(row.groupId)) byGroup.set(row.groupId, row);
  });
  let created = 0;
  let skipped = 0;
  for (const row of byGroup.values()) {
    const result = await extendFutureFinancePaymentSeries({ groupId: row.groupId });
    created += result.created;
    skipped += result.skipped;
  }
  return { created, skipped, series: byGroup.size };
}

/**
 * Occurrence dates for a recurring save. `first_only` returns just the due date;
 * `generate_future` returns the full horizon (weekly×104 / monthly×24 / yearly×5 ≈ 2+ years).
 * Month-keyed kinds collapse duplicates to unique YYYY-MM months.
 */
export function buildFinanceExpenseRecurrenceDates(input: {
  dueDate: string;
  frequency: FinanceExpenseRecurrenceFrequency;
  mode: FinanceExpenseRecurrenceMode;
  kind: FinanceExpenseKind;
}): string[] {
  const due = String(input.dueDate || '').trim().slice(0, 10);
  if (!parseIsoDateParts(due)) throw new Error('Choose a valid due date');
  const count =
    input.mode === 'generate_future' ? FINANCE_EXPENSE_RECURRENCE_HORIZON[input.frequency] : 1;
  const dates: string[] = [];
  const seenMonths = new Set<string>();
  const monthKeyed = FINANCE_EXPENSE_MONTH_KEYED_KINDS.includes(input.kind);
  for (let i = 0; i < count; i += 1) {
    const next = shiftFinanceExpenseDueDate(due, i, input.frequency);
    if (monthKeyed) {
      const month = next.slice(0, 7);
      if (seenMonths.has(month)) continue;
      seenMonths.add(month);
      dates.push(`${month}-01`);
    } else {
      dates.push(next);
    }
  }
  return dates;
}

/** Persist due_date on registry rows (one-time expenses). */
export async function stampFinanceExpenseDueDates(input: {
  kind: FinanceExpenseKind;
  destinations: Array<{ destinationId: string | number; dueDate: string }>;
}): Promise<void> {
  const table = KIND_TABLE[input.kind];
  for (const dest of input.destinations) {
    const due = String(dest.dueDate || '').trim().slice(0, 10);
    if (!due) continue;
    const { error } = await supabase
      .from('finance_expense_entries')
      .update({ due_date: due, updated_at: new Date().toISOString() })
      .eq('destination_table', table)
      .eq('destination_id', String(dest.destinationId));
    if (error) {
      console.warn('[financeExpenseCreate] stamp due date failed:', error.message || error);
    }
  }
}

export async function stampFinanceExpenseRecurrence(input: {
  kind: FinanceExpenseKind;
  destinations: Array<{ destinationId: string | number; dueDate: string; expenseDate?: string | null }>;
  frequency: FinanceExpenseRecurrenceFrequency;
  mode: FinanceExpenseRecurrenceMode;
  groupId?: string | null;
}): Promise<string> {
  const groupId = input.groupId?.trim() || crypto.randomUUID();
  const table = KIND_TABLE[input.kind];
  for (const dest of input.destinations) {
    const destinationId = String(dest.destinationId);
    const { data: existing } = await supabase
      .from('finance_expense_entries')
      .select('id')
      .eq('destination_table', table)
      .eq('destination_id', destinationId)
      .maybeSingle();

    const patch = {
      due_date: dest.dueDate,
      recurrence_frequency: input.frequency,
      recurrence_mode: input.mode,
      recurrence_group_id: groupId,
      updated_at: new Date().toISOString(),
      ...(dest.expenseDate !== undefined ? { expense_date: dest.expenseDate } : {}),
    };

    if (existing?.id != null) {
      const { error } = await supabase
        .from('finance_expense_entries')
        .update(patch)
        .eq('id', existing.id);
      if (error) {
        console.warn('[financeExpenseCreate] stamp recurrence failed:', error.message || error);
      }
      continue;
    }

    await upsertRegistry({
      kind: input.kind,
      destinationId,
      expenseDate: dest.expenseDate ?? dest.dueDate,
      amount: 0,
      currencyCode: null,
      dueDate: dest.dueDate,
      recurrenceFrequency: input.frequency,
      recurrenceMode: input.mode,
      recurrenceGroupId: groupId,
    });
  }
  return groupId;
}

export async function updateFinanceExpenseRecurrenceMeta(input: {
  row: FinanceExpenseEntryRow;
  dueDate: string | null;
  frequency: FinanceExpenseRecurrenceFrequency | null;
  mode: FinanceExpenseRecurrenceMode | null;
}): Promise<void> {
  if (!input.row.id || input.row.id <= 0) {
    await upsertRegistry({
      kind: input.row.kind,
      destinationId: input.row.destination_id,
      expenseDate: input.row.expense_date,
      amount: input.row.amount,
      currencyCode: input.row.currency_code,
      firmId: input.row.firm_id,
      newLeadId: input.row.new_lead_id,
      legacyLeadId: input.row.legacy_lead_id,
      categoryLabel: input.row.category_label,
      vendorLabel: input.row.vendor_label,
      notes: input.row.notes,
      dueDate: input.dueDate,
      recurrenceFrequency: input.frequency,
      recurrenceMode: input.mode,
      recurrenceGroupId: input.frequency ? input.row.recurrence_group_id || crypto.randomUUID() : null,
    });
    return;
  }
  const { error } = await supabase
    .from('finance_expense_entries')
    .update({
      due_date: input.dueDate,
      recurrence_frequency: input.frequency,
      recurrence_mode: input.mode,
      recurrence_group_id: input.frequency
        ? input.row.recurrence_group_id || crypto.randomUUID()
        : null,
      updated_at: new Date().toISOString(),
    })
    .eq('id', input.row.id);
  if (error) throw error;
}

export type CreateFinanceExpenseResult = {
  destinationId: string;
  entryId: number | null;
  updated?: boolean;
  needsConfirm?: boolean;
  existingAmount?: number;
};

export type CreateLeadFinanceExpenseInput = {
  identity: LeadFeeIdentity;
  expenseTypeId: string;
  expenseTypeLabel: string;
  amount: number;
  currencyId: number | null;
  currencyCode: string | null;
  expenseDate: string | null;
  notes?: string | null;
  includeVat?: boolean;
  paidBy: LeadExpensePaidBy;
  contactId: number;
  vendorLabel?: string | null;
};

export async function createLeadFinanceExpense(input: CreateLeadFinanceExpenseInput) {
  const createdBy = await currentAuthUserId();
  const row = await insertLeadExpense({
    identity: input.identity,
    expenseTypeId: input.expenseTypeId,
    amount: input.amount,
    currencyId: input.currencyId,
    expenseDate: input.expenseDate,
    notes: input.notes,
    includeVat: input.includeVat,
    paidBy: input.paidBy,
    isReimbursable: false,
    isReimbursed: false,
    contactId: input.contactId,
    createdBy,
  });
  const entryId = await upsertRegistry({
    kind: 'lead',
    destinationId: row.id,
    expenseDate: input.expenseDate,
    amount: input.amount,
    currencyCode: input.currencyCode,
    newLeadId: input.identity.leadType === 'new' ? input.identity.newLeadId : null,
    legacyLeadId: input.identity.leadType === 'legacy' ? input.identity.legacyLeadId : null,
    categoryLabel: input.expenseTypeLabel,
    vendorLabel: input.vendorLabel || null,
    notes: input.notes || null,
  });
  return { destinationId: String(row.id), entryId, updated: false };
}

export type CreateSubcontractorFinanceExpenseInput = {
  identity: LeadFeeIdentity;
  firmId: string;
  firmName: string;
  amount: number;
  currencyId: number | null;
  currencyCode: string | null;
  notes?: string | null;
  expenseDate?: string | null;
  includeVat?: boolean;
  paid?: boolean;
  paidAt?: string | null;
  paymentMethod?: FinanceExpensePaymentMethod | null;
};

export async function createSubcontractorFinanceExpense(input: CreateSubcontractorFinanceExpenseInput) {
  const createdBy = await currentAuthUserId();
  const paid = Boolean(input.paid);
  const paidAt = paid ? input.paidAt || input.expenseDate || new Date().toISOString().slice(0, 10) : null;
  const paymentMethod = paid ? normalizeFinanceExpensePaymentMethod(input.paymentMethod) : null;
  const row = await insertLeadSubcontractorFee({
    identity: input.identity,
    firmId: input.firmId,
    amount: input.amount,
    currencyId: input.currencyId,
    notes: input.notes,
    includeVat: input.includeVat,
    createdBy,
  });
  if (paid) {
    const { error: paidErr } = await supabase
      .from('lead_subcontractor_fees')
      .update({
        paid: true,
        paid_at: paidAt,
        payment_method: paymentMethod,
      })
      .eq('id', row.id);
    if (paidErr && !/payment_method|paid_at|schema cache|column/i.test(paidErr.message || '')) {
      throw paidErr;
    }
  }
  const entryId = await upsertRegistry({
    kind: 'subcontractor',
    destinationId: row.id,
    expenseDate: input.expenseDate || row.created_at.slice(0, 10),
    amount: input.amount,
    currencyCode: input.currencyCode,
    firmId: input.firmId,
    newLeadId: input.identity.leadType === 'new' ? input.identity.newLeadId : null,
    legacyLeadId: input.identity.leadType === 'legacy' ? input.identity.legacyLeadId : null,
    categoryLabel: 'Subcontractor fee',
    vendorLabel: input.firmName,
    notes: input.notes || null,
    createdBy,
  });
  if (entryId && paid) {
    await supabase
      .from('finance_expense_entries')
      .update({ paid: true, payment_method: paymentMethod, updated_at: new Date().toISOString() })
      .eq('id', entryId);
  }
  return { destinationId: String(row.id), entryId, updated: false };
}

export type CreateOtherFirmFinanceExpenseInput = {
  firmId: string;
  firmName: string;
  billingMonth: string;
  amount: number;
  currencyCode?: string | null;
  expenseTypeId: string;
  expenseTypeLabel: string;
  notes?: string | null;
  includeVat?: boolean;
  paid?: boolean;
  paidAt?: string | null;
  paymentMethod?: FinanceExpensePaymentMethod | null;
};

export async function createOtherFirmFinanceExpense(input: CreateOtherFirmFinanceExpenseInput) {
  const billing_month = monthStart(input.billingMonth);
  const currency = (input.currencyCode || FIRM_MANAGEMENT_DEFAULT_CURRENCY).trim() || 'ILS';
  const createdBy = await currentAuthUserId();
  const paid = Boolean(input.paid);
  const paidAt = paid ? input.paidAt || billing_month : null;
  const paymentMethod = paid ? normalizeFinanceExpensePaymentMethod(input.paymentMethod) : null;
  const payload: Record<string, unknown> = {
    firm_id: input.firmId,
    billing_month,
    amount: input.amount,
    currency,
    notes: input.notes?.trim() || null,
    expense_type_id: input.expenseTypeId,
    include_vat: Boolean(input.includeVat),
    created_by: createdBy,
    paid,
    paid_at: paidAt,
    payment_method: paymentMethod,
  };
  let { data, error } = await supabase
    .from('firm_management_costs')
    .insert(payload)
    .select('id')
    .single();
  if (error && /created_by|schema cache|column/i.test(error.message || '')) {
    delete payload.created_by;
    ({ data, error } = await supabase
      .from('firm_management_costs')
      .insert(payload)
      .select('id')
      .single());
  }
  if (error && /paid|payment_method|paid_at|schema cache|column/i.test(error.message || '')) {
    delete payload.paid;
    delete payload.paid_at;
    delete payload.payment_method;
    ({ data, error } = await supabase
      .from('firm_management_costs')
      .insert(payload)
      .select('id')
      .single());
  }
  if (error) throw error;
  if (!data) throw new Error('Failed to create firm expense');
  const entryId = await upsertRegistry({
    kind: 'other_firm',
    destinationId: data.id,
    expenseDate: billing_month,
    amount: input.amount,
    currencyCode: currency,
    firmId: input.firmId,
    categoryLabel: input.expenseTypeLabel,
    vendorLabel: input.firmName,
    notes: input.notes || null,
    createdBy,
  });
  if (entryId && paid) {
    await supabase
      .from('finance_expense_entries')
      .update({ paid: true, payment_method: paymentMethod, updated_at: new Date().toISOString() })
      .eq('id', entryId);
  }
  return { destinationId: String(data.id), entryId, updated: false };
}

export type CreateOfficeFinanceExpenseInput = {
  firmId: string;
  firmName: string;
  amount: number;
  currencyCode?: string | null;
  expenseTypeId: string;
  expenseTypeLabel: string;
  description?: string | null;
  paid?: boolean;
  paidAt?: string | null;
  paymentMethod?: FinanceExpensePaymentMethod | null;
  expenseDate?: string | null;
  includeVat?: boolean;
};

export async function createOfficeFinanceExpense(input: CreateOfficeFinanceExpenseInput) {
  const currency = (input.currencyCode || FIRM_MANAGEMENT_DEFAULT_CURRENCY).trim() || 'ILS';
  const paid = Boolean(input.paid);
  const paidAt = paid ? input.paidAt || new Date().toISOString().slice(0, 10) : null;
  const paymentMethod = paid ? normalizeFinanceExpensePaymentMethod(input.paymentMethod) : null;
  const createdBy = await currentAuthUserId();
  const { data, error } = await supabase
    .from('office_expenses')
    .insert({
      firm_id: input.firmId,
      amount: input.amount,
      currency,
      expense_type_id: input.expenseTypeId,
      description: input.description?.trim() || null,
      paid,
      paid_at: paidAt,
      payment_method: paymentMethod,
      include_vat: Boolean(input.includeVat),
      created_by: createdBy,
    })
    .select('id')
    .single();
  if (error) throw error;
  const entryId = await upsertRegistry({
    kind: 'office',
    destinationId: data.id,
    expenseDate: input.expenseDate || paidAt || new Date().toISOString().slice(0, 10),
    amount: input.amount,
    currencyCode: currency,
    firmId: input.firmId,
    categoryLabel: input.expenseTypeLabel,
    vendorLabel: input.firmName,
    notes: input.description || null,
  });
  return { destinationId: String(data.id), entryId, updated: false };
}

export type CreateMarketingFinanceExpenseInput = {
  /** Preferred for Finance → Add expense (media). Mutually exclusive with leadSourceId. */
  channelId?: string | null;
  channelName?: string | null;
  /** Legacy Admin path: one row per lead source × month. */
  leadSourceId?: number | null;
  leadSourceName?: string | null;
  expenseMonth: string;
  amount: number;
  includeVat?: boolean;
  paid?: boolean;
  paidAt?: string | null;
  paymentMethod?: FinanceExpensePaymentMethod | null;
  confirmUpdate?: boolean;
};

export async function findMarketingSourceMonthExpense(leadSourceId: number, expenseMonth: string) {
  const expense_month = monthStart(expenseMonth);
  const { data, error } = await supabase
    .from('source_media_expense')
    .select('id, amount')
    .eq('lead_source_id', leadSourceId)
    .eq('expense_month', expense_month)
    .maybeSingle();
  if (error) throw error;
  return data
    ? { id: Number(data.id), amount: Number(data.amount) || 0, expenseMonth: expense_month }
    : null;
}

export async function findMarketingChannelMonthExpense(channelId: string, expenseMonth: string) {
  const expense_month = monthStart(expenseMonth);
  const { data, error } = await supabase
    .from('source_media_expense')
    .select('id, amount')
    .eq('channel_id', channelId)
    .eq('expense_month', expense_month)
    .maybeSingle();
  if (error) throw error;
  return data
    ? { id: Number(data.id), amount: Number(data.amount) || 0, expenseMonth: expense_month }
    : null;
}

/**
 * Admin media rows use explicit MAX(id)+1, which leaves the identity sequence
 * behind. Finance inserts that rely on GENERATED identity then collide on
 * pk_source_media_expense. Allocate the next id the same way as Admin.
 */
async function insertSourceMediaExpenseRow(
  payload: Record<string, unknown>,
): Promise<{ id: string | number }> {
  const tryInsert = async (row: Record<string, unknown>) => {
    try {
      return await insertWithNextNumericId('source_media_expense', row);
    } catch (error: any) {
      if (error && /paid|payment_method|paid_at|schema cache|column/i.test(error.message || '')) {
        const stripped = { ...row };
        delete stripped.paid;
        delete stripped.paid_at;
        delete stripped.payment_method;
        return insertWithNextNumericId('source_media_expense', stripped);
      }
      throw error;
    }
  };
  try {
    const data = await tryInsert(payload);
    if (data?.id == null) throw new Error('Failed to create media expense');
    return data;
  } catch (error: any) {
    const msg = String(error?.message || '');
    if (error?.code === '23505' && /channel_month/i.test(msg)) {
      throw new Error('This channel already has a media expense for that month');
    }
    if (error?.code === '23505' && /lead_source_month/i.test(msg)) {
      throw new Error('This source already has a media expense for that month');
    }
    throw error;
  }
}

export async function createMarketingFinanceExpense(input: CreateMarketingFinanceExpenseInput) {
  await assertCanManageRestrictedFinanceExpenses('add marketing expenses');
  const expense_month = monthStart(input.expenseMonth);
  const channelId = input.channelId?.trim() || null;
  const leadSourceId =
    input.leadSourceId != null && Number.isFinite(Number(input.leadSourceId))
      ? Number(input.leadSourceId)
      : null;
  if (!channelId && leadSourceId == null) {
    throw new Error('Choose a channel or lead source');
  }
  if (channelId && leadSourceId != null) {
    throw new Error('Choose either a channel or a lead source, not both');
  }
  const vendorLabel = channelId
    ? (input.channelName || '').trim() || 'Channel'
    : (input.leadSourceName || '').trim() || 'Lead source';
  const categoryLabel = channelId ? 'Media expense' : 'Source media';
  const existing = channelId
    ? await findMarketingChannelMonthExpense(channelId, expense_month)
    : await findMarketingSourceMonthExpense(leadSourceId as number, expense_month);
  const createdBy = await currentAuthUserId();
  const includeVat = Boolean(input.includeVat);
  const paid = Boolean(input.paid);
  const paidAt = paid ? input.paidAt || expense_month : null;
  const paymentMethod = paid ? normalizeFinanceExpensePaymentMethod(input.paymentMethod) : null;
  const paidFields = { paid, paid_at: paidAt, payment_method: paymentMethod };

  if (existing) {
    if (!input.confirmUpdate) {
      return {
        destinationId: String(existing.id),
        entryId: null,
        updated: false,
        needsConfirm: true,
        existingAmount: existing.amount,
      };
    }
    let { error } = await supabase
      .from('source_media_expense')
      .update({ amount: input.amount, include_vat: includeVat, ...paidFields })
      .eq('id', existing.id);
    if (error && /paid|payment_method|paid_at|schema cache|column/i.test(error.message || '')) {
      ({ error } = await supabase
        .from('source_media_expense')
        .update({ amount: input.amount, include_vat: includeVat })
        .eq('id', existing.id));
    }
    if (error) throw error;
    const entryId = await upsertRegistry({
      kind: 'marketing',
      destinationId: existing.id,
      expenseDate: expense_month,
      amount: input.amount,
      currencyCode: 'ILS',
      categoryLabel,
      vendorLabel,
      createdBy,
    });
    if (entryId) {
      await supabase
        .from('finance_expense_entries')
        .update({
          paid,
          payment_method: paymentMethod,
          updated_at: new Date().toISOString(),
        })
        .eq('id', entryId);
    }
    return { destinationId: String(existing.id), entryId, updated: true, needsConfirm: false };
  }

  const insertPayload: Record<string, unknown> = {
    lead_source_id: leadSourceId,
    channel_id: channelId,
    expense_month,
    amount: input.amount,
    include_vat: includeVat,
    created_by: createdBy,
    ...paidFields,
  };
  const data = await insertSourceMediaExpenseRow(insertPayload);
  const entryId = await upsertRegistry({
    kind: 'marketing',
    destinationId: data.id,
    expenseDate: expense_month,
    amount: input.amount,
    currencyCode: 'ILS',
    categoryLabel,
    vendorLabel,
    createdBy,
  });
  if (entryId && paid) {
    await supabase
      .from('finance_expense_entries')
      .update({ paid: true, payment_method: paymentMethod, updated_at: new Date().toISOString() })
      .eq('id', entryId);
  }
  return { destinationId: String(data.id), entryId, updated: false, needsConfirm: false };
}

export type RentOfficeRecord = { id: number; name: string };

/**
 * Creates (or reactivates) an office location used by rent expenses.
 * Duplicate names are reused instead of inserting a second row.
 */
export async function createRentOffice(input: { name: string }): Promise<{
  office: RentOfficeRecord;
  alreadyExisted: boolean;
}> {
  const name = String(input.name ?? '').trim();
  if (!name) throw new Error('Enter an office name');
  if (name.length > 200) throw new Error('Office name is too long');

  const { data: existingRows, error: existingError } = await supabase
    .from('rent_offices')
    .select('id, name, is_active, sort_order')
    .ilike('name', name)
    .limit(10);
  if (existingError) throw existingError;

  const exact = (existingRows || []).find(
    (row: { name?: string | null }) =>
      String(row.name ?? '')
        .trim()
        .toLowerCase() === name.toLowerCase(),
  ) as { id: number; name: string | null; is_active: boolean | null } | undefined;

  if (exact) {
    if (!exact.is_active) {
      const { data: reactivated, error: reactivateError } = await supabase
        .from('rent_offices')
        .update({ is_active: true })
        .eq('id', exact.id)
        .select('id, name')
        .single();
      if (reactivateError) throw reactivateError;
      return {
        office: {
          id: Number(reactivated.id),
          name: String(reactivated.name || name),
        },
        alreadyExisted: false,
      };
    }
    return {
      office: { id: Number(exact.id), name: String(exact.name || name) },
      alreadyExisted: true,
    };
  }

  const { data: maxRow } = await supabase
    .from('rent_offices')
    .select('sort_order')
    .order('sort_order', { ascending: false })
    .limit(1)
    .maybeSingle();
  const sortOrder = (Number(maxRow?.sort_order) || 0) + 1;

  const { data, error } = await supabase
    .from('rent_offices')
    .insert({
      name,
      is_active: true,
      sort_order: sortOrder,
    })
    .select('id, name')
    .single();

  if (error) {
    const code = (error as { code?: string }).code;
    if (code === '23505') {
      throw new Error(`${name} already exists`);
    }
    if (code === '42703' && /created_by/i.test(error.message || '')) {
      throw new Error(
        'Office locations are missing a database column. Run sql/2026-12-07_rent_offices_created_by.sql in Supabase, then try again.',
      );
    }
    throw error;
  }

  return {
    office: { id: Number(data.id), name: String(data.name || name) },
    alreadyExisted: false,
  };
}

export type CreateRentFinanceExpenseInput = {
  officeId: number;
  officeName: string;
  expenseMonth: string;
  amount: number;
  includeVat?: boolean;
  confirmUpdate?: boolean;
};

export async function findRentOfficeMonthExpense(officeId: number, expenseMonth: string) {
  const expense_month = monthStart(expenseMonth);
  const { data, error } = await supabase
    .from('office_rent_expense')
    .select('id, amount_nis')
    .eq('office_id', officeId)
    .eq('expense_month', expense_month)
    .maybeSingle();
  if (error) throw error;
  return data
    ? { id: Number(data.id), amount: Number(data.amount_nis) || 0, expenseMonth: expense_month }
    : null;
}

export async function createRentFinanceExpense(input: CreateRentFinanceExpenseInput) {
  await assertCanManageRestrictedFinanceExpenses('add rent expenses');
  const expense_month = monthStart(input.expenseMonth);
  const existing = await findRentOfficeMonthExpense(input.officeId, expense_month);
  const createdBy = await currentAuthUserId();
  const includeVat = Boolean(input.includeVat);

  if (existing) {
    if (!input.confirmUpdate) {
      return {
        destinationId: String(existing.id),
        entryId: null,
        updated: false,
        needsConfirm: true,
        existingAmount: existing.amount,
      };
    }
    const { error } = await supabase
      .from('office_rent_expense')
      .update({ amount_nis: input.amount, include_vat: includeVat })
      .eq('id', existing.id);
    if (error) throw error;
    const entryId = await upsertRegistry({
      kind: 'rent',
      destinationId: existing.id,
      expenseDate: expense_month,
      amount: input.amount,
      currencyCode: 'ILS',
      categoryLabel: 'Rent',
      vendorLabel: input.officeName,
    });
    return { destinationId: String(existing.id), entryId, updated: true, needsConfirm: false };
  }

  const { data, error } = await supabase
    .from('office_rent_expense')
    .insert({
      office_id: input.officeId,
      expense_month,
      amount_nis: input.amount,
      include_vat: includeVat,
      created_by: createdBy,
    })
    .select('id')
    .single();
  if (error) throw error;
  const entryId = await upsertRegistry({
    kind: 'rent',
    destinationId: data.id,
    expenseDate: expense_month,
    amount: input.amount,
    currencyCode: 'ILS',
    categoryLabel: 'Rent',
    vendorLabel: input.officeName,
  });
  return { destinationId: String(data.id), entryId, updated: false, needsConfirm: false };
}

export type CreatePartnerDrawFinanceExpenseInput = {
  employeeId: number;
  employeeName: string;
  expenseMonth: string;
  amount: number;
  includeVat?: boolean;
  confirmUpdate?: boolean;
};

export async function findPartnerDrawMonthExpense(employeeId: number, expenseMonth: string) {
  const expense_month = monthStart(expenseMonth);
  const { data, error } = await supabase
    .from('partner_draw_expense')
    .select('id, amount_nis')
    .eq('employee_id', employeeId)
    .eq('expense_month', expense_month)
    .maybeSingle();
  if (error) throw error;
  return data
    ? { id: Number(data.id), amount: Number(data.amount_nis) || 0, expenseMonth: expense_month }
    : null;
}

export async function createPartnerDrawFinanceExpense(input: CreatePartnerDrawFinanceExpenseInput) {
  await assertCanManageRestrictedFinanceExpenses('add partner draws');
  const expense_month = monthStart(input.expenseMonth);
  const existing = await findPartnerDrawMonthExpense(input.employeeId, expense_month);
  const createdBy = await currentAuthUserId();
  const includeVat = Boolean(input.includeVat);

  if (existing) {
    if (!input.confirmUpdate) {
      return {
        destinationId: String(existing.id),
        entryId: null,
        updated: false,
        needsConfirm: true,
        existingAmount: existing.amount,
      };
    }
    const { error } = await supabase
      .from('partner_draw_expense')
      .update({ amount_nis: input.amount, include_vat: includeVat })
      .eq('id', existing.id);
    if (error) throw error;
    const entryId = await upsertRegistry({
      kind: 'partner_draws',
      destinationId: existing.id,
      expenseDate: expense_month,
      amount: input.amount,
      currencyCode: 'ILS',
      categoryLabel: 'Partner draws',
      vendorLabel: input.employeeName,
    });
    return { destinationId: String(existing.id), entryId, updated: true, needsConfirm: false };
  }

  const { data, error } = await supabase
    .from('partner_draw_expense')
    .insert({
      employee_id: input.employeeId,
      expense_month,
      amount_nis: input.amount,
      include_vat: includeVat,
      created_by: createdBy,
    })
    .select('id')
    .single();
  if (error) throw error;
  const entryId = await upsertRegistry({
    kind: 'partner_draws',
    destinationId: data.id,
    expenseDate: expense_month,
    amount: input.amount,
    currencyCode: 'ILS',
    categoryLabel: 'Partner draws',
    vendorLabel: input.employeeName,
  });
  return { destinationId: String(data.id), entryId, updated: false, needsConfirm: false };
}

export type LoanOption = {
  id: string;
  lender: string;
  principalNis: number;
};

/** Loans the firm is still repaying, for the picker in the add-expense drawer. */
export async function fetchActiveLoans(): Promise<LoanOption[]> {
  const { data, error } = await supabase
    .from('loans')
    .select('id, lender, principal_nis, is_active')
    .eq('is_active', true)
    .order('lender', { ascending: true });
  if (error) throw error;
  return (data || []).map((row: any) => ({
    id: String(row.id),
    lender: String(row.lender || '').trim() || 'Loan',
    principalNis: Number(row.principal_nis) || 0,
  }));
}

export type CreateLoanFinanceExpenseInput = {
  loanId: string;
  lender: string;
  expenseMonth: string;
  amount: number;
  dueDate?: string | null;
  paid?: boolean;
  paymentMethod?: FinanceExpensePaymentMethod | null;
  notes?: string | null;
  includeVat?: boolean;
  confirmUpdate?: boolean;
};

export async function findLoanMonthExpense(loanId: string, expenseMonth: string) {
  const expense_month = monthStart(expenseMonth);
  const { data, error } = await supabase
    .from('loan_payment_expense')
    .select('id, amount_nis')
    .eq('loan_id', loanId)
    .eq('expense_month', expense_month)
    .maybeSingle();
  if (error) throw error;
  return data
    ? { id: Number(data.id), amount: Number(data.amount_nis) || 0, expenseMonth: expense_month }
    : null;
}

/** One repayment per loan per month, so a second one for the same month replaces the first. */
export async function createLoanFinanceExpense(input: CreateLoanFinanceExpenseInput) {
  await assertCanManageRestrictedFinanceExpenses('add loan repayments');
  const expense_month = monthStart(input.expenseMonth);
  const existing = await findLoanMonthExpense(input.loanId, expense_month);
  const createdBy = await currentAuthUserId();
  const dueDate = input.dueDate?.trim() || null;
  const paid = Boolean(input.paid);
  const paymentMethod = paid ? normalizeFinanceExpensePaymentMethod(input.paymentMethod) : null;
  const includeVat = Boolean(input.includeVat);

  if (existing) {
    if (!input.confirmUpdate) {
      return {
        destinationId: String(existing.id),
        entryId: null,
        updated: false,
        needsConfirm: true,
        existingAmount: existing.amount,
      };
    }
    const { error } = await supabase
      .from('loan_payment_expense')
      .update({
        amount_nis: input.amount,
        due_date: dueDate,
        paid,
        payment_method: paymentMethod,
        notes: input.notes?.trim() || null,
        include_vat: includeVat,
      })
      .eq('id', existing.id);
    if (error) throw error;
    const entryId = await upsertRegistry({
      kind: 'loan',
      destinationId: existing.id,
      expenseDate: expense_month,
      amount: input.amount,
      currencyCode: 'ILS',
      categoryLabel: 'Loan repayment',
      vendorLabel: input.lender,
      notes: input.notes || null,
      dueDate,
    });
    return { destinationId: String(existing.id), entryId, updated: true, needsConfirm: false };
  }

  const { data, error } = await supabase
    .from('loan_payment_expense')
    .insert({
      loan_id: input.loanId,
      expense_month,
      amount_nis: input.amount,
      due_date: dueDate,
      paid,
      payment_method: paymentMethod,
      notes: input.notes?.trim() || null,
      include_vat: includeVat,
      created_by: createdBy,
    })
    .select('id')
    .single();
  if (error) throw error;
  const entryId = await upsertRegistry({
    kind: 'loan',
    destinationId: data.id,
    expenseDate: expense_month,
    amount: input.amount,
    currencyCode: 'ILS',
    categoryLabel: 'Loan repayment',
    vendorLabel: input.lender,
    notes: input.notes || null,
    dueDate,
  });
  return { destinationId: String(data.id), entryId, updated: false, needsConfirm: false };
}

export type CreatePaidByOfficeFinanceExpenseInput = {
  identity: LeadFeeIdentity;
  leadNumber?: string | null;
  clientName?: string | null;
  amount: number;
  currencyCode?: string | null;
  expenseDate: string;
  description?: string | null;
  paid?: boolean;
  paymentMethod?: FinanceExpensePaymentMethod | null;
  includeVat?: boolean;
};

/** A case expense the office covered because the client did not pay. */
export async function createPaidByOfficeFinanceExpense(
  input: CreatePaidByOfficeFinanceExpenseInput,
) {
  const currency = (input.currencyCode || FIRM_MANAGEMENT_DEFAULT_CURRENCY).trim() || 'ILS';
  const createdBy = await currentAuthUserId();
  const newLeadId = input.identity.leadType === 'new' ? input.identity.newLeadId : null;
  const legacyLeadId = input.identity.leadType === 'legacy' ? input.identity.legacyLeadId : null;
  const paid = Boolean(input.paid);
  const paymentMethod = paid ? normalizeFinanceExpensePaymentMethod(input.paymentMethod) : null;

  const { data, error } = await supabase
    .from('paid_by_office_expense')
    .insert({
      expense_date: input.expenseDate,
      amount: input.amount,
      currency,
      new_lead_id: newLeadId,
      legacy_lead_id: legacyLeadId,
      lead_number: input.leadNumber?.trim() || null,
      description: input.description?.trim() || null,
      paid,
      payment_method: paymentMethod,
      include_vat: Boolean(input.includeVat),
      created_by: createdBy,
    })
    .select('id')
    .single();
  if (error) throw error;

  const entryId = await upsertRegistry({
    kind: 'paid_by_office',
    destinationId: data.id,
    expenseDate: input.expenseDate,
    amount: input.amount,
    currencyCode: currency,
    newLeadId,
    legacyLeadId,
    categoryLabel: 'Paid by office',
    vendorLabel: input.clientName || input.leadNumber || null,
    notes: input.description || null,
  });
  return { destinationId: String(data.id), entryId, updated: false };
}

export async function ensureFinanceExpenseRegistry(row: FinanceExpenseEntryRow): Promise<number> {
  if (Number.isFinite(row.id) && row.id > 0) return row.id;
  const id = await upsertRegistry({
    kind: row.kind,
    destinationId: row.destination_id,
    expenseDate: row.expense_date,
    amount: row.amount,
    currencyCode: row.currency_code,
    firmId: row.firm_id,
    newLeadId: row.new_lead_id,
    legacyLeadId: row.legacy_lead_id,
    categoryLabel: row.category_label,
    vendorLabel: row.vendor_label,
    notes: row.notes,
  });
  if (!id) throw new Error('Could not attach documents. Run the finance expense SQL.');
  return id;
}

/** Flag / unflag an expense as important (registry only; creates registry row if needed). */
export async function updateFinanceExpenseImportant(
  row: FinanceExpenseEntryRow,
  important: boolean,
): Promise<{ entryId: number }> {
  if (String(row.destination_id || '').startsWith('lead_column:')) {
    throw new Error('Migrate this lead fee into a fee line before marking important');
  }
  const entryId = await ensureFinanceExpenseRegistry(row);
  const { error } = await supabase
    .from('finance_expense_entries')
    .update({
      important: Boolean(important),
      updated_at: new Date().toISOString(),
    })
    .eq('id', entryId);
  if (error) {
    if (/important|schema cache|column/i.test(error.message || '')) {
      throw new Error(
        'Run sql/2026-12-02_finance_expense_entries_important.sql to enable important flags',
      );
    }
    throw error;
  }
  return { entryId };
}

export async function ensureRegistryForKindDestination(input: {
  kind: 'lead' | 'subcontractor';
  destinationId: string | number;
  expenseDate?: string | null;
  amount?: number;
  currencyCode?: string | null;
  firmId?: string | null;
  newLeadId?: string | null;
  legacyLeadId?: number | null;
  categoryLabel?: string | null;
  vendorLabel?: string | null;
  notes?: string | null;
  createdBy?: string | null;
}): Promise<number> {
  const id = await upsertRegistry({
    kind: input.kind,
    destinationId: input.destinationId,
    expenseDate: input.expenseDate || null,
    amount: input.amount || 0,
    currencyCode: input.currencyCode || null,
    firmId: input.firmId,
    newLeadId: input.newLeadId,
    legacyLeadId: input.legacyLeadId,
    categoryLabel:
      input.categoryLabel ||
      (input.kind === 'subcontractor' ? 'Subcontractor fee' : null),
    vendorLabel: input.vendorLabel,
    notes: input.notes,
    createdBy: input.createdBy,
  });
  if (!id) throw new Error('Could not attach documents. Run the finance expense SQL.');
  return id;
}

export async function fetchFinanceDocsByDestinationIds(
  destinationTable: string,
  destinationIds: Array<string | number>,
): Promise<Map<string, { entryId: number; documents: FinanceExpenseDocumentRow[] }>> {
  const map = new Map<string, { entryId: number; documents: FinanceExpenseDocumentRow[] }>();
  const ids = [...new Set(destinationIds.map((id) => String(id)).filter(Boolean))];
  if (!ids.length) return map;
  const { data, error } = await supabase
    .from('finance_expense_entries')
    .select('id, destination_id')
    .eq('destination_table', destinationTable)
    .in('destination_id', ids);
  if (error || !data?.length) return map;
  const entryIds = data.map((row: any) => Number(row.id)).filter((n) => Number.isFinite(n) && n > 0);
  const docsMap = await fetchFinanceExpenseDocumentsForEntries(entryIds);
  data.forEach((row: any) => {
    const dest = String(row.destination_id);
    const entryId = Number(row.id);
    map.set(dest, { entryId, documents: docsMap.get(entryId) || [] });
  });
  return map;
}

export type FinanceExpenseEditDetails = {
  amount: number;
  notes: string;
  expenseDate: string | null;
  month: string | null;
  firmId: string | null;
  expenseTypeId: string | null;
  currencyId: number | null;
  currencyCode: string | null;
  contactId: number | null;
  paidBy: LeadExpensePaidBy;
  includeVat: boolean;
  paid: boolean;
  paidAt: string | null;
  paymentMethod: FinanceExpensePaymentMethod | null;
  leadSourceId: number | null;
  channelId: string | null;
  rentOfficeId: number | null;
  employeeId: number | null;
  loanId: string | null;
  dueDate: string | null;
  recurrenceFrequency: FinanceExpenseRecurrenceFrequency | null;
  recurrenceMode: FinanceExpenseRecurrenceMode | null;
  recurrenceGroupId: string | null;
  leadType: 'new' | 'legacy' | null;
  newLeadId: string | null;
  legacyLeadId: number | null;
  leadNumber: string | null;
  clientName: string | null;
};

export async function fetchFinanceExpenseEditDetails(
  row: FinanceExpenseEntryRow,
): Promise<FinanceExpenseEditDetails> {
  const base: FinanceExpenseEditDetails = {
    amount: row.amount,
    notes: row.notes || '',
    expenseDate: row.expense_date,
    month: row.expense_date ? String(row.expense_date).slice(0, 7) : null,
    firmId: row.firm_id,
    expenseTypeId: null,
    currencyId: null,
    currencyCode: row.currency_code,
    contactId: null,
    paidBy: 'client',
    includeVat: false,
    paid: false,
    paidAt: null,
    paymentMethod: null,
    leadSourceId: null,
    channelId: null,
    rentOfficeId: null,
    employeeId: null,
    loanId: null,
    dueDate: row.due_date,
    recurrenceFrequency: row.recurrence_frequency,
    recurrenceMode: row.recurrence_mode,
    recurrenceGroupId: row.recurrence_group_id,
    leadType: row.legacy_lead_id != null ? 'legacy' : row.new_lead_id ? 'new' : null,
    newLeadId: row.new_lead_id,
    legacyLeadId: row.legacy_lead_id,
    leadNumber: row.lead_number,
    clientName: row.kind === 'lead' || row.kind === 'paid_by_office' ? row.vendor_label : null,
  };

  if (row.kind === 'lead') {
    const { data, error } = await supabase
      .from('lead_expenses')
      .select(
        'amount, notes, expense_date, expense_type_id, currency_id, contact_id, paid_by, include_vat, lead_number, new_lead_id, legacy_lead_id, leads_contact:contact_id ( name )',
      )
      .eq('id', row.destination_id)
      .maybeSingle();
    if (error) throw error;
    if (data) {
      const contact = Array.isArray(data.leads_contact) ? data.leads_contact[0] : data.leads_contact;
      base.amount = Number(data.amount) || 0;
      base.notes = data.notes != null ? String(data.notes) : '';
      base.expenseDate = data.expense_date ? String(data.expense_date).slice(0, 10) : row.expense_date;
      base.expenseTypeId = data.expense_type_id != null ? String(data.expense_type_id) : null;
      base.currencyId = data.currency_id != null ? Number(data.currency_id) : null;
      base.contactId = data.contact_id != null ? Number(data.contact_id) : null;
      base.paidBy = data.paid_by === 'firm' ? 'firm' : 'client';
      base.includeVat = Boolean(data.include_vat);
      base.newLeadId = data.new_lead_id != null ? String(data.new_lead_id) : row.new_lead_id;
      base.legacyLeadId = data.legacy_lead_id != null ? Number(data.legacy_lead_id) : row.legacy_lead_id;
      base.leadNumber = data.lead_number != null ? String(data.lead_number) : row.lead_number;
      base.clientName = contact?.name != null ? String(contact.name) : row.vendor_label;
      base.leadType = base.legacyLeadId != null ? 'legacy' : 'new';
    }
  } else if (row.kind === 'subcontractor') {
    const selectWithPaid =
      'amount, notes, firm_id, currency_id, include_vat, paid, paid_at, payment_method, lead_number, new_lead_id, legacy_lead_id';
    const selectBase =
      'amount, notes, firm_id, currency_id, include_vat, lead_number, new_lead_id, legacy_lead_id';
    let { data, error } = await supabase
      .from('lead_subcontractor_fees')
      .select(selectWithPaid)
      .eq('id', row.destination_id)
      .maybeSingle();
    if (error && /paid|payment_method|paid_at|schema cache|column/i.test(error.message || '')) {
      ({ data, error } = await supabase
        .from('lead_subcontractor_fees')
        .select(selectBase)
        .eq('id', row.destination_id)
        .maybeSingle());
    }
    if (error) throw error;
    if (data) {
      base.amount = Number(data.amount) || 0;
      base.notes = data.notes != null ? String(data.notes) : '';
      base.firmId = data.firm_id != null ? String(data.firm_id) : row.firm_id;
      base.currencyId = data.currency_id != null ? Number(data.currency_id) : null;
      base.includeVat = Boolean(data.include_vat);
      base.paid = Boolean((data as any).paid);
      base.paidAt = (data as any).paid_at ? String((data as any).paid_at).slice(0, 10) : null;
      base.paymentMethod = normalizeFinanceExpensePaymentMethod((data as any).payment_method);
      base.newLeadId = data.new_lead_id != null ? String(data.new_lead_id) : row.new_lead_id;
      base.legacyLeadId = data.legacy_lead_id != null ? Number(data.legacy_lead_id) : row.legacy_lead_id;
      base.leadNumber = data.lead_number != null ? String(data.lead_number) : row.lead_number;
      base.leadType = base.legacyLeadId != null ? 'legacy' : 'new';
    }
  } else if (row.kind === 'other_firm' || isMarketingManagementFinanceRow(row)) {
    const selectWithPaid =
      'amount, notes, firm_id, currency, billing_month, expense_type_id, include_vat, paid, paid_at, payment_method';
    const selectBase =
      'amount, notes, firm_id, currency, billing_month, expense_type_id, include_vat';
    let { data, error } = await supabase
      .from('firm_management_costs')
      .select(selectWithPaid)
      .eq('id', row.destination_id)
      .maybeSingle();
    if (error && /paid|payment_method|paid_at|schema cache|column/i.test(error.message || '')) {
      ({ data, error } = await supabase
        .from('firm_management_costs')
        .select(selectBase)
        .eq('id', row.destination_id)
        .maybeSingle());
    }
    if (error) throw error;
    if (data) {
      base.amount = Number(data.amount) || 0;
      base.notes = data.notes != null ? String(data.notes) : '';
      base.firmId = data.firm_id != null ? String(data.firm_id) : row.firm_id;
      base.currencyCode = data.currency != null ? String(data.currency) : row.currency_code;
      base.month = data.billing_month ? String(data.billing_month).slice(0, 7) : base.month;
      base.expenseTypeId = data.expense_type_id != null ? String(data.expense_type_id) : null;
      base.includeVat = Boolean(data.include_vat);
      if (isMarketingManagementFinanceRow(row)) {
        base.paid = Boolean((data as any).paid);
        base.paidAt = (data as any).paid_at ? String((data as any).paid_at).slice(0, 10) : null;
        base.paymentMethod = normalizeFinanceExpensePaymentMethod((data as any).payment_method);
      }
    }
  } else if (row.kind === 'office') {
    const { data, error } = await supabase
      .from('office_expenses')
      .select(
        'amount, description, firm_id, currency, expense_type_id, paid, paid_at, payment_method, include_vat',
      )
      .eq('id', row.destination_id)
      .maybeSingle();
    if (error) throw error;
    if (data) {
      base.amount = Number(data.amount) || 0;
      base.notes = data.description != null ? String(data.description) : '';
      base.firmId = data.firm_id != null ? String(data.firm_id) : row.firm_id;
      base.currencyCode = data.currency != null ? String(data.currency) : row.currency_code;
      base.expenseTypeId = data.expense_type_id != null ? String(data.expense_type_id) : null;
      base.paid = Boolean(data.paid);
      base.paidAt = data.paid_at ? String(data.paid_at).slice(0, 10) : null;
      base.paymentMethod = normalizeFinanceExpensePaymentMethod(data.payment_method);
      base.includeVat = Boolean(data.include_vat);
    }
  } else if (row.kind === 'marketing') {
    const selectWithPaid =
      'amount, expense_month, lead_source_id, channel_id, include_vat, paid, paid_at, payment_method';
    const selectBase = 'amount, expense_month, lead_source_id, channel_id, include_vat';
    let { data, error } = await supabase
      .from('source_media_expense')
      .select(selectWithPaid)
      .eq('id', row.destination_id)
      .maybeSingle();
    if (error && /paid|payment_method|paid_at|schema cache|column/i.test(error.message || '')) {
      ({ data, error } = await supabase
        .from('source_media_expense')
        .select(selectBase)
        .eq('id', row.destination_id)
        .maybeSingle());
    }
    if (error) throw error;
    if (data) {
      base.amount = Number(data.amount) || 0;
      base.month = data.expense_month ? String(data.expense_month).slice(0, 7) : base.month;
      base.leadSourceId = data.lead_source_id != null ? Number(data.lead_source_id) : null;
      base.channelId = data.channel_id != null ? String(data.channel_id) : null;
      base.includeVat = Boolean(data.include_vat);
      base.paid = Boolean((data as any).paid);
      base.paidAt = (data as any).paid_at ? String((data as any).paid_at).slice(0, 10) : null;
      base.paymentMethod = normalizeFinanceExpensePaymentMethod((data as any).payment_method);
    }
  } else if (row.kind === 'rent') {
    const { data, error } = await supabase
      .from('office_rent_expense')
      .select('amount_nis, expense_month, office_id, include_vat')
      .eq('id', row.destination_id)
      .maybeSingle();
    if (error) throw error;
    if (data) {
      base.amount = Number(data.amount_nis) || 0;
      base.month = data.expense_month ? String(data.expense_month).slice(0, 7) : base.month;
      base.rentOfficeId = data.office_id != null ? Number(data.office_id) : null;
      base.includeVat = Boolean(data.include_vat);
    }
  } else if (row.kind === 'partner_draws') {
    const { data, error } = await supabase
      .from('partner_draw_expense')
      .select('amount_nis, expense_month, employee_id, include_vat')
      .eq('id', row.destination_id)
      .maybeSingle();
    if (error) throw error;
    if (data) {
      base.amount = Number(data.amount_nis) || 0;
      base.month = data.expense_month ? String(data.expense_month).slice(0, 7) : base.month;
      base.employeeId = data.employee_id != null ? Number(data.employee_id) : null;
      base.includeVat = Boolean(data.include_vat);
    }
  } else if (row.kind === 'loan') {
    const { data, error } = await supabase
      .from('loan_payment_expense')
      .select('amount_nis, expense_month, loan_id, due_date, paid, payment_method, notes, include_vat')
      .eq('id', row.destination_id)
      .maybeSingle();
    if (error) throw error;
    if (data) {
      base.amount = Number(data.amount_nis) || 0;
      base.month = data.expense_month ? String(data.expense_month).slice(0, 7) : base.month;
      base.loanId = data.loan_id != null ? String(data.loan_id) : null;
      base.dueDate = data.due_date ? String(data.due_date).slice(0, 10) : null;
      base.paid = Boolean(data.paid);
      base.paymentMethod = normalizeFinanceExpensePaymentMethod(data.payment_method);
      base.notes = data.notes != null ? String(data.notes) : base.notes;
      base.includeVat = Boolean(data.include_vat);
    }
  } else if (row.kind === 'paid_by_office') {
    const { data, error } = await supabase
      .from('paid_by_office_expense')
      .select(
        'amount, currency, expense_date, description, paid, payment_method, include_vat, lead_number, new_lead_id, legacy_lead_id',
      )
      .eq('id', row.destination_id)
      .maybeSingle();
    if (error) throw error;
    if (data) {
      base.amount = Number(data.amount) || 0;
      base.currencyCode = data.currency != null ? String(data.currency) : row.currency_code;
      base.expenseDate = data.expense_date ? String(data.expense_date).slice(0, 10) : row.expense_date;
      base.notes = data.description != null ? String(data.description) : '';
      base.paid = Boolean(data.paid);
      base.paymentMethod = normalizeFinanceExpensePaymentMethod(data.payment_method);
      base.includeVat = Boolean(data.include_vat);
      base.newLeadId = data.new_lead_id != null ? String(data.new_lead_id) : row.new_lead_id;
      base.legacyLeadId = data.legacy_lead_id != null ? Number(data.legacy_lead_id) : row.legacy_lead_id;
      base.leadNumber = data.lead_number != null ? String(data.lead_number) : row.lead_number;
      base.leadType = base.legacyLeadId != null ? 'legacy' : 'new';
    }
  }
  return base;
}

export async function updateFinanceExpense(input: {
  row: FinanceExpenseEntryRow;
  identity?: LeadFeeIdentity | null;
  expenseTypeId?: string | null;
  expenseTypeLabel?: string | null;
  amount: number;
  currencyId?: number | null;
  currencyCode?: string | null;
  expenseDate?: string | null;
  month?: string | null;
  notes?: string | null;
  includeVat?: boolean;
  paidBy?: LeadExpensePaidBy;
  contactId?: number | null;
  firmId?: string | null;
  firmName?: string | null;
  paid?: boolean;
  paidAt?: string | null;
  paymentMethod?: FinanceExpensePaymentMethod | null;
  leadSourceId?: number | null;
  leadSourceName?: string | null;
  channelId?: string | null;
  channelName?: string | null;
  rentOfficeId?: number | null;
  rentOfficeName?: string | null;
  employeeId?: number | null;
  employeeName?: string | null;
  loanId?: string | null;
  lender?: string | null;
  dueDate?: string | null;
  leadNumber?: string | null;
  vendorLabel?: string | null;
}): Promise<void> {
  const row = input.row;
  const updatedBy = await currentAuthUserId();
  if (row.kind === 'lead') {
    if (!input.identity) throw new Error('Choose a lead');
    if (!input.expenseTypeId) throw new Error('Choose an expense type');
    if (input.contactId == null || !Number.isFinite(input.contactId)) throw new Error('Choose a related contact');
    await updateLeadExpense({
      expenseId: Number(row.destination_id),
      identity: input.identity,
      expenseTypeId: input.expenseTypeId,
      amount: input.amount,
      currencyId: input.currencyId ?? null,
      expenseDate: input.expenseDate,
      notes: input.notes,
      includeVat: input.includeVat,
      paidBy: input.paidBy || 'client',
      isReimbursable: false,
      isReimbursed: false,
      contactId: input.contactId,
      updatedBy,
    });
    await upsertRegistry({
      kind: 'lead',
      destinationId: row.destination_id,
      expenseDate: input.expenseDate || null,
      amount: input.amount,
      currencyCode: input.currencyCode || null,
      newLeadId: input.identity.leadType === 'new' ? input.identity.newLeadId : null,
      legacyLeadId: input.identity.leadType === 'legacy' ? input.identity.legacyLeadId : null,
      categoryLabel: input.expenseTypeLabel,
      vendorLabel: input.vendorLabel || null,
      notes: input.notes,
    });
    return;
  }
  if (row.kind === 'subcontractor') {
    if (!input.identity) throw new Error('Choose a lead');
    if (!input.firmId) throw new Error('Choose a firm');
    await updateLeadSubcontractorFee({
      feeId: Number(row.destination_id),
      firmId: input.firmId,
      amount: input.amount,
      currencyId: input.currencyId ?? null,
      notes: input.notes,
      includeVat: input.includeVat,
      updatedBy,
    });
    const paid = Boolean(input.paid);
    const paidAt = paid ? input.paidAt || input.expenseDate || null : null;
    const paymentMethod = paid ? normalizeFinanceExpensePaymentMethod(input.paymentMethod) : null;
    const { error: paidErr } = await supabase
      .from('lead_subcontractor_fees')
      .update({
        paid,
        paid_at: paidAt,
        payment_method: paymentMethod,
      })
      .eq('id', row.destination_id);
    if (paidErr && !/payment_method|paid_at|schema cache|column/i.test(paidErr.message || '')) {
      throw paidErr;
    }
    await upsertRegistry({
      kind: 'subcontractor',
      destinationId: row.destination_id,
      expenseDate: input.expenseDate || row.expense_date,
      amount: input.amount,
      currencyCode: input.currencyCode || null,
      firmId: input.firmId,
      newLeadId: input.identity.leadType === 'new' ? input.identity.newLeadId : null,
      legacyLeadId: input.identity.leadType === 'legacy' ? input.identity.legacyLeadId : null,
      categoryLabel: 'Subcontractor fee',
      vendorLabel: input.firmName,
      notes: input.notes,
      createdBy: updatedBy,
    });
    if (row.id > 0) {
      await supabase
        .from('finance_expense_entries')
        .update({
          paid,
          payment_method: paymentMethod,
          updated_at: new Date().toISOString(),
        })
        .eq('id', row.id);
    }
    return;
  }
  if (row.kind === 'other_firm' || isMarketingManagementFinanceRow(row)) {
    if (!input.firmId || !input.expenseTypeId) throw new Error('Choose a firm and category');
    const billing_month = monthStart(input.month || input.expenseDate || '');
    const currency = (input.currencyCode || FIRM_MANAGEMENT_DEFAULT_CURRENCY).trim() || 'ILS';
    const categoryLabel = isMarketingManagementFinanceRow(row)
      ? 'Management expense'
      : input.expenseTypeLabel;
    const paid = isMarketingManagementFinanceRow(row) ? Boolean(input.paid) : false;
    const paidAt = paid ? input.paidAt || billing_month : null;
    const paymentMethod = paid ? normalizeFinanceExpensePaymentMethod(input.paymentMethod) : null;
    const updatePayload: Record<string, unknown> = {
      firm_id: input.firmId,
      billing_month,
      amount: input.amount,
      currency,
      notes: input.notes?.trim() || null,
      expense_type_id: input.expenseTypeId,
      include_vat: Boolean(input.includeVat),
    };
    if (isMarketingManagementFinanceRow(row)) {
      updatePayload.paid = paid;
      updatePayload.paid_at = paidAt;
      updatePayload.payment_method = paymentMethod;
    }
    let { error } = await supabase
      .from('firm_management_costs')
      .update(updatePayload)
      .eq('id', row.destination_id);
    if (
      error &&
      isMarketingManagementFinanceRow(row) &&
      /paid|payment_method|paid_at|schema cache|column/i.test(error.message || '')
    ) {
      delete updatePayload.paid;
      delete updatePayload.paid_at;
      delete updatePayload.payment_method;
      ({ error } = await supabase
        .from('firm_management_costs')
        .update(updatePayload)
        .eq('id', row.destination_id));
    }
    if (error) throw error;
    await upsertRegistry({
      kind: 'other_firm',
      destinationId: row.destination_id,
      expenseDate: billing_month,
      amount: input.amount,
      currencyCode: currency,
      firmId: input.firmId,
      categoryLabel,
      vendorLabel: input.firmName,
      notes: input.notes,
      createdBy: updatedBy,
    });
    if (row.id > 0 && isMarketingManagementFinanceRow(row)) {
      await supabase
        .from('finance_expense_entries')
        .update({
          paid,
          payment_method: paymentMethod,
          updated_at: new Date().toISOString(),
        })
        .eq('id', row.id);
    }
    return;
  }
  if (row.kind === 'office') {
    if (!input.firmId || !input.expenseTypeId) throw new Error('Choose a firm and category');
    const currency = (input.currencyCode || FIRM_MANAGEMENT_DEFAULT_CURRENCY).trim() || 'ILS';
    const paid = Boolean(input.paid);
    const paidAt = paid ? input.paidAt || input.expenseDate || null : null;
    const paymentMethod = paid ? normalizeFinanceExpensePaymentMethod(input.paymentMethod) : null;
    const { error } = await supabase
      .from('office_expenses')
      .update({
        firm_id: input.firmId,
        amount: input.amount,
        currency,
        expense_type_id: input.expenseTypeId,
        description: input.notes?.trim() || null,
        paid,
        paid_at: paidAt,
        payment_method: paymentMethod,
        include_vat: Boolean(input.includeVat),
      })
      .eq('id', row.destination_id);
    if (error) throw error;
    await upsertRegistry({
      kind: 'office',
      destinationId: row.destination_id,
      expenseDate: input.expenseDate || paidAt,
      amount: input.amount,
      currencyCode: currency,
      firmId: input.firmId,
      categoryLabel: input.expenseTypeLabel,
      vendorLabel: input.firmName,
      notes: input.notes,
    });
    return;
  }
  if (row.kind === 'rent') {
    await assertCanManageRestrictedFinanceExpenses('edit rent expenses');
    if (!input.rentOfficeId) throw new Error('Choose an office');
    const expense_month = monthStart(input.month || '');
    const { error } = await supabase
      .from('office_rent_expense')
      .update({
        office_id: input.rentOfficeId,
        expense_month,
        amount_nis: input.amount,
        include_vat: Boolean(input.includeVat),
      })
      .eq('id', row.destination_id);
    if (error) throw error;
    await upsertRegistry({
      kind: 'rent',
      destinationId: row.destination_id,
      expenseDate: expense_month,
      amount: input.amount,
      currencyCode: 'ILS',
      categoryLabel: 'Rent',
      vendorLabel: input.rentOfficeName,
    });
    return;
  }
  if (row.kind === 'partner_draws') {
    await assertCanManageRestrictedFinanceExpenses('edit partner draws');
    if (!input.employeeId) throw new Error('Choose an employee');
    const expense_month = monthStart(input.month || '');
    const { error } = await supabase
      .from('partner_draw_expense')
      .update({
        employee_id: input.employeeId,
        expense_month,
        amount_nis: input.amount,
        include_vat: Boolean(input.includeVat),
      })
      .eq('id', row.destination_id);
    if (error) throw error;
    await upsertRegistry({
      kind: 'partner_draws',
      destinationId: row.destination_id,
      expenseDate: expense_month,
      amount: input.amount,
      currencyCode: 'ILS',
      categoryLabel: 'Partner draws',
      vendorLabel: input.employeeName,
    });
    return;
  }
  if (row.kind === 'loan') {
    await assertCanManageRestrictedFinanceExpenses('edit loan repayments');
    if (!input.loanId) throw new Error('Choose a loan');
    const expense_month = monthStart(input.month || '');
    const paid = Boolean(input.paid);
    const paymentMethod = paid ? normalizeFinanceExpensePaymentMethod(input.paymentMethod) : null;
    const { error } = await supabase
      .from('loan_payment_expense')
      .update({
        loan_id: input.loanId,
        expense_month,
        amount_nis: input.amount,
        due_date: input.dueDate?.trim() || null,
        paid,
        payment_method: paymentMethod,
        notes: input.notes?.trim() || null,
        include_vat: Boolean(input.includeVat),
      })
      .eq('id', row.destination_id);
    if (error) throw error;
    await upsertRegistry({
      kind: 'loan',
      destinationId: row.destination_id,
      expenseDate: expense_month,
      amount: input.amount,
      currencyCode: 'ILS',
      categoryLabel: 'Loan repayment',
      vendorLabel: input.lender,
      notes: input.notes,
    });
    return;
  }
  if (row.kind === 'paid_by_office') {
    if (!input.identity) throw new Error('Choose a lead');
    const currency = (input.currencyCode || FIRM_MANAGEMENT_DEFAULT_CURRENCY).trim() || 'ILS';
    const newLeadId = input.identity.leadType === 'new' ? input.identity.newLeadId : null;
    const legacyLeadId = input.identity.leadType === 'legacy' ? input.identity.legacyLeadId : null;
    const expenseDate = input.expenseDate || row.expense_date;
    const paid = Boolean(input.paid);
    const paymentMethod = paid ? normalizeFinanceExpensePaymentMethod(input.paymentMethod) : null;
    const { error } = await supabase
      .from('paid_by_office_expense')
      .update({
        expense_date: expenseDate,
        amount: input.amount,
        currency,
        new_lead_id: newLeadId,
        legacy_lead_id: legacyLeadId,
        lead_number: input.leadNumber?.trim() || row.lead_number,
        description: input.notes?.trim() || null,
        paid,
        payment_method: paymentMethod,
        include_vat: Boolean(input.includeVat),
      })
      .eq('id', row.destination_id);
    if (error) throw error;
    await upsertRegistry({
      kind: 'paid_by_office',
      destinationId: row.destination_id,
      expenseDate,
      amount: input.amount,
      currencyCode: currency,
      newLeadId,
      legacyLeadId,
      categoryLabel: 'Paid by office',
      vendorLabel: input.vendorLabel || null,
      notes: input.notes,
    });
    return;
  }
  if (row.kind !== 'marketing') throw new Error('Unsupported expense type');
  await assertCanManageRestrictedFinanceExpenses('edit marketing expenses');
  const expense_month = monthStart(input.month || '');
  const channelId = input.channelId?.trim() || null;
  const leadSourceId =
    input.leadSourceId != null && Number.isFinite(Number(input.leadSourceId))
      ? Number(input.leadSourceId)
      : null;
  if (!channelId && leadSourceId == null) {
    throw new Error('Choose a channel or lead source');
  }
  if (channelId && leadSourceId != null) {
    throw new Error('Choose either a channel or a lead source, not both');
  }
  const vendorLabel = channelId
    ? (input.channelName || '').trim() || 'Channel'
    : (input.leadSourceName || '').trim() || 'Lead source';
  const categoryLabel = channelId ? 'Media expense' : 'Source media';
  const paid = Boolean(input.paid);
  const paidAt = paid ? input.paidAt || expense_month : null;
  const paymentMethod = paid ? normalizeFinanceExpensePaymentMethod(input.paymentMethod) : null;
  const updatePayload: Record<string, unknown> = {
    lead_source_id: leadSourceId,
    channel_id: channelId,
    expense_month,
    amount: input.amount,
    include_vat: Boolean(input.includeVat),
    paid,
    paid_at: paidAt,
    payment_method: paymentMethod,
  };
  let { error } = await supabase
    .from('source_media_expense')
    .update(updatePayload)
    .eq('id', row.destination_id);
  if (error && /paid|payment_method|paid_at|schema cache|column/i.test(error.message || '')) {
    delete updatePayload.paid;
    delete updatePayload.paid_at;
    delete updatePayload.payment_method;
    ({ error } = await supabase
      .from('source_media_expense')
      .update(updatePayload)
      .eq('id', row.destination_id));
  }
  if (error) throw error;
  await upsertRegistry({
    kind: 'marketing',
    destinationId: row.destination_id,
    expenseDate: expense_month,
    amount: input.amount,
    currencyCode: 'ILS',
    categoryLabel,
    vendorLabel,
    createdBy: updatedBy,
  });
  if (row.id > 0) {
    await supabase
      .from('finance_expense_entries')
      .update({
        paid,
        payment_method: paymentMethod,
        updated_at: new Date().toISOString(),
      })
      .eq('id', row.id);
  }
}

/**
 * Switch a marketing expense between media (`source_media_expense`) and
 * management (`firm_management_costs`). Keeps the same registry entry (and documents).
 */
export async function retargetMarketingFinanceExpense(input: {
  row: FinanceExpenseEntryRow;
  target: 'media' | 'management';
  amount: number;
  month: string;
  includeVat?: boolean;
  paid?: boolean;
  paidAt?: string | null;
  paymentMethod?: FinanceExpensePaymentMethod | null;
  notes?: string | null;
  /** Required when target === 'management' */
  firmId?: string | null;
  firmName?: string | null;
  expenseTypeId?: string | null;
  expenseTypeLabel?: string | null;
  currencyCode?: string | null;
  /** Required when target === 'media' (channel or source) */
  channelId?: string | null;
  channelName?: string | null;
  leadSourceId?: number | null;
  leadSourceName?: string | null;
}): Promise<{
  entryId: number;
  destinationId: string;
  destinationTable: string;
}> {
  const row = input.row;
  if (row.kind !== 'marketing' && !isMarketingManagementFinanceRow(row)) {
    throw new Error('Only marketing expenses can switch between media and management');
  }
  const currentIsManagement =
    row.destination_table === 'firm_management_costs' || isMarketingManagementFinanceRow(row);
  const targetIsManagement = input.target === 'management';
  if (currentIsManagement === targetIsManagement) {
    throw new Error('Expense is already this marketing type');
  }

  const expense_month = monthStart(input.month || row.expense_date || '');
  const createdBy = await currentAuthUserId();
  const paid = Boolean(input.paid);
  const paidAt = paid ? input.paidAt || expense_month : null;
  const paymentMethod = paid ? normalizeFinanceExpensePaymentMethod(input.paymentMethod) : null;
  const includeVat = Boolean(input.includeVat);

  let newDestinationTable: string;
  let newDestinationId: string;
  let categoryLabel: string;
  let vendorLabel: string;
  let currencyCode: string;
  let firmId: string | null = null;

  if (targetIsManagement) {
    if (!input.firmId?.trim()) throw new Error('Choose a firm');
    if (!input.expenseTypeId) throw new Error('Marketing expense type is not configured');
    const currency = (input.currencyCode || FIRM_MANAGEMENT_DEFAULT_CURRENCY).trim() || 'ILS';
    const payload: Record<string, unknown> = {
      firm_id: input.firmId,
      billing_month: expense_month,
      amount: input.amount,
      currency,
      notes: input.notes?.trim() || null,
      expense_type_id: input.expenseTypeId,
      include_vat: includeVat,
      created_by: createdBy,
      paid,
      paid_at: paidAt,
      payment_method: paymentMethod,
    };
    let { data, error } = await supabase
      .from('firm_management_costs')
      .insert(payload)
      .select('id')
      .single();
    if (error && /created_by|schema cache|column/i.test(error.message || '')) {
      delete payload.created_by;
      ({ data, error } = await supabase
        .from('firm_management_costs')
        .insert(payload)
        .select('id')
        .single());
    }
    if (error && /paid|payment_method|paid_at|schema cache|column/i.test(error.message || '')) {
      delete payload.paid;
      delete payload.paid_at;
      delete payload.payment_method;
      ({ data, error } = await supabase
        .from('firm_management_costs')
        .insert(payload)
        .select('id')
        .single());
    }
    if (error) throw error;
    if (!data) throw new Error('Failed to create management expense');
    newDestinationTable = 'firm_management_costs';
    newDestinationId = String(data.id);
    categoryLabel = input.expenseTypeLabel || 'Management expense';
    vendorLabel = (input.firmName || '').trim() || 'Firm';
    currencyCode = currency;
    firmId = input.firmId;
  } else {
    const channelId = input.channelId?.trim() || null;
    const leadSourceId =
      input.leadSourceId != null && Number.isFinite(Number(input.leadSourceId))
        ? Number(input.leadSourceId)
        : null;
    if (!channelId && leadSourceId == null) throw new Error('Choose a channel');
    if (channelId && leadSourceId != null) {
      throw new Error('Choose either a channel or a lead source, not both');
    }
    // Avoid unique month collisions when converting into an existing media slot.
    if (channelId) {
      const existing = await findMarketingChannelMonthExpense(channelId, expense_month);
      if (existing) {
        throw new Error('This channel already has a media expense for that month');
      }
    } else if (leadSourceId != null) {
      const existing = await findMarketingSourceMonthExpense(leadSourceId, expense_month);
      if (existing) {
        throw new Error('This source already has a media expense for that month');
      }
    }
    const insertPayload: Record<string, unknown> = {
      lead_source_id: leadSourceId,
      channel_id: channelId,
      expense_month,
      amount: input.amount,
      include_vat: includeVat,
      created_by: createdBy,
      paid,
      paid_at: paidAt,
      payment_method: paymentMethod,
    };
    const data = await insertSourceMediaExpenseRow(insertPayload);
    newDestinationTable = 'source_media_expense';
    newDestinationId = String(data.id);
    categoryLabel = channelId ? 'Media expense' : 'Source media';
    vendorLabel = channelId
      ? (input.channelName || '').trim() || 'Channel'
      : (input.leadSourceName || '').trim() || 'Lead source';
    currencyCode = 'ILS';
  }

  const entryId = await ensureFinanceExpenseRegistry({
    ...row,
    kind: 'marketing',
  });

  const { error: regErr } = await supabase
    .from('finance_expense_entries')
    .update({
      kind: 'marketing',
      destination_table: newDestinationTable,
      destination_id: newDestinationId,
      expense_date: expense_month,
      amount: input.amount,
      currency_code: currencyCode,
      firm_id: firmId,
      category_label: categoryLabel,
      vendor_label: vendorLabel,
      notes: input.notes?.trim() || null,
      paid,
      payment_method: paymentMethod,
      updated_at: new Date().toISOString(),
    })
    .eq('id', entryId);
  if (regErr) throw regErr;

  // Remove the previous destination row (registry + docs stay on entryId).
  if (currentIsManagement) {
    const { error } = await supabase
      .from('firm_management_costs')
      .delete()
      .eq('id', row.destination_id);
    if (error) throw error;
  } else {
    const { error } = await supabase
      .from('source_media_expense')
      .delete()
      .eq('id', row.destination_id);
    if (error) throw error;
  }

  return {
    entryId,
    destinationId: newDestinationId,
    destinationTable: newDestinationTable,
  };
}

export async function deleteFinanceExpense(row: FinanceExpenseEntryRow): Promise<void> {
  if (row.kind === 'lead') {
    await deleteLeadExpense(Number(row.destination_id));
  } else if (row.kind === 'subcontractor') {
    await deleteLeadSubcontractorFee(Number(row.destination_id));
  } else if (row.kind === 'other_firm' || isMarketingManagementFinanceRow(row)) {
    const { error } = await supabase.from('firm_management_costs').delete().eq('id', row.destination_id);
    if (error) throw error;
  } else if (row.kind === 'office') {
    const { error } = await supabase.from('office_expenses').delete().eq('id', row.destination_id);
    if (error) throw error;
  } else if (row.kind === 'marketing') {
    const { error } = await supabase.from('source_media_expense').delete().eq('id', row.destination_id);
    if (error) throw error;
  } else if (row.kind === 'rent') {
    const { error } = await supabase.from('office_rent_expense').delete().eq('id', row.destination_id);
    if (error) throw error;
  } else if (row.kind === 'partner_draws') {
    const { error } = await supabase.from('partner_draw_expense').delete().eq('id', row.destination_id);
    if (error) throw error;
  } else if (row.kind === 'loan') {
    const { error } = await supabase.from('loan_payment_expense').delete().eq('id', row.destination_id);
    if (error) throw error;
  } else if (row.kind === 'paid_by_office') {
    const { error } = await supabase.from('paid_by_office_expense').delete().eq('id', row.destination_id);
    if (error) throw error;
  } else {
    throw new Error('Unsupported expense type');
  }
  if (row.id > 0) {
    await deleteFinanceExpenseDocumentsForEntry(row.id);
    await supabase.from('finance_expense_entries').delete().eq('id', row.id);
  } else {
    await supabase
      .from('finance_expense_entries')
      .delete()
      .eq('destination_table', row.destination_table)
      .eq('destination_id', row.destination_id);
  }
}

function shiftDateIso(dateIso: string, days: number): string {
  const dt = new Date(`${dateIso.slice(0, 10)}T12:00:00`);
  dt.setDate(dt.getDate() + days);
  const y = dt.getFullYear();
  const m = String(dt.getMonth() + 1).padStart(2, '0');
  const d = String(dt.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function localYmdFromTimestamp(value: string | null | undefined): string | null {
  if (!value) return null;
  const s = String(value).trim();
  if (!s) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const d = new Date(s);
  if (!Number.isNaN(d.getTime())) {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }
  const m = s.match(/^(\d{4}-\d{2}-\d{2})/);
  return m ? m[1] : null;
}

const MONTH_ANCHORED_DESTINATION_TABLES = new Set([
  'firm_management_costs',
  'source_media_expense',
  'office_rent_expense',
  'partner_draw_expense',
  'loan_payment_expense',
]);

function monthKeyFromIso(value: string | null | undefined): string | null {
  const day = localYmdFromTimestamp(value);
  return day ? day.slice(0, 7) : null;
}

function monthStartFromIso(value: string | null | undefined): string | null {
  const month = monthKeyFromIso(value);
  return month ? `${month}-01` : null;
}

function dayInRange(day: string | null, from: string, to: string): boolean {
  if (!day) return false;
  return Boolean((!from || day >= from) && (!to || day <= to));
}

/** Month-anchored rows match when their billing/expense month overlaps the selected range. */
function rowInDateRange(
  row: FinanceExpenseEntryRow,
  from: string,
  to: string,
  basis: FinanceExpenseDateBasis = 'record',
): boolean {
  if (!from && !to) return true;

  if (basis === 'due') {
    return dayInRange(localYmdFromTimestamp(row.due_date), from, to);
  }

  if (basis === 'payment') {
    const paymentDay =
      localYmdFromTimestamp(row.paid_at) ||
      (row.paid ? localYmdFromTimestamp(row.expense_date) : null);
    return dayInRange(paymentDay, from, to);
  }

  if (MONTH_ANCHORED_DESTINATION_TABLES.has(row.destination_table)) {
    const month = monthKeyFromIso(row.expense_date) || monthKeyFromIso(row.created_at);
    if (!month) return false;
    const fromMonth = monthKeyFromIso(from);
    const toMonth = monthKeyFromIso(to || from);
    return Boolean((!fromMonth || month >= fromMonth) && (!toMonth || month <= toMonth));
  }
  // Subcontractor fees: expense_date (registry / stamp) is the From–To source of truth.
  // Do not OR created_at — that made rows appear outside the selected range.
  if (row.destination_table === 'lead_subcontractor_fees') {
    const day =
      localYmdFromTimestamp(row.expense_date) || localYmdFromTimestamp(row.created_at);
    return dayInRange(day, from, to);
  }
  const days = [localYmdFromTimestamp(row.expense_date), localYmdFromTimestamp(row.created_at)];
  return days.some((day) => dayInRange(day, from, to));
}

function joinLabel(value: unknown, field: string): string | null {
  if (!value) return null;
  const row = Array.isArray(value) ? value[0] : value;
  const raw = row?.[field];
  return raw != null && String(raw).trim() ? String(raw).trim() : null;
}

function isoFromCurrencyJoin(value: unknown): string | null {
  if (!value) return null;
  const row = Array.isArray(value) ? value[0] : value;
  const iso = row?.iso_code != null ? String(row.iso_code).trim() : '';
  if (iso) return iso.toUpperCase();
  const name = row?.name != null ? String(row.name).trim() : '';
  return name || null;
}

function normalizeRecurrenceFrequency(
  value: unknown,
): FinanceExpenseRecurrenceFrequency | null {
  const v = String(value || '').trim();
  if (v === 'weekly' || v === 'monthly' || v === 'yearly') return v;
  return null;
}

function normalizeRecurrenceMode(value: unknown): FinanceExpenseRecurrenceMode | null {
  const v = String(value || '').trim();
  if (v === 'first_only' || v === 'generate_future') return v;
  return null;
}

function emptyEntry(partial: Omit<FinanceExpenseEntryRow, 'documents' | 'listKey' | 'created_by_name' | 'created_by_photo' | 'lead_number' | 'include_vat' | 'paid' | 'paid_at' | 'payment_method' | 'lead_paid_by' | 'important' | 'firm_image_url' | 'due_date' | 'recurrence_frequency' | 'recurrence_mode' | 'recurrence_group_id'> & {
  listKey?: string;
  created_by_name?: string | null;
  created_by_photo?: string | null;
  documents?: FinanceExpenseDocumentRow[];
  lead_number?: string | null;
  include_vat?: boolean;
  paid?: boolean;
  paid_at?: string | null;
  payment_method?: FinanceExpensePaymentMethod | null;
  lead_paid_by?: LeadExpensePaidBy | null;
  important?: boolean;
  firm_image_url?: string | null;
  due_date?: string | null;
  recurrence_frequency?: FinanceExpenseRecurrenceFrequency | null;
  recurrence_mode?: FinanceExpenseRecurrenceMode | null;
  recurrence_group_id?: string | null;
}): FinanceExpenseEntryRow {
  const leadNumber = partial.lead_number != null ? String(partial.lead_number).trim() : '';
  const paid = Boolean(partial.paid);
  const firmImage = partial.firm_image_url != null ? String(partial.firm_image_url).trim() : '';
  const due = partial.due_date != null ? String(partial.due_date).trim().slice(0, 10) : '';
  const paidAtRaw = partial.paid_at != null ? String(partial.paid_at).trim().slice(0, 10) : '';
  const leadPaidBy =
    partial.lead_paid_by === 'firm' || partial.lead_paid_by === 'client'
      ? partial.lead_paid_by
      : null;
  return {
    ...partial,
    listKey:
      partial.listKey || `${partial.destination_table}:${partial.destination_id}`,
    lead_number: leadNumber || null,
    firm_image_url: firmImage || null,
    include_vat: Boolean(partial.include_vat),
    paid,
    paid_at: paid ? paidAtRaw || null : null,
    payment_method: paid ? normalizeFinanceExpensePaymentMethod(partial.payment_method) : null,
    lead_paid_by: leadPaidBy,
    important: Boolean(partial.important),
    due_date: due || null,
    recurrence_frequency: normalizeRecurrenceFrequency(partial.recurrence_frequency),
    recurrence_mode: normalizeRecurrenceMode(partial.recurrence_mode),
    recurrence_group_id: partial.recurrence_group_id
      ? String(partial.recurrence_group_id)
      : null,
    created_by_name: partial.created_by_name ?? null,
    created_by_photo: partial.created_by_photo ?? null,
    documents: partial.documents || [],
  };
}

async function resolveCreators(
  authIds: string[],
): Promise<Map<string, { name: string; photoUrl: string | null }>> {
  const byAuth = new Map<string, { name: string; photoUrl: string | null }>();
  const ids = [...new Set(authIds.filter(Boolean))];
  if (!ids.length) return byAuth;

  const mapRows = (users: any[]) => {
    users.forEach((u: any) => {
      const empRaw = u.tenants_employee;
      const emp = Array.isArray(empRaw) ? empRaw[0] : empRaw;
      const display = String(emp?.display_name || '').trim();
      const full = String(u.full_name || '').trim();
      const firstLast = [u.first_name, u.last_name].filter(Boolean).join(' ').trim();
      const name = display || full || firstLast || String(u.email || '').trim() || '—';
      byAuth.set(String(u.auth_id), {
        name,
        photoUrl: resolveEmployeePhotoUrl(emp?.photo_url, emp?.photo),
      });
    });
  };

  const withPhoto = await supabase
    .from('users')
    .select(
      'auth_id, full_name, first_name, last_name, email, tenants_employee!employee_id(display_name, photo_url, photo)',
    )
    .in('auth_id', ids);
  if (!withPhoto.error) {
    mapRows(withPhoto.data || []);
    return byAuth;
  }

  const fallback = await supabase
    .from('users')
    .select('auth_id, full_name, first_name, last_name, email')
    .in('auth_id', ids);
  if (fallback.error) {
    console.warn('[fetchFinanceExpenseEntries] creators:', fallback.error);
    return byAuth;
  }
  mapRows(fallback.data || []);
  return byAuth;
}

function matchesSearch(row: FinanceExpenseEntryRow, search: string): boolean {
  if (!search) return true;
  const q = search.toLowerCase();
  return [row.vendor_label, row.lead_number, row.category_label, row.notes, row.created_by_name]
    .filter(Boolean)
    .some((v) => String(v).toLowerCase().includes(q));
}

/** Align registry / destination kind + category for subcontractor fee rows. */
function normalizeSubcontractorEntryFields(
  row: FinanceExpenseEntryRow,
): FinanceExpenseEntryRow {
  if (row.destination_table !== 'lead_subcontractor_fees') return row;
  return {
    ...row,
    kind: 'subcontractor',
    category_label: row.category_label?.trim() || 'Subcontractor fee',
  };
}

/**
 * Scalar `leads` / `leads_lead.subcontractor_fee` with no fee-table lines —
 * same coverage as subcontractorFeesReport (`source: 'lead_column'`).
 */
async function fetchScalarOnlySubcontractorFeeEntries(input: {
  from: string;
  to: string;
  coveredNew: Set<string>;
  coveredLegacy: Set<number>;
}): Promise<FinanceExpenseEntryRow[]> {
  const out: FinanceExpenseEntryRow[] = [];
  const PAGE = 1000;

  const applyCreatedWindow = (q: any, col: string) => {
    if (input.from) q = q.gte(col, input.from);
    if (input.to) q = q.lte(col, `${input.to}T23:59:59.999`);
    return q;
  };

  try {
    for (let fromIdx = 0; ; fromIdx += PAGE) {
      let q = supabase
        .from('leads')
        .select(
          'id, name, lead_number, created_at, subcontractor_fee, currency_id, external_firm_id, firms!leads_external_firm_id_fkey ( name, profile_image_url ), accounting_currencies!leads_currency_id_fkey ( name, iso_code )',
        )
        .gt('subcontractor_fee', 0)
        .order('created_at', { ascending: false })
        .range(fromIdx, fromIdx + PAGE - 1);
      q = applyCreatedWindow(q, 'created_at');
      const { data, error } = await q;
      if (error) {
        if (!/schema cache|does not exist|column/i.test(error.message || '')) {
          console.warn('[fetchFinanceExpenseEntries] scalar new leads:', error);
        }
        break;
      }
      const chunk = data || [];
      for (const row of chunk) {
        const id = String(row.id);
        if (input.coveredNew.has(id)) continue;
        const amount = Number(row.subcontractor_fee) || 0;
        if (!(amount > 0)) continue;
        const createdAt = String(row.created_at || '');
        out.push(
          emptyEntry({
            id: 0,
            listKey: `lead_column:new:${id}`,
            created_at: createdAt,
            kind: 'subcontractor',
            destination_table: 'lead_subcontractor_fees',
            destination_id: `lead_column:new:${id}`,
            expense_date: localYmdFromTimestamp(createdAt),
            amount,
            include_vat: false,
            currency_code: isoFromCurrencyJoin(row.accounting_currencies),
            firm_id: row.external_firm_id != null ? String(row.external_firm_id) : null,
            firm_image_url: joinLabel(row.firms, 'profile_image_url'),
            new_lead_id: id,
            legacy_lead_id: null,
            category_label: 'Subcontractor fee',
            vendor_label: joinLabel(row.firms, 'name') || (row.name != null ? String(row.name) : null),
            lead_number: row.lead_number != null ? String(row.lead_number) : null,
            notes: 'Lead record fee',
            created_by: null,
          }),
        );
      }
      if (chunk.length < PAGE) break;
    }
  } catch (err) {
    console.warn('[fetchFinanceExpenseEntries] scalar new leads:', err);
  }

  try {
    for (let fromIdx = 0; ; fromIdx += PAGE) {
      let q = supabase
        .from('leads_lead')
        .select(
          'id, name, manual_id, cdate, subcontractor_fee, currency_id, external_firm_id, firms!leads_lead_external_firm_id_fkey ( name, profile_image_url ), accounting_currencies!leads_lead_currency_id_fkey ( name, iso_code )',
        )
        .gt('subcontractor_fee', 0)
        .order('cdate', { ascending: false })
        .range(fromIdx, fromIdx + PAGE - 1);
      q = applyCreatedWindow(q, 'cdate');
      const { data, error } = await q;
      if (error) {
        if (!/schema cache|does not exist|column/i.test(error.message || '')) {
          console.warn('[fetchFinanceExpenseEntries] scalar legacy leads:', error);
        }
        break;
      }
      const chunk = data || [];
      for (const row of chunk) {
        const id = Number(row.id);
        if (!Number.isFinite(id) || input.coveredLegacy.has(id)) continue;
        const amount = Number(row.subcontractor_fee) || 0;
        if (!(amount > 0)) continue;
        const createdAt = String(row.cdate || '');
        out.push(
          emptyEntry({
            id: 0,
            listKey: `lead_column:legacy:${id}`,
            created_at: createdAt,
            kind: 'subcontractor',
            destination_table: 'lead_subcontractor_fees',
            destination_id: `lead_column:legacy:${id}`,
            expense_date: localYmdFromTimestamp(createdAt) || String(createdAt).slice(0, 10),
            amount,
            include_vat: false,
            currency_code: isoFromCurrencyJoin(row.accounting_currencies),
            firm_id: row.external_firm_id != null ? String(row.external_firm_id) : null,
            firm_image_url: joinLabel(row.firms, 'profile_image_url'),
            new_lead_id: null,
            legacy_lead_id: id,
            category_label: 'Subcontractor fee',
            vendor_label:
              joinLabel(row.firms, 'name') || (row.name != null ? String(row.name) : null),
            lead_number: row.manual_id != null ? String(row.manual_id) : null,
            notes: 'Lead record fee',
            created_by: null,
          }),
        );
      }
      if (chunk.length < PAGE) break;
    }
  } catch (err) {
    console.warn('[fetchFinanceExpenseEntries] scalar legacy leads:', err);
  }

  return out;
}

export async function fetchFinanceExpenseEntries(
  filters: FinanceExpenseListFilters = {},
): Promise<FinanceExpenseEntryRow[]> {
  const from = filters.dateFrom?.trim() || '';
  // Empty To = open-ended (do not fall back to From), so clearing dates shows full records.
  const to = filters.dateTo?.trim() || '';
  const dateBasis: FinanceExpenseDateBasis =
    filters.dateBasis === 'due' || filters.dateBasis === 'payment'
      ? filters.dateBasis
      : 'record';
  const kindFilter = filters.kind || '';
  const include = (k: FinanceExpenseKind) => {
    if (filters.hidePartnerDraws && k === 'partner_draws') return false;
    return !kindFilter || kindFilter === k;
  };

  // Record: widen created_at by a day for Israel-local "today".
  // Due / payment: widen further so rows can match on due_date / paid_at outside expense_date.
  const lookbackDays = dateBasis === 'record' ? 1 : 400;
  const lookaheadDays = dateBasis === 'record' ? 1 : 32;
  const fetchFrom = from ? shiftDateIso(from, -lookbackDays) : '';
  const fetchToExclusive = to ? shiftDateIso(to, lookaheadDays) : '';

  const dateOrCreated = (dateCol: string) => {
    if (!from && !to) return null;
    const parts: string[] = [];
    if (from && to) {
      parts.push(`and(${dateCol}.gte.${from},${dateCol}.lte.${to})`);
      parts.push(`and(created_at.gte.${fetchFrom},created_at.lt.${fetchToExclusive})`);
    } else if (from) {
      parts.push(`${dateCol}.gte.${from}`);
      parts.push(`created_at.gte.${fetchFrom}`);
    } else {
      parts.push(`${dateCol}.lte.${to}`);
      parts.push(`created_at.lt.${fetchToExclusive}`);
    }
    return parts.join(',');
  };

  const applyCreatedAt = (q: any) => {
    if (fetchFrom) q = q.gte('created_at', fetchFrom);
    if (fetchToExclusive) q = q.lt('created_at', fetchToExclusive);
    return q;
  };

  /** For billing_month / expense_month (always 1st of month): match months covered by From/To. */
  const applyMonthAnchored = (q: any, dateCol: string) => {
    if (!from && !to) return q;
    if (dateBasis !== 'record') {
      // Prefer created_at widen so due/payment filtering can run client-side.
      return applyCreatedAt(q);
    }
    const fromMonth = monthStartFromIso(from);
    const toMonth = monthStartFromIso(to || from);
    if (fromMonth) q = q.gte(dateCol, fromMonth);
    if (toMonth) q = q.lte(dateCol, toMonth);
    return q;
  };

  const safeTable = async (
    label: string,
    run: () => Promise<FinanceExpenseEntryRow[]>,
  ): Promise<FinanceExpenseEntryRow[]> => {
    try {
      return await run();
    } catch (err) {
      console.warn(`[fetchFinanceExpenseEntries] ${label}:`, err);
      return [];
    }
  };

  const tasks: Array<Promise<FinanceExpenseEntryRow[]>> = [];

  if (include('lead')) {
    tasks.push(
      safeTable('lead_expenses', async () => {
        let q = supabase
          .from('lead_expenses')
          .select(
            'id, created_at, created_by, amount, include_vat, expense_date, notes, lead_number, new_lead_id, legacy_lead_id, paid_by, payment_plan_id, legacy_payment_plan_row_id, lead_expense_types:expense_type_id ( label ), accounting_currencies:currency_id ( name, iso_code ), leads_contact:contact_id ( name )',
          )
          .order('created_at', { ascending: false })
          .limit(300);
        const orExpr = dateOrCreated('expense_date');
        if (orExpr) q = q.or(orExpr);
        const { data, error } = await q;
        if (error) throw error;
        const rawRows = data || [];
        const { byPlanId, byLegacyId } = await fetchLeadExpensePlanPaidMeta(
          rawRows.map((row: any) => ({
            payment_plan_id:
              row.payment_plan_id != null ? Number(row.payment_plan_id) : null,
            legacy_payment_plan_row_id:
              row.legacy_payment_plan_row_id != null
                ? Number(row.legacy_payment_plan_row_id)
                : null,
          })),
        );
        return rawRows.map((row: any) => {
          const planId = row.payment_plan_id != null ? Number(row.payment_plan_id) : null;
          const legacyId =
            row.legacy_payment_plan_row_id != null
              ? Number(row.legacy_payment_plan_row_id)
              : null;
          const planMeta =
            (planId != null ? byPlanId.get(planId) : undefined) ||
            (legacyId != null ? byLegacyId.get(legacyId) : undefined);
          const expensePaidBy =
            row.paid_by === 'firm' || row.paid_by === 'client'
              ? (row.paid_by as LeadExpensePaidBy)
              : planMeta?.expensePaidBy || null;
          return emptyEntry({
            id: Number(row.id),
            created_at: String(row.created_at),
            kind: 'lead',
            destination_table: 'lead_expenses',
            destination_id: String(row.id),
            expense_date: row.expense_date
              ? String(row.expense_date).slice(0, 10)
              : localYmdFromTimestamp(row.created_at),
            amount: Number(row.amount) || 0,
            include_vat: Boolean(row.include_vat),
            paid: Boolean(planMeta?.paid),
            paid_at: planMeta?.paidAt || null,
            lead_paid_by: expensePaidBy,
            currency_code: isoFromCurrencyJoin(row.accounting_currencies),
            firm_id: null,
            new_lead_id: row.new_lead_id != null ? String(row.new_lead_id) : null,
            legacy_lead_id: row.legacy_lead_id != null ? Number(row.legacy_lead_id) : null,
            category_label: joinLabel(row.lead_expense_types, 'label'),
            vendor_label: joinLabel(row.leads_contact, 'name'),
            lead_number: row.lead_number != null ? String(row.lead_number) : null,
            notes: row.notes != null ? String(row.notes) : null,
            created_by: row.created_by != null ? String(row.created_by) : null,
          });
        });
      }),
    );
  }

  if (include('subcontractor')) {
    tasks.push(
      safeTable('lead_subcontractor_fees', async () => {
        const selectWithPaid =
          'id, created_at, created_by, amount, include_vat, paid, paid_at, payment_method, notes, lead_number, new_lead_id, legacy_lead_id, firm_id, firms:firm_id ( name, profile_image_url ), accounting_currencies:currency_id ( name, iso_code )';
        const selectWithVat =
          'id, created_at, created_by, amount, include_vat, notes, lead_number, new_lead_id, legacy_lead_id, firm_id, firms:firm_id ( name, profile_image_url ), accounting_currencies:currency_id ( name, iso_code )';
        const selectBase =
          'id, created_at, created_by, amount, notes, lead_number, new_lead_id, legacy_lead_id, firm_id, firms:firm_id ( name, profile_image_url ), accounting_currencies:currency_id ( name, iso_code )';
        const PAGE = 1000;

        // Registry expense_date / due_date drive From–To for subcontractors (fee table has no expense_date).
        const registryMetaByDest = new Map<
          string,
          { expense_date: string | null; due_date: string | null }
        >();
        const registryIdsInWindow = new Set<string>();
        if (from || to) {
          try {
            let regQ = supabase
              .from('finance_expense_entries')
              .select('destination_id, expense_date, due_date')
              .eq('destination_table', 'lead_subcontractor_fees')
              .limit(2000);
            if (dateBasis === 'due') {
              if (from) regQ = regQ.gte('due_date', from);
              if (to) regQ = regQ.lte('due_date', to);
            } else if (dateBasis === 'payment') {
              regQ = regQ.eq('paid', true);
              // Fall back to expense_date window when paid_at is only on the fee row.
              if (from) regQ = regQ.gte('expense_date', from);
              if (to) regQ = regQ.lte('expense_date', to);
            } else {
              if (from) regQ = regQ.gte('expense_date', from);
              if (to) regQ = regQ.lte('expense_date', to);
            }
            const { data: regData, error: regErr } = await regQ;
            if (!regErr) {
              (regData || []).forEach((row: any) => {
                const destId = String(row.destination_id || '').trim();
                if (!destId || destId.startsWith('lead_column:')) return;
                registryIdsInWindow.add(destId);
                registryMetaByDest.set(destId, {
                  expense_date: row.expense_date
                    ? String(row.expense_date).slice(0, 10)
                    : null,
                  due_date: row.due_date ? String(row.due_date).slice(0, 10) : null,
                });
              });
            }
          } catch (err) {
            console.warn('[fetchFinanceExpenseEntries] subcontractor registry dates:', err);
          }
        }

        const fetchPaged = async (select: string) => {
          const byId = new Map<string, any>();
          // 1) Fees whose created_at falls in the (widened) window.
          for (let fromIdx = 0; ; fromIdx += PAGE) {
            let q = supabase
              .from('lead_subcontractor_fees')
              .select(select)
              .order('created_at', { ascending: false })
              .range(fromIdx, fromIdx + PAGE - 1);
            if (from || to) q = applyCreatedAt(q);
            const { data, error } = await q;
            if (error) throw error;
            const chunk = data || [];
            chunk.forEach((row: any) => {
              byId.set(String(row.id), row);
            });
            if (chunk.length < PAGE) break;
          }
          // 2) Fees linked to registry rows whose expense_date/due_date match From–To
          //    (created earlier, but dated/due in the selected range).
          const missingIds = [...registryIdsInWindow].filter((id) => !byId.has(id));
          for (let i = 0; i < missingIds.length; i += 200) {
            const slice = missingIds.slice(i, i + 200);
            const { data, error } = await supabase
              .from('lead_subcontractor_fees')
              .select(select)
              .in('id', slice);
            if (error) throw error;
            (data || []).forEach((row: any) => {
              byId.set(String(row.id), row);
            });
          }
          return [...byId.values()];
        };
        let rows: any[] = [];
        try {
          rows = await fetchPaged(selectWithPaid);
        } catch (err: any) {
          const msg = err?.message || '';
          if (/paid|payment_method|paid_at|schema cache|column|does not exist/i.test(msg)) {
            try {
              rows = await fetchPaged(selectWithVat);
            } catch (err2: any) {
              if (!/include_vat|schema cache|column|does not exist/i.test(err2?.message || '')) {
                throw err2;
              }
              rows = await fetchPaged(selectBase);
            }
          } else if (/include_vat|schema cache|column|does not exist/i.test(msg)) {
            rows = await fetchPaged(selectBase);
          } else {
            throw err;
          }
        }

        // Also load registry dates for fees fetched only via created_at.
        const needMetaIds = rows
          .map((row: any) => String(row.id))
          .filter((id) => id && !registryMetaByDest.has(id));
        if (needMetaIds.length) {
          for (let i = 0; i < needMetaIds.length; i += 200) {
            const slice = needMetaIds.slice(i, i + 200);
            const { data, error } = await supabase
              .from('finance_expense_entries')
              .select('destination_id, expense_date, due_date')
              .eq('destination_table', 'lead_subcontractor_fees')
              .in('destination_id', slice);
            if (error) break;
            (data || []).forEach((row: any) => {
              const destId = String(row.destination_id || '').trim();
              if (!destId) return;
              registryMetaByDest.set(destId, {
                expense_date: row.expense_date
                  ? String(row.expense_date).slice(0, 10)
                  : null,
                due_date: row.due_date ? String(row.due_date).slice(0, 10) : null,
              });
            });
          }
        }

        const feeEntries = rows.map((row: any) => {
          const paid = Boolean(row.paid);
          const paidAt = row.paid_at ? String(row.paid_at).slice(0, 10) : null;
          const destId = String(row.id);
          const meta = registryMetaByDest.get(destId);
          const createdDay = localYmdFromTimestamp(row.created_at);
          return emptyEntry({
            id: Number(row.id),
            created_at: String(row.created_at),
            kind: 'subcontractor',
            destination_table: 'lead_subcontractor_fees',
            destination_id: destId,
            expense_date: meta?.expense_date || createdDay,
            due_date: meta?.due_date || null,
            amount: Number(row.amount) || 0,
            include_vat: Boolean(row.include_vat),
            paid,
            paid_at: paid ? paidAt : null,
            payment_method: normalizeFinanceExpensePaymentMethod(row.payment_method),
            currency_code: isoFromCurrencyJoin(row.accounting_currencies),
            firm_id: row.firm_id != null ? String(row.firm_id) : null,
            firm_image_url: joinLabel(row.firms, 'profile_image_url'),
            new_lead_id: row.new_lead_id != null ? String(row.new_lead_id) : null,
            legacy_lead_id: row.legacy_lead_id != null ? Number(row.legacy_lead_id) : null,
            category_label: 'Subcontractor fee',
            vendor_label: joinLabel(row.firms, 'name'),
            lead_number: row.lead_number != null ? String(row.lead_number) : null,
            notes: row.notes != null ? String(row.notes) : null,
            created_by: row.created_by != null ? String(row.created_by) : null,
          });
        });

        // Report parity: include scalar-only lead.subcontractor_fee when no fee-table lines exist.
        const coveredNew = new Set(
          feeEntries.map((r) => r.new_lead_id).filter(Boolean) as string[],
        );
        const coveredLegacy = new Set(
          feeEntries
            .map((r) => r.legacy_lead_id)
            .filter((id): id is number => id != null && Number.isFinite(id)),
        );
        const scalarEntries = await fetchScalarOnlySubcontractorFeeEntries({
          from,
          to,
          coveredNew,
          coveredLegacy,
        });
        return [...feeEntries, ...scalarEntries];
      }),
    );
  }

  if (include('other_firm') || include('marketing')) {
    tasks.push(
      safeTable('firm_management_costs', async () => {
        const firmCostSelectWithPaid =
          'id, created_at, created_by, amount, currency, notes, billing_month, include_vat, paid, paid_at, payment_method, firm_id, firms:firm_id ( name, profile_image_url ), expense_types:expense_type_id ( code, label )';
        const firmCostSelectWithCreator =
          'id, created_at, created_by, amount, currency, notes, billing_month, include_vat, firm_id, firms:firm_id ( name, profile_image_url ), expense_types:expense_type_id ( code, label )';
        const firmCostSelect =
          'id, created_at, amount, currency, notes, billing_month, include_vat, firm_id, firms:firm_id ( name, profile_image_url ), expense_types:expense_type_id ( code, label )';
        const runQuery = async (select: string) => {
          let q = supabase
            .from('firm_management_costs')
            .select(select)
            .order('created_at', { ascending: false })
            .limit(300);
          q = applyMonthAnchored(q, 'billing_month');
          return q;
        };
        let { data, error } = await runQuery(firmCostSelectWithPaid);
        if (error && /paid|payment_method|paid_at|schema cache|column/i.test(error.message || '')) {
          ({ data, error } = await runQuery(firmCostSelectWithCreator));
        }
        if (error && /created_by|schema cache|column/i.test(error.message || '')) {
          ({ data, error } = await runQuery(firmCostSelect));
        }
        if (error) throw error;
        return (data || [])
          .map((row: any) => {
            const typeCode = (joinLabel(row.expense_types, 'code') || '').toLowerCase();
            const isMarketing = typeCode === EXPENSE_TYPE_CODE_MARKETING;
            const kind: FinanceExpenseKind = isMarketing ? 'marketing' : 'other_firm';
            if (!include(kind)) return null;
            const paid = isMarketing ? Boolean(row.paid) : false;
            const paidAt = paid && row.paid_at ? String(row.paid_at).slice(0, 10) : null;
            return emptyEntry({
              id: Number(row.id) || 0,
              created_at: String(row.created_at),
              kind,
              destination_table: 'firm_management_costs',
              destination_id: String(row.id),
              expense_date: row.billing_month
                ? String(row.billing_month).slice(0, 10)
                : localYmdFromTimestamp(row.created_at),
              amount: Number(row.amount) || 0,
              include_vat: Boolean(row.include_vat),
              paid,
              paid_at: paidAt,
              payment_method: paid
                ? normalizeFinanceExpensePaymentMethod(row.payment_method)
                : null,
              currency_code: row.currency != null ? String(row.currency) : 'ILS',
              firm_id: row.firm_id != null ? String(row.firm_id) : null,
              firm_image_url: joinLabel(row.firms, 'profile_image_url'),
              new_lead_id: null,
              legacy_lead_id: null,
              category_label: isMarketing
                ? 'Management expense'
                : joinLabel(row.expense_types, 'label'),
              vendor_label: joinLabel(row.firms, 'name'),
              notes: row.notes != null ? String(row.notes) : null,
              created_by: row.created_by != null ? String(row.created_by) : null,
            });
          })
          .filter(Boolean) as FinanceExpenseEntryRow[];
      }),
    );
  }

  if (include('office')) {
    tasks.push(
      safeTable('office_expenses', async () => {
        let q = supabase
          .from('office_expenses')
          .select(
            'id, created_at, created_by, amount, include_vat, currency, description, paid, paid_at, payment_method, firm_id, firms:firm_id ( name, profile_image_url ), lead_expense_types:expense_type_id ( label )',
          )
          .order('created_at', { ascending: false })
          .limit(300);
        if (dateBasis === 'payment') {
          q = q.eq('paid', true);
          if (from) q = q.gte('paid_at', from);
          if (to) q = q.lte('paid_at', to);
        } else {
          const orExpr = dateOrCreated(dateBasis === 'due' ? 'created_at' : 'paid_at');
          if (orExpr) q = q.or(orExpr);
        }
        const { data, error } = await q;
        if (error) throw error;
        return (data || []).map((row: any) => {
          const paidAt = row.paid_at ? String(row.paid_at).slice(0, 10) : null;
          return emptyEntry({
            id: 0,
            created_at: String(row.created_at),
            kind: 'office',
            destination_table: 'office_expenses',
            destination_id: String(row.id),
            expense_date: paidAt || localYmdFromTimestamp(row.created_at),
            amount: Number(row.amount) || 0,
            include_vat: Boolean(row.include_vat),
            paid: Boolean(row.paid),
            paid_at: paidAt,
            payment_method: normalizeFinanceExpensePaymentMethod(row.payment_method),
            currency_code: row.currency != null ? String(row.currency) : 'ILS',
            firm_id: row.firm_id != null ? String(row.firm_id) : null,
            firm_image_url: joinLabel(row.firms, 'profile_image_url'),
            new_lead_id: null,
            legacy_lead_id: null,
            category_label: joinLabel(row.lead_expense_types, 'label'),
            vendor_label: joinLabel(row.firms, 'name'),
            notes: row.description != null ? String(row.description) : null,
            created_by: row.created_by != null ? String(row.created_by) : null,
          });
        });
      }),
    );
  }

  if (include('marketing')) {
    tasks.push(
      safeTable('source_media_expense', async () => {
        const selectWithPaid =
          'id, created_at, created_by, amount, include_vat, paid, paid_at, payment_method, expense_month, lead_source_id, channel_id, misc_leadsource:lead_source_id ( name ), channels:channel_id ( label )';
        const selectBase =
          'id, created_at, created_by, amount, include_vat, expense_month, lead_source_id, channel_id, misc_leadsource:lead_source_id ( name ), channels:channel_id ( label )';
        const runQuery = async (select: string) => {
          let q = supabase
            .from('source_media_expense')
            .select(select)
            .order('created_at', { ascending: false })
            .limit(300);
          q = applyMonthAnchored(q, 'expense_month');
          return q;
        };
        let { data, error } = await runQuery(selectWithPaid);
        if (error && /paid|payment_method|paid_at|schema cache|column/i.test(error.message || '')) {
          ({ data, error } = await runQuery(selectBase));
        }
        if (error) throw error;
        return (data || []).map((row: any) => {
          const channelLabel = joinLabel(row.channels, 'label');
          const sourceLabel = joinLabel(row.misc_leadsource, 'name');
          const isChannel = row.channel_id != null;
          const paid = Boolean(row.paid);
          const paidAt = row.paid_at ? String(row.paid_at).slice(0, 10) : null;
          return emptyEntry({
            id: Number(row.id),
            created_at: String(row.created_at),
            kind: 'marketing',
            destination_table: 'source_media_expense',
            destination_id: String(row.id),
            expense_date: row.expense_month
              ? String(row.expense_month).slice(0, 10)
              : localYmdFromTimestamp(row.created_at),
            amount: Number(row.amount) || 0,
            include_vat: Boolean(row.include_vat),
            paid,
            paid_at: paid ? paidAt || (row.expense_month ? String(row.expense_month).slice(0, 10) : null) : null,
            payment_method: normalizeFinanceExpensePaymentMethod(row.payment_method),
            currency_code: 'ILS',
            firm_id: null,
            new_lead_id: null,
            legacy_lead_id: null,
            category_label: isChannel ? 'Media expense' : 'Source media',
            vendor_label: channelLabel || sourceLabel,
            notes: null,
            created_by: row.created_by != null ? String(row.created_by) : null,
          });
        });
      }),
    );
  }

  if (include('rent')) {
    tasks.push(
      safeTable('office_rent_expense', async () => {
        let q = supabase
          .from('office_rent_expense')
          .select(
            'id, created_at, created_by, amount_nis, include_vat, expense_month, office_id, rent_offices:office_id ( name )',
          )
          .order('created_at', { ascending: false })
          .limit(300);
        q = applyMonthAnchored(q, 'expense_month');
        const { data, error } = await q;
        if (error) throw error;
        return (data || []).map((row: any) =>
          emptyEntry({
            id: Number(row.id),
            created_at: String(row.created_at),
            kind: 'rent',
            destination_table: 'office_rent_expense',
            destination_id: String(row.id),
            expense_date: row.expense_month
              ? String(row.expense_month).slice(0, 10)
              : localYmdFromTimestamp(row.created_at),
            amount: Number(row.amount_nis) || 0,
            include_vat: Boolean(row.include_vat),
            currency_code: 'ILS',
            firm_id: null,
            new_lead_id: null,
            legacy_lead_id: null,
            category_label: 'Rent',
            vendor_label: joinLabel(row.rent_offices, 'name'),
            notes: null,
            created_by: row.created_by != null ? String(row.created_by) : null,
          }),
        );
      }),
    );
  }

  if (include('partner_draws')) {
    tasks.push(
      safeTable('partner_draw_expense', async () => {
        let q = supabase
          .from('partner_draw_expense')
          .select(
            'id, created_at, created_by, amount_nis, include_vat, expense_month, employee_id, tenants_employee:employee_id ( display_name )',
          )
          .order('created_at', { ascending: false })
          .limit(300);
        q = applyMonthAnchored(q, 'expense_month');
        const { data, error } = await q;
        if (error) throw error;
        return (data || []).map((row: any) =>
          emptyEntry({
            id: Number(row.id),
            created_at: String(row.created_at),
            kind: 'partner_draws',
            destination_table: 'partner_draw_expense',
            destination_id: String(row.id),
            expense_date: row.expense_month
              ? String(row.expense_month).slice(0, 10)
              : localYmdFromTimestamp(row.created_at),
            amount: Number(row.amount_nis) || 0,
            include_vat: Boolean(row.include_vat),
            currency_code: 'ILS',
            firm_id: null,
            new_lead_id: null,
            legacy_lead_id: null,
            category_label: 'Partner draws',
            vendor_label: joinLabel(row.tenants_employee, 'display_name'),
            notes: null,
            created_by: row.created_by != null ? String(row.created_by) : null,
          }),
        );
      }),
    );
  }

  if (include('loan')) {
    tasks.push(
      safeTable('loan_payment_expense', async () => {
        let q = supabase
          .from('loan_payment_expense')
          .select(
            'id, created_at, created_by, amount_nis, include_vat, expense_month, notes, paid, payment_method, loan_id, loans:loan_id ( lender )',
          )
          .order('created_at', { ascending: false })
          .limit(300);
        q = applyMonthAnchored(q, 'expense_month');
        const { data, error } = await q;
        if (error) throw error;
        return (data || []).map((row: any) => {
          const expenseDate = row.expense_month
            ? String(row.expense_month).slice(0, 10)
            : localYmdFromTimestamp(row.created_at);
          const paid = Boolean(row.paid);
          return emptyEntry({
            id: Number(row.id),
            created_at: String(row.created_at),
            kind: 'loan',
            destination_table: 'loan_payment_expense',
            destination_id: String(row.id),
            expense_date: expenseDate,
            amount: Number(row.amount_nis) || 0,
            include_vat: Boolean(row.include_vat),
            paid,
            // No dedicated paid_at column — use expense month when marked paid.
            paid_at: paid ? expenseDate : null,
            payment_method: normalizeFinanceExpensePaymentMethod(row.payment_method),
            currency_code: 'ILS',
            firm_id: null,
            new_lead_id: null,
            legacy_lead_id: null,
            category_label: 'Loan repayment',
            vendor_label: joinLabel(row.loans, 'lender'),
            notes: row.notes != null ? String(row.notes) : null,
            created_by: row.created_by != null ? String(row.created_by) : null,
          });
        });
      }),
    );
  }

  if (include('paid_by_office')) {
    tasks.push(
      safeTable('paid_by_office_expense', async () => {
        let q = supabase
          .from('paid_by_office_expense')
          .select(
            'id, created_at, created_by, amount, currency, expense_date, description, paid, payment_method, include_vat, lead_number, new_lead_id, legacy_lead_id',
          )
          .order('created_at', { ascending: false })
          .limit(300);
        const orExpr = dateOrCreated('expense_date');
        if (orExpr) q = q.or(orExpr);
        const { data, error } = await q;
        if (error) throw error;
        return (data || []).map((row: any) => {
          const expenseDate = row.expense_date
            ? String(row.expense_date).slice(0, 10)
            : localYmdFromTimestamp(row.created_at);
          const paid = Boolean(row.paid);
          return emptyEntry({
            id: Number(row.id),
            created_at: String(row.created_at),
            kind: 'paid_by_office',
            destination_table: 'paid_by_office_expense',
            destination_id: String(row.id),
            expense_date: expenseDate,
            amount: Number(row.amount) || 0,
            include_vat: Boolean(row.include_vat),
            paid,
            paid_at: paid ? expenseDate : null,
            payment_method: normalizeFinanceExpensePaymentMethod(row.payment_method),
            currency_code: row.currency != null ? String(row.currency) : 'ILS',
            firm_id: null,
            new_lead_id: row.new_lead_id != null ? String(row.new_lead_id) : null,
            legacy_lead_id: row.legacy_lead_id != null ? Number(row.legacy_lead_id) : null,
            category_label: 'Paid by office',
            vendor_label: row.lead_number != null ? String(row.lead_number) : null,
            lead_number: row.lead_number != null ? String(row.lead_number) : null,
            notes: row.description != null ? String(row.description) : null,
            created_by: row.created_by != null ? String(row.created_by) : null,
          });
        });
      }),
    );
  }

  const groups = await Promise.all(tasks);
  const merged = new Map<string, FinanceExpenseEntryRow>();
  groups.flat().forEach((row) => {
    merged.set(row.listKey, row);
  });

  const registrySelectBase =
    'id, created_at, kind, destination_table, destination_id, expense_date, amount, currency_code, firm_id, new_lead_id, legacy_lead_id, category_label, vendor_label, notes, created_by';
  const registrySelectWithPaid = `${registrySelectBase}, paid, payment_method, important`;
  const registrySelectWithRecurrence = `${registrySelectWithPaid}, due_date, recurrence_frequency, recurrence_mode, recurrence_group_id`;
  let registryRows: any[] = [];
  let registrySelect = registrySelectWithRecurrence;
  try {
    let registryQuery = supabase.from('finance_expense_entries').select(registrySelect).limit(400);
    const applyRegistryDateFilter = (q: any) => {
      if (dateBasis === 'due' && (from || to)) {
        if (from) q = q.gte('due_date', from);
        if (to) q = q.lte('due_date', to);
        return q;
      }
      const registryOr = dateOrCreated('expense_date');
      if (registryOr) q = q.or(registryOr);
      return q;
    };
    registryQuery = applyRegistryDateFilter(registryQuery);
    if (kindFilter) registryQuery = registryQuery.eq('kind', kindFilter);
    if (filters.hidePartnerDraws) registryQuery = registryQuery.neq('kind', 'partner_draws');
    let { data, error } = await registryQuery;
    if (error && /important|schema cache|column/i.test(error.message || '')) {
      registrySelect = `${registrySelectBase}, paid, payment_method, due_date, recurrence_frequency, recurrence_mode, recurrence_group_id`;
      registryQuery = supabase.from('finance_expense_entries').select(registrySelect).limit(400);
      registryQuery = applyRegistryDateFilter(registryQuery);
      if (kindFilter) registryQuery = registryQuery.eq('kind', kindFilter);
      if (filters.hidePartnerDraws) registryQuery = registryQuery.neq('kind', 'partner_draws');
      ({ data, error } = await registryQuery);
    }
    if (error && /paid|payment_method|schema cache|column/i.test(error.message || '')) {
      registrySelect = `${registrySelectBase}, due_date, recurrence_frequency, recurrence_mode, recurrence_group_id`;
      registryQuery = supabase.from('finance_expense_entries').select(registrySelect).limit(400);
      registryQuery = applyRegistryDateFilter(registryQuery);
      if (kindFilter) registryQuery = registryQuery.eq('kind', kindFilter);
      if (filters.hidePartnerDraws) registryQuery = registryQuery.neq('kind', 'partner_draws');
      ({ data, error } = await registryQuery);
    }
    if (error && /due_date|recurrence_/i.test(error.message || '')) {
      registrySelect = registrySelectBase;
      registryQuery = supabase.from('finance_expense_entries').select(registrySelect).limit(400);
      // due_date column missing — fall back to expense_date window
      const registryOr = dateOrCreated('expense_date');
      if (registryOr) registryQuery = registryQuery.or(registryOr);
      if (kindFilter) registryQuery = registryQuery.eq('kind', kindFilter);
      if (filters.hidePartnerDraws) registryQuery = registryQuery.neq('kind', 'partner_draws');
      ({ data, error } = await registryQuery);
    }
    if (error && !/schema cache|does not exist|relation/i.test(error.message || '')) {
      throw error;
    }
    registryRows = data || [];

    const destIds = [...merged.values()].map((r) => r.destination_id).filter(Boolean).slice(0, 200);
    if (destIds.length) {
      let extraQuery = supabase
        .from('finance_expense_entries')
        .select(registrySelect)
        .in('destination_id', destIds);
      if (kindFilter) extraQuery = extraQuery.eq('kind', kindFilter);
      if (filters.hidePartnerDraws) extraQuery = extraQuery.neq('kind', 'partner_draws');
      const extra = await extraQuery;
      if (!extra.error && extra.data?.length) {
        registryRows = [...registryRows, ...extra.data];
      }
    }
  } catch (err: any) {
    if (!/schema cache|does not exist|relation/i.test(err?.message || '')) {
      console.warn('[fetchFinanceExpenseEntries] registry:', err);
    }
  }

  (registryRows || []).forEach((row: any) => {
    const destTable = String(row.destination_table || '');
    const listKey = `${destTable}:${row.destination_id}`;
    const existing = merged.get(listKey);
    const dueDate = row.due_date != null ? String(row.due_date).slice(0, 10) : null;
    const recurrenceFrequency = normalizeRecurrenceFrequency(row.recurrence_frequency);
    const recurrenceMode = normalizeRecurrenceMode(row.recurrence_mode);
    const recurrenceGroupId =
      row.recurrence_group_id != null ? String(row.recurrence_group_id) : null;
    const isSubcontractorDest = destTable === 'lead_subcontractor_fees';
    const kind: FinanceExpenseKind = isSubcontractorDest
      ? 'subcontractor'
      : (row.kind as FinanceExpenseKind);
    const categoryLabel = isSubcontractorDest
      ? (row.category_label != null && String(row.category_label).trim()) ||
        'Subcontractor fee'
      : row.category_label != null
        ? String(row.category_label)
        : null;
    if (existing) {
      const registryPaid = Object.prototype.hasOwnProperty.call(row, 'paid')
        ? Boolean(row.paid)
        : null;
      const paid = existing.paid || Boolean(registryPaid);
      const paymentMethod = paid
        ? normalizeFinanceExpensePaymentMethod(
            existing.payment_method ?? row.payment_method,
          )
        : null;
      const important = Object.prototype.hasOwnProperty.call(row, 'important')
        ? Boolean(row.important)
        : existing.important;
      const registryExpenseDate =
        row.expense_date != null ? String(row.expense_date).slice(0, 10) : null;
      merged.set(
        listKey,
        normalizeSubcontractorEntryFields({
          ...existing,
          id: Number(row.id) || existing.id,
          kind: isSubcontractorDest ? 'subcontractor' : existing.kind,
          created_by:
            existing.created_by || (row.created_by != null ? String(row.created_by) : null),
          vendor_label:
            existing.vendor_label ||
            (row.vendor_label != null ? String(row.vendor_label) : null),
          lead_number: existing.lead_number,
          category_label:
            existing.category_label?.trim() ||
            categoryLabel ||
            existing.category_label,
          // Prefer registry expense_date for subcontractors so From–To matches the Date column.
          expense_date: isSubcontractorDest
            ? registryExpenseDate || existing.expense_date
            : existing.expense_date,
          due_date: dueDate ?? existing.due_date,
          recurrence_frequency: recurrenceFrequency ?? existing.recurrence_frequency,
          recurrence_mode: recurrenceMode ?? existing.recurrence_mode,
          recurrence_group_id: recurrenceGroupId ?? existing.recurrence_group_id,
          paid,
          payment_method: paymentMethod,
          paid_at: paid ? existing.paid_at : null,
          important,
        }),
      );
      return;
    }
    // Skip registry-only ghosts for scalar lead-column placeholders.
    if (String(row.destination_id || '').startsWith('lead_column:')) return;
    merged.set(
      listKey,
      normalizeSubcontractorEntryFields(
        emptyEntry({
          id: Number(row.id),
          created_at: String(row.created_at),
          kind,
          destination_table: destTable,
          destination_id: String(row.destination_id),
          expense_date:
            row.expense_date != null
              ? String(row.expense_date).slice(0, 10)
              : localYmdFromTimestamp(row.created_at),
          amount: Number(row.amount) || 0,
          currency_code: row.currency_code != null ? String(row.currency_code) : null,
          firm_id: row.firm_id != null ? String(row.firm_id) : null,
          new_lead_id: row.new_lead_id != null ? String(row.new_lead_id) : null,
          legacy_lead_id: row.legacy_lead_id != null ? Number(row.legacy_lead_id) : null,
          category_label: categoryLabel,
          vendor_label: row.vendor_label != null ? String(row.vendor_label) : null,
          lead_number: null,
          notes: row.notes != null ? String(row.notes) : null,
          due_date: dueDate,
          recurrence_frequency: recurrenceFrequency,
          recurrence_mode: recurrenceMode,
          recurrence_group_id: recurrenceGroupId,
          important: Boolean(row.important),
          created_by: row.created_by != null ? String(row.created_by) : null,
        }),
      ),
    );
  });

  const rows = [...merged.values()].map(normalizeSubcontractorEntryFields);
  const creators = await resolveCreators(rows.map((r) => r.created_by || '').filter(Boolean));
  const registryIds = rows.map((r) => r.id).filter((id) => Number.isFinite(id) && id > 0);
  const docsByEntry = await fetchFinanceExpenseDocumentsForEntries(registryIds);

  // Fill firm logos for any row with firm_id (joins can miss; registry-only rows have none).
  const firmIdsNeedingImage = [
    ...new Set(
      rows
        .filter((row) => row.firm_id && !String(row.firm_image_url || '').trim())
        .map((row) => String(row.firm_id)),
    ),
  ];
  const firmImageById = new Map<string, string>();
  if (firmIdsNeedingImage.length) {
    for (let i = 0; i < firmIdsNeedingImage.length; i += 200) {
      const slice = firmIdsNeedingImage.slice(i, i + 200);
      const { data: firms, error: firmsError } = await supabase
        .from('firms')
        .select('id, profile_image_url')
        .in('id', slice);
      if (firmsError) {
        console.warn('[fetchFinanceExpenseEntries] firm images:', firmsError.message || firmsError);
        break;
      }
      (firms || []).forEach((firm: any) => {
        const url = String(firm.profile_image_url || '').trim();
        if (url) firmImageById.set(String(firm.id), url);
      });
    }
  }

  const search = filters.search?.trim() || '';
  return rows
    .map((row) => {
      const creator = row.created_by ? creators.get(row.created_by) : null;
      const firmImage =
        String(row.firm_image_url || '').trim() ||
        (row.firm_id ? firmImageById.get(String(row.firm_id)) || '' : '');
      return {
        ...row,
        firm_image_url: firmImage || null,
        created_by_name: creator?.name || (row.created_by ? '—' : '—'),
        created_by_photo: creator?.photoUrl || null,
        documents: docsByEntry.get(row.id) || [],
      };
    })
    .filter((row) => rowInDateRange(row, from, to, dateBasis))
    .filter((row) => matchesSearch(row, search))
    .filter((row) => !(filters.hidePartnerDraws && row.kind === 'partner_draws'))
    .sort((a, b) => {
      if (a.important !== b.important) return a.important ? -1 : 1;
      const sortDay = (row: FinanceExpenseEntryRow) => {
        if (dateBasis === 'due') return row.due_date || '';
        if (dateBasis === 'payment') {
          return (
            localYmdFromTimestamp(row.paid_at) ||
            (row.paid ? localYmdFromTimestamp(row.expense_date) : null) ||
            ''
          );
        }
        return row.expense_date || row.created_at || '';
      };
      return sortDay(b).localeCompare(sortDay(a));
    });
}

/**
 * Missed (overdue) expenses that are still unpaid — for the Debt summary box.
 * Uses registry due_date &lt; today, then excludes destination-paid office/loan/paid-by-office.
 */
export async function fetchOverdueUnpaidFinanceExpenses(
  options: { hidePartnerDraws?: boolean } = {},
): Promise<FinanceExpenseEntryRow[]> {
  const today = new Date();
  const todayIso = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;

  const selectWithPaid =
    'id, created_at, kind, destination_table, destination_id, expense_date, amount, currency_code, firm_id, new_lead_id, legacy_lead_id, category_label, vendor_label, notes, created_by, due_date, recurrence_frequency, recurrence_mode, recurrence_group_id, paid, payment_method';
  const selectBase =
    'id, created_at, kind, destination_table, destination_id, expense_date, amount, currency_code, firm_id, new_lead_id, legacy_lead_id, category_label, vendor_label, notes, created_by, due_date, recurrence_frequency, recurrence_mode, recurrence_group_id';

  let registryRows: any[] = [];
  let select = selectWithPaid;
  let q = supabase
    .from('finance_expense_entries')
    .select(select)
    .not('due_date', 'is', null)
    .lt('due_date', todayIso)
    .order('due_date', { ascending: true })
    .limit(500);
  if (options.hidePartnerDraws) q = q.neq('kind', 'partner_draws');
  // Prefer unpaid only when the column exists
  q = q.eq('paid', false);

  let { data, error } = await q;
  if (error && /paid|payment_method/i.test(error.message || '')) {
    select = selectBase;
    q = supabase
      .from('finance_expense_entries')
      .select(select)
      .not('due_date', 'is', null)
      .lt('due_date', todayIso)
      .order('due_date', { ascending: true })
      .limit(500);
    if (options.hidePartnerDraws) q = q.neq('kind', 'partner_draws');
    ({ data, error } = await q);
  }
  if (error) {
    if (!/schema cache|does not exist|relation|due_date/i.test(error.message || '')) {
      console.warn('[fetchOverdueUnpaidFinanceExpenses]', error);
    }
    return [];
  }
  registryRows = data || [];

  const paidByDest = await loadPaidByDestination(
    registryRows.map((row) => ({
      table: String(row.destination_table || ''),
      id: String(row.destination_id || ''),
    })),
  );

  const rows = registryRows
    .map((row: any) => {
      const kind = row.kind as FinanceExpenseKind;
      if (options.hidePartnerDraws && kind === 'partner_draws') return null;
      const destTable = String(row.destination_table || '');
      const destId = String(row.destination_id || '');
      const listKey = `${destTable}:${destId}`;
      const fromDest = paidByDest.get(listKey);
      const registryHasPaid = Object.prototype.hasOwnProperty.call(row, 'paid');
      const paid = registryHasPaid
        ? Boolean(row.paid) || Boolean(fromDest?.paid)
        : Boolean(fromDest?.paid);
      if (paid) return null;
      const dueDate = row.due_date != null ? String(row.due_date).slice(0, 10) : null;
      if (!dueDate || dueDate >= todayIso) return null;
      return emptyEntry({
        id: Number(row.id) || 0,
        created_at: String(row.created_at || ''),
        kind,
        destination_table: destTable,
        destination_id: destId,
        expense_date:
          row.expense_date != null
            ? String(row.expense_date).slice(0, 10)
            : dueDate,
        amount: Number(row.amount) || 0,
        currency_code: row.currency_code != null ? String(row.currency_code) : null,
        firm_id: row.firm_id != null ? String(row.firm_id) : null,
        new_lead_id: row.new_lead_id != null ? String(row.new_lead_id) : null,
        legacy_lead_id: row.legacy_lead_id != null ? Number(row.legacy_lead_id) : null,
        category_label: row.category_label != null ? String(row.category_label) : null,
        vendor_label: row.vendor_label != null ? String(row.vendor_label) : null,
        notes: row.notes != null ? String(row.notes) : null,
        due_date: dueDate,
        recurrence_frequency: normalizeRecurrenceFrequency(row.recurrence_frequency),
        recurrence_mode: normalizeRecurrenceMode(row.recurrence_mode),
        recurrence_group_id:
          row.recurrence_group_id != null ? String(row.recurrence_group_id) : null,
        paid: false,
        paid_at: null,
        payment_method: null,
        created_by: row.created_by != null ? String(row.created_by) : null,
      });
    })
    .filter(Boolean) as FinanceExpenseEntryRow[];

  return rows.sort((a, b) => String(a.due_date || '').localeCompare(String(b.due_date || '')));
}

export function formatFinanceExpenseAmount(amount: number, currencyCode?: string | null): string {
  const n = Number(amount);
  if (!Number.isFinite(n)) return '—';
  const code = (currencyCode || 'ILS').toUpperCase();
  const symbol = code === 'ILS' || code === 'NIS' ? '₪' : code === 'USD' ? '$' : code === 'EUR' ? '€' : code === 'GBP' ? '£' : `${code} `;
  return `${symbol}${n.toLocaleString(undefined, { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;
}
