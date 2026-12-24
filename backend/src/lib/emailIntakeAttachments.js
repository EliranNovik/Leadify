const { isHiddenScanAttachment } = require('./scanCenterMailbox');
const { clipText, extractPlainDocumentText } = require('./whatsappIntakeMedia');

const DOCUMENT_OFFER_RE =
  /(share|send|attach|provide|forward|upload).{0,80}(document|documents|paperwork|papers|file|files|copy|copies)|happy to share|list or copies of the documents|copies of the documents|מסמכים|קבצים|לשלוח.{0,20}מסמכ/i;

function isHiddenEmailIntakeAttachment(row = {}) {
  return isHiddenScanAttachment({
    is_inline: row.is_inline ?? row.isInline,
    isInline: row.isInline ?? row.is_inline,
    name: row.name || row.file_name,
  });
}

function clientOfferedDocuments(text) {
  return DOCUMENT_OFFER_RE.test(String(text || ''));
}

function inboundHasReadableAttachments(messages) {
  return (messages || []).some((row) => {
    if (String(row?.direction || '') !== 'in') return false;
    const attachments = Array.isArray(row.attachments) ? row.attachments : [];
    return attachments.some((att) => !isHiddenEmailIntakeAttachment(att));
  });
}

function documentAcknowledgementLine(language, { receivedAttachments = false } = {}) {
  const hebrew = String(language || '').toLowerCase().startsWith('he')
    || String(language || '').toLowerCase().includes('hebrew')
    || String(language || '').includes('עבר');
  if (receivedAttachments) {
    return hebrew
      ? 'תודה על המסמכים. קיבלנו אותם עם המייל.'
      : 'Thank you for sending the documents. We have received them with this email.';
  }
  return hebrew
    ? 'אפשר לשלוח את המסמכים למייל זה, ונעבור עליהם יחד עם הפנייה.'
    : 'You may send the documents to this email. We will review them with your inquiry.';
}

function replyAlreadyAcknowledgesDocuments(reply) {
  return /(send the documents to this email|received them with this email|received the documents|לשלוח את המסמכים למייל|קיבלנו אותם עם המייל|קיבלנו את המסמכים)/i.test(
    String(reply || ''),
  );
}

function ensureEmailDocumentAcknowledgement(reply, inboundText, language, { messages } = {}) {
  const text = String(reply || '').trim();
  if (!text) return text;
  const receivedAttachments = inboundHasReadableAttachments(messages);
  if (!receivedAttachments && !clientOfferedDocuments(inboundText)) return text;
  if (replyAlreadyAcknowledgesDocuments(text)) return text;
  const line = documentAcknowledgementLine(language, { receivedAttachments });
  const paragraphs = text.split(/\n\s*\n/).map((paragraph) => paragraph.trim()).filter(Boolean);
  if (!paragraphs.length) return line;
  const insertAt = Math.min(paragraphs.length, paragraphs.findIndex((paragraph) => /virtual intake assistant|העוזר הווירטואלי/i.test(paragraph)) + 2 || 1);
  const index = insertAt > 0 ? insertAt : 1;
  paragraphs.splice(index, 0, line);
  return paragraphs.join('\n\n');
}

function attachmentReadingLabel(attachment, analysis) {
  const name = String(attachment?.name || attachment?.file_name || 'attachment').trim();
  const text = clipText(analysis || '');
  if (!text) return `Attachment (${name}): the file was received, but no readable text could be extracted.`;
  return `Attachment reading (${name}): ${text}`;
}

async function readAttachmentBuffer(buffer, attachment, model) {
  const mime = String(attachment?.contentType || attachment?.content_type || '').toLowerCase();
  const name = String(attachment?.name || attachment?.file_name || '').toLowerCase();
  if (!buffer?.length) return '';
  if (mime.startsWith('image/') || /\.(png|jpe?g|gif|webp|bmp|heic)$/i.test(name)) {
    const { analyzeImageBuffer } = require('../services/whatsappIntakeMediaService');
    return analyzeImageBuffer(buffer, mime || 'image/jpeg', model);
  }
  if (mime.includes('pdf') || name.endsWith('.pdf')) {
    const { analyzePdfWithVision } = require('../services/whatsappIntakeMediaService');
    return analyzePdfWithVision(buffer, model);
  }
  return extractPlainDocumentText(buffer, {
    media_mime_type: mime,
    media_filename: name,
  });
}

module.exports = {
  isHiddenEmailIntakeAttachment,
  clientOfferedDocuments,
  inboundHasReadableAttachments,
  documentAcknowledgementLine,
  ensureEmailDocumentAcknowledgement,
  attachmentReadingLabel,
  readAttachmentBuffer,
};
