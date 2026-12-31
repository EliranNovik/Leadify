const GREETING_RE = /^(hello|hi|good (morning|afternoon|evening)|shalom|שלום|היי|הי)\b/i;
const BARE_GREETING_RE = /^(hello|hi|good (morning|afternoon|evening)|shalom|שלום|היי|הי)[\s,!.]*$/i;
const INTRO_RE = /(virtual intake assistant|intake assistant|i am the (virtual |ai )?intake|i'm the (virtual |ai )?intake|this is the (virtual |ai )?intake|עוזר(ת)?( ה)?קליטה|אני העוזר)/i;
const LEGAL_REVIEW_RE = /(legal team will (need to )?review|our (legal )?team will review|team will review (your|the|this)|for review by (our )?(legal )?team|הצוות המשפטי|הצוות שלנו יבחן|נעביר.{0,20}לצוות)/i;
const HANDOVER_CLOSE_RE = /(get back to you|move this inquiry to|pass this inquiry to|moved? (your |this |the )?inquiry to|i will now (pass|move|transfer)|our team will (review|contact|get back)|יחזרו אלי|אעביר.{0,40}(פנייה|פניה|לצוות)|הצוות יחזור)/i;
const MAX_INTAKE_QUESTIONS = 5;

const { intakeMessageText } = require('./whatsappIntakeMedia');
const { resolveIntakeLanguage } = require('./intakeReplyLanguage');

const MEETING_COST_SENTENCE_RE = /(mostly free|usually free|meeting is \*?free\b|consultation is \*?mostly free|לרוב ללא עלות|הפגישה.{0,40}(חינם|ללא עלות)|office will contact you before the meeting|המשרד ייצור איתכם קשר לפני הפגישה)/i;

function looksLikeMeetingCostMention(text) {
  return MEETING_COST_SENTENCE_RE.test(String(text || ''));
}

function stripMeetingCostMention(text) {
  const paragraphs = String(text || '')
    .split(/\n\s*\n/)
    .map((paragraph) => paragraph.trim())
    .filter(Boolean);
  const kept = [];
  for (const paragraph of paragraphs) {
    if (!looksLikeMeetingCostMention(paragraph)) {
      kept.push(paragraph);
      continue;
    }
    const sentences = paragraph.match(/[^.!?؟]+[.!?؟]+|[^.!?؟]+$/g) || [paragraph];
    const remaining = sentences
      .map((sentence) => sentence.trim())
      .filter((sentence) => sentence && !MEETING_COST_SENTENCE_RE.test(sentence));
    if (remaining.length) kept.push(remaining.join(' '));
  }
  return kept.join('\n\n').trim();
}

function messageText(row) {
  return intakeMessageText(row) || String(row?.message || row?.text || row?.caption || '');
}

function isWhatsAppTemplateMessage(row) {
  if (String(row?.message_type || '').toLowerCase() === 'template') return true;
  const templateId = Number(row?.template_id);
  return Number.isFinite(templateId) && templateId > 0;
}

function isIntakeAssistantOutbound(row) {
  if (String(row?.direction || '') !== 'out') return false;
  const sender = String(row?.sender_name || row?.sender || '').trim().toLowerCase();
  if (sender === 'intake assistant') return true;
  return INTRO_RE.test(messageText(row));
}

function conversationAlreadyIntroduced(messages, session) {
  if (String(session?.landing_source || '') === 'email_continue') return true;
  if (session?.email_intake_conversation_id) return true;
  return (messages || []).some((row) => {
    if (String(row?.direction || '') !== 'out') return false;
    if (isWhatsAppTemplateMessage(row)) return false;
    const sender = String(row.sender_name || row.sender || '').trim().toLowerCase();
    if (sender === 'intake assistant') return true;
    return INTRO_RE.test(messageText(row));
  });
}

function conversationAlreadyMentionedLegalReview(messages) {
  return (messages || []).some((row) => {
    if (String(row?.direction || '') !== 'out') return false;
    if (isWhatsAppTemplateMessage(row)) return false;
    return LEGAL_REVIEW_RE.test(messageText(row));
  });
}

function conversationAlreadyMentionedMeetingCost(messages) {
  return (messages || []).some((row) => {
    if (String(row?.direction || '') !== 'out') return false;
    if (isWhatsAppTemplateMessage(row)) return false;
    return looksLikeMeetingCostMention(messageText(row));
  });
}

function countIntakeQuestionsAsked(messages) {
  let count = 0;
  for (const row of messages || []) {
    if (!isIntakeAssistantOutbound(row)) continue;
    if (isWhatsAppTemplateMessage(row)) continue;
    count += (messageText(row).match(/[?؟]/g) || []).length;
  }
  return count;
}

function countEmailCollectingReplies(messages) {
  let count = 0;
  for (const row of messages || []) {
    if (!isIntakeAssistantOutbound(row)) continue;
    if (/[?؟]/.test(messageText(row))) count += 1;
  }
  return count;
}

function lastIntakeAssistantText(messages) {
  for (let index = (messages || []).length - 1; index >= 0; index -= 1) {
    if (isIntakeAssistantOutbound(messages[index])) return messageText(messages[index]);
  }
  return '';
}

function conversationAlreadyHandedOver(messages, session) {
  if (String(session?.lifecycle || '') === 'ready_for_review') return true;
  const lastText = lastIntakeAssistantText(messages);
  if (!lastText || /[?؟]/.test(lastText)) return false;
  return HANDOVER_CLOSE_RE.test(lastText);
}

function conversationLanguage(messages, session) {
  return resolveIntakeLanguage({
    messages,
    sessionLanguage: session?.language,
  });
}

function intakeQuestionState(messages, session, { channel = 'whatsapp' } = {}) {
  const questionsAsked = countIntakeQuestionsAsked(messages);
  const collectingReplies = channel === 'email' ? countEmailCollectingReplies(messages) : 0;
  const handoverSent = conversationAlreadyHandedOver(messages, session);
  const readyForHandover = handoverSent
    || questionsAsked >= MAX_INTAKE_QUESTIONS
    || (channel === 'email' && collectingReplies >= 2)
    || String(session?.lifecycle || '') === 'ready_for_review';
  const phase = handoverSent ? 'answering' : readyForHandover ? 'handover' : 'collecting';
  return {
    questionsAsked,
    maxQuestions: MAX_INTAKE_QUESTIONS,
    remainingQuestions: Math.max(0, MAX_INTAKE_QUESTIONS - questionsAsked),
    collectingReplies,
    handoverSent,
    phase,
    language: conversationLanguage(messages, session),
    alreadyIntroduced: conversationAlreadyIntroduced(messages),
    alreadyMentionedLegalReview: conversationAlreadyMentionedLegalReview(messages),
    alreadyMentionedMeetingCost: conversationAlreadyMentionedMeetingCost(messages),
  };
}

function handoverFallback(language) {
  const code = String(language || '').toLowerCase();
  if (code === 'he' || code.startsWith('he')) {
    return 'תודה. אעביר כעת את הפנייה ל*צוות*, והם יחזרו אליכם.\n\nאם יש לכם שאלות בינתיים, אני כאן כדי לעזור.';
  }
  if (code === 'ar' || code.startsWith('ar')) {
    return 'شكراً. سأحيل هذا الاستفسار الآن إلى *الفريق*، وسيتواصلون معكم.\n\nإذا كانت لديكم أي أسئلة في هذه الأثناء، فأنا هنا للمساعدة.';
  }
  return 'Thank you. I will now move this inquiry to our *team*, and they will get back to you.\n\nIf you have any questions in the meantime, I am here to help.';
}

function availabilityFallback(language) {
  const code = String(language || '').toLowerCase();
  if (code === 'he' || code.startsWith('he')) {
    return 'אני כאן אם יש לכם שאלות נוספות.';
  }
  if (code === 'ar' || code.startsWith('ar')) {
    return 'أنا هنا إذا كانت لديكم أي أسئلة أخرى.';
  }
  return 'I am here if you have any further questions.';
}

function stripRepeatedLegalReview(text) {
  const paragraphs = String(text || '')
    .split(/\n\s*\n/)
    .map((paragraph) => paragraph.trim())
    .filter(Boolean);
  const kept = [];
  for (const paragraph of paragraphs) {
    if (!LEGAL_REVIEW_RE.test(paragraph) && !HANDOVER_CLOSE_RE.test(paragraph)) {
      kept.push(paragraph);
      continue;
    }
    const sentences = paragraph.match(/[^.!?؟]+[.!?؟]+|[^.!?؟]+$/g) || [paragraph];
    const remaining = sentences
      .map((sentence) => sentence.trim())
      .filter((sentence) => sentence && !LEGAL_REVIEW_RE.test(sentence) && !HANDOVER_CLOSE_RE.test(sentence));
    if (remaining.length) kept.push(remaining.join(' '));
  }
  return kept.join('\n\n').trim();
}

function isMeetingLocationChoiceQuestion(text) {
  const value = String(text || '').replace(/\s+/g, ' ');
  return /(ramat gan|רמת גן).{0,40}(teams|טימס|online|אונליין)|(teams|טימס|online|אונליין).{0,40}(ramat gan|רמת גן)/i.test(value);
}

function limitFollowUpQuestions(text, maxQuestions = 2) {
  const paragraphs = String(text || '')
    .split(/\n\s*\n/)
    .map((paragraph) => paragraph.trim())
    .filter(Boolean);
  let questions = 0;
  const kept = [];
  for (let index = 0; index < paragraphs.length; index += 1) {
    const paragraph = paragraphs[index];
    const next = paragraphs[index + 1] || '';
    if (isMeetingLocationChoiceQuestion(`${paragraph} ${next}`)) {
      questions += 1;
      if (questions <= maxQuestions) {
        kept.push(paragraph);
        kept.push(next);
      }
      index += 1;
      continue;
    }
    const sentences = paragraph.match(/[^.!?؟]+[.!?؟]+|[^.!?؟]+$/g) || [paragraph];
    const remaining = [];
    for (const sentence of sentences.map((item) => item.trim()).filter(Boolean)) {
      if (/[?؟]$/.test(sentence)) {
        questions += 1;
        if (questions > maxQuestions) continue;
      }
      remaining.push(sentence);
    }
    if (remaining.length) kept.push(remaining.join(' '));
  }
  const result = kept.join('\n\n').trim();
  if (result) return result;
  return maxQuestions <= 0 ? '' : String(text || '').trim();
}

function stripIntakeQuestions(text) {
  return limitFollowUpQuestions(text, 0);
}

function stripRepeatedIntroduction(text) {
  const paragraphs = String(text || '')
    .split(/\n\s*\n/)
    .map((paragraph) => paragraph.trim())
    .filter(Boolean);
  if (paragraphs.length === 0) return '';

  let start = 0;
  while (start < paragraphs.length - 1) {
    const paragraph = paragraphs[start];
    if (INTRO_RE.test(paragraph) || BARE_GREETING_RE.test(paragraph)) {
      start += 1;
      continue;
    }
    break;
  }

  if (start === 0 && paragraphs.length === 1 && INTRO_RE.test(paragraphs[0])) {
    const sentences = paragraphs[0].match(/[^.!?؟]+[.!?؟]+|[^.!?؟]+$/g) || [paragraphs[0]];
    const kept = sentences.map((sentence) => sentence.trim()).filter((sentence) => sentence && !INTRO_RE.test(sentence) && !BARE_GREETING_RE.test(sentence));
    return kept.join(' ').trim() || paragraphs[0];
  }

  return paragraphs.slice(start).join('\n\n').trim();
}

function normalizeWhatsAppMarkup(text) {
  return String(text || '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .replace(/\u2028|\u2029/g, '\n')
    .replace(/\\r\\n/g, '\n')
    .replace(/\\n/g, '\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/\*\*([^*\n]+)\*\*/g, '*$1*')
    .replace(/^#{1,3}\s+(.+)$/gm, '*$1*')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function insertProfessionalBreaks(text) {
  const sentences = text.match(/[^.!?؟]+[.!?؟]+|[^.!?؟]+$/g) || [text];
  const cleaned = sentences.map((sentence) => sentence.trim()).filter(Boolean);
  if (cleaned.length <= 1) return text;

  const blocks = [];
  let buffer = [];
  const flush = () => {
    if (!buffer.length) return;
    blocks.push(buffer.join(' '));
    buffer = [];
  };

  cleaned.forEach((sentence, index) => {
    const isQuestion = /[?؟]$/.test(sentence);
    const isGreeting = index === 0 && GREETING_RE.test(sentence);
    if (isGreeting || isQuestion) {
      flush();
      blocks.push(sentence);
      return;
    }
    buffer.push(sentence);
    if (buffer.length >= 2) flush();
  });
  flush();
  return blocks.join('\n\n');
}

function formatIntakeWhatsAppReply(text, {
  alreadyIntroduced = false,
  alreadyMentionedLegalReview = false,
  alreadyMentionedMeetingCost = false,
  phase = 'collecting',
  remainingQuestions = 2,
  language = 'en',
} = {}) {
  const normalized = normalizeWhatsAppMarkup(text);
  if (!normalized) return '';
  let formatted = normalized.includes('\n') || normalized.length <= 140
    ? normalized
    : insertProfessionalBreaks(normalized);
  if (alreadyIntroduced) formatted = stripRepeatedIntroduction(formatted);
  if (alreadyMentionedMeetingCost) formatted = stripMeetingCostMention(formatted);

  if (phase === 'answering') {
    formatted = limitFollowUpQuestions(formatted, 1);
    formatted = stripRepeatedLegalReview(formatted);
    return formatted || availabilityFallback(language);
  }

  if (phase === 'handover') {
    formatted = stripIntakeQuestions(formatted);
    if (!HANDOVER_CLOSE_RE.test(formatted) && !LEGAL_REVIEW_RE.test(formatted)) {
      formatted = [formatted, handoverFallback(language)].filter(Boolean).join('\n\n');
    }
    return formatted || handoverFallback(language);
  }

  if (alreadyMentionedLegalReview) formatted = stripRepeatedLegalReview(formatted);
  const perMessageLimit = alreadyIntroduced ? 1 : 2;
  formatted = limitFollowUpQuestions(formatted, Math.max(0, Math.min(perMessageLimit, remainingQuestions)));
  return formatted;
}

module.exports = {
  MAX_INTAKE_QUESTIONS,
  isWhatsAppTemplateMessage,
  conversationAlreadyIntroduced,
  conversationAlreadyMentionedLegalReview,
  conversationAlreadyMentionedMeetingCost,
  conversationAlreadyHandedOver,
  countIntakeQuestionsAsked,
  countEmailCollectingReplies,
  conversationLanguage,
  intakeQuestionState,
  formatIntakeWhatsAppReply,
  availabilityFallback,
  limitFollowUpQuestions,
  normalizeWhatsAppMarkup,
  stripRepeatedIntroduction,
  stripRepeatedLegalReview,
  stripMeetingCostMention,
  looksLikeMeetingCostMention,
};
