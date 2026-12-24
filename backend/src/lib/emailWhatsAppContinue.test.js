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
  sessionNeedsEmailContinueCopy,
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
    assert.equal(whatsappSessionLooksFresh({
      lifecycle: 'opened',
      created_at: '2026-12-24T08:09:24.000Z',
    }, [
      { direction: 'in', sent_at: '2026-12-23T10:00:00.000Z' },
      { direction: 'in', sent_at: '2026-12-23T11:00:00.000Z' },
      { direction: 'in', sent_at: '2026-12-23T12:00:00.000Z' },
      { direction: 'in', sent_at: '2026-12-23T13:00:00.000Z' },
      { direction: 'in', sent_at: '2026-12-23T14:00:00.000Z' },
      { direction: 'in', sent_at: '2026-12-23T15:00:00.000Z' },
      { direction: 'in', sent_at: '2026-12-23T16:00:00.000Z' },
      { direction: 'in', sent_at: '2026-12-24T08:17:13.000Z' },
    ]), true);
  });

  it('recopies the email inquiry when WhatsApp only stored the continue link', () => {
    assert.equal(sessionNeedsEmailContinueCopy({
      landing_source: 'test_new_inquiry',
      inquiry_summary: 'The legal topic is not available in this chat.',
    }, {
      inquiry_summary: 'an initial assessment of German citizenship through ancestry',
      category_id: 129,
      intake_created_lead_id: 'lead-1',
      intake_meeting_id: 7493,
    }), true);
    assert.equal(sessionNeedsEmailContinueCopy({
      landing_source: 'email_continue',
      inquiry_summary: 'Client confirmed the Ramat Gan meeting details on WhatsApp.',
      category_id: 129,
      intake_created_lead_id: 'lead-1',
      intake_meeting_id: 7493,
    }, {
      inquiry_summary: 'an initial assessment of German citizenship through ancestry',
      category_id: 129,
      intake_created_lead_id: 'lead-1',
      intake_meeting_id: 7493,
    }), false);
  });
});
