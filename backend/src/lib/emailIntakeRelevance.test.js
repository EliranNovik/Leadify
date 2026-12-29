const test = require('node:test');
const assert = require('node:assert/strict');
const {
  heuristicSkipReason,
  shouldReplyToEmail,
  emailBodyText,
  emailHasFullBody,
} = require('./emailIntakeRelevance');

test('skips newsletters, noreply senders, and empty mail', () => {
  assert.equal(heuristicSkipReason({
    sender_email: 'news@promo.example',
    subject: 'Weekly digest',
    body_preview: 'Click unsubscribe',
  }), 'automated_sender');
  assert.equal(heuristicSkipReason({
    sender_email: 'client@example.com',
    subject: 'Out of office',
    body_preview: 'I am away',
  }), 'automated_subject');
  assert.equal(heuristicSkipReason({
    sender_email: 'client@example.com',
    subject: '',
    body_preview: 'Hi',
  }), 'empty_message');
});

test('does not skip a real citizenship inquiry', () => {
  assert.equal(heuristicSkipReason({
    sender_email: 'client@example.com',
    subject: 'German citizenship question',
    body_preview: 'My grandmother was born in Germany. Can you help with citizenship?',
  }), null);
});

test('keeps only the client text from a quoted reply', () => {
  const text = emailBodyText({
    body_html: '<div>Can we book a meeting?</div><blockquote>On Tuesday the office wrote: Which member of your family?</blockquote>',
  });
  assert.match(text, /Can we book a meeting/);
  assert.doesNotMatch(text, /Which member of your family/);
});

test('does not reply when the model marks the email unrelated', () => {
  assert.equal(shouldReplyToEmail({
    heuristicReason: null,
    classificationStatus: 'unrelated',
    shouldReply: true,
  }), false);
  assert.equal(shouldReplyToEmail({
    heuristicReason: null,
    classificationStatus: 'matched',
    shouldReply: false,
  }), false);
  assert.equal(shouldReplyToEmail({
    heuristicReason: null,
    classificationStatus: 'identifying',
    shouldReply: true,
  }), true);
});

test('reads html body text when present', () => {
  assert.match(emailBodyText({
    body_html: '<p>I need help with a Polish passport.</p>',
    body_preview: 'short',
  }), /Polish passport/);
});

test('prefers the full html body over a truncated Graph preview', () => {
  const html = `<p>${'באילו מדינות את שוקלת להקים עסקיות '.repeat(8)}</p><p>מה מסרת הפנייה בנושא ההגירה לארה"ב</p><p>העברת עובדים או צורך אחר</p>`;
  const preview = 'באילו מדינות את שוקלת להקים עסקיות באילו מדינות את שוקלת להקים';
  const text = emailBodyText({ body_html: html, body_preview: preview });
  assert.match(text, /העברת עובדים/);
  assert.ok(text.length > preview.length);
});

test('keeps a first email that a client wrapped in a blockquote', () => {
  const text = emailBodyText({
    body_html: '<blockquote type="cite"><p>I want help with German citizenship for my grandmother.</p></blockquote>',
    body_preview: 'I want help with German citizenship',
  });
  assert.match(text, /grandmother/);
});

test('treats a Graph preview-only row as incomplete until the full body is stored', () => {
  assert.equal(emailHasFullBody({
    body_html: '',
    body_preview: 'באילו מדינות את שוקלת להקים עסקיות, מלבד ישראל. מה מסרת הפנייה בנושא ההגירה לארה"ב. ניהול המיזם, העברת עובדים או',
  }), false);
  assert.equal(emailHasFullBody({
    body_html: '<p>I need a notarized translation of my birth certificate from Hebrew to English.</p>',
    body_preview: 'I need a notarized translation',
  }), true);
});
