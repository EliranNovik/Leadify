import test from 'node:test';
import assert from 'node:assert/strict';
import { expandLeadCaseDocumentLeadNumbers } from './leadCaseDocumentKeys';

test('desktop MOVE treats lead-number aliases as the same case', () => {
  const left = new Set(expandLeadCaseDocumentLeadNumbers('L209994/3').map((k) => k.toLowerCase()));
  assert.equal(expandLeadCaseDocumentLeadNumbers('209994/3').some((k) => left.has(k.toLowerCase())), true);
  assert.equal(expandLeadCaseDocumentLeadNumbers('L100/1').some((k) => left.has(k.toLowerCase())), false);
});
