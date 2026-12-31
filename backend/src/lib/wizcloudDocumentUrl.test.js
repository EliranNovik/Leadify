const test = require('node:test');
const assert = require('node:assert/strict');
const { extractWizcloudHttpUrl, resolveWizcloudFileUrl } = require('./wizcloudDocumentUrl');

test('extractWizcloudHttpUrl picks a PDF URL and ignores email-sent text', () => {
  assert.equal(
    extractWizcloudHttpUrl({ docUrl: 'PDF sent to email', pdf: 'https://wiz.example/doc.pdf' }),
    'https://wiz.example/doc.pdf',
  );
  assert.equal(extractWizcloudHttpUrl({ fileName: 'קישור למסמך' }), null);
  assert.equal(
    extractWizcloudHttpUrl({ filePath: 'https://lb1.wizcloud.co.il/IWIZ/a.pdf' }),
    'https://lb1.wizcloud.co.il/IWIZ/a.pdf',
  );
});

test('resolveWizcloudFileUrl walks nested payloads and relative IWIZ paths', () => {
  assert.equal(
    resolveWizcloudFileUrl('lb1.wizcloud.co.il', { status: { filePath: '/IWIZ/a.pdf' } }),
    'https://lb1.wizcloud.co.il/IWIZ/a.pdf',
  );
  assert.equal(
    resolveWizcloudFileUrl('lb1.wizcloud.co.il', { fileName: 'קישור למסמך' }),
    null,
  );
});
