import { supabase } from './supabase';

const PROFORMA_PAGE_SIZE = 1000;
const PROFORMA_NAME_SUFFIX = ' Proforma';

/** Calendar year in Asia/Jerusalem, matching how invoices are dated in the CRM. */
export function currentProformaYear(now: Date = new Date()): number {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Jerusalem',
    year: 'numeric',
  }).formatToParts(now);
  const year = Number(parts.find((part) => part.type === 'year')?.value);
  return Number.isFinite(year) && year > 0 ? year : now.getFullYear();
}

export function formatProformaName(year: number, serial: number): string {
  return `${year}-${String(serial).padStart(2, '0')}${PROFORMA_NAME_SUFFIX}`;
}

/** Serial from "2026-1700 Proforma". Ignores other years and date-like strings. */
export function extractProformaSerial(label: string | null | undefined, year: number): number | null {
  const text = String(label || '');
  if (!text) return null;
  const match = text.match(new RegExp(`(?:^|[^0-9])${year}-(\\d+)\\s+Proforma`));
  if (!match) return null;
  const serial = parseInt(match[1], 10);
  return Number.isFinite(serial) && serial > 0 ? serial : null;
}

export function parseProformaDisplayName(proforma: unknown): string {
  if (proforma == null) return '';
  if (typeof proforma === 'object' && !Array.isArray(proforma)) {
    const name = (proforma as { proformaName?: unknown }).proformaName;
    return name != null ? String(name).trim() : '';
  }
  if (typeof proforma !== 'string') return '';
  const raw = proforma.trim();
  if (!raw) return '';
  try {
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      const name = (parsed as { proformaName?: unknown }).proformaName;
      if (name != null && String(name).trim()) return String(name).trim();
    }
  } catch {
    // Stored as a plain label rather than JSON.
  }
  return raw;
}

function serialFromPayload(proforma: unknown, year: number): number {
  return extractProformaSerial(parseProformaDisplayName(proforma), year) || 0;
}

function isMissingRpc(error: { message?: string; code?: string } | null): boolean {
  if (!error) return false;
  const message = String(error.message || '');
  const code = String(error.code || '');
  return (
    code === 'PGRST202' ||
    code === '42883' ||
    /allocate_next_proforma_name|schema cache|could not find/i.test(message)
  );
}

async function maxSerialFromPagedColumn(
  table: 'payment_plans' | 'proformainvoice',
  column: 'proforma' | 'notes',
  year: number,
): Promise<number> {
  let max = 0;
  let from = 0;
  for (;;) {
    const { data, error } = await supabase
      .from(table)
      .select(column)
      .not(column, 'is', null)
      .order('id', { ascending: true })
      .range(from, from + PROFORMA_PAGE_SIZE - 1);
    if (error) throw error;
    const rows = data || [];
    for (const row of rows) {
      const value = (row as Record<string, unknown>)[column];
      const serial =
        column === 'proforma'
          ? serialFromPayload(value, year)
          : extractProformaSerial(value != null ? String(value) : '', year) || 0;
      if (serial > max) max = serial;
    }
    if (rows.length < PROFORMA_PAGE_SIZE) break;
    from += PROFORMA_PAGE_SIZE;
  }
  return max;
}

async function maxExistingProformaSerial(year: number): Promise<number> {
  const fromPlans = await maxSerialFromPagedColumn('payment_plans', 'proforma', year);
  let fromLegacy = 0;
  try {
    fromLegacy = await maxSerialFromPagedColumn('proformainvoice', 'notes', year);
  } catch (err) {
    console.warn('[proforma] legacy notes scan:', err);
  }
  return Math.max(fromPlans, fromLegacy);
}

/** True when `name` is a later serial than every invoice already stored for `year`. */
export function proformaNameAdvancesPastMax(
  name: string | null | undefined,
  year: number,
  maxExisting: number,
): boolean {
  const serial = extractProformaSerial(name, year);
  return serial != null && serial > maxExisting;
}

/**
 * Next globally unique proforma name for the current year: `YYYY-N Proforma`.
 * Prefers the database allocator (no 1000-row cap, no races). A returned name is
 * kept only when its serial is higher than every stored invoice, so a truncated
 * allocator result such as `2026-51` cannot be reused after `2026-4692`.
 */
export async function generateProformaName(): Promise<string> {
  const year = currentProformaYear();
  const maxNumber = await maxExistingProformaSerial(year);
  const { data, error } = await supabase.rpc('allocate_next_proforma_name', { p_year: year });
  if (!error && typeof data === 'string' && proformaNameAdvancesPastMax(data.trim(), year, maxNumber)) {
    return data.trim();
  }
  if (error && !isMissingRpc(error)) {
    console.warn('[proforma] allocate_next_proforma_name:', error.message || error);
  } else if (!error && typeof data === 'string' && data.trim()) {
    console.warn('[proforma] allocate_next_proforma_name returned a serial that is already used:', data.trim());
  }

  // Rescan after the allocator call so a payment-plan batch sees the invoice saved just before this one.
  const latestMax = await maxExistingProformaSerial(year);
  return formatProformaName(year, Math.max(maxNumber, latestMax) + 1);
}

export type SavedProformaPaymentAmounts = {
  value: number;
  valueVat: number;
  currency?: string | null;
  order?: string | null;
};

/**
 * Rewrite the amounts on an existing saved proforma after the payment row is edited.
 * Keeps the proforma name, bank details, and other document fields.
 */
export function rewriteSavedProformaAmounts(
  proformaRaw: unknown,
  payment: SavedProformaPaymentAmounts,
): string | null {
  if (proformaRaw == null) return null;
  let parsed: Record<string, unknown>;
  try {
    parsed =
      typeof proformaRaw === 'string'
        ? (JSON.parse(proformaRaw) as Record<string, unknown>)
        : (proformaRaw as Record<string, unknown>);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;

  const value = Number(payment.value);
  const valueVat = Number(payment.valueVat);
  if (!Number.isFinite(value) || value < 0) return null;
  const vat = Number.isFinite(valueVat) && valueVat > 0 ? valueVat : 0;
  const totalWithVat = Math.round((value + vat) * 100) / 100;
  const currency =
    typeof payment.currency === 'string' && payment.currency.trim()
      ? payment.currency.trim()
      : typeof parsed.currency === 'string'
        ? parsed.currency
        : '₪';

  const existingRows = Array.isArray(parsed.rows) ? parsed.rows : [];
  const rows =
    existingRows.length === 1 && existingRows[0] && typeof existingRows[0] === 'object'
      ? [
          {
            ...(existingRows[0] as Record<string, unknown>),
            description:
              typeof payment.order === 'string' && payment.order.trim()
                ? payment.order
                : (existingRows[0] as { description?: unknown }).description,
            qty: 1,
            rate: value,
            total: value,
          },
        ]
      : existingRows.length > 0
        ? existingRows
        : [{ description: payment.order || 'Payment', qty: 1, rate: value, total: value }];

  return JSON.stringify({
    ...parsed,
    payment: totalWithVat,
    base: value,
    vat,
    rows,
    total: value,
    totalWithVat,
    addVat: vat > 0,
    currency,
  });
}

/**
 * Keep a name reserved when the drawer opened, unless that serial is already stored.
 * Used on save so a stale `2026-51 Proforma` is replaced before the invoice is written.
 */
export async function resolveProformaNameForSave(preferred?: string | null): Promise<string> {
  const year = currentProformaYear();
  const preferredName = typeof preferred === 'string' ? preferred.trim() : '';
  if (preferredName) {
    const maxNumber = await maxExistingProformaSerial(year);
    if (proformaNameAdvancesPastMax(preferredName, year, maxNumber)) {
      return preferredName;
    }
  }
  return generateProformaName();
}
