const {
  isSmallWithoutMeetingCategory,
  shouldTransferSmallWithoutMeeting,
} = require('./emailIntakeSmallWithoutMeeting');
const { limitFollowUpQuestions, availabilityFallback } = require('./whatsappIntakeFormat');

const MAX_WHATSAPP_SMALL_WITHOUT_MEETING_QUESTIONS = 1;
const MEETING_ASK_RE = /(meeting|appointment|פגישה|ramat gan|רמת גן|date and time|תאריך ושעה|book a|לקבוע|לתאם)/i;

function shouldHandleWhatsAppSmallWithoutMeeting(options) {
  return shouldTransferSmallWithoutMeeting(options);
}

function isHebrewLanguage(language) {
  const value = String(language || '').toLowerCase();
  return value.startsWith('he') || value === 'iw' || value.includes('hebrew') || value.includes('עבר');
}

function remainingWhatsAppSmallWithoutMeetingQuestions(questionsAsked) {
  return Math.max(0, MAX_WHATSAPP_SMALL_WITHOUT_MEETING_QUESTIONS - Number(questionsAsked || 0));
}

function stripMeetingAsks(text) {
  const paragraphs = String(text || '')
    .split(/\n\s*\n/)
    .map((paragraph) => paragraph.trim())
    .filter(Boolean);
  const kept = [];
  for (const paragraph of paragraphs) {
    const sentences = paragraph.match(/[^.!?؟]+[.!?؟]+|[^.!?؟]+$/g) || [paragraph];
    const remaining = sentences
      .map((sentence) => sentence.trim())
      .filter((sentence) => sentence && !MEETING_ASK_RE.test(sentence));
    if (remaining.length) kept.push(remaining.join(' '));
  }
  return kept.join('\n\n').trim();
}

function questionCount(text) {
  return (String(text || '').match(/[?؟]/g) || []).length;
}

function smallWithoutMeetingHandoverReply({
  language,
  clientName,
  alreadyIntroduced = false,
} = {}) {
  const hebrew = isHebrewLanguage(language);
  const name = String(clientName || '').trim();
  const greeting = alreadyIntroduced
    ? ''
    : (hebrew ? (name ? `שלום ${name},` : 'שלום,') : (name ? `Hello ${name},` : 'Hello,'));
  const intro = alreadyIntroduced
    ? ''
    : (hebrew ? 'אני העוזר הווירטואלי של המשרד.' : 'I am the firm’s virtual intake assistant.');
  const thanks = hebrew ? 'תודה על פנייתכם.' : 'Thank you for your message.';
  const handover = hebrew
    ? '*עמית* במשרד יחזור אליכם ויקח את הטיפול בפנייה.'
    : 'A *colleague* will get back to you and take over this inquiry.';
  const available = hebrew
    ? 'אם יש לכם שאלות בינתיים, אני כאן כדי לעזור.'
    : 'I remain available if you have any questions in the meantime.';
  return [greeting, intro, thanks, handover, available].filter(Boolean).join('\n\n');
}

function shapeWhatsAppSmallWithoutMeetingReply({
  reply,
  language,
  alreadyIntroduced = false,
  questionsAsked = 0,
  clientName,
  phase = 'collecting',
} = {}) {
  if (phase === 'answering') {
    const cleaned = limitFollowUpQuestions(stripMeetingAsks(reply), 0);
    return {
      reply: cleaned || availabilityFallback(language),
      handover: false,
    };
  }
  const remaining = remainingWhatsAppSmallWithoutMeetingQuestions(questionsAsked);
  const cleaned = limitFollowUpQuestions(stripMeetingAsks(reply), remaining);
  if (remaining <= 0 || questionCount(cleaned) === 0) {
    return {
      reply: smallWithoutMeetingHandoverReply({ language, clientName, alreadyIntroduced }),
      handover: true,
    };
  }
  return {
    reply: cleaned,
    handover: false,
  };
}

module.exports = {
  MAX_WHATSAPP_SMALL_WITHOUT_MEETING_QUESTIONS,
  isSmallWithoutMeetingCategory,
  shouldHandleWhatsAppSmallWithoutMeeting,
  remainingWhatsAppSmallWithoutMeetingQuestions,
  smallWithoutMeetingHandoverReply,
  shapeWhatsAppSmallWithoutMeetingReply,
  stripMeetingAsks,
};
