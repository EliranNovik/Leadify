import assert from 'node:assert/strict';
import test from 'node:test';
import {
  currentProformaYear,
  extractProformaSerial,
  formatProformaName,
  parseProformaDisplayName,
  proformaNameAdvancesPastMax,
  rewriteSavedProformaAmounts,
} from './proforma';

test('formatProformaName pads the serial to at least two digits', () => {
  assert.equal(formatProformaName(2026, 1), '2026-01 Proforma');
  assert.equal(formatProformaName(2026, 1700), '2026-1700 Proforma');
});

test('extractProformaSerial reads YYYY-N Proforma and ignores other years', () => {
  assert.equal(extractProformaSerial('2026-1700 Proforma', 2026), 1700);
  assert.equal(extractProformaSerial('2026-01 Proforma', 2026), 1);
  assert.equal(extractProformaSerial('2025-99 Proforma', 2026), null);
  assert.equal(extractProformaSerial('due 2026-12-07', 2026), null);
  assert.equal(extractProformaSerial('2026-1700 Proforma\nBank: Hapoalim', 2026), 1700);
});

test('parseProformaDisplayName accepts JSON objects and JSON strings', () => {
  assert.equal(
    parseProformaDisplayName({ proformaName: '2026-1700 Proforma' }),
    '2026-1700 Proforma',
  );
  assert.equal(
    parseProformaDisplayName(JSON.stringify({ proformaName: '2026-05 Proforma' })),
    '2026-05 Proforma',
  );
  assert.equal(parseProformaDisplayName('2026-09 Proforma'), '2026-09 Proforma');
  assert.equal(parseProformaDisplayName(null), '');
});

test('currentProformaYear uses the Jerusalem calendar year', () => {
  assert.equal(currentProformaYear(new Date('2026-12-07T08:00:00+02:00')), 2026);
});

test('formatProformaName keeps serials longer than two digits', () => {
  assert.equal(formatProformaName(2026, 4693), '2026-4693 Proforma');
  assert.equal(formatProformaName(2026, 5100), '2026-5100 Proforma');
});

test('proformaNameAdvancesPastMax rejects a truncated serial that is already behind the stored max', () => {
  assert.equal(proformaNameAdvancesPastMax('2026-51 Proforma', 2026, 4692), false);
  assert.equal(proformaNameAdvancesPastMax('2026-4692 Proforma', 2026, 4692), false);
  assert.equal(proformaNameAdvancesPastMax('2026-4693 Proforma', 2026, 4692), true);
  assert.equal(proformaNameAdvancesPastMax('2026-5101 Proforma', 2026, 4692), true);
  assert.equal(proformaNameAdvancesPastMax('Proforma', 2026, 4692), false);
});

test('rewriteSavedProformaAmounts updates the stored invoice amounts and keeps the proforma name', () => {
  const rewritten = rewriteSavedProformaAmounts(
    JSON.stringify({
      proformaName: '2026-5121 Proforma',
      total: 145057,
      totalWithVat: 171167.26,
      vat: 26110.26,
      base: 145057,
      payment: 171167.26,
      currency: '₪',
      addVat: true,
      rows: [{ description: 'Single Payment', qty: 1, rate: 145057, total: 145057 }],
      bankAccount: 'Hapoalim',
    }),
    { value: 145111, valueVat: 26119.98, currency: '₪', order: 'Single Payment' },
  );
  assert.ok(rewritten);
  const parsed = JSON.parse(rewritten!);
  assert.equal(parsed.proformaName, '2026-5121 Proforma');
  assert.equal(parsed.bankAccount, 'Hapoalim');
  assert.equal(parsed.total, 145111);
  assert.equal(parsed.base, 145111);
  assert.equal(parsed.vat, 26119.98);
  assert.equal(parsed.totalWithVat, 171230.98);
  assert.equal(parsed.rows[0].rate, 145111);
});
