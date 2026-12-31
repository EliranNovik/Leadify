const { DateTime } = require('luxon');
const { pickOfferedSlotTimes, filterSlotsForAvailability } = require('../lib/whatsappIntakeMeetingTime');
const { clientLocalToJerusalem } = require('../lib/bookingTimezone');
const store = require('./whatsappIntakeStore');

function bookingApi() {
  return require('./clientBookingService');
}

function normalizeSlotTime(value) {
  return String(value || '').trim().slice(0, 5);
}

const MAX_OFFERED_SLOTS = 6;
const OFFER_WORKING_DAYS = 2;
const TIMES_PER_WORKING_DAY = 3;
const WORKING_DAY_LOOKAHEAD = 14;

async function upcomingOfficeSlots(leadRef, timezone, days = 5) {
  const slots = [];
  const zone = timezone || 'Asia/Jerusalem';
  let cursor = DateTime.now().setZone(zone).startOf('day');
  let remaining = MAX_OFFERED_SLOTS;
  for (let i = 0; i < days && remaining > 0; i += 1) {
    const date = cursor.plus({ days: i }).toFormat('yyyy-MM-dd');
    try {
      const result = await bookingApi().getOfficeAvailableSlots(leadRef, date, zone);
      const times = pickOfferedSlotTimes((result.slots || []).map(normalizeSlotTime), remaining);
      if (times.length) {
        slots.push({ date, times, timezone: result.timezone || zone });
        remaining -= times.length;
      }
    } catch (error) {
      console.warn('WhatsApp intake slot lookup failed:', error.message);
    }
  }
  return slots;
}

async function upcomingWorkingDaySlots(leadRef, timezone, {
  workingDays = OFFER_WORKING_DAYS,
  timesPerDay = TIMES_PER_WORKING_DAY,
  skipToday = true,
} = {}) {
  const slots = [];
  const zone = timezone || 'Asia/Jerusalem';
  let cursor = DateTime.now().setZone(zone).startOf('day');
  if (skipToday) cursor = cursor.plus({ days: 1 });
  for (let i = 0; i < WORKING_DAY_LOOKAHEAD && slots.length < workingDays; i += 1) {
    const date = cursor.plus({ days: i }).toFormat('yyyy-MM-dd');
    try {
      const result = await bookingApi().getOfficeAvailableSlots(leadRef, date, zone);
      const times = pickOfferedSlotTimes((result.slots || []).map(normalizeSlotTime), timesPerDay);
      if (times.length) {
        slots.push({ date, times, timezone: result.timezone || zone });
      }
    } catch (error) {
      console.warn('WhatsApp intake slot lookup failed:', error.message);
    }
  }
  return slots;
}

async function clientSlotAvailable(leadRef, date, time, timezone) {
  const result = await bookingApi().getOfficeAvailableSlots(leadRef, date, timezone);
  const wanted = normalizeSlotTime(time);
  return (result.slots || []).map(normalizeSlotTime).includes(wanted);
}

async function offeredSlotsForDate(leadRef, date, timezone) {
  const sameDay = await bookingApi().getOfficeAvailableSlots(leadRef, date, timezone);
  const sameDayTimes = pickOfferedSlotTimes((sameDay.slots || []).map(normalizeSlotTime), MAX_OFFERED_SLOTS);
  if (sameDayTimes.length) return [{ date, times: sameDayTimes, timezone: sameDay.timezone || timezone }];
  return upcomingOfficeSlots(leadRef, timezone, 5);
}

function nextWeekDates(timezone, now = null) {
  const zone = timezone || 'Asia/Jerusalem';
  const current = now ? DateTime.fromISO(now, { zone }) : DateTime.now().setZone(zone);
  const daysUntilSunday = current.weekday === 7 ? 7 : 7 - current.weekday;
  const start = current.plus({ days: daysUntilSunday }).startOf('day');
  return Array.from({ length: 5 }, (_, index) => start.plus({ days: index }).toFormat('yyyy-MM-dd'));
}

async function officeSlotsForAvailability(leadRef, timezone, availability, now = null) {
  const zone = timezone || 'Asia/Jerusalem';
  const dates = availability?.nextWeek
    ? nextWeekDates(zone, now)
    : (availability?.dates || []);
  const offers = [];
  let remaining = MAX_OFFERED_SLOTS;
  const lookupDates = dates.length
    ? dates
    : Array.from({ length: 7 }, (_, index) => DateTime.now().setZone(zone).plus({ days: index }).toFormat('yyyy-MM-dd'));

  for (const date of lookupDates) {
    if (remaining <= 0) break;
    try {
      const result = await bookingApi().getOfficeAvailableSlots(leadRef, date, zone);
      const rawTimes = (result.slots || []).map(normalizeSlotTime);
      const windowTimes = availability?.window
        ? (filterSlotsForAvailability([{ date, times: rawTimes }], { ...availability, dates: dates.length ? dates : availability?.dates })[0]?.times || [])
        : rawTimes;
      const times = pickOfferedSlotTimes(windowTimes, remaining);
      if (times.length) {
        offers.push({ date, times, timezone: result.timezone || zone });
        remaining -= times.length;
      }
    } catch (error) {
      console.warn('WhatsApp intake slot lookup failed:', error.message);
    }
  }

  const filtered = filterSlotsForAvailability(offers, { ...availability, dates: dates.length ? dates : availability?.dates });
  if (filtered.length) {
    let used = 0;
    return filtered.map((offer) => {
      const times = offer.times.slice(0, Math.max(0, MAX_OFFERED_SLOTS - used));
      used += times.length;
      return { ...offer, times };
    }).filter((offer) => offer.times.length);
  }
  return upcomingOfficeSlots(leadRef, zone, 7);
}

async function loadMeetingById(meetingId) {
  if (!meetingId || meetingId === 'playground') return null;
  const supabase = require('../config/supabase');
  const { data } = await supabase
    .from('meetings')
    .select('id, meeting_date, meeting_time, meeting_location, status, client_id, legacy_lead_id, client_booking_timezone')
    .eq('id', meetingId)
    .maybeSingle();
  if (!data || String(data.status || '').toLowerCase() === 'canceled') return null;
  return data;
}

async function findLeadMeetingAt({ leadId, date, time }) {
  if (!leadId || leadId === 'playground' || !date) return null;
  const supabase = require('../config/supabase');
  const wanted = normalizeSlotTime(time);
  const { data } = await supabase
    .from('meetings')
    .select('id, meeting_date, meeting_time, meeting_location, status, client_id, client_booking_timezone')
    .eq('client_id', leadId)
    .eq('meeting_date', date)
    .or('status.is.null,status.neq.canceled')
    .order('id', { ascending: false })
    .limit(8);
  return (data || []).find((row) => !wanted || normalizeSlotTime(row.meeting_time) === wanted) || null;
}

async function bookIntakeMeeting({ session, leadNumber, leadId, meeting, notes, sessionStore = store }) {
  if (session?.intake_meeting_id) {
    const existing = await loadMeetingById(session.intake_meeting_id);
    return {
      booked: Boolean(existing),
      skipped: 'already_booked',
      meetingId: session.intake_meeting_id,
      meeting: existing,
    };
  }
  const storedWhen = clientLocalToJerusalem(meeting?.date, meeting?.time, meeting?.timezone) || {
    date: meeting?.date,
    time: meeting?.time,
  };
  const existing = await findLeadMeetingAt({
    leadId,
    date: storedWhen.date,
    time: storedWhen.time,
  });
  if (existing) {
    try {
      await sessionStore.updateSession(session.id, { intake_meeting_id: existing.id });
    } catch (error) {
      console.warn('WhatsApp intake could not store meeting id:', error.message);
    }
    return { booked: true, skipped: 'already_booked', meeting: existing };
  }
  const leadRef = leadNumber || leadId;
  if (!leadRef) throw new Error('Lead is required before booking a meeting');
  if (!meeting?.country) throw new Error('Client country is required before booking a meeting');
  if (!meeting?.timezone) throw new Error('Client city is required before booking a meeting');
  if (!meeting?.location) throw new Error('Meeting location is required before booking a meeting');
  try {
    const result = await bookingApi().createOfficeMeeting({
      lead_ref: leadRef,
      date: meeting.date,
      time: meeting.time,
      client_timezone: meeting.timezone || null,
      country: meeting.country,
      meeting_location: meeting.location,
      notes: notes || 'Booked via WhatsApp intake',
      language: session?.language || null,
    });
    try {
      await sessionStore.updateSession(session.id, { intake_meeting_id: result.meeting?.id || null });
    } catch (error) {
      console.warn('WhatsApp intake could not store meeting id:', error.message);
    }
    return { booked: true, meeting: result.meeting, warnings: result.warnings };
  } catch (error) {
    const created = await findLeadMeetingAt({
      leadId,
      date: storedWhen.date,
      time: storedWhen.time,
    });
    if (!created) throw error;
    try {
      await sessionStore.updateSession(session.id, { intake_meeting_id: created.id });
    } catch (storeError) {
      console.warn('WhatsApp intake could not store meeting id:', storeError.message);
    }
    return { booked: true, meeting: created, recovered: true };
  }
}

module.exports = {
  upcomingOfficeSlots,
  upcomingWorkingDaySlots,
  clientSlotAvailable,
  offeredSlotsForDate,
  officeSlotsForAvailability,
  bookIntakeMeeting,
  loadMeetingById,
  findLeadMeetingAt,
};
