import assert from 'node:assert/strict';
import test from 'node:test';
import { splitWhatsAppBubbleLinks } from './whatsappBubbleLinks';

test('turns a URL in a chat bubble into a link and keeps the surrounding text', () => {
  assert.deepEqual(
    splitWhatsAppBubbleLinks('See https://example.com/path please'),
    [
      { type: 'text', value: 'See ' },
      { type: 'link', value: 'https://example.com/path', href: 'https://example.com/path' },
      { type: 'text', value: ' please' },
    ],
  );
});

test('adds https to a www link and mailto to an email', () => {
  assert.deepEqual(
    splitWhatsAppBubbleLinks('www.lawoffice.org.il and office@lawoffice.org.il'),
    [
      { type: 'link', value: 'www.lawoffice.org.il', href: 'https://www.lawoffice.org.il' },
      { type: 'text', value: ' and ' },
      { type: 'link', value: 'office@lawoffice.org.il', href: 'mailto:office@lawoffice.org.il' },
    ],
  );
});

test('leaves a sentence with no link as plain text', () => {
  assert.deepEqual(
    splitWhatsAppBubbleLinks('Media unavailable'),
    [{ type: 'text', value: 'Media unavailable' }],
  );
});

test('keeps the original line breaks in bubble text', () => {
  assert.deepEqual(
    splitWhatsAppBubbleLinks('Hello\n\nSee https://example.com\nThanks'),
    [
      { type: 'text', value: 'Hello\n\nSee ' },
      { type: 'link', value: 'https://example.com', href: 'https://example.com' },
      { type: 'text', value: '\nThanks' },
    ],
  );
});
