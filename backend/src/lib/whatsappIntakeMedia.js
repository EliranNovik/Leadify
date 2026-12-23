const PLACEHOLDER_RE = /^(voice message|audio message|video message|image|document|sticker|contact shared)$/i;

function mimeOf(row) {
  return String(row?.media_mime_type || '').toLowerCase();
}

function filenameOf(row) {
  return String(row?.media_filename || row?.message || '').toLowerCase();
}

function isVoiceMessage(row) {
  return row?.message_type === 'audio' || row?.voice_note === true;
}

function isImageMessage(row) {
  if (row?.message_type === 'image' || row?.message_type === 'sticker') return true;
  return mimeOf(row).startsWith('image/');
}

function isDocumentMessage(row) {
  if (row?.message_type === 'document') return true;
  const mime = mimeOf(row);
  return mime.includes('pdf')
    || mime.includes('word')
    || mime.includes('officedocument')
    || mime.includes('msword')
    || mime.startsWith('text/');
}

function isPlaceholderText(value) {
  return PLACEHOLDER_RE.test(String(value || '').trim());
}

function detectTextLanguage(text) {
  const value = String(text || '');
  const hebrew = (value.match(/[\u0590-\u05FF]/g) || []).length;
  const latin = (value.match(/[A-Za-z]/g) || []).length;
  const cyrillic = (value.match(/[\u0400-\u04FF]/g) || []).length;
  const arabic = (value.match(/[\u0600-\u06FF]/g) || []).length;
  if (hebrew >= 2 && hebrew >= latin && hebrew >= cyrillic && hebrew >= arabic) return 'he';
  if (cyrillic >= 2 && cyrillic >= latin && cyrillic >= arabic) return 'ru';
  if (arabic >= 2 && arabic >= latin) return 'ar';
  if (latin >= 2 && latin > hebrew) return 'en';
  if (hebrew > 0) return 'he';
  if (cyrillic > 0) return 'ru';
  if (arabic > 0) return 'ar';
  if (latin > 0) return 'en';
  return null;
}

function languageLabel(code) {
  if (code === 'he') return 'Hebrew';
  if (code === 'en') return 'English';
  if (code === 'ru') return 'Russian';
  if (code === 'ar') return 'Arabic';
  return code || '';
}

function intakeMessageText(row) {
  const parts = [];
  const transcript = String(row?.transcript || '').trim();
  const analysis = String(row?.mediaAnalysis || '').trim();
  const caption = String(row?.caption || '').trim();
  const message = String(row?.message || row?.text || '').trim();
  const language = row?.detectedLanguage || detectTextLanguage(transcript || analysis || caption || message);

  if (isVoiceMessage(row) && transcript) {
    parts.push(`Voice message transcript${language ? ` (${languageLabel(language)})` : ''}: ${transcript}`);
  } else if (transcript && !isVoiceMessage(row)) {
    parts.push(transcript);
  }

  if (analysis) {
    const kind = isImageMessage(row) ? 'Image' : 'Document';
    const name = String(row?.media_filename || '').trim();
    parts.push(`${kind} reading${name ? ` (${name})` : ''}: ${analysis}`);
  }

  if (caption && !parts.includes(caption)) parts.push(caption);
  if (message && !isPlaceholderText(message) && message !== caption && !parts.some((part) => part.includes(message))) {
    parts.push(message);
  }
  if (!parts.length && message) parts.push(message);
  return parts.join('\n').trim();
}

function clipText(value, max = 8000) {
  const text = String(value || '').replace(/\s+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  if (text.length <= max) return text;
  return `${text.slice(0, max - 1)}…`;
}

async function extractDocxText(buffer) {
  const JSZip = require('jszip');
  const zip = await JSZip.loadAsync(buffer);
  const xml = await zip.file('word/document.xml')?.async('string');
  if (!xml) return '';
  return clipText(
    xml
      .replace(/<w:tab\b[^/]*\/>/g, '\t')
      .replace(/<w:br\b[^/]*\/>/g, '\n')
      .replace(/<\/w:p>/g, '\n')
      .replace(/<[^>]+>/g, '')
      .replace(/&amp;/g, '&')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"'),
  );
}

async function extractPdfText(buffer) {
  const { PDFParse } = require('pdf-parse');
  const parser = new PDFParse({ data: buffer });
  try {
    const result = await parser.getText();
    return {
      text: clipText(result?.text || ''),
      parser,
    };
  } catch (error) {
    await parser.destroy().catch(() => {});
    throw error;
  }
}

async function extractPlainDocumentText(buffer, row) {
  const mime = mimeOf(row);
  const name = filenameOf(row);
  if (mime.startsWith('text/') || name.endsWith('.txt') || name.endsWith('.csv')) {
    return clipText(buffer.toString('utf8'));
  }
  if (mime.includes('wordprocessingml') || name.endsWith('.docx')) {
    return extractDocxText(buffer);
  }
  if (mime.includes('pdf') || name.endsWith('.pdf')) {
    const extracted = await extractPdfText(buffer);
    await extracted.parser.destroy().catch(() => {});
    return extracted.text;
  }
  return '';
}

module.exports = {
  isVoiceMessage,
  isImageMessage,
  isDocumentMessage,
  isPlaceholderText,
  detectTextLanguage,
  languageLabel,
  intakeMessageText,
  clipText,
  extractDocxText,
  extractPdfText,
  extractPlainDocumentText,
};
