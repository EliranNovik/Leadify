const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { canonicalWhatsAppPhone, isDialableWhatsAppPhone, normalizePhoneForStorage, whatsAppPhonesMatch } = require('./whatsappPhone');

describe('whatsapp phone canonicalization', () => {
  it('strips dashes for storage without changing the number', () => {
    assert.equal(normalizePhoneForStorage('054-7655190'), '0547655190');
    assert.equal(normalizePhoneForStorage('+972-54-7655190'), '+972547655190');
    assert.equal(normalizePhoneForStorage('+9720547655190'), '+972547655190');
    assert.equal(canonicalWhatsAppPhone('054-7655190'), '972547655190');
    assert.equal(isDialableWhatsAppPhone('054-7655190'), true);
  });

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

  it('treats dashed local and +972 / extra-zero numbers as the same person', () => {
    assert.equal(whatsAppPhonesMatch('054-7655190', '+972547655190'), true);
    assert.equal(whatsAppPhonesMatch('0547655190', '+972547655190'), true);
    assert.equal(whatsAppPhonesMatch('972547655190', '+9720547655190'), true);
    assert.equal(whatsAppPhonesMatch('054-765-5190', '972547655190'), true);
  });
});
