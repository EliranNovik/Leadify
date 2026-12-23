const { DateTime } = require('luxon');
const { pickOfferedSlotTimes } = require('../lib/whatsappIntakeMeetingTime');
const store = require('./whatsappIntakeStore');

function bookingApi() {
  return require('./clientBookingService');
}

function normalizeSlotTime(value) {
  return String(value || '').trim().slice(0, 5);
}

async function upcomingOfficeSlots(leadRef, timezone, days = 5) {
  const slots = [];
  const zone = timezone || 'Asia/Jerusalem';
  let cursor = DateTime.now().setZone(zone).startOf('day');
  for (let i = 0; i < days; i += 1) {
    const date = cursor.plus({ days: i }).toFormat('yyyy-MM-dd');
    try {
      const result = await bookingApi().getOfficeAvailableSlots(leadRef, date, zone);
      const times = pickOfferedSlotTimes((result.slots || []).map(normalizeSlotTime), 6);
      if (times.length) slots.push({ date, times, timezone: result.timezone || zone });
    } catch (error) {
      console.warn('WhatsApp intake slot lookup failed:', error.message);
    }
    if (slots.length >= 3) break;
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
  const sameDayTimes = pickOfferedSlotTimes((sameDay.slots || []).map(normalizeSlotTime), 6);
  if (sameDayTimes.length) return [{ date, times: sameDayTimes, timezone: sameDay.timezone || timezone }];
  return upcomingOfficeSlots(leadRef, timezone, 5);
}

async function bookIntakeMeeting({ session, leadNumber, leadId, meeting, notes }) {
  if (session?.intake_meeting_id) {
    return { booked: false, skipped: 'already_booked', meetingId: session.intake_meeting_id };
  }
  const leadRef = leadNumber || leadId;
  if (!leadRef) throw new Error('Lead is required before booking a meeting');
  if (!meeting?.country) throw new Error('Client country is required before booking a meeting');
  if (!meeting?.timezone) throw new Error('Client city is required before booking a meeting');
  if (!meeting?.location) throw new Error('Meeting location is required before booking a meeting');
  const result = await bookingApi().createOfficeMeeting({
    lead_ref: leadRef,
    date: meeting.date,
    time: meeting.time,
    client_timezone: meeting.timezone || null,
    country: meeting.country,
    meeting_location: meeting.location,
    notes: notes || 'Booked via WhatsApp intake',
  });
  try {
    await store.updateSession(session.id, { intake_meeting_id: result.meeting?.id || null });
  } catch (error) {
    console.warn('WhatsApp intake could not store meeting id:', error.message);
  }
  return { booked: true, meeting: result.meeting, warnings: result.warnings };
}

module.exports = {
  upcomingOfficeSlots,
  clientSlotAvailable,
  offeredSlotsForDate,
  bookIntakeMeeting,
};
