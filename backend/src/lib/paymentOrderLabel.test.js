const test = require('node:test');
const assert = require('node:assert/strict');
const { paymentOrderLabel } = require('./paymentOrderLabel');

test('paymentOrderLabel stays English by default', () => {
  assert.equal(paymentOrderLabel(90), 'Single Payment');
  assert.equal(paymentOrderLabel('Single Payment'), 'Single Payment');
});

test('paymentOrderLabel uses Hebrew titles when language is he', () => {
  assert.equal(paymentOrderLabel(90, 'he'), 'תשלום חד פעמי');
  assert.equal(paymentOrderLabel('Single Payment', 'he'), 'תשלום חד פעמי');
  assert.equal(paymentOrderLabel(1, 'he'), 'תשלום ראשון');
});
