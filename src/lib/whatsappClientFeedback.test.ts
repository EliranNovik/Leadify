import test from 'node:test';
import assert from 'node:assert/strict';
import { attachWhatsAppReactionBadges, parseWhatsAppClientFeedback } from './whatsappClientFeedback';

test('parses stored button_response rows even when the label is an emoji', () => {
  const feedback = parseWhatsAppClientFeedback({
    message_type: 'button_response',
    content: 'WhatsApp button: 👍',
  });
  assert.deepEqual(feedback, { kind: 'button', label: '👍' });
});

test('parses the older Button clicked payload format', () => {
  const feedback = parseWhatsAppClientFeedback({
    message_type: 'button_response',
    message: 'Button clicked: feedback_positive',
  });
  assert.deepEqual(feedback, { kind: 'button', label: 'feedback_positive' });
});

test('does not treat empty/undefined payloads as a visible label', () => {
  const feedback = parseWhatsAppClientFeedback({
    message_type: 'button_response',
    content: 'Button clicked: undefined',
  });
  assert.deepEqual(feedback, { kind: 'button', label: 'Button reply' });
});

test('parses reactions stored as text', () => {
  const feedback = parseWhatsAppClientFeedback({
    message_type: 'text',
    content: 'Reacted 👎',
  });
  assert.deepEqual(feedback, { kind: 'reaction', label: '👎' });
});

test('parses list replies', () => {
  const feedback = parseWhatsAppClientFeedback({
    message_type: 'list_response',
    content: 'WhatsApp list: Office Zoom 4',
  });
  assert.deepEqual(feedback, { kind: 'list', label: 'Office Zoom 4' });
});

test('ignores ordinary WhatsApp text', () => {
  assert.equal(
    parseWhatsAppClientFeedback({
      message_type: 'text',
      content: 'thank you',
    }),
    null,
  );
});

test('pins a staff reaction onto the original WhatsApp reminder', () => {
  const rows = attachWhatsAppReactionBadges([
    {
      kind: 'whatsapp',
      direction: 'out',
      content: 'Meeting reminder',
      whatsapp_message_id: 'wamid.parent',
      raw_date: '2026-12-30T08:44:00.000Z',
    },
    {
      kind: 'whatsapp',
      direction: 'out',
      content: 'Reacted 👍',
      caption: 'wamid.parent',
      whatsapp_message_id: 'wamid.parent:reaction:👍',
      raw_date: '2026-12-30T08:50:00.000Z',
    },
  ]);
  assert.equal(rows.length, 1);
  assert.deepEqual(rows[0].whatsapp_reactions, [{ kind: 'reaction', label: '👍' }]);
});

test('folds a client inbound reaction onto the original reminder only once', () => {
  const rows = attachWhatsAppReactionBadges([
    {
      kind: 'whatsapp',
      direction: 'out',
      content: 'Meeting reminder',
      whatsapp_message_id: 'wamid.parent',
      raw_date: '2026-12-30T08:44:00.000Z',
    },
    {
      kind: 'whatsapp',
      direction: 'in',
      content: 'Reacted 👎',
      caption: 'wamid.parent',
      raw_date: '2026-12-30T08:50:00.000Z',
    },
    {
      kind: 'whatsapp',
      direction: 'in',
      content: 'Reacted 👎',
      caption: 'wamid.parent',
      raw_date: '2026-12-30T08:50:01.000Z',
    },
  ]);
  assert.equal(rows.length, 1);
  assert.deepEqual(rows[0].whatsapp_reactions, [{ kind: 'reaction', label: '👎' }]);
});
