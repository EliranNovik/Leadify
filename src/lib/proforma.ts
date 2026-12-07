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

/**
 * Next globally unique proforma name for the current year: `YYYY-N Proforma`.
 * Prefers the database allocator (no 1000-row cap, no races). Falls back to a paged scan.
 */
export async function generateProformaName(): Promise<string> {
  const year = currentProformaYear();
  const { data, error } = await supabase.rpc('allocate_next_proforma_name', { p_year: year });
  if (!error && typeof data === 'string' && data.trim()) {
    return data.trim();
  }
  if (error && !isMissingRpc(error)) {
    console.warn('[proforma] allocate_next_proforma_name:', error.message || error);
  }

  const maxNumber = await maxExistingProformaSerial(year);
  return formatProformaName(year, maxNumber + 1);
}
