const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const {
  publicSignatureAssetUrl,
  rewriteSignatureImageUrls,
  buildSignatureHtml,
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

describe('office email signature address', () => {
  it('places the address under the website and keeps it on one full-width line', () => {
    const html = buildSignatureHtml({
      settings: {
        show_website: true,
        website_url: 'https://lawoffice.org.il/en',
        show_office_address: true,
        office_address: 'Rogovin Tidhar Tower, 11 Menachem Begin Rd., Ramat Gan, Israel',
        show_facebook: true,
        facebook_url: 'https://www.facebook.com/DeckerPexCo',
        show_logo: true,
        logo_url: '/DPLOGO1.png',
        show_secondary_logo: false,
      },
      employee: { official_name: 'Ai Agent' },
      profile: { job_title: 'Intake Assistant', department_override: 'Administration' },
    });
    const websiteAt = html.indexOf('lawoffice.org.il/en');
    const addressAt = html.indexOf('Rogovin Tidhar Tower, 11 Menachem Begin Rd., Ramat Gan, Israel');
    assert.ok(websiteAt > 0);
    assert.ok(addressAt > websiteAt);
    assert.match(html, /colspan="5"/);
    assert.match(html, /white-space:normal;/);
    assert.match(html, /Rogovin Tidhar Tower, 11 Menachem Begin Rd\., Ramat Gan, Israel/);
  });
});
