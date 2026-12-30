const test = require('node:test');
const assert = require('node:assert/strict');
const {
  formatInboundButtonMessage,
  formatInboundInteractiveMessage,
  formatInboundReactionMessage,
  uniqueReactionWhatsAppId,
} = require('./whatsappInboundFeedback');

test('template quick-reply uses the visible button text, not only payload', () => {
  const result = formatInboundButtonMessage({
    text: '👍',
    payload: 'feedback_positive',
  });
  assert.equal(result.messageType, 'button_response');
  assert.equal(result.message, 'WhatsApp button: 👍');
});

test('falls back to payload when the button has no text', () => {
  const result = formatInboundButtonMessage({ payload: 'No' });
  assert.equal(result.message, 'WhatsApp button: No');
});

test('does not store Button clicked: undefined when Meta omits payload', () => {
  const result = formatInboundButtonMessage({ text: '👎' });
  assert.equal(result.message, 'WhatsApp button: 👎');
});

test('interactive button_reply uses the title', () => {
  const result = formatInboundInteractiveMessage({
    type: 'button_reply',
    button_reply: { id: 'btn-1', title: 'Yes' },
  });
  assert.equal(result.messageType, 'button_response');
  assert.equal(result.message, 'WhatsApp button: Yes');
});

test('interactive list_reply is stored as a list response', () => {
  const result = formatInboundInteractiveMessage({
    type: 'list_reply',
    list_reply: { id: 'opt-1', title: 'Office Zoom 4' },
  });
  assert.equal(result.messageType, 'list_response');
  assert.equal(result.message, 'WhatsApp list: Office Zoom 4');
});

test('reaction stores the emoji', () => {
  const result = formatInboundReactionMessage({ emoji: '👍', message_id: 'wamid.1' });
  assert.equal(result.messageType, 'text');
  assert.equal(result.message, 'Reacted 👍');
});

test('empty reaction is stored as removed', () => {
  const result = formatInboundReactionMessage({ emoji: '' });
  assert.equal(result.message, 'WhatsApp reaction removed');
});

test('keeps a distinct Meta reaction id', () => {
  assert.equal(
    uniqueReactionWhatsAppId('wamid.reaction-1', { message_id: 'wamid.parent', emoji: '👍' }),
    'wamid.reaction-1',
  );
});

test('does not reuse the parent template wamid for a reaction row', () => {
  assert.equal(
    uniqueReactionWhatsAppId('wamid.parent', { message_id: 'wamid.parent', emoji: '👍' }),
    'wamid.parent:reaction:👍',
  );
});
