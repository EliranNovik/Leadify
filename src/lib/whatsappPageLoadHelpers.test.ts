import test from 'node:test';
import assert from 'node:assert/strict';

import {
  applySummaryRowsToIndexState,
  conversationIdScopeCount,
  isSentAtOnOrAfter,
  splitConversationIdsByRecency,
  startOfYesterdayLocal,
  takeNextConversationIdScopeBatch,
} from './whatsappPageLoadHelpers';

test('starts the recent chat window at local midnight yesterday', () => {
  const now = new Date(2026, 11, 28, 14, 15, 0);
  const since = startOfYesterdayLocal(now);
  assert.equal(since.getFullYear(), 2026);
  assert.equal(since.getMonth(), 11);
  assert.equal(since.getDate(), 27);
  assert.equal(since.getHours(), 0);
  assert.equal(isSentAtOnOrAfter('2026-12-27T00:00:00', since), true);
  assert.equal(isSentAtOnOrAfter('2026-12-26T23:59:59', since), false);
});

test('keeps today and yesterday conversations in the first sidebar load', () => {
  const index = applySummaryRowsToIndexState([
    {
      entity_type: 'contact',
      entity_id: '11',
      legacy_id: null,
      last_sent_at: '2026-12-28T10:00:00',
      unread_count: 1,
    },
    {
      entity_type: 'lead',
      entity_id: 'lead-old',
      legacy_id: null,
      last_sent_at: '2026-12-20T10:00:00',
      unread_count: 0,
    },
  ]);
  const split = splitConversationIdsByRecency(
    index,
    {
      newLeadIds: ['lead-old'],
      uniqueLeadIds: new Set(['lead-old']),
      uniqueLegacyIds: new Set(),
      uniqueContactIds: new Set([11]),
    },
    new Date(2026, 11, 27),
  );
  assert.deepEqual(Array.from(split.recent.uniqueContactIds), [11]);
  assert.deepEqual(split.older.newLeadIds, ['lead-old']);
  assert.equal(conversationIdScopeCount(split.recent), 1);
});

test('loads older chats in newest-first batches', () => {
  const index = applySummaryRowsToIndexState([
    {
      entity_type: 'lead',
      entity_id: 'lead-newer',
      legacy_id: null,
      last_sent_at: '2026-12-20T10:00:00',
      unread_count: 0,
    },
    {
      entity_type: 'contact',
      entity_id: '22',
      legacy_id: null,
      last_sent_at: '2026-12-18T10:00:00',
      unread_count: 0,
    },
    {
      entity_type: 'legacy',
      entity_id: '9',
      legacy_id: '9',
      last_sent_at: '2026-12-10T10:00:00',
      unread_count: 0,
    },
  ]);
  const first = takeNextConversationIdScopeBatch(
    index,
    {
      newLeadIds: ['lead-newer'],
      uniqueLeadIds: new Set(['lead-newer']),
      uniqueLegacyIds: new Set(['9']),
      uniqueContactIds: new Set([22]),
    },
    2,
  );
  assert.deepEqual(first.batch.newLeadIds, ['lead-newer']);
  assert.deepEqual(Array.from(first.batch.uniqueContactIds), [22]);
  assert.deepEqual(Array.from(first.remaining.uniqueLegacyIds), ['9']);
  const second = takeNextConversationIdScopeBatch(index, first.remaining, 2);
  assert.deepEqual(Array.from(second.batch.uniqueLegacyIds), ['9']);
  assert.equal(conversationIdScopeCount(second.remaining), 0);
});
