const { isOfficeDeclinedCategory, partnerReferralRow } = require('./whatsappIntakePartnerReferral');
const { isSmallWithoutMeetingCategory } = require('./emailIntakeSmallWithoutMeeting');
const { continueBackupLine } = require('./emailWhatsAppContinue');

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
    'notarized translation',
    'Ramat Gan',
    'date and time',
    'mostly free',
    'אזרחות גרמנית',
    'דרכון גרמני',
    'תרגום נוטריוני',
    'רמת גן',
    'תאריך ושעה',
    'לרוב ללא עלות',
  ];
  for (const phrase of phrases) next = boldEmailPhrase(next, phrase);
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

const EMAIL_CUTOFF_EXCUSE_RE =
  /(?:cut off|truncated|could(?: not|n't) (?:read|see|access)|unable to read|could not see the (?:rest|full)|message (?:appears|seems|looks) (?:incomplete|cut)|full (?:email|message)|rest of (?:your )?(?:email|message)|סוף ההודעה נקטע|ההודעה נקטעה|המייל נקטע|לא הצלחתי לקרוא|לא ניתן לקרוא את כל|נראה שההודעה נקטע|מלוא הבקשה|ההודעה המלאה)/i;

function stripCutoffExcuseSentences(paragraph) {
  const text = String(paragraph || '').trim();
  if (!EMAIL_CUTOFF_EXCUSE_RE.test(text)) return text;
  const sentences = text.match(/[^.!?؟]+[.!?؟]+|[^.!?؟]+$/g) || [text];
  return sentences
    .map((sentence) => sentence.trim())
    .filter((sentence) => sentence && !EMAIL_CUTOFF_EXCUSE_RE.test(sentence))
    .join(' ')
    .trim();
}

function tidyEmailIntakeReply(text) {
  const paragraphs = String(text || '')
    .split(/\n\s*\n/)
    .map((paragraph) => stripCutoffExcuseSentences(paragraph.trim()))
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

  const keptMeetingQuestions = meetingQuestions;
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
  return polishEmailIntakeReply([...body, ...keptMeetingQuestions, ...closing].join('\n\n').trim());
}

function normalizeNeedCasing(text) {
  return String(text || '')
    .replace(/\byou need An\b/g, 'you need an')
    .replace(/\byou need A\b/g, 'you need a')
    .replace(/\byou need The\b/g, 'you need the');
}

function mergeRelatedEmailParagraphs(paragraphs) {
  const merged = [];
  for (const paragraph of paragraphs) {
    const previous = merged[merged.length - 1] || '';
    const canJoinDocuments = /understand that you need|מבין שאתם זקוקים/i.test(previous)
      && /send the documents to this email|לשלוח את המסמכים למייל/i.test(paragraph);
    if (canJoinDocuments) {
      merged[merged.length - 1] = `${previous} ${paragraph}`;
      continue;
    }
    merged.push(paragraph);
  }
  return merged;
}

function professionalMeetingBlock(meetingQuestions, hebrew) {
  const joined = meetingQuestions.join('\n');
  const hasLocation = /(ramat gan|רמת גן)/i.test(joined);
  const hasDateTime = /(date and time|תאריך ושעה)/i.test(joined);
  if (hasLocation && hasDateTime) {
    return hebrew
      ? [
        'כדי לקבוע את הפגישה, אנא השיבו על הפרטים הבאים:',
        'האם תרצו להיפגש במשרד ברמת גן, או אונליין?',
        'איזה תאריך ושעה יתאימו לכם?',
      ]
      : [
        'To arrange the meeting, please reply with the following:',
        'Would you prefer to meet at our office in Ramat Gan, or online?',
        'What date and time would work best?',
      ];
  }
  if (hasLocation) {
    return hebrew
      ? ['האם תרצו להיפגש במשרד ברמת גן, או אונליין?']
      : ['Would you prefer to meet at our office in Ramat Gan, or online?'];
  }
  return meetingQuestions;
}

function polishEmailIntakeReply(text) {
  const hebrew = /[\u0590-\u05FF]/.test(String(text || ''));
  const { hasMeetingSlotOffers } = require('./whatsappIntakeActions');
  if (hasMeetingSlotOffers(text)) {
    const paragraphs = String(text || '')
      .split(/\n\s*\n/)
      .map((paragraph) => paragraph.trim())
      .filter(Boolean);
    const closing = paragraphs.filter(isAvailabilityParagraph).slice(0, 1);
    const body = mergeRelatedEmailParagraphs(paragraphs.filter((paragraph) => !isAvailabilityParagraph(paragraph)));
    return [...body, ...closing].join('\n\n').trim();
  }
  let next = normalizeNeedCasing(text)
    .replace(
      /The meeting is \*?mostly free\*?\. The office will contact you before the meeting and let you know\./gi,
      'The consultation is mostly free. The office will contact you beforehand and let you know.',
    )
    .replace(
      /הפגישה \*?לרוב ללא עלות\*?\. המשרד ייצור איתכם קשר לפני הפגישה ויעדכן אתכם\./g,
      'הייעוץ לרוב ללא עלות. המשרד ייצור איתכם קשר לפני כן ויעדכן אתכם.',
    );
  const paragraphs = next
    .split(/\n\s*\n/)
    .map((paragraph) => paragraph.trim())
    .filter(Boolean);
  if (!paragraphs.length) return '';

  const meetingQuestions = [];
  const rest = [];
  for (const paragraph of paragraphs) {
    if (
      isMeetingQuestionParagraph(paragraph)
      || /^(או אונליין|or online)\??$/i.test(paragraph)
      || /to arrange the meeting|כדי לקבוע את הפגישה/i.test(paragraph)
    ) {
      meetingQuestions.push(paragraph);
      continue;
    }
    rest.push(paragraph);
  }

  const body = mergeRelatedEmailParagraphs(rest.filter((paragraph) => !isAvailabilityParagraph(paragraph)));
  const closing = paragraphs.filter(isAvailabilityParagraph).slice(0, 1);
  const meetingBlock = meetingQuestions.length ? professionalMeetingBlock(meetingQuestions, hebrew) : [];
  return [...body, ...meetingBlock, ...closing].join('\n\n').trim();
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

function isGenericEmailMeetingOffer(paragraph) {
  return /(would you like to book a \*?meeting\*?|האם תרצו לקבוע \*?פגישה\*?)/i.test(String(paragraph || ''));
}

function ensureEmailMeetingLocationOffer(reply, language, { askDateTime = false, slotOffers = [] } = {}) {
  const { meetingLocationQuestion, meetingDateTimeQuestion, ensureMeetingSlotOffers } = require('./whatsappIntakeActions');
  const kept = String(reply || '')
    .split(/\n\s*\n/)
    .map((paragraph) => paragraph.trim())
    .filter((paragraph) => paragraph && !isGenericEmailMeetingOffer(paragraph) && !isMeetingQuestionParagraph(paragraph));
  const text = kept.join('\n\n').trim();
  const questions = [meetingLocationQuestion(language)];
  if (
    !askDateTime
    && /(ramat gan|רמת גן).{0,40}(online|אונליין)|(online|אונליין).{0,40}(ramat gan|רמת גן)/i.test(String(reply || ''))
  ) {
    return tidyEmailIntakeReply(String(reply || '').replace(/(would you like to book a \*?meeting\*?[^.?\n]*\??|האם תרצו לקבוע \*?פגישה\*?[^.?\n]*\??)/gi, '').trim());
  }
  if (askDateTime && (slotOffers || []).some((offer) => offer?.times?.length)) {
    return tidyEmailIntakeReply(
      ensureMeetingSlotOffers([text, ...questions].filter(Boolean).join('\n\n'), language, slotOffers, { keepQuestions: true }),
    );
  }
  if (askDateTime) questions.push(meetingDateTimeQuestion(language));
  return tidyEmailIntakeReply([text, ...questions].filter(Boolean).join('\n\n'));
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
  const cleaned = applyEmailKeywordBold(polishEmailIntakeReply(tidyEmailIntakeReply(cleanReplyText(text))));
  if (!cleaned) return '';
  return cleaned
    .split(/\n{2,}/)
    .map(formatParagraph)
    .filter(Boolean)
    .join('');
}

function replyLanguage(session, text) {
  const { resolveIntakeLanguage } = require('./intakeReplyLanguage');
  return resolveIntakeLanguage({
    sessionLanguage: session?.language,
    inboundText: text,
  });
}

function whatsappContinueHtml(language, continueInfo = {}) {
  const hebrew = language === 'he';
  const question = hebrew
    ? 'אם נוח לכם, אפשר להמשיך את השיחה בוואטסאפ.'
    : 'If you prefer, you can continue this conversation on WhatsApp.';
  const button = hebrew ? 'המשך בוואטסאפ' : 'Continue on WhatsApp';
  const align = hebrew ? 'right' : 'left';
  const dir = hebrew ? 'rtl' : 'ltr';
  const href = continueInfo.href || OFFICE_WHATSAPP_LINK;
  const backup = continueInfo.code ? continueBackupLine(continueInfo.code, language) : '';
  return `<table role="presentation" data-email-whatsapp-continue="1" cellpadding="0" cellspacing="0" border="0" width="100%" dir="${dir}" style="border-collapse:collapse;margin:18px 0 8px 0;">
    <tr>
      <td align="${align}" style="padding:14px 0 0 0;border-top:1px solid #E5E7EB;font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:20px;color:#1B2A4A;text-align:${align};">
        <p style="margin:0 0 12px 0;">${escapeHtml(question)}</p>
        <table role="presentation" cellpadding="0" cellspacing="0" border="0">
          <tr>
            <td bgcolor="${OFFICE_WHATSAPP_GREEN}" style="background-color:${OFFICE_WHATSAPP_GREEN};border-radius:8px;">
              <a href="${escapeHtml(href)}" target="_blank" style="display:inline-block;padding:11px 16px;font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:18px;color:#ffffff;text-decoration:none;font-weight:700;background-color:${OFFICE_WHATSAPP_GREEN};border-radius:8px;">
                <img src="${OFFICE_WHATSAPP_ICON}" width="18" height="18" alt="" border="0" style="display:inline-block;width:18px;height:18px;border:0;outline:none;text-decoration:none;vertical-align:middle;margin-${hebrew ? 'left' : 'right'}:8px;" />
                <span style="vertical-align:middle;color:#ffffff;">${escapeHtml(button)}</span>
              </a>
            </td>
          </tr>
        </table>
        ${backup ? `<p style="margin:10px 0 0 0;font-size:13px;line-height:18px;color:#4B5563;">${escapeHtml(backup)}</p>` : ''}
      </td>
    </tr>
  </table>`;
}

function appendWhatsAppContinue(html, language, continueInfo = {}) {
  const body = String(html || '');
  if (!body) return whatsappContinueHtml(language, continueInfo);
  if (body.includes('data-email-whatsapp-continue')) return body;
  return `${body}${whatsappContinueHtml(language, continueInfo)}`;
}

function combineEmailIntakeAndMeeting(intakeReply, meetingReply) {
  const meeting = String(meetingReply || '').trim();
  const intake = String(intakeReply || '').trim();
  if (!meeting) return intake;
  if (!intake || meeting === intake) return meeting;
  const { hasMeetingSlotOffers } = require('./whatsappIntakeActions');
  if (hasMeetingSlotOffers(meeting) || countReplyQuestions(meeting) >= 3) {
    return tidyEmailIntakeReply(meeting);
  }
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

function isHebrewEmailLanguage(language) {
  const value = String(language || '').toLowerCase();
  return value.startsWith('he') || value.includes('hebrew') || value.includes('עבר');
}

function isSimpleEmailService(categoryName) {
  return /(translat|notar|apostille|power of attorney|\bpoa\b|document acquisition|doc\.?\s*acqui|background check|\bfbi\b|תרגום|נוטריון|ייפוי כוח|אפוסטיל)/i.test(
    String(categoryName || ''),
  );
}

function inboundLooksLikeMeetingDetail(text) {
  const value = String(text || '').replace(/\s+/g, ' ').trim();
  if (!value) return false;
  if (value.length > 80) return false;
  return /^(yes|no|ok|okay|sure|online|teams|ramat gan|רמת גן|אונליין|כן|לא)[\s!.]*$/i.test(value)
    || /^\d{1,2}[:.]\d{2}(\s|$)/.test(value)
    || /^(sunday|monday|tuesday|wednesday|thursday|friday|saturday|יום )/i.test(value);
}

function inboundRequestsSimpleService(text, categoryName) {
  if (!isSimpleEmailService(categoryName)) return false;
  return /(translat|notar|apostille|power of attorney|\bpoa\b|document|background check|\bfbi\b|תרגום|נוטריון|ייפוי כוח|אפוסטיל|מסמך)/i.test(
    String(text || ''),
  );
}

function conversationAlreadyOfferedMeeting(messages) {
  return (messages || []).some((row) => {
    if (String(row?.direction || '') !== 'out') return false;
    return /(book a \*?meeting\*?|would you like to book|which \*?city\*?|date and time|ramat gan|לקבוע פגישה|פגישה עם המשרד|תאריך ושעה|רמת גן)/i.test(
      String(row.message || row.text || row.transcript || ''),
    );
  });
}

function inboundHasCaseDetailFacts(text) {
  return /(grandmother|grandfather|grandparent|mother|father|parent|born in|left germany|emigrat|document|certificate|naturali[sz]|jewish|convert|spouse|relative|family|from hebrew|to english|birth certificate|marriage|סבא|סבתא|הורה|תעודה|גיור|משפחה|עברית|אנגלית)/i.test(
    String(text || ''),
  );
}

function inboundHasSomeCaseInformation(inboundText, categoryName) {
  const text = String(inboundText || '');
  if (!text.trim()) return false;
  if (inboundHasCaseDetailFacts(text)) return true;
  if (isSimpleEmailService(categoryName) && inboundRequestsSimpleService(text, categoryName) && inboundHasCaseDetailFacts(text)) {
    return true;
  }
  const leftover = text
    .replace(/\b(hi|hello|hey|dear|thanks|thank you|please|regards|best|שלום|תודה)\b/gi, ' ')
    .replace(/\b(i want|i need|i am interested in|i['’]d like|i would like|looking for|help with|interested in)\b/gi, ' ')
    .replace(/\b(german|germany|austrian|austria|polish|poland|citizenship|passport|aliyah|heritage|ancestry|feasibility|translation|notarized|apostille|lawyer|attorney|office|אזרחות|דרכון|עלייה|תרגום)\b/gi, ' ')
    .replace(/[^\w\u0590-\u05FF\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return leftover.split(/\s+/).filter((word) => word.length > 2).length >= 12;
}

function emailLooksClearEnough({
  output,
  categoryName,
  inboundText,
  categoryConfig,
  categories,
  messages,
} = {}) {
  if (inboundLooksLikeMeetingDetail(inboundText)) return false;
  if (conversationAlreadyOfferedMeeting(messages)) return false;
  if (String(output?.classification?.status || '') !== 'matched') return false;
  if (output?.eligibilityPlausible === false) return false;
  const confidence = output?.classification?.confidence;
  if (confidence != null && confidence !== '' && Number(confidence) < 0.75) return false;
  const categoryId = output?.classification?.categoryId;
  if (isOfficeDeclinedCategory(categoryConfig, categoryId) || partnerReferralRow(categoryConfig, categoryId)) return false;
  if (isSmallWithoutMeetingCategory(categories, categoryId) || isSimpleEmailService(categoryName)) return false;
  return inboundHasSomeCaseInformation(inboundText, categoryName);
}

function countReplyQuestions(text) {
  return (String(text || '').match(/[?؟]/g) || []).length;
}

function fallbackEmailFollowUpQuestions({ inboundText, categoryName, missingInformation, language } = {}) {
  const hebrew = isHebrewEmailLanguage(language);
  const blob = `${categoryName || ''} ${inboundText || ''} ${(missingInformation || []).join(' ')}`;
  if (/(german|germany|גרמנ)/i.test(blob) && /(citizen|heritage|ancestry|passport|אזרחות|דרכון)/i.test(blob)) {
    return hebrew
      ? [
        'מי מבני המשפחה היה אזרח גרמני, ומה הקרבה המשפחתית אליו?',
        'באיזו מדינה נולד אותו קרוב, ומתי עזב את גרמניה אם עזב?',
        'האם יש ברשותכם מסמכים כמו תעודות לידה או נישואין?',
        'האם כבר התחלתם הליך לקבלת האזרחות?',
      ]
      : [
        'Which family member was a German citizen, and what is your relationship to that person?',
        'In which country was that relative born, and when did they leave Germany if they left?',
        'Do you already have documents such as birth or marriage certificates?',
        'Have you or your family already started a citizenship application?',
      ];
  }
  if (/(aliyah|aliya|עלייה|עליה|law of return)/i.test(blob)) {
    return hebrew
      ? [
        'מה הבסיס לבקשה, למשל מוצא יהודי, גיור או קשר משפחתי?',
        'האם כבר התחלתם את התהליך?',
        'האם יש ברשותכם מסמכים תומכים?',
      ]
      : [
        'What is the basis for the application, such as Jewish ancestry, conversion, or a family connection?',
        'Have you already started the process?',
        'Do you have supporting documents?',
      ];
  }
  const fromMissing = (missingInformation || [])
    .map((item) => String(item || '').replace(/[.]+$/, '').trim())
    .filter(Boolean)
    .slice(0, 4)
    .map((item) => (hebrew ? `האם תוכלו לפרט: ${item}?` : `Could you please share ${item.charAt(0).toLowerCase()}${item.slice(1)}?`));
  if (fromMissing.length) return fromMissing;
  return hebrew
    ? [
      'מה בדיוק אתם מבקשים שהמשרד יבדוק?',
      'האם כבר התחלתם טיפול בנושא?',
      'האם יש ברשותכם מסמכים רלוונטיים?',
    ]
    : [
      'What exactly would you like the office to review?',
      'Have you already started any process for this matter?',
      'Do you have any relevant documents?',
    ];
}

function emailMeetingInterestQuestion(language) {
  return isHebrewEmailLanguage(language)
    ? 'אם תרצו, נוכל גם לקבוע *פגישה*. האם תרצו לקבוע פגישה?'
    : 'If you wish, we can also book a *meeting*. Would you like to book a meeting?';
}

function ensureEmailMeetingInterestAsk(reply, language) {
  const text = String(reply || '').trim();
  if (!text) return text;
  if (isGenericEmailMeetingOffer(text)) return text;
  if (/(ramat gan|רמת גן)/i.test(text) && /(online|אונליין|date and time|תאריך ושעה)/i.test(text)) {
    return text;
  }
  return tidyEmailIntakeReply(`${text}\n\n${emailMeetingInterestQuestion(language)}`);
}

function ensureEmailFollowUpQuestions(reply, {
  inboundText,
  categoryName,
  categoryConfig,
  categoryId,
  missingInformation,
  language,
  clearEnough = false,
  phase = 'collecting',
} = {}) {
  const text = String(reply || '').trim();
  if (!text || clearEnough || phase !== 'collecting') return text;
  const existingQuestions = countReplyQuestions(text);
  if (existingQuestions >= 2) return text;
  const configured = (categoryConfig || []).find((row) => Number(row.category_id) === Number(categoryId));
  const configuredQuestions = Array.isArray(configured?.relevant_questions)
    ? configured.relevant_questions.map((item) => String(item || '').trim()).filter(Boolean).slice(0, 4)
    : [];
  const questions = (configuredQuestions.length >= 2
    ? configuredQuestions
    : fallbackEmailFollowUpQuestions({ inboundText, categoryName, missingInformation, language })
  ).slice(0, Math.max(0, 4 - existingQuestions));
  if (!questions.length) return text;
  const hebrew = isHebrewEmailLanguage(language);
  const intro = hebrew ? 'כדי שנוכל להמשיך, אנא השיבו על השאלות הבאות:' : 'To continue, please reply with the following:';
  const block = [intro, ...questions.map((question, index) => `${index + 1}. ${/[?؟]$/.test(question) ? question : `${question}?`}`)].join('\n');
  return `${text}\n\n${block}`;
}

function selectCurrentEmailIntakeMessages(messages, session) {
  if (String(session?.landing_source || '') !== 'test_new_inquiry') return messages || [];
  const sessionStart = session?.created_at ? new Date(session.created_at).getTime() : NaN;
  if (!Number.isFinite(sessionStart)) return messages || [];
  return (messages || []).filter((row) => {
    const sentAt = new Date(row?.sent_at || 0).getTime();
    return Number.isFinite(sentAt) && sentAt >= sessionStart - 60 * 1000;
  });
}

function fallbackEmailNeedPhrase(categoryName, language) {
  const category = String(categoryName || '').trim();
  if (category) {
    return isHebrewEmailLanguage(language)
      ? `סיוע בנושא ${category}`
      : `assistance with ${category}`;
  }
  return isHebrewEmailLanguage(language) ? 'הפנייה ששלחתם' : 'the matter described in your email';
}

function stripNeedSummaryLead(summary, clientName) {
  let text = String(summary || '').replace(/\s+/g, ' ').trim();
  const escapedName = usableClientName(clientName).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const englishSubject = escapedName
    ? `(?:(?:the\\s+)?(?:client|sender|applicant|inquirer)|${escapedName}|[A-Z][A-Za-z'’-]+(?:\\s+[A-Z][A-Za-z'’-]+){0,3})`
    : `(?:(?:the\\s+)?(?:client|sender|applicant|inquirer)|[A-Z][A-Za-z'’-]+(?:\\s+[A-Z][A-Za-z'’-]+){0,3})`;
  text = text.replace(
    new RegExp(`^${englishSubject}\\s+(?:is\\s+)?(?:seeking|seeks|requesting|requests|wanting|wants|needing|needs|asking for|asks for|asked for|would like|inquires about|enquires about)\\s+`, 'i'),
    '',
  );
  text = text.replace(
    /^(?:(?:the\s+)?(?:client|sender|applicant|inquirer))\s+(?:is\s+)?(?:seeking|seeks|requesting|requests|wanting|wants|needing|needs|asking for|asks for|asked for|would like)\s+/i,
    '',
  );
  if (escapedName) {
    text = text.replace(
      new RegExp(`^${escapedName}\\s+(מבקש|מבקשת|צריך|צריכה|מעוניין|מעוניינת)\\s+`, 'u'),
      '',
    );
  }
  return text
    .replace(/^(הלקוח|הלקוחה|הפונה)\s+(מבקש|מבקשת|צריך|צריכה|מעוניין|מעוניינת)\s+/u, '')
    .trim();
}

function needPhraseLooksLikeSentence(summary) {
  return /\b(seeks|seeking|wants|wanting|requests|requesting|needs|needing|would like|is asking)\b/i.test(summary)
    || /(מבקש|מבקשת|מעוניין|מעוניינת)\s/u.test(summary);
}

function clearEmailNeedPhrase(output, categoryName, language, clientName) {
  let summary = stripNeedSummaryLead(
    output?.intake?.summary || output?.intake?.desiredOutcome || '',
    clientName || output?.intake?.clientName,
  );
  summary = summary
    .replace(/\s+and asks how to proceed\.?$/i, '')
    .replace(/\s+והנחיות להמשך\.?$/u, '')
    .replace(/\btheir\b/gi, 'your')
    .replace(/\b(his|her)\b/gi, 'your')
    .replace(/שלו(?=\s|$|[.,])/g, 'שלכם')
    .replace(/שלה(?=\s|$|[.,])/g, 'שלכם')
    .replace(/[.]+$/, '')
    .trim();
  if (summary && !needPhraseLooksLikeSentence(summary)) {
    if (!isHebrewEmailLanguage(language) && /^(a|an|the)\b/i.test(summary)) {
      summary = summary.charAt(0).toLowerCase() + summary.slice(1);
    } else if (
      !isHebrewEmailLanguage(language)
      && !/^(help|assistance|information|review|consultation|legal)\b/i.test(summary)
    ) {
      summary = `a ${summary.charAt(0).toLowerCase()}${summary.slice(1)}`;
    }
    return summary.slice(0, 180);
  }
  return fallbackEmailNeedPhrase(categoryName, language);
}

function clearEmailProcedureSentence(categoryName, language) {
  const name = String(categoryName || '');
  const hebrew = isHebrewEmailLanguage(language);
  if (/(translat|תרגום)/i.test(name)) {
    return hebrew
      ? 'המשרד יכול לבדוק את המסמכים ולהסביר את הליך *התרגום הנוטריוני* ואת השלבים הבאים.'
      : 'The office can review the documents and explain the *notarized translation* procedure and the usual next steps.';
  }
  if (/(notar|נוטריון|apostille|אפוסטיל)/i.test(name)) {
    return hebrew
      ? 'המשרד יכול לבדוק את המסמכים ולהסביר את הליך האישור והשלבים הבאים.'
      : 'The office can review the documents and explain the certification procedure and the usual next steps.';
  }
  if (/(power of attorney|\bpoa\b|ייפוי כוח)/i.test(name)) {
    return hebrew
      ? 'המשרד יכול להסביר את הליך *ייפוי הכוח* ואת המסמכים הנדרשים בדרך כלל.'
      : 'The office can explain the *power of attorney* procedure and the documents usually required.';
  }
  if (/(document acquisition|doc\.?\s*acqui|background check|\bfbi\b|מסמך)/i.test(name)) {
    return hebrew
      ? 'המשרד יכול להסביר כיצד מתבצע הטיפול במסמכים ומה נדרש בדרך כלל.'
      : 'The office can explain how the document work is handled and what is usually required.';
  }
  return hebrew
    ? 'המשרד יכול לבדוק את הפנייה ולהסביר את ההליך המקובל בתיק מסוג זה.'
    : 'The office can review the matter and explain the usual procedure for this type of case.';
}

function usableClientName(value) {
  const name = String(value || '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/["']/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!name || name.includes('@') || name.length < 2 || name.length > 60) return '';
  if (/^(client|unknown|user|sender|test|email lead|intake assistant)$/i.test(name)) return '';
  if (!/[A-Za-z\u0590-\u05FF]/.test(name)) return '';
  return name;
}

function looksLikePersonName(value) {
  const name = usableClientName(value);
  if (!name) return '';
  const parts = name.split(' ').filter(Boolean);
  if (!parts.length || parts.length > 4) return '';
  if (parts.some((part) => /^(interested|writing|looking|asking|contacting|need|needs)$/i.test(part))) return '';
  return name;
}

function extractNameFromEmailBody(text) {
  const source = String(text || '');
  const labeled = source.match(/(?:my name is|this is|i am|i'm)\s+([A-Za-z\u0590-\u05FF'’-]+(?:\s+[A-Za-z\u0590-\u05FF'’-]+){0,3})/i);
  if (labeled && labeled[1].split(/\s+/).every((part) => /^[A-Z\u0590-\u05FF]/.test(part))) {
    return looksLikePersonName(labeled[1]);
  }
  const hebrew = source.match(/(?:שמי|קוראים לי)\s+([^\n,]{2,40})/);
  if (hebrew) return looksLikePersonName(hebrew[1]);
  const lines = source.split(/\n+/).map((line) => line.trim()).filter(Boolean);
  const last = lines[lines.length - 1] || '';
  if (/^(thanks|thank you|best|regards|sincerely|בברכה|תודה)[,!.]?$/i.test(lines[lines.length - 2] || '')) {
    return looksLikePersonName(last);
  }
  return '';
}

function accountNameFromEmail(senderName, senderEmail) {
  const name = usableClientName(senderName);
  const email = String(senderEmail || '').trim().toLowerCase();
  if (!name) return '';
  if (email && name.toLowerCase() === email) return '';
  if (email && name.toLowerCase() === email.split('@')[0]) return '';
  return name;
}

function resolveEmailClientName({
  senderName,
  senderEmail,
  inboundText,
  modelName,
  sessionName,
} = {}) {
  return accountNameFromEmail(senderName, senderEmail)
    || extractNameFromEmailBody(inboundText)
    || looksLikePersonName(modelName)
    || looksLikePersonName(sessionName)
    || '';
}

function emailClientGreeting(name, language) {
  const hebrew = isHebrewEmailLanguage(language);
  const safeName = usableClientName(name);
  if (hebrew) return safeName ? `שלום ${safeName},` : 'שלום,';
  return safeName ? `Dear ${safeName},` : 'Hello,';
}

function isEmailGreetingParagraph(paragraph) {
  const text = String(paragraph || '').trim();
  if (!text || text.includes('\n')) return false;
  return /^(dear\b.+|hello\b.*|hi\b.*|thank you for your email\.?)$/i.test(text)
    || /^שלום(?:$|[\s,،.!])/.test(text);
}

function stripLeadingEmailGreetings(reply) {
  let paragraphs = String(reply || '')
    .split(/\n\s*\n/)
    .map((paragraph) => paragraph.trim())
    .filter(Boolean);
  while (paragraphs.length) {
    const first = paragraphs[0];
    if (isEmailGreetingParagraph(first)) {
      paragraphs = paragraphs.slice(1);
      continue;
    }
    const lines = first.split('\n').map((line) => line.trim()).filter(Boolean);
    if (lines.length > 1 && isEmailGreetingParagraph(lines[0])) {
      paragraphs = [lines.slice(1).join('\n'), ...paragraphs.slice(1)].filter(Boolean);
      continue;
    }
    break;
  }
  return paragraphs;
}

function ensureEmailClientGreeting(reply, {
  language,
  alreadyIntroduced = false,
  senderName,
  senderEmail,
  inboundText,
  modelName,
  sessionName,
} = {}) {
  if (alreadyIntroduced) return String(reply || '').trim();
  const name = resolveEmailClientName({ senderName, senderEmail, inboundText, modelName, sessionName });
  const greeting = emailClientGreeting(name, language);
  const paragraphs = stripLeadingEmailGreetings(reply);
  const intro = isHebrewEmailLanguage(language)
    ? 'אני העוזר הווירטואלי של המשרד.'
    : 'I am the firm’s virtual intake assistant.';
  const hasIntro = paragraphs.some((paragraph) => /virtual intake assistant|העוזר הווירטואלי/i.test(paragraph));
  return [greeting, hasIntro ? '' : intro, ...paragraphs].filter(Boolean).join('\n\n');
}

function shapeClearEmailIntakeReply({
  output,
  language,
  alreadyIntroduced = false,
  categoryName,
  clientName,
} = {}) {
  const hebrew = isHebrewEmailLanguage(language);
  const need = clearEmailNeedPhrase(output, categoryName, language, clientName);
  const procedure = clearEmailProcedureSentence(categoryName, language);
  const explain = hebrew ? 'אוכל להרחיב אם תרצו.' : 'I can explain more if you wish.';
  const acknowledgement = hebrew
    ? `אני מבין שאתם זקוקים ל${need.startsWith('סיוע') || need.startsWith('הפנייה') ? need : `*${need}*`}.`
    : `I understand that you need ${need}.`;
  const intro = alreadyIntroduced
    ? ''
    : `${emailClientGreeting(clientName, language)}\n\n${hebrew ? 'אני העוזר הווירטואלי של המשרד.' : 'I am the firm’s virtual intake assistant.'}`;
  const body = [intro, acknowledgement, `${procedure} ${explain}`].filter(Boolean).join('\n\n');
  return ensureEmailMeetingLocationOffer(body, language, { askDateTime: true });
}

const EMAIL_REPLY_FORMAT_RULES = `Email presentation
- Write a professional law-office email with a clear structure and real line breaks.
- Use this order: a short greeting only on the first reply, a brief acknowledgement of what the client wrote, then the questions and any meeting next step.
- Keep the email calm and formal. Do not bold ordinary words such as meeting or city. Bold only the details the client must notice, such as Ramat Gan, date and time, or mostly free.
- Put meeting questions in one short block. Ask Ramat Gan or online in one sentence, then ask for the date and time.
- On the first reply, greet the client by name when the email account has a display name, the same name shown on the Email Leads contact panel. A name written in the message may also be used. Do not invent a name from an email address. If no name is available, use Hello or שלום.
- Separate the greeting, the acknowledgement, the questions, and the meeting step with a blank line.
- Email must not become a long back-and-forth. If the category is not yet matched, ask the useful remaining intake questions together, usually 3 or 4, and never more than the remaining question allowance.
- Do not ask one intake question and wait for the next email if other useful questions can already be asked.
- Do not save obvious follow-up questions for a later email.
- If the matched category belongs to the parent Small without meeting, including translation, notarization, apostille, power of attorney, document acquisition, or a background check, the category is already clear. Set enoughInformation true, do not ask follow-up questions, and do not offer or book a meeting. The system creates the lead immediately and forwards that email to the colleague who handles these cases. A request such as "I need a translation" is this path, never a meeting and never an intake questionnaire.
- If a partner-referral category is matched, send the partner referral. Do not ask intake questions and do not book a meeting.
- If the office does not work this category, send the standard decline. Do not ask intake questions and do not book a meeting.
- If the email has a request and already gives some case information, set enoughInformation true and eligibilityPlausible true unless the story is far-fetched. Do not ask follow-up intake questions. Write a short formal email that acknowledges the need, mentions the usual procedure, and focuses on booking a meeting: Ramat Gan or online, then the date and time.
- If the email only asks to get something and gives no case information, such as "I want German citizenship by heritage", set enoughInformation false. Ask the useful remaining follow-up questions together, then also ask below whether they would like to book a meeting.
- Some information means a real case detail, such as which relative, where they were born, or a document they have. Naming the citizenship or passport service alone is not enough. Do not use this rule for Small without meeting categories such as translation.
- When enoughInformation is true, do not start with intake questions.
- Keep intake.summary as a short noun phrase of the request, such as "an initial consultation and a review of the Aliyah paperwork". Do not start the summary with the client's name or with "the client seeks".
- Keep that clear-case email short. Do not add a questionnaire, a long case analysis, or legal advice.
- Put each question on its own line. Number the questions when you ask more than one.
- Mark important words and the matter in bold with single asterisks, for example *German citizenship*, *meeting*, *city*, or *date and time*. Do not bold a whole sentence.
- Do not use markdown headings, HTML, slang, emoji, or exclamation marks.
- Introduce yourself only once per sender, in the first reply. Later replies must not greet again or repeat who you are.
- While collecting, do not keep saying that the legal team will review the matter.
- You do not need every fact before moving forward. If the request already includes some case information, skip remaining intake questions and book the meeting in this email.
- If the client asks to book a meeting, asks for availability, or asks for a consultation, answer that request in this email. Ask whether they prefer the *Ramat Gan* office or online, and include real open times for tomorrow and the next working day when the system listed them. Ask the client to pick one of those times. Do not invent a meeting date or time, and never say a meeting is booked unless the system created it. Do not ignore a booking request and do not continue only with more intake questions. A fee question does not cancel that meeting request.
- If the client offers to share documents, acknowledge that offer and tell them they may send the documents to this email. If attachments are already included, read them and thank the client for sending them.
- Client messages may include attachment readings. Treat that material as part of the client email. Do not say you cannot open attachments. Do not give legal advice about a document.
- Never tell the client that their email was cut off, truncated, unreadable, incomplete, or that you could not read the full message. Work from the text you have. If a needed detail is missing, ask for that detail in a normal intake question. Do not mention a technical problem.
- If the request already includes some case information and this office handles the category, start the meeting in this email. Ask whether they prefer the meeting at the *Ramat Gan* office or online, and ask for the *date and time*. If they only asked for a service with no details, ask the intake questions first, then ask whether they want a meeting. After they choose, continue with the next missing meeting detail.
- Put those meeting questions together. Write "I remain available if you have any questions in the meantime." only once, as the last line of the email.
- If the story is far-fetched or does not fit the category, do not offer or book a meeting.
- After 2 collecting emails, stop asking new intake questions. If a meeting is already in progress, continue only the meeting step. Otherwise say once that you are moving the inquiry to the team and that they will get back to the client.
- After the handover, answer the client's questions, reply politely if they write without a question, stay available, and do not ask a new intake question.
- Do not invite the client to WhatsApp and do not include a phone number or WhatsApp link. The system adds that invitation at the bottom of every email.
- If the email is spam, a newsletter, a sales pitch, an automated notice, or has no request related to this office's legal services, set classification.status to unrelated, set shouldReply to false, and leave reply empty.
- If the email refers to an existing lead, file, or case, or asks for an update, status, callback, or progress on a matter the office is already handling, this is not a new inquiry. Set classification.status to unrelated, set shouldReply to false, and leave reply empty. Do this even when the email is not linked to a lead in the system. Do not start intake questions, do not offer a meeting, and do not open a new lead.
- Reply only when the sender is asking about a new legal matter this office handles, a partner-referral category, or a follow-up to an intake conversation already started.
- Stay on the current inquiry and continue from the latest client answer.`;

module.exports = {
  escapeHtml,
  formatIntakeEmailReply,
  combineEmailIntakeAndMeeting,
  tidyEmailIntakeReply,
  polishEmailIntakeReply,
  stripCutoffExcuseSentences,
  applyEmailKeywordBold,
  ensureEmailMeetingPlaceAndTime,
  ensureEmailMeetingLocationOffer,
  replySubject,
  replyLanguage,
  isSimpleEmailService,
  emailLooksClearEnough,
  ensureEmailFollowUpQuestions,
  ensureEmailMeetingInterestAsk,
  inboundLooksLikeMeetingDetail,
  selectCurrentEmailIntakeMessages,
  shapeClearEmailIntakeReply,
  resolveEmailClientName,
  ensureEmailClientGreeting,
  whatsappContinueHtml,
  appendWhatsAppContinue,
  EMAIL_REPLY_FORMAT_RULES,
  OFFICE_WHATSAPP_DISPLAY,
  OFFICE_WHATSAPP_LINK,
  OFFICE_WHATSAPP_GREEN,
  OFFICE_WHATSAPP_ICON,
};
