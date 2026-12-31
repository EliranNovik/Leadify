const {
  handoverAlreadySaid,
  intakeStillCollecting,
  factsLookFarFetched,
  categoryLooksEligible,
  shouldCreateIntakeLead,
  shouldOfferIntakeMeeting,
  clientAskedForMeeting,
  clientAskedForConsultation,
  clientAskedMeetingCost,
  clientAskedToBookMeeting,
  clientAskedToCancelMeeting,
  meetingCancelAckReply,
  farFetchedMeetingReply,
  meetingCostFollowUpReply,
  formatMeetingDate,
  meetingBookedReply,
  meetingUnavailableReply,
  meetingAvailabilityReply,
  ensureMeetingCostAnswer,
  stripMeetingCostMention,
  ensureMeetingOffer,
  parseMeetingRequest,
  asksTimezone,
  stripTimezoneAsk,
  ensureMeetingPlaceQuestion,
  ensureMeetingCityQuestion,
  ensureMeetingDateTimeQuestion,
  ensureMeetingDateQuestion,
  ensureMeetingTimeQuestion,
  ensureMeetingLocationQuestion,
  ensureIsraelPresenceQuestion,
  resolveMeetingLocation,
  stripModelBookingConfirm,
  stripOfficeOffer,
  abroadOfficeReply,
  meetingLocationStep,
  mentionsOfficeMeeting,
  asksMeetingLocation,
  asksIsraelPresence,
  asksMeetingPlace,
  asksMeetingCity,
  conversationSaidAbroad,
  isHebrewLanguage,
  keepOneMeetingQuestion,
  parseMeetingLocationChoice,
  clientSaidAbroad,
  ensureMeetingSlotOffers,
  hasMeetingSlotOffers,
  lastAssistantAskedOnlineConfirmation,
} = require('../lib/whatsappIntakeActions');
const { ensureEmailMeetingLocationOffer } = require('../lib/emailIntakeFormat');
const { resolveClientPlace, looksLikeCurrentLocationAnswer } = require('../lib/whatsappIntakePlace');
const { createIntakeLead } = require('./whatsappIntakeLeadService');
const { bookIntakeMeeting, upcomingWorkingDaySlots, clientSlotAvailable, offeredSlotsForDate, officeSlotsForAvailability, loadMeetingById, findLeadMeetingAt } = require('./whatsappIntakeMeetingService');
const { resolveMeetingWhen, normalizeMeetingTime, normalizeMeetingDate, parseMeetingAvailability, clientAgreedToMeetingProposal, clientSaidAnytime } = require('../lib/whatsappIntakeMeetingTime');
const { clientLocalToJerusalem } = require('../lib/bookingTimezone');
const store = require('./whatsappIntakeStore');
const { conversationLanguage, conversationAlreadyMentionedMeetingCost } = require('../lib/whatsappIntakeFormat');
const { interpretClientTurn } = require('../lib/whatsappIntakeClientTurn');

async function loadLeadNumber(leadId) {
  if (!leadId) return null;
  const supabase = require('../config/supabase');
  const { data } = await supabase.from('leads').select('lead_number').eq('id', leadId).maybeSingle();
  return data?.lead_number || null;
}

function clientAcceptedMeeting(text) {
  return clientAgreedToMeetingProposal(text)
    || /^(please|כו|בטח|אשמח|כן בבקשה)[\s!.]*$/i.test(String(text || '').trim());
}

function clientDeclinedMeeting(text) {
  return /^(no|no thanks|not now|לא|לא תודה|לא כרגע)[\s!.]*$/i.test(String(text || '').trim());
}

function inboundContinuesMeetingBooking(text) {
  const value = String(text || '').trim();
  if (!value) return false;
  if (clientAcceptedMeeting(value) || clientDeclinedMeeting(value) || clientSaidAnytime(value)) return true;
  if (clientAskedForMeeting(value) || clientAskedToBookMeeting(value) || clientAskedMeetingCost(value)) return true;
  if (parseMeetingLocationChoice(value, { allowOfficeAlias: true }) || clientSaidAbroad(value)) return true;
  if (looksLikeCurrentLocationAnswer(value)) return true;
  if (normalizeMeetingTime(value) || normalizeMeetingDate(value)) return true;
  return Boolean(parseMeetingAvailability(value)?.window);
}

function isMeetingFlowReply(text) {
  return asksMeetingLocation(text)
    || asksMeetingPlace(text)
    || asksMeetingCity(text)
    || asksIsraelPresence(text)
    || hasMeetingSlotOffers(text)
    || /(date and time|תאריך ושעה|which \*?date\*?|which \*?time\*?|איזה \*?תאריך\*?|איזו \*?שעה\*?|איזה \*?תאריך ושעה\*?)/i.test(String(text || ''));
}

function meetingBookingInProgress({ session, inboundText, meetingRequest, reply, askedToBook, messages, turn }) {
  if (session?.intake_meeting_id) return false;
  if (turn?.intent === 'decline' || turn?.cancelMeeting) return false;
  if (askedToBook || turn?.askedToBook || turn?.intent === 'accept' || turn?.intent === 'anytime' || turn?.intent === 'datetime') return true;
  if (session?.meeting_offer_asked_at && clientDeclinedMeeting(inboundText) && !lastAssistantAskedLocation(messages) && !lastAssistantAskedIsrael(messages)) {
    return false;
  }
  if (session?.meeting_offer_asked_at && (turn?.agrees || turn?.anytime || turn?.location || inboundContinuesMeetingBooking(inboundText))) return true;
  if (asksTimezone(reply) || asksMeetingLocation(reply) || asksMeetingPlace(reply) || asksMeetingCity(reply) || hasMeetingSlotOffers(reply) || /(date and time|תאריך ושעה)/i.test(String(reply || ''))) {
    return Boolean(session?.meeting_offer_asked_at || meetingRequest.requested || askedToBook);
  }
  return false;
}

async function persistClientCountry(session, countryIso, persist, sessionStore = store) {
  if (!persist || !session?.id || !countryIso || session.client_country === countryIso) return;
  try {
    await sessionStore.updateSession(session.id, { client_country: countryIso });
  } catch (error) {
    console.warn('Intake could not store client country:', error.message);
  }
}

async function persistClientPlace(session, place, persist, sessionStore = store) {
  if (!persist || !session?.id || !place) return;
  const patch = {};
  if (place.city && session.client_city !== place.city) patch.client_city = place.city;
  if (!place.city && place.iso && session.client_country && session.client_country !== place.iso && session.client_city) {
    patch.client_city = null;
  }
  if (place.timezone && session.client_timezone !== place.timezone) patch.client_timezone = place.timezone;
  if (!Object.keys(patch).length) return;
  try {
    await sessionStore.updateSession(session.id, patch);
  } catch (error) {
    console.warn('Intake could not store client place:', error.message);
  }
}

async function persistMeetingLocation(session, location, persist, sessionStore = store) {
  if (!persist || !session?.id || !location || session.meeting_location === location) return;
  try {
    await sessionStore.updateSession(session.id, { meeting_location: location });
  } catch (error) {
    console.warn('Intake could not store meeting location:', error.message);
  }
}

function lastAssistantAskedLocation(messages) {
  for (let index = (messages || []).length - 1; index >= 0; index -= 1) {
    if (String(messages[index]?.direction || '') !== 'out') continue;
    return asksMeetingLocation(messages[index]?.message || messages[index]?.text || '');
  }
  return false;
}

function lastAssistantAskedIsrael(messages) {
  for (let index = (messages || []).length - 1; index >= 0; index -= 1) {
    if (String(messages[index]?.direction || '') !== 'out') continue;
    return asksIsraelPresence(messages[index]?.message || messages[index]?.text || '');
  }
  return false;
}

function clientAnsweredYes(text) {
  return clientAgreedToMeetingProposal(text);
}

function clientAnsweredNo(text) {
  return /^(no|nope|not now|לא|לא כרגע)[\s!.]*$/i.test(String(text || '').trim());
}

function jerusalemMeetingWhen(date, time, timezone) {
  return clientLocalToJerusalem(date, time, timezone) || { date, time };
}

function bookedMeetingReply(language, meeting, fallback) {
  const timezone = fallback?.timezone || meeting?.client_booking_timezone || meeting?.timezone || null;
  const storedJerusalem = Boolean(
    meeting?.meeting_date
    || meeting?.meeting_time
    || meeting?.client_booking_timezone
    || (meeting?.id && meeting?.date && meeting?.time),
  );
  let date = meeting?.meeting_date || meeting?.date || fallback?.date;
  let time = String(meeting?.meeting_time || meeting?.time || fallback?.time || '').slice(0, 5);
  if (!storedJerusalem) {
    const jerusalem = jerusalemMeetingWhen(date, time, timezone);
    date = jerusalem.date;
    time = jerusalem.time;
  }
  return meetingBookedReply(language, {
    date,
    time,
    location: meeting?.meeting_location || meeting?.location || fallback?.location,
    timezone,
  });
}

async function runIntakeCrmActions({
  conversation,
  session,
  output,
  phone,
  messages,
  inboundText,
  categoryConfig,
  categoryName,
  persist = true,
  prepareOnly = false,
  channel = 'whatsapp',
  sessionStore = store,
  createLead = createIntakeLead,
}) {
  const optionsPrepareOnly = prepareOnly;
  const allowBeforeHandover = channel === 'email';
  const language = conversationLanguage(messages, {
    ...session,
    language: session?.language || output?.intake?.language,
  });
  const handedOver = handoverAlreadySaid(session, output);
  const eligible = categoryLooksEligible({ session, output, categoryConfig, messages, categoryName, channel });
  const meetingRequest = parseMeetingRequest(output, inboundText);
  const turn = interpretClientTurn({ inboundText, messages, session, output });
  const askedCost = turn.askedCost;
  const alreadyMentionedMeetingCost = conversationAlreadyMentionedMeetingCost(messages);
  const askedToBook = turn.askedToBook;
  let reply = stripModelBookingConfirm(stripTimezoneAsk(String(output?.reply || '').trim()));
  let nextSession = { ...session };
  const result = {
    reply,
    lead: null,
    meeting: null,
    slots: [],
    offeredMeeting: false,
  };

  const withCostAnswer = (text) => {
    if (askedCost) {
      return ensureMeetingCostAnswer(text, language, { alreadyMentioned: alreadyMentionedMeetingCost });
    }
    return alreadyMentionedMeetingCost ? stripMeetingCostMention(text) : text;
  };

  if (turn.cancelMeeting) {
    result.reply = meetingCancelAckReply(language);
    result.session = nextSession;
    return result;
  }

  const costOnly = turn.costOnly;
  if (turn.followUpBeforeMeeting || (askedCost && (nextSession.intake_meeting_id || alreadyMentionedMeetingCost) && costOnly)) {
    result.reply = meetingCostFollowUpReply(language);
    result.session = nextSession;
    return result;
  }

  let country = eligible
    ? await resolveClientPlace({ session: nextSession, output, inboundText, messages })
    : null;
  if (eligible && lastAssistantAskedIsrael(messages) && clientAnsweredYes(inboundText)) {
    country = {
      iso: 'IL',
      name: 'Israel',
      city: country?.city || nextSession.client_city || null,
      timezone: 'Asia/Jerusalem',
      needsCity: false,
    };
  }
  const saidAbroad = conversationSaidAbroad(messages, inboundText) && country?.iso !== 'IL';
  if (saidAbroad && (!country?.iso || country.iso === 'IL') && !country?.city) {
    country = null;
    nextSession.client_country = null;
    nextSession.client_city = null;
    nextSession.client_timezone = null;
    if (persist && !optionsPrepareOnly && session?.id) {
      try {
        await sessionStore.updateSession(session.id, {
          client_country: null,
          client_city: null,
          client_timezone: null,
        });
      } catch (error) {
        console.warn('Intake could not clear client place:', error.message);
      }
    }
  }
  if (country?.iso) {
    const previousCountry = nextSession.client_country;
    nextSession.client_country = country.iso;
    meetingRequest.country = country.iso;
    meetingRequest.timezone = country.timezone || null;
    meetingRequest.countryName = country.name || country.iso;
    meetingRequest.city = country.city || meetingRequest.city || null;
    if (country.city) nextSession.client_city = country.city;
    else if (previousCountry && previousCountry !== country.iso) nextSession.client_city = null;
    if (country.timezone) nextSession.client_timezone = country.timezone;
    await persistClientCountry(session, country.iso, persist && !optionsPrepareOnly, sessionStore);
    await persistClientPlace(session, country, persist && !optionsPrepareOnly, sessionStore);
  } else {
    meetingRequest.country = null;
    meetingRequest.timezone = null;
    meetingRequest.countryName = null;
    if (!looksLikeCurrentLocationAnswer(inboundText)) meetingRequest.city = null;
  }

  const meetingWhen = resolveMeetingWhen({
    output,
    inboundText,
    messages,
    timezone: country?.timezone || nextSession.client_timezone || 'Asia/Jerusalem',
  });
  meetingRequest.date = meetingWhen.date || null;
  meetingRequest.time = meetingWhen.time || null;
  meetingRequest.clientGaveDate = Boolean(meetingWhen.clientGaveDate);
  meetingRequest.clientGaveTime = Boolean(meetingWhen.clientGaveTime);
  meetingRequest.confirmed = Boolean(meetingWhen.confirmed);
  meetingRequest.availability = meetingWhen.availability || parseMeetingAvailability(inboundText, {
    timezone: country?.timezone || nextSession.client_timezone || 'Asia/Jerusalem',
  });
  if (meetingWhen.confirmed) {
    meetingRequest.requested = true;
  }

  let location = resolveMeetingLocation({
    session: nextSession,
    output,
    inboundText,
    messages,
    countryIso: country?.iso || null,
    language,
  });
  if (lastAssistantAskedIsrael(messages) && clientAnsweredNo(inboundText)) {
    location = 'Teams';
  }
  if (lastAssistantAskedOnlineConfirmation(messages) && clientAgreedToMeetingProposal(inboundText)) {
    location = 'Teams';
  }
  if (saidAbroad && parseMeetingLocationChoice(inboundText, { allowOfficeAlias: true }) !== 'Ramat Gan Office') {
    location = 'Teams';
  }
  if (isHebrewLanguage(language) && location === 'Teams' && !saidAbroad && (!country?.iso || country.iso === 'IL')) {
    country = {
      iso: 'IL',
      name: 'Israel',
      city: country?.city || nextSession.client_city || null,
      timezone: 'Asia/Jerusalem',
      needsCity: false,
    };
    nextSession.client_country = 'IL';
    nextSession.client_timezone = 'Asia/Jerusalem';
    meetingRequest.country = 'IL';
    meetingRequest.timezone = 'Asia/Jerusalem';
    meetingRequest.countryName = 'Israel';
    await persistClientCountry(session, 'IL', persist && !optionsPrepareOnly, sessionStore);
    await persistClientPlace(session, country, persist && !optionsPrepareOnly, sessionStore);
  }
  if (location === 'Ramat Gan Office') {
    country = {
      iso: 'IL',
      name: 'Israel',
      city: country?.city || nextSession.client_city || null,
      timezone: 'Asia/Jerusalem',
      needsCity: false,
    };
    nextSession.client_country = 'IL';
    nextSession.client_timezone = 'Asia/Jerusalem';
    meetingRequest.country = 'IL';
    meetingRequest.timezone = 'Asia/Jerusalem';
    meetingRequest.countryName = 'Israel';
  }
  if (location) {
    nextSession.meeting_location = location;
    meetingRequest.location = location;
    await persistMeetingLocation(session, location, persist && !optionsPrepareOnly, sessionStore);
  } else if (isHebrewLanguage(language) && !nextSession.meeting_location) {
    nextSession.meeting_location = null;
  }
  const locationStep = meetingLocationStep({
    language,
    countryIso: country?.iso || nextSession.client_country || null,
    location,
    saidAbroad,
  });

  const bookingInProgress = eligible && meetingBookingInProgress({
    session: nextSession,
    inboundText,
    meetingRequest,
    reply,
    askedToBook,
    messages,
    turn,
  });

  const meetingRequested = askedToBook
    || turn.intent === 'datetime'
    || /(date and time|תאריך ושעה)/i.test(reply);
  const collecting = intakeStillCollecting({ session: nextSession, output });
  const farFetched = factsLookFarFetched({
    session: nextSession,
    output,
    messages,
    categoryName,
    channel,
  });
  // ייעוץ / consultation is common on a first message. Keep collecting until
  // eligibility is actually known. Decline only a far-fetched story, or a
  // meeting request after intake is already handed over and not eligible.
  if (!nextSession.intake_meeting_id && !costOnly && meetingRequested && (farFetched || (!eligible && !collecting))) {
    result.reply = withCostAnswer(farFetchedMeetingReply(language));
    result.session = nextSession;
    return result;
  }

  if (!handedOver && !allowBeforeHandover) {
    result.reply = withCostAnswer(reply);
    result.session = nextSession;
    return result;
  }

  reply = withCostAnswer(reply);
  if (askedCost && !askedToBook) {
    result.reply = reply;
    result.session = nextSession;
    return result;
  }
  if ((country?.iso && country.iso !== 'IL') || (location === 'Teams' && country?.iso !== 'IL')) {
    reply = stripOfficeOffer(reply);
    if (mentionsOfficeMeeting(inboundText)) {
      reply = [reply, abroadOfficeReply(language)].filter(Boolean).join('\n\n');
    }
  }
  if (bookingInProgress && channel === 'email' && !location) {
    reply = ensureEmailMeetingLocationOffer(reply, language, { askDateTime: Boolean(result.slots?.length), slotOffers: result.slots });
  } else if (bookingInProgress && locationStep === 'office_or_online') {
    reply = ensureMeetingLocationQuestion(reply, language);
  } else if (bookingInProgress && locationStep === 'israel_presence') {
    reply = ensureIsraelPresenceQuestion(reply, language);
  } else if (bookingInProgress && (saidAbroad || !isHebrewLanguage(language)) && !country?.iso && location !== 'Ramat Gan Office') {
    reply = channel === 'email' && !isHebrewLanguage(language)
      ? require('../lib/emailIntakeFormat').ensureEmailMeetingPlaceAndTime(reply, language)
      : ensureMeetingPlaceQuestion(reply, language);
  } else if (bookingInProgress && country?.needsCity) {
    reply = channel === 'email' && !isHebrewLanguage(language)
      ? require('../lib/emailIntakeFormat').ensureEmailMeetingPlaceAndTime(reply, language)
      : ensureMeetingCityQuestion(reply, language, country.iso);
  } else if (bookingInProgress && (country?.timezone || location === 'Ramat Gan Office') && location && meetingRequest.clientGaveTime && !meetingRequest.clientGaveDate) {
    reply = ensureMeetingDateQuestion(reply, language, meetingRequest.time);
  } else if (bookingInProgress && (country?.timezone || location === 'Ramat Gan Office') && location && meetingRequest.clientGaveDate && !meetingRequest.clientGaveTime) {
    reply = ensureMeetingTimeQuestion(reply, language, formatMeetingDate(meetingRequest.date, language));
  } else if (bookingInProgress && (country?.timezone || location === 'Ramat Gan Office') && location && !meetingRequest.confirmed) {
    reply = ensureMeetingDateTimeQuestion(reply, language);
  }
  if (channel !== 'email' && bookingInProgress) reply = keepOneMeetingQuestion(reply);
  result.reply = reply;
  if (bookingInProgress && !nextSession.meeting_offer_asked_at) {
    nextSession.meeting_offer_asked_at = new Date().toISOString();
    if (persist && !optionsPrepareOnly && session?.id) {
      try {
        await sessionStore.updateSession(session.id, { meeting_offer_asked_at: nextSession.meeting_offer_asked_at });
      } catch (error) {
        console.warn('Intake could not store meeting offer:', error.message);
      }
    }
  }

  if (optionsPrepareOnly) {
    if (!bookingInProgress && shouldOfferIntakeMeeting({ session: nextSession, output, categoryConfig, handedOver, messages, categoryName, allowBeforeHandover, channel })) {
      result.reply = channel === 'email'
        ? ensureEmailMeetingLocationOffer(reply, language, { askDateTime: true })
        : ensureMeetingOffer(reply, language);
      result.offeredMeeting = true;
    }
    result.session = nextSession;
    return result;
  }

  if (persist && nextSession.intake_created_lead_id && nextSession.intake_created_lead_id !== 'playground') {
    const existingLeadNumber = await loadLeadNumber(nextSession.intake_created_lead_id);
    if (!existingLeadNumber) {
      nextSession.intake_created_lead_id = null;
      if (session?.id) {
        try {
          await sessionStore.updateSession(session.id, { intake_created_lead_id: null });
        } catch (error) {
          console.warn('Intake could not clear a missing lead id:', error.message);
        }
      }
    }
  }

  if (persist && shouldCreateIntakeLead({ session: nextSession, output, categoryConfig, handedOver, messages, categoryName, allowBeforeHandover, channel })) {
    try {
      result.lead = await createLead({
        conversation,
        session: nextSession,
        phone,
        messages,
        categoryName,
      });
      if (result.lead?.created && result.lead?.leadId) nextSession.intake_created_lead_id = result.lead.leadId;
      else if (result.lead?.leadId && !result.lead?.skipped) nextSession.intake_created_lead_id = result.lead.leadId;
    } catch (error) {
      console.warn('WhatsApp intake lead create failed:', error.message);
    }
  } else if (!persist && shouldCreateIntakeLead({ session: nextSession, output, categoryConfig, handedOver, messages, categoryName, allowBeforeHandover, channel })) {
    nextSession.intake_created_lead_id = nextSession.intake_created_lead_id || 'playground';
    result.lead = { created: true, leadId: 'playground', simulated: true };
  }

  const leadId = nextSession.intake_created_lead_id;
  const leadNumber = result.lead?.leadNumber || (persist ? await loadLeadNumber(leadId) : null);

  const bookingTimezone = country?.timezone
    || meetingRequest.timezone
    || nextSession.client_timezone
    || ((location === 'Ramat Gan Office' || (isHebrewLanguage(language) && location === 'Teams' && !saidAbroad))
      ? 'Asia/Jerusalem'
      : null);
  const slotTimezone = bookingTimezone
    || (isHebrewLanguage(language) && !saidAbroad ? 'Asia/Jerusalem' : null);
  if (eligible && leadId && persist && leadNumber && slotTimezone) {
    result.slots = await upcomingWorkingDaySlots(leadNumber, slotTimezone);
  }

  if (meetingRequest.confirmed && eligible && leadId && country?.needsCity) {
    result.reply = ensureMeetingCityQuestion(reply, language, country.iso);
    if (channel !== 'email') result.reply = keepOneMeetingQuestion(result.reply);
    result.session = nextSession;
    return result;
  }

  if (meetingRequest.confirmed && eligible && leadId && locationStep === 'office_or_online') {
    result.reply = ensureMeetingLocationQuestion(reply, language);
    if (channel !== 'email') result.reply = keepOneMeetingQuestion(result.reply);
    result.session = nextSession;
    return result;
  }

  if (meetingRequest.confirmed && eligible && leadId && locationStep === 'israel_presence') {
    result.reply = ensureIsraelPresenceQuestion(reply, language);
    result.session = nextSession;
    return result;
  }

  if (eligible && leadId && meetingRequest.availability?.window && location && (country?.timezone || location === 'Ramat Gan Office' || bookingTimezone)) {
    const zone = bookingTimezone || country?.timezone || nextSession.client_timezone || 'Asia/Jerusalem';
    if (persist) {
      const offers = meetingRequest.availability?.anytime
        ? await upcomingWorkingDaySlots(leadNumber || leadId, zone).catch(() => result.slots || [])
        : await officeSlotsForAvailability(leadNumber || leadId, zone, meetingRequest.availability).catch(() => []);
      result.slots = offers?.length ? offers : (result.slots || []);
      result.reply = meetingAvailabilityReply(language, { offers: result.slots, timezone: zone });
    } else {
      result.reply = ensureMeetingDateTimeQuestion(reply, language, result.slots);
    }
    result.session = nextSession;
    return result;
  }

  if (eligible && leadId && meetingRequest.clientGaveTime && !meetingRequest.clientGaveDate && location && (country?.timezone || location === 'Ramat Gan Office')) {
    result.reply = ensureMeetingDateQuestion(reply, language, meetingRequest.time);
    result.session = nextSession;
    return result;
  }

  if (eligible && leadId && meetingRequest.clientGaveDate && !meetingRequest.clientGaveTime && location && (country?.timezone || location === 'Ramat Gan Office')) {
    result.reply = ensureMeetingTimeQuestion(reply, language, formatMeetingDate(meetingRequest.date, language));
    result.session = nextSession;
    return result;
  }

  if (nextSession.intake_meeting_id && nextSession.intake_meeting_id !== 'playground') {
    const currentTurnAboutMeeting = Boolean(
      normalizeMeetingTime(inboundText)
      || normalizeMeetingDate(inboundText, { timezone: country?.timezone || nextSession.client_timezone || 'Asia/Jerusalem' })
      || clientAskedForMeeting(inboundText)
      || clientAskedToBookMeeting(inboundText)
      || /^(ok|okay|ok\?|sure)[\s?!.]*$/i.test(String(inboundText || '').trim())
    );
    if (currentTurnAboutMeeting) {
      const existing = persist ? await loadMeetingById(nextSession.intake_meeting_id) : null;
      if (existing || !persist) {
        result.meeting = { booked: true, skipped: 'already_booked', meeting: existing || meetingRequest };
        result.reply = bookedMeetingReply(language, existing, {
          date: meetingRequest.date,
          time: meetingRequest.time,
          location: location || nextSession.meeting_location,
          timezone: country?.timezone || nextSession.client_timezone || existing?.client_booking_timezone || null,
        });
      }
    }
    result.session = nextSession;
    return result;
  }

  if (meetingRequest.confirmed && eligible && leadId && bookingTimezone && location) {
    meetingRequest.timezone = meetingRequest.timezone || bookingTimezone;
    if (!meetingRequest.country && (location === 'Ramat Gan Office' || bookingTimezone === 'Asia/Jerusalem')) {
      meetingRequest.country = 'IL';
    }
    if (persist) {
      const zone = bookingTimezone || 'Asia/Jerusalem';
      const storedWhen = jerusalemMeetingWhen(meetingRequest.date, meetingRequest.time, zone);
      try {
        const leadRef = leadNumber || leadId;
        const alreadyCreated = await findLeadMeetingAt({
          leadId,
          date: storedWhen.date,
          time: storedWhen.time,
        });
        if (alreadyCreated) {
          nextSession.intake_meeting_id = alreadyCreated.id;
          result.meeting = { booked: true, skipped: 'already_booked', meeting: alreadyCreated };
          result.reply = bookedMeetingReply(language, alreadyCreated, meetingRequest);
          result.session = nextSession;
          return result;
        }
        const available = await clientSlotAvailable(leadRef, meetingRequest.date, meetingRequest.time, zone);
        if (!available) {
          const offers = await offeredSlotsForDate(leadRef, meetingRequest.date, zone).catch(() => []);
          result.slots = offers;
          result.reply = meetingUnavailableReply(language, {
            date: meetingRequest.date,
            time: meetingRequest.time,
            offers: result.slots,
            timezone: zone,
          });
          result.session = nextSession;
          return result;
        }
        result.meeting = await bookIntakeMeeting({
          session: nextSession,
          leadNumber,
          leadId,
          meeting: meetingRequest,
          notes: nextSession.inquiry_summary || (channel === 'email' ? 'Booked via Email intake' : 'Booked via WhatsApp intake'),
          sessionStore,
        });
        if (result.meeting?.booked) {
          nextSession.intake_meeting_id = result.meeting.meeting?.id || nextSession.intake_meeting_id;
          result.reply = bookedMeetingReply(language, result.meeting.meeting, {
            date: meetingRequest.date,
            time: meetingRequest.time,
            location,
            timezone: zone,
          });
        }
      } catch (error) {
        console.warn('WhatsApp intake meeting booking failed:', error.message);
        const created = await findLeadMeetingAt({
          leadId,
          date: storedWhen.date,
          time: storedWhen.time,
        }).catch(() => null);
        if (created) {
          nextSession.intake_meeting_id = created.id;
          result.meeting = { booked: true, meeting: created, recovered: true };
          result.reply = bookedMeetingReply(language, created, meetingRequest);
          result.session = nextSession;
          return result;
        }
        const offers = await offeredSlotsForDate(
          leadNumber || leadId,
          meetingRequest.date,
          zone,
        ).catch(() => []);
        result.slots = offers;
        result.reply = meetingUnavailableReply(language, {
          date: meetingRequest.date,
          time: meetingRequest.time,
          offers,
          timezone: zone,
        });
      }
    } else {
      nextSession.intake_meeting_id = 'playground';
      result.meeting = { booked: true, simulated: true, meeting: meetingRequest };
      result.reply = bookedMeetingReply(language, meetingRequest, meetingRequest);
    }
    if (!result.meeting?.booked) {
      result.reply = result.slots?.length
        ? meetingAvailabilityReply(language, { offers: result.slots, timezone: bookingTimezone })
        : stripModelBookingConfirm(result.reply || reply);
      if (!String(result.reply || '').trim()) {
        result.reply = ensureMeetingDateTimeQuestion('', language, result.slots);
      }
    }
    result.session = nextSession;
    return result;
  }

  if (meetingRequest.confirmed && eligible && leadId && (saidAbroad || !isHebrewLanguage(language)) && !country?.iso && location !== 'Ramat Gan Office') {
    result.reply = ensureMeetingPlaceQuestion(reply, language);
    if (channel !== 'email') result.reply = keepOneMeetingQuestion(result.reply);
    result.session = nextSession;
    return result;
  }

  if (meetingRequest.confirmed && eligible && leadId && country?.iso && !country?.timezone) {
    result.reply = ensureMeetingCityQuestion(reply, language, country.iso);
    result.session = nextSession;
    return result;
  }

  if (!result.meeting?.booked) {
    result.reply = stripModelBookingConfirm(result.reply || reply);
    const canAttachSlots = channel === 'email' || Boolean(location);
    if (bookingInProgress && result.slots?.length && !hasMeetingSlotOffers(result.reply) && canAttachSlots) {
      result.reply = channel === 'email' && !location
        ? ensureEmailMeetingLocationOffer(result.reply, language, { askDateTime: true, slotOffers: result.slots })
        : ensureMeetingSlotOffers(result.reply, language, result.slots, { keepQuestions: true });
    }
    if (!String(result.reply || '').trim()) {
      result.reply = result.slots?.length && canAttachSlots
        ? meetingAvailabilityReply(language, { offers: result.slots, timezone: bookingTimezone })
        : (bookingInProgress ? ensureMeetingDateTimeQuestion('', language) : '');
    }
  }

  if (!bookingInProgress && shouldOfferIntakeMeeting({ session: nextSession, output, categoryConfig, handedOver, messages, categoryName, allowBeforeHandover, channel })) {
    result.reply = channel === 'email'
      ? ensureEmailMeetingLocationOffer(result.reply || reply, language, { askDateTime: true, slotOffers: result.slots })
      : ensureMeetingOffer(result.reply || reply, language);
    if (result.slots?.length && !hasMeetingSlotOffers(result.reply) && (channel === 'email' || location)) {
      result.reply = channel === 'email'
        ? ensureEmailMeetingLocationOffer(result.reply, language, { askDateTime: true, slotOffers: result.slots })
        : ensureMeetingSlotOffers(result.reply, language, result.slots, { keepQuestions: true });
    }
    result.offeredMeeting = true;
    if (persist) {
      try {
        await sessionStore.updateSession(session.id, { meeting_offer_asked_at: new Date().toISOString() });
      } catch (error) {
        console.warn('WhatsApp intake could not store meeting offer:', error.message);
      }
    }
    nextSession.meeting_offer_asked_at = new Date().toISOString();
  }

  result.session = nextSession;
  return result;
}

module.exports = {
  runIntakeCrmActions,
};
