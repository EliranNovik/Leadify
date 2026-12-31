const test = require('node:test');
const assert = require('node:assert/strict');
const { formatWhatsAppDeliveryError } = require('./whatsappDeliveryError');

test('stores one mapped 131026 reason instead of repeating Meta text', () => {
  const text = formatWhatsAppDeliveryError({
    code: 131026,
    title: 'Message undeliverable',
    message: 'Message undeliverable',
    details: 'Message Undeliverable.',
  });
  assert.match(text, /could not deliver/i);
  assert.match(text, /131026/);
  assert.equal((text.match(/undeliverable/gi) || []).length <= 1, true);
});

test('dedupes unknown errors that repeat the same phrase', () => {
  const text = formatWhatsAppDeliveryError({
    code: 199999,
    title: 'Something broke',
    message: 'Something broke',
    details: 'Something broke.',
  });
  assert.equal(text, '199999 · Something broke');
});
