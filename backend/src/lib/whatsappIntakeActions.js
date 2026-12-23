const { DateTime } = require('luxon');
const { isOfficeDeclinedCategory, partnerReferralConfig } = require('./whatsappIntakePartnerReferral');

const ELIGIBILITY_MIN_CONFIDENCE = 0.75;

function handoverAlreadySaid(session, output) {
  if (String(session?.lifecycle || '') === 'ready_for_review') return true;
  if (String(output?.intakeStatus || '') === 'ready_for_review') return true;
  const reply = String(output?.reply || '');
  return /(legal team|move this inquiry|moving (this|the) inquiry|הצוות המשפטי|אעביר.{0,40}(פנייה|פניה|לצוות))/i.test(reply);
}

function intakeFactsText({ session, output, messages }) {
  const facts = [
    ...(Array.isArray(session?.confirmed_facts) ? session.confirmed_facts : []),
    ...(Array.isArray(output?.intake?.confirmedFacts) ? output.intake.confirmedFacts : []),
  ].map((fact) => fact?.text || fact).filter(Boolean);
  const inbound = (messages || [])
    .filter((row) => String(row?.direction || '') === 'in')
    .map((row) => row.transcript || row.message || row.text || row.caption || '');
  return [
    session?.inquiry_summary,
    session?.desired_outcome,
    output?.intake?.summary,
    output?.intake?.desiredOutcome,
    ...facts,
    ...inbound,
  ].filter(Boolean).join('\n');
}

function categoryLooksLikeAliyahOrCitizenship(categoryName) {
  return /(aliyah|aliya|citizenship|immigra|law of return|עלייה|עליה|אזרחות)/i.test(String(categoryName || ''));
}

function factsShowQualifyingAliyahBasis(text) {
  return /(jewish|jew\b|judaism|convert|conversion|spouse|wife|husband|married to|parent|mother|father|grandparent|grandmother|grandfather|law of return|israeli citizen|born in israel|\boleh\b|גיור|יהודי|יהודיה|בן זוג|בת זוג|הורה|סבא|סבתא)/i.test(String(text || ''));
}

function factsLookFarFetched({ session, output, messages, categoryName }) {
  if (output?.eligibilityPlausible === false) return true;
  const text = intakeFactsText({ session, output, messages });
  if (!categoryLooksLikeAliyahOrCitizenship(categoryName || session?.category_name)) return false;
  if (factsShowQualifyingAliyahBasis(text)) return false;
  return /(live in israel|move to israel|aliyah|aliya|citizenship|just want to live|רוצה לגור|לעלות לישראל|אזרחות)/i.test(text);
}

function categoryLooksEligible({ session, output, categoryConfig, messages, categoryName }) {
  const categoryId = session?.category_override_id || output?.classification?.categoryId || session?.category_id;
  if (!categoryId) return false;
  if (isOfficeDeclinedCategory(categoryConfig, categoryId)) return false;
  if (partnerReferralConfig(categoryConfig, categoryId)) return false;
  const status = String(output?.classification?.status || session?.classification_status || '');
  if (status !== 'matched') return false;
  const confidence = output?.classification?.confidence ?? session?.confidence;
  if (confidence != null && confidence !== '' && Number(confidence) < ELIGIBILITY_MIN_CONFIDENCE) return false;
  if (output?.eligibilityPlausible !== true) return false;
  if (factsLookFarFetched({ session, output, messages, categoryName })) return false;
  return true;
}

function shouldCreateIntakeLead({ session, output, categoryConfig, handedOver, messages, categoryName }) {
  if (session?.intake_created_lead_id) return false;
  if (!handedOver) return false;
  return categoryLooksEligible({ session, output, categoryConfig, messages, categoryName });
}

function shouldOfferIntakeMeeting({ session, output, categoryConfig, handedOver, messages, categoryName }) {
  if (!handedOver) return false;
  if (session?.intake_meeting_id) return false;
  if (session?.meeting_offer_asked_at) return false;
  return categoryLooksEligible({ session, output, categoryConfig, messages, categoryName });
}

function isHebrewLanguage(language) {
  const value = String(language || '').toLowerCase();
  return value.startsWith('he') || value === 'iw' || value.includes('hebrew') || value.includes('עברית');
}

function clientAskedToBookMeeting(text) {
  return /(book|schedule|appointment|לקבוע|לתאם|want (to )?(a |the )?meeting|רוצה.{0,16}פגישה)/i.test(String(text || ''));
}

function clientAskedMeetingCost(text, session) {
  const value = String(text || '');
  const asksCost = /\b(free|paid|cost|price|fee|charge|payment|how much)\b|חינם|בחינם|בתשלום|עלות|מחיר|כמה עולה|תשלום/i.test(value);
  if (!asksCost) return false;
  if (/(meeting|appointment|פגישה|consultation|ייעוץ)/i.test(value)) return true;
  return Boolean(session?.meeting_offer_asked_at || session?.intake_meeting_id);
}

function clientAskedForMeeting(text) {
  const value = String(text || '');
  if (clientAskedMeetingCost(value) && !clientAskedToBookMeeting(value)) return false;
  return /(meeting|appointment|schedule|book|פגישה|לקבוע|לתאם)/i.test(value);
}

function meetingOfferText(language) {
  if (isHebrewLanguage(language)) {
    return 'בינתיים, האם תרצו לקבוע *פגישה* עם המשרד כדי לדון בתיק?';
  }
  return 'In the meantime, would you like to book a *meeting* with the office to discuss the case?';
}

function farFetchedMeetingReply(language) {
  if (isHebrewLanguage(language)) {
    return 'תודה. בשלב זה אין לי מספיק בסיס מקצועי כדי לקבוע פגישה או לפתוח תיק. אם יש פנייה משפטית אחרת, אשמח לבדוק אותה.';
  }
  return 'Thank you. At this stage I do not have a sufficient professional basis to book a meeting or open a file. If you have another legal inquiry, I will be glad to review it.';
}

function formatMeetingDate(date, language) {
  const parsed = DateTime.fromISO(String(date || ''), { zone: 'utc' });
  if (!parsed.isValid) return String(date || '');
  if (isHebrewLanguage(language)) {
    return parsed.setLocale('he').toFormat('cccc, d בMMMM yyyy');
  }
  return parsed.setLocale('en').toFormat('cccc, d LLLL yyyy');
}

function meetingPlaceLabel(location, language) {
  const value = String(location || '');
  if (/ramat gan/i.test(value)) {
    return isHebrewLanguage(language) ? 'משרד רמת גן' : 'Ramat Gan office';
  }
  return isHebrewLanguage(language) ? 'Microsoft Teams' : 'Microsoft Teams';
}

function meetingBookedReply(language, { date, time, location }) {
  const dateLabel = formatMeetingDate(date, language);
  const timeLabel = String(time || '').slice(0, 5);
  const place = meetingPlaceLabel(location, language);
  if (isHebrewLanguage(language)) {
    return [
      'הפגישה נקבעה.',
      `*תאריך:* ${dateLabel}`,
      `*שעה:* ${timeLabel}`,
      `*מיקום:* ${place}`,
      'אם יש לכם שאלות נוספות, אני כאן.',
    ].join('\n');
  }
  return [
    'The meeting is booked.',
    `*Date:* ${dateLabel}`,
    `*Time:* ${timeLabel}`,
    `*Place:* ${place}`,
    'If you have any other questions, I am here.',
  ].join('\n');
}

function stripModelBookingConfirm(reply) {
  return String(reply || '')
    .split(/\n\s*\n/)
    .map((paragraph) => paragraph.trim())
    .filter((paragraph) => paragraph && !/(meeting is booked|הפגישה נקבעה)/i.test(paragraph))
    .join('\n\n')
    .trim();
}

function meetingCostReply(language) {
  if (isHebrewLanguage(language)) {
    return 'הפגישה *לרוב ללא עלות*. המשרד ייצור איתכם קשר לפני הפגישה ויעדכן אתכם.';
  }
  return 'The meeting is *mostly free*. The office will contact you before the meeting and let you know.';
}

function looksLikeMeetingCostAnswer(text) {
  const value = String(text || '');
  return /(mostly free|usually free|לרוב ללא עלות)/i.test(value)
    && /(before the meeting|לפני הפגישה)/i.test(value);
}

function ensureMeetingCostAnswer(reply, language) {
  const text = String(reply || '').trim();
  if (looksLikeMeetingCostAnswer(text)) return text;
  return [text, meetingCostReply(language)].filter(Boolean).join('\n\n');
}

function ensureMeetingOffer(reply, language) {
  const text = String(reply || '').trim();
  if (/(meeting|פגישה)/i.test(text)) return text;
  return [text, meetingOfferText(language)].filter(Boolean).join('\n\n');
}

function meetingCountryQuestion(language) {
  return meetingPlaceQuestion(language);
}

function meetingPlaceQuestion(language) {
  if (isHebrewLanguage(language)) {
    return 'באיזו *עיר ומדינה* אתם נמצאים כעת, כדי שנוכל לקבוע את הפגישה בשעה המקומית הנכונה?';
  }
  return 'Which *city and country* are you currently in, so we can book the meeting at the correct local time?';
}

function meetingCityQuestion(language, countryIso) {
  const iso = String(countryIso || '').toUpperCase();
  if (isHebrewLanguage(language)) {
    if (iso === 'US') return 'באיזו *עיר או מדינה* בארצות הברית אתם נמצאים?';
    return 'באיזו *עיר* אתם נמצאים?';
  }
  if (iso === 'US') return 'Which *city or state* in the United States are you in?';
  return 'Which *city* are you currently in?';
}

function meetingUnavailableReply(language, { date, time, offers }) {
  const offerText = (offers || []).filter(Boolean).join(', ');
  if (isHebrewLanguage(language)) {
    return [
      `השעה *${time}* בתאריך *${date}* אינה פנויה לפי זמינות המשרד.`,
      offerText ? `השעות הפנויות כוללות: ${offerText}.` : null,
      'אנא שלחו תאריך ושעה אחרים.',
    ].filter(Boolean).join('\n\n');
  }
  return [
    `*${time}* on *${date}* is not available according to office availability.`,
    offerText ? `Available times include ${offerText}.` : null,
    'Please share another preferred date and time.',
  ].filter(Boolean).join('\n\n');
}

function meetingDateTimeQuestion(language) {
  if (isHebrewLanguage(language)) {
    return 'איזה *תאריך ושעה* יתאימו לכם לפגישה?';
  }
  return 'What *date and time* would work best for the meeting?';
}

function meetingLocationQuestion(language) {
  if (isHebrewLanguage(language)) {
    return 'האם תרצו פגישה במשרד ב*רמת גן*, או ב*Teams*?';
  }
  return 'Would you prefer the meeting at our office in *Ramat Gan*, or on *Teams*?';
}

function asksMeetingLocation(text) {
  return /(ramat gan|רמת גן).{0,40}(teams|טימס)|(teams|טימס).{0,40}(ramat gan|רמת גן)/i.test(String(text || ''));
}

function parseMeetingLocationChoice(text, { allowOfficeAlias = false } = {}) {
  const value = String(text || '');
  const teams = /(teams|microsoft teams|online|video|טימס|אונליין)/i.test(value);
  const office = allowOfficeAlias
    ? /(ramat gan|רמת גן|\boffice\b|משרד)/i.test(value)
    : /(ramat gan|רמת גן)/i.test(value);
  if (teams && !office) return 'Teams';
  if (office && !teams) return 'Ramat Gan Office';
  return null;
}

function ensureMeetingLocationQuestion(reply, language) {
  const text = stripTimezoneAsk(reply);
  if (asksMeetingLocation(text)) return text;
  return [stripPlaceAsk(text), meetingLocationQuestion(language)].filter(Boolean).join('\n\n');
}

function asksMeetingCountry(text) {
  return asksMeetingPlace(text);
}

function asksMeetingPlace(text) {
  return /(which country|where are you from|city and country|city or state|which city|מאיזו מדינה|מאיפה אתם|מאיפה אתה|מאיפה את|עיר ומדינה|עיר או מדינה|באיזו עיר)/i.test(String(text || ''));
}

function asksMeetingCity(text) {
  return /(city or state|which city|עיר או מדינה|באיזו עיר)/i.test(String(text || ''));
}

function asksTimezone(text) {
  return /(time\s*zone|timezone|אזור זמן)/i.test(String(text || ''));
}

function stripTimezoneAsk(reply) {
  const paragraphs = String(reply || '')
    .split(/\n\s*\n/)
    .map((paragraph) => paragraph.trim())
    .filter(Boolean)
    .map((paragraph) => paragraph
      .replace(/\s*(please include your time zone\.?|include your time zone\.?|what is your time zone\??|נא לציין את אזור הזמן\.?)/ig, '')
      .replace(/\s{2,}/g, ' ')
      .trim())
    .filter((paragraph) => paragraph && !asksTimezone(paragraph));
  return paragraphs.join('\n\n').trim();
}

function stripPlaceAsk(reply) {
  return String(reply || '')
    .split(/\n\s*\n/)
    .map((paragraph) => paragraph.trim())
    .filter((paragraph) => paragraph && !asksMeetingPlace(paragraph) && !/(date and time|תאריך ושעה)/i.test(paragraph))
    .join('\n\n')
    .trim();
}

function ensureMeetingCountryQuestion(reply, language) {
  return ensureMeetingPlaceQuestion(reply, language);
}

function ensureMeetingPlaceQuestion(reply, language) {
  const text = stripTimezoneAsk(reply);
  if (/(city and country|עיר ומדינה)/i.test(text)) return text;
  return [stripPlaceAsk(text), meetingPlaceQuestion(language)].filter(Boolean).join('\n\n');
}

function ensureMeetingCityQuestion(reply, language, countryIso) {
  const text = stripTimezoneAsk(reply);
  if (asksMeetingCity(text)) return text;
  return [stripPlaceAsk(text), meetingCityQuestion(language, countryIso)].filter(Boolean).join('\n\n');
}

function ensureMeetingDateTimeQuestion(reply, language) {
  const text = stripTimezoneAsk(reply);
  const cleaned = stripPlaceAsk(text);
  if (/(date and time|תאריך ושעה)/i.test(cleaned)) return cleaned;
  return [cleaned, meetingDateTimeQuestion(language)].filter(Boolean).join('\n\n');
}

function parseMeetingRequest(output, inboundText) {
  const meeting = output?.meeting && typeof output.meeting === 'object' ? output.meeting : {};
  const date = String(meeting.date || '').trim();
  const time = String(meeting.time || '').trim();
  const requested = meeting.requested === true
    || meeting.book === true
    || (Boolean(date) && Boolean(time))
    || clientAskedForMeeting(inboundText);
  return {
    requested,
    confirmed: Boolean(date) && Boolean(time) && (meeting.confirmed === true || meeting.book === true || meeting.requested === true),
    date: /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : null,
    time: /^\d{1,2}:\d{2}$/.test(time) ? time.padStart(5, '0') : null,
    timezone: null,
    country: meeting.country || meeting.clientCountry || null,
    city: meeting.city || meeting.clientCity || null,
    location: parseMeetingLocationChoice(meeting.location || meeting.meeting_location || meeting.place) || null,
  };
}

module.exports = {
  ELIGIBILITY_MIN_CONFIDENCE,
  handoverAlreadySaid,
  categoryLooksEligible,
  factsLookFarFetched,
  shouldCreateIntakeLead,
  shouldOfferIntakeMeeting,
  clientAskedForMeeting,
  clientAskedMeetingCost,
  clientAskedToBookMeeting,
  meetingOfferText,
  farFetchedMeetingReply,
  meetingBookedReply,
  meetingUnavailableReply,
  stripModelBookingConfirm,
  meetingCostReply,
  ensureMeetingCostAnswer,
  ensureMeetingOffer,
  meetingCountryQuestion,
  meetingPlaceQuestion,
  meetingCityQuestion,
  meetingDateTimeQuestion,
  meetingLocationQuestion,
  asksMeetingLocation,
  asksMeetingPlace,
  asksMeetingCity,
  parseMeetingLocationChoice,
  ensureMeetingLocationQuestion,
  asksTimezone,
  stripTimezoneAsk,
  ensureMeetingCountryQuestion,
  ensureMeetingPlaceQuestion,
  ensureMeetingCityQuestion,
  ensureMeetingDateTimeQuestion,
  parseMeetingRequest,
};
