const test = require('node:test');
const assert = require('node:assert/strict');
const {
  DEFAULT_WIZCLOUD_INCOME_ACCOUNT_KEY,
  WIZCLOUD_INCOME_ACCOUNT_SEED,
  compactChartAccountKey,
  normalizeWizcloudIncomeAccountKey,
  wizcloudIncomeAccountLabel,
  mergeChartAccounts,
  pickDefaultIncomeAccountKey,
  accountExistsFromImportPayload,
} = require('./wizcloudChartAccounts');

test('income seeds are the 8000-series cards from דפדוף בחשבונות rows 59-63', () => {
  assert.deepEqual(
    WIZCLOUD_INCOME_ACCOUNT_SEED.map((row) => row.key),
    ['8001', '8002', '8003', '8005', '8006'],
  );
  assert.equal(WIZCLOUD_INCOME_ACCOUNT_SEED.find((row) => row.key === '8003').nameHe, 'הכנסות נוטריון');
  assert.equal(DEFAULT_WIZCLOUD_INCOME_ACCOUNT_KEY, '8001');
});

test('normalizeWizcloudIncomeAccountKey keeps chart keys as strings', () => {
  assert.equal(normalizeWizcloudIncomeAccountKey('8003'), '8003');
  assert.equal(normalizeWizcloudIncomeAccountKey(' 800-5 '), '8005');
  assert.equal(normalizeWizcloudIncomeAccountKey(''), DEFAULT_WIZCLOUD_INCOME_ACCOUNT_KEY);
  assert.equal(normalizeWizcloudIncomeAccountKey('---', { allowDefault: false }), '');
});

test('mergeChartAccounts prefers live keys and fills names from the seed', () => {
  const merged = mergeChartAccounts([{ key: '8007' }, { AccountKey: '8003', FullName: 'הכנסות נוטריון' }]);
  assert.ok(merged.some((row) => row.key === '8001' && row.nameHe === 'הכנסות חייבות'));
  assert.ok(merged.some((row) => row.key === '8007'));
  assert.equal(merged.find((row) => row.key === '8003').nameHe, 'הכנסות נוטריון');
});

test('8000 income keys stay at the top, Demo keys follow', () => {
  const merged = mergeChartAccounts([{ key: '40001' }, { key: '8003' }]);
  assert.ok(Number(merged[0].key) >= 8000);
  assert.ok(merged.some((row) => row.key === '40001' && row.nameHe.includes('הכנסות ממכירה')));
  const firstOther = merged.findIndex((row) => Number(row.key) < 8000 || Number(row.key) > 8099);
  assert.ok(firstOther > 0);
  assert.ok(merged.slice(0, firstOther).every((row) => Number(row.key) >= 8000 && Number(row.key) <= 8099));
});

test('accountExistsFromImportPayload reads WizCloud importIndex replies', () => {
  assert.equal(accountExistsFromImportPayload({ statusCode: 200, status: { errors: 'OK' } }, true), true);
  assert.equal(
    accountExistsFromImportPayload(
      { statusCode: 500, status: [{ index: 0, errors: 'AccountKey=8004 does not exist and insertnew flag is false' }] },
      false,
    ),
    false,
  );
});

test('label shows מפתח · שם', () => {
  assert.equal(wizcloudIncomeAccountLabel('8003'), '8003 · הכנסות נוטריון');
  assert.equal(compactChartAccountKey('8003'), '8003');
});

test('pickDefaultIncomeAccountKey uses 8001 when live, else Demo 40001', () => {
  const with8001 = mergeChartAccounts([{ key: '8001' }, { key: '40001' }]);
  assert.equal(pickDefaultIncomeAccountKey(with8001), '8001');
  const demoOnly = mergeChartAccounts([{ key: '40001' }, { key: '40002' }]);
  assert.equal(pickDefaultIncomeAccountKey(demoOnly), '40001');
  assert.equal(pickDefaultIncomeAccountKey(mergeChartAccounts([])), '8001');
});
