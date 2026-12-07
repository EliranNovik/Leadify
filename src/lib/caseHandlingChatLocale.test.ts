import test from 'node:test';
import assert from 'node:assert/strict';

import {
  caseHandlingStatusLabelLocalized,
  caseHandlingTableLabels,
  detectCaseHandlingChatLocale,
  localizeCaseHandlingDetail,
  localizeCaseHandlingDocument,
} from './caseHandlingChatLocale';

test('English asks pick the English table locale', () => {
  assert.equal(detectCaseHandlingChatLocale('What is the document status of RONA TRON?'), 'en');
  assert.equal(caseHandlingTableLabels('en').document, 'Document');
  assert.equal(caseHandlingStatusLabelLocalized('received', 'en'), 'Received');
  assert.equal(localizeCaseHandlingDocument('תעודת לידה', 'en'), 'Birth certificate');
  assert.equal(localizeCaseHandlingDetail('התקבל מאביה', 'en'), 'Received from her father');
});

test('Hebrew asks pick the Hebrew table locale', () => {
  assert.equal(detectCaseHandlingChatLocale('מה סטטוס המסמכים של רונה טרון?'), 'he');
  assert.equal(caseHandlingTableLabels('he').document, 'מסמך');
  assert.equal(caseHandlingStatusLabelLocalized('outstanding', 'he'), 'ממתין');
  assert.equal(localizeCaseHandlingDocument('תעודת לידה', 'he'), 'תעודת לידה');
  assert.equal(localizeCaseHandlingDocument('Birth certificate', 'he'), 'תעודת לידה');
  assert.equal(localizeCaseHandlingDetail('התקבל', 'he'), 'התקבל');
});
