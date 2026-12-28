import test from 'node:test';
import assert from 'node:assert/strict';

import {
  whatsAppContactArchiveKeys,
  whatsAppContactIsArchived,
} from './whatsappContactsArchive';

test('archives a contact by canonical phone so a later chat still matches', () => {
  const keys = whatsAppContactArchiveKeys({
    id: 'contact-12',
    phone: '+972 50-111-2233',
    contact_id: 12,
  });
  assert.deepEqual(keys.sort(), ['972501112233', 'contact:12']);

  const archived = new Set(['972501112233']);
  assert.equal(
    whatsAppContactIsArchived({
      id: 'new-thread',
      mobile: '0501112233',
    }, archived),
    true,
  );
});

test('archives every phone in a grouped contact panel', () => {
  const keys = whatsAppContactArchiveKeys({
    id: 'lead-1',
    phone: '972501112233',
    groupedMembers: [
      { id: 'contact-9', mobile: '0549998877', contact_id: 9 },
    ],
  });
  assert.equal(keys.includes('972501112233'), true);
  assert.equal(keys.includes('972549998877'), true);
  assert.equal(keys.includes('contact:9'), true);
});
