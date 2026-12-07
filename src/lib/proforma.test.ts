import assert from 'node:assert/strict';
import test from 'node:test';
import {
  currentProformaYear,
  extractProformaSerial,
  formatProformaName,
  parseProformaDisplayName,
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
