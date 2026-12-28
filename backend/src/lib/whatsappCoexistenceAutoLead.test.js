const test = require('node:test');
const assert = require('node:assert/strict');
const { shouldAutoCreateLead } = require('./whatsappCoexistenceAutoLead');

test('creates a lead only when the toggle is on and no lead was found', () => {
  assert.equal(shouldAutoCreateLead({
    enabled: true,
    phone: '972501112233',
    link: { leadId: null, legacyId: null, contactId: null },
  }), true);
});

test('creates a lead for a CRM contact that is not connected to any lead', () => {
  assert.equal(shouldAutoCreateLead({
    enabled: true,
    phone: '+972 50-111-2233',
    link: { leadId: null, legacyId: null, contactId: 9 },
  }), true);
});

test('does not create a lead when a new or legacy lead already matches the phone', () => {
  assert.equal(shouldAutoCreateLead({
    enabled: true,
    phone: '972501112233',
    link: { leadId: 'lead-1', legacyId: null },
  }), false);
  assert.equal(shouldAutoCreateLead({
    enabled: true,
    phone: '972501112233',
    link: { leadId: null, legacyId: 44 },
  }), false);
});

test('does not create a lead for a stored WABA or employee phone even when the toggle is on', () => {
  const protectedPhones = new Set(['972547652074', '972533362864']);
  assert.equal(shouldAutoCreateLead({
    enabled: true,
    phone: '+972 54-765-2074',
    link: {},
    protectedPhones,
  }), false);
  assert.equal(shouldAutoCreateLead({
    enabled: true,
    phone: '0533362864',
    link: {},
    protectedPhones,
  }), false);
  assert.equal(shouldAutoCreateLead({
    enabled: true,
    phone: '972501112233',
    link: {},
    protectedPhones,
    staffLookupFailed: true,
  }), false);
});

test('does not create a lead when the toggle is off, the lookup failed, or the phone is the WABA number', () => {
  assert.equal(shouldAutoCreateLead({
    enabled: false,
    phone: '972501112233',
    link: {},
  }), false);
  assert.equal(shouldAutoCreateLead({
    enabled: true,
    phone: '972501112233',
    link: {},
    lookupFailed: true,
  }), false);
  assert.equal(shouldAutoCreateLead({
    enabled: true,
    phone: '0501112233',
    ownPhone: '+972 50-111-2233',
    link: {},
  }), false);
});
