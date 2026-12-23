const test = require('node:test');
const assert = require('node:assert/strict');
const {
  heuristicSkipReason,
  shouldReplyToEmail,
  emailBodyText,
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
