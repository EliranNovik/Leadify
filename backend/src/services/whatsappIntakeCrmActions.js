const {
  handoverAlreadySaid,
  categoryLooksEligible,
  shouldCreateIntakeLead,
  shouldOfferIntakeMeeting,
  clientAskedForMeeting,
  clientAskedMeetingCost,
  clientAskedToBookMeeting,
  farFetchedMeetingReply,
  meetingBookedReply,
  meetingUnavailableReply,
  ensureMeetingCostAnswer,
  ensureMeetingOffer,
  parseMeetingRequest,
  asksTimezone,
  stripTimezoneAsk,
  ensureMeetingPlaceQuestion,
  ensureMeetingCityQuestion,
  ensureMeetingDateTimeQuestion,
  ensureMeetingLocationQuestion,
  parseMeetingLocationChoice,
  stripModelBookingConfirm,
  asksMeetingLocation,
  asksMeetingPlace,
  asksMeetingCity,
} = require('../lib/whatsappIntakeActions');
const { resolveClientPlace } = require('../lib/whatsappIntakePlace');
const { createIntakeLead } = require('./whatsappIntakeLeadService');
const { bookIntakeMeeting, upcomingOfficeSlots, clientSlotAvailable, offeredSlotsForDate } = require('./whatsappIntakeMeetingService');
const { resolveMeetingWhen } = require('../lib/whatsappIntakeMeetingTime');
const store = require('./whatsappIntakeStore');
const { conversationLanguage } = require('../lib/whatsappIntakeFormat');

async function loadLeadNumber(leadId) {
  if (!leadId) return null;
  const supabase = require('../config/supabase');
  const { data } = await supabase.from('leads').select('lead_number').eq('id', leadId).maybeSingle();
  return data?.lead_number || null;
}

function clientAcceptedMeeting(text) {
  return /^(yes|yes please|sure|ok|okay|please|כן|בטח|אשמח|כן בבקשה)[\s!.]*$/i.test(String(text || '').trim());
}

function meetingBookingInProgress({ session, inboundText, meetingRequest, reply, askedToBook }) {
  if (session?.intake_meeting_id) return false;
  if (askedToBook || meetingRequest.requested) return true;
  if (asksTimezone(reply) || asksMeetingLocation(reply) || asksMeetingPlace(reply) || asksMeetingCity(reply) || /(date and time|תאריך ושעה)/i.test(String(reply || ''))) return true;
  return Boolean(session?.meeting_offer_asked_at && clientAcceptedMeeting(inboundText));
}

async function persistClientCountry(session, countryIso, persist) {
  if (!persist || !session?.id || !countryIso || session.client_country === countryIso) return;
  try {
    await store.updateSession(session.id, { client_country: countryIso });
  } catch (error) {
    console.warn('WhatsApp intake could not store client country:', error.message);
  }
}

async function persistClientPlace(session, place, persist) {
  if (!persist || !session?.id || !place) return;
  const patch = {};
  if (place.city && session.client_city !== place.city) patch.client_city = place.city;
  if (place.timezone && session.client_timezone !== place.timezone) patch.client_timezone = place.timezone;
  if (!Object.keys(patch).length) return;
  try {
    await store.updateSession(session.id, patch);
  } catch (error) {
    console.warn('WhatsApp intake could not store client place:', error.message);
  }
}

async function persistMeetingLocation(session, location, persist) {
  if (!persist || !session?.id || !location || session.meeting_location === location) return;
  try {
    await store.updateSession(session.id, { meeting_location: location });
  } catch (error) {
    console.warn('WhatsApp intake could not store meeting location:', error.message);
  }
}

function lastAssistantAskedLocation(messages) {
  for (let index = (messages || []).length - 1; index >= 0; index -= 1) {
    if (String(messages[index]?.direction || '') !== 'out') continue;
    return asksMeetingLocation(messages[index]?.message || messages[index]?.text || '');
  }
  return false;
}

function resolveMeetingLocation({ session, output, inboundText, messages, countryIso }) {
  if (countryIso && countryIso !== 'IL') return 'Teams';
  const allowOfficeAlias = lastAssistantAskedLocation(messages);
  const candidates = [
    { text: output?.meeting?.location, allowOfficeAlias: true },
    { text: output?.meeting?.meeting_location, allowOfficeAlias: true },
    { text: session?.meeting_location, allowOfficeAlias: true },
    { text: inboundText, allowOfficeAlias },
  ];
  for (let index = (messages || []).length - 1; index >= 0; index -= 1) {
    if (String(messages[index]?.direction || '') !== 'in') continue;
    candidates.push({
      text: messages[index]?.message || messages[index]?.text || messages[index]?.transcript,
      allowOfficeAlias: false,
    });
  }
  for (const candidate of candidates) {
    const location = parseMeetingLocationChoice(candidate.text, { allowOfficeAlias: candidate.allowOfficeAlias });
    if (location) return location;
  }
  return null;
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
}) {
  const optionsPrepareOnly = prepareOnly;
  const language = conversationLanguage(messages, {
    ...session,
    language: session?.language || output?.intake?.language,
  });
  const handedOver = handoverAlreadySaid(session, output);
  const eligible = categoryLooksEligible({ session, output, categoryConfig, messages, categoryName });
  const meetingRequest = parseMeetingRequest(output, inboundText);
  const askedCost = clientAskedMeetingCost(inboundText, session);
  const askedToBook = clientAskedToBookMeeting(inboundText) || (meetingRequest.requested && !askedCost);
  let reply = stripTimezoneAsk(String(output?.reply || '').trim());
  let nextSession = { ...session };
  const result = {
    reply,
    lead: null,
    meeting: null,
    slots: [],
    offeredMeeting: false,
  };

  const withCostAnswer = (text) => (askedCost ? ensureMeetingCostAnswer(text, language) : text);
  const country = eligible
    ? await resolveClientPlace({ session: nextSession, output, inboundText, messages })
    : null;
  if (country?.iso) {
    nextSession.client_country = country.iso;
    meetingRequest.country = country.iso;
    meetingRequest.timezone = country.timezone || null;
    meetingRequest.countryName = country.name || country.iso;
    meetingRequest.city = country.city || meetingRequest.city || null;
    if (country.city) nextSession.client_city = country.city;
    if (country.timezone) nextSession.client_timezone = country.timezone;
    await persistClientCountry(session, country.iso, persist && !optionsPrepareOnly);
    await persistClientPlace(session, country, persist && !optionsPrepareOnly);
  }

  const meetingWhen = resolveMeetingWhen({
    output,
    inboundText,
    messages,
    timezone: country?.timezone || nextSession.client_timezone || 'Asia/Jerusalem',
  });
  if (meetingWhen.date) meetingRequest.date = meetingWhen.date;
  if (meetingWhen.time) meetingRequest.time = meetingWhen.time;
  if (meetingWhen.confirmed) {
    meetingRequest.requested = true;
    meetingRequest.confirmed = true;
  }

  const location = country?.iso
    ? resolveMeetingLocation({ session: nextSession, output, inboundText, messages, countryIso: country.iso })
    : null;
  if (location) {
    nextSession.meeting_location = location;
    meetingRequest.location = location;
    await persistMeetingLocation(session, location, persist && !optionsPrepareOnly);
  }

  const bookingInProgress = eligible && meetingBookingInProgress({
    session: nextSession,
    inboundText,
    meetingRequest,
    reply,
    askedToBook,
  });

  if (!eligible && (askedToBook || clientAskedForMeeting(inboundText) || /(date and time|תאריך ושעה)/i.test(reply))) {
    result.reply = withCostAnswer(farFetchedMeetingReply(language));
    result.session = nextSession;
    return result;
  }

  if (!handedOver) {
    result.reply = withCostAnswer(reply);
    result.session = nextSession;
    return result;
  }

  reply = withCostAnswer(reply);
  if (bookingInProgress && !country?.iso) {
    reply = ensureMeetingPlaceQuestion(reply, language);
  } else if (bookingInProgress && country?.needsCity) {
    reply = ensureMeetingCityQuestion(reply, language, country.iso);
  } else if (bookingInProgress && country?.iso === 'IL' && !location) {
    reply = ensureMeetingLocationQuestion(reply, language);
  } else if (bookingInProgress && country?.timezone && location && !meetingRequest.confirmed) {
    reply = ensureMeetingDateTimeQuestion(reply, language);
  }
  result.reply = reply;

  if (optionsPrepareOnly) {
    if (!bookingInProgress && shouldOfferIntakeMeeting({ session: nextSession, output, categoryConfig, handedOver, messages, categoryName })) {
      result.reply = ensureMeetingOffer(reply, language);
      result.offeredMeeting = true;
    }
    result.session = nextSession;
    return result;
  }

  if (persist && shouldCreateIntakeLead({ session: nextSession, output, categoryConfig, handedOver, messages, categoryName })) {
    try {
      result.lead = await createIntakeLead({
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
  } else if (!persist && shouldCreateIntakeLead({ session: nextSession, output, categoryConfig, handedOver, messages, categoryName })) {
    nextSession.intake_created_lead_id = nextSession.intake_created_lead_id || 'playground';
    result.lead = { created: true, leadId: 'playground', simulated: true };
  }

  const leadId = nextSession.intake_created_lead_id;
  const leadNumber = result.lead?.leadNumber || (persist ? await loadLeadNumber(leadId) : null);

  if (eligible && leadId && persist && leadNumber && country?.timezone) {
    result.slots = await upcomingOfficeSlots(leadNumber, country.timezone);
  }

  if (meetingRequest.confirmed && eligible && leadId && country?.needsCity) {
    result.reply = ensureMeetingCityQuestion(reply, language, country.iso);
    result.session = nextSession;
    return result;
  }

  if (meetingRequest.confirmed && eligible && leadId && country?.iso && !location) {
    result.reply = ensureMeetingLocationQuestion(reply, language);
    result.session = nextSession;
    return result;
  }

  if (meetingRequest.confirmed && eligible && leadId && country?.timezone && location) {
    const confirmation = meetingBookedReply(language, {
      date: meetingRequest.date,
      time: meetingRequest.time,
      location,
    });
    const prior = stripModelBookingConfirm(reply);
    if (persist) {
      try {
        const leadRef = leadNumber || leadId;
        const available = await clientSlotAvailable(leadRef, meetingRequest.date, meetingRequest.time, country.timezone);
        if (!available) {
          const offers = await offeredSlotsForDate(leadRef, meetingRequest.date, country.timezone);
          result.slots = offers;
          const offer = offers[0];
          result.reply = meetingUnavailableReply(language, {
            date: meetingRequest.date,
            time: meetingRequest.time,
            offers: offer ? offer.times.map((slot) => `${offer.date} ${slot}`) : [],
          });
          result.session = nextSession;
          return result;
        }
        result.meeting = await bookIntakeMeeting({
          session: nextSession,
          leadNumber,
          leadId,
          meeting: meetingRequest,
          notes: nextSession.inquiry_summary,
        });
        if (result.meeting?.booked) {
          nextSession.intake_meeting_id = result.meeting.meeting?.id || nextSession.intake_meeting_id;
          result.reply = [prior, confirmation].filter(Boolean).join('\n\n');
        }
      } catch (error) {
        console.warn('WhatsApp intake meeting booking failed:', error.message);
        const offers = result.slots[0]
          ? result.slots
          : await offeredSlotsForDate(leadNumber || leadId, meetingRequest.date, country.timezone).catch(() => []);
        const offer = offers[0];
        result.reply = meetingUnavailableReply(language, {
          date: meetingRequest.date,
          time: meetingRequest.time,
          offers: offer ? offer.times.map((slot) => `${offer.date} ${slot}`) : [],
        });
      }
    } else {
      nextSession.intake_meeting_id = 'playground';
      result.meeting = { booked: true, simulated: true, meeting: meetingRequest };
      result.reply = [prior, confirmation].filter(Boolean).join('\n\n');
    }
    result.session = nextSession;
    return result;
  }

  if (meetingRequest.confirmed && eligible && leadId && !country?.iso) {
    result.reply = ensureMeetingPlaceQuestion(reply, language);
    result.session = nextSession;
    return result;
  }

  if (meetingRequest.confirmed && eligible && leadId && country?.iso && !country?.timezone) {
    result.reply = ensureMeetingCityQuestion(reply, language, country.iso);
    result.session = nextSession;
    return result;
  }

  if (!bookingInProgress && shouldOfferIntakeMeeting({ session: nextSession, output, categoryConfig, handedOver, messages, categoryName })) {
    result.reply = ensureMeetingOffer(reply, language);
    result.offeredMeeting = true;
    if (persist) {
      try {
        await store.updateSession(session.id, { meeting_offer_asked_at: new Date().toISOString() });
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
