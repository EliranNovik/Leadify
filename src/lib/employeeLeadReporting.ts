import { supabase } from './supabase';
import {
  effortById,
  type EffortAllocationInput,
  type EffortAreaId,
  type EffortFirmLink,
  type EffortLeadLink,
} from './workAreaEfforts';
import { fetchExternalFirmsByIds } from './externalFirms';
import type { RecentLead } from './recentSearchStorage';
import type { CombinedLead } from './legacyLeadsApi';
import { filterCountedClockInRecords } from './employeeClockInApproval';
import { formatDurationMs } from './employeeClockInOvertime';
import {
  eachDayInRange,
  getSundayWeekStartKey,
  parseDateKeyLocal,
  toDateInputValue,
} from './employeeClockInFormat';
import { fetchClockInRecordsInRange, type ClockInWithEmployee } from './workingHoursExport';
import {
  expandUnavailabilitiesToDailyRows,
  fetchAllUnavailabilitiesInRange,
  fetchEmployeeUnavailabilitiesInRange,
  filterCountedUnavailability,
  isUnavailabilityCounted,
  type EmployeeUnavailabilityEntry,
} from './employeeUnavailabilities';
import { LEAD_ALLOCATION_HOURS_NOTE } from './employeeClockInManual';
import { fetchActiveSubEffortTitlesByLeadIdentity } from './leadSubEfforts';

export { LEAD_ALLOCATION_HOURS_NOTE };

export type LeadReportingType = 'new' | 'legacy';

export type LeadViewIdentity = {
  lead_type: LeadReportingType;
  new_lead_id: string | null;
  legacy_lead_id: number | null;
  lead_number: string;
  client_name: string;
};

export type EmployeeLeadActivityRow = {
  id: number;
  employee_id: number;
  activity_date: string;
  lead_type: LeadReportingType;
  new_lead_id: string | null;
  legacy_lead_id: number | null;
  lead_number: string;
  client_name: string;
  view_count: number;
  first_viewed_at: string;
  last_viewed_at: string;
};

export type AllocationItemInput = {
  lead_type: LeadReportingType;
  new_lead_id: string | null;
  legacy_lead_id: number | null;
  lead_number: string;
  client_name: string;
  percent: number;
  /** Sub-effort templates chosen for this lead on this day. */
  subEffortIds?: number[];
};

export type EmployeeDailyAllocation = {
  id: number;
  employee_id: number;
  work_date: string;
  submitted_at: string;
  updated_at: string;
  notes: string | null;
  other_work_percent: number;
  items: AllocationItemInput[];
};

export type AllocationReportRow = {
  allocation_id: number;
  employee_id: number;
  employee_name: string;
  employee_photo_url: string | null;
  employee_min_hours: number;
  employee_hour_rate: number | null;
  department_id: number | null;
  department_name: string | null;
  work_date: string;
  submitted_at: string;
  is_other_work: boolean;
  lead_type: LeadReportingType | null;
  new_lead_id: string | null;
  legacy_lead_id: number | null;
  lead_number: string;
  client_name: string;
  percent: number;
  /** Sub-efforts chosen on a Handling lead for this day. Empty for other work. */
  subEffortIds: number[];
};

export type CurrentEmployeeContext = {
  userId: string;
  employeeId: number;
  employeeName: string;
  minHours: number;
  worksFromHome: boolean;
  bonusesRole: string | null;
  isSuperUser: boolean;
  /** Opt-in for Lead time report, missing badge, and reminders. */
  leadTimeReportingEnabled: boolean;
  /** Weekdays that require a fill (0=Sun … 6=Sat). */
  leadTimeReportingWeekdays: number[];
  /** Specific dates that do not require a fill. */
  leadTimeReportingExcludedDates: string[];
};

export type LeadTimeReportingSchedule = {
  weekdays: number[];
  excluded_dates: string[];
};

export const OTHER_WORK_PERCENT_CAP_BASE = 30;
export const OTHER_WORK_PERCENT_CAP_OVERTIME = 10;

const JERUSALEM_TZ = 'Asia/Jerusalem';
const PERCENT_TOLERANCE = 0.01;

export function getJerusalemTodayIsoDate(date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: JERUSALEM_TZ,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
}

/** First calendar day lead allocation reporting is required (inclusive). */
export const LEAD_ALLOCATION_REPORTING_START_DATE = '2026-08-06';

/** Default required weekdays: Sunday–Thursday (excludes Friday & Saturday). */
export const DEFAULT_LEAD_TIME_REPORTING_WEEKDAYS = [0, 1, 2, 3, 4] as const;

export const LEAD_ALLOCATION_SAVED_EVENT = 'lead-allocation-saved';

export function isHandlerBonusesRole(role: string | null | undefined): boolean {
  return String(role || '').trim().toLowerCase() === 'h';
}

export function isDepartmentManagerBonusesRole(
  role: string | null | undefined,
): boolean {
  return String(role || '').trim().toLowerCase() === 'dm';
}

export function normalizeLeadTimeReportingWeekdays(
  value: unknown,
): number[] {
  if (!Array.isArray(value) || value.length === 0) {
    return [...DEFAULT_LEAD_TIME_REPORTING_WEEKDAYS];
  }
  const days = value
    .map((v) => Number(v))
    .filter((n) => Number.isInteger(n) && n >= 0 && n <= 6);
  const unique = [...new Set(days)].sort((a, b) => a - b);
  return unique.length > 0 ? unique : [...DEFAULT_LEAD_TIME_REPORTING_WEEKDAYS];
}

export function normalizeLeadTimeReportingExcludedDates(
  value: unknown,
): string[] {
  if (!Array.isArray(value)) return [];
  return [
    ...new Set(
      value
        .map((d) => String(d || '').slice(0, 10))
        .filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)),
    ),
  ].sort();
}

export function isLeadTimeReportingEnabledFlag(
  value: unknown,
): boolean {
  return value === true || value === 'true' || value === 't' || value === 1;
}

/**
 * Employee can see Lead time report / missing badge / reminders when explicitly enabled.
 * (Legacy role-based access is replaced by this admin toggle.)
 */
export function canAccessLeadTimeReport(params: {
  leadTimeReportingEnabled?: boolean | null;
  /** @deprecated Prefer leadTimeReportingEnabled; kept for gradual call-site updates. */
  isSuperUser?: boolean | null;
  /** @deprecated Prefer leadTimeReportingEnabled; kept for gradual call-site updates. */
  bonusesRole?: string | null;
}): boolean {
  if (params.leadTimeReportingEnabled != null) {
    return params.leadTimeReportingEnabled === true;
  }
  // Fallback only when flag not loaded yet (should not happen after context fetch).
  if (params.isSuperUser === true) return true;
  return (
    isHandlerBonusesRole(params.bonusesRole) ||
    isDepartmentManagerBonusesRole(params.bonusesRole)
  );
}

export function weekdayIndexFromIsoDate(isoDate: string): number {
  const [y, m, d] = isoDate.split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1).getDay();
}

/** Only approved sick_days / vacation cover a reporting day (not general). */
export function isLeadTimeReportingExemptUnavailability(
  entry: Pick<EmployeeUnavailabilityEntry, 'unavailability_type'> & {
    approved?: boolean | null;
    declined?: boolean | null;
  },
): boolean {
  const type = String(entry.unavailability_type || '').trim().toLowerCase();
  if (type !== 'sick_days' && type !== 'vacation') return false;
  return isUnavailabilityCounted(entry);
}

export function collectSickVacationExemptDates(
  entries: EmployeeUnavailabilityEntry[],
  dateFrom: string,
  dateTo: string,
): string[] {
  const exempt = filterCountedUnavailability(entries).filter((entry) => {
    const type = String(entry.unavailability_type || '').trim().toLowerCase();
    return type === 'sick_days' || type === 'vacation';
  });
  return [
    ...new Set(
      expandUnavailabilitiesToDailyRows(exempt, dateFrom, dateTo).map((row) =>
        String(row.date).slice(0, 10),
      ),
    ),
  ].sort();
}

export async function fetchSickVacationExemptDatesForEmployee(
  employeeId: number,
  dateFrom: string,
  dateTo: string,
): Promise<string[]> {
  if (!dateFrom || !dateTo || dateTo < dateFrom) return [];
  const entries = await fetchEmployeeUnavailabilitiesInRange(
    employeeId,
    dateFrom,
    dateTo,
  );
  return collectSickVacationExemptDates(entries, dateFrom, dateTo);
}

export async function fetchSickVacationExemptDatesByEmployee(
  dateFrom: string,
  dateTo: string,
): Promise<Map<number, Set<string>>> {
  const map = new Map<number, Set<string>>();
  if (!dateFrom || !dateTo || dateTo < dateFrom) return map;
  const entries = await fetchAllUnavailabilitiesInRange(dateFrom, dateTo);
  for (const entry of filterCountedUnavailability(entries)) {
    const type = String(entry.unavailability_type || '').trim().toLowerCase();
    if (type !== 'sick_days' && type !== 'vacation') continue;
    const days = expandUnavailabilitiesToDailyRows([entry], dateFrom, dateTo);
    let set = map.get(entry.employee_id);
    if (!set) {
      set = new Set();
      map.set(entry.employee_id, set);
    }
    for (const row of days) set.add(String(row.date).slice(0, 10));
  }
  return map;
}

export function leadTimeReportPathForDate(workDate: string): string {
  return `/lead-time-report?date=${encodeURIComponent(workDate)}`;
}

export function notifyLeadAllocationSaved(workDate?: string): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(
    new CustomEvent(LEAD_ALLOCATION_SAVED_EVENT, {
      detail: { workDate: workDate || null },
    }),
  );
}

/** Short label for missing-day chips, e.g. "Wed 6 Aug". */
export function formatLeadAllocationMissingDayLabel(isoDate: string): string {
  try {
    const [y, m, d] = isoDate.split('-').map(Number);
    const date = new Date(y, (m || 1) - 1, d || 1);
    return new Intl.DateTimeFormat(undefined, {
      weekday: 'short',
      day: 'numeric',
      month: 'short',
    }).format(date);
  } catch {
    return isoDate;
  }
}

/** The day before an ISO date, for naming yesterday without doing month arithmetic by hand. */
function previousIsoDate(isoDate: string): string {
  const date = parseDateKeyLocal(isoDate);
  date.setDate(date.getDate() - 1);
  return toDateInputValue(date);
}

/**
 * A missing day as it reads on its tab.
 *
 * Today and yesterday are named rather than dated: those are the two someone is most likely to be
 * filling in, and "Today" is read quicker than a date that has to be matched against one.
 */
export function formatLeadAllocationMissingDayTabLabel(
  isoDate: string,
  todayIso: string = getJerusalemTodayIsoDate(),
): string {
  if (isoDate === todayIso) return 'Today';
  if (isoDate === previousIsoDate(todayIso)) return 'Yesterday';
  return formatLeadAllocationMissingDayLabel(isoDate);
}

/**
 * A missing day as it reads in the backlog menu: `Thursday, 06.08.2026`.
 *
 * Spelled out in full because the menu holds days from weeks back, where a short label leaves you
 * guessing which month or year it belongs to. Today and yesterday keep their names here too, since
 * either can fall outside the current week when the week has only just turned over.
 */
export function formatLeadAllocationMissingDayMenuLabel(
  isoDate: string,
  todayIso: string = getJerusalemTodayIsoDate(),
): string {
  const [year, month, day] = String(isoDate || '').split('-');
  if (!year || !month || !day) return isoDate;

  let name: string;
  if (isoDate === todayIso) name = 'Today';
  else if (isoDate === previousIsoDate(todayIso)) name = 'Yesterday';
  else {
    try {
      name = new Intl.DateTimeFormat(undefined, { weekday: 'long' }).format(
        parseDateKeyLocal(isoDate),
      );
    } catch {
      return isoDate;
    }
  }

  return `${name}, ${day}.${month}.${year}`;
}

/**
 * Other work max share of the day:
 * - at or below base hours → 30%
 * - above base (overtime) → 10%
 */
export function otherWorkPercentCap(
  dayWorkedMs: number,
  minHours: number,
): number {
  if (!(dayWorkedMs > 0)) return OTHER_WORK_PERCENT_CAP_BASE;
  const minMs = minHoursToMs(minHours);
  return dayWorkedMs > minMs
    ? OTHER_WORK_PERCENT_CAP_OVERTIME
    : OTHER_WORK_PERCENT_CAP_BASE;
}

export function isLeadAllocationHoursNote(notes: string | null | undefined): boolean {
  const text = notes?.trim() ?? '';
  if (!text) return false;
  return text.includes(LEAD_ALLOCATION_HOURS_NOTE);
}

function clockRecordDurationMs(
  record: { clock_in_time: string; clock_out_time: string | null },
  now = Date.now(),
): number {
  const start = new Date(record.clock_in_time).getTime();
  const end = record.clock_out_time ? new Date(record.clock_out_time).getTime() : now;
  return Math.max(0, end - start);
}

/**
 * Effective worked ms for daily lead allocation.
 * Prefer pending (or any) “Lead allocation hours” replacement session(s) for the day;
 * otherwise fall back to approved/counted clock totals.
 */
export function buildAllocationDayWorkedMs(
  records: Array<{
    employee_id?: number | null;
    clock_in_time: string;
    clock_out_time: string | null;
    notes?: string | null;
    manually?: boolean;
    approved?: boolean;
    declined?: boolean;
  }>,
  employeeId?: number | null,
): number {
  const scoped =
    employeeId == null
      ? records
      : records.filter((row) => row.employee_id === employeeId);

  const allocationSessions = scoped.filter(
    (row) =>
      row.manually === true &&
      row.declined !== true &&
      isLeadAllocationHoursNote(row.notes),
  );

  if (allocationSessions.length > 0) {
    return allocationSessions.reduce(
      (sum, row) => sum + clockRecordDurationMs(row),
      0,
    );
  }

  return filterCountedClockInRecords(scoped).reduce(
    (sum, row) => sum + clockRecordDurationMs(row),
    0,
  );
}

/** Per-employee allocation day totals (includes pending lead-allocation replacements). */
export function buildAllocationClockInMsByEmployee(
  records: Array<{
    employee_id?: number | null;
    clock_in_time: string;
    clock_out_time: string | null;
    notes?: string | null;
    manually?: boolean;
    approved?: boolean;
    declined?: boolean;
  }>,
): Map<number, number> {
  const byEmployee = new Map<number, typeof records>();
  for (const record of records) {
    const employeeId = record.employee_id;
    if (employeeId == null) continue;
    const list = byEmployee.get(employeeId);
    if (list) list.push(record);
    else byEmployee.set(employeeId, [record]);
  }

  const totals = new Map<number, number>();
  for (const [employeeId, empRecords] of byEmployee) {
    totals.set(employeeId, buildAllocationDayWorkedMs(empRecords, employeeId));
  }
  return totals;
}

export function allocationEmployeeDateKey(employeeId: number, workDate: string): string {
  return `${employeeId}|${workDate}`;
}

/** Allocation-aware worked ms keyed by `employeeId|YYYY-MM-DD` (Jerusalem calendar day). */
export function buildAllocationClockInMsByEmployeeDate(
  records: Array<{
    employee_id?: number | null;
    clock_in_time: string;
    clock_out_time: string | null;
    notes?: string | null;
    manually?: boolean;
    approved?: boolean;
    declined?: boolean;
  }>,
): Map<string, number> {
  const byKey = new Map<string, typeof records>();

  for (const record of records) {
    const employeeId = record.employee_id;
    if (employeeId == null) continue;
    const dateKey = getJerusalemTodayIsoDate(new Date(record.clock_in_time));
    const key = allocationEmployeeDateKey(employeeId, dateKey);
    const list = byKey.get(key);
    if (list) list.push(record);
    else byKey.set(key, [record]);
  }

  const totals = new Map<string, number>();
  for (const [key, empRecords] of byKey) {
    const employeeId = Number(key.split('|')[0]);
    totals.set(key, buildAllocationDayWorkedMs(empRecords, employeeId));
  }
  return totals;
}

export function combineWorkDateAndTime(date: string, time: string): Date {
  return new Date(`${date}T${time}`);
}

export function workIntervalDurationMs(
  workDate: string,
  fromTime: string,
  toTime: string,
): number {
  if (!workDate || !fromTime || !toTime) return 0;
  const start = combineWorkDateAndTime(workDate, fromTime).getTime();
  const end = combineWorkDateAndTime(workDate, toTime).getTime();
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return 0;
  return end - start;
}

export function leadActivityKey(identity: LeadViewIdentity): string {
  if (identity.lead_type === 'new') {
    return `new:${identity.new_lead_id}`;
  }
  return `legacy:${identity.legacy_lead_id}`;
}

function parseLegacyLeadId(raw: string | number | null | undefined): number | null {
  if (raw == null) return null;
  const text = String(raw).replace(/^legacy_/i, '').trim();
  const n = Number(text);
  return Number.isFinite(n) && n > 0 ? n : null;
}

function isUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

export function leadViewIdentityFromRecentLead(lead: RecentLead): LeadViewIdentity | null {
  if (!lead?.id) return null;
  const clientName = lead.name?.trim() || 'Unknown';
  const leadNumber = lead.lead_number?.trim() || String(lead.id);

  if (lead.lead_type === 'legacy') {
    const legacyId = parseLegacyLeadId(lead.id);
    if (!legacyId) return null;
    return {
      lead_type: 'legacy',
      new_lead_id: null,
      legacy_lead_id: legacyId,
      lead_number: leadNumber,
      client_name: clientName,
    };
  }

  const routeId = String(lead.id).trim();
  return {
    lead_type: 'new',
    new_lead_id: isUuid(routeId) ? routeId : null,
    legacy_lead_id: null,
    lead_number: leadNumber,
    client_name: clientName,
  };
}

export function leadViewIdentityFromSelectedClient(client: {
  id?: string | number | null;
  lead_type?: string | null;
  lead_number?: string | null;
  manual_id?: string | null;
  name?: string | null;
}): LeadViewIdentity | null {
  if (!client?.id) return null;

  const isLegacy =
    client.lead_type === 'legacy' || String(client.id).startsWith('legacy_');
  const clientName = client.name?.trim() || 'Unknown';
  const leadNumber =
    client.lead_number?.trim() ||
    client.manual_id?.trim() ||
    String(client.id).replace(/^legacy_/, '');

  if (isLegacy) {
    const legacyId = parseLegacyLeadId(client.id);
    if (!legacyId) return null;
    return {
      lead_type: 'legacy',
      new_lead_id: null,
      legacy_lead_id: legacyId,
      lead_number: leadNumber,
      client_name: clientName,
    };
  }

  const idText = String(client.id).trim();
  return {
    lead_type: 'new',
    new_lead_id: isUuid(idText) ? idText : null,
    legacy_lead_id: null,
    lead_number: leadNumber,
    client_name: clientName,
  };
}

export function leadViewIdentityFromCombinedLead(lead: CombinedLead): LeadViewIdentity | null {
  if (!lead?.id) return null;
  const clientName = lead.contactName || lead.name?.trim() || 'Unknown';
  const leadNumber = lead.lead_number?.trim() || String(lead.id);

  if (lead.lead_type === 'legacy') {
    const legacyId = parseLegacyLeadId(lead.id);
    if (!legacyId) return null;
    return {
      lead_type: 'legacy',
      new_lead_id: null,
      legacy_lead_id: legacyId,
      lead_number: leadNumber,
      client_name: clientName,
    };
  }

  const idText = String(lead.id).trim();
  return {
    lead_type: 'new',
    new_lead_id: isUuid(idText) ? idText : null,
    legacy_lead_id: null,
    lead_number: leadNumber,
    client_name: clientName,
  };
}

export type ManualLeadAllocationRow = {
  key: string;
  lead_type: LeadReportingType;
  new_lead_id: string | null;
  legacy_lead_id: number | null;
  lead_number: string;
  client_name: string;
  percent: number;
  included: boolean;
  stage_id?: string | null;
  active_sub_effort_title?: string | null;
  category_id?: number | null;
  category_main?: string | null;
  category_sub?: string | null;
  subEffortIds?: number[];
};

export function allocationRowFromCombinedLead(lead: CombinedLead): ManualLeadAllocationRow | null {
  const identity = leadViewIdentityFromCombinedLead(lead);
  if (!identity) return null;
  if (identity.lead_type === 'new' && !identity.new_lead_id) return null;
  if (identity.lead_type === 'legacy' && !identity.legacy_lead_id) return null;

  return {
    key: leadActivityKey(identity),
    lead_type: identity.lead_type,
    new_lead_id: identity.new_lead_id,
    legacy_lead_id: identity.legacy_lead_id,
    lead_number: identity.lead_number,
    client_name: identity.client_name,
    percent: 0,
    included: true,
    stage_id: lead.stage != null && String(lead.stage).trim() !== '' ? String(lead.stage) : null,
  };
}

export async function fetchCurrentEmployeeContext(): Promise<CurrentEmployeeContext | null> {
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user?.id) return null;

  const { data, error } = await supabase
    .from('users')
    .select(
      `employee_id, is_superuser,
       tenants_employee!employee_id(
         display_name, min_hours, works_from_home, bonuses_role,
         lead_time_reporting_enabled, lead_time_reporting_weekdays,
         lead_time_reporting_excluded_dates
       )`,
    )
    .eq('auth_id', user.id)
    .maybeSingle();

  if (error) throw error;
  if (!data?.employee_id) return null;

  const emp = Array.isArray(data.tenants_employee)
    ? data.tenants_employee[0]
    : data.tenants_employee;

  const isSuper =
    data.is_superuser === true ||
    data.is_superuser === 'true' ||
    data.is_superuser === 1;

  return {
    userId: user.id,
    employeeId: Number(data.employee_id),
    employeeName: emp?.display_name?.trim() || `Employee #${data.employee_id}`,
    minHours: normalizeEmployeeMinHours(emp?.min_hours),
    worksFromHome:
      emp?.works_from_home === true ||
      emp?.works_from_home === 't' ||
      emp?.works_from_home === 'true' ||
      emp?.works_from_home === 1,
    bonusesRole:
      typeof emp?.bonuses_role === 'string' ? emp.bonuses_role.trim() : null,
    isSuperUser: Boolean(isSuper),
    leadTimeReportingEnabled: isLeadTimeReportingEnabledFlag(
      emp?.lead_time_reporting_enabled,
    ),
    leadTimeReportingWeekdays: normalizeLeadTimeReportingWeekdays(
      emp?.lead_time_reporting_weekdays,
    ),
    leadTimeReportingExcludedDates: normalizeLeadTimeReportingExcludedDates(
      emp?.lead_time_reporting_excluded_dates,
    ),
  };
}

export async function recordEmployeeLeadView(
  identity: LeadViewIdentity,
  activityDate = getJerusalemTodayIsoDate(),
): Promise<void> {
  if (identity.lead_type === 'new' && !identity.new_lead_id) return;
  if (identity.lead_type === 'legacy' && !identity.legacy_lead_id) return;

  let leadNumber = identity.lead_number;
  // Clients may briefly set "master/?" before the sublead suffix is calculated.
  // Resolve the real display number (same sibling order as Clients.tsx) before storing.
  if (
    identity.lead_type === 'legacy' &&
    identity.legacy_lead_id != null &&
    (!leadNumber || leadNumber.includes('/?') || leadNumber.endsWith('/'))
  ) {
    try {
      const resolved = await resolveLegacyLeadDisplayNumbers([identity.legacy_lead_id]);
      leadNumber = resolved.get(identity.legacy_lead_id) || leadNumber;
    } catch (error) {
      console.warn('[employeeLeadReporting] resolve legacy lead number failed:', error);
    }
  }

  const { error } = await supabase.rpc('upsert_employee_lead_daily_activity', {
    p_activity_date: activityDate,
    p_lead_type: identity.lead_type,
    p_new_lead_id: identity.new_lead_id,
    p_legacy_lead_id: identity.legacy_lead_id,
    p_lead_number: leadNumber,
    p_client_name: identity.client_name,
  });

  if (error) {
    console.warn('[employeeLeadReporting] recordEmployeeLeadView failed:', error.message || error);
  }
}

export async function fetchDailyActivity(
  employeeId: number,
  activityDate: string,
): Promise<EmployeeLeadActivityRow[]> {
  const { data, error } = await supabase
    .from('employee_lead_daily_activity')
    .select(
      'id, employee_id, activity_date, lead_type, new_lead_id, legacy_lead_id, lead_number, client_name, view_count, first_viewed_at, last_viewed_at',
    )
    .eq('employee_id', employeeId)
    .eq('activity_date', activityDate)
    .order('last_viewed_at', { ascending: false });

  if (error) throw error;
  return (data as EmployeeLeadActivityRow[]) ?? [];
}

/** Handler Nominated / Handler Set and above — only these leads appear on daily allocation. */
export const LEAD_ALLOCATION_MIN_STAGE_ID = 105;

export function isLeadAllocationEligibleStage(stage: unknown): boolean {
  const n = Number(stage);
  return Number.isFinite(n) && n >= LEAD_ALLOCATION_MIN_STAGE_ID;
}

type LeadStageLookupIdentity = {
  lead_type: LeadReportingType;
  new_lead_id?: string | null;
  legacy_lead_id?: number | null;
};

/**
 * Resolve current stage ids for new + legacy leads in one batch.
 * Keys use the same shape as leadActivityKey identities where possible.
 */
export async function fetchLeadStagesByIdentity(
  identities: LeadStageLookupIdentity[],
): Promise<Map<string, number>> {
  const stageByKey = new Map<string, number>();
  if (identities.length === 0) return stageByKey;

  const newIds = [
    ...new Set(
      identities
        .filter((row) => row.lead_type === 'new' && row.new_lead_id)
        .map((row) => String(row.new_lead_id)),
    ),
  ];
  const legacyIds = [
    ...new Set(
      identities
        .filter((row) => row.lead_type === 'legacy' && row.legacy_lead_id != null)
        .map((row) => Number(row.legacy_lead_id))
        .filter((id) => Number.isFinite(id)),
    ),
  ];

  const [newResult, legacyResult] = await Promise.all([
    newIds.length > 0
      ? supabase.from('leads').select('id, stage').in('id', newIds)
      : Promise.resolve({ data: [] as { id: string; stage: unknown }[], error: null }),
    legacyIds.length > 0
      ? supabase.from('leads_lead').select('id, stage').in('id', legacyIds)
      : Promise.resolve({ data: [] as { id: number; stage: unknown }[], error: null }),
  ]);

  if (newResult.error) throw newResult.error;
  if (legacyResult.error) throw legacyResult.error;

  for (const row of newResult.data || []) {
    const stage = Number(row.stage);
    if (Number.isFinite(stage)) {
      stageByKey.set(`new:${row.id}`, stage);
    }
  }
  for (const row of legacyResult.data || []) {
    const stage = Number(row.stage);
    if (Number.isFinite(stage)) {
      stageByKey.set(`legacy:${row.id}`, stage);
    }
  }

  return stageByKey;
}

export type LeadCategoryDisplay = {
  id: number | null;
  main: string | null;
  sub: string | null;
};

function parseCategoryJoin(row: {
  category_id?: unknown;
  misc_category?:
    | {
        id?: unknown;
        name?: unknown;
        misc_maincategory?:
          | { name?: unknown }
          | Array<{ name?: unknown }>
          | null;
      }
    | Array<{
        id?: unknown;
        name?: unknown;
        misc_maincategory?:
          | { name?: unknown }
          | Array<{ name?: unknown }>
          | null;
      }>
    | null;
}): LeadCategoryDisplay {
  const cat = Array.isArray(row.misc_category) ? row.misc_category[0] : row.misc_category;
  const sub = typeof cat?.name === 'string' ? cat.name.trim() : '';
  const mainRel = cat?.misc_maincategory;
  const mainObj = Array.isArray(mainRel) ? mainRel[0] : mainRel;
  const main = typeof mainObj?.name === 'string' ? mainObj.name.trim() : '';
  const joinedId = Number(cat?.id);
  const rawId = Number(row.category_id);
  const id = Number.isFinite(joinedId) && joinedId > 0
    ? joinedId
    : Number.isFinite(rawId) && rawId > 0
      ? rawId
      : null;
  return {
    id,
    main: main || null,
    sub: sub || null,
  };
}

/** Batch-resolve main + subcategory for allocation rows. */
export async function fetchLeadCategoriesByIdentity(
  identities: LeadStageLookupIdentity[],
): Promise<Map<string, LeadCategoryDisplay>> {
  const categoryByKey = new Map<string, LeadCategoryDisplay>();
  if (identities.length === 0) return categoryByKey;

  const newIds = [
    ...new Set(
      identities
        .filter((row) => row.lead_type === 'new' && row.new_lead_id)
        .map((row) => String(row.new_lead_id)),
    ),
  ];
  const legacyIds = [
    ...new Set(
      identities
        .filter((row) => row.lead_type === 'legacy' && row.legacy_lead_id != null)
        .map((row) => Number(row.legacy_lead_id))
        .filter((id) => Number.isFinite(id)),
    ),
  ];

  const categorySelect =
    'id, category_id, misc_category!category_id(id, name, parent_id, misc_maincategory!parent_id(id, name))';
  const legacyCategorySelect =
    'id, category_id, misc_category!leads_lead_category_id_fkey(id, name, parent_id, misc_maincategory!parent_id(id, name))';

  const [newResult, legacyResult] = await Promise.all([
    newIds.length > 0
      ? supabase.from('leads').select(categorySelect).in('id', newIds)
      : Promise.resolve({ data: [] as any[], error: null }),
    legacyIds.length > 0
      ? supabase.from('leads_lead').select(legacyCategorySelect).in('id', legacyIds)
      : Promise.resolve({ data: [] as any[], error: null }),
  ]);

  // Fallback FK name used elsewhere for new leads if category_id hint fails
  let newRows = newResult.data || [];
  if (newResult.error) {
    const fallback = await supabase
      .from('leads')
      .select(
        'id, category_id, misc_category!fk_leads_category_id(id, name, parent_id, misc_maincategory!parent_id(id, name))',
      )
      .in('id', newIds);
    if (fallback.error) throw newResult.error;
    newRows = fallback.data || [];
  }
  if (legacyResult.error) throw legacyResult.error;

  for (const row of newRows) {
    categoryByKey.set(`new:${row.id}`, parseCategoryJoin(row));
  }
  for (const row of legacyResult.data || []) {
    categoryByKey.set(`legacy:${row.id}`, parseCategoryJoin(row));
  }

  return categoryByKey;
}

function leadStageLookupKey(identity: LeadStageLookupIdentity): string | null {
  if (identity.lead_type === 'new' && identity.new_lead_id) {
    return `new:${identity.new_lead_id}`;
  }
  if (identity.lead_type === 'legacy' && identity.legacy_lead_id != null) {
    return `legacy:${identity.legacy_lead_id}`;
  }
  return null;
}

/** Keep only leads currently at Handler Nominated (105) or a later stage. */
export async function filterIdentitiesByMinAllocationStage<
  T extends LeadStageLookupIdentity,
>(rows: T[], minStageId: number = LEAD_ALLOCATION_MIN_STAGE_ID): Promise<T[]> {
  if (rows.length === 0) return rows;
  const stageByKey = await fetchLeadStagesByIdentity(rows);
  return rows.filter((row) => {
    const key = leadStageLookupKey(row);
    if (!key) return false;
    const stage = stageByKey.get(key);
    return stage != null && stage >= minStageId;
  });
}

/**
 * Same suffix rules as Clients.tsx: master with no master_id = id (or id/1 when it has
 * subleads); each sublead is masterId/(index+2) ordered by id ascending.
 */
export async function resolveLegacyLeadDisplayNumbers(
  legacyIds: number[],
): Promise<Map<number, string>> {
  const result = new Map<number, string>();
  const uniqueIds = [...new Set(legacyIds.filter((id) => Number.isFinite(id) && id > 0))];
  if (uniqueIds.length === 0) return result;

  const { data: rows, error } = await supabase
    .from('leads_lead')
    .select('id, master_id, lead_number, manual_id')
    .in('id', uniqueIds);
  if (error) throw error;
  if (!rows?.length) return result;

  const masterIds = [
    ...new Set(
      rows
        .map((row) => Number(row.master_id))
        .filter((id) => Number.isFinite(id) && id > 0),
    ),
  ];

  const siblingsByMaster = new Map<number, number[]>();
  if (masterIds.length > 0) {
    const { data: siblings, error: siblingsError } = await supabase
      .from('leads_lead')
      .select('id, master_id')
      .in('master_id', masterIds)
      .not('master_id', 'is', null)
      .order('id', { ascending: true });
    if (siblingsError) throw siblingsError;
    for (const row of siblings || []) {
      const masterId = Number(row.master_id);
      const list = siblingsByMaster.get(masterId) || [];
      list.push(Number(row.id));
      siblingsByMaster.set(masterId, list);
    }
  }

  for (const row of rows) {
    const id = Number(row.id);
    const masterRaw = row.master_id;
    if (masterRaw == null || String(masterRaw).trim() === '') {
      const raw = String(row.lead_number ?? row.manual_id ?? id).trim();
      result.set(id, raw || String(id));
      continue;
    }
    const masterId = Number(masterRaw);
    const siblings = siblingsByMaster.get(masterId) || [id];
    const index = siblings.findIndex((siblingId) => siblingId === id);
    const suffix = index >= 0 ? index + 2 : siblings.length + 2;
    result.set(id, `${masterId}/${suffix}`);
  }

  return result;
}

export type AllocationLeadDisplayMeta = {
  stageId: string | null;
  lead_number: string;
  active_sub_effort_title: string | null;
  category_id: number | null;
  category_main: string | null;
  category_sub: string | null;
};

/** Stage + corrected display lead number (fixes legacy "master/?" placeholders). */
export async function enrichAllocationLeadDisplayMeta(
  rows: Array<{
    key?: string;
    lead_type: LeadReportingType;
    new_lead_id?: string | null;
    legacy_lead_id?: number | null;
    lead_number?: string | null;
  }>,
): Promise<Map<string, AllocationLeadDisplayMeta>> {
  const metaByKey = new Map<string, AllocationLeadDisplayMeta>();
  if (rows.length === 0) return metaByKey;

  const [stageByKey, legacyNumbers, subEffortTitles, categoriesByKey] = await Promise.all([
    fetchLeadStagesByIdentity(rows),
    resolveLegacyLeadDisplayNumbers(
      rows
        .filter((row) => row.lead_type === 'legacy' && row.legacy_lead_id != null)
        .map((row) => Number(row.legacy_lead_id)),
    ),
    fetchActiveSubEffortTitlesByLeadIdentity(supabase, rows),
    fetchLeadCategoriesByIdentity(rows),
  ]);

  for (const row of rows) {
    const lookupKey = leadStageLookupKey(row);
    const activityKey =
      row.key ||
      leadActivityKey({
        lead_type: row.lead_type,
        new_lead_id: row.new_lead_id ?? null,
        legacy_lead_id: row.legacy_lead_id ?? null,
        lead_number: row.lead_number || '',
        client_name: '',
      });
    const stageNum = lookupKey ? stageByKey.get(lookupKey) : undefined;
    let leadNumber = String(row.lead_number || '').trim();
    if (row.lead_type === 'legacy' && row.legacy_lead_id != null) {
      const resolved = legacyNumbers.get(Number(row.legacy_lead_id));
      if (resolved) leadNumber = resolved;
    }
    const category = lookupKey ? categoriesByKey.get(lookupKey) : undefined;
    metaByKey.set(activityKey, {
      stageId: stageNum != null ? String(stageNum) : null,
      lead_number: leadNumber || String(row.legacy_lead_id || row.new_lead_id || ''),
      active_sub_effort_title: lookupKey ? subEffortTitles.get(lookupKey) ?? null : null,
      category_id: category?.id ?? null,
      category_main: category?.main ?? null,
      category_sub: category?.sub ?? null,
    });
  }

  return metaByKey;
}

function parseSubEffortIds(value: unknown): number[] {
  if (!Array.isArray(value)) return [];
  return [...new Set(value.map((id) => Number(id)).filter((id) => Number.isFinite(id) && id > 0))];
}

function isMissingSubEffortIdsColumn(error: unknown): boolean {
  const code = (error as { code?: string } | null)?.code;
  const message = String((error as { message?: string } | null)?.message || '');
  return code === '42703' || code === 'PGRST204' || /sub_effort_ids/i.test(message);
}

export async function fetchDailyAllocation(
  employeeId: number,
  workDate: string,
): Promise<EmployeeDailyAllocation | null> {
  const { data: header, error: headerError } = await supabase
    .from('employee_daily_lead_allocations')
    .select('id, employee_id, work_date, submitted_at, updated_at, notes, other_work_percent')
    .eq('employee_id', employeeId)
    .eq('work_date', workDate)
    .maybeSingle();

  if (headerError) throw headerError;
  if (!header) return null;

  const { data: items, error: itemsError } = await supabase
    .from('employee_daily_lead_allocation_items')
    .select('lead_type, new_lead_id, legacy_lead_id, lead_number, client_name, percent, sub_effort_ids')
    .eq('allocation_id', header.id)
    .order('percent', { ascending: false });

  const loaded = itemsError && isMissingSubEffortIdsColumn(itemsError)
    ? await supabase
        .from('employee_daily_lead_allocation_items')
        .select('lead_type, new_lead_id, legacy_lead_id, lead_number, client_name, percent')
        .eq('allocation_id', header.id)
        .order('percent', { ascending: false })
    : { data: items, error: itemsError };

  if (loaded.error) throw loaded.error;

  return {
    ...(header as Omit<EmployeeDailyAllocation, 'items'>),
    other_work_percent: Number(header.other_work_percent ?? 0),
    items: (loaded.data || []).map((row) => ({
      lead_type: row.lead_type === 'legacy' ? 'legacy' : 'new',
      new_lead_id: row.new_lead_id ? String(row.new_lead_id) : null,
      legacy_lead_id: row.legacy_lead_id != null ? Number(row.legacy_lead_id) : null,
      lead_number: String(row.lead_number || ''),
      client_name: String(row.client_name || ''),
      percent: Number(row.percent) || 0,
      subEffortIds: parseSubEffortIds((row as { sub_effort_ids?: unknown }).sub_effort_ids),
    })),
  };
}

/**
 * Workdays from the reporting start date through today that should have
 * a daily lead allocation. Uses per-employee weekday mask + excluded dates
 * (default: Sun–Thu from 2026-08-06).
 */
export function listExpectedLeadAllocationWorkDates(
  todayIso: string = getJerusalemTodayIsoDate(),
  startIso: string = LEAD_ALLOCATION_REPORTING_START_DATE,
  options?: {
    weekdays?: number[];
    excludedDates?: string[];
  },
): string[] {
  if (!todayIso || todayIso < startIso) return [];
  const weekdays = new Set(
    normalizeLeadTimeReportingWeekdays(options?.weekdays),
  );
  const excluded = new Set(
    normalizeLeadTimeReportingExcludedDates(options?.excludedDates),
  );
  return eachDayInRange(startIso, todayIso).filter((day) => {
    if (excluded.has(day)) return false;
    return weekdays.has(weekdayIndexFromIsoDate(day));
  });
}

export async function fetchSubmittedLeadAllocationDates(
  employeeId: number,
  fromDate: string,
  toDate: string,
): Promise<Set<string>> {
  const { data, error } = await supabase
    .from('employee_daily_lead_allocations')
    .select('work_date')
    .eq('employee_id', employeeId)
    .gte('work_date', fromDate)
    .lte('work_date', toDate);

  if (error) throw error;

  return new Set(
    (data || [])
      .map((row) => String(row.work_date || '').slice(0, 10))
      .filter(Boolean),
  );
}

/** Missing allocation dates ascending (oldest → newest). Newest missing is last. */
export async function fetchMissingLeadAllocationDates(
  employeeId: number,
  options?: {
    todayIso?: string;
    startIso?: string;
    weekdays?: number[];
    excludedDates?: string[];
  },
): Promise<string[]> {
  const today = options?.todayIso ?? getJerusalemTodayIsoDate();
  const start = options?.startIso ?? LEAD_ALLOCATION_REPORTING_START_DATE;

  let weekdays = options?.weekdays;
  let excludedDates = options?.excludedDates;
  if (weekdays == null || excludedDates == null) {
    const { data: emp, error: empError } = await supabase
      .from('tenants_employee')
      .select(
        'lead_time_reporting_weekdays, lead_time_reporting_excluded_dates',
      )
      .eq('id', employeeId)
      .maybeSingle();
    if (empError) throw empError;
    weekdays =
      weekdays ??
      normalizeLeadTimeReportingWeekdays(emp?.lead_time_reporting_weekdays);
    excludedDates =
      excludedDates ??
      normalizeLeadTimeReportingExcludedDates(
        emp?.lead_time_reporting_excluded_dates,
      );
  }

  const sickVacationDates = await fetchSickVacationExemptDatesForEmployee(
    employeeId,
    start,
    today,
  );
  const mergedExcluded = normalizeLeadTimeReportingExcludedDates([
    ...(excludedDates || []),
    ...sickVacationDates,
  ]);

  const expected = listExpectedLeadAllocationWorkDates(today, start, {
    weekdays,
    excludedDates: mergedExcluded,
  });
  if (expected.length === 0) return [];

  const submitted = await fetchSubmittedLeadAllocationDates(
    employeeId,
    expected[0],
    expected[expected.length - 1],
  );

  return expected.filter((day) => !submitted.has(day));
}

/**
 * This week's missing reports, and everything older.
 *
 * The strip of missing days sits beside the date box, where only a handful fit before it starts
 * pushing the page around — and a backlog can reach back to the day reporting began. The week is
 * what someone is actually expected to catch up on, so that stays in view and the rest goes behind
 * a "more" button. Sunday starts the week, as the work week here runs Sunday to Thursday.
 */
export function splitMissingAllocationDatesByWeek(
  missingDates: string[],
  todayIso: string = getJerusalemTodayIsoDate(),
): { thisWeek: string[]; earlier: string[] } {
  const weekStart = getSundayWeekStartKey(todayIso);
  const thisWeek: string[] = [];
  const earlier: string[] = [];

  for (const day of missingDates) {
    // YYYY-MM-DD compares correctly as text, so no date objects are needed here.
    if (String(day || '') >= weekStart) thisWeek.push(day);
    else earlier.push(day);
  }

  return { thisWeek, earlier };
}

export function latestMissingLeadAllocationDate(
  missingDates: string[],
): string | null {
  if (!missingDates.length) return null;
  return missingDates[missingDates.length - 1];
}

export function allocationPercentTotal(items: { percent: number }[]): number {
  return items.reduce((sum, row) => sum + Number(row.percent || 0), 0);
}

/** Leads-only total (excludes other work). */
export function leadAllocationPercentTotal(items: { percent: number }[]): number {
  return allocationPercentTotal(items);
}

export function dailyAllocationGrandTotal(
  leadItems: { percent: number }[],
  otherWorkPercent: number,
): number {
  return allocationPercentTotal(leadItems) + Number(otherWorkPercent || 0);
}

/** A day is a day: leads plus other work can never be worth more than all of it. */
export const ALLOCATION_MAX_TOTAL_PERCENT = 100;

/**
 * How far past 100% a draft reaches, and 0 when it fits.
 *
 * The sliders each clamp themselves to 0–100 but the sum is free, so three leads at 100% is a
 * reachable state. Saving used to rescale that silently, which meant the day someone submitted was
 * not the day they typed — so the total is blocked instead, and this is the number to tell them to
 * take off.
 */
export function allocationOverflowPercent(
  leadItems: { percent: number }[],
  otherWorkPercent: number,
): number {
  /*
   * Measured on the rounded total because that is the number on screen: percentages are displayed
   * whole, so a day showing 100% must never be refused for a fraction nobody can see or remove.
   * A day only counts as over when it reads as 101% or more, and then the amount to take off is a
   * whole percent too.
   */
  const total = Math.round(dailyAllocationGrandTotal(leadItems, otherWorkPercent));
  const over = total - ALLOCATION_MAX_TOTAL_PERCENT;
  return over > 0 ? over : 0;
}

/** Whether a draft is over the 100% maximum and must not be saved. */
export function isAllocationOverAllocated(
  leadItems: { percent: number }[],
  otherWorkPercent: number,
): boolean {
  return allocationOverflowPercent(leadItems, otherWorkPercent) > 0;
}

/** Display whole-number percent (no decimals). */
export function formatAllocationPercent(value: number): string {
  return String(Math.round(Number(value || 0)));
}

/**
 * True when the on-screen whole percent reads as exactly 100%.
 * Minute snapping often lands on 99.6–99.9 / 100.1–100.4, which still display as 100%.
 */
export function isAllocationDisplayTotalComplete(totalPercent: number): boolean {
  return Math.round(Number(totalPercent) || 0) === ALLOCATION_MAX_TOTAL_PERCENT;
}

export type LeadAllocationRowState = {
  key: string;
  lead_type: LeadReportingType;
  new_lead_id: string | null;
  legacy_lead_id: number | null;
  lead_number: string;
  client_name: string;
  percent: number;
  included: boolean;
  pinned?: boolean;
  view_count?: number;
  last_viewed_at?: string;
  stage_id?: string | null;
  active_sub_effort_title?: string | null;
  category_id?: number | null;
  category_main?: string | null;
  category_sub?: string | null;
  subEffortIds?: number[];
};

export type LeadAllocationBucketsState = {
  otherWorkPercent: number;
  rows: LeadAllocationRowState[];
};

function clampAllocationPercent(value: number): number {
  return Math.max(0, Math.min(100, Number(value) || 0));
}

function normalizeAllocationPercent(value: number): number {
  return Math.round(clampAllocationPercent(value));
}

function distributeAllocationTotal(total: number, count: number): number[] {
  if (count <= 0) return [];
  const clampedTotal = Math.max(0, Math.min(100, Math.round(total)));
  if (clampedTotal === 0) return Array.from({ length: count }, () => 0);

  const base = Math.floor(clampedTotal / count);
  const values = Array.from({ length: count }, () => base);
  let remainder = clampedTotal - base * count;
  for (let i = values.length - 1; i >= 0 && remainder > 0; i -= 1) {
    values[i] += 1;
    remainder -= 1;
  }
  return values;
}

function sumIncludedLeadPercents(rows: LeadAllocationRowState[]): number {
  return rows
    .filter((row) => row.included)
    .reduce((sum, row) => sum + Number(row.percent || 0), 0);
}

function scaleLeadPercents(
  rows: LeadAllocationRowState[],
  predicate: (row: LeadAllocationRowState) => boolean,
  targetSum: number,
): LeadAllocationRowState[] {
  const targets = rows.filter((row) => row.included && predicate(row));
  if (targets.length === 0) return rows;

  const clampedTarget = Math.max(0, normalizeAllocationPercent(targetSum));
  const currentSum = targets.reduce((sum, row) => sum + row.percent, 0);

  if (clampedTarget === 0) {
    return rows.map((row) =>
      row.included && predicate(row) ? { ...row, percent: 0 } : row,
    );
  }

  if (currentSum <= 0) {
    const split = distributeAllocationTotal(clampedTarget, targets.length);
    let index = 0;
    return rows.map((row) => {
      if (!row.included || !predicate(row)) return row;
      const percent = split[index];
      index += 1;
      return { ...row, percent };
    });
  }

  const factor = clampedTarget / currentSum;
  const scaled = rows.map((row) =>
    row.included && predicate(row)
      ? { ...row, percent: Math.round(row.percent * factor) }
      : row,
  );

  const scaledSum = scaled
    .filter((row) => row.included && predicate(row))
    .reduce((sum, row) => sum + row.percent, 0);
  const drift = clampedTarget - scaledSum;
  if (drift !== 0) {
    for (let i = scaled.length - 1; i >= 0; i -= 1) {
      if (!scaled[i].included || !predicate(scaled[i])) continue;
      scaled[i] = {
        ...scaled[i],
        percent: Math.max(0, Math.min(100, scaled[i].percent + drift)),
      };
      break;
    }
  }

  return scaled;
}

function normalizeOtherWorkCap(maxOtherWorkPercent: number | undefined): number {
  return Math.max(0, Math.min(100, Math.round(Number(maxOtherWorkPercent ?? 100) || 0)));
}

/**
 * Freely set one lead's percent without moving other leads or other work.
 * Clamped so the whole day (leads + other work + reservedOutsidePercent, e.g. efforts)
 * never exceeds 100%. Under-100% is left as entered.
 */
export function setLeadAllocationPercentDraft(
  rows: LeadAllocationRowState[],
  otherWorkPercent: number,
  leadKey: string,
  nextValue: number,
  reservedOutsidePercent: number = 0,
): LeadAllocationBucketsState {
  const other = Math.max(0, Number(otherWorkPercent) || 0);
  const reserved = Math.max(0, Number(reservedOutsidePercent) || 0);
  const otherIncludedSum = rows
    .filter((row) => row.included && row.key !== leadKey)
    .reduce((sum, row) => sum + Math.max(0, Number(row.percent) || 0), 0);
  const room = Math.max(
    0,
    ALLOCATION_MAX_TOTAL_PERCENT - other - otherIncludedSum - reserved,
  );
  const value = Math.min(room, Math.round(clampAllocationPercent(nextValue) * 100) / 100);
  return {
    otherWorkPercent: other,
    rows: rows.map((row) => {
      if (row.key !== leadKey) return row;
      if (!row.included) return row;
      return { ...row, percent: value, pinned: true };
    }),
  };
}

/**
 * Set other-work percent without moving lead rows.
 * Clamped to the 10%/30% other-work cap and to the room left under 100%
 * (after leads and any reservedOutsidePercent such as efforts).
 */
export function setOtherWorkAllocationPercentDraft(
  rows: LeadAllocationRowState[],
  nextValue: number,
  maxOtherWorkPercent: number = 100,
  reservedOutsidePercent: number = 0,
): LeadAllocationBucketsState {
  const cap = normalizeOtherWorkCap(maxOtherWorkPercent);
  const leadSum = sumIncludedLeadPercents(rows);
  const reserved = Math.max(0, Number(reservedOutsidePercent) || 0);
  const room = Math.max(0, ALLOCATION_MAX_TOTAL_PERCENT - leadSum - reserved);
  const value = Math.round(clampAllocationPercent(nextValue) * 100) / 100;
  return {
    otherWorkPercent: Math.min(value, cap, room),
    rows,
  };
}

/**
 * Include / exclude a lead. On include (or when selection changes), rebalance so
 * the day starts at 100%; after that the user can slide freely.
 */
export function toggleLeadAllocationIncludedDraft(
  rows: LeadAllocationRowState[],
  _otherWorkPercent: number,
  leadKey: string,
  included: boolean,
  maxOtherWorkPercent: number = 100,
): LeadAllocationBucketsState {
  let nextRows = rows.map((row) =>
    row.key === leadKey
      ? {
          ...row,
          included,
          percent: included ? row.percent : 0,
          pinned: included ? row.pinned : false,
        }
      : row,
  );

  if (!included) {
    return syncAllocationTo100(nextRows, maxOtherWorkPercent);
  }

  // Newly chosen lead joins as unpinned so remaining % is shared to reach 100%.
  nextRows = nextRows.map((row) =>
    row.key === leadKey ? { ...row, pinned: false, percent: 0 } : row,
  );
  return rebalanceUnpinnedAndOtherWork(nextRows, maxOtherWorkPercent);
}

/**
 * Select / deselect every lead, then balance to 100% so chosen rows start correct.
 */
export function setAllLeadsIncludedDraft(
  rows: LeadAllocationRowState[],
  _otherWorkPercent: number,
  included: boolean,
  maxOtherWorkPercent: number = 100,
): LeadAllocationBucketsState {
  if (!included) {
    return syncAllocationTo100(
      rows.map((row) => ({ ...row, included: false, percent: 0, pinned: false })),
      maxOtherWorkPercent,
    );
  }

  const nextRows = rows.map((row) => ({
    ...row,
    included: true,
    percent: 0,
    pinned: false,
  }));
  return rebalanceUnpinnedAndOtherWork(nextRows, maxOtherWorkPercent);
}

/**
 * On save: keep the percents the user entered (under 100% is fine).
 * Never scale a short day up to 100%, and never rewrite rows to absorb other-work cap overflow —
 * invalid caps / over-100% totals are refused by validation instead.
 */
export function normalizeAllocationForSave(
  rows: LeadAllocationRowState[],
  otherWorkPercent: number,
  maxOtherWorkPercent: number = 100,
): LeadAllocationBucketsState {
  const cap = normalizeOtherWorkCap(maxOtherWorkPercent);
  const included = rows.filter((row) => row.included);

  if (included.length === 0) {
    const otherOnly = Math.min(
      cap,
      Math.round(clampAllocationPercent(otherWorkPercent) * 100) / 100,
    );
    return {
      otherWorkPercent: otherOnly,
      rows: rows.map((row) => ({ ...row, percent: 0, pinned: false })),
    };
  }

  const nextRows = rows.map((row) => {
    if (!row.included) return { ...row, percent: 0, pinned: false };
    return {
      ...row,
      percent: Math.round(clampAllocationPercent(row.percent) * 100) / 100,
      pinned: false,
    };
  });
  const nextOther = Math.min(
    cap,
    Math.round(clampAllocationPercent(otherWorkPercent) * 100) / 100,
  );

  const leadSum = sumIncludedLeadPercents(nextRows);
  const grand = leadSum + nextOther;
  if (grand > ALLOCATION_MAX_TOTAL_PERCENT + PERCENT_TOLERANCE) {
    // Leave values as entered so the page can show the over-100% error; do not rescale.
    return { otherWorkPercent: nextOther, rows: nextRows };
  }

  return { otherWorkPercent: nextOther, rows: nextRows };
}

/**
 * Other work may never exceed its cap, so any excess is absorbed by the included leads.
 * With no included leads there is nothing to absorb it; the page blocks saving instead.
 */
function capOtherWorkIntoLeads(
  state: LeadAllocationBucketsState,
  maxOtherWorkPercent: number,
): LeadAllocationBucketsState {
  const cap = normalizeOtherWorkCap(maxOtherWorkPercent);
  if (state.otherWorkPercent <= cap) return state;
  const hasIncluded = state.rows.some((row) => row.included);
  if (!hasIncluded) return state;

  const rows = scaleLeadPercents(state.rows, (row) => row.included, 100 - cap);
  return { otherWorkPercent: cap, rows };
}

/** Smallest total the included leads must hold so other work stays within its cap. */
export function minIncludedLeadTotalPercent(maxOtherWorkPercent: number): number {
  return 100 - normalizeOtherWorkCap(maxOtherWorkPercent);
}

/** Lowest value one lead slider may take before other work would breach its cap. */
export function minLeadAllocationPercent(
  rows: LeadAllocationRowState[],
  leadKey: string,
  maxOtherWorkPercent: number = 100,
): number {
  const hasIncluded = rows.some((row) => row.included);
  if (!hasIncluded) return 0;
  const otherIncludedSum = rows
    .filter((row) => row.included && row.key !== leadKey)
    .reduce((sum, row) => sum + row.percent, 0);
  const floor = minIncludedLeadTotalPercent(maxOtherWorkPercent) - otherIncludedSum;
  return Math.max(0, Math.min(100, Math.round(floor)));
}

/** Split flex space equally between other work and unpinned included leads. */
function rebalanceUnpinnedAndOtherWork(
  rows: LeadAllocationRowState[],
  maxOtherWorkPercent: number = 100,
): LeadAllocationBucketsState {
  const pinnedLeadSum = rows
    .filter((row) => row.included && row.pinned)
    .reduce((sum, row) => sum + row.percent, 0);
  const unpinnedIncluded = rows.filter((row) => row.included && !row.pinned);
  const flexTotal = normalizeAllocationPercent(100 - pinnedLeadSum);

  if (unpinnedIncluded.length === 0) {
    return capOtherWorkIntoLeads(
      {
        otherWorkPercent: flexTotal,
        rows: rows.map((row) => (!row.included ? { ...row, percent: 0 } : row)),
      },
      maxOtherWorkPercent,
    );
  }

  const split = distributeAllocationTotal(flexTotal, 1 + unpinnedIncluded.length);
  let unpinnedIndex = 0;
  const nextRows = rows.map((row) => {
    if (!row.included) return { ...row, percent: 0 };
    if (row.pinned) return row;
    const percent = split[1 + unpinnedIndex] ?? 0;
    unpinnedIndex += 1;
    return { ...row, percent };
  });

  return capOtherWorkIntoLeads(
    {
      otherWorkPercent: split[0] ?? 0,
      rows: nextRows,
    },
    maxOtherWorkPercent,
  );
}

/** Keep pinned lead values; flex other work to reach 100%. Shrink unpinned leads if needed. */
export function syncAllocationTo100(
  rows: LeadAllocationRowState[],
  maxOtherWorkPercent: number = 100,
): LeadAllocationBucketsState {
  const included = rows.filter((row) => row.included);
  if (included.length === 0) {
    return {
      otherWorkPercent: 100,
      rows: rows.map((row) => ({ ...row, percent: 0 })),
    };
  }

  let nextRows = rows.map((row) => (!row.included ? { ...row, percent: 0 } : row));
  let leadSum = sumIncludedLeadPercents(nextRows);
  let otherWork = normalizeAllocationPercent(100 - leadSum);

  if (otherWork >= 0) {
    return capOtherWorkIntoLeads(
      { otherWorkPercent: otherWork, rows: nextRows },
      maxOtherWorkPercent,
    );
  }

  otherWork = 0;
  const overflow = leadSum - 100;
  const unpinnedSum = nextRows
    .filter((row) => row.included && !row.pinned)
    .reduce((sum, row) => sum + row.percent, 0);

  if (unpinnedSum > 0) {
    nextRows = scaleLeadPercents(
      nextRows,
      (row) => row.included && !row.pinned,
      Math.max(0, unpinnedSum - overflow),
    );
    leadSum = sumIncludedLeadPercents(nextRows);
    otherWork = normalizeAllocationPercent(100 - leadSum);
  }

  if (otherWork < 0) {
    nextRows = scaleLeadPercents(nextRows, (row) => row.included, 100);
    otherWork = 0;
  }

  return capOtherWorkIntoLeads(
    { otherWorkPercent: otherWork, rows: nextRows },
    maxOtherWorkPercent,
  );
}

/** Highest value one lead slider may take: everything left once other work drops to 0. */
export function maxLeadAllocationPercent(
  rows: LeadAllocationRowState[],
  leadKey: string,
): number {
  const otherIncludedSum = rows
    .filter((row) => row.included && row.key !== leadKey)
    .reduce((sum, row) => sum + row.percent, 0);
  return Math.max(0, Math.min(100, Math.round(100 - otherIncludedSum)));
}

/**
 * Pin a lead percent; only other work absorbs the difference.
 * The value is clamped to the room left between other work's 0 and its cap, so dragging one
 * lead never drags the other lead rows along with it.
 */
export function setLeadAllocationPercent(
  rows: LeadAllocationRowState[],
  leadKey: string,
  nextValue: number,
  maxOtherWorkPercent: number = 100,
): LeadAllocationBucketsState {
  const target = rows.find((row) => row.key === leadKey);
  if (!target?.included) return syncAllocationTo100(rows, maxOtherWorkPercent);

  // Allow hundredths so budget "max minutes" can land between whole percents.
  const value =
    Math.round(clampAllocationPercent(nextValue) * 100) / 100;
  const otherIncludedSum = rows
    .filter((row) => row.included && row.key !== leadKey)
    .reduce((sum, row) => sum + row.percent, 0);
  const ceiling = Math.round(clampAllocationPercent(100 - otherIncludedSum) * 100) / 100;
  const floor = minLeadAllocationPercent(rows, leadKey, maxOtherWorkPercent);
  const clampedValue = Math.min(Math.max(value, Math.min(floor, ceiling)), ceiling);

  const nextRows = rows.map((row) => {
    if (!row.included) return row.percent === 0 ? row : { ...row, percent: 0 };
    if (row.key !== leadKey) return row;
    return { ...row, percent: clampedValue, pinned: true };
  });

  const otherWorkPercent = Math.min(
    normalizeOtherWorkCap(maxOtherWorkPercent),
    Math.max(0, normalizeAllocationPercent(100 - otherIncludedSum - clampedValue)),
  );
  return { otherWorkPercent, rows: nextRows };
}

/** Set other work; unpinned leads share the remaining percent. Pinned leads stay fixed. */
export function setOtherWorkAllocationPercent(
  rows: LeadAllocationRowState[],
  nextValue: number,
  maxOtherWorkPercent: number = 100,
): LeadAllocationBucketsState {
  const cappedMax = Math.max(
    0,
    Math.min(100, Math.round(Number(maxOtherWorkPercent) || 100)),
  );
  const other = Math.min(normalizeAllocationPercent(nextValue), cappedMax);
  const pinnedLeadSum = rows
    .filter((row) => row.included && row.pinned)
    .reduce((sum, row) => sum + row.percent, 0);
  const unpinnedIncluded = rows.filter((row) => row.included && !row.pinned);

  if (unpinnedIncluded.length === 0) {
    return {
      otherWorkPercent: Math.min(
        normalizeAllocationPercent(100 - pinnedLeadSum),
        cappedMax,
      ),
      rows,
    };
  }

  let remaining = normalizeAllocationPercent(100 - other - pinnedLeadSum);
  if (remaining < 0) remaining = 0;

  const split = distributeAllocationTotal(remaining, unpinnedIncluded.length);
  let index = 0;
  const nextRows = rows.map((row) => {
    if (!row.included) return { ...row, percent: 0 };
    if (row.pinned) return row;
    const percent = split[index];
    index += 1;
    return { ...row, percent };
  });

  return { otherWorkPercent: other, rows: nextRows };
}

export function toggleLeadAllocationIncluded(
  rows: LeadAllocationRowState[],
  leadKey: string,
  included: boolean,
  maxOtherWorkPercent: number = 100,
): LeadAllocationBucketsState {
  let nextRows = rows.map((row) =>
    row.key === leadKey
      ? {
          ...row,
          included,
          percent: included ? row.percent : 0,
          pinned: included ? row.pinned : false,
        }
      : row,
  );

  if (!included) {
    return syncAllocationTo100(nextRows, maxOtherWorkPercent);
  }

  nextRows = nextRows.map((row) =>
    row.key === leadKey ? { ...row, pinned: false, percent: 0 } : row,
  );
  return rebalanceUnpinnedAndOtherWork(nextRows, maxOtherWorkPercent);
}

export function addLeadToAllocationBuckets(
  rows: LeadAllocationRowState[],
  newRow: LeadAllocationRowState,
  maxOtherWorkPercent: number = 100,
): LeadAllocationBucketsState {
  const nextRows: LeadAllocationRowState[] = [
    { ...newRow, included: true, pinned: false, percent: 0 },
    ...rows,
  ];
  return rebalanceUnpinnedAndOtherWork(nextRows, maxOtherWorkPercent);
}

/** @deprecated Use rebalanceUnpinnedAndOtherWork via toggle/add flows. */
export function rebalanceFlexAllocationBuckets(
  _otherWorkPercent: number,
  _otherWorkPinned: boolean,
  rows: LeadAllocationRowState[],
  maxOtherWorkPercent: number = 100,
): LeadAllocationBucketsState {
  return rebalanceUnpinnedAndOtherWork(rows, maxOtherWorkPercent);
}

export function isAllocationPercentValid(items: { percent: number }[]): boolean {
  if (items.length === 0) return false;
  const total = allocationPercentTotal(items);
  return Math.abs(total - 100) <= PERCENT_TOLERANCE;
}

export function isDailyAllocationValid(
  leadItems: { percent: number }[],
  otherWorkPercent: number,
  maxOtherWorkPercent: number = 100,
): boolean {
  const other = Number(otherWorkPercent || 0);
  const cappedMax = Math.max(0, Math.min(100, Number(maxOtherWorkPercent) || 100));
  if (other < 0 || other > cappedMax + PERCENT_TOLERANCE) return false;
  const leadTotal = allocationPercentTotal(leadItems);
  const grand = leadTotal + other;
  if (grand <= PERCENT_TOLERANCE) return false;
  if (grand > ALLOCATION_MAX_TOTAL_PERCENT + PERCENT_TOLERANCE) return false;
  if (other > 0 && leadItems.length === 0) return true;
  if (leadItems.length === 0) return false;
  return leadItems.every((item) => Number(item.percent) > 0);
}

/** Leads, other work, and area efforts together may fill up to 100% of the day. */
export function isCombinedAllocationValid(
  leadItems: { percent: number }[],
  otherWorkPercent: number,
  effortItems: { percent: number; effortId: string }[],
  maxOtherWorkPercent: number = 100,
): boolean {
  const other = Number(otherWorkPercent || 0);
  const cappedMax = Math.max(0, Math.min(100, Number(maxOtherWorkPercent) || 100));
  if (other < 0 || other > cappedMax + PERCENT_TOLERANCE) return false;
  if (leadItems.some((item) => !(Number(item.percent) > 0))) return false;
  if (effortItems.length === 0) return false;
  if (effortItems.some((item) => !(Number(item.percent) > 0) || !effortById(item.effortId))) {
    return false;
  }
  const grand =
    allocationPercentTotal(leadItems) + other + allocationPercentTotal(effortItems);
  if (grand <= PERCENT_TOLERANCE) return false;
  return grand <= ALLOCATION_MAX_TOTAL_PERCENT + PERCENT_TOLERANCE;
}

/**
 * Prepare shares for save: keep under-100% totals as entered, refuse to quietly rescale over 100%.
 * Rounding drift on an exact 100% mix is absorbed by the largest share.
 */
export function scaleSharesTo100(values: number[]): number[] {
  const safe = values.map((value) => Math.max(0, Number(value) || 0));
  const sum = safe.reduce((total, value) => total + value, 0);
  if (sum <= 0) return safe.map(() => 0);
  if (sum > ALLOCATION_MAX_TOTAL_PERCENT + PERCENT_TOLERANCE) {
    return safe.map((value) => Math.round(value * 100) / 100);
  }
  if (sum < ALLOCATION_MAX_TOTAL_PERCENT - PERCENT_TOLERANCE) {
    return safe.map((value) => Math.round(value * 100) / 100);
  }
  const scaled = safe.map((value) => Math.round(value * 100) / 100);
  const drift =
    Math.round((ALLOCATION_MAX_TOTAL_PERCENT - scaled.reduce((total, value) => total + value, 0)) * 100) /
    100;
  if (drift !== 0) {
    let index = 0;
    scaled.forEach((value, i) => {
      if (value > scaled[index]) index = i;
    });
    scaled[index] = Math.max(0, Math.round((scaled[index] + drift) * 100) / 100);
  }
  return scaled;
}

/** One minute — below this, worked vs allocated is treated as a rounding match. */
export const ALLOCATION_HOUR_MATCH_MS = 60_000;

export function allocationHoursShortfallMs(
  dayWorkedMs: number,
  allocatedPercent: number,
): number {
  const worked = Math.max(0, Number(dayWorkedMs) || 0);
  if (worked <= 0) return 0;
  const allocated = allocationPercentToWorkedMs(worked, allocatedPercent);
  const short = worked - allocated;
  return short >= ALLOCATION_HOUR_MATCH_MS ? short : 0;
}

export function allocationHoursOverflowMs(
  dayWorkedMs: number,
  allocatedPercent: number,
): number {
  const worked = Math.max(0, Number(dayWorkedMs) || 0);
  if (worked <= 0) return 0;
  const allocated = allocationPercentToWorkedMs(worked, allocatedPercent);
  const over = allocated - worked;
  return over >= ALLOCATION_HOUR_MATCH_MS ? over : 0;
}

/**
 * Stretch every positive share so they fill 100% of the day. Zeros stay zero — only lines the
 * person already put time on absorb the remainder.
 */
export function scalePositiveSharesToTarget(values: number[], target: number): number[] {
  const safe = values.map((value) => Math.max(0, Number(value) || 0));
  const clampedTarget = Math.max(0, Math.min(ALLOCATION_MAX_TOTAL_PERCENT, Math.round(Number(target) || 0)));
  const positiveIndexes = safe
    .map((value, index) => (value > 0 ? index : -1))
    .filter((index) => index >= 0);
  if (positiveIndexes.length === 0) return safe;
  if (clampedTarget <= 0) {
    const next = [...safe];
    positiveIndexes.forEach((index) => {
      next[index] = 0;
    });
    return next;
  }

  const positives = positiveIndexes.map((index) => safe[index]);
  const sum = positives.reduce((total, value) => total + value, 0);
  if (sum <= 0) return safe;

  const rounded = positives.map((value) => Math.round((value / sum) * clampedTarget * 100) / 100);
  const drift =
    Math.round((clampedTarget - rounded.reduce((total, value) => total + value, 0)) * 100) / 100;
  if (drift !== 0) {
    let index = 0;
    rounded.forEach((value, i) => {
      if (value > rounded[index]) index = i;
    });
    rounded[index] = Math.max(0, Math.round((rounded[index] + drift) * 100) / 100);
  }

  const next = [...safe];
  positiveIndexes.forEach((sourceIndex, i) => {
    next[sourceIndex] = rounded[i];
  });
  return next;
}

export function scalePositiveSharesTo100(values: number[]): number[] {
  return scalePositiveSharesToTarget(values, ALLOCATION_MAX_TOTAL_PERCENT);
}

export type DayAllocationHourState<T extends { percent: number }> = {
  rows: LeadAllocationRowState[];
  otherWorkPercent: number;
  effortDrafts: Record<string, T>;
};

function mapDayAllocationShares<T extends { percent: number }>(
  state: DayAllocationHourState<T>,
  mapPercent: (percent: number) => number,
  thenBalancePositive: boolean,
): DayAllocationHourState<T> {
  const effortIds = Object.keys(state.effortDrafts);
  const included = state.rows.filter((row) => row.included);
  const values = [
    ...included.map((row) => mapPercent(Number(row.percent) || 0)),
    mapPercent(Number(state.otherWorkPercent) || 0),
    ...effortIds.map((id) => mapPercent(Number(state.effortDrafts[id]?.percent) || 0)),
  ];
  const nextValues = thenBalancePositive ? scalePositiveSharesTo100(values) : values;

  let cursor = 0;
  const rows = state.rows.map((row) => {
    if (!row.included) return { ...row, percent: 0 };
    const percent = Math.max(0, nextValues[cursor] ?? 0);
    cursor += 1;
    return { ...row, percent };
  });
  const otherWorkPercent = Math.max(0, nextValues[cursor] ?? 0);
  cursor += 1;
  const effortDrafts = { ...state.effortDrafts };
  for (const id of effortIds) {
    const current = effortDrafts[id];
    if (!current) continue;
    effortDrafts[id] = {
      ...current,
      percent: Math.max(0, nextValues[cursor] ?? current.percent),
    };
    cursor += 1;
  }
  return { rows, otherWorkPercent, effortDrafts };
}

/** Spread leftover worked time onto every line that already has hours, then the day is full. */
export function balanceFilledDayAllocationToWorkedHours<T extends { percent: number }>(
  state: DayAllocationHourState<T>,
  maxOtherWorkPercent: number = 100,
): DayAllocationHourState<T> {
  const balanced = mapDayAllocationShares(state, (percent) => percent, true);
  const cap = normalizeOtherWorkCap(maxOtherWorkPercent);
  if (balanced.otherWorkPercent <= cap) return balanced;

  const leftover = Math.max(0, ALLOCATION_MAX_TOTAL_PERCENT - cap);
  const effortIds = Object.keys(balanced.effortDrafts);
  const rest = [
    ...balanced.rows.filter((row) => row.included).map((row) => Number(row.percent) || 0),
    ...effortIds.map((id) => Number(balanced.effortDrafts[id]?.percent) || 0),
  ];
  const scaledRest = scalePositiveSharesToTarget(rest, leftover);
  let cursor = 0;
  const rows = balanced.rows.map((row) => {
    if (!row.included) return { ...row, percent: 0 };
    const percent = scaledRest[cursor] ?? 0;
    cursor += 1;
    return { ...row, percent };
  });
  const effortDrafts = { ...balanced.effortDrafts };
  for (const id of effortIds) {
    const current = effortDrafts[id];
    if (!current) continue;
    effortDrafts[id] = { ...current, percent: scaledRest[cursor] ?? current.percent };
    cursor += 1;
  }
  return { rows, otherWorkPercent: cap, effortDrafts };
}

export function dayAllocationHasFilledShares<T extends { percent: number }>(
  state: DayAllocationHourState<T>,
): boolean {
  if (state.rows.some((row) => row.included && Number(row.percent) > 0)) return true;
  if (Number(state.otherWorkPercent) > 0) return true;
  return Object.values(state.effortDrafts).some((draft) => Number(draft?.percent) > 0);
}

/**
 * Keep the same clocked minutes on each line after the work-day length changes, so shortening
 * From–To to the allocated total does not shrink those minutes a second time.
 */
export function rescaleDayAllocationToWorkedMs<T extends { percent: number }>(
  state: DayAllocationHourState<T>,
  fromWorkedMs: number,
  toWorkedMs: number,
): DayAllocationHourState<T> {
  const fromMs = Math.max(0, Number(fromWorkedMs) || 0);
  const toMs = Math.max(0, Number(toWorkedMs) || 0);
  if (fromMs <= 0 || toMs <= 0) return state;
  const mapped = mapDayAllocationShares(
    state,
    (percent) => (allocationPercentToWorkedMs(fromMs, percent) / toMs) * 100,
    false,
  );
  return mapDayAllocationShares(mapped, (percent) => percent, true);
}

export async function saveDailyAllocation(params: {
  employeeId: number;
  userId: string;
  workDate: string;
  items: AllocationItemInput[];
  otherWorkPercent?: number;
  notes?: string | null;
  /**
   * When set, these effort shares are saved with the day and count toward 100%.
   * Omit it to leave Handling saves on the lead-only check.
   */
  effortItems?: EffortAllocationInput[];
  maxOtherWorkPercent?: number;
}): Promise<EmployeeDailyAllocation> {
  const otherWorkPercent = Number(params.otherWorkPercent ?? 0);
  const effortItems = params.effortItems;
  if (effortItems) {
    if (
      !isCombinedAllocationValid(
        params.items,
        otherWorkPercent,
        effortItems,
        params.maxOtherWorkPercent ?? 100,
      )
    ) {
      throw new Error('Leads, other work, and efforts must add up to at most 100%.');
    }
  } else if (!isDailyAllocationValid(params.items, otherWorkPercent, params.maxOtherWorkPercent ?? 100)) {
    throw new Error('Leads and other work must add up to at most 100%.');
  }

  const now = new Date().toISOString();
  const { data: existing, error: existingError } = await supabase
    .from('employee_daily_lead_allocations')
    .select('id')
    .eq('employee_id', params.employeeId)
    .eq('work_date', params.workDate)
    .maybeSingle();

  if (existingError) throw existingError;

  let allocationId = existing?.id as number | undefined;

  if (allocationId) {
    const { error: updateError } = await supabase
      .from('employee_daily_lead_allocations')
      .update({
        updated_at: now,
        notes: params.notes ?? null,
        other_work_percent: Number(otherWorkPercent.toFixed(2)),
      })
      .eq('id', allocationId);

    if (updateError) throw updateError;

    const { error: deleteError } = await supabase
      .from('employee_daily_lead_allocation_items')
      .delete()
      .eq('allocation_id', allocationId);

    if (deleteError) throw deleteError;
  } else {
    const { data: inserted, error: insertError } = await supabase
      .from('employee_daily_lead_allocations')
      .insert({
        employee_id: params.employeeId,
        user_id: params.userId,
        work_date: params.workDate,
        submitted_at: now,
        updated_at: now,
        notes: params.notes ?? null,
        other_work_percent: Number(otherWorkPercent.toFixed(2)),
      })
      .select('id')
      .single();

    if (insertError) throw insertError;
    allocationId = inserted.id as number;
  }

  const rows = params.items.map((item) => ({
    allocation_id: allocationId,
    lead_type: item.lead_type,
    new_lead_id: item.new_lead_id,
    legacy_lead_id: item.legacy_lead_id,
    lead_number: item.lead_number,
    client_name: item.client_name,
    percent: Number(item.percent.toFixed(2)),
    sub_effort_ids: item.subEffortIds ?? [],
  }));

  if (rows.length > 0) {
    const { error: itemsError } = await supabase
      .from('employee_daily_lead_allocation_items')
      .insert(rows);

    if (itemsError && isMissingSubEffortIdsColumn(itemsError)) {
      const hasChoices = rows.some((row) => row.sub_effort_ids.length > 0);
      if (hasChoices) {
        throw new Error(
          'Sub efforts are not saved yet. Run sql/2026-11-18_employee_effort_allocations.sql in Supabase, then save again.',
        );
      }
      const { error: retryError } = await supabase.from('employee_daily_lead_allocation_items').insert(
        rows.map(({ sub_effort_ids: _ignored, ...row }) => row),
      );
      if (retryError) throw retryError;
    } else if (itemsError) {
      throw itemsError;
    }
  }

  if (effortItems && allocationId) {
    try {
      await replaceDailyEffortAllocations(allocationId, effortItems);
    } catch (effortError) {
      if (isMissingEffortAllocationsTable(effortError)) {
        throw new Error(
          'Effort allocations are not set up yet. Run sql/2026-11-18_employee_effort_allocations.sql in Supabase, then save again.',
        );
      }
      throw effortError;
    }
  }

  const saved = await fetchDailyAllocation(params.employeeId, params.workDate);
  if (!saved) {
    throw new Error('Failed to load saved allocation.');
  }
  return saved;
}

export function isMissingEffortAllocationsTable(error: unknown): boolean {
  const code = (error as { code?: string } | null)?.code;
  const message = String((error as { message?: string } | null)?.message || '');
  return code === '42P01' || code === '42703' || code === 'PGRST204' || code === 'PGRST205' || /does not exist|schema cache|department_id|department_ids|firm_ids|lead_links/i.test(message);
}

function isMissingEffortLinkColumns(error: unknown): boolean {
  const code = (error as { code?: string } | null)?.code;
  const message = String((error as { message?: string } | null)?.message || '');
  return code === '42703' || code === 'PGRST204' || /firm_ids|lead_links|department_ids/i.test(message);
}

function parseEffortLeadLinks(value: unknown): EffortLeadLink[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((row) => {
    if (!row || typeof row !== 'object') return [];
    const record = row as Record<string, unknown>;
    const key = String(record.key || '');
    const leadType = record.lead_type === 'legacy' || record.lead_type === 'new' ? record.lead_type : null;
    if (!key || !leadType) return [];
    const legacyRaw = record.legacy_lead_id;
    const legacyLeadId =
      legacyRaw != null && Number.isFinite(Number(legacyRaw)) ? Number(legacyRaw) : null;
    return [{
      key,
      leadType,
      newLeadId: record.new_lead_id ? String(record.new_lead_id) : null,
      legacyLeadId,
      leadNumber: String(record.lead_number || ''),
      clientName: String(record.client_name || ''),
    }];
  });
}

function parseDepartmentIds(row: { department_id?: unknown; department_ids?: unknown }): number[] {
  if (Array.isArray(row.department_ids)) {
    const ids = [...new Set(row.department_ids.map((id) => Number(id)).filter((id) => Number.isFinite(id)))];
    if (ids.length > 0) return ids;
  }
  if (row.department_id != null && Number.isFinite(Number(row.department_id))) {
    return [Number(row.department_id)];
  }
  return [];
}

function effortLeadLinksPayload(leads: EffortLeadLink[]) {
  return leads.map((lead) => ({
    key: lead.key,
    lead_type: lead.leadType,
    new_lead_id: lead.newLeadId,
    legacy_lead_id: lead.legacyLeadId,
    lead_number: lead.leadNumber,
    client_name: lead.clientName,
  }));
}

export async function fetchDailyEffortAllocations(
  allocationId: number,
): Promise<EffortAllocationInput[]> {
  const withLinks = await supabase
    .from('employee_daily_effort_allocation_items')
    .select('area, effort_id, percent, department_id, department_ids, firm_ids, lead_links')
    .eq('allocation_id', allocationId);

  let rows = withLinks.data;
  let error = withLinks.error;
  let linksAvailable = true;
  if (error && isMissingEffortLinkColumns(error)) {
    linksAvailable = false;
    const fallback = await supabase
      .from('employee_daily_effort_allocation_items')
      .select('area, effort_id, percent, department_id')
      .eq('allocation_id', allocationId);
    rows = fallback.data;
    error = fallback.error;
  }
  if (error) throw error;

  const firmIds = linksAvailable
    ? [...new Set((rows || []).flatMap((row) => (Array.isArray(row.firm_ids) ? row.firm_ids.map(String) : [])))]
    : [];
  const firmsById = new Map<string, EffortFirmLink>();
  if (firmIds.length > 0) {
    const firms = await fetchExternalFirmsByIds(firmIds);
    for (const firm of firms) {
      firmsById.set(firm.id, {
        id: firm.id,
        name: firm.name,
        imageUrl: firm.profileImageUrl || null,
      });
    }
  }

  return (rows || []).flatMap((row) => {
    const effortId = String(row.effort_id || '');
    const catalogEffort = effortById(effortId);
    const areaRaw = String(row.area || catalogEffort?.area || '');
    const area: EffortAreaId | null =
      areaRaw === 'marketing' || areaRaw === 'sales' || areaRaw === 'finances' || areaRaw === 'development'
        ? areaRaw
        : null;
    const percent = Number(row.percent || 0);
    if (!area || !effortId || !(percent > 0)) return [];
    const departmentRaw = row.department_id;
    const departmentIds = linksAvailable
      ? parseDepartmentIds(row)
      : departmentRaw != null && Number.isFinite(Number(departmentRaw))
        ? [Number(departmentRaw)]
        : [];
    const storedFirmIds = linksAvailable && Array.isArray(row.firm_ids) ? row.firm_ids.map(String) : [];
    const firms = storedFirmIds.flatMap((id) => {
      const firm = firmsById.get(id);
      return firm ? [firm] : [{ id, name: 'Firm', imageUrl: null }];
    });
    const leads = linksAvailable ? parseEffortLeadLinks(row.lead_links) : [];
    return [{ area, effortId, percent, departmentIds, firms, leads }];
  });
}

export async function replaceDailyEffortAllocations(
  allocationId: number,
  items: EffortAllocationInput[],
): Promise<void> {
  const { error: deleteError } = await supabase
    .from('employee_daily_effort_allocation_items')
    .delete()
    .eq('allocation_id', allocationId);

  if (deleteError) throw deleteError;
  if (items.length === 0) return;

  const baseRows = items.map((item) => ({
    allocation_id: allocationId,
    area: item.area,
    effort_id: item.effortId,
    percent: Number(item.percent.toFixed(2)),
    department_id: item.departmentIds[0] ?? null,
  }));
  const linkedRows = items.map((item, index) => ({
    ...baseRows[index],
    firm_ids: (item.firms ?? []).map((firm) => firm.id),
    lead_links: effortLeadLinksPayload(item.leads ?? []),
    department_ids: item.departmentIds ?? [],
  }));

  const { error: insertError } = await supabase
    .from('employee_daily_effort_allocation_items')
    .insert(linkedRows);

  if (!insertError) return;
  const hasLinks = items.some(
    (item) =>
      (item.firms?.length ?? 0) > 0 ||
      (item.leads?.length ?? 0) > 0 ||
      (item.departmentIds?.length ?? 0) > 1,
  );
  if (isMissingEffortLinkColumns(insertError) && !hasLinks) {
    const { error: retryError } = await supabase
      .from('employee_daily_effort_allocation_items')
      .insert(baseRows);
    if (retryError) throw retryError;
    return;
  }
  throw insertError;
}

export type EffortAllocationReportRow = {
  allocationId: number;
  employeeId: number;
  employeeName: string;
  employeePhotoUrl: string | null;
  departmentId: number | null;
  departmentName: string | null;
  workDate: string;
  area: EffortAreaId;
  effortId: string;
  percent: number;
  /** Departments this effort time is for. Empty is General. */
  targetDepartmentIds: number[];
};

export async function fetchEffortAllocationReport(params: {
  fromDate?: string | null;
  toDate?: string | null;
  departmentId?: number | null;
  employeeSearch?: string;
}): Promise<EffortAllocationReportRow[]> {
  const PAGE = 1000;
  const raw: any[] = [];
  let selectDepartmentIds = true;

  for (let from = 0; ; from += PAGE) {
    let query = supabase
      .from('employee_daily_effort_allocation_items')
      .select(
        `
        area,
        effort_id,
        percent,
        ${selectDepartmentIds ? 'department_id,\n        department_ids,' : 'department_id,'}
        employee_daily_lead_allocations!inner (
          id,
          employee_id,
          work_date,
          tenants_employee!employee_id (
            id,
            display_name,
            photo_url,
            photo,
            department_id,
            tenant_departement!department_id (
              id,
              name
            )
          )
        )
      `,
      )
      .order('id', { ascending: false })
      .range(from, from + PAGE - 1);

    if (params.fromDate) {
      query = query.gte('employee_daily_lead_allocations.work_date', params.fromDate);
    }
    if (params.toDate) {
      query = query.lte('employee_daily_lead_allocations.work_date', params.toDate);
    }

    const { data, error } = await query;
    if (error) {
      if (selectDepartmentIds && isMissingEffortLinkColumns(error)) {
        selectDepartmentIds = false;
        from -= PAGE;
        continue;
      }
      throw error;
    }
    const batch = data || [];
    raw.push(...batch);
    if (batch.length < PAGE) break;
  }

  const search = params.employeeSearch?.trim().toLowerCase() || '';
  const departmentId = params.departmentId ?? null;
  const rows: EffortAllocationReportRow[] = [];

  for (const item of raw) {
    const effortId = String(item.effort_id || '');
    const effort = effortById(effortId);
    const areaRaw = String(item.area || effort?.area || '');
    if (
      areaRaw !== 'marketing' &&
      areaRaw !== 'sales' &&
      areaRaw !== 'finances' &&
      areaRaw !== 'development'
    ) {
      continue;
    }
    const alloc = Array.isArray(item.employee_daily_lead_allocations)
      ? item.employee_daily_lead_allocations[0]
      : item.employee_daily_lead_allocations;
    const emp = Array.isArray(alloc?.tenants_employee)
      ? alloc.tenants_employee[0]
      : alloc?.tenants_employee;
    if (!alloc || !emp) continue;

    const dept = Array.isArray(emp.tenant_departement)
      ? emp.tenant_departement[0]
      : emp.tenant_departement;
    const employeeName = String(emp.display_name || '').trim() || `Employee ${emp.id}`;
    if (search && !employeeName.toLowerCase().includes(search)) continue;
    if (departmentId != null && Number(emp.department_id) !== departmentId) continue;

    rows.push({
      allocationId: Number(alloc.id),
      employeeId: Number(emp.id),
      employeeName,
      employeePhotoUrl: emp.photo_url || emp.photo || null,
      departmentId: emp.department_id != null ? Number(emp.department_id) : null,
      departmentName: dept?.name ? String(dept.name) : null,
      workDate: String(alloc.work_date || '').slice(0, 10),
      area: areaRaw,
      effortId,
      percent: Number(item.percent || 0),
      targetDepartmentIds: parseDepartmentIds(item),
    });
  }

  return rows;
}

/** Delete the day's allocation so it returns to the unsaved / null default state. */
export async function deleteDailyAllocation(
  employeeId: number,
  workDate: string,
): Promise<void> {
  const { error } = await supabase
    .from('employee_daily_lead_allocations')
    .delete()
    .eq('employee_id', employeeId)
    .eq('work_date', workDate);

  if (error) throw error;
}

export async function fetchAllocationReport(params: {
  /** Inclusive lower bound. Omit / null = no lower bound (Show all). */
  fromDate?: string | null;
  /** Inclusive upper bound. Omit / null = no upper bound. */
  toDate?: string | null;
  departmentId?: number | null;
  employeeSearch?: string;
}): Promise<AllocationReportRow[]> {
  const PAGE = 1000;
  const allocations: any[] = [];
  let includeSubEfforts = true;

  for (let from = 0; ; from += PAGE) {
    let allocationQuery = supabase
      .from('employee_daily_lead_allocations')
      .select(
        `
      id,
      employee_id,
      work_date,
      submitted_at,
      other_work_percent,
      tenants_employee!employee_id (
        id,
        display_name,
        photo_url,
        photo,
        min_hours,
        hour_rate,
        department_id,
        tenant_departement!department_id (
          id,
          name
        )
      ),
      employee_daily_lead_allocation_items (
        lead_type,
        new_lead_id,
        legacy_lead_id,
        lead_number,
        client_name,
        percent${includeSubEfforts ? ',\n        sub_effort_ids' : ''}
      )
    `,
      )
      .order('work_date', { ascending: false })
      .range(from, from + PAGE - 1);

    if (params.fromDate) {
      allocationQuery = allocationQuery.gte('work_date', params.fromDate);
    }
    if (params.toDate) {
      allocationQuery = allocationQuery.lte('work_date', params.toDate);
    }

    const { data, error } = await allocationQuery;
    if (error) {
      if (includeSubEfforts && isMissingSubEffortIdsColumn(error)) {
        includeSubEfforts = false;
        from -= PAGE;
        continue;
      }
      throw error;
    }
    const batch = data || [];
    allocations.push(...batch);
    if (batch.length < PAGE) break;
  }

  const search = params.employeeSearch?.trim().toLowerCase() || '';
  const departmentId = params.departmentId ?? null;

  const rows: AllocationReportRow[] = [];

  for (const alloc of allocations) {
    const emp = Array.isArray(alloc.tenants_employee)
      ? alloc.tenants_employee[0]
      : alloc.tenants_employee;
    if (!emp) continue;

    const dept = Array.isArray(emp.tenant_departement)
      ? emp.tenant_departement[0]
      : emp.tenant_departement;

    const employeeName = emp.display_name?.trim() || `Employee #${emp.id}`;
    const employeePhotoUrl =
      (typeof emp.photo_url === 'string' && emp.photo_url.trim()) ||
      (typeof emp.photo === 'string' && emp.photo.trim()) ||
      null;
    const employeeMinHours = normalizeEmployeeMinHours(emp.min_hours);
    const employeeHourRate = normalizeEmployeeHourRate(emp.hour_rate);
    if (search && !employeeName.toLowerCase().includes(search)) continue;
    if (departmentId != null && Number(emp.department_id) !== departmentId) continue;

    const items = Array.isArray(alloc.employee_daily_lead_allocation_items)
      ? alloc.employee_daily_lead_allocation_items
      : alloc.employee_daily_lead_allocation_items
        ? [alloc.employee_daily_lead_allocation_items]
        : [];

    const otherWorkPercent = Number(alloc.other_work_percent ?? 0);
    if (otherWorkPercent > 0) {
      rows.push({
        allocation_id: alloc.id,
        employee_id: alloc.employee_id,
        employee_name: employeeName,
        employee_photo_url: employeePhotoUrl,
        employee_min_hours: employeeMinHours,
        employee_hour_rate: employeeHourRate,
        department_id: emp.department_id ?? null,
        department_name: dept?.name ?? null,
        work_date: alloc.work_date,
        submitted_at: alloc.submitted_at,
        is_other_work: true,
        lead_type: null,
        new_lead_id: null,
        legacy_lead_id: null,
        lead_number: '—',
        client_name: 'Other work',
        percent: otherWorkPercent,
        subEffortIds: [],
      });
    }

    for (const item of items) {
      rows.push({
        allocation_id: alloc.id,
        employee_id: alloc.employee_id,
        employee_name: employeeName,
        employee_photo_url: employeePhotoUrl,
        employee_min_hours: employeeMinHours,
        employee_hour_rate: employeeHourRate,
        department_id: emp.department_id ?? null,
        department_name: dept?.name ?? null,
        work_date: alloc.work_date,
        submitted_at: alloc.submitted_at,
        is_other_work: false,
        lead_type: item.lead_type,
        new_lead_id: item.new_lead_id,
        legacy_lead_id: item.legacy_lead_id,
        lead_number: item.lead_number,
        client_name: item.client_name,
        percent: Number(item.percent),
        subEffortIds: parseSubEffortIds(item.sub_effort_ids),
      });
    }
  }

  rows.sort((a, b) => {
    const dateCmp = b.work_date.localeCompare(a.work_date);
    if (dateCmp !== 0) return dateCmp;
    const nameCmp = a.employee_name.localeCompare(b.employee_name, undefined, {
      sensitivity: 'base',
    });
    if (nameCmp !== 0) return nameCmp;
    return b.percent - a.percent;
  });

  return rows;
}

export async function fetchDepartmentsForFilter(): Promise<{ id: number; name: string }[]> {
  const { data, error } = await supabase
    .from('tenant_departement')
    .select('id, name')
    .order('name', { ascending: true });

  if (error) throw error;

  return (data || [])
    .map((row: { id: number; name: string | null }) => ({
      id: row.id,
      name: row.name?.trim() || `Department #${row.id}`,
    }))
    .filter((row) => row.id != null);
}

export function buildClientRouteFromAllocationRow(row: {
  is_other_work?: boolean;
  lead_type: LeadReportingType | null;
  lead_number: string;
  legacy_lead_id: number | null;
}): string | null {
  if (row.is_other_work) return null;
  if (row.lead_type === 'legacy' && row.legacy_lead_id != null) {
    const leadNumber = String(row.lead_number || '').trim();
    // Match Clients.tsx: legacy subleads use ?lead= for the display number.
    if (leadNumber.includes('/')) {
      return `/clients/${encodeURIComponent(String(row.legacy_lead_id))}?lead=${encodeURIComponent(leadNumber)}`;
    }
    return `/clients/${encodeURIComponent(String(row.legacy_lead_id))}`;
  }
  return `/clients/${encodeURIComponent(row.lead_number)}`;
}

/** Split 100% equally across n integer buckets (last items absorb remainder). */
export function equalSplitPercents(count: number): number[] {
  return distributeAllocationTotal(100, count);
}

/** When one slider changes, scale other included leads to fill remaining percent. */
export function redistributePercents(
  percents: number[],
  changedIndex: number,
  nextValue: number,
): number[] {
  if (percents.length === 0) return [];
  if (percents.length === 1) return [100];

  const clamped = Math.max(0, Math.min(100, nextValue));
  const result = [...percents];
  result[changedIndex] = clamped;

  const otherIndexes = result.map((_, i) => i).filter((i) => i !== changedIndex);
  const remaining = 100 - clamped;
  const otherTotal = otherIndexes.reduce((sum, i) => sum + result[i], 0);

  if (otherIndexes.length === 0) {
    result[changedIndex] = 100;
    return result;
  }

  if (otherTotal <= 0) {
    const split = equalSplitPercents(otherIndexes.length);
    otherIndexes.forEach((idx, i) => {
      result[idx] = split[i];
    });
    return result.map((v) => Math.round(v * 100) / 100);
  }

  otherIndexes.forEach((idx) => {
    result[idx] = Math.round(((result[idx] / otherTotal) * remaining) * 100) / 100;
  });

  const drift = 100 - result.reduce((sum, v) => sum + v, 0);
  if (Math.abs(drift) > 0.001) {
    const lastOther = otherIndexes[otherIndexes.length - 1];
    result[lastOther] = Math.round((result[lastOther] + drift) * 100) / 100;
  }

  return result;
}

export function formatAllocationWorkedDuration(ms: number): string {
  return formatDurationMs(Math.max(0, ms));
}

export const DEFAULT_EMPLOYEE_MIN_HOURS = 8;

export function normalizeEmployeeMinHours(value: unknown): number {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < 0) return DEFAULT_EMPLOYEE_MIN_HOURS;
  return parsed;
}

export function minHoursToMs(hours: number): number {
  return Math.round(normalizeEmployeeMinHours(hours) * 60 * 60 * 1000);
}

export type WorkedHoursVsMinComparison = {
  status: 'below' | 'above' | 'met';
  differenceMs: number;
  minHours: number;
};

export function compareWorkedHoursToMin(
  totalWorkedMs: number,
  minHours: number,
): WorkedHoursVsMinComparison {
  const minMs = minHoursToMs(minHours);
  const workedMs = Math.max(0, totalWorkedMs);
  const normalizedMinHours = normalizeEmployeeMinHours(minHours);

  if (workedMs < minMs) {
    return {
      status: 'below',
      differenceMs: minMs - workedMs,
      minHours: normalizedMinHours,
    };
  }

  if (workedMs > minMs) {
    return {
      status: 'above',
      differenceMs: workedMs - minMs,
      minHours: normalizedMinHours,
    };
  }

  return {
    status: 'met',
    differenceMs: 0,
    minHours: normalizedMinHours,
  };
}

export function formatWorkedHoursDifferenceLabel(
  comparison: WorkedHoursVsMinComparison,
): string {
  if (comparison.status === 'met') {
    return `Minimum met (${comparison.minHours}h)`;
  }

  const prefix = comparison.status === 'below' ? '−' : '+';
  const direction = comparison.status === 'below' ? 'below' : 'above';
  return `${prefix}${formatAllocationWorkedDuration(comparison.differenceMs)} ${direction} minimum (${comparison.minHours}h)`;
}

export function allocationPercentToWorkedMs(totalWorkedMs: number, percent: number): number {
  const safeTotal = Math.max(0, totalWorkedMs);
  const safePercent = Math.max(0, Math.min(100, Number(percent) || 0));
  return Math.round((safeTotal * safePercent) / 100);
}

/**
 * When a day's shares add up past 100%, shrink this row's percent so reported time/cost
 * cannot exceed the clocked day. Under-100% days are left as entered.
 */
export function effectiveAllocationPercentForDay(
  percent: number,
  dayTotalPercent: number,
): number {
  const safePercent = Math.max(0, Number(percent) || 0);
  const dayTotal = Math.max(0, Number(dayTotalPercent) || 0);
  if (dayTotal <= ALLOCATION_MAX_TOTAL_PERCENT + PERCENT_TOLERANCE) return safePercent;
  return (safePercent * ALLOCATION_MAX_TOTAL_PERCENT) / dayTotal;
}

export function allocationPercentToWorkedMsForDay(
  totalWorkedMs: number,
  percent: number,
  dayTotalPercent: number,
): number {
  return allocationPercentToWorkedMs(
    totalWorkedMs,
    effectiveAllocationPercentForDay(percent, dayTotalPercent),
  );
}

/** Snap a share to the nearest minute of the day, inside the allowed range. */
export function snapAllocationPercent(
  percent: number,
  dayWorkedMs: number,
  minPercent = 0,
  maxPercent = 100,
): number {
  const min = Math.max(0, Math.min(100, Number(minPercent) || 0));
  const max = Math.max(min, Math.min(100, Number.isFinite(maxPercent) ? maxPercent : 100));
  const raw = Number(percent);
  const bounded = Math.max(min, Math.min(max, Number.isFinite(raw) ? raw : min));
  const totalMinutes = Math.round(Math.max(0, dayWorkedMs) / 60_000);
  if (totalMinutes <= 1) return Math.round(bounded * 10) / 10;
  const minMinutes = Math.ceil((min / 100) * totalMinutes - 1e-9);
  const maxMinutes = Math.floor((max / 100) * totalMinutes + 1e-9);
  const snapped = Math.round((bounded / 100) * totalMinutes);
  const minutes = Math.max(minMinutes, Math.min(maxMinutes, snapped));
  return (minutes / totalMinutes) * 100;
}

export function normalizeEmployeeHourRate(value: unknown): number | null {
  if (value == null || value === '') return null;
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < 0) return null;
  return parsed;
}

export const OVERTIME_HOUR_RATE_MULTIPLIER = 1.25;

export function workedMsToBillableHours(
  workedMs: number,
  minHours?: number | null,
): number {
  const hours = Math.max(0, workedMs) / (1000 * 60 * 60);
  if (minHours == null) return hours;

  const minHoursNum = normalizeEmployeeMinHours(minHours);
  const regularHours = Math.min(hours, minHoursNum);
  const overtimeHours = Math.max(0, hours - minHoursNum);
  return regularHours + overtimeHours * OVERTIME_HOUR_RATE_MULTIPLIER;
}

export function workedMsToCostNis(
  workedMs: number,
  hourRate: number | null,
  minHours?: number | null,
): number | null {
  if (hourRate == null || !Number.isFinite(hourRate) || hourRate <= 0) return null;
  const billableHours = workedMsToBillableHours(workedMs, minHours);
  return Math.round(hourRate * billableHours * 100) / 100;
}

/** Fixed monthly hours used to derive salary → hourly rate (avg monthly salary ÷ this). */
export const SALARY_COST_HOURS_PER_MONTH = 127;

/**
 * @deprecated Hourly rate now uses {@link SALARY_COST_HOURS_PER_MONTH} (127), not min_hours × days.
 * Kept for any legacy imports.
 */
export const SALARY_COST_WORKING_DAYS_PER_MONTH = 22;

/**
 * Hourly rate from average monthly salary: salary ÷ {@link SALARY_COST_HOURS_PER_MONTH}.
 * `minHours` is ignored (kept for call-site compatibility with older min_hours-based formula).
 */
export function salaryToHourlyRateNis(
  avgMonthlySalaryNis: number | null | undefined,
  _minHours?: number,
  hoursPerMonth: number = SALARY_COST_HOURS_PER_MONTH,
): number | null {
  if (avgMonthlySalaryNis == null || !Number.isFinite(avgMonthlySalaryNis) || avgMonthlySalaryNis <= 0) {
    return null;
  }
  const monthlyHours =
    Number.isFinite(hoursPerMonth) && hoursPerMonth > 0
      ? hoursPerMonth
      : SALARY_COST_HOURS_PER_MONTH;
  return Math.round((avgMonthlySalaryNis / monthlyHours) * 100) / 100;
}

/** Lead/row cost as a percent of average monthly salary (total cost = salary). */
export function salaryPercentToCostNis(
  avgMonthlySalaryNis: number | null | undefined,
  percent: number,
): number | null {
  if (avgMonthlySalaryNis == null || !Number.isFinite(avgMonthlySalaryNis) || avgMonthlySalaryNis <= 0) {
    return null;
  }
  const safePercent = Math.max(0, Math.min(100, Number(percent) || 0));
  return Math.round(((avgMonthlySalaryNis * safePercent) / 100) * 100) / 100;
}

/** Row cost from allocated worked time × derived salary hourly rate (no overtime markup). */
export function workedMsAtHourlyRateToCostNis(
  workedMs: number,
  hourRateNis: number | null | undefined,
): number | null {
  if (hourRateNis == null || !Number.isFinite(hourRateNis) || hourRateNis <= 0) return null;
  const hours = Math.max(0, workedMs) / (1000 * 60 * 60);
  return Math.round(hours * hourRateNis * 100) / 100;
}

export function allocationPercentToCostNis(
  totalWorkedMs: number,
  percent: number,
  hourRate: number | null,
  minHours: number,
): number | null {
  const totalCostNis = workedMsToCostNis(totalWorkedMs, hourRate, minHours);
  if (totalCostNis == null) return null;
  const safePercent = Math.max(0, Math.min(100, Number(percent) || 0));
  return Math.round((totalCostNis * safePercent) / 100 * 100) / 100;
}

export function formatAllocationCostNis(amount: number | null | undefined): string {
  if (amount == null || !Number.isFinite(amount)) return '—';
  return new Intl.NumberFormat('he-IL', {
    style: 'currency',
    currency: 'ILS',
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  }).format(amount);
}

/** Total counted clock-in milliseconds per employee for a single calendar day. */
export function buildDailyClockInMsByEmployee(
  records: ClockInWithEmployee[],
): Map<number, number> {
  const counted = filterCountedClockInRecords(records);
  const totals = new Map<number, number>();
  const now = Date.now();

  for (const record of counted) {
    const employeeId = record.employee_id;
    if (employeeId == null) continue;
    const start = new Date(record.clock_in_time).getTime();
    const end = record.clock_out_time ? new Date(record.clock_out_time).getTime() : now;
    const durationMs = Math.max(0, end - start);
    totals.set(employeeId, (totals.get(employeeId) ?? 0) + durationMs);
  }

  return totals;
}

export type ClockedOutEmployeeRef = {
  employeeId: number;
  employeeName: string;
  departmentId: number | null;
  departmentName: string | null;
  photoUrl: string | null;
  minHours: number;
  hourRate: number | null;
  bonusesRole: string | null;
  leadTimeReportingEnabled: boolean;
  leadTimeReportingWeekdays: number[];
  leadTimeReportingExcludedDates: string[];
};

function resolveClockInEmployee(record: ClockInWithEmployee): {
  employeeName: string;
  departmentId: number | null;
  departmentName: string | null;
  photoUrl: string | null;
  minHours: number;
  hourRate: number | null;
  bonusesRole: string | null;
  leadTimeReportingEnabled: boolean;
  leadTimeReportingWeekdays: number[];
  leadTimeReportingExcludedDates: string[];
} {
  const emp = Array.isArray(record.tenants_employee)
    ? record.tenants_employee[0]
    : record.tenants_employee;
  const employeeId = record.employee_id ?? 0;
  const dept = Array.isArray(emp?.tenant_departement)
    ? emp.tenant_departement[0]
    : emp?.tenant_departement;

  return {
    employeeName: emp?.display_name?.trim() || `Employee #${employeeId}`,
    departmentId: emp?.department_id ?? null,
    departmentName: dept?.name?.trim() || null,
    photoUrl: emp?.photo_url?.trim() || null,
    minHours: normalizeEmployeeMinHours(emp?.min_hours),
    hourRate: normalizeEmployeeHourRate(emp?.hour_rate),
    bonusesRole:
      typeof emp?.bonuses_role === 'string' ? emp.bonuses_role.trim() : null,
    leadTimeReportingEnabled: isLeadTimeReportingEnabledFlag(
      emp?.lead_time_reporting_enabled,
    ),
    leadTimeReportingWeekdays: normalizeLeadTimeReportingWeekdays(
      emp?.lead_time_reporting_weekdays,
    ),
    leadTimeReportingExcludedDates: normalizeLeadTimeReportingExcludedDates(
      emp?.lead_time_reporting_excluded_dates,
    ),
  };
}

/** Employees with at least one approved clock-in/out session on the day. */
export function collectClockedOutEmployeesForDay(
  records: ClockInWithEmployee[],
): Map<number, ClockedOutEmployeeRef> {
  const counted = filterCountedClockInRecords(records);
  const map = new Map<number, ClockedOutEmployeeRef>();

  for (const record of counted) {
    const employeeId = record.employee_id;
    if (employeeId == null || !record.clock_out_time) continue;
    if (map.has(employeeId)) continue;

    const {
      employeeName,
      departmentId,
      departmentName,
      photoUrl,
      minHours,
      hourRate,
      bonusesRole,
      leadTimeReportingEnabled,
      leadTimeReportingWeekdays,
      leadTimeReportingExcludedDates,
    } = resolveClockInEmployee(record);
    map.set(employeeId, {
      employeeId,
      employeeName,
      departmentId,
      departmentName,
      photoUrl,
      minHours,
      hourRate,
      bonusesRole,
      leadTimeReportingEnabled,
      leadTimeReportingWeekdays,
      leadTimeReportingExcludedDates,
    });
  }

  return map;
}

/** Employee IDs linked to superuser accounts (admin lead-allocation reporters). */
export async function fetchSuperuserEmployeeIds(): Promise<Set<number>> {
  const { data, error } = await supabase
    .from('users')
    .select('employee_id, is_superuser')
    .not('employee_id', 'is', null);

  if (error) throw error;

  const ids = new Set<number>();
  for (const row of data || []) {
    const isSuper =
      row.is_superuser === true ||
      row.is_superuser === 'true' ||
      row.is_superuser === 1;
    if (!isSuper || row.employee_id == null) continue;
    ids.add(Number(row.employee_id));
  }
  return ids;
}

export async function fetchSubmittedAllocationEmployeeIds(
  workDate: string,
): Promise<Set<number>> {
  const { data, error } = await supabase
    .from('employee_daily_lead_allocations')
    .select('employee_id')
    .eq('work_date', workDate);

  if (error) throw error;

  return new Set(
    (data || [])
      .map((row: { employee_id: number }) => row.employee_id)
      .filter((id) => id != null),
  );
}

export type MissingLeadReportingEmployee = ClockedOutEmployeeRef & {
  workedMs: number;
  costNis: number | null;
};

function jerusalemIsoDateFromTimestamp(iso: string): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: JERUSALEM_TZ,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(iso));
}

/** Employee with past days (yesterday and earlier) still missing a lead allocation. */
export type MissingLeadReportingBacklogRow = {
  employeeId: number;
  employeeName: string;
  departmentId: number | null;
  departmentName: string | null;
  photoUrl: string | null;
  /** Ascending ISO dates the employee clocked out without submitting. */
  missingDates: string[];
};

/**
 * Admin backlog of missing lead reporting — independent of any single work-date filter.
 * Only employees with lead_time_reporting_enabled; yesterday and earlier; only days they clocked out.
 */
export async function fetchMissingLeadReportingBacklog(params?: {
  departmentId?: number | null;
  employeeSearch?: string;
  todayIso?: string;
  startIso?: string;
}): Promise<MissingLeadReportingBacklogRow[]> {
  const today = params?.todayIso ?? getJerusalemTodayIsoDate();
  const start = params?.startIso ?? LEAD_ALLOCATION_REPORTING_START_DATE;
  if (!today || today <= start) return [];

  const fromDate = start;
  const toDate = today;

  const clockRecords = await fetchClockInRecordsInRange(fromDate, toDate);
  const sickVacationByEmployee = await fetchSickVacationExemptDatesByEmployee(
    fromDate,
    toDate,
  );

  const counted = filterCountedClockInRecords(clockRecords);
  const clockedOutDatesByEmployee = new Map<number, Set<string>>();
  const profileByEmployee = new Map<number, ClockedOutEmployeeRef>();

  for (const record of counted) {
    const employeeId = record.employee_id;
    if (employeeId == null || !record.clock_out_time) continue;
    const day = jerusalemIsoDateFromTimestamp(record.clock_in_time);
    if (!day || day < start || day >= today) continue;

    let dates = clockedOutDatesByEmployee.get(employeeId);
    if (!dates) {
      dates = new Set();
      clockedOutDatesByEmployee.set(employeeId, dates);
    }
    dates.add(day);

    if (!profileByEmployee.has(employeeId)) {
      const resolved = resolveClockInEmployee(record);
      profileByEmployee.set(employeeId, {
        employeeId,
        ...resolved,
      });
    }
  }

  const eligibleIds = Array.from(clockedOutDatesByEmployee.keys()).filter((id) => {
    const profile = profileByEmployee.get(id);
    if (!profile) return false;
    return canAccessLeadTimeReport({
      leadTimeReportingEnabled: profile.leadTimeReportingEnabled,
    });
  });

  if (eligibleIds.length === 0) return [];

  const { data, error } = await supabase
    .from('employee_daily_lead_allocations')
    .select('employee_id, work_date')
    .in('employee_id', eligibleIds)
    .gte('work_date', fromDate)
    .lt('work_date', toDate);

  if (error) throw error;

  const submittedByEmployee = new Map<number, Set<string>>();
  for (const row of data || []) {
    const employeeId = row.employee_id as number | null;
    const workDate = String(row.work_date || '').slice(0, 10);
    if (employeeId == null || !workDate) continue;
    let set = submittedByEmployee.get(employeeId);
    if (!set) {
      set = new Set();
      submittedByEmployee.set(employeeId, set);
    }
    set.add(workDate);
  }

  const search = params?.employeeSearch?.trim().toLowerCase() || '';
  const departmentId = params?.departmentId ?? null;
  const rows: MissingLeadReportingBacklogRow[] = [];

  for (const employeeId of eligibleIds) {
    const profile = profileByEmployee.get(employeeId);
    if (!profile) continue;
    if (departmentId != null && profile.departmentId !== departmentId) continue;
    if (search && !profile.employeeName.toLowerCase().includes(search)) continue;

    const clockedDays = clockedOutDatesByEmployee.get(employeeId);
    if (!clockedDays) continue;

    const expectedPast = listExpectedLeadAllocationWorkDates(today, start, {
      weekdays: profile.leadTimeReportingWeekdays,
      excludedDates: [
        ...profile.leadTimeReportingExcludedDates,
        ...Array.from(sickVacationByEmployee.get(employeeId) || []),
      ],
    }).filter((day) => day < today);

    const submitted = submittedByEmployee.get(employeeId) || new Set<string>();
    const missingDates = expectedPast.filter(
      (day) => clockedDays.has(day) && !submitted.has(day),
    );
    if (missingDates.length === 0) continue;

    rows.push({
      employeeId,
      employeeName: profile.employeeName,
      departmentId: profile.departmentId,
      departmentName: profile.departmentName,
      photoUrl: profile.photoUrl,
      missingDates,
    });
  }

  return rows.sort((a, b) => a.employeeName.localeCompare(b.employeeName));
}

export function listMissingLeadReportingEmployees(params: {
  clockedOutEmployees: Map<number, ClockedOutEmployeeRef>;
  reportedEmployeeIds: Set<number>;
  clockInMsByEmployee: Map<number, number>;
  departmentId?: number | null;
  employeeSearch?: string;
  /** Average monthly gross salary (last 6 months). Total cost = salary when provided. */
  avgMonthlySalaryByEmployee?: Map<number, number>;
  /**
   * Work date being reviewed. Missing reporting only applies to yesterday and
   * earlier (strictly before Jerusalem today) — never today or future dates.
   */
  workDate?: string;
  todayIso?: string;
  /** Employee IDs with users.is_superuser (admins required to report). */
  superuserEmployeeIds?: Set<number>;
  /** Approved sick/vacation dates that should not require a lead allocation. */
  sickVacationExemptDatesByEmployee?: Map<number, Set<string>>;
}): MissingLeadReportingEmployee[] {
  const today = params.todayIso ?? getJerusalemTodayIsoDate();
  if (params.workDate != null && params.workDate >= today) {
    return [];
  }

  const search = params.employeeSearch?.trim().toLowerCase() || '';
  const departmentId = params.departmentId ?? null;
  const rows: MissingLeadReportingEmployee[] = [];

  for (const employee of params.clockedOutEmployees.values()) {
    if (departmentId != null && employee.departmentId !== departmentId) continue;
    if (search && !employee.employeeName.toLowerCase().includes(search)) continue;
    if (params.reportedEmployeeIds.has(employee.employeeId)) continue;

    if (
      !canAccessLeadTimeReport({
        leadTimeReportingEnabled: employee.leadTimeReportingEnabled,
      })
    ) {
      continue;
    }

    const sickVacationDates = Array.from(
      params.sickVacationExemptDatesByEmployee?.get(employee.employeeId) || [],
    );

    // Skip dates that are not required for this employee’s schedule.
    if (
      params.workDate &&
      !listExpectedLeadAllocationWorkDates(params.workDate, LEAD_ALLOCATION_REPORTING_START_DATE, {
        weekdays: employee.leadTimeReportingWeekdays,
        excludedDates: [
          ...employee.leadTimeReportingExcludedDates,
          ...sickVacationDates,
        ],
      }).includes(params.workDate)
    ) {
      continue;
    }

    const workedMs = params.clockInMsByEmployee.get(employee.employeeId) ?? 0;
    const avgSalary = params.avgMonthlySalaryByEmployee?.get(employee.employeeId);
    const costNis =
      avgSalary != null && Number.isFinite(avgSalary) && avgSalary > 0
        ? Math.round(avgSalary * 100) / 100
        : workedMsToCostNis(workedMs, employee.hourRate, employee.minHours);
    rows.push({
      ...employee,
      workedMs,
      costNis,
    });
  }

  return rows.sort((a, b) => a.employeeName.localeCompare(b.employeeName));
}

export function countMissingLeadReporting(params: {
  clockedOutEmployees: Map<number, ClockedOutEmployeeRef>;
  reportedEmployeeIds: Set<number>;
  departmentId?: number | null;
  employeeSearch?: string;
  workDate?: string;
  todayIso?: string;
  superuserEmployeeIds?: Set<number>;
}): number {
  return listMissingLeadReportingEmployees({
    ...params,
    clockInMsByEmployee: new Map(),
  }).length;
}

export async function fetchDailyClockInMsByEmployee(
  workDate: string,
): Promise<Map<number, number>> {
  const records = await fetchClockInRecordsInRange(workDate, workDate);
  return buildDailyClockInMsByEmployee(records);
}

/** Allocation-aware day totals (pending lead-allocation replacements count). */
export async function fetchAllocationClockInMsByEmployee(
  workDate: string,
): Promise<Map<number, number>> {
  const records = await fetchClockInRecordsInRange(workDate, workDate);
  return buildAllocationClockInMsByEmployee(records);
}
