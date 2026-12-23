export const ALWAYS_VISIBLE_TEST_EMAILS = ['eliran.novik@gmail.com'];

const OFFICE_TIME_ZONE = 'Asia/Jerusalem';

export function isAlwaysVisibleEmailLeadsSender(email?: string | null): boolean {
  return ALWAYS_VISIBLE_TEST_EMAILS.includes(String(email || '').trim().toLowerCase());
}

export function startOfTodayOfficeIso(now = new Date()): string {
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

export function isOnOrAfterAlwaysVisibleTestCutoff(sentAt?: string | null, now = new Date()): boolean {
  const sentMs = new Date(String(sentAt || '')).getTime();
  if (!Number.isFinite(sentMs)) return false;
  return sentMs >= new Date(startOfTodayOfficeIso(now)).getTime();
}

export function keepAlwaysVisibleTestEmailRow(row?: {
  sender_email?: string | null;
  sent_at?: string | null;
} | null): boolean {
  if (!row || !isAlwaysVisibleEmailLeadsSender(row.sender_email)) return true;
  return isOnOrAfterAlwaysVisibleTestCutoff(row.sent_at);
}

export function keepEmailLeadsThreadItem(
  leadEmail?: string | null,
  sentAt?: string | null,
): boolean {
  if (!isAlwaysVisibleEmailLeadsSender(leadEmail)) return true;
  return isOnOrAfterAlwaysVisibleTestCutoff(sentAt);
}
