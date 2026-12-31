const { DateTime } = require('luxon');
const { isOfficeDeclinedCategory, partnerReferralConfig } = require('./whatsappIntakePartnerReferral');
const {
  BUSINESS_TZ,
  jerusalemToClientLocal,
  formatTimezonePlaceName,
} = require('./bookingTimezone');
const { looksLikeMeetingCostMention, stripMeetingCostMention } = require('./whatsappIntakeFormat');
const { clientAgreedToMeetingProposal } = require('./whatsappIntakeMeetingTime');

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

function intakeStillCollecting({ session, output } = {}) {
  if (handoverAlreadySaid(session, output)) return false;
  if (String(session?.lifecycle || '') === 'ready_for_review') return false;
  if (String(output?.intakeStatus || '') === 'ready_for_review') return false;
  return true;
}

function factsLookFarFetched({ session, output, messages, categoryName, channel } = {}) {
  const text = intakeFactsText({ session, output, messages });
  const aliyahWithoutBasis = channel !== 'email'
    && categoryLooksLikeAliyahOrCitizenship(categoryName || session?.category_name)
    && !factsShowQualifyingAliyahBasis(text)
    && /(live in israel|move to israel|aliyah|aliya|citizenship|just want to live|רוצה לגור|לעלות לישראל|אזרחות)/i.test(text);
  if (aliyahWithoutBasis) return true;
  if (output?.eligibilityPlausible !== false) return false;
  // Incomplete intake is not a far-fetched story. Keep collecting and ask the next question.
  if (intakeStillCollecting({ session, output })) return false;
  return true;
}

function categoryLooksEligible({ session, output, categoryConfig, messages, categoryName, channel } = {}) {
  const categoryId = session?.category_override_id || output?.classification?.categoryId || session?.category_id;
  if (!categoryId) return false;
  if (isOfficeDeclinedCategory(categoryConfig, categoryId)) return false;
  if (partnerReferralConfig(categoryConfig, categoryId)) return false;
  const status = String(output?.classification?.status || session?.classification_status || '');
  if (status !== 'matched') return false;
  const confidence = output?.classification?.confidence ?? session?.confidence;
  if (confidence != null && confidence !== '' && Number(confidence) < ELIGIBILITY_MIN_CONFIDENCE) return false;
  if (output?.eligibilityPlausible !== true) return false;
  if (factsLookFarFetched({ session, output, messages, categoryName, channel })) return false;
  return true;
}

function shouldCreateIntakeLead({
  session,
  output,
  categoryConfig,
  handedOver,
  messages,
  categoryName,
  allowBeforeHandover = false,
  channel,
}) {
  if (session?.intake_created_lead_id) return false;
  if (!handedOver && !allowBeforeHandover) return false;
  return categoryLooksEligible({ session, output, categoryConfig, messages, categoryName, channel });
}

function shouldOfferIntakeMeeting({
  session,
  output,
  categoryConfig,
  handedOver,
  messages,
  categoryName,
  allowBeforeHandover = false,
  channel,
}) {
  if (!handedOver && !allowBeforeHandover) return false;
  if (session?.intake_meeting_id) return false;
  if (session?.meeting_offer_asked_at) return false;
  return categoryLooksEligible({ session, output, categoryConfig, messages, categoryName, channel });
}

function isHebrewLanguage(language) {
  const value = String(language || '').toLowerCase();
  return value.startsWith('he') || value === 'iw' || value.includes('hebrew') || value.includes('עברית');
}

function clientAskedToBookMeeting(text) {
  return /(book|schedule|appointment|לקבוע|לתאם|want (to )?(a |the )?meeting|רוצה.{0,16}פגישה|встреч|записаться|зустріч|موعد| rendez-vous|rendez-vous|cita|reunión|termin|reunião)/i.test(String(text || ''));
}

function clientAskedToCancelMeeting(text) {
  const value = String(text || '');
  if (!/(meeting|appointment|consultation|פגישה|ייעוץ|פגישת|встреч|зустріч|موعد|cita|termin)/i.test(value)) return false;
  return /(cancel|cancellation|call off|rescind|בטל|ביטול|לבטל|לביטול|מבקש(ת|ים)?\s+ל?בטל|לא\s+רוצה.{0,24}פגישה|לא\s+צריך.{0,24}פגישה|no longer need.{0,24}meeting|don'?t need.{0,24}meeting)/i.test(value);
}

function meetingCancelAckReply(language) {
  if (isHebrewLanguage(language)) {
    return 'הבנתי. הצוות יטפל בביטול הפגישה ויחזור אליכם במידת הצורך.';
  }
  return 'Understood. Our team will take care of cancelling the meeting and will be in touch if needed.';
}

function clientAskedForConsultation(text) {
  return /(initial consultation|consultation|your availability|availability for|ייעוץ|פגישת ייעוץ)/i.test(String(text || ''));
}

function clientAskedMeetingCost(text, session) {
  const value = String(text || '');
  const asksCost = /\b(free|paid|cost|price|fee|charge|payment|how much|money|expensive)\b|חינם|בחינם|בתשלום|עלות|מחיר|כמה עולה|תשלום|כסף|(יעלה|תעלה|עולה)\s+לי/i.test(value);
  if (!asksCost) return false;
  if (/(meeting|appointment|פגישה|consultation|ייעוץ|встреч|зустріч|موعد|rendez-vous|cita|termin|reunião)/i.test(value)) return true;
  return Boolean(session?.meeting_offer_asked_at || session?.intake_meeting_id);
}

function clientAskedForMeeting(text) {
  const value = String(text || '');
  if (clientAskedToCancelMeeting(value)) return false;
  if (clientAskedToBookMeeting(value) || clientAskedForConsultation(value)) return true;
  if (clientAskedMeetingCost(value)) return false;
  return /(meeting|appointment|schedule|book|פגישה|לקבוע|לתאם|встреч|зустріч|موعد|rendez-vous|cita|termin|reunião)/i.test(value);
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
  const weekday = parsed.setLocale(isHebrewLanguage(language) ? 'he' : 'en').toFormat('cccc');
  return `${weekday}, ${parsed.toFormat('dd/MM/yyyy')}`;
}

function formatMeetingTimePair({ date, time, timezone, language }) {
  const israelTime = String(time || '').slice(0, 5);
  const israelDate = formatMeetingDate(date, language);
  const zone = String(timezone || '').trim();
  if (!zone || zone === BUSINESS_TZ) {
    return {
      dateLabel: israelDate,
      timeLabel: israelTime,
    };
  }
  const local = jerusalemToClientLocal(date, israelTime, zone);
  if (!local) {
    return {
      dateLabel: israelDate,
      timeLabel: israelTime,
    };
  }
  const place = formatTimezonePlaceName(zone);
  const localDate = formatMeetingDate(local.date, language);
  const israelSuffix = isHebrewLanguage(language) ? 'שעון ישראל' : 'Israel time';
  const localSuffix = isHebrewLanguage(language) ? `שעון ${place}` : `${place} time`;
  return {
    dateLabel: localDate === israelDate ? localDate : `${localDate} / ${israelDate}`,
    timeLabel: `${local.time} ${localSuffix} / ${israelTime} ${israelSuffix}`,
  };
}

const MAX_MEETING_SLOT_OFFERS = 5;

function limitMeetingSlotOffers(offers, maxSlots = MAX_MEETING_SLOT_OFFERS) {
  const limited = [];
  let used = 0;
  for (const offer of offers || []) {
    if (used >= maxSlots) break;
    const times = (offer?.times || [])
      .map((time) => String(time || '').trim().slice(0, 5))
      .filter(Boolean);
    if (!times.length) continue;
    const take = times.slice(0, maxSlots - used);
    limited.push({
      date: offer.date,
      times: take,
      timezone: offer.timezone || null,
    });
    used += take.length;
  }
  return limited;
}

function meetingSlotOfferZoneLabel(offers, language) {
  const zone = (offers || []).map((offer) => offer?.timezone).find((value) => value && value !== BUSINESS_TZ);
  if (!zone) return '';
  const place = formatTimezonePlaceName(zone);
  return isHebrewLanguage(language) ? `שעון ${place}` : `${place} time`;
}

function formatMeetingSlotOffers(offers, language, maxSlots = MAX_MEETING_SLOT_OFFERS) {
  return limitMeetingSlotOffers(offers, maxSlots)
    .map((offer) => [`*${formatMeetingDate(offer.date, language)}*`, ...offer.times].join('\n'))
    .join('\n\n');
}

function meetingPlaceLabel(location, language) {
  const value = String(location || '');
  if (/ramat gan/i.test(value)) {
    return isHebrewLanguage(language) ? 'משרד רמת גן' : 'Ramat Gan office';
  }
  return isHebrewLanguage(language) ? 'Microsoft Teams' : 'Microsoft Teams';
}

function meetingBookedReply(language, { date, time, location, timezone }) {
  const when = formatMeetingTimePair({ date, time, timezone, language });
  const dateLabel = when.dateLabel;
  const timeLabel = when.timeLabel;
  const place = meetingPlaceLabel(location, language);
  if (isHebrewLanguage(language)) {
    return [
      '*הפגישה נקבעה.*',
      [`*תאריך:* ${dateLabel}`, `*שעה:* ${timeLabel}`, `*מיקום:* ${place}`].join('\n'),
      'אני כאן לכל שאלה נוספת.',
    ].join('\n\n');
  }
  return [
    '*The meeting is booked.*',
    [`*Date:* ${dateLabel}`, `*Time:* ${timeLabel}`, `*Place:* ${place}`].join('\n'),
    'I am here for any follow-up questions.',
  ].join('\n\n');
}

function looksLikeBookingConflictText(text) {
  return /(meeting is booked|the meeting is booked|הפגישה נקבעה|הפגישה.{0,48}נקבעה|הפגישה.{0,48}תואמה|נקבעה ליום|תואמה ליום|unavailable|not available|no meeting has been booked|already booked|cannot be booked|can't be booked|אינה פנויה|לא נקבעה|כבר נקבעה|scheduling team|צוות התיאום|consultation is (scheduled|confirmed)|(?:meeting|consultation|appointment).{0,48}(scheduled|confirmed) for|no further (?:date )?confirmation|נקבעה ל|מאושרת ל)/i.test(String(text || ''));
}

function stripModelBookingConfirm(reply) {
  return String(reply || '')
    .split(/\n\s*\n/)
    .map((paragraph) => paragraph.trim())
    .filter((paragraph) => paragraph && !looksLikeBookingConflictText(paragraph))
    .join('\n\n')
    .trim();
}

function meetingCostReply(language) {
  if (isHebrewLanguage(language)) {
    return 'הפגישה *לרוב ללא עלות*. המשרד ייצור איתכם קשר לפני הפגישה ויעדכן אתכם.';
  }
  return 'The meeting is *mostly free*. The office will contact you before the meeting and let you know.';
}

function meetingCostFollowUpReply(language) {
  if (isHebrewLanguage(language)) {
    return 'צוות המשרד יענה לכם על כך לפני הפגישה.';
  }
  return 'Our team will answer you about this before the meeting.';
}

function looksLikeMeetingCostAnswer(text) {
  const value = String(text || '');
  return /(mostly free|usually free|לרוב ללא עלות)/i.test(value)
    && /(before the meeting|לפני הפגישה)/i.test(value);
}

function looksLikeMeetingCostFollowUp(text) {
  return /(team will (reply to you and let you know|answer you about this before the meeting)|צוות המשרד י(שיב לכם ויעדכן|ענה לכם על כך לפני הפגישה))/i.test(String(text || ''));
}

function looksLikeFarFetchedDecline(text) {
  return /(sufficient professional basis|מספיק בסיס מקצועי)/i.test(String(text || ''));
}

function ensureMeetingCostAnswer(reply, language, { alreadyMentioned = false } = {}) {
  const text = String(reply || '').trim();
  if (alreadyMentioned) {
    const withoutCost = stripMeetingCostMention(text);
    if (looksLikeMeetingCostFollowUp(withoutCost)) return withoutCost;
    if (!withoutCost || looksLikeFarFetchedDecline(withoutCost)) {
      return meetingCostFollowUpReply(language);
    }
    return [withoutCost, meetingCostFollowUpReply(language)].filter(Boolean).join('\n\n');
  }
  if (looksLikeFarFetchedDecline(text)) {
    return meetingCostReply(language);
  }
  if (looksLikeMeetingCostAnswer(text) || looksLikeMeetingCostMention(text)) return text;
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
    return 'באיזו *עיר* אתם נמצאים כעת, כדי שנוכל לקבוע את הפגישה בשעה המקומית הנכונה?';
  }
  return 'Which *city* are you currently in, so we can book the meeting at the correct local time?';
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

function meetingUnavailableReply(language, { date, time, offers, timezone }) {
  const zone = String(timezone || '').trim();
  const requestedIsLocal = Boolean(zone && zone !== BUSINESS_TZ);
  const requestedIso = String(date || '');
  const dateLabel = formatMeetingDate(date, language);
  const timeLabel = requestedIsLocal
    ? `${String(time || '').slice(0, 5)} ${isHebrewLanguage(language) ? `שעון ${formatTimezonePlaceName(zone)}` : `${formatTimezonePlaceName(zone)} time`}`
    : String(time || '').slice(0, 5);
  const normalizedOffers = limitMeetingSlotOffers(offers || []);
  const sameDayTimes = (normalizedOffers || []).find((offer) => offer.date === requestedIso)?.times?.length;
  const offersOnOtherDays = Boolean(
    requestedIso
    && normalizedOffers.length
    && !sameDayTimes
    && normalizedOffers.some((offer) => offer.date !== requestedIso),
  );
  const offerBlock = formatMeetingSlotOffers(normalizedOffers, language);
  const zoneLabel = meetingSlotOfferZoneLabel(normalizedOffers, language);
  if (isHebrewLanguage(language)) {
    const offerHeader = offersOnOtherDays
      ? `אלה שעות פנויות בימים אחרים${zoneLabel ? ` (${zoneLabel})` : ''}:`
      : `שעות פנויות${zoneLabel ? `, ${zoneLabel}` : ''}:`;
    return [
      `השעה *${timeLabel}* ב-*${dateLabel}* אינה פנויה.`,
      offerBlock
        ? [`${offerHeader}`, offerBlock].join('\n\n')
        : 'לא מצאתי שעות פנויות אחרות בימים הקרובים.',
      offerBlock ? 'אנא שלחו אחת מהשעות האלה, או תאריך ושעה אחרים.' : 'אנא שלחו תאריך ושעה אחרים.',
    ].join('\n\n');
  }
  const offerHeader = offersOnOtherDays
    ? `Other open times${zoneLabel ? ` (${zoneLabel})` : ''}:`
    : `Available times${zoneLabel ? `, ${zoneLabel}` : ''}:`;
  return [
    `*${timeLabel}* on *${dateLabel}* is not available.`,
    offerBlock
      ? [`${offerHeader}`, offerBlock].join('\n\n')
      : 'I could not find another open time in the coming days.',
    offerBlock ? 'Please send one of these times, or another date and time.' : 'Please send another date and time.',
  ].join('\n\n');
}

function meetingAvailabilityReply(language, { offers, timezone }) {
  const offerBlock = formatMeetingSlotOffers(offers, language);
  const zoneLabel = meetingSlotOfferZoneLabel(offers, language);
  if (isHebrewLanguage(language)) {
    return [
      offerBlock
        ? [`אלה השעות הפנויות${zoneLabel ? `, ${zoneLabel}` : ''}:`, offerBlock].join('\n\n')
        : 'לא מצאתי שעות פנויות בחלון שביקשתם.',
      offerBlock ? 'אנא שלחו אחת מהשעות האלה.' : 'אנא שלחו תאריך ושעה אחרים.',
    ].join('\n\n');
  }
  return [
    offerBlock
      ? [`Available times${zoneLabel ? `, ${zoneLabel}` : ''}:`, offerBlock].join('\n\n')
      : 'I could not find an open time in the window you asked for.',
    offerBlock ? 'Please send one of these times.' : 'Please send another date and time.',
  ].join('\n\n');
}

function meetingDateTimeQuestion(language) {
  if (isHebrewLanguage(language)) {
    return 'איזה *תאריך ושעה* יתאימו לכם לפגישה?';
  }
  return 'What *date and time* would work best for the meeting?';
}

function meetingSlotChoiceQuestion(language) {
  if (isHebrewLanguage(language)) {
    return 'אנא שלחו אחת מהשעות האלה, או תאריך ושעה אחרים.';
  }
  return 'Please send one of these times, or another date and time.';
}

function hasMeetingSlotOffers(text) {
  return /(available times|open times|please send one of these times|זמנים פנויים|שעות פנויות|שלחו אחת מהשעות|אנא שלחו אחת מהשעות)/i.test(String(text || ''));
}

function meetingWorkingDaySlotHeader(language, offers) {
  const zoneLabel = meetingSlotOfferZoneLabel(offers, language);
  if (isHebrewLanguage(language)) {
    return `שעות פנויות בימי העבודה הקרובים${zoneLabel ? `, ${zoneLabel}` : ''}:`;
  }
  return `Open times on the next working days${zoneLabel ? `, ${zoneLabel}` : ''}:`;
}

function ensureMeetingSlotOffers(reply, language, offers, { keepQuestions = false } = {}) {
  const normalized = limitMeetingSlotOffers(offers || [], 6);
  const offerBlock = formatMeetingSlotOffers(normalized, language, 6);
  if (!offerBlock) return String(reply || '').trim();
  const source = keepQuestions
    ? stripTimezoneAsk(stripModelBookingConfirm(reply))
    : stripMeetingQuestions(stripTimezoneAsk(reply));
  const withoutOldOffers = String(source || '')
    .split(/\n\s*\n/)
    .map((paragraph) => paragraph.trim())
    .filter((paragraph) => paragraph && !hasMeetingSlotOffers(paragraph) && !/^\*?.{0,48}\d{1,2}\/\d{1,2}\/\d{4}/.test(paragraph) && !/^([01]?\d|2[0-3])[:.][0-5]\d$/.test(paragraph))
    .join('\n\n')
    .trim();
  return [
    withoutOldOffers,
    meetingWorkingDaySlotHeader(language, normalized),
    offerBlock,
    meetingSlotChoiceQuestion(language),
  ].filter(Boolean).join('\n\n');
}

function meetingDateQuestion(language, time) {
  const clock = String(time || '').slice(0, 5);
  if (isHebrewLanguage(language)) {
    return clock ? `איזה *תאריך* יתאים לכם בשעה *${clock}*?` : 'איזה *תאריך* יתאים לכם לפגישה?';
  }
  return clock ? `Which *date* would work for *${clock}*?` : 'Which *date* would work for the meeting?';
}

function meetingTimeQuestion(language, dateLabel) {
  if (isHebrewLanguage(language)) {
    return dateLabel ? `איזו *שעה* תתאים לכם ב-*${dateLabel}*?` : 'איזו *שעה* תתאים לכם לפגישה?';
  }
  return dateLabel ? `Which *time* would work on *${dateLabel}*?` : 'Which *time* would work for the meeting?';
}

function meetingLocationQuestion(language) {
  if (isHebrewLanguage(language)) {
    return 'האם תרצו פגישה במשרד ב*רמת גן*?\n\nאו אונליין?';
  }
  return 'Would you prefer the meeting at our office in *Ramat Gan*?\n\nOr online?';
}

function meetingIsraelQuestion(language) {
  if (isHebrewLanguage(language)) {
    return 'האם אתם נמצאים כעת ב*ישראל*? אם כן, נוכל לקבוע את הפגישה במשרד ב*רמת גן*.';
  }
  return 'Are you currently in *Israel*? If you are, we can arrange the meeting at our *Ramat Gan* office.';
}

function abroadOfficeReply(language) {
  if (isHebrewLanguage(language)) {
    return 'פגישה במשרד ב*רמת גן* מיועדת ללקוחות שנמצאים כעת בישראל. הפגישה שלכם תהיה *אונליין*.';
  }
  return 'A meeting at our *Ramat Gan* office is for clients who are currently in Israel. Your meeting will be *online*.';
}

function asksMeetingLocation(text) {
  const value = String(text || '').replace(/\s+/g, ' ');
  return /(ramat gan|רמת גן).{0,40}(teams|טימס|online|אונליין)|(teams|טימס|online|אונליין).{0,40}(ramat gan|רמת גן)/i.test(value);
}

function asksIsraelPresence(text) {
  return /(currently in israel|are you currently in|נמצאים כעת בישראל|נמצאים כעת ב)/i.test(String(text || ''));
}

function mentionsOfficeMeeting(text) {
  return /(ramat gan|רמת גן|in[- ]person|at the office|במשרד)/i.test(String(text || ''));
}

function stripOfficeOffer(reply) {
  return String(reply || '')
    .split(/\n\s*\n/)
    .map((paragraph) => paragraph.trim())
    .filter((paragraph) => paragraph && !mentionsOfficeMeeting(paragraph) && !asksMeetingLocation(paragraph))
    .join('\n\n')
    .trim();
}

function clientSaidAbroad(text) {
  const value = String(text || '');
  if (/(^|[^a-z])(abroad|overseas|outside israel|not in israel|live abroad|living abroad)([^a-z]|$)/i.test(value)) return true;
  return /(^|[^\u0590-\u05FF])(חו״ל|חו"ל|חו׳׳ל|חול|בחוץ לארץ|בחו"ל|בחו״ל|לא בישראל|לא נמצא בישראל|לא נמצאת בישראל)($|[^\u0590-\u05FF])/i.test(value);
}

function conversationSaidAbroad(messages, inboundText) {
  const texts = [inboundText];
  for (let index = (messages || []).length - 1; index >= 0; index -= 1) {
    if (String(messages[index]?.direction || '') !== 'in') continue;
    texts.push(messages[index]?.message || messages[index]?.text || messages[index]?.transcript || '');
  }
  for (const text of texts) {
    if (!String(text || '').trim()) continue;
    if (parseMeetingLocationChoice(text, { allowOfficeAlias: true }) === 'Ramat Gan Office') return false;
    if (clientSaidAbroad(text)) return true;
  }
  return false;
}

function meetingLocationStep({ language, countryIso, location, saidAbroad = false }) {
  const abroad = Boolean(saidAbroad || (countryIso && countryIso !== 'IL'));
  if (abroad || location) return null;
  if (!countryIso && !isHebrewLanguage(language)) return null;
  if (isHebrewLanguage(language) || countryIso === 'IL') return 'office_or_online';
  return 'israel_presence';
}

function isGenericOfficeMeetingOffer(text) {
  return /(book a \*?meeting\*? with the office|meeting with the office|פגישה עם המשרד)/i.test(String(text || ''));
}

function parseMeetingLocationChoice(text, { allowOfficeAlias = false } = {}) {
  const value = String(text || '');
  const teams = /(teams|microsoft teams|online|video|טימס|אונליין|онлайн|он-лайн|en ligne|en línea|اونلاين|أونلاين)/i.test(value);
  const officeAlias = allowOfficeAlias
    && !isGenericOfficeMeetingOffer(value)
    && /(in[- ]person|at (the |our )?office|במשרד)/i.test(value);
  const office = /(ramat gan|רמת גן)/i.test(value) || officeAlias;
  if (teams && !office) return 'Teams';
  if (office && !teams) return 'Ramat Gan Office';
  return null;
}

function isOfficialBookingNotice(text) {
  return /(reminder for our scheduled meeting|תזכורת לפגישה שלנו|Place: Teams|Place: Ramat Gan)/i.test(String(text || ''));
}

function conversationMeetingPlace(messages, { allowOfficeAlias = false, allowOutboundChoice = true } = {}) {
  for (let index = (messages || []).length - 1; index >= 0; index -= 1) {
    const row = messages[index] || {};
    const text = String(row.message || row.text || row.transcript || '');
    if (!text || isOfficialBookingNotice(text)) continue;
    if (String(row.direction || '') === 'in') {
      const inboundChoice = parseMeetingLocationChoice(text, { allowOfficeAlias });
      if (inboundChoice) return inboundChoice;
      if (clientSaidAbroad(text)) return 'Teams';
      continue;
    }
    if (!allowOutboundChoice) continue;
    if (String(row.direction || '') !== 'out') continue;
    if (asksMeetingLocation(text) || asksIsraelPresence(text) || isGenericOfficeMeetingOffer(text)) continue;
    const outboundChoice = parseMeetingLocationChoice(text, { allowOfficeAlias: true });
    if (outboundChoice) return outboundChoice;
  }
  return null;
}

function lastOutboundMessageText(messages) {
  for (let index = (messages || []).length - 1; index >= 0; index -= 1) {
    if (String(messages[index]?.direction || '') !== 'out') continue;
    return String(messages[index]?.message || messages[index]?.text || messages[index]?.transcript || '');
  }
  return '';
}

function lastAssistantAskedOnlineConfirmation(messages) {
  const text = lastOutboundMessageText(messages);
  if (!text || asksMeetingLocation(text)) return false;
  if (!/[?؟]/.test(text) && !/מתאים/.test(text)) return false;
  return /(אונליין|online|teams|טימס).{0,80}(\?|מתאים)/i.test(text);
}

function lastAssistantAskedMeetingWhen(messages) {
  const text = lastOutboundMessageText(messages);
  return /(date and time|תאריך ושעה|which \*?date|which \*?time|איזה \*?תאריך|איזו \*?שעה|שעות פנויות|open times|available times|אנא שלחו אחת מהשעות)/i.test(text);
}

function resolveMeetingLocation({ session, output, inboundText, messages, countryIso, language }) {
  const hebrew = isHebrewLanguage(language);
  const saidAbroad = conversationSaidAbroad(messages, inboundText);
  const allowOfficeAlias = countryIso === 'IL' || hebrew;
  const inboundChoice = parseMeetingLocationChoice(inboundText, { allowOfficeAlias: true });
  if (inboundChoice) return inboundChoice;
  if (lastAssistantAskedOnlineConfirmation(messages) && clientAgreedToMeetingProposal(inboundText)) {
    return 'Teams';
  }
  if (countryIso && countryIso !== 'IL') return 'Teams';
  if (saidAbroad) return 'Teams';
  if (clientSaidAbroad(inboundText)) return 'Teams';
  const historyChoice = conversationMeetingPlace(messages, {
    allowOfficeAlias,
    allowOutboundChoice: !hebrew,
  });
  if (historyChoice) return historyChoice;
  if (session?.meeting_location === 'Ramat Gan Office' && (countryIso === 'IL' || !countryIso || hebrew)) {
    return 'Ramat Gan Office';
  }
  if (session?.meeting_location === 'Teams' && (
    !hebrew
    || historyChoice === 'Teams'
    || saidAbroad
    || lastAssistantAskedOnlineConfirmation(messages)
    || lastAssistantAskedMeetingWhen(messages)
  )) return 'Teams';
  if (hebrew) return null;
  const modelChoice = parseMeetingLocationChoice(output?.meeting?.location || output?.meeting?.meeting_location, { allowOfficeAlias: true });
  if (modelChoice && (countryIso === 'IL' || modelChoice === 'Teams')) return modelChoice;
  return null;
}

function ensureMeetingLocationQuestion(reply, language) {
  const text = stripMeetingQuestions(stripModelBookingConfirm(stripTimezoneAsk(reply)));
  return [text, meetingLocationQuestion(language)].filter(Boolean).join('\n\n');
}

function ensureIsraelPresenceQuestion(reply, language) {
  const text = stripOfficeOffer(stripTimezoneAsk(reply));
  if (asksIsraelPresence(text)) return text;
  return [stripPlaceAsk(text), meetingIsraelQuestion(language)].filter(Boolean).join('\n\n');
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

function stripMeetingQuestions(reply) {
  return String(reply || '')
    .split(/\n\s*\n/)
    .map((paragraph) => paragraph.trim())
    .filter((paragraph) => (
      paragraph
      && !asksMeetingPlace(paragraph)
      && !asksMeetingCity(paragraph)
      && !asksMeetingLocation(paragraph)
      && !asksIsraelPresence(paragraph)
      && !asksTimezone(paragraph)
      && !/[?؟]/.test(paragraph)
      && !/(date and time|תאריך ושעה|which \*?date\*?|which \*?time\*?|איזה \*?תאריך\*?|איזו \*?שעה\*?)/i.test(paragraph)
    ))
    .join('\n\n')
    .trim();
}

function keepOneMeetingQuestion(reply) {
  const paragraphs = String(reply || '')
    .split(/\n\s*\n/)
    .map((paragraph) => paragraph.trim())
    .filter(Boolean);
  const last = paragraphs[paragraphs.length - 1] || '';
  const previous = paragraphs[paragraphs.length - 2] || '';
  const locationPair = Boolean(previous && asksMeetingLocation(`${previous} ${last}`));
  const keepFrom = locationPair ? paragraphs.length - 2 : paragraphs.length - 1;
  return paragraphs
    .filter((paragraph, index) => index >= keepFrom || !/[?؟]/.test(paragraph))
    .join('\n\n')
    .trim();
}

function ensureMeetingCountryQuestion(reply, language) {
  return ensureMeetingPlaceQuestion(reply, language);
}

function ensureMeetingPlaceQuestion(reply, language) {
  const text = stripMeetingQuestions(stripModelBookingConfirm(stripTimezoneAsk(reply)));
  return [text, meetingPlaceQuestion(language)].filter(Boolean).join('\n\n');
}

function ensureMeetingCityQuestion(reply, language, countryIso) {
  const text = stripMeetingQuestions(stripModelBookingConfirm(stripTimezoneAsk(reply)));
  return [text, meetingCityQuestion(language, countryIso)].filter(Boolean).join('\n\n');
}

function ensureMeetingDateTimeQuestion(reply, language, offers) {
  if ((offers || []).some((offer) => offer?.times?.length)) {
    return ensureMeetingSlotOffers(reply, language, offers);
  }
  const text = stripMeetingQuestions(stripTimezoneAsk(reply));
  return [text, meetingDateTimeQuestion(language)].filter(Boolean).join('\n\n');
}

function ensureMeetingDateQuestion(reply, language, time) {
  const text = stripMeetingQuestions(stripModelBookingConfirm(stripTimezoneAsk(reply)));
  return [text, meetingDateQuestion(language, time)].filter(Boolean).join('\n\n');
}

function ensureMeetingTimeQuestion(reply, language, dateLabel) {
  const text = stripMeetingQuestions(stripModelBookingConfirm(stripTimezoneAsk(reply)));
  return [text, meetingTimeQuestion(language, dateLabel)].filter(Boolean).join('\n\n');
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
  intakeStillCollecting,
  categoryLooksEligible,
  factsLookFarFetched,
  shouldCreateIntakeLead,
  shouldOfferIntakeMeeting,
  clientAskedForMeeting,
  clientAskedForConsultation,
  clientAskedMeetingCost,
  clientAskedToBookMeeting,
  clientAskedToCancelMeeting,
  meetingCancelAckReply,
  meetingOfferText,
  farFetchedMeetingReply,
  formatMeetingDate,
  formatMeetingSlotOffers,
  limitMeetingSlotOffers,
  MAX_MEETING_SLOT_OFFERS,
  meetingBookedReply,
  meetingUnavailableReply,
  meetingAvailabilityReply,
  stripModelBookingConfirm,
  looksLikeBookingConflictText,
  meetingCostReply,
  meetingCostFollowUpReply,
  looksLikeMeetingCostMention,
  stripMeetingCostMention,
  ensureMeetingCostAnswer,
  ensureMeetingOffer,
  meetingCountryQuestion,
  meetingPlaceQuestion,
  meetingCityQuestion,
  meetingDateTimeQuestion,
  meetingSlotChoiceQuestion,
  hasMeetingSlotOffers,
  ensureMeetingSlotOffers,
  lastAssistantAskedOnlineConfirmation,
  lastAssistantAskedMeetingWhen,
  looksLikeFarFetchedDecline,
  meetingDateQuestion,
  meetingTimeQuestion,
  meetingLocationQuestion,
  meetingIsraelQuestion,
  abroadOfficeReply,
  asksMeetingLocation,
  asksIsraelPresence,
  mentionsOfficeMeeting,
  stripOfficeOffer,
  meetingLocationStep,
  isHebrewLanguage,
  keepOneMeetingQuestion,
  clientSaidAbroad,
  conversationSaidAbroad,
  ensureIsraelPresenceQuestion,
  asksMeetingPlace,
  asksMeetingCity,
  parseMeetingLocationChoice,
  conversationMeetingPlace,
  resolveMeetingLocation,
  ensureMeetingLocationQuestion,
  asksTimezone,
  stripTimezoneAsk,
  ensureMeetingCountryQuestion,
  ensureMeetingPlaceQuestion,
  ensureMeetingCityQuestion,
  ensureMeetingDateTimeQuestion,
  ensureMeetingDateQuestion,
  ensureMeetingTimeQuestion,
  parseMeetingRequest,
};
