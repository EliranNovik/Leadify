const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const {
  generateContinueCode,
  extractContinueCodes,
  continuePrefillText,
  continueBackupLine,
  continueRedirectUrl,
  whatsappDeepLink,
  continueConfirmationReply,
  looksLikeContinueYes,
  looksLikeContinueNo,
  extractEmailAddress,
  whatsappSessionLooksFresh,
  isContinueCodeShape,
} = require('./emailWhatsAppContinue');

describe('email WhatsApp continue', () => {
  it('creates a mixed continue code and finds it in a WhatsApp message', () => {
    const code = generateContinueCode();
    assert.equal(isContinueCodeShape(code), true);
    assert.deepEqual(extractContinueCodes(code), [code]);
    assert.deepEqual(
      extractContinueCodes(`Hello, I am continuing from the office email. Code: ${code}`),
      [code],
    );
  });

  it('prefills WhatsApp and prints the backup code in the email', () => {
    assert.equal(continuePrefillText('K7M2QP'), 'K7M2QP');
    assert.equal(continuePrefillText('k7m2qp'), 'K7M2QP');
    assert.match(continueBackupLine('K7M2QP', 'en'), /send code K7M2QP/);
    assert.equal(whatsappDeepLink('K7M2QP'), 'https://wa.me/972552780162?text=K7M2QP');
    assert.doesNotMatch(whatsappDeepLink('K7M2QP'), /Hello|continuing|Code/);
    assert.match(continueRedirectUrl('tok_123'), /\/api\/email-intake\/continue-whatsapp\/tok_123$/);
  });

  it('asks for confirmation instead of guessing a click', () => {
    assert.match(continueConfirmationReply('en', 'single'), /Reply yes or no/);
    assert.match(continueConfirmationReply('en', 'multiple'), /continue code/);
    assert.equal(looksLikeContinueYes('yes'), true);
    assert.equal(looksLikeContinueNo('לא'), true);
    assert.equal(extractEmailAddress('please continue from Client.Name@example.com'), 'client.name@example.com');
  });

  it('treats only a new WhatsApp chat as fresh enough to confirm a click', () => {
    assert.equal(whatsappSessionLooksFresh({ lifecycle: 'opened' }, [{ direction: 'in' }]), true);
    assert.equal(whatsappSessionLooksFresh({
      lifecycle: 'collecting',
      inquiry_summary: 'Needs a translation',
    }, [{ direction: 'in' }]), false);
    assert.equal(whatsappSessionLooksFresh({ lifecycle: 'ineligible' }, [
      { direction: 'in' },
      { direction: 'in' },
      { direction: 'in' },
    ]), true);
  });
});
