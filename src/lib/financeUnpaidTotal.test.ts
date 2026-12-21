import assert from 'node:assert/strict';
import test from 'node:test';
import { sumUnpaidExpenseInCurrency, sumUnpaidPairInCurrency } from './financeUnpaidTotal';

const rates = {
  rateDate: '2026-12-18',
  ratesToIls: { USD: 3.321 },
  loadedAt: Date.now(),
};

test('unpaid mixed dollar and shekel plans convert into one NIS outstanding total', () => {
  const unpaid = sumUnpaidPairInCurrency(
    {
      $: { base: 9000, vat: 1620 },
      '₪': { base: 145111, vat: 26119.98 },
    },
    '₪',
    rates,
  );
  assert.ok(unpaid);
  assert.equal(unpaid?.base, Math.round((9000 * 3.321 + 145111) * 100) / 100);
  assert.equal(unpaid?.vat, Math.round((1620 * 3.321 + 26119.98) * 100) / 100);
  assert.notEqual(unpaid?.base, 145111);
});

test('unpaid outstanding waits for exchange rates when currencies are mixed', () => {
  const unpaid = sumUnpaidPairInCurrency(
    {
      $: { base: 9000, vat: 1620 },
      '₪': { base: 145111, vat: 26119.98 },
    },
    '₪',
  );
  assert.equal(unpaid, null);
});

test('unpaid expenses in another currency convert into the header currency', () => {
  const expenses = sumUnpaidExpenseInCurrency({ $: 100, '₪': 50 }, '₪', rates);
  assert.equal(expenses, Math.round((100 * 3.321 + 50) * 100) / 100);
});
