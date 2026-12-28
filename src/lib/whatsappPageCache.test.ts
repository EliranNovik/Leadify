import test from 'node:test';
import assert from 'node:assert/strict';

import {
  deserializeConversationIdScope,
  readWhatsAppPageCache,
  resetWhatsAppPageCache,
  serializeConversationIdScope,
  whatsappConversationFilterKey,
  writeWhatsAppPageCache,
} from './whatsappPageCache';

test('keeps WhatsApp page cache across modal remounts', () => {
  resetWhatsAppPageCache();
  writeWhatsAppPageCache({
    conversationFilterKey: 'all',
    archivedContactKeys: ['972501112233'],
    hasArchived: true,
    olderChatsCompleteByTab: { my: false, all: true },
  });
  const cached = readWhatsAppPageCache();
  assert.equal(cached.conversationFilterKey, 'all');
  assert.deepEqual(cached.archivedContactKeys, ['972501112233']);
  assert.equal(cached.hasArchived, true);
  assert.equal(cached.olderChatsCompleteByTab.all, true);
  resetWhatsAppPageCache();
});

test('round-trips remaining older chat batches', () => {
  const serialized = serializeConversationIdScope({
    newLeadIds: ['lead-1'],
    uniqueLeadIds: new Set(['lead-1']),
    uniqueLegacyIds: new Set(['9']),
    uniqueContactIds: new Set([22]),
  });
  const restored = deserializeConversationIdScope(serialized);
  assert.deepEqual(restored.newLeadIds, ['lead-1']);
  assert.deepEqual(Array.from(restored.uniqueLegacyIds), ['9']);
  assert.deepEqual(Array.from(restored.uniqueContactIds), [22]);
});

test('keys My Contacts cache by employee identity', () => {
  assert.equal(
    whatsappConversationFilterKey({ showMyContactsOnly: false }),
    'all',
  );
  assert.equal(
    whatsappConversationFilterKey({
      showMyContactsOnly: true,
      employeeId: 7,
      employeeName: 'Dana Levi',
    }),
    'my:7:dana levi',
  );
});
