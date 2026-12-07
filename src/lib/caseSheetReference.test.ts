import assert from 'node:assert/strict';
import test from 'node:test';

import {
  extractCaseSheetLeadReference,
  isCaseHandlingReferenceColumn,
  parseApplicantReferenceValue,
} from './caseSheetReference';

test('Ref: labeled Aktenzeichen is recognized with Smart Scan rules', () => {
  assert.equal(
    extractCaseSheetLeadReference('Family Kaplan\nRef: TSI19 - 2025 0724 0145-E15'),
    'TSI19-202507240145-E15',
  );
  assert.equal(
    extractCaseSheetLeadReference('Aktenzeichen: TSIITF-202406140192-E15'),
    'TSIITF-202406140192-E15',
  );
});

test('unlabeled sheet text still uses usual Smart Scan Aktenzeichen logic', () => {
  assert.equal(
    extractCaseSheetLeadReference('TSI19-202507240145-E15 in the title row'),
    'TSI19-202507240145-E15',
  );
});

test('short handwritten office notes are not treated as a file number', () => {
  assert.equal(extractCaseSheetLeadReference('Ref: 3816'), null);
  assert.equal(extractCaseSheetLeadReference('Odl. 6704'), null);
  assert.equal(parseApplicantReferenceValue('3816'), '');
});

test('applicant Ref / Aktenzeichen column titles are detected', () => {
  assert.equal(isCaseHandlingReferenceColumn('Ref'), true);
  assert.equal(isCaseHandlingReferenceColumn('Reference number'), true);
  assert.equal(isCaseHandlingReferenceColumn('Aktenzeichen'), true);
  assert.equal(isCaseHandlingReferenceColumn('מספר תיק'), true);
  assert.equal(isCaseHandlingReferenceColumn('תעודת לידה'), false);
});

test('applicant row Ref values keep the official number', () => {
  assert.equal(parseApplicantReferenceValue('Ref: TSI19-202507240145-E15'), 'TSI19-202507240145-E15');
  assert.equal(parseApplicantReferenceValue('TSI19-202507240145-E15'), 'TSI19-202507240145-E15');
  assert.equal(parseApplicantReferenceValue('V'), '');
});
