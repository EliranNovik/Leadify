const test = require('node:test');
const assert = require('node:assert/strict');
const {
  ALLOWED_DOCUMENT_IDS,
  DEFAULT_WIZCLOUD_DOCUMENT_ID,
  WIZCLOUD_DOCUMENT_TYPES,
  normalizeWizcloudDocumentId,
} = require('./wizcloudDocumentTypes');
const { pickAutoSyncContactIds } = require('./wizcloudAccountPick');

test('createInvReceipt document types are 2, 62, and 87', () => {
  assert.deepEqual(
    WIZCLOUD_DOCUMENT_TYPES.map((row) => row.id),
    [2, 62, 87],
  );
  assert.equal(ALLOWED_DOCUMENT_IDS.has(2), true);
  assert.equal(ALLOWED_DOCUMENT_IDS.has(1), false);
  assert.equal(normalizeWizcloudDocumentId(62), 62);
  assert.equal(normalizeWizcloudDocumentId(99), DEFAULT_WIZCLOUD_DOCUMENT_ID);
  assert.equal(normalizeWizcloudDocumentId('87'), 87);
  assert.equal(normalizeWizcloudDocumentId('nope', { allowDefault: false }), null);
});

test('auto-create prefers the payment-row contact, then main, then any named contact', () => {
  const contacts = [
    { id: 10, isMain: false, name: 'Payee', id_passport: null },
    { id: 20, isMain: true, name: 'Main', id_passport: '111' },
    { id: 30, isMain: false, name: 'Other', id_passport: '222' },
  ];
  assert.deepEqual(pickAutoSyncContactIds(contacts, 30), [30]);
  assert.deepEqual(pickAutoSyncContactIds(contacts, 10), [10]);
  assert.deepEqual(pickAutoSyncContactIds(contacts), [20]);
  assert.deepEqual(pickAutoSyncContactIds([{ id: 1, isMain: true, name: '', id_passport: '---' }]), []);
});
