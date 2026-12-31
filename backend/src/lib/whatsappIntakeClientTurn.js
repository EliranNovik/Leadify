const {
  asksMeetingLocation,
  asksIsraelPresence,
  asksMeetingPlace,
  asksMeetingCity,
  hasMeetingSlotOffers,
  lastAssistantAskedOnlineConfirmation,
  lastAssistantAskedMeetingWhen,
  looksLikeFarFetchedDecline,
  looksLikeBookingConflictText,
  parseMeetingLocationChoice,
  clientAskedToBookMeeting,
  clientAskedToCancelMeeting,
  clientAskedForConsultation,
  clientAskedMeetingCost,
} = require('./whatsappIntakeActions');
const { looksLikeMeetingCostMention } = require('./whatsappIntakeFormat');
const {
  clientAgreedToMeetingProposal,
  clientSaidAnytime,
  lastOutboundProposedMeetingWhen,
  normalizeMeetingTime,
  normalizeMeetingDate,
} = require('./whatsappIntakeMeetingTime');

const CLIENT_TURN_INTENTS = new Set([
  'book',
  'cost',
  'cancel',
  'accept',
  'decline',
  'anytime',
  'location',
  'datetime',
  'question',
  'intake',
  'other',
]);

function lastOutboundText(messages) {
  for (let index = (messages || []).length - 1; index >= 0; index -= 1) {
    if (String(messages[index]?.direction || '') !== 'out') continue;
    return String(messages[index]?.message || messages[index]?.text || messages[index]?.transcript || '');
  }
  return '';
}

function looksLikeQuestion(text) {
  const value = String(text || '').trim();
  if (!value) return false;
  if (/[?؟]/.test(value)) return true;
  return /(נכון|האם |is it |will it |does it |do i |should i |can i |what about|כמה |למה |מתי |איך )/i.test(value);
}

function looksLikeMeetingOfferAsk(text) {
  return /(would you like to book a \*?meeting\*?|האם תרצו לקבוע \*?פגישה\*?|book a \*?meeting\*? with the office|פגישה עם המשרד)/i.test(String(text || ''));
}

function classifyLastAssistantAsk(messages) {
  const text = lastOutboundText(messages);
  if (!text) return 'other';
  if (looksLikeFarFetchedDecline(text)) return 'other';
  if (looksLikeBookingConflictText(text) && /(the meeting is booked|הפגישה נקבעה|\*הפגישה נקבעה)/i.test(text)) {
    return 'booked';
  }
  if (asksMeetingLocation(text)) return 'location';
  if (lastAssistantAskedOnlineConfirmation(messages)) return 'online_confirm';
  if (asksIsraelPresence(text)) return 'israel';
  if (asksMeetingPlace(text) || asksMeetingCity(text)) return 'place';
  if (hasMeetingSlotOffers(text) || lastAssistantAskedMeetingWhen(messages)) return 'slots';
  if (looksLikeMeetingCostMention(text)) return 'cost_info';
  if (looksLikeMeetingOfferAsk(text)) return 'meeting_offer';
  return 'other';
}

function normalizeModelClientTurn(raw) {
  const value = raw && typeof raw === 'object' ? raw : {};
  const intent = String(value.intent || '').toLowerCase().trim();
  return {
    intent: CLIENT_TURN_INTENTS.has(intent) ? intent : null,
    agrees: value.agrees === true ? true : value.agrees === false ? false : null,
    anytime: value.anytime === true,
    location: parseMeetingLocationChoice(value.location || '', { allowOfficeAlias: true }),
    costQuestion: value.costQuestion === true || value.cost_question === true || intent === 'cost',
    cancelMeeting: value.cancelMeeting === true || value.cancel_meeting === true || intent === 'cancel',
  };
}

function interpretClientTurn({ inboundText, messages, session, output } = {}) {
  const inbound = String(inboundText || '').trim();
  const lastAsk = classifyLastAssistantAsk(messages);
  const model = normalizeModelClientTurn(output?.clientTurn || output?.client_turn);
  const meetingBooked = Boolean(session?.intake_meeting_id);
  const explicitLocation = parseMeetingLocationChoice(inbound, { allowOfficeAlias: true });
  const agrees = model.agrees === true || clientAgreedToMeetingProposal(inbound);
  const declines = model.agrees === false || /^(no|nope|not now|no thanks|לא|לא תודה|לא כרגע)[\s!.]*$/i.test(inbound);
  const anytime = model.anytime === true || clientSaidAnytime(inbound);
  const cancelMeeting = model.cancelMeeting || clientAskedToCancelMeeting(inbound);
  const modelBook = model.intent === 'book';
  const explicitNewBook = clientAskedToBookMeeting(inbound) || clientAskedForConsultation(inbound);
  const costFromWords = clientAskedMeetingCost(inbound, session);
  const isQuestion = looksLikeQuestion(inbound);

  let intent = model.intent;
  let location = explicitLocation || model.location || null;
  let askedCost = Boolean(model.costQuestion || costFromWords);
  let askedToBook = false;

  if (cancelMeeting) {
    intent = 'cancel';
  } else if (meetingBooked) {
    askedToBook = modelBook && explicitNewBook;
    if (!askedToBook) {
      askedCost = askedCost || isQuestion || model.intent === 'cost' || model.intent === 'question';
      intent = askedCost ? 'cost' : (intent || 'other');
    }
  } else if (lastAsk === 'online_confirm' && agrees && !explicitLocation) {
    intent = 'location';
    location = 'Teams';
  } else if (lastAsk === 'location' && explicitLocation) {
    intent = 'location';
  } else if (lastAsk === 'meeting_offer' && agrees) {
    intent = 'accept';
    askedToBook = true;
  } else if (lastAsk === 'meeting_offer' && declines) {
    intent = 'decline';
  } else if ((lastAsk === 'slots' || lastAsk === 'datetime') && anytime) {
    intent = 'anytime';
  } else if ((lastAsk === 'slots' || lastAsk === 'datetime') && agrees && lastOutboundProposedMeetingWhen(messages)) {
    intent = 'accept';
    askedToBook = true;
  } else if (lastAsk === 'slots' || lastAsk === 'datetime') {
    const pickedTime = Boolean(normalizeMeetingTime(inbound) || normalizeMeetingDate(inbound));
    if (askedCost && !explicitNewBook && !pickedTime) {
      intent = 'cost';
    } else if (pickedTime || model.intent === 'datetime') {
      intent = 'datetime';
      askedToBook = true;
    } else if (isQuestion && !explicitNewBook) {
      intent = model.intent || 'question';
    } else {
      intent = intent || 'other';
    }
  } else if (askedCost && !explicitNewBook) {
    intent = 'cost';
  } else if (explicitNewBook || modelBook) {
    intent = 'book';
    askedToBook = true;
  } else if (session?.meeting_offer_asked_at && (agrees || anytime || explicitLocation || intent === 'datetime')) {
    askedToBook = intent !== 'decline' && intent !== 'cost';
  }

  if (intent === 'book' || intent === 'accept') askedToBook = true;
  if (intent === 'cost') askedCost = true;
  if (intent === 'decline' || intent === 'cancel' || intent === 'cost') askedToBook = false;

  const followUpBeforeMeeting = Boolean(
    meetingBooked
    && !cancelMeeting
    && !askedToBook
    && (askedCost || isQuestion || intent === 'cost' || intent === 'question'),
  );

  return {
    lastAsk,
    intent: intent || 'other',
    agrees,
    declines,
    anytime,
    location,
    askedCost,
    askedToBook,
    cancelMeeting,
    followUpBeforeMeeting,
    costOnly: askedCost && !askedToBook && !explicitNewBook,
  };
}

module.exports = {
  CLIENT_TURN_INTENTS,
  classifyLastAssistantAsk,
  interpretClientTurn,
  looksLikeQuestion,
};
