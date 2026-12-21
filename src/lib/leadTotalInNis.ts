/**
 * Lead header NIS total = sum of each active payment-plan base amount in NIS, excluding VAT.
 * Payment rows are the live contract amounts. Saved proformas can lag behind an edited payment.
 */
import { supabase } from './supabase';
import {
  convertToNIS,
  ensureBoiRatesReady,
  loadAccountingCurrenciesMap,
  type CurrencyInput,
} from './boiCurrencyConversion';
import { isExpenseNoVatPayment } from './proformaVat';
import { paymentPlanCurrencyId } from './paymentPlanTotals';

export type LeadTotalNisResult = {
  /** Sum of payment-plan base amounts in NIS, excluding VAT */
  totalNis: number;
  isLocalCurrency: boolean;
  proformaCount: number;
};

function isActivePaymentPlanRow(row: { cancel_date?: string | null }): boolean {
  const cd = row.cancel_date;
  return cd == null || String(cd).trim() === '';
}

async function sumPlanRowsInNis(
  rows: Array<{
    value?: unknown;
    currency?: unknown;
    currency_id?: unknown;
    payment_order?: unknown;
    order?: unknown;
    cancel_date?: string | null;
  }>,
): Promise<{ totalNis: number; isLocalCurrency: boolean; proformaCount: number }> {
  const rates = await ensureBoiRatesReady();
  let totalNis = 0;
  let count = 0;
  let allLocal = true;

  for (const row of rows) {
    if (!isActivePaymentPlanRow(row)) continue;
    const order = row.payment_order ?? row.order;
    if (isExpenseNoVatPayment(order as string | number | null | undefined)) continue;
    const base = Number(row.value ?? 0);
    if (!Number.isFinite(base) || base <= 0) continue;
    const currencyId = paymentPlanCurrencyId(row, 1);
    totalNis += convertToNIS(base, currencyId, rates);
    count += 1;
    if (currencyId !== 1) allLocal = false;
  }

  return {
    totalNis: Math.round(totalNis),
    isLocalCurrency: count > 0 ? allLocal : true,
    proformaCount: count,
  };
}

async function fetchNewLeadPlanTotalNis(
  clientId: string | number,
): Promise<{ totalNis: number; isLocalCurrency: boolean; proformaCount: number }> {
  const leadId = String(clientId);
  const { data, error } = await supabase
    .from('payment_plans')
    .select('id, value, currency, currency_id, payment_order, cancel_date, lead_id, lead_ids')
    .or(`lead_id.eq.${leadId},lead_ids.eq.${leadId}`)
    .is('cancel_date', null);

  if (error || !data?.length) {
    return { totalNis: 0, isLocalCurrency: true, proformaCount: 0 };
  }

  const seen = new Set<string>();
  const rows = data.filter((row) => {
    const key = row.id != null ? String(row.id) : JSON.stringify(row);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  return sumPlanRowsInNis(rows);
}

async function fetchLegacyPlanTotalNis(
  legacyId: number,
): Promise<{ totalNis: number; isLocalCurrency: boolean; proformaCount: number }> {
  const { data, error } = await supabase
    .from('finances_paymentplanrow')
    .select('id, value, currency_id, order, cancel_date')
    .eq('lead_id', legacyId)
    .is('cancel_date', null);

  if (error || !data?.length) {
    return { totalNis: 0, isLocalCurrency: true, proformaCount: 0 };
  }
  return sumPlanRowsInNis(data);
}

/**
 * Sum base (NIS), excluding VAT, from every active contract payment on the lead.
 */
export async function fetchLeadGrossTotalInNis(
  clientId: string | number,
  leadType: string | null | undefined,
  _currencyInput?: CurrencyInput,
  _fallback?: { subtotal: number; vat: number; total: number },
): Promise<LeadTotalNisResult | null> {
  await loadAccountingCurrenciesMap();

  const idStr = String(clientId);
  const isLegacy = leadType === 'legacy' || idStr.startsWith('legacy_');

  let result: { totalNis: number; isLocalCurrency: boolean; proformaCount: number };
  if (isLegacy) {
    const legacyId = parseInt(idStr.replace(/^legacy_/, ''), 10);
    if (!legacyId || Number.isNaN(legacyId)) return null;
    result = await fetchLegacyPlanTotalNis(legacyId);
  } else {
    result = await fetchNewLeadPlanTotalNis(clientId);
  }

  if (result.proformaCount === 0) {
    return null;
  }

  return {
    totalNis: result.totalNis,
    isLocalCurrency: result.isLocalCurrency,
    proformaCount: result.proformaCount,
  };
}
