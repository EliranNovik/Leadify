const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const {
  resolveIntakeLanguage,
  replyMatchesLanguage,
} = require('./intakeReplyLanguage');
const { officeDeclineReply, resolveOfficeDeclineReply } = require('./whatsappIntakePartnerReferral');

describe('intake reply language', () => {
  it('keeps the lead language when the first WhatsApp reply is only a greeting', () => {
    assert.equal(resolveIntakeLanguage({
      messages: [{ direction: 'in', message: 'Hi' }],
      sessionLanguage: 'he',
      inboundText: 'Hi',
    }), 'he');
    assert.equal(resolveIntakeLanguage({
      messages: [{ direction: 'in', message: 'thanks' }],
      sessionLanguage: 'he',
    }), 'he');
  });

  it('keeps Arabic when the latest client message is Arabic', () => {
    assert.equal(resolveIntakeLanguage({
      messages: [{ direction: 'in', message: 'مرحبا، شكراً على ردكم.' }],
      sessionLanguage: 'en',
      modelLanguage: 'en',
    }), 'ar');
  });

  it('uses the canned Arabic decline when the model reply stayed in English', () => {
    assert.equal(replyMatchesLanguage(officeDeclineReply('ar'), 'ar'), true);
    assert.equal(
      resolveOfficeDeclineReply(
        'Thank you for reaching out. Our office no longer handles this matter. Do you have another inquiry for which you need a lawyer?',
        'ar',
      ),
      officeDeclineReply('ar'),
    );
  });
});
