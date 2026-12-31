/**
 * Live WizCloud chart of accounts (מפתח חשבון) for the Finances income-account picker.
 * Official list/export needs a Report Planner datafile; existence is confirmed via
 * IndexApi/importIndex with insertnew=false (no write when the key already exists).
 */
const { getWizcloudSessionToken } = require('./wizcloudInvoiceService');
const {
  WIZCLOUD_INCOME_ACCOUNT_SEED,
  mergeChartAccounts,
  pickDefaultIncomeAccountKey,
  incomeAccountKeyRange,
  extraChartKeyRange,
  accountExistsFromImportPayload,
} = require('../lib/wizcloudChartAccounts');

const CACHE_TTL_MS = 15 * 60 * 1000;
const BATCH_SIZE = 15;

let cachedList = { accounts: null, dbName: '', fetchedAt: 0 };

function parseJson(rawText) {
  try {
    return rawText ? JSON.parse(rawText) : null;
  } catch {
    return { raw: String(rawText || '').slice(0, 300) };
  }
}

async function importIndexProbe(session, keys) {
  const rows = keys.map((AccountKey) => ({ AccountKey }));
  const response = await fetch(`https://${session.server}/IndexApi/importIndex`, {
    method: 'POST',
    headers: {
      Authorization: session.token,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      myindex: 'acc',
      insertnew: false,
      updexist: false,
      rows,
    }),
  });
  const payload = parseJson(await response.text());
  return { ok: response.ok, payload };
}

async function existingAccountKeys(session, keys) {
  const found = [];
  for (let i = 0; i < keys.length; i += BATCH_SIZE) {
    const batch = keys.slice(i, i + BATCH_SIZE);
    const singles = await Promise.all(
      batch.map(async (key) => {
        const probe = await importIndexProbe(session, [key]);
        return accountExistsFromImportPayload(probe.payload, probe.ok) ? key : null;
      }),
    );
    found.push(...singles.filter(Boolean));
  }
  return found;
}

async function fetchLiveChartAccounts() {
  const session = await getWizcloudSessionToken();
  const liveKeys = await existingAccountKeys(session, [...incomeAccountKeyRange(), ...extraChartKeyRange()]);
  return {
    dbName: session.dbName,
    accounts: mergeChartAccounts(liveKeys.map((key) => ({ key }))),
  };
}

async function listChartAccounts({ force = false } = {}) {
  if (
    !force &&
    Array.isArray(cachedList.accounts) &&
    cachedList.accounts.length > 0 &&
    Date.now() - cachedList.fetchedAt < CACHE_TTL_MS
  ) {
    return {
      success: true,
      accounts: cachedList.accounts,
      dbName: cachedList.dbName,
      cached: true,
      defaultKey: pickDefaultIncomeAccountKey(cachedList.accounts),
    };
  }

  try {
    const live = await fetchLiveChartAccounts();
    if (live.accounts.length > 0) {
      cachedList = { accounts: live.accounts, dbName: live.dbName, fetchedAt: Date.now() };
      return {
        success: true,
        accounts: live.accounts,
        dbName: live.dbName,
        cached: false,
        defaultKey: pickDefaultIncomeAccountKey(live.accounts),
      };
    }
  } catch (error) {
    console.error('[WizCloud] chart account fetch failed', error?.message || error);
  }

  const seeded = mergeChartAccounts([]);
  return {
    success: true,
    accounts: seeded,
    dbName: cachedList.dbName || '',
    cached: false,
    seeded: true,
    defaultKey: pickDefaultIncomeAccountKey(seeded),
  };
}

function chartAccountsAsPickerTypes(accounts) {
  return (accounts || []).map((row) => ({
    id: row.key,
    key: row.key,
    nameHe: row.nameHe || row.key,
    sortCode: row.sortCode ?? null,
  }));
}

module.exports = {
  listChartAccounts,
  chartAccountsAsPickerTypes,
  WIZCLOUD_INCOME_ACCOUNT_SEED,
};
