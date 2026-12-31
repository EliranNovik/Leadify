const { DateTime } = require('luxon');

function padTime(hour, minute) {
  return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
}

function officeHourFromBareClock(hour) {
  const value = Number(hour);
  if (!Number.isFinite(value) || value < 0 || value > 23) return null;
  if (value >= 1 && value <= 7) return value + 12;
  return value;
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
  if (match) return padTime(Number(match[1]), Number(match[2]));
  if (/(בצהריים|\bnoon\b|\bmidday\b)/i.test(raw) && !/(אחרי|after)\s*(?:השעה\s*)?\d/i.test(raw)) {
    return '12:00';
  }
  const bare = raw.match(/(?:בשעה|השעה|ב-|ב|at|hour)\s*([01]?\d|2[0-3])(?![:.\d/])/i)
    || raw.match(/^([01]?\d|2[0-3])$/);
  if (!bare) return null;
  const hour = officeHourFromBareClock(bare[1]);
  return hour == null ? null : padTime(hour, 0);
}

function normalizeMeetingDate(value, { timezone = 'Asia/Jerusalem', now = null } = {}) {
  const raw = String(value || '').trim();
  if (!raw) return null;
  const zone = timezone || 'Asia/Jerusalem';
  const current = now ? DateTime.fromISO(now, { zone }) : DateTime.now().setZone(zone);
  if (!current.isValid) return null;

  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw;

  const lower = raw.toLowerCase();
  const today = mentionsToday(raw);
  const tomorrow = mentionsTomorrow(raw);
  if (today && tomorrow) return null;
  if (today) return current.toFormat('yyyy-MM-dd');
  if (tomorrow) return current.plus({ days: 1 }).toFormat('yyyy-MM-dd');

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

  const weekdayNames = [
    ['sunday', 'יום ראשון', 'воскресенье', 'неділя', 'الأحد', 'dimanche', 'domingo', 'sonntag'],
    ['monday', 'יום שני', 'понедельник', 'понеділок', 'الاثنين', 'lundi', 'lunes', 'montag', 'segunda'],
    ['tuesday', 'יום שלישי', 'вторник', 'вівторок', 'الثلاثاء', 'mardi', 'martes', 'dienstag', 'terça'],
    ['wednesday', 'יום רביעי', 'среда', 'середа', 'الأربعاء', 'mercredi', 'miércoles', 'mittwoch', 'quarta'],
    ['thursday', 'יום חמישי', 'четверг', 'четвер', 'الخميس', 'jeudi', 'jueves', 'donnerstag', 'quinta'],
    ['friday', 'יום שישי', 'пятница', 'пʼятниця', "п'ятниця", 'الجمعة', 'vendredi', 'viernes', 'freitag', 'sexta'],
    ['saturday', 'יום שבת', 'שבת', 'суббота', 'субота', 'السبت', 'samedi', 'sábado', 'samstag'],
  ];
  const weekday = weekdayNames.findIndex((names) => names.some((name) => (
    /[a-z]/i.test(name) ? new RegExp(`\\b${name}\\b`, 'i').test(raw) : raw.includes(name)
  )));
  if (weekday >= 0) {
    const target = weekday === 0 ? 7 : weekday;
    let candidate = current.startOf('day');
    const delta = (target - candidate.weekday + 7) % 7;
    candidate = candidate.plus({ days: delta === 0 ? 7 : delta });
    return candidate.toFormat('yyyy-MM-dd');
  }

  return null;
}

function mentionsAny(value, latinWords, otherWords) {
  const raw = String(value || '');
  if (latinWords.length && new RegExp(`\\b(?:${latinWords.join('|')})\\b`, 'i').test(raw)) return true;
  return otherWords.some((word) => raw.includes(word));
}

function mentionsToday(value) {
  return mentionsAny(
    value,
    ['today', 'hoy', 'hoje', 'heute'],
    ['היום', 'сегодня', 'сьогодні', 'اليوم', "aujourd'hui", 'aujourd’hui'],
  );
}

function mentionsTomorrow(value) {
  const raw = String(value || '');
  if (/\bmorgen\b/i.test(raw) && !/(guten morgen|am morgen|morgen früh)/i.test(raw)) return true;
  if (/\bmañana\b/i.test(raw) && !/(por la mañana|de la mañana)/i.test(raw)) return true;
  return mentionsAny(
    raw,
    ['tomorrow', 'tmrw', 'demain'],
    ['מחר', 'завтра', 'غدا', 'غداً', 'بكرة', 'بكره', 'amanhã'],
  );
}

function parseAfterTime(value) {
  const raw = String(value || '');
  const match = raw.match(/(?:after|אחרי|после|після|después de|depois de|après|nach|بعد)\s*(?:the\s+)?(?:hour|hora|heure|uhr|שעה|השעה|часа|години|الساعة)?\s*(\d{1,2})(?:[:.]([0-5]\d))?/i);
  if (!match) return null;
  const hour = Number(match[1]);
  const minute = Number(match[2] || 0);
  if (!Number.isFinite(hour) || hour > 23) return null;
  return padTime(hour, minute);
}

function parseMeetingAvailability(value, { timezone = 'Asia/Jerusalem', now = null } = {}) {
  const raw = String(value || '').trim();
  const zone = timezone || 'Asia/Jerusalem';
  const current = now ? DateTime.fromISO(now, { zone }) : DateTime.now().setZone(zone);
  const dates = [];
  if (current.isValid) {
    if (mentionsToday(raw)) dates.push(current.toFormat('yyyy-MM-dd'));
    if (mentionsTomorrow(raw)) dates.push(current.plus({ days: 1 }).toFormat('yyyy-MM-dd'));
    const exactDate = normalizeMeetingDate(raw, { timezone: zone, now });
    if (exactDate && !dates.includes(exactDate)) dates.push(exactDate);
  }
  const afterTime = parseAfterTime(raw);
  const evening = /(evening|tonight|בערב|הערב|שעות הערב|вечером|вечер|ввечері|مساء|soir|noche|abend|noite)/i.test(raw);
  const afternoon = /(?<!good )\bafternoon\b|אחר הצהריים|אחה״צ|אחה"צ|после обеда|пополудни/i.test(raw);
  const morning = /(?<!good )\bmorning\b|בבוקר|утром|вранці/i.test(raw);
  const nextWeek = /(next week|שבוע הבא|следующ\w*\s+недел|наступн\w*\s+тижн|الأسبوع القادم|semaine prochaine|próxima semana|nächste woche|proxima semana)/i.test(raw);
  const exactTime = afterTime ? null : normalizeMeetingTime(raw);
  const window = Boolean(
    dates.length > 1
    || afterTime
    || nextWeek
    || (evening && !exactTime)
    || (afternoon && !exactTime)
    || (morning && !exactTime)
    || (dates.length === 1 && !exactTime)
    || (afterTime && !dates.length),
  );
  return {
    dates,
    afterTime,
    exactTime,
    evening,
    afternoon,
    morning,
    nextWeek,
    window,
  };
}

function filterSlotsForAvailability(offers, availability) {
  if (!availability?.window) return offers || [];
  return (offers || [])
    .map((offer) => ({
      ...offer,
      times: (offer.times || []).filter((time) => {
        const clock = String(time || '').slice(0, 5);
        if (availability.dates?.length && !availability.dates.includes(offer.date)) return false;
        if (availability.afterTime && clock < availability.afterTime) return false;
        if (availability.evening && !availability.afterTime && clock < '17:00') return false;
        if (availability.afternoon && !availability.afterTime && (clock < '12:00' || clock >= '17:00')) return false;
        if (availability.morning && !availability.afterTime && clock >= '12:00') return false;
        return true;
      }),
    }))
    .filter((offer) => offer.times.length);
}

function inboundContinuesMeetingWhen(text) {
  const inbound = String(text || '').trim();
  if (!inbound) return false;
  return Boolean(
    normalizeMeetingTime(inbound)
    || normalizeMeetingDate(inbound)
    || clientAgreedToMeetingProposal(inbound)
    || clientSaidAnytime(inbound)
    || parseMeetingAvailability(inbound)?.window,
  );
}

function collectMeetingTexts({ inboundText, messages }) {
  const texts = [inboundText];
  if (!inboundContinuesMeetingWhen(inboundText)) return texts.filter(Boolean);
  for (let index = (messages || []).length - 1; index >= 0; index -= 1) {
    if (String(messages[index]?.direction || '') !== 'in') continue;
    texts.push(messages[index]?.message || messages[index]?.text || messages[index]?.transcript);
  }
  return texts.filter(Boolean);
}

function looksLikeLocationOnlyReply(text) {
  const primary = String(text || '').trim();
  if (!primary) return false;
  if (/\d{1,2}[:.]\d{2}/.test(primary) || /\b\d{1,2}[./-]\d{1,2}[./-]\d{2,4}\b/.test(primary)) return false;
  if (/^(online|teams|zoom|אונליין|טימס|מקוון|רמת גן|ramat gan)[\s!.?,]*$/i.test(primary)) return true;
  return /^(בבקשה\s+)?(אונליין|מקוון)|^(online\s+)?please|^(אונליין|מקוון)\s+בבקשה/i.test(primary);
}

function looksLikeSlotOfferText(text) {
  return /(available times|open times|please send one of these times|זמנים פנויים|שעות פנויות|שלחו אחת מהשעות|אנא שלחו אחת מהשעות)/i.test(String(text || ''));
}

function slotOfferEntries(text) {
  const lines = String(text || '').split(/\n+/).map((line) => line.replace(/\*/g, '').trim()).filter(Boolean);
  const entries = [];
  let currentDate = null;
  for (const line of lines) {
    const dateMatch = line.match(/\b(\d{1,2})\/(\d{1,2})\/(\d{4})\b/);
    if (dateMatch) {
      currentDate = `${dateMatch[3]}-${String(dateMatch[2]).padStart(2, '0')}-${String(dateMatch[1]).padStart(2, '0')}`;
      continue;
    }
    const timeMatch = line.match(/^([01]?\d|2[0-3])[:.]([0-5]\d)$/);
    if (timeMatch && currentDate) {
      entries.push({ date: currentDate, time: padTime(Number(timeMatch[1]), Number(timeMatch[2])) });
    }
  }
  return entries;
}

function dateFromLatestSlotOffer(messages, time) {
  const outbound = [...(messages || [])].reverse().filter((row) => String(row?.direction || '') === 'out');
  const offeredTime = String(time || '').slice(0, 5);
  for (const row of outbound) {
    const text = String(row?.message || row?.text || row?.transcript || '');
    if (!looksLikeSlotOfferText(text)) continue;
    const entries = slotOfferEntries(text);
    if (entries.length && offeredTime) {
      const matchingDates = [...new Set(entries.filter((entry) => entry.time === offeredTime).map((entry) => entry.date))];
      return matchingDates.length === 1 ? matchingDates[0] : null;
    }
    const dates = entries.length
      ? entries.map((entry) => entry.date)
      : [...text.matchAll(/\b(\d{1,2})\/(\d{1,2})\/(\d{4})\b/g)].map(
        (match) => `${match[3]}-${String(match[2]).padStart(2, '0')}-${String(match[1]).padStart(2, '0')}`,
      );
    const uniqueDates = [...new Set(dates)];
    if (uniqueDates.length !== 1) return null;
    if (offeredTime && !text.includes(offeredTime)) return null;
    return uniqueDates[0];
  }
  return null;
}

function clientAgreedToMeetingProposal(text) {
  return /^(yes|yes please|yes i am|i am|sure|ok|okay|okey|fine|please|כן|כן אני|נכון|כו|בטח|אשמח|כן בבקשה|בסדר|בסדר גמור|סבבה|אוקיי|אוקי)[\s!.]*$/i.test(String(text || '').trim());
}

function clientSaidAnytime(text) {
  return /(לא\s*משנה|לא אכפת|מתי שתרצו|מתי שנוח|כל שעה|לו\s*משני|any\s*time|anytime|doesn'?t matter|does not matter|whenever|i'?m flexible|\bflexible\b)/i.test(String(text || ''));
}

function lastOutboundProposedMeetingWhen(messages, { timezone = 'Asia/Jerusalem', now = null } = {}) {
  const outbound = [...(messages || [])].reverse().find((row) => String(row?.direction || '') === 'out');
  if (!outbound) return null;
  const text = String(outbound.message || outbound.text || outbound.transcript || '');
  if (!text || looksLikeSlotOfferText(text)) return null;
  const times = text.match(/\b([01]?\d|2[0-3])[:.]([0-5]\d)\b/g) || [];
  if (times.length !== 1) return null;
  const date = normalizeMeetingDate(text, { timezone, now });
  const time = normalizeMeetingTime(text);
  if (!date || !time) return null;
  return { date, time };
}

function resolveMeetingWhen({ output, inboundText, messages, timezone, now = null } = {}) {
  if (looksLikeLocationOnlyReply(inboundText)) {
    return {
      date: null,
      time: null,
      clientGaveDate: false,
      clientGaveTime: false,
      confirmed: false,
      availability: parseMeetingAvailability(inboundText, { timezone, now }),
    };
  }

  if (clientSaidAnytime(inboundText)) {
    return {
      date: null,
      time: null,
      clientGaveDate: false,
      clientGaveTime: false,
      confirmed: false,
      availability: { ...parseMeetingAvailability(inboundText, { timezone, now }), window: true, anytime: true },
    };
  }

  const availability = parseMeetingAvailability(inboundText, { timezone, now });
  if (availability.window) {
    return {
      date: availability.dates.length === 1 ? availability.dates[0] : null,
      time: availability.exactTime,
      clientGaveDate: availability.dates.length === 1,
      clientGaveTime: Boolean(availability.exactTime),
      confirmed: false,
      availability,
    };
  }

  let date = null;
  let time = null;
  const texts = collectMeetingTexts({ inboundText, messages });

  for (const text of texts) {
    const parsed = parseMeetingAvailability(text, { timezone, now });
    if (parsed.window) {
      if (!date && parsed.dates.length === 1) date = parsed.dates[0];
      continue;
    }
    if (!date) date = normalizeMeetingDate(text, { timezone, now });
    if (!time) time = parsed.exactTime || normalizeMeetingTime(text);
    if (date && time) break;
  }

  if (time && !date) date = dateFromLatestSlotOffer(messages, time);

  if ((!date || !time) && clientAgreedToMeetingProposal(inboundText)) {
    const proposed = lastOutboundProposedMeetingWhen(messages, { timezone, now });
    if (proposed?.date && proposed?.time) {
      date = proposed.date;
      time = proposed.time;
    }
  }

  const clientGaveDate = Boolean(date);
  const clientGaveTime = Boolean(time);
  return {
    date,
    time,
    clientGaveDate,
    clientGaveTime,
    confirmed: Boolean(clientGaveDate && clientGaveTime),
    availability,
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
  parseMeetingAvailability,
  filterSlotsForAvailability,
  resolveMeetingWhen,
  dateFromLatestSlotOffer,
  intervalSlotTimes,
  pickOfferedSlotTimes,
  clientFriendlySlotTimes,
  clientAgreedToMeetingProposal,
  clientSaidAnytime,
  lastOutboundProposedMeetingWhen,
  looksLikeSlotOfferText,
};
