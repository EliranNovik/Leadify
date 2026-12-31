/**
 * WizCloud chart-of-accounts keys (מפתח חשבון), not MainAccount types.
 * Income cards the office added live in the 8000 range (8001, 8002, 8003, 8005, 8006).
 */

const DEFAULT_WIZCLOUD_INCOME_ACCOUNT_KEY = '8001';

const WIZCLOUD_INCOME_ACCOUNT_SEED = [
  { key: '8001', nameHe: 'הכנסות חייבות', sortCode: 800 },
  { key: '8002', nameHe: 'הכנסות פטורות', sortCode: 800 },
  { key: '8003', nameHe: 'הכנסות נוטריון', sortCode: 800 },
  { key: '8005', nameHe: 'הכנסות מהוצאות לקוח חייבות', sortCode: 800 },
  { key: '8006', nameHe: 'הכנסות מהוצאות לקוח פטורות', sortCode: 800 },
];

/** Chart keys that exist on the WizCloud Demo company, for local testing. */
const WIZCLOUD_DEMO_ACCOUNT_SEED = [
  { key: '40001', nameHe: 'הכנסות ממכירה בארץ - כולל מעמ' },
  { key: '40002', nameHe: 'הכנסות משרות' },
  { key: '50001', nameHe: 'הוצאות' },
  { key: '50002', nameHe: 'הוצאות חשמל' },
  { key: '50003', nameHe: 'הוצאות טלפון' },
  { key: '60001', nameHe: 'מעמ עסקאות' },
  { key: '70001', nameHe: 'ביטוח לאומי' },
  { key: '10001', nameHe: 'בנק לאומי' },
];

const SEED_BY_KEY = new Map(
  [...WIZCLOUD_INCOME_ACCOUNT_SEED, ...WIZCLOUD_DEMO_ACCOUNT_SEED].map((row) => [row.key, row]),
);

function isPriorityIncomeAccountKey(key) {
  const n = Number(compactChartAccountKey(key));
  return Number.isFinite(n) && n >= 8000 && n <= 8099;
}

function compareChartAccounts(a, b) {
  const aPriority = isPriorityIncomeAccountKey(a.key) ? 0 : 1;
  const bPriority = isPriorityIncomeAccountKey(b.key) ? 0 : 1;
  if (aPriority !== bPriority) return aPriority - bPriority;
  const aNum = Number(a.key);
  const bNum = Number(b.key);
  if (Number.isFinite(aNum) && Number.isFinite(bNum) && aNum !== bNum) return aNum - bNum;
  return String(a.key).localeCompare(String(b.key), 'en', { numeric: true });
}

function compactChartAccountKey(raw) {
  const compact = String(raw || '').replace(/[\s-]/g, '').trim();
  if (!compact || compact === '---') return '';
  return compact.slice(0, 15);
}

function normalizeWizcloudIncomeAccountKey(raw, options = {}) {
  const key = compactChartAccountKey(raw);
  if (key) return key;
  if (options.allowDefault === false) return '';
  return DEFAULT_WIZCLOUD_INCOME_ACCOUNT_KEY;
}

function wizcloudIncomeAccountLabel(key, accounts = WIZCLOUD_INCOME_ACCOUNT_SEED) {
  const normalized = compactChartAccountKey(key);
  const row = accounts.find((item) => item.key === normalized) || SEED_BY_KEY.get(normalized);
  if (row?.nameHe) return `${row.key} · ${row.nameHe}`;
  return normalized || DEFAULT_WIZCLOUD_INCOME_ACCOUNT_KEY;
}

function mergeChartAccounts(liveRows) {
  const byKey = new Map();
  for (const seed of WIZCLOUD_INCOME_ACCOUNT_SEED) {
    byKey.set(seed.key, { ...seed, priority: true, live: false });
  }
  for (const seed of WIZCLOUD_DEMO_ACCOUNT_SEED) {
    byKey.set(seed.key, { ...seed, priority: false, live: false });
  }
  for (const row of Array.isArray(liveRows) ? liveRows : []) {
    const key = compactChartAccountKey(row?.key ?? row?.AccountKey ?? row?.id);
    if (!key) continue;
    const seed = SEED_BY_KEY.get(key);
    byKey.set(key, {
      key,
      nameHe: String(row?.nameHe || row?.FullName || row?.name || seed?.nameHe || '').trim(),
      sortCode: Number.isFinite(Number(row?.sortCode ?? row?.SortGroup))
        ? Number(row.sortCode ?? row.SortGroup)
        : seed?.sortCode ?? null,
      priority: isPriorityIncomeAccountKey(key),
      live: true,
    });
  }
  return [...byKey.values()].sort(compareChartAccounts);
}

const DEMO_INCOME_DEFAULT_KEYS = ['40001', '40002'];

function pickDefaultIncomeAccountKey(accounts) {
  const rows = Array.isArray(accounts) ? accounts : [];
  const liveKeys = new Set(
    rows
      .filter((row) => row?.live)
      .map((row) => compactChartAccountKey(row.key))
      .filter(Boolean),
  );
  if (liveKeys.has(DEFAULT_WIZCLOUD_INCOME_ACCOUNT_KEY)) return DEFAULT_WIZCLOUD_INCOME_ACCOUNT_KEY;
  for (const key of DEMO_INCOME_DEFAULT_KEYS) {
    if (liveKeys.has(key)) return key;
  }
  const firstLiveIncome = rows.find((row) => {
    if (!row?.live) return false;
    const n = Number(row.key);
    return Number.isFinite(n) && n >= 40000 && n < 50000;
  });
  if (firstLiveIncome?.key) return compactChartAccountKey(firstLiveIncome.key);
  const firstLive = rows.find((row) => row?.live && compactChartAccountKey(row.key));
  if (firstLive?.key) return compactChartAccountKey(firstLive.key);
  return DEFAULT_WIZCLOUD_INCOME_ACCOUNT_KEY;
}

function incomeAccountKeyRange() {
  const keys = [];
  for (let n = 8000; n <= 8099; n += 1) keys.push(String(n));
  return keys;
}

function extraChartKeyRange() {
  const keys = [];
  for (let n = 40000; n <= 40010; n += 1) keys.push(String(n));
  for (let n = 50000; n <= 50010; n += 1) keys.push(String(n));
  for (let n = 10000; n <= 10005; n += 1) keys.push(String(n));
  for (let n = 60000; n <= 60005; n += 1) keys.push(String(n));
  for (let n = 70000; n <= 70005; n += 1) keys.push(String(n));
  return keys;
}

function accountExistsFromImportPayload(payload, responseOk) {
  const statusCode = Number(payload?.statusCode ?? 0);
  const status = payload?.status;
  if (statusCode === 200 && (status === 'OK' || status?.errors === 'OK')) return true;
  const text = typeof status === 'string' ? status : JSON.stringify(status || payload || '');
  if (/does not exist/i.test(text)) return false;
  return Boolean(responseOk && statusCode === 200);
}

module.exports = {
  DEFAULT_WIZCLOUD_INCOME_ACCOUNT_KEY,
  WIZCLOUD_INCOME_ACCOUNT_SEED,
  WIZCLOUD_DEMO_ACCOUNT_SEED,
  compactChartAccountKey,
  normalizeWizcloudIncomeAccountKey,
  wizcloudIncomeAccountLabel,
  isPriorityIncomeAccountKey,
  mergeChartAccounts,
  pickDefaultIncomeAccountKey,
  incomeAccountKeyRange,
  extraChartKeyRange,
  accountExistsFromImportPayload,
};
