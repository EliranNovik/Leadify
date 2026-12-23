import test from 'node:test';
import assert from 'node:assert/strict';

import { looksLikeNumericId, resolveLeadSourceName } from './leadMetaDisplay';

test('source name paints from the denormalized leads.source text when source_id and join are empty', () => {
  assert.equal(
    resolveLeadSourceName({
      source: 'WhatsApp',
      source_id: null,
      misc_leadsource: null,
    }),
    'WhatsApp',
  );
});

test('source name prefers the join over denormalized text', () => {
  assert.equal(
    resolveLeadSourceName({
      source: 'WhatsApp',
      source_id: '12',
      misc_leadsource: { id: 12, name: 'WhatsApp Inquiry' },
    }),
    'WhatsApp Inquiry',
  );
});

test('numeric source text is treated as an id, not a display name', () => {
  assert.equal(looksLikeNumericId('12'), true);
  assert.equal(
    resolveLeadSourceName(
      { source: '12', source_id: null, misc_leadsource: null },
      [{ id: '12', name: 'Website' }],
    ),
    'Website',
  );
  assert.equal(
    resolveLeadSourceName({ source: '12', source_id: null, misc_leadsource: null }, []),
    null,
  );
});

test('source_id resolves from the catalog on the first paint', () => {
  assert.equal(
    resolveLeadSourceName(
      { source: '', source_id: '7', misc_leadsource: null },
      [{ id: '7', name: 'Referral' }],
    ),
    'Referral',
  );
});
