const test = require('node:test');
const assert = require('node:assert/strict');
const { shouldSkipMetaWhatsAppSend } = require('./pexWhatsAppSendPolicy');

test('PEX threads skip Meta so the partner agent sends, including templates', () => {
  assert.equal(shouldSkipMetaWhatsAppSend({ isPexThread: true, isTemplate: true }), true);
  assert.equal(shouldSkipMetaWhatsAppSend({ isPexThread: true, isTemplate: false }), true);
  assert.equal(shouldSkipMetaWhatsAppSend({ isPexThread: false, isTemplate: true }), false);
  assert.equal(shouldSkipMetaWhatsAppSend({ isPexThread: true, forceMetaSend: true }), false);
});
