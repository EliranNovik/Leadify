const test = require('node:test');
const assert = require('node:assert/strict');
const { duplicateWizcloudInvoiceReason } = require('./wizcloudInvoiceDedupe');

test('skips a second create when the payment already has a WizCloud document', () => {
  assert.equal(
    duplicateWizcloudInvoiceReason({
      id: 'pay-1',
      status: 'paid',
      wizcloud_invoice_number: '3004',
      wizcloud_invoice_status: 'success',
    }),
    'already_created',
  );
  assert.equal(
    duplicateWizcloudInvoiceReason({
      id: 'pay-1',
      status: 'paid',
      wizcloud_stock_id: '635',
      wizcloud_invoice_status: null,
    }, { forceRetry: true }),
    'already_created',
  );
});

test('lets the first create through and blocks overlapping pending polls', () => {
  assert.equal(
    duplicateWizcloudInvoiceReason({ id: 'pay-1', status: 'paid', wizcloud_invoice_status: null }),
    null,
  );
  assert.equal(
    duplicateWizcloudInvoiceReason({
      id: 'pay-1',
      status: 'paid',
      wizcloud_invoice_status: 'pending',
    }),
    'in_progress',
  );
});
