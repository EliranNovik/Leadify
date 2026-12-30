/** sessionStorage keys — open drawer after lazy MeetingTab mounts */
export const MEETING_TAB_PENDING_SCHEDULE_KEY = 'meeting-tab:pending-schedule-drawer';
export const MEETING_TAB_PENDING_RESCHEDULE_KEY = 'meeting-tab:pending-reschedule-drawer';

export const CUSTOM_LINK_LOCATION_ID = 31;
export const CUSTOM_ADDRESS_LOCATION_ID = 32;

type MeetingLocationPhysicalFlag = {
  id?: unknown;
  is_physical_location?: unknown;
  is_phisical_location?: unknown;
};

/** Row fields from tenants_meetinglocation used in template address resolution. */
export type MeetingLocationAddressFields = MeetingLocationPhysicalFlag & {
  address?: string | null;
  address_en?: string | null;
  name?: string | null;
};

/** True when template content is English (en, en_US, english, etc.). */
export function preferEnglishMeetingTemplateLanguage(lang: string | null | undefined): boolean {
  if (lang == null || String(lang).trim() === '') return false;
  const norm = String(lang).trim().toLowerCase().split(/[-_]/)[0];
  return norm === 'en' || norm === 'english';
}

/**
 * Physical/catalog address for templates: address_en when English template and address_en is set; else address.
 */
export function pickTenantMeetingLocationAddress(
  row: MeetingLocationAddressFields,
  preferEnglish: boolean,
): string {
  const addressHe = row.address != null ? String(row.address).trim() : '';
  const addressEn = row.address_en != null ? String(row.address_en).trim() : '';
  if (preferEnglish && addressEn) return addressEn;
  return addressHe;
}

/** Resolved meeting_location text from catalog row (physical → address, virtual → name). */
export function resolveCatalogMeetingLocationText(
  locRow: MeetingLocationAddressFields,
  rawLocFallback: string,
  preferEnglish: boolean,
): string {
  const name = locRow.name != null ? String(locRow.name).trim() : '';
  const addr = pickTenantMeetingLocationAddress(locRow, preferEnglish);
  if (isPhysicalMeetingLocation(locRow)) {
    if (addr) return addr;
    return name || rawLocFallback || '-';
  }
  return name || rawLocFallback;
}

/** Physical offices / custom address — no Teams or Zoom link in calendar invites. */
export function isPhysicalMeetingLocation(
  loc: MeetingLocationPhysicalFlag | null | undefined
): boolean {
  if (!loc) return false;
  const id = Number(loc.id);
  if (Number.isFinite(id) && id === CUSTOM_ADDRESS_LOCATION_ID) return true;
  if (Number.isFinite(id) && id === CUSTOM_LINK_LOCATION_ID) return false;

  const flag = loc.is_physical_location ?? loc.is_phisical_location;
  if (flag === true || flag === 1) return true;
  if (flag === false || flag === 0) return false;
  return false;
}

/** Client-booking location labels → office address when catalog has no match. */
export const CLIENT_BOOKING_LOCATION_ADDRESSES: Readonly<Record<string, string>> = {
  'ramat gan office': 'Menachem Begin Rd. 11, Ramat Gan, Israel',
};

export function isTeamsMeetingLocationName(location?: string | null): boolean {
  return (location?.trim().toLowerCase() ?? '') === 'teams';
}

export function resolveKnownClientBookingAddress(location?: string | null): string | null {
  const label = location?.trim();
  if (!label || isTeamsMeetingLocationName(label)) return null;

  const key = label.toLowerCase();
  const exact = CLIENT_BOOKING_LOCATION_ADDRESSES[key];
  if (exact) return exact;

  if (key.includes('ramat gan')) {
    return CLIENT_BOOKING_LOCATION_ADDRESSES['ramat gan office'] ?? null;
  }

  return null;
}

/** Portal / public booking cards — physical flag + address with catalog and known-location fallbacks. */
export function resolvePortalMeetingLocationDisplay(
  location?: string | null,
  options?: {
    isPhysicalMeeting?: boolean;
    meetingAddress?: string | null;
    manualAddress?: string | null;
  },
): { location: string; isPhysicalMeeting: boolean; meetingAddress: string | null } {
  const label = location?.trim() ?? '';
  if (!label) {
    return { location: '', isPhysicalMeeting: false, meetingAddress: null };
  }

  const isTeams = isTeamsMeetingLocationName(label);
  const manual = options?.manualAddress?.trim();
  const apiAddress = options?.meetingAddress?.trim();
  const meetingAddress = apiAddress || manual || resolveKnownClientBookingAddress(label);

  let isPhysicalMeeting = options?.isPhysicalMeeting === true;
  if (!isTeams && (isPhysicalMeeting || meetingAddress)) {
    isPhysicalMeeting = true;
  }

  if (isTeams) {
    return { location: label, isPhysicalMeeting: false, meetingAddress: null };
  }

  return { location: label, isPhysicalMeeting, meetingAddress: meetingAddress || null };
}

/** Whether calendar/email should include an online join link for this location. */
export function shouldIncludeMeetingJoinLink(
  loc: MeetingLocationPhysicalFlag | null | undefined,
  locationName?: string | null
): boolean {
  if (isPhysicalMeetingLocation(loc)) return false;
  if (loc) return true;
  return locationName?.trim().toLowerCase() === 'teams';
}

export type MeetingLocationJoinFields = {
  default_link?: string | null;
  zoom_passcode?: string | null;
};

/** True for Zoom join URLs (zoom.us / zoom.com meeting links). */
export function isZoomMeetingUrl(url: string | null | undefined): boolean {
  if (!url) return false;
  const lower = String(url).trim().toLowerCase();
  return (
    lower.includes('zoom.us') ||
    lower.includes('zoom.com') ||
    (lower.includes('zoom.') && lower.includes('/j/'))
  );
}

/**
 * Zoom's join URL already has an encrypted `pwd=`. Keep that value and append
 * the office passcode as a second `?pwd=` so clients do not type it:
 * https://us06web.zoom.us/j/6157144110?pwd=ENCRYPTED?pwd=FKgn9U
 */
function zoomUrlWithoutAppendedPasscode(url: string): string {
  const first = url.indexOf('?pwd=');
  if (first < 0) return url;
  const second = url.indexOf('?pwd=', first + 1);
  if (second < 0) return url;
  return url.slice(0, second);
}

function firstZoomPwdValue(url: string): string {
  const match = url.match(/[?&]pwd=([^&?]*)/i);
  if (!match) return '';
  try {
    return decodeURIComponent(match[1]);
  } catch {
    return match[1];
  }
}

export function applyZoomPasscodeToUrl(
  url: string | null | undefined,
  passcode: string | null | undefined,
): string {
  const raw = url != null ? String(url).trim() : '';
  const pwd = passcode != null ? String(passcode).trim() : '';
  if (!raw || !pwd || !isZoomMeetingUrl(raw)) return raw;

  const base = zoomUrlWithoutAppendedPasscode(raw);
  const existingPwd = firstZoomPwdValue(base);
  if (existingPwd === pwd) return base;

  return `${base}?pwd=${encodeURIComponent(pwd)}`;
}

/**
 * Prefer the catalog Zoom URL (keeps Zoom's encrypted pwd) over a stored short
 * join URL such as https://zoom.us/j/6157144110.
 */
export function pickZoomJoinBaseUrl(
  catalogLink: string | null | undefined,
  storedLink: string | null | undefined,
  officePasscode: string | null | undefined,
): string {
  const catalog = zoomUrlWithoutAppendedPasscode((catalogLink || '').trim());
  const stored = zoomUrlWithoutAppendedPasscode((storedLink || '').trim());
  const pwd = (officePasscode || '').trim();
  const catalogPwd = firstZoomPwdValue(catalog);
  const storedPwd = firstZoomPwdValue(stored);
  const catalogHasZoomPwd = Boolean(catalogPwd && catalogPwd !== pwd);
  const storedHasZoomPwd = Boolean(storedPwd && storedPwd !== pwd);

  if (isZoomMeetingUrl(catalog) && catalogHasZoomPwd) return catalog;
  if (isZoomMeetingUrl(stored) && storedHasZoomPwd) return stored;
  if (isZoomMeetingUrl(catalog)) return catalog;
  if (isZoomMeetingUrl(stored)) return stored;
  return catalog || stored;
}

/** Catalog join URL with Zoom passcode applied when the location has one. */
export function resolveMeetingLocationJoinLink(
  loc: MeetingLocationJoinFields | null | undefined,
  fallbackUrl?: string | null,
): string {
  const catalog = (loc?.default_link ?? '').toString().trim();
  const fallback = (fallbackUrl ?? '').toString().trim();
  const passcode = loc?.zoom_passcode ?? '';

  if (isZoomMeetingUrl(catalog) || isZoomMeetingUrl(fallback)) {
    return applyZoomPasscodeToUrl(
      pickZoomJoinBaseUrl(catalog, fallback, passcode),
      passcode,
    );
  }

  return fallback || catalog;
}

export function stripZoomPasscodeFromSelect(select: string): string {
  return select
    .split(',')
    .map((part) => part.trim())
    .filter((part) => part.replace(/"/g, '') !== 'zoom_passcode')
    .join(', ');
}

export function isMissingZoomPasscodeColumn(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const msg = String((error as { message?: string }).message || '').toLowerCase();
  return msg.includes('zoom_passcode');
}

/** Retry the catalog query without zoom_passcode when the migration has not been applied yet. */
export async function queryTenantsMeetingLocations<T>(
  run: (select: string) => PromiseLike<{ data: T[] | null; error: unknown }>,
  select: string,
): Promise<{ data: T[] | null; error: unknown }> {
  const first = await run(select);
  if (!first.error || !select.includes('zoom_passcode') || !isMissingZoomPasscodeColumn(first.error)) {
    return first;
  }
  return run(stripZoomPasscodeFromSelect(select));
}

/** DB may return boolean, or strings like TRUE/FALSE/t/f (any case). */
export function normalizeMeetingLocationIsActive(value: unknown): boolean {
  if (value === null || value === undefined) return true;
  if (typeof value === 'boolean') return value;
  if (typeof value === 'number') return value !== 0;
  const s = String(value).trim().toLowerCase();
  if (s === 'false' || s === 'f' || s === '0' || s === 'no') return false;
  if (s === 'true' || s === 't' || s === '1' || s === 'yes') return true;
  return true;
}

export function isMeetingLocationActive(loc: { is_active?: unknown }): boolean {
  return normalizeMeetingLocationIsActive(loc.is_active);
}

export function normalizeMeetingLocationRow<T extends Record<string, unknown>>(loc: T): T & { is_active: boolean } {
  return {
    ...loc,
    is_active: normalizeMeetingLocationIsActive(loc.is_active),
  };
}

export function markPendingMeetingScheduleDrawer(): void {
  try {
    sessionStorage.setItem(MEETING_TAB_PENDING_SCHEDULE_KEY, '1');
  } catch {
    /* ignore */
  }
}

export function markPendingMeetingRescheduleDrawer(): void {
  try {
    sessionStorage.setItem(MEETING_TAB_PENDING_RESCHEDULE_KEY, '1');
  } catch {
    /* ignore */
  }
}

export function consumePendingMeetingDrawers(): { schedule: boolean; reschedule: boolean } {
  let schedule = false;
  let reschedule = false;
  try {
    if (sessionStorage.getItem(MEETING_TAB_PENDING_SCHEDULE_KEY) === '1') {
      sessionStorage.removeItem(MEETING_TAB_PENDING_SCHEDULE_KEY);
      schedule = true;
    }
    if (sessionStorage.getItem(MEETING_TAB_PENDING_RESCHEDULE_KEY) === '1') {
      sessionStorage.removeItem(MEETING_TAB_PENDING_RESCHEDULE_KEY);
      reschedule = true;
    }
  } catch {
    /* ignore */
  }
  return { schedule, reschedule };
}

export function clearPendingMeetingScheduleDrawer(): void {
  try {
    sessionStorage.removeItem(MEETING_TAB_PENDING_SCHEDULE_KEY);
  } catch {
    /* ignore */
  }
}

export function clearPendingMeetingRescheduleDrawer(): void {
  try {
    sessionStorage.removeItem(MEETING_TAB_PENDING_RESCHEDULE_KEY);
  } catch {
    /* ignore */
  }
}
