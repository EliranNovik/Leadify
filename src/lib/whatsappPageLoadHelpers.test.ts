import test from 'node:test';
import assert from 'node:assert/strict';

import {
  applySummaryRowsToIndexState,
  clearUnreadForClientInIndex,
  clientMatchesReadFilter,
  conversationIdScopeCount,
  incomingMessageBelongsToSidebarClient,
  whatsAppConversationReadTargets,
  isSentAtOnOrAfter,
  splitConversationIdsByRecency,
  startOfYesterdayLocal,
  takeNextConversationIdScopeBatch,
} from './whatsappPageLoadHelpers';

test('clears unread on every grouped contact and legacy copy', () => {
  const index = applySummaryRowsToIndexState([
    {
      entity_type: 'contact',
      entity_id: '213472',
      legacy_id: 63093,
      last_sent_at: '2026-12-28T14:05:56',
      unread_count: 2,
      sort_rank: 1,
      last_message_preview: 'מי כותב לי?',
      last_message_direction: 'in',
    },
    {
      entity_type: 'contact',
      entity_id: '214768',
      legacy_id: 217851,
      last_sent_at: '2026-12-28T14:05:56',
      unread_count: 2,
      sort_rank: 2,
      last_message_preview: 'מי כותב לי?',
      last_message_direction: 'in',
    },
  ]);
  const panel = {
    id: 'contact_213472',
    isContact: true,
    contact_id: 213472,
    groupedMembers: [
      { id: 'contact_213472', isContact: true, contact_id: 213472 },
      { id: 'contact_214768', isContact: true, contact_id: 214768 },
      { id: 'legacy_63093', lead_type: 'legacy' as const, lead_id: '63093' },
      { id: 'legacy_217851', lead_type: 'legacy' as const, lead_id: '217851' },
    ],
  };
  clearUnreadForClientInIndex(index, panel);
  assert.equal(index.unreadByContactId.get(213472) || 0, 0);
  assert.equal(index.unreadByContactId.get(214768) || 0, 0);
  assert.deepEqual(whatsAppConversationReadTargets(panel).contactIds.sort((a, b) => a - b), [213472, 214768]);
  assert.equal(
    incomingMessageBelongsToSidebarClient(
      { direction: 'in', contact_id: 214768, legacy_id: 217851 },
      panel,
    ),
    true,
  );
});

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

test('unanswered filter keeps chats whose last message is from the client', () => {
  assert.equal(
    clientMatchesReadFilter({ lastMessageDirection: 'in', lastMessageAt: '2026-12-28T14:05:56' }, 'unanswered'),
    true,
  );
  assert.equal(
    clientMatchesReadFilter({ lastMessageDirection: 'out', lastMessageAt: '2026-12-28T14:05:56' }, 'unanswered'),
    false,
  );
});
