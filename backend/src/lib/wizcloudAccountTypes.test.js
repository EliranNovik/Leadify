const test = require('node:test');
const assert = require('node:assert/strict');
const {
  WIZCLOUD_ACCOUNT_TYPES,
  DEFAULT_WIZCLOUD_MAIN_ACCOUNT,
  normalizeWizcloudMainAccount,
} = require('./wizcloudAccountTypes');
const { documentIdFromIsoCode } = require('./wizcloudDocumentTypes');

test('account types are the full MainAccount table, not four hardcoded cards', () => {
  assert.ok(WIZCLOUD_ACCOUNT_TYPES.length >= 50);
  assert.equal(WIZCLOUD_ACCOUNT_TYPES[0].nameHe, 'לקוחות');
  assert.equal(normalizeWizcloudMainAccount(3), 3);
  assert.equal(normalizeWizcloudMainAccount(26), 26);
  assert.equal(normalizeWizcloudMainAccount(99), DEFAULT_WIZCLOUD_MAIN_ACCOUNT);
  assert.equal(normalizeWizcloudMainAccount('nope', { allowDefault: false }), null);
});

test('tax receipt document id follows currency, not a Finances dropdown', () => {
  assert.equal(documentIdFromIsoCode('ILS'), 2);
  assert.equal(documentIdFromIsoCode('₪'), 2);
  assert.equal(documentIdFromIsoCode('USD'), 62);
  assert.equal(documentIdFromIsoCode('EUR'), 62);
});
