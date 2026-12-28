const SMALL_WITHOUT_MEETING_TO = 'netalib@lawoffice.org.il';
const SMALL_WITHOUT_MEETING_CC = 'mdecker@lawoffice.org.il';
const SMALL_WITHOUT_MEETING_PARENT = /small without meet/i;
const TRANSFER_CONFIDENCE = 0.75;

function categoryParentName(category) {
  return String(category?.misc_maincategory?.name || category?.parent || '').trim();
}

function isSmallWithoutMeetingCategory(categories, categoryId) {
  const id = Number(categoryId);
  if (!Number.isFinite(id)) return false;
  const category = (categories || []).find((row) => Number(row.id) === id);
  if (!category) return false;
  return SMALL_WITHOUT_MEETING_PARENT.test(categoryParentName(category));
}

function shouldTransferSmallWithoutMeeting({
  categories,
  categoryId,
  classificationStatus,
  confidence,
} = {}) {
  if (String(classificationStatus || '') !== 'matched') return false;
  if (confidence != null && confidence !== '' && Number(confidence) < TRANSFER_CONFIDENCE) return false;
  return isSmallWithoutMeetingCategory(categories, categoryId);
}

function isHebrewLanguage(language) {
  const value = String(language || '').toLowerCase();
  return value.startsWith('he') || value.includes('hebrew') || value.includes('עבר');
}

function originalInquiryBlock({ subject, senderEmail, inboundText, language }) {
  const hebrew = isHebrewLanguage(language);
  const body = String(inboundText || '').replace(/\s+\n/g, '\n').trim();
  const clipped = body.length > 4000 ? `${body.slice(0, 4000).trim()}\n…` : body;
  const lines = [
    hebrew ? '*הפנייה המקורית:*' : '*Original inquiry:*',
    subject ? `${hebrew ? 'נושא' : 'Subject'}: ${subject}` : '',
    senderEmail ? `${hebrew ? 'מאת' : 'From'}: ${senderEmail}` : '',
    clipped,
  ].filter(Boolean);
  return lines.join('\n');
}

function smallWithoutMeetingTransferReply({
  language,
  clientName,
  alreadyIntroduced = false,
  subject,
  senderEmail,
  inboundText,
} = {}) {
  const hebrew = isHebrewLanguage(language);
  const name = String(clientName || '').trim();
  const greeting = hebrew
    ? (name ? `שלום ${name},` : 'שלום,')
    : (name ? `Hello ${name},` : 'Hello,');
  const intro = alreadyIntroduced
    ? ''
    : (hebrew ? 'אני העוזר הווירטואלי של המשרד.' : 'I am the firm’s virtual intake assistant.');
  const explanation = hebrew
    ? 'תודה על פנייתכם. אני מעביר את הפנייה לעמית במשרד שיטפל בתיק.'
    : 'Thank you for your email. I am transferring this inquiry to a colleague who will handle the case.';
  return [
    greeting,
    intro,
    explanation,
    originalInquiryBlock({ subject, senderEmail, inboundText, language }),
  ].filter(Boolean).join('\n\n');
}

function smallWithoutMeetingRecipients(clientEmail) {
  const client = String(clientEmail || '').trim().toLowerCase();
  const cc = [SMALL_WITHOUT_MEETING_CC];
  if (client && client !== SMALL_WITHOUT_MEETING_TO && client !== SMALL_WITHOUT_MEETING_CC) {
    cc.unshift(client);
  }
  return {
    to: [SMALL_WITHOUT_MEETING_TO],
    cc,
  };
}

function forwardSubject(subject) {
  const value = String(subject || '').trim() || 'Client inquiry';
  return /^fwd:/i.test(value) ? value : `Fwd: ${value}`;
}

module.exports = {
  SMALL_WITHOUT_MEETING_TO,
  SMALL_WITHOUT_MEETING_CC,
  isSmallWithoutMeetingCategory,
  shouldTransferSmallWithoutMeeting,
  smallWithoutMeetingTransferReply,
  smallWithoutMeetingRecipients,
  forwardSubject,
};
