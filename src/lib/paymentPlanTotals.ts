import { convertToNIS, ensureBoiRatesReady, type BoiRatesSnapshot } from './boiCurrencyConversion';
import { isExpenseNoVatPayment } from './proformaVat';

export type PaymentPlanTotalRow = {
  value?: unknown;
  value_vat?: unknown;
  vat_value?: unknown;
  currency?: unknown;
  currency_id?: unknown;
  payment_order?: unknown;
  order?: unknown;
  expense_paid_by?: unknown;
};

export type PaymentPlanTotals = {
  hasPlan: boolean;
  hasContractPayments: boolean;
  mixedCurrency: boolean;
  currencyId: number | null;
  base: number | null;
  vat: number | null;
  gross: number | null;
  expenseNoVat: number | null;
};

export function paymentPlanCurrencyId(row: PaymentPlanTotalRow, fallbackId = 1): number {
  const rawId = row.currency_id;
  const numericId = typeof rawId === 'string' ? parseInt(rawId, 10) : Number(rawId);
  if (Number.isFinite(numericId) && numericId > 0) return numericId;

  const symbol = String(row.currency ?? '').trim();
  switch (symbol) {
    case '₪':
    case 'ILS':
    case 'NIS':
      return 1;
    case '€':
    case 'EUR':
      return 2;
    case '$':
    case 'USD':
      return 3;
    case '£':
    case 'GBP':
      return 4;
    default:
      return fallbackId;
  }
}

function rowAmount(value: unknown): number {
  const amount = Number(value ?? 0);
  return Number.isFinite(amount) ? amount : 0;
}

function isContractRow(row: PaymentPlanTotalRow): boolean {
  return !isExpenseNoVatPayment((row.payment_order ?? row.order) as string | number | null | undefined);
}

/**
 * Sum contract payment rows without adding different currencies together.
 * One currency keeps that currency. Mixed currencies are converted to NIS.
 */
export async function summarizePaymentPlanRows(
  rows: PaymentPlanTotalRow[],
  fallbackCurrencyId = 1,
  snapshot?: BoiRatesSnapshot,
): Promise<PaymentPlanTotals> {
  const rates = snapshot ?? (await ensureBoiRatesReady());
  const currencyIds = new Set<number>();
  let expenseNoVat = 0;
  let hasContractPayments = false;

  const contractRows: Array<{ base: number; vat: number; currencyId: number }> = [];
  for (const row of rows) {
    const base = rowAmount(row.value);
    const vat = rowAmount(row.value_vat ?? row.vat_value);
    if (!isContractRow(row)) {
      if (String(row.expense_paid_by || '').toLowerCase() === 'firm') continue;
      expenseNoVat += base + vat;
      continue;
    }
    hasContractPayments = true;
    const currencyId = paymentPlanCurrencyId(row, fallbackCurrencyId);
    currencyIds.add(currencyId);
    contractRows.push({ base, vat, currencyId });
  }

  if (!hasContractPayments) {
    return {
      hasPlan: rows.length > 0,
      hasContractPayments: false,
      mixedCurrency: false,
      currencyId: null,
      base: null,
      vat: null,
      gross: null,
      expenseNoVat: expenseNoVat > 0 ? expenseNoVat : null,
    };
  }

  const mixedCurrency = currencyIds.size > 1;
  const currencyId = mixedCurrency ? 1 : Array.from(currencyIds)[0] ?? fallbackCurrencyId;
  let base = 0;
  let vat = 0;
  for (const row of contractRows) {
    if (mixedCurrency) {
      base += convertToNIS(row.base, row.currencyId, rates);
      vat += convertToNIS(row.vat, row.currencyId, rates);
    } else {
      base += row.base;
      vat += row.vat;
    }
  }

  return {
    hasPlan: rows.length > 0,
    hasContractPayments: true,
    mixedCurrency,
    currencyId,
    base: Math.round(base * 100) / 100,
    vat: Math.round(vat * 100) / 100,
    gross: Math.round((base + vat) * 100) / 100,
    expenseNoVat: expenseNoVat > 0 ? Math.round(expenseNoVat * 100) / 100 : null,
  };
}

export function feeAmountInCurrency(
  amount: number,
  feeCurrencyId: number,
  targetCurrencyId: number,
  snapshot?: BoiRatesSnapshot,
): number {
  if (!(amount > 0)) return 0;
  if (feeCurrencyId === targetCurrencyId) return amount;
  const feeNis = convertToNIS(amount, feeCurrencyId, snapshot);
  if (targetCurrencyId === 1) return feeNis;
  const targetNisPerUnit = convertToNIS(1, targetCurrencyId, snapshot);
  if (!(targetNisPerUnit > 0)) return feeNis;
  return feeNis / targetNisPerUnit;
}
