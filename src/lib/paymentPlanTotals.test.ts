import assert from 'node:assert/strict';
import test from 'node:test';
import { paymentPlanCurrencyId, summarizePaymentPlanRows } from './paymentPlanTotals';

const rates = {
  rateDate: '2026-12-21',
  ratesToIls: { USD: 3.3 },
  loadedAt: Date.now(),
};

test('paymentPlanCurrencyId prefers currency_id and reads the plan symbol', () => {
  assert.equal(paymentPlanCurrencyId({ currency_id: 3, currency: '₪' }), 3);
  assert.equal(paymentPlanCurrencyId({ currency: '$' }), 3);
  assert.equal(paymentPlanCurrencyId({ currency: '₪' }), 1);
  assert.equal(paymentPlanCurrencyId({ currency: 'NIS' }), 1);
  assert.equal(paymentPlanCurrencyId({}, 1), 1);
});

test('mixed dollar and shekel plans convert to one NIS base instead of adding the raw amounts', async () => {
  const totals = await summarizePaymentPlanRows(
    [
      { value: 3000, value_vat: 540, currency: '$', currency_id: 3 },
      { value: 3000, value_vat: 540, currency: '$', currency_id: 3 },
      { value: 3000, value_vat: 540, currency: '$', currency_id: 3 },
      { value: 145057, value_vat: 26110.26, currency: '₪', currency_id: 1 },
    ],
    3,
    rates,
  );
  assert.equal(totals.mixedCurrency, true);
  assert.equal(totals.currencyId, 1);
  assert.equal(totals.base, Math.round((9000 * 3.3 + 145057) * 100) / 100);
  assert.notEqual(totals.base, 154057);
});

test('editing the shekel plan value changes the mixed NIS base', async () => {
  const totals = await summarizePaymentPlanRows(
    [
      { value: 3000, value_vat: 540, currency: '$', currency_id: 3 },
      { value: 3000, value_vat: 540, currency: '$', currency_id: 3 },
      { value: 3000, value_vat: 540, currency: '$', currency_id: 3 },
      { value: 145111, value_vat: 26119.98, currency: '₪', currency_id: 1 },
    ],
    3,
    rates,
  );
  assert.equal(totals.base, Math.round((9000 * 3.3 + 145111) * 100) / 100);
  assert.notEqual(totals.base, Math.round((9000 * 3.3 + 145057) * 100) / 100);
});
