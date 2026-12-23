const ALWAYS_VISIBLE_TEST_EMAILS = ['eliran.novik@gmail.com'];
const OFFICE_TIME_ZONE = 'Asia/Jerusalem';

function normalizeEmail(value) {
  return String(value || '').trim().toLowerCase();
}

function isAlwaysVisibleEmailLeadsSender(email) {
  return ALWAYS_VISIBLE_TEST_EMAILS.includes(normalizeEmail(email));
}

function startOfTodayOfficeIso(now = new Date()) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {
      timeZone: OFFICE_TIME_ZONE,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    })
      .formatToParts(now)
      .map((part) => [part.type, part.value]),
  );
  const asUtc = Date.UTC(
    Number(parts.year),
    Number(parts.month) - 1,
    Number(parts.day),
    Number(parts.hour),
    Number(parts.minute),
    Number(parts.second),
  );
  const offsetMs = asUtc - (now.getTime() - now.getMilliseconds());
  const localMidnightAsUtc = Date.UTC(
    Number(parts.year),
    Number(parts.month) - 1,
    Number(parts.day),
    0,
    0,
    0,
  );
  return new Date(localMidnightAsUtc - offsetMs).toISOString();
}

function isOnOrAfterAlwaysVisibleTestCutoff(sentAt, now = new Date()) {
  const sentMs = new Date(String(sentAt || '')).getTime();
  if (!Number.isFinite(sentMs)) return false;
  return sentMs >= new Date(startOfTodayOfficeIso(now)).getTime();
}

module.exports = {
  ALWAYS_VISIBLE_TEST_EMAILS,
  isAlwaysVisibleEmailLeadsSender,
  startOfTodayOfficeIso,
  isOnOrAfterAlwaysVisibleTestCutoff,
};
