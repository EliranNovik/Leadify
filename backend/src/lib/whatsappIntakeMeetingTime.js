const { DateTime } = require('luxon');

function padTime(hour, minute) {
  return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
}

function normalizeMeetingTime(value) {
  const raw = String(value || '').trim().toLowerCase();
  if (!raw) return null;
  const ampm = raw.match(/\b(\d{1,2})(?::([0-5]\d))?\s*(am|pm)\b/);
  if (ampm) {
    let hour = Number(ampm[1]);
    const minute = Number(ampm[2] || 0);
    if (hour < 1 || hour > 12) return null;
    if (ampm[3] === 'pm' && hour !== 12) hour += 12;
    if (ampm[3] === 'am' && hour === 12) hour = 0;
    return padTime(hour, minute);
  }
  const match = raw.match(/\b([01]?\d|2[0-3])[:.]([0-5]\d)\b/);
  if (!match) return null;
  return padTime(Number(match[1]), Number(match[2]));
}

function normalizeMeetingDate(value, { timezone = 'Asia/Jerusalem', now = null } = {}) {
  const raw = String(value || '').trim();
  if (!raw) return null;
  const zone = timezone || 'Asia/Jerusalem';
  const current = now ? DateTime.fromISO(now, { zone }) : DateTime.now().setZone(zone);
  if (!current.isValid) return null;

  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw;

  const lower = raw.toLowerCase();
  if (/\b(today|היום)\b/i.test(raw)) return current.toFormat('yyyy-MM-dd');
  if (/\b(tomorrow|tmrw|מחר)\b/i.test(raw)) return current.plus({ days: 1 }).toFormat('yyyy-MM-dd');

  const iso = DateTime.fromISO(raw, { zone });
  if (iso.isValid && /^\d{4}-\d{2}-\d{2}/.test(raw)) return iso.toFormat('yyyy-MM-dd');

  const dmy = raw.match(/\b(\d{1,2})[./-](\d{1,2})[./-](\d{4})\b/);
  if (dmy) {
    const parsed = DateTime.fromObject({
      day: Number(dmy[1]),
      month: Number(dmy[2]),
      year: Number(dmy[3]),
    }, { zone });
    if (parsed.isValid) return parsed.toFormat('yyyy-MM-dd');
  }

  const named = DateTime.fromFormat(raw.replace(/,/g, ''), 'cccc d LLLL yyyy', { zone, locale: 'en' });
  if (named.isValid) return named.toFormat('yyyy-MM-dd');
  const namedNoYear = DateTime.fromFormat(`${raw.replace(/,/g, '')} ${current.year}`, 'cccc d LLLL yyyy', { zone, locale: 'en' });
  if (namedNoYear.isValid) return namedNoYear.toFormat('yyyy-MM-dd');
  const dayMonth = DateTime.fromFormat(`${raw.replace(/,/g, '')} ${current.year}`, 'd LLLL yyyy', { zone, locale: 'en' });
  if (dayMonth.isValid) return dayMonth.toFormat('yyyy-MM-dd');

  if (/\b(sunday|monday|tuesday|wednesday|thursday|friday|saturday)\b/.test(lower)) {
    const weekday = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday']
      .findIndex((day) => lower.includes(day));
    if (weekday >= 0) {
      const target = weekday === 0 ? 7 : weekday;
      let candidate = current.startOf('day');
      const delta = (target - candidate.weekday + 7) % 7;
      candidate = candidate.plus({ days: delta === 0 ? 7 : delta });
      return candidate.toFormat('yyyy-MM-dd');
    }
  }

  return null;
}

function collectMeetingTexts({ output, inboundText, messages }) {
  const texts = [
    inboundText,
    output?.meeting?.date && output?.meeting?.time
      ? `${output.meeting.date} ${output.meeting.time}`
      : null,
    output?.meeting?.date,
    output?.meeting?.time,
  ];
  for (let index = (messages || []).length - 1; index >= 0; index -= 1) {
    if (String(messages[index]?.direction || '') !== 'in') continue;
    texts.push(messages[index]?.message || messages[index]?.text || messages[index]?.transcript);
  }
  return texts.filter(Boolean);
}

function resolveMeetingWhen({ output, inboundText, messages, timezone, now = null } = {}) {
  const meeting = output?.meeting && typeof output.meeting === 'object' ? output.meeting : {};
  let date = normalizeMeetingDate(meeting.date, { timezone, now });
  let time = normalizeMeetingTime(meeting.time);
  const texts = collectMeetingTexts({ output, inboundText, messages });

  if (!date || !time) {
    for (const text of texts) {
      if (!date) date = normalizeMeetingDate(text, { timezone, now });
      if (!time) time = normalizeMeetingTime(text);
      if (date && time) break;
    }
  }

  const clientGaveWhen = Boolean(normalizeMeetingTime(inboundText) || normalizeMeetingDate(inboundText, { timezone, now }));
  const modelConfirmed = meeting.confirmed === true || meeting.book === true || meeting.requested === true;
  return {
    date,
    time,
    confirmed: Boolean(date && time && (modelConfirmed || clientGaveWhen || (meeting.date && meeting.time))),
  };
}

function intervalSlotTimes(slots, intervalMinutes = 30) {
  const interval = Number(intervalMinutes) > 0 ? Number(intervalMinutes) : 30;
  return (slots || []).filter((time) => {
    const minute = Number(String(time).slice(3, 5));
    return Number.isFinite(minute) && minute % interval === 0;
  });
}

function clientFriendlySlotTimes(slots) {
  return (slots || []).filter((time) => {
    const hour = Number(String(time).slice(0, 2));
    const minute = Number(String(time).slice(3, 5));
    if (!Number.isFinite(hour) || !Number.isFinite(minute)) return false;
    const total = hour * 60 + minute;
    return total >= 8 * 60 && total <= 20 * 60;
  });
}

function pickOfferedSlotTimes(slots, limit = 6) {
  const intervalTimes = intervalSlotTimes(clientFriendlySlotTimes(slots));
  if (intervalTimes.length <= limit) return intervalTimes;
  const picks = [];
  const lastIndex = intervalTimes.length - 1;
  for (let i = 0; i < limit; i += 1) {
    const index = Math.round((i * lastIndex) / (limit - 1));
    const time = intervalTimes[index];
    if (time && !picks.includes(time)) picks.push(time);
  }
  return picks;
}

module.exports = {
  normalizeMeetingTime,
  normalizeMeetingDate,
  resolveMeetingWhen,
  intervalSlotTimes,
  pickOfferedSlotTimes,
  clientFriendlySlotTimes,
};
