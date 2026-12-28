import test from 'node:test';
import assert from 'node:assert/strict';

import {
  whatsAppClientIsSigned,
  whatsAppClientIsUnassigned,
  whatsAppClientIsUnsignedPotential,
  whatsAppFollowUpIsDue,
  whatsAppHandlerIsAssigned,
  whatsAppWindowIsClosing,
} from './whatsappRailFilters';

test('unassigned is only for signed leads without a handler', () => {
  assert.equal(
    whatsAppClientIsUnassigned({ stage: 20, handler: '', case_handler_id: null }),
    false,
  );
  assert.equal(
    whatsAppClientIsUnassigned({ stage: 60, handler: '', case_handler_id: null }),
    true,
  );
  assert.equal(whatsAppClientIsUnassigned({ stage: 60, handler: 'Not assigned' }), true);
  assert.equal(whatsAppClientIsUnassigned({ stage: 60, handler: 'Michael D.' }), false);
  assert.equal(whatsAppHandlerIsAssigned({ handler: 'Michael D.' }), true);
  assert.equal(whatsAppHandlerIsAssigned({ case_handler_id: 3 }), true);
});

test('signed vs unsigned potential follows stage 60 boundary', () => {
  assert.equal(whatsAppClientIsSigned({ stage: 60 }), true);
  assert.equal(whatsAppClientIsSigned({ stage: 40 }), false);
  assert.equal(whatsAppClientIsSigned({ stage: 91 }), false);
  assert.equal(whatsAppClientIsUnsignedPotential({ stage: 40 }), true);
  assert.equal(whatsAppClientIsUnsignedPotential({ stage: 60 }), false);
});

test('follow-ups due include today and overdue dates', () => {
  const now = new Date('2026-12-28T16:00:00');
  assert.equal(whatsAppFollowUpIsDue('2026-12-28', now), true);
  assert.equal(whatsAppFollowUpIsDue('2026-12-27', now), true);
  assert.equal(whatsAppFollowUpIsDue('2026-12-29', now), false);
  assert.equal(whatsAppFollowUpIsDue('', now), false);
});

test('window closing keeps chats whose last client reply is 20 to 24 hours old', () => {
  const now = new Date('2026-12-28T16:00:00Z');
  assert.equal(whatsAppWindowIsClosing('2026-12-27T18:00:00Z', now), true);
  assert.equal(whatsAppWindowIsClosing('2026-12-28T10:00:00Z', now), false);
  assert.equal(whatsAppWindowIsClosing('2026-12-27T15:00:00Z', now), false);
});
