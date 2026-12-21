import test from 'node:test';
import assert from 'node:assert/strict';
import {
  filterWhatsAppIntakeCategories,
  formatWhatsAppIntakeCaseFacts,
  formatWhatsAppIntakeCategoryLabel,
  isWhatsAppIntakeTestPhone,
  proposedWhatsAppIntakeCategoryId,
} from './whatsappIntakeApi';

test('test phone matching uses canonical normalization', () => {
  const runtime = {
    enabled: true,
    mode: 'copilot' as const,
    testModeEnabled: true,
    testPhone: '972501234567',
    testPhones: ['972501234567', '972509999999'],
    testMode: 'copilot' as const,
    productionAutomationDisabled: false,
  };
  assert.equal(isWhatsAppIntakeTestPhone('050-123-4567', runtime), true);
  assert.equal(isWhatsAppIntakeTestPhone('050-999-9999', runtime), true);
  assert.equal(isWhatsAppIntakeTestPhone('0501111111', runtime), false);
  assert.equal(isWhatsAppIntakeTestPhone('050-123-4567', { ...runtime, testModeEnabled: false }), false);
});

test('intake case facts include the full collected summary', () => {
  const facts = formatWhatsAppIntakeCaseFacts({
    id: '1',
    lifecycle: 'collecting',
    classification_status: 'matched',
    category_id: 12,
    category_override_id: null,
    inquiry_summary: 'German citizenship inquiry',
    desired_outcome: 'Confirm eligibility',
    missing_information: ['Year of departure'],
    confirmed_facts: [{ text: 'Grandmother left Germany' }],
    assumed_facts: [{ text: 'May need documents' }],
    completeness: 0.5,
    urgency: 'normal',
    handover_reason: null,
    jurisdiction: 'Germany',
  });
  assert.match(facts, /German citizenship inquiry/);
  assert.match(facts, /Confirm eligibility/);
  assert.match(facts, /Grandmother left Germany/);
  assert.match(facts, /Year of departure/);
  assert.match(facts, /Germany/);
});

test('proposed intake category prefers a staff override', () => {
  assert.equal(proposedWhatsAppIntakeCategoryId({ category_id: 12, category_override_id: 44 }), 44);
  assert.equal(proposedWhatsAppIntakeCategoryId({ category_id: 12, category_override_id: null }), 12);
  assert.equal(proposedWhatsAppIntakeCategoryId({ category_id: null, category_override_id: null }), null);
});

test('intake category labels include the main category and search matches both names', () => {
  const categories = [
    { id: 1, name: 'Citizenship', misc_maincategory: { name: 'Germany' } },
    { id: 2, name: 'Work visa', misc_maincategory: { name: 'Israel' } },
  ];
  assert.equal(formatWhatsAppIntakeCategoryLabel(categories[0]), 'Germany · Citizenship');
  assert.deepEqual(
    filterWhatsAppIntakeCategories(categories, 'israel').map((category) => category.id),
    [2],
  );
});
