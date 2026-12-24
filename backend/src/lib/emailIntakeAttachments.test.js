const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const {
  clientOfferedDocuments,
  ensureEmailDocumentAcknowledgement,
  isHiddenEmailIntakeAttachment,
} = require('./emailIntakeAttachments');

describe('email intake attachments', () => {
  it('detects an offer to share documents', () => {
    assert.equal(
      clientOfferedDocuments('I am happy to share a list or copies of the documents I have prepared so far ahead of our conversation.'),
      true,
    );
    assert.equal(clientOfferedDocuments('I need a notarized translation.'), false);
  });

  it('invites the client to send offered documents to this email', () => {
    const reply = ensureEmailDocumentAcknowledgement(
      'Dear Bernhard,\n\nI am the firm’s virtual intake assistant.\n\nI understand that you need an initial consultation.',
      'I am happy to share a list or copies of the documents I have prepared so far.',
      'en',
    );
    assert.match(reply, /You may send the documents to this email/);
    assert.match(reply, /Dear Bernhard/);
  });

  it('thanks the client when documents already arrived', () => {
    const reply = ensureEmailDocumentAcknowledgement(
      'Dear Bernhard,\n\nI understand that you need an initial consultation.',
      'Please find the conversion documents attached.',
      'en',
      { messages: [{ direction: 'in', attachments: [{ name: 'conversion.pdf' }] }] },
    );
    assert.match(reply, /Thank you for sending the documents/);
    assert.doesNotMatch(reply, /You may send the documents to this email/);
  });

  it('hides signature images', () => {
    assert.equal(isHiddenEmailIntakeAttachment({ name: 'image001.png', is_inline: true }), true);
    assert.equal(isHiddenEmailIntakeAttachment({ name: 'birth-certificate.pdf' }), false);
  });
});
