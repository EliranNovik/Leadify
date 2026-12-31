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
  assert.equal(body.data.main_info.issueStock, false);
  assert.equal(body.data.moves[0].ItemKey, '1002');
  assert.equal(body.data.moves[0].Price, 100);
  assert.equal(body.data.Payment.credit.suF, 118);
});

test('issued receipts set issueStock so WizCloud returns a document URL', () => {
  const body = buildCreateInvReceiptBody({
    config: { issueStock: true, documentId: 2, itemKey: '1002' },
    accountKey: 'L236661',
    name: 'Luke test',
    description: 'First Payment',
    paidTotal: 590,
    lineAmount: 500,
    cancelVat: false,
    last4: '0772',
  });
  assert.equal(body.data.main_info.issueStock, true);
});

test('Hebrew receipts send PrintStyle when configured', () => {
  const body = buildCreateInvReceiptBody({
    config: { issueStock: true, documentId: 2, itemKey: '1002', printStyleHe: 52, printStyleEn: 65, printStyleEnFx: 69 },
    accountKey: 'L236667',
    name: 'Sarit test',
    description: 'תשלום חד פעמי',
    paidTotal: 400,
    lineAmount: 400,
    cancelVat: true,
    last4: '0000',
    language: 'he',
  });
  assert.equal(body.data.main_info.PrintStyle, 52);
  assert.equal(body.data.moves[0].ItemName, 'תשלום חד פעמי');
  assert.equal(body.data.Payment.credit.language, 'heb');
});

test('English receipts send the English print style, foreign item name, and eng payment language', () => {
  const withStyle = buildCreateInvReceiptBody({
    config: { issueStock: true, documentId: 2, itemKey: '1002', printStyleHe: 52, printStyleEn: 65, printStyleEnFx: 69 },
    accountKey: 'L236667',
    name: 'Sarit test',
    description: 'Single Payment',
    englishDescription: 'Single Payment',
    paidTotal: 400,
    lineAmount: 400,
    cancelVat: true,
    last4: '0000',
    language: 'en',
  });
  assert.equal(withStyle.data.main_info.PrintStyle, 65);
  assert.equal(withStyle.data.moves[0].ItemName, 'Single Payment');
  assert.equal(withStyle.data.moves[0].ForignName, 'Single Payment');
  assert.equal(withStyle.data.Payment.credit.language, 'eng');

  const withoutStyle = buildCreateInvReceiptBody({
    config: { issueStock: true, documentId: 2, itemKey: '1002' },
    accountKey: 'L236667',
    name: 'Sarit test',
    description: 'Single Payment',
    paidTotal: 400,
    lineAmount: 400,
    cancelVat: true,
    last4: '0000',
    language: 'en',
  });
  assert.equal(withoutStyle.data.main_info.PrintStyle, undefined);
  assert.equal(withoutStyle.data.Payment.credit.language, 'eng');
});

test('English FX receipts use the FX English print style', () => {
  const body = buildCreateInvReceiptBody({
    config: {
      issueStock: true,
      documentId: 62,
      itemKey: '1002',
      printStyleHe: 52,
      printStyleEn: 65,
      printStyleEnFx: 69,
    },
    accountKey: 'L236667',
    name: 'Sarit test',
    description: 'Single Payment',
    paidTotal: 400,
    lineAmount: 400,
    cancelVat: true,
    last4: '0000',
    language: 'en',
  });
  assert.equal(body.data.main_info.PrintStyle, 69);
  assert.equal(body.data.main_info.DocumentID, 62);
});

test('receipt line posts to the selected income chart account', () => {
  const body = buildCreateInvReceiptBody({
    config: { issueStock: false, documentId: 2, itemKey: '1002' },
    accountKey: '3322244',
    incomeAccountKey: '8003',
    name: 'Markus Test',
    description: 'Notary',
    paidTotal: 118,
    lineAmount: 100,
    cancelVat: false,
    last4: '0000',
  });
  assert.equal(body.data.main_info.AccountKey, '3322244');
  assert.equal(body.data.moves[0].Acc, '8003');
  assert.equal(body.data.moves[0].SalesAcc, '8003');
});
