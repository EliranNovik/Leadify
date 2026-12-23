const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const {
  publicSignatureAssetUrl,
  rewriteSignatureImageUrls,
} = require('./officeEmailSignature');

describe('office email signature images', () => {
  it('rewrites local signature icons to public https URLs', () => {
    const facebook = publicSignatureAssetUrl('/signature-icons/facebook.png?v=4');
    assert.match(facebook, /^https:\/\//);
    assert.match(facebook, /signature-icons\/facebook\.png$/);
    assert.equal(publicSignatureAssetUrl('https://cdn.example.com/logo.png'), 'https://cdn.example.com/logo.png');
  });

  it('keeps quoted copies renderable by using https image sources', () => {
    const rewritten = rewriteSignatureImageUrls(
      '<img src="/signature-icons/phone.png?v=4" alt="" /><v:fill src="/signature-icons/email.png?v=4" />',
    );
    assert.equal(rewritten.attachments.length, 0);
    assert.doesNotMatch(rewritten.html, /cid:/);
    assert.match(rewritten.html, /src="https:\/\/[^"]+signature-icons\/phone\.png"/);
    assert.match(rewritten.html, /src="https:\/\/[^"]+signature-icons\/email\.png"/);
  });
});
