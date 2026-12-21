/**
 * Unpaid payment totals — same row rules as FinancesTab:
 * - per row: base = value, VAT = value_vat / vat_value (legacy may auto-fill VAT for NIS when vat_value missing)
 * - gross = base + VAT
 * - exclude paid rows (legacy: actual_date set; new: paid === true)
 * - exclude canceled rows (cancel_date set)
 */
import { supabase } from './supabase';
import { isExpenseNoVatPayment } from './proformaVat';
import { type BoiRatesSnapshot } from './boiCurrencyConversion';
import { feeAmountInCurrency, paymentPlanCurrencyId } from './paymentPlanTotals';

function planRowOrderField(plan: Record<string, unknown>): string | number | null | undefined {
  const row = plan as { payment_order?: string | number | null; order?: string | number | null };
  return row.payment_order ?? row.order;
}

function isContractTotalPlanRow(plan: Record<string, unknown>): boolean {
  return !isExpenseNoVatPayment(planRowOrderField(plan));
}

function isExpenseNoVatPlanRow(plan: Record<string, unknown>): boolean {
  return isExpenseNoVatPayment(planRowOrderField(plan));
}

export function getVatRateForLegacyLead(dateString: string | null | undefined): number {
  if (!dateString) return 0.18;
  const paymentDate = new Date(dateString);
  if (isNaN(paymentDate.getTime())) return 0.18;
  const vatChangeDate = new Date('2025-01-01T00:00:00');
  return paymentDate < vatChangeDate ? 0.17 : 0.18;
}

export function legacyPlanBaseAndVat(plan: Record<string, unknown>): { base: number; vat: number } {
  const base = Number(plan.value ?? 0);
  let vat = Number(plan.vat_value ?? 0);
  const currencyId =
    plan.currency_id != null
      ? Number(plan.currency_id)
      : Number((plan as { accounting_currencies?: { id?: number } }).accounting_currencies?.id ?? 0);

  if (currencyId === 1 && (vat === 0 || plan.vat_value == null || plan.vat_value === '')) {
    const paymentDate = (plan.date as string) || (plan.due_date as string);
    const vatRate = getVatRateForLegacyLead(paymentDate);
    vat = Math.round(base * vatRate * 100) / 100;
  }
  return { base, vat };
}

export function legacyPlanGross(plan: Record<string, unknown>): number {
  const { base, vat } = legacyPlanBaseAndVat(plan);
  return base + vat;
}

export function newPlanBaseAndVat(plan: Record<string, unknown>): { base: number; vat: number } {
  return {
    base: Number(plan.value ?? 0),
    vat: Number(plan.value_vat ?? 0),
  };
}

export function newPlanGross(plan: Record<string, unknown>): number {
  const { base, vat } = newPlanBaseAndVat(plan);
  return base + vat;
}

export function isLegacyPlanRowPaid(plan: Record<string, unknown>): boolean {
  return !!plan.actual_date;
}

/** Strict paid flag — avoids truthy strings like "false" from legacy char columns. */
export function isNewPlanRowPaid(plan: Record<string, unknown>): boolean {
  const p = plan.paid;
  if (p === true || p === 1) return true;
  if (typeof p === 'string') {
    const s = p.trim().toLowerCase();
    return s === 't' || s === 'true' || s === 'yes' || s === '1';
  }
  return false;
}

/** Sum unpaid (gross) from normalized FinancesTab payment rows — same as DB fetch when data is in sync. */
export function sumUnpaidFromFinancePlanPayments(
  payments: Array<{ value: number; valueVat: number; paid?: boolean }>
): number {
  return payments.reduce((sum, p) => {
    if (p.paid) return sum;
    return sum + p.value + p.valueVat;
  }, 0);
}

/** Unpaid gross per currency symbol (matches FinancesTab payment rows). */
export function sumUnpaidByCurrencyFromPayments(
  payments: Array<{ value: number; valueVat: number; paid?: boolean; currency?: string }>
): Record<string, number> {
  const by = sumUnpaidBaseAndVatByCurrencyFromPayments(payments);
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(by)) {
    out[k] = v.base + v.vat;
  }
  return out;
}

/** Unpaid base + VAT per currency (for display aligned with Total Value). */
export function sumUnpaidBaseAndVatByCurrencyFromPayments(
  payments: Array<{ value: number; valueVat: number; paid?: boolean; currency?: string }>
): Record<string, { base: number; vat: number }> {
  return payments.reduce<Record<string, { base: number; vat: number }>>((acc, p) => {
    if (p.paid) return acc;
    const c = (p.currency && String(p.currency).trim()) || '₪';
    if (!acc[c]) acc[c] = { base: 0, vat: 0 };
    acc[c].base += p.value;
    acc[c].vat += p.valueVat;
    return acc;
  }, {});
}

function currencyKeyFromCurrencyId(currencyId: number): string {
  if (currencyId === 2) return '€';
  if (currencyId === 3) return '$';
  if (currencyId === 4) return '£';
  return '₪';
}

function currencyKeyFromLegacyPlan(plan: Record<string, unknown>): string {
  const ac = plan.accounting_currencies as { name?: string } | undefined;
  if (ac?.name && String(ac.name).trim()) return String(ac.name).trim();
  return currencyKeyFromCurrencyId(Number(plan.currency_id ?? 0));
}

function currencyKeyFromNewPlan(plan: Record<string, unknown>): string {
  const currencyId = paymentPlanCurrencyId(plan, 0);
  if (currencyId > 0) return currencyKeyFromCurrencyId(currencyId);
  const symbol = String(plan.currency ?? '').trim();
  return symbol || '₪';
}

function planBelongsToLead(plan: Record<string, unknown>, clientId: string | number): boolean {
  const leadId = String(clientId);
  const primary = plan.lead_id != null ? String(plan.lead_id) : '';
  const extra = plan.lead_ids != null ? String(plan.lead_ids) : '';
  return primary === leadId || extra === leadId;
}

export type UnpaidByCurrencyMap = Record<string, { base: number; vat: number }>;
export type UnpaidExpenseByCurrencyMap = Record<string, number>;

export type UnpaidTotalsFetchResult = {
  contract: UnpaidByCurrencyMap;
  expense: UnpaidExpenseByCurrencyMap;
};

/**
 * Fetch all non-canceled payment rows for the lead and sum base + VAT per currency for rows that are not paid.
 */
export async function fetchUnpaidTotalsByCurrency(
  clientId: string | number,
  leadType: string | null | undefined
): Promise<UnpaidTotalsFetchResult> {
  const idStr = String(clientId);
  const isLegacy = leadType === 'legacy' || idStr.startsWith('legacy_');
  const contract: UnpaidByCurrencyMap = {};
  const expense: UnpaidExpenseByCurrencyMap = {};

  const addContract = (key: string, base: number, vat: number) => {
    if (!contract[key]) contract[key] = { base: 0, vat: 0 };
    contract[key].base += base;
    contract[key].vat += vat;
  };

  const addExpense = (key: string, gross: number) => {
    if (!Number.isFinite(gross) || gross <= 0) return;
    expense[key] = (expense[key] || 0) + gross;
  };

  if (isLegacy) {
    const legacyIdStr = idStr.replace(/^legacy_/, '');
    const legacyId = parseInt(legacyIdStr, 10);
    if (!legacyId || Number.isNaN(legacyId)) return { contract, expense };

    const { data, error } = await supabase
      .from('finances_paymentplanrow')
      .select(
        `
          *,
          accounting_currencies!finances_paymentplanrow_currency_id_fkey (
            id,
            name,
            iso_code
          )
        `
      )
      .eq('lead_id', legacyId)
      .is('cancel_date', null);

    if (error || !data?.length) return { contract, expense };

    for (const plan of data) {
      if (Number(plan.lead_id) !== legacyId) continue;
      if (isLegacyPlanRowPaid(plan as Record<string, unknown>)) continue;
      const key = currencyKeyFromLegacyPlan(plan as Record<string, unknown>);
      if (isExpenseNoVatPlanRow(plan as Record<string, unknown>)) {
        addExpense(key, legacyPlanGross(plan as Record<string, unknown>));
        continue;
      }
      if (!isContractTotalPlanRow(plan as Record<string, unknown>)) continue;
      const { base, vat } = legacyPlanBaseAndVat(plan as Record<string, unknown>);
      addContract(key, base, vat);
    }
    return { contract, expense };
  }

  const leadId = String(clientId);
  const { data, error } = await supabase
    .from('payment_plans')
    .select('*')
    .or(`lead_id.eq.${leadId},lead_ids.eq.${leadId}`)
    .is('cancel_date', null);

  if (error || !data?.length) return { contract, expense };

  const seen = new Set<string>();
  for (const plan of data) {
    const rowId = plan.id != null ? String(plan.id) : JSON.stringify(plan);
    if (seen.has(rowId)) continue;
    seen.add(rowId);
    if (!planBelongsToLead(plan as Record<string, unknown>, clientId)) continue;
    if (isNewPlanRowPaid(plan as Record<string, unknown>)) continue;
    const key = currencyKeyFromNewPlan(plan as Record<string, unknown>);
    if (isExpenseNoVatPlanRow(plan as Record<string, unknown>)) {
      addExpense(key, newPlanGross(plan as Record<string, unknown>));
      continue;
    }
    if (!isContractTotalPlanRow(plan as Record<string, unknown>)) continue;
    const { base, vat } = newPlanBaseAndVat(plan as Record<string, unknown>);
    addContract(key, base, vat);
  }
  return { contract, expense };
}

function normCurrencyKey(s: string): string {
  return s
    .replace(/\s/g, '')
    .toUpperCase()
    .replace('ILS', '₪')
    .replace('USD', '$')
    .replace('EUR', '€')
    .replace('GBP', '£');
}

function unpaidMapNeedsConversion(
  keys: string[],
  targetCurrencyId: number,
): boolean {
  return keys.some((key) => paymentPlanCurrencyId({ currency: key }, 1) !== targetCurrencyId);
}

function roundMoney(amount: number): number {
  return Math.round(amount * 100) / 100;
}

/** Convert every unpaid currency bucket into the header display currency. */
export function sumUnpaidPairInCurrency(
  byCurrency: UnpaidByCurrencyMap | null,
  currencyLabel: string,
  snapshot?: BoiRatesSnapshot,
): { base: number; vat: number } | null {
  if (!byCurrency || Object.keys(byCurrency).length === 0) return null;
  const targetCurrencyId = paymentPlanCurrencyId({ currency: currencyLabel }, 1);
  if (unpaidMapNeedsConversion(Object.keys(byCurrency), targetCurrencyId) && !snapshot) {
    return null;
  }

  let base = 0;
  let vat = 0;
  for (const [key, pair] of Object.entries(byCurrency)) {
    const fromCurrencyId = paymentPlanCurrencyId({ currency: key }, 1);
    base += feeAmountInCurrency(pair.base, fromCurrencyId, targetCurrencyId, snapshot);
    vat += feeAmountInCurrency(pair.vat, fromCurrencyId, targetCurrencyId, snapshot);
  }
  return { base: roundMoney(base), vat: roundMoney(vat) };
}

export function sumUnpaidExpenseInCurrency(
  byCurrency: UnpaidExpenseByCurrencyMap | null,
  currencyLabel: string,
  snapshot?: BoiRatesSnapshot,
): number {
  if (!byCurrency || Object.keys(byCurrency).length === 0) return 0;
  const targetCurrencyId = paymentPlanCurrencyId({ currency: currencyLabel }, 1);
  if (unpaidMapNeedsConversion(Object.keys(byCurrency), targetCurrencyId) && !snapshot) {
    return 0;
  }

  let total = 0;
  for (const [key, amount] of Object.entries(byCurrency)) {
    const fromCurrencyId = paymentPlanCurrencyId({ currency: key }, 1);
    total += feeAmountInCurrency(amount, fromCurrencyId, targetCurrencyId, snapshot);
  }
  return roundMoney(total);
}

/** Resolve unpaid base + VAT for the header using the same currency label as Total Value. */
export function pickUnpaidBaseAndVatForCurrency(
  byCurrency: UnpaidByCurrencyMap | null,
  currencyLabel: string
): { base: number; vat: number } | null {
  if (!byCurrency || Object.keys(byCurrency).length === 0) return null;
  if (byCurrency[currencyLabel]) return { ...byCurrency[currencyLabel] };
  const target = normCurrencyKey(currencyLabel);
  for (const [k, v] of Object.entries(byCurrency)) {
    if (normCurrencyKey(k) === target) return { ...v };
  }
  return sumUnpaidPairInCurrency(byCurrency, currencyLabel);
}

/** Gross unpaid for matched currency (base + vat). */
export function pickUnpaidAmountForCurrency(
  byCurrency: UnpaidByCurrencyMap | null,
  currencyLabel: string
): number {
  const pair = pickUnpaidBaseAndVatForCurrency(byCurrency, currencyLabel);
  if (!pair) return 0;
  return pair.base + pair.vat;
}

/** Unpaid expense (no VAT) gross for the header currency label. */
export function pickUnpaidExpenseForCurrency(
  byCurrency: UnpaidExpenseByCurrencyMap | null,
  currencyLabel: string
): number {
  if (!byCurrency || Object.keys(byCurrency).length === 0) return 0;
  if (byCurrency[currencyLabel]) return byCurrency[currencyLabel];
  const target = normCurrencyKey(currencyLabel);
  for (const [k, v] of Object.entries(byCurrency)) {
    if (normCurrencyKey(k) === target) return v;
  }
  return Object.values(byCurrency).reduce((sum, v) => sum + v, 0);
}

/**
 * Batch-fetch unpaid base+VAT per currency for many leads (same row rules as fetchUnpaidTotalsByCurrency).
 * Map keys: `new:<leads.id uuid>` | `legacy:<leads_lead.id number>`
 */
export async function fetchUnpaidTotalsBatchByLeadKey(
  newLeadIds: string[],
  legacyLeadIds: number[]
): Promise<Map<string, UnpaidByCurrencyMap>> {
  const out = new Map<string, UnpaidByCurrencyMap>();

  const merge = (leadKey: string, currencyKey: string, base: number, vat: number) => {
    if (!out.has(leadKey)) out.set(leadKey, {});
    const acc = out.get(leadKey)!;
    if (!acc[currencyKey]) acc[currencyKey] = { base: 0, vat: 0 };
    acc[currencyKey].base += base;
    acc[currencyKey].vat += vat;
  };

  const uniqLegacy = [...new Set(legacyLeadIds.filter((n) => n != null && !Number.isNaN(Number(n))))].map(Number);
  if (uniqLegacy.length > 0) {
    const { data, error } = await supabase
      .from('finances_paymentplanrow')
      .select(
        `
          lead_id,
          value,
          vat_value,
          actual_date,
          date,
          due_date,
          currency_id,
          order,
          accounting_currencies!finances_paymentplanrow_currency_id_fkey (
            id,
            name,
            iso_code
          )
        `
      )
      .in('lead_id', uniqLegacy)
      .is('cancel_date', null);

    if (!error && data?.length) {
      for (const plan of data) {
        const lid = Number((plan as { lead_id?: number }).lead_id);
        if (!lid || Number.isNaN(lid)) continue;
        if (!isContractTotalPlanRow(plan as Record<string, unknown>)) continue;
        if (isLegacyPlanRowPaid(plan as Record<string, unknown>)) continue;
        const ckey = currencyKeyFromLegacyPlan(plan as Record<string, unknown>);
        const { base, vat } = legacyPlanBaseAndVat(plan as Record<string, unknown>);
        merge(`legacy:${lid}`, ckey, base, vat);
      }
    }
  }

  const uniqNew = [...new Set(newLeadIds.filter((id) => id && String(id).trim() !== ''))];
  if (uniqNew.length > 0) {
    const { data, error } = await supabase
      .from('payment_plans')
      .select('lead_id, lead_ids, value, value_vat, paid, currency, currency_id, cancel_date, payment_order')
      .in('lead_id', uniqNew)
      .is('cancel_date', null);

    if (!error && data?.length) {
      for (const plan of data) {
        const pid = plan.lead_id != null ? String(plan.lead_id) : '';
        if (!pid) continue;
        if (!isContractTotalPlanRow(plan as Record<string, unknown>)) continue;
        if (isNewPlanRowPaid(plan as Record<string, unknown>)) continue;
        const ckey = currencyKeyFromNewPlan(plan as Record<string, unknown>);
        const { base, vat } = newPlanBaseAndVat(plan as Record<string, unknown>);
        merge(`new:${pid}`, ckey, base, vat);
      }
    }
  }

  return out;
}
