const test = require('node:test');
const assert = require('node:assert/strict');
const {
  compactAccountKey,
  resolveReceiptAmounts,
  buildCreateInvReceiptBody,
} = require('./wizcloudInvoicePayload');

test('compactAccountKey strips spaces and dashes and caps at 15 characters', () => {
  assert.equal(compactAccountKey(' 332-2244 '), '3322244');
  assert.equal(compactAccountKey('123456789012345678'), '123456789012345');
  assert.equal(compactAccountKey('---'), '');
});

test('Israeli VAT payments send the net line and the charged total', () => {
  const amounts = resolveReceiptAmounts(
    {
      amount: 100,
      vat_amount: 18,
      total_amount: 118,
      currency: '₪',
      currency_id: 1,
    },
    118,
  );
  assert.deepEqual(amounts, { paidTotal: 118, lineAmount: 100, cancelVat: false });
});

test('no-VAT payments keep the charged total on the line and cancel VAT', () => {
  const amounts = resolveReceiptAmounts(
    {
      amount: 200,
      vat_amount: 0,
      total_amount: 200,
      currency: 'EUR',
      currency_id: 2,
    },
    780,
  );
  assert.deepEqual(amounts, { paidTotal: 780, lineAmount: 780, cancelVat: true });
});

test('receipt body bills the lead account and matches payment to the VAT-inclusive total', () => {
  const body = buildCreateInvReceiptBody({
    config: { issueStock: false, documentId: 2, itemKey: '1002' },
    accountKey: '3322244',
    name: 'Markus Test',
    description: 'First Payment',
    paidTotal: 118,
    lineAmount: 100,
    cancelVat: false,
    last4: '0000',
  });

  assert.equal(body.data.main_info.AccountKey, '3322244');
  assert.equal(body.data.main_info.Tftal, 118);
  assert.equal(body.data.main_info.cancelvat, false);
  assert.equal(body.data.moves[0].ItemKey, '1002');
  assert.equal(body.data.moves[0].Price, 100);
  assert.equal(body.data.Payment.credit.suF, 118);
});
