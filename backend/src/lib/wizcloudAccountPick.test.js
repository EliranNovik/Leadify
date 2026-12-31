const test = require('node:test');
const assert = require('node:assert/strict');
const {
  contactHasAccountKey,
  pickAutoSyncContactIds,
  resolveCustomerAccountKey,
  fallbackLeadAccountKey,
} = require('./wizcloudAccountPick');

test('ID numbers over 15 characters cannot become a WizCloud account key', () => {
  assert.equal(contactHasAccountKey({ id_passport: '1234567890123456' }), false);
  assert.equal(contactHasAccountKey({ id_passport: '332-2244' }), true);
});

test('resolveCustomerAccountKey prefers passport, then lead_number, then legacy/new CRM id', () => {
  assert.equal(
    resolveCustomerAccountKey({ idPassport: '332-2244', leadNumber: 'L211325' }).key,
    '3322244',
  );
  assert.equal(resolveCustomerAccountKey({ idPassport: '332-2244' }).source, 'passport');
  assert.equal(resolveCustomerAccountKey({ idPassport: '3322244' }).taxFile, '3322244');

  const fromLead = resolveCustomerAccountKey({
    idPassport: '',
    leadNumber: 'L211325',
    leadId: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',
  });
  assert.equal(fromLead.key, 'L211325');
  assert.equal(fromLead.source, 'lead');
  assert.equal(fromLead.taxFile, '');

  const legacy = resolveCustomerAccountKey({
    idPassport: '---',
    leadNumber: '',
    leadId: 1300,
    isLegacy: true,
  });
  assert.equal(legacy.key, 'G1300');
  assert.equal(legacy.source, 'lead');

  const uuidFallback = fallbackLeadAccountKey({
    leadNumber: '',
    leadId: '12345678-1234-1234-1234-1234567890ab',
    isLegacy: false,
  });
  assert.equal(uuidFallback, 'N12345678123412');
  assert.equal(uuidFallback.length, 15);
});

test('falls back to the first named contact when there is no main', () => {
  assert.deepEqual(
    pickAutoSyncContactIds([
      { id: 1, isMain: false, name: '', id_passport: '' },
      { id: 2, isMain: false, name: 'Dana', id_passport: '' },
    ]),
    [2],
  );
});

test('auto-create prefers the payment-row contact even without a passport', () => {
  const contacts = [
    { id: 10, isMain: false, name: 'Payee', id_passport: null },
    { id: 20, isMain: true, name: 'Main', id_passport: '111' },
    { id: 30, isMain: false, name: 'Other', id_passport: '222' },
  ];
  assert.deepEqual(pickAutoSyncContactIds(contacts, 30), [30]);
  assert.deepEqual(pickAutoSyncContactIds(contacts, 10), [10]);
  assert.deepEqual(pickAutoSyncContactIds(contacts), [20]);
  assert.deepEqual(pickAutoSyncContactIds([{ id: 1, isMain: true, name: '', id_passport: '---' }]), []);
  assert.deepEqual(pickAutoSyncContactIds([{ id: 1, isMain: true, name: 'Ada', id_passport: '---' }]), [1]);
});
