const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { canonicalWhatsAppPhone, isDialableWhatsAppPhone } = require('./whatsappPhone');

describe('whatsapp phone canonicalization', () => {
  it('keeps Israeli national numbers and 9-digit mobiles', () => {
    assert.equal(canonicalWhatsAppPhone('0501234567'), '972501234567');
    assert.equal(canonicalWhatsAppPhone('501234567'), '972501234567');
    assert.equal(canonicalWhatsAppPhone('+97250-123-4567'), '972501234567');
  });

  it('does not rewrite international numbers as Israeli', () => {
    assert.equal(canonicalWhatsAppPhone('2125551234'), '2125551234');
    assert.equal(canonicalWhatsAppPhone('+12125551234'), '12125551234');
    assert.equal(canonicalWhatsAppPhone('00441234567890'), '441234567890');
    assert.equal(isDialableWhatsAppPhone('2125551234'), true);
  });
});
