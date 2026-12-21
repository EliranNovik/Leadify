import test from 'node:test';
import assert from 'node:assert/strict';
import {
  caseFactsHasHebrew,
  caseFactsListItems,
  caseFactsTextDirection,
  parseCaseFactsSections,
} from './caseFactsDisplay';

test('intake facts with blank lines parse into compact labeled sections', () => {
  const sections = parseCaseFactsSections(
    [
      'Summary: German citizenship inquiry',
      '',
      'Desired outcome: Confirm eligibility',
      '',
      'Confirmed facts:',
      '- Grandmother left Germany',
      '- Needs documents',
      '',
      'Missing information:',
      '- Year of departure',
    ].join('\n'),
  );
  assert.deepEqual(
    sections.map((section) => section.label),
    ['Summary', 'Desired outcome', 'Confirmed facts', 'Missing information'],
  );
  assert.equal(sections[0].body, 'German citizenship inquiry');
  assert.deepEqual(caseFactsListItems(sections[2].body), [
    'Grandmother left Germany',
    'Needs documents',
  ]);
});

test('Hebrew facts use RTL even when the saved line starts with an English label', () => {
  assert.equal(caseFactsHasHebrew('Summary: בדיקת זכאות'), true);
  assert.equal(caseFactsTextDirection('Summary: בדיקת זכאות'), 'rtl');
  assert.equal(caseFactsTextDirection('Summary: German citizenship inquiry'), 'ltr');
});
