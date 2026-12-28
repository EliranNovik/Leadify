import JSZip from 'jszip';

const DOCX_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

function decodeXml(value: string) {
  return value
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'");
}

export function isDocxFile(filename: string | null | undefined, mimeType?: string | null): boolean {
  const name = String(filename || '').trim().toLowerCase();
  const mime = String(mimeType || '').trim().toLowerCase();
  return name.endsWith('.docx') || mime === DOCX_MIME || mime.includes('wordprocessingml');
}

/** First readable paragraphs from a .docx, keeping the document's line breaks. */
export async function docxPreviewText(buffer: ArrayBuffer, maxChars = 700): Promise<string> {
  const zip = await JSZip.loadAsync(buffer);
  const xml = await zip.file('word/document.xml')?.async('string');
  if (!xml) return '';
  const paragraphs: string[] = [];
  for (const match of xml.matchAll(/<w:p\b[\s\S]*?<\/w:p>/g)) {
    const line = [...match[0].matchAll(/<w:t\b[^>]*>([\s\S]*?)<\/w:t>/g)]
      .map((part) => decodeXml(part[1]))
      .join('')
      .trim();
    if (line) paragraphs.push(line);
    if (paragraphs.join('\n').length >= maxChars) break;
  }
  const text = paragraphs.join('\n');
  return text.length > maxChars ? `${text.slice(0, maxChars).trimEnd()}…` : text;
}
