import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { truncateEmailHtmlByChars } from '../components/client-tabs/interactionsEmailViewUtils';

describe('truncateEmailHtmlByChars', () => {
  it('cuts a long email at a sentence or line end instead of mid-word', () => {
    const html = [
      '<div>Dear Lior,</div>',
      '<div>this is my second request for a status report on the application. It has been more than a month since the last questions were answered.</div>',
      '<div>Please reply with a short status update so the next step is clear.</div>',
      '<div>From: Sender</div>',
      '<div>Sent: Tuesday, December 8, 2026 4:37 PM</div>',
      '<div>To: Handler Name - extra recipient text that should stay intact</div>',
      '<div class="email-signature-split"></div>',
      '<div class="email-signature-block">Office signature</div>',
    ].join('');

    const result = truncateEmailHtmlByChars(html, 220);
    const plain = result.truncated.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();

    assert.equal(result.isTruncated, true);
    assert.match(plain, /\.\.\./);
    assert.equal(/Handler Name - extra/.test(plain), false);
    assert.equal(/Handler Nam\.\.\./.test(plain), false);
    assert.match(plain, /Office signature/);
    assert.equal(plain.includes('status update so the next step is clear.'), true);
  });
});
