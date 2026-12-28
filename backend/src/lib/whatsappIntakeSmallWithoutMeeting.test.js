const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const {
  shouldHandleWhatsAppSmallWithoutMeeting,
  remainingWhatsAppSmallWithoutMeetingQuestions,
  smallWithoutMeetingHandoverReply,
  shapeWhatsAppSmallWithoutMeetingReply,
} = require('./whatsappIntakeSmallWithoutMeeting');
const { WHATSAPP_REPLY_FORMAT_RULES } = require('./whatsappIntakeDefaults');

const categories = [
  { id: 105, name: 'Notarized translat', misc_maincategory: { name: 'Small without meetin' } },
  { id: 5, name: 'Left bef. 1933/Citiz', misc_maincategory: { name: 'Germany' } },
];

describe('whatsapp intake small without meeting', () => {
  it('handles only a confident match under Small without meeting', () => {
    assert.equal(shouldHandleWhatsAppSmallWithoutMeeting({
      categories,
      categoryId: 105,
      classificationStatus: 'matched',
      confidence: 0.92,
    }), true);
    assert.equal(shouldHandleWhatsAppSmallWithoutMeeting({
      categories,
      categoryId: 5,
      classificationStatus: 'matched',
      confidence: 0.92,
    }), false);
    assert.equal(shouldHandleWhatsAppSmallWithoutMeeting({
      categories,
      categoryId: 105,
      classificationStatus: 'identifying',
      confidence: 0.92,
    }), false);
  });

  it('allows at most one question and then hands over without a meeting', () => {
    assert.equal(remainingWhatsAppSmallWithoutMeetingQuestions(0), 1);
    assert.equal(remainingWhatsAppSmallWithoutMeetingQuestions(1), 0);

    const first = shapeWhatsAppSmallWithoutMeetingReply({
      reply: 'Thank you.\n\nWhich *document* needs the translation?\n\nWould you like to book a meeting?',
      language: 'en',
      questionsAsked: 0,
    });
    assert.equal(first.handover, false);
    assert.match(first.reply, /Which \*document\* needs the translation\?/);
    assert.doesNotMatch(first.reply, /meeting/i);
    assert.equal((first.reply.match(/\?/g) || []).length, 1);

    const afterQuestion = shapeWhatsAppSmallWithoutMeetingReply({
      reply: 'Thank you.\n\nWhich language should the translation be in?',
      language: 'en',
      alreadyIntroduced: true,
      questionsAsked: 1,
    });
    assert.equal(afterQuestion.handover, true);
    assert.doesNotMatch(afterQuestion.reply, /\?/);
    assert.doesNotMatch(afterQuestion.reply, /meeting/i);
    assert.match(afterQuestion.reply, /colleague/i);
    assert.match(afterQuestion.reply, /take over/i);
    assert.doesNotMatch(afterQuestion.reply, /fwd:|original inquiry|forward/i);
  });

  it('hands over immediately when the request is already clear', () => {
    const shaped = shapeWhatsAppSmallWithoutMeetingReply({
      reply: 'I understand that you need a notarized translation.',
      language: 'en',
      clientName: 'Jane Cohen',
      questionsAsked: 0,
    });
    assert.equal(shaped.handover, true);
    assert.match(shaped.reply, /Hello Jane Cohen/);
    assert.match(shaped.reply, /virtual intake assistant/);
    assert.match(shaped.reply, /A \*colleague\* will get back to you and take over this inquiry/);
    assert.doesNotMatch(shaped.reply, /meeting/i);
  });

  it('keeps later replies available without a meeting or a new question', () => {
    const later = shapeWhatsAppSmallWithoutMeetingReply({
      reply: 'Our office hours are Sunday to Thursday.\n\nWould you like to book a meeting?',
      language: 'en',
      alreadyIntroduced: true,
      questionsAsked: 1,
      phase: 'answering',
    });
    assert.equal(later.handover, false);
    assert.match(later.reply, /Sunday to Thursday/);
    assert.doesNotMatch(later.reply, /meeting/i);
    assert.doesNotMatch(later.reply, /\?/);
  });

  it('writes a Hebrew handover without a meeting or a forward', () => {
    const reply = smallWithoutMeetingHandoverReply({
      language: 'he',
      alreadyIntroduced: true,
    });
    assert.match(reply, /עמית/);
    assert.match(reply, /יקח את הטיפול/);
    assert.doesNotMatch(reply, /פגישה/);
    assert.doesNotMatch(reply, /הפנייה המקורית/);
  });

  it('tells WhatsApp intake about the Small without meeting limit', () => {
    assert.match(WHATSAPP_REPLY_FORMAT_RULES, /Small without meeting/);
    assert.match(WHATSAPP_REPLY_FORMAT_RULES, /at most one intake question/i);
    assert.match(WHATSAPP_REPLY_FORMAT_RULES, /do not offer or book a meeting/i);
    assert.match(WHATSAPP_REPLY_FORMAT_RULES, /take over/i);
    assert.match(WHATSAPP_REPLY_FORMAT_RULES, /do not forward/i);
  });
});
