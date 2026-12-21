import assert from 'node:assert/strict';
import test from 'node:test';
import {
  applyWhatsAppFetchedMessages,
  createOptimisticOutgoingWhatsAppMessage,
  mergeWhatsAppMessagesWithPendingOutgoing,
} from './whatsappOptimisticMessage';

test('a stale thread fetch keeps a just-sent bubble that the server has not returned yet', () => {
  const previous = [
    {
      id: 10,
      direction: 'in',
      sent_at: '2026-12-21T15:00:00.000Z',
      message: 'hello',
      whatsapp_message_id: 'wamid.in.1',
    },
    {
      id: Date.now(),
      direction: 'out',
      sent_at: new Date().toISOString(),
      message: 'on my way',
      whatsapp_message_id: 'wamid.out.1',
    },
  ];
  const fetched = [previous[0]];
  const merged = mergeWhatsAppMessagesWithPendingOutgoing(fetched, previous);
  assert.equal(merged.length, 2);
  assert.equal(merged[1].message, 'on my way');
});

test('a stale thread fetch keeps a live incoming bubble that the server has not returned yet', () => {
  const incoming = {
    id: 22,
    direction: 'in',
    sent_at: new Date().toISOString(),
    message: 'new reply',
    whatsapp_message_id: 'wamid.in.2',
  };
  const fetched = [
    {
      id: 10,
      direction: 'in',
      sent_at: '2026-12-21T15:00:00.000Z',
      message: 'hello',
      whatsapp_message_id: 'wamid.in.1',
    },
  ];
  const merged = applyWhatsAppFetchedMessages(fetched, [...fetched, incoming], true);
  assert.equal(merged.some((row) => row.whatsapp_message_id === 'wamid.in.2'), true);
});

test('once the server returns the sent row, the local copy is replaced instead of duplicated', () => {
  const sentAt = new Date().toISOString();
  const local = {
    id: Date.now(),
    direction: 'out',
    sent_at: sentAt,
    message: 'on my way',
    whatsapp_message_id: 'pending-local',
  };
  const fetched = [
    {
      id: 88,
      direction: 'out',
      sent_at: sentAt,
      message: 'on my way',
      whatsapp_message_id: 'wamid.out.88',
    },
  ];
  const merged = mergeWhatsAppMessagesWithPendingOutgoing(fetched, [local]);
  assert.equal(merged.length, 1);
  assert.equal(merged[0].id, 88);
});

test('an optimistic outgoing bubble stays visible across a poll that does not include it yet', () => {
  const optimistic = createOptimisticOutgoingWhatsAppMessage({
    sender_name: 'Agent',
    message: 'checking now',
    sent_at: new Date().toISOString(),
  });
  const merged = mergeWhatsAppMessagesWithPendingOutgoing([], [optimistic]);
  assert.equal(merged.length, 1);
  assert.equal(merged[0].message, 'checking now');
});
