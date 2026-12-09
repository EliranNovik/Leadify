import test from 'node:test';
import assert from 'node:assert/strict';

import {
  buildLeadSourceOrFilterClauseFromNames,
  quotePostgrestOrValue,
} from './leadDateFilters';

test('source names with spaces are quoted, not percent-encoded', () => {
  assert.equal(quotePostgrestOrValue('FB Ardan'), '"FB Ardan"');
  const clause = buildLeadSourceOrFilterClauseFromNames(
    ['FB Ardan'],
    [{ id: 42, name: 'FB Ardan' }],
  );
  assert.ok(clause);
  assert.match(clause!, /source_id\.eq\.42/);
  assert.match(clause!, /source\.eq\."FB Ardan"/);
  assert.equal(clause!.includes('FB%20Ardan'), false);
});
