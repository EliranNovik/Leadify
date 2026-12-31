/** WizCloud chart-of-accounts keys (מפתח חשבון) used as the income account on a receipt. */

export const DEFAULT_WIZCLOUD_INCOME_ACCOUNT_KEY = '8001';

export type WizcloudChartAccount = {
  key: string;
  nameHe: string;
  sortCode?: number | null;
  live?: boolean;
};

export const WIZCLOUD_INCOME_ACCOUNT_SEED: WizcloudChartAccount[] = [
  { key: '8001', nameHe: 'הכנסות חייבות', sortCode: 800 },
  { key: '8002', nameHe: 'הכנסות פטורות', sortCode: 800 },
  { key: '8003', nameHe: 'הכנסות נוטריון', sortCode: 800 },
  { key: '8005', nameHe: 'הכנסות מהוצאות לקוח חייבות', sortCode: 800 },
  { key: '8006', nameHe: 'הכנסות מהוצאות לקוח פטורות', sortCode: 800 },
];

export const WIZCLOUD_DEMO_ACCOUNT_SEED: WizcloudChartAccount[] = [
  { key: '40001', nameHe: 'הכנסות ממכירה בארץ - כולל מעמ' },
  { key: '40002', nameHe: 'הכנסות משרות' },
  { key: '50001', nameHe: 'הוצאות' },
  { key: '50002', nameHe: 'הוצאות חשמל' },
  { key: '50003', nameHe: 'הוצאות טלפון' },
  { key: '60001', nameHe: 'מעמ עסקאות' },
  { key: '70001', nameHe: 'ביטוח לאומי' },
  { key: '10001', nameHe: 'בנק לאומי' },
];

export function compactChartAccountKey(raw: unknown): string {
  const compact = String(raw || '').replace(/[\s-]/g, '').trim();
  if (!compact || compact === '---') return '';
  return compact.slice(0, 15);
}

export function isPriorityIncomeAccountKey(key: string | null | undefined): boolean {
  const n = Number(compactChartAccountKey(key));
  return Number.isFinite(n) && n >= 8000 && n <= 8099;
}

export function compareChartAccounts(a: WizcloudChartAccount, b: WizcloudChartAccount): number {
  const aPriority = isPriorityIncomeAccountKey(a.key) ? 0 : 1;
  const bPriority = isPriorityIncomeAccountKey(b.key) ? 0 : 1;
  if (aPriority !== bPriority) return aPriority - bPriority;
  const aNum = Number(a.key);
  const bNum = Number(b.key);
  if (Number.isFinite(aNum) && Number.isFinite(bNum) && aNum !== bNum) return aNum - bNum;
  return String(a.key).localeCompare(String(b.key), 'en', { numeric: true });
}

export function normalizeWizcloudIncomeAccountKey(
  raw: unknown,
  options: { allowDefault?: boolean } = {},
): string {
  const key = compactChartAccountKey(raw);
  if (key) return key;
  if (options.allowDefault === false) return '';
  return DEFAULT_WIZCLOUD_INCOME_ACCOUNT_KEY;
}

export function wizcloudIncomeAccountLabel(
  key: string | null | undefined,
  accounts: WizcloudChartAccount[] = [...WIZCLOUD_INCOME_ACCOUNT_SEED, ...WIZCLOUD_DEMO_ACCOUNT_SEED],
): string {
  const normalized = compactChartAccountKey(key);
  const row = accounts.find((item) => item.key === normalized);
  if (row?.nameHe) return `${row.key} · ${row.nameHe}`;
  return normalized;
}

/** Hide the SQL/seed default (8001) until that key exists on the connected WizCloud company. */
export function visibleWizcloudIncomeAccountKey(
  raw: unknown,
  accounts: WizcloudChartAccount[] = [],
): string {
  const key = normalizeWizcloudIncomeAccountKey(raw, { allowDefault: false });
  if (!key) return '';
  if (key === DEFAULT_WIZCLOUD_INCOME_ACCOUNT_KEY) {
    const row = accounts.find((item) => item.key === key);
    if (!row?.live) return '';
  }
  return key;
}

export function paymentPlanWizcloudFields(plan: { wizcloud_income_account_key?: unknown } | null | undefined) {
  return { wizcloudIncomeAccountKey: normalizeWizcloudIncomeAccountKey(plan?.wizcloud_income_account_key, { allowDefault: false }) };
}
