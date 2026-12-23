import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  playgroundHasHebrew,
  playgroundReplyText,
  playgroundReplyTexts,
  splitWhatsAppFormattedText,
} from './whatsappIntakePlayground';

describe('whatsapp intake playground', () => {
  it('reads the assistant reply without exposing the structured payload', () => {
    assert.equal(playgroundReplyText({ reply: ' How can I help? ' }), 'How can I help?');
    assert.equal(playgroundReplyText({ output: { reply: 'שלום' } }), 'שלום');
    assert.equal(playgroundReplyText({ output: { reply: '' } }), '');
  });

  it('keeps the explanation and the partner template as two playground replies', () => {
    assert.deepEqual(
      playgroundReplyTexts({
        reply: 'Our office does not handle this type of case.',
        replies: [
          'Our office does not handle this type of case.',
          'Please contact our colleague using this referral.',
        ],
      }),
      [
        'Our office does not handle this type of case.',
        'Please contact our colleague using this referral.',
      ],
    );
  });

  it('renders WhatsApp bold markers as styled parts', () => {
    assert.deepEqual(splitWhatsAppFormattedText('Please share your *full name*.'), [
      { text: 'Please share your ', bold: false },
      { text: 'full name', bold: true },
      { text: '.', bold: false },
    ]);
  });

  it('detects Hebrew so client and assistant bubbles can use RTL', () => {
    assert.equal(playgroundHasHebrew('שלום, אני צריך עזרה'), true);
    assert.equal(playgroundHasHebrew('Hello, I need help'), false);
  });
});
