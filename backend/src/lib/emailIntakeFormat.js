const OFFICE_WHATSAPP_DISPLAY = '+972 55-278-0162';
const OFFICE_WHATSAPP_DIGITS = '972552780162';
const OFFICE_WHATSAPP_LINK = `https://wa.me/${OFFICE_WHATSAPP_DIGITS}`;
const OFFICE_WHATSAPP_GREEN = '#25D366';
const OFFICE_WHATSAPP_ICON = 'https://mtccyevuosqfrcaoztzt.supabase.co/storage/v1/object/public/signature-templates/company/whatsapp-icon-white.png';

function escapeHtml(value) {
  return String(value || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function cleanReplyText(text) {
  return String(text || '')
    .replace(/\r\n/g, '\n')
    .trim();
}

function isQuestionLine(line) {
  return /[?؟]\s*$/.test(line) || /^\d+[\).\]]\s+\S/.test(line);
}

function formatInlineEmailHtml(text) {
  const escaped = escapeHtml(text);
  return escaped
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/\*(.+?)\*/g, '<strong>$1</strong>');
}

function boldEmailPhrase(text, phrase) {
  const source = String(text || '');
  const escaped = phrase.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return source.replace(new RegExp(`(^|[^*\\w])(${escaped})(?![*\\w])`, 'gi'), '$1*$2*');
}

function applyEmailKeywordBold(text) {
  let next = String(text || '');
  const phrases = [
    'German citizenship',
    'German passport',
    'legal team',
    'Ramat Gan',
    'date and time',
    'current city',
    'אזרחות גרמנית',
    'דרכון גרמני',
    'הצוות המשפטי',
    'רמת גן',
    'תאריך ושעה',
  ];
  for (const phrase of phrases) next = boldEmailPhrase(next, phrase);
  next = next.replace(/(^|[^*\w])(city|meeting|עיר|פגישה)(?![*\w])/gi, '$1*$2*');
  return next.replace(/\*{2,}/g, '*');
}

function formatParagraph(paragraph) {
  const lines = String(paragraph || '')
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
  if (!lines.length) return '';
  const questionLines = lines.filter(isQuestionLine);
  if (lines.length >= 2 && questionLines.length >= 2) {
    const intro = lines.filter((line) => !isQuestionLine(line));
    const items = questionLines.map((line) => line.replace(/^\d+[\).\]]\s+/, ''));
    return `${intro.map((line) => `<p style="margin:0 0 12px 0;">${formatInlineEmailHtml(line)}</p>`).join('')}<ol style="margin:0 0 12px 18px;padding:0;">${items
      .map((item) => `<li style="margin:0 0 8px 0;">${formatInlineEmailHtml(item)}</li>`)
      .join('')}</ol>`;
  }
  return `<p style="margin:0 0 12px 0;">${lines.map(formatInlineEmailHtml).join('<br>')}</p>`;
}

function isAvailabilityParagraph(paragraph) {
  return /(remain available|available if you have any questions|i am here if you have|אם יש לכם שאלות|אני כאן כדי לעזור|אני כאן אם יש)/i.test(
    String(paragraph || ''),
  ) && !/[?؟]/.test(String(paragraph || ''));
}

function isMeetingQuestionParagraph(paragraph) {
  return /(which \*?city\*?|what \*?city\*?|city are you currently|which \*?city or state\*?|באיזו \*?עיר\*?|\*?date and time\*?|תאריך ושעה|ramat gan|רמת גן|currently in \*?israel\*?|נמצאים כעת)/i.test(
    String(paragraph || ''),
  );
}

function isHandoverSentence(sentence) {
  return /(forward your|move this inquiry|legal team|get back to you after reviewing|אעביר.{0,40}(פנייה|פניה|לצוות)|הצוות המשפטי)/i.test(
    String(sentence || ''),
  );
}

function stripHandoverSentences(paragraph) {
  const sentences = String(paragraph || '').match(/[^.!?؟]+[.!?؟]+|[^.!?؟]+$/g) || [paragraph];
  return sentences
    .map((sentence) => sentence.trim())
    .filter((sentence) => sentence && !isHandoverSentence(sentence))
    .join(' ')
    .trim();
}

function tidyEmailIntakeReply(text) {
  const paragraphs = String(text || '')
    .split(/\n\s*\n/)
    .map((paragraph) => paragraph.trim())
    .filter(Boolean);
  if (!paragraphs.length) return '';

  const meetingQuestions = [];
  const availability = [];
  const rest = [];
  const seenMeeting = new Set();

  for (const paragraph of paragraphs) {
    if (isAvailabilityParagraph(paragraph)) {
      if (!availability.length) availability.push(paragraph);
      continue;
    }
    if (/^(או אונליין|or online)\??$/i.test(paragraph) && meetingQuestions.length) {
      meetingQuestions[meetingQuestions.length - 1] = `${meetingQuestions[meetingQuestions.length - 1]}\n\n${paragraph}`;
      continue;
    }
    if (isMeetingQuestionParagraph(paragraph)) {
      const key = /date and time|תאריך ושעה/i.test(paragraph)
        ? 'datetime'
        : /ramat gan|רמת גן|israel|ישראל/i.test(paragraph)
          ? 'location'
          : 'place';
      if (seenMeeting.has(key)) continue;
      seenMeeting.add(key);
      meetingQuestions.push(paragraph);
      continue;
    }
    rest.push(paragraph);
  }

  const hebrew = /[\u0590-\u05FF]/.test(String(text || ''));
  const keptMeetingQuestions = hebrew ? meetingQuestions.slice(0, 1) : meetingQuestions;
  const hasMeetingQuestions = keptMeetingQuestions.length > 0;
  const body = hasMeetingQuestions
    ? rest.map(stripHandoverSentences).filter(Boolean)
    : rest;
  const closing = availability.length
    ? availability
    : hasMeetingQuestions
      ? [/[\u0590-\u05FF]/.test(String(text || ''))
        ? 'אם יש לכם שאלות בינתיים, אני כאן כדי לעזור.'
        : 'I remain available if you have any questions in the meantime.']
      : [];
  return [...body, ...keptMeetingQuestions, ...closing].join('\n\n').trim();
}

function emailMeetingPlaceAndTimeQuestion(language) {
  const hebrew = String(language || '').toLowerCase().startsWith('he')
    || String(language || '').toLowerCase().includes('hebrew')
    || String(language || '').includes('עבר');
  if (hebrew) {
    return 'באיזו *עיר* אתם נמצאים כעת?\n\nאיזה *תאריך ושעה* יתאימו לכם לפגישה?';
  }
  return 'Which *city* are you currently in?\n\nWhat *date and time* would work best for the meeting?';
}

function ensureEmailMeetingPlaceAndTime(reply, language) {
  const text = String(reply || '')
    .split(/\n\s*\n/)
    .map((paragraph) => paragraph.trim())
    .filter((paragraph) => paragraph && !isMeetingQuestionParagraph(paragraph))
    .join('\n\n')
    .trim();
  return tidyEmailIntakeReply([text, emailMeetingPlaceAndTimeQuestion(language)].filter(Boolean).join('\n\n'));
}

function formatIntakeEmailReply(text) {
  const cleaned = applyEmailKeywordBold(tidyEmailIntakeReply(cleanReplyText(text)));
  if (!cleaned) return '';
  return cleaned
    .split(/\n{2,}/)
    .map(formatParagraph)
    .filter(Boolean)
    .join('');
}

function replyLanguage(session, text) {
  const stored = String(session?.language || '').trim().toLowerCase();
  if (stored.startsWith('he') || stored.includes('hebrew') || stored.includes('עבר')) return 'he';
  if (/[\u0590-\u05FF]/.test(String(text || ''))) return 'he';
  return 'en';
}

function whatsappContinueHtml(language) {
  const hebrew = language === 'he';
  const question = hebrew
    ? 'אם נוח לכם, אפשר להמשיך את השיחה בוואטסאפ.'
    : 'If you prefer, you can continue this conversation on WhatsApp.';
  const button = hebrew ? 'המשך בוואטסאפ' : 'Continue on WhatsApp';
  const align = hebrew ? 'right' : 'left';
  const dir = hebrew ? 'rtl' : 'ltr';
  return `<table role="presentation" data-email-whatsapp-continue="1" cellpadding="0" cellspacing="0" border="0" width="100%" dir="${dir}" style="border-collapse:collapse;margin:18px 0 8px 0;">
    <tr>
      <td align="${align}" style="padding:14px 0 0 0;border-top:1px solid #E5E7EB;font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:20px;color:#1B2A4A;text-align:${align};">
        <p style="margin:0 0 8px 0;">${escapeHtml(question)}</p>
        <p style="margin:0 0 12px 0;font-weight:700;">${escapeHtml(OFFICE_WHATSAPP_DISPLAY)}</p>
        <table role="presentation" cellpadding="0" cellspacing="0" border="0">
          <tr>
            <td bgcolor="${OFFICE_WHATSAPP_GREEN}" style="background-color:${OFFICE_WHATSAPP_GREEN};border-radius:8px;">
              <a href="${OFFICE_WHATSAPP_LINK}" target="_blank" style="display:inline-block;padding:11px 16px;font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:18px;color:#ffffff;text-decoration:none;font-weight:700;background-color:${OFFICE_WHATSAPP_GREEN};border-radius:8px;">
                <img src="${OFFICE_WHATSAPP_ICON}" width="18" height="18" alt="" border="0" style="display:inline-block;width:18px;height:18px;border:0;outline:none;text-decoration:none;vertical-align:middle;margin-${hebrew ? 'left' : 'right'}:8px;" />
                <span style="vertical-align:middle;color:#ffffff;">${escapeHtml(button)}</span>
              </a>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>`;
}

function appendWhatsAppContinue(html, language) {
  const body = String(html || '');
  if (!body) return whatsappContinueHtml(language);
  if (body.includes('data-email-whatsapp-continue')) return body;
  return `${body}${whatsappContinueHtml(language)}`;
}

function combineEmailIntakeAndMeeting(intakeReply, meetingReply) {
  const meeting = String(meetingReply || '').trim();
  const intake = String(intakeReply || '').trim();
  if (!meeting) return intake;
  if (!intake || meeting === intake) return meeting;
  const questions = intake
    .split(/\n\s*\n/)
    .map((paragraph) => paragraph.trim())
    .filter((paragraph) => /[?؟]/.test(paragraph));
  const missing = questions.filter((question) => {
    const needle = question.toLowerCase().slice(0, 48);
    return needle && !meeting.toLowerCase().includes(needle);
  });
  if (!missing.length) return tidyEmailIntakeReply(meeting);
  return tidyEmailIntakeReply(`${meeting}\n\n${missing.join('\n\n')}`);
}

function replySubject(subject) {
  const value = String(subject || '').trim() || 'Your inquiry';
  return /^re:/i.test(value) ? value : `Re: ${value}`;
}

const EMAIL_REPLY_FORMAT_RULES = `Email presentation
- Write a professional law-office email with a clear structure and real line breaks.
- Use this order: a short greeting only on the first reply, a brief acknowledgement of what the client wrote, then the questions and any meeting next step.
- Separate the greeting, the acknowledgement, the questions, and the meeting step with a blank line.
- Email must not become a long back-and-forth. In each collecting email, ask the useful remaining intake questions together, usually 3 or 4, and never more than the remaining question allowance.
- Do not ask one intake question and wait for the next email if other useful questions can already be asked.
- Do not save obvious follow-up questions for a later email.
- Put each question on its own line. Number the questions when you ask more than one.
- Mark important words and the matter in bold with single asterisks, for example *German citizenship*, *meeting*, *city*, or *date and time*. Do not bold a whole sentence.
- Do not use markdown headings, HTML, slang, emoji, or exclamation marks.
- Introduce yourself only once per sender, in the first reply. Later replies must not greet again or repeat who you are.
- While collecting, do not keep saying that the legal team will review the matter.
- You do not need every fact before moving forward. If the direction already looks correct for the matched category, continue with the remaining useful questions and allow a meeting in the same email.
- If the client asks to book a meeting, answer that request in this email. Do not ignore it and do not continue only with more intake questions.
- If eligibility looks plausible, you may start the meeting during collecting. Ask the current city and the preferred date and time together in the same email, and keep any remaining intake questions with them.
- Put those meeting questions together. Write "I remain available if you have any questions in the meantime." only once, as the last line of the email.
- If the story is far-fetched or does not fit the category, do not offer or book a meeting.
- After 2 collecting emails, stop asking new intake questions. If a meeting is already in progress, continue only the meeting step. Otherwise say once that you are moving the inquiry to the team and that they will get back to the client.
- After the handover, answer the client's questions, reply politely if they write without a question, stay available, and do not ask a new intake question.
- Do not invite the client to WhatsApp and do not include a phone number or WhatsApp link. The system adds that invitation at the bottom of every email.
- If the email is spam, a newsletter, a sales pitch, an automated notice, or has no request related to this office's legal services, set classification.status to unrelated, set shouldReply to false, and leave reply empty.
- Reply only when the sender is asking about a legal matter this office handles, a partner-referral category, or a follow-up to an intake conversation already started.
- Stay on the current inquiry and continue from the latest client answer.`;

module.exports = {
  escapeHtml,
  formatIntakeEmailReply,
  combineEmailIntakeAndMeeting,
  tidyEmailIntakeReply,
  applyEmailKeywordBold,
  ensureEmailMeetingPlaceAndTime,
  replySubject,
  replyLanguage,
  whatsappContinueHtml,
  appendWhatsAppContinue,
  EMAIL_REPLY_FORMAT_RULES,
  OFFICE_WHATSAPP_DISPLAY,
  OFFICE_WHATSAPP_LINK,
  OFFICE_WHATSAPP_GREEN,
  OFFICE_WHATSAPP_ICON,
};
