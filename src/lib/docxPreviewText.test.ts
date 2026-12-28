import assert from 'node:assert/strict';
import test from 'node:test';
import JSZip from 'jszip';
import { docxPreviewText, isDocxFile } from './docxPreviewText';

test('recognises a docx by name or mime type', () => {
  assert.equal(isDocxFile('contract.docx'), true);
  assert.equal(isDocxFile('notes.PDF', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'), true);
  assert.equal(isDocxFile('scan.pdf', 'application/pdf'), false);
});

test('reads paragraph text and line breaks from a docx', async () => {
  const zip = new JSZip();
  zip.file(
    'word/document.xml',
    `<?xml version="1.0" encoding="UTF-8"?>
    <w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
      <w:body>
        <w:p><w:r><w:t>Hello Shira.</w:t></w:r></w:p>
        <w:p><w:r><w:t>Second &amp; last line.</w:t></w:r></w:p>
      </w:body>
    </w:document>`,
  );
  const buffer = await zip.generateAsync({ type: 'arraybuffer' });
  assert.equal(await docxPreviewText(buffer), 'Hello Shira.\nSecond & last line.');
});
