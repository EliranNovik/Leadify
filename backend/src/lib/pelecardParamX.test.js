const test = require('node:test');
const assert = require('node:assert/strict');
const {
  PELECARD_PARAM_X_MAX,
  buildLeadContactParamX,
  buildLeadPlanInstallmentParamX,
  parseLeadContactParamX,
  parseLeadPlanInstallmentParamX,
  resolveLeadNumberForParamX,
  resolvePelecardParamX,
  isLegacyPaymentLink,
} = require('./pelecardParamX');

test('new lead uses leads.lead_number via client_id join', () => {
  assert.equal(
    resolveLeadNumberForParamX({
      client_id: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',
      leads: { lead_number: '12345/2' },
      plan_contact_id: 10,
    }),
    '12345.2',
  );
  assert.equal(
    isLegacyPaymentLink({
      client_id: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',
      leads: { lead_number: '12345/2' },
    }),
    false,
  );
});

test('new lead does not fall back to legacy_id', () => {
  assert.equal(
    resolveLeadNumberForParamX({
      client_id: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',
      legacy_id: null,
      plan_contact_id: 10,
    }),
    null,
  );
});

test('legacy lead uses payment_links.legacy_id (leads_lead.id)', () => {
  assert.equal(
    resolveLeadNumberForParamX({
      legacy_id: 554433,
      is_legacy_payment_plan: true,
      client_id: null,
      plan_contact_id: 22,
    }),
    '554433',
  );
  assert.equal(
    buildLeadContactParamX({
      legacy_id: 554433,
      is_legacy_payment_plan: true,
      plan_contact_id: 22,
    }),
    '554433-22',
  );
});

test('legacy lead accepts legacy_ prefix on client_id', () => {
  assert.equal(
    resolveLeadNumberForParamX({
      client_id: 'legacy_99887',
      plan_contact_id: 3,
    }),
    '99887',
  );
});

test('builds installment-unique ParamX from lead number and payment_plan_id', () => {
  assert.equal(
    buildLeadPlanInstallmentParamX({
      payment_plan_id: 991122,
      client_id: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',
      leads: { lead_number: '12345' },
    }),
    '12345-n991122',
  );
  assert.equal(
    buildLeadPlanInstallmentParamX({
      payment_plan_id: 88,
      is_legacy_payment_plan: true,
      legacy_id: 554433,
    }),
    '554433-l88',
  );
});

test('sibling installments on the same contact get different ParamX values', () => {
  const base = {
    plan_contact_id: 678,
    client_id: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',
    leads: { lead_number: '12345' },
  };
  const first = buildLeadPlanInstallmentParamX({ ...base, payment_plan_id: 101 });
  const second = buildLeadPlanInstallmentParamX({ ...base, payment_plan_id: 102 });
  assert.equal(first, '12345-n101');
  assert.equal(second, '12345-n102');
  assert.notEqual(first, second);
});

test('equal-amount siblings stay unique even when contact ParamX would collide', () => {
  const sharedContact = buildLeadContactParamX({
    plan_contact_id: 678,
    client_id: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',
    leads: { lead_number: '12345' },
    payment_plan_id: 101,
  });
  assert.equal(sharedContact, '12345-678');
  const a = buildLeadPlanInstallmentParamX({
    plan_contact_id: 678,
    payment_plan_id: 101,
    client_id: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',
    leads: { lead_number: '12345' },
  });
  const b = buildLeadPlanInstallmentParamX({
    plan_contact_id: 678,
    payment_plan_id: 102,
    client_id: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',
    leads: { lead_number: '12345' },
  });
  assert.notEqual(a, b);
  assert.notEqual(a, sharedContact);
});

test('sanitizes sublead slash for installment ParamX', () => {
  assert.equal(
    buildLeadPlanInstallmentParamX({
      payment_plan_id: 99,
      client_id: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',
      leads: { lead_number: '12345/2' },
    }),
    '12345.2-n99',
  );
});

test('stays within Pelecard 19-char ParamX limit and keeps full plan id', () => {
  const value = buildLeadPlanInstallmentParamX({
    payment_plan_id: 123456789,
    client_id: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',
    leads: { lead_number: '987654321012345' },
  });
  assert.ok(value);
  assert.ok(value.length <= PELECARD_PARAM_X_MAX);
  assert.match(value, /-n123456789$/);
});

test('resolve prefers installment-unique ParamX over secure_token and stored shared ParamX', () => {
  const value = resolvePelecardParamX(
    {
      payment_plan_id: 42,
      plan_contact_id: 99,
      client_id: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',
      leads: { lead_number: '9001' },
      secure_token: 'payment_1760000000123_abcdef',
      pelecard_raw_response: { paramX: '9001-99' },
    },
    'payment_1760000000123_abcdef',
  );
  assert.equal(value, '9001-n42');
});

test('parses installment-unique ParamX back', () => {
  assert.deepEqual(parseLeadPlanInstallmentParamX('12345.2-n678'), {
    leadNumber: '12345.2',
    paymentPlanId: 678,
    isLegacyPaymentPlan: false,
  });
  assert.deepEqual(parseLeadPlanInstallmentParamX('554433-l88'), {
    leadNumber: '554433',
    paymentPlanId: 88,
    isLegacyPaymentPlan: true,
  });
  assert.deepEqual(parseLeadPlanInstallmentParamX('n991122'), {
    leadNumber: null,
    paymentPlanId: 991122,
    isLegacyPaymentPlan: false,
  });
});

test('older shared contact ParamX still parses, but not as installment-unique', () => {
  assert.equal(parseLeadPlanInstallmentParamX('12345-678'), null);
  assert.deepEqual(parseLeadContactParamX('12345-678'), {
    leadNumber: '12345',
    planContactId: 678,
  });
  assert.equal(parseLeadContactParamX('12345-n678'), null);
});

test('returns null installment ParamX when payment_plan_id is missing', () => {
  assert.equal(
    buildLeadPlanInstallmentParamX({
      plan_contact_id: 678,
      client_id: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',
      leads: { lead_number: '12345' },
    }),
    null,
  );
});
