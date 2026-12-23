const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const {
  formatIntakeEmailReply,
  appendWhatsAppContinue,
  combineEmailIntakeAndMeeting,
  tidyEmailIntakeReply,
  replyLanguage,
  EMAIL_REPLY_FORMAT_RULES,
  OFFICE_WHATSAPP_LINK,
  OFFICE_WHATSAPP_DISPLAY,
  OFFICE_WHATSAPP_GREEN,
  OFFICE_WHATSAPP_ICON,
} = require('./emailIntakeFormat');

describe('email intake format', () => {
  it('renders several questions as a numbered list', () => {
    const html = formatIntakeEmailReply(
      'Thank you for writing.\n\nPlease confirm the following:\n1. What is your citizenship?\n2. Where were you born?\n3. Do you have supporting documents?',
    );
    assert.match(html, /<ol/);
    assert.match(html, /What is your citizenship/);
    assert.match(html, /Where were you born/);
    assert.match(html, /supporting documents/);
  });

  it('always appends a WhatsApp continue button with the office number', () => {
    const html = appendWhatsAppContinue(formatIntakeEmailReply('Thank you for your inquiry.'), 'en');
    assert.match(html, /data-email-whatsapp-continue/);
    assert.match(html, new RegExp(OFFICE_WHATSAPP_DISPLAY.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
    assert.match(html, new RegExp(OFFICE_WHATSAPP_LINK.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
    assert.match(html, /Continue on WhatsApp/);
    assert.match(html, new RegExp(OFFICE_WHATSAPP_GREEN));
    assert.match(html, new RegExp(OFFICE_WHATSAPP_ICON.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  });

  it('uses Hebrew WhatsApp wording for Hebrew replies', () => {
    assert.equal(replyLanguage({ language: 'he' }, 'שלום'), 'he');
    const html = appendWhatsAppContinue('<p>שלום</p>', 'he');
    assert.match(html, /המשך בוואטסאפ/);
    assert.match(html, /dir="rtl"/);
  });

  it('keeps remaining intake questions with the meeting step', () => {
    const combined = combineEmailIntakeAndMeeting(
      'Thank you.\n\n1. Did your grandfather hold German citizenship?\n2. When did he leave Germany?',
      'Which city are you currently in, so we can book the meeting at the correct local time?',
    );
    assert.match(combined, /Which city are you currently in/);
    assert.match(combined, /Did your grandfather hold German citizenship/);
    assert.match(combined, /When did he leave Germany/);
  });

  it('keeps city and date questions together and puts availability last', () => {
    const tidy = tidyEmailIntakeReply([
      'Thank you for clarifying. I will forward your inquiry to our legal team.',
      'For the meeting you requested, what city are you currently in?',
      'I remain available if you have any questions in the meantime.',
      'What date and time would work best for the meeting?',
    ].join('\n\n'));
    const cityAt = tidy.indexOf('what city are you currently in');
    const dateAt = tidy.indexOf('What date and time would work best');
    const availableAt = tidy.indexOf('I remain available');
    assert.match(tidy, /Thank you for clarifying/);
    assert.doesNotMatch(tidy, /legal team/);
    assert.ok(cityAt >= 0 && dateAt > cityAt);
    assert.ok(availableAt > dateAt);
    assert.equal(tidy.trim().endsWith('I remain available if you have any questions in the meantime.'), true);
  });

  it('renders important email words in bold', () => {
    const html = formatIntakeEmailReply('We can arrange a *meeting* about *German citizenship*.');
    assert.match(html, /<strong>meeting<\/strong>/);
    assert.match(html, /<strong>German citizenship<\/strong>/);
  });

  it('tells email intake to batch questions and allow a meeting early', () => {
    assert.match(EMAIL_REPLY_FORMAT_RULES, /ask the useful remaining intake questions together/i);
    assert.match(EMAIL_REPLY_FORMAT_RULES, /If the client asks to book a meeting, answer that request/i);
    assert.match(EMAIL_REPLY_FORMAT_RULES, /start the meeting during collecting/i);
  });
});
