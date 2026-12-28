import assert from 'node:assert/strict';
import test from 'node:test';
import { isPdfFile } from './pdfPreviewFile';

test('recognises a PDF by name or mime type', () => {
  assert.equal(isPdfFile('Revocation Letter MAMAN.pdf'), true);
  assert.equal(isPdfFile('scan', 'application/pdf'), true);
  assert.equal(isPdfFile('contract.docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'), false);
});
