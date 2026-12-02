import React, { useMemo, useState } from 'react';
import {
  BuildingOffice2Icon,
  CalendarDaysIcon,
  EnvelopeIcon,
  MapPinIcon,
  PhoneIcon,
  VideoCameraIcon,
} from '@heroicons/react/24/outline';
import { getValidTeamsLink } from '../lib/meetingJoinLink';
import {
  formatMeetingDate as formatBookedMeetingDate,
  MEETING_BOOKED_UI_MARKER,
  type AiMeetingSummary,
} from '../lib/aiMeetingBooking';
import { getLeadRoleIcon } from '../lib/leadEmployeeRoles';
import { getSoftStageBadgeStyle, getStageColour, getStageName } from '../lib/stageUtils';
import { formatChatCurrencyText } from '../lib/leadCurrencyDisplay';
import { ChatLeadNumberText } from './ChatLeadNumberText';
import { ChatEmployeeAvatar, ChatEmployeeNameText, type ChatEmployeeHit } from './ChatEmployeeNameText';
import UnavailabilityTypeBadge from './UnavailabilityTypeBadge';
import {
  caseHandlingStatusLabelLocalized,
  caseHandlingTableLabels,
  localizeCaseHandlingDetail,
  localizeCaseHandlingDocument,
  type CaseHandlingChatLocale,
} from '../lib/caseHandlingChatLocale';

export type ChatMeetingFact = {
  date?: string | null;
  time?: string | null;
  location?: string | null;
  status?: string | null;
  summary?: string | null;
  brief?: string | null;
  missing?: boolean;
};

export type ChatMeetingCardData = {
  leadNumber?: string;
  displayName?: string;
  caseBrief?: string | null;
  nextMeeting?: ChatMeetingFact | null;
  askedMeeting?: ChatMeetingFact | null;
  otherUpcoming?: Array<ChatMeetingFact | null>;
  recentPast?: Array<ChatMeetingFact | null>;
};

export function parseClientMeetingCard(raw: string): ChatMeetingCardData | null {
  try {
    const parsed = JSON.parse(raw) as ChatMeetingCardData & { kind?: string };
    if (!parsed || typeof parsed !== 'object') return null;
    if (
      parsed.kind === 'calendar_day' ||
      parsed.kind === 'signed_contracts' ||
      parsed.kind === 'paid_payments' ||
      parsed.kind === 'due_payments' ||
      parsed.kind === 'payment_reminders' ||
      parsed.kind === 'send_invoices' ||
      parsed.kind === 'missed_comms' ||
      parsed.kind === 'expenses' ||
      parsed.kind === 'lead_summary'
    ) {
      return null;
    }
    if (!parsed.leadNumber && !parsed.nextMeeting && !parsed.askedMeeting && !parsed.recentPast) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export type ChatCalendarMeetingItem = {
  time?: string | null;
  leadNumber?: string | null;
  name?: string | null;
  location?: string | null;
  joinUrl?: string | null;
  manager?: string | null;
  helper?: string | null;
  category?: string | null;
  topic?: string | null;
  totalValue?: string | null;
  scheduler?: string | null;
  stage?: string | null;
  internal?: boolean;
  participants?: string[] | null;
};

export type ChatCalendarDayData = {
  kind: 'calendar_day';
  date?: string;
  count?: number;
  meetings: ChatCalendarMeetingItem[];
};

function cleanCardText(value?: string | null): string {
  const text = String(value || '').trim();
  return !text || text === '—' ? '' : text;
}

function CalendarStageBadge({ stage, dark = false }: { stage: string; dark?: boolean }) {
  const stageStr = stage.trim();
  if (!stageStr) return null;
  const stageName = getStageName(stageStr) || stageStr;
  const stageColour = getStageColour(stageStr);
  const softBadgeStyle = getSoftStageBadgeStyle(stageColour, stageStr, { dark });

  return (
    <span
      className="badge stage-badge ai-cal-meeting-stage-badge rounded-full shrink-0 border-0 text-xs px-2.5 py-0.5"
      style={{
        backgroundColor: softBadgeStyle.backgroundColor,
        color: softBadgeStyle.color,
      }}
      title={stageName}
    >
      {stageName}
    </span>
  );
}

function uniqueCardPeople(values: Array<string | null | undefined>): string[] {
  const seen = new Set<string>();
  const names: string[] = [];
  for (const value of values) {
    for (const part of String(value || '').split(/,|\band\b/i)) {
      const name = part.replace(/\+\d+\s+more/i, '').replace(/[.,;]+$/g, '').trim();
      if (!name || name === '—') continue;
      const key = name.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      names.push(name);
    }
  }
  return names;
}

function isOnlineMeetingLocation(location?: string | null): boolean {
  const value = String(location || '').trim().toLowerCase();
  return value === 'online' || value === 'teams' || value === 'zoom';
}

function isPhoneCallLocation(location?: string | null): boolean {
  const value = String(location || '').trim().toLowerCase();
  return (
    value === '11' ||
    value === 'phone' ||
    value === 'phonecall' ||
    value === 'phone call' ||
    value.includes('phone call')
  );
}

function isEmailMeetingLocation(location?: string | null): boolean {
  const value = String(location || '').trim().toLowerCase();
  return (
    value === '18' ||
    value === 'e-mail' ||
    value === 'email' ||
    value === 'e-mail meeting' ||
    value === 'email meeting' ||
    value.includes('e-mail meeting') ||
    value.includes('email meeting')
  );
}

function meetingLocationIcon(location?: string | null) {
  if (isPhoneCallLocation(location)) return PhoneIcon;
  if (isEmailMeetingLocation(location)) return EnvelopeIcon;
  if (isOnlineMeetingLocation(location)) return VideoCameraIcon;
  return BuildingOffice2Icon;
}

export function parseCalendarDayCards(raw: string): ChatCalendarDayData | null {
  try {
    const parsed = JSON.parse(raw) as ChatCalendarDayData;
    if (!parsed || typeof parsed !== 'object' || parsed.kind !== 'calendar_day') return null;
    if (!Array.isArray(parsed.meetings) || parsed.meetings.length === 0) return null;
    return parsed;
  } catch {
    return null;
  }
}

export type ChatSignedContractRow = {
  leadNumber?: string | null;
  name?: string | null;
  closer?: string | null;
  value?: string | null;
};

export type ChatSignedContractsData = {
  kind: 'signed_contracts';
  period?: string;
  count?: number;
  closer?: string | null;
  totals?: string | null;
  more?: number;
  rows: ChatSignedContractRow[];
};

export type ChatPaidPaymentRow = {
  leadNumber?: string | null;
  name?: string | null;
  value?: string | null;
  paidAt?: string | null;
};

export type ChatPaidPaymentsData = {
  kind: 'paid_payments';
  period?: string;
  count?: number;
  totals?: string | null;
  more?: number;
  rows: ChatPaidPaymentRow[];
};

export type ChatDuePaymentRow = {
  leadNumber?: string | null;
  name?: string | null;
  value?: string | null;
  dueAt?: string | null;
  invoice?: string | null;
  taxReceipt?: string | null;
};

export type ChatDuePaymentsData = {
  kind: 'due_payments';
  period?: string;
  count?: number;
  totals?: string | null;
  more?: number;
  showTaxReceipt?: boolean;
  rows: ChatDuePaymentRow[];
};

export type ChatMissedCommsRow = {
  leadNumber?: string | null;
  name?: string | null;
  channel?: string | null;
  detail?: string | null;
  when?: string | null;
};

export type ChatMissedCommsData = {
  kind: 'missed_comms';
  period?: string;
  count?: number;
  whatsapp?: number;
  email?: number;
  calls?: number;
  more?: number;
  rows: ChatMissedCommsRow[];
};

export function parseMissedCommsCard(raw: string): ChatMissedCommsData | null {
  try {
    const parsed = JSON.parse(raw) as ChatMissedCommsData;
    if (!parsed || typeof parsed !== 'object' || parsed.kind !== 'missed_comms') return null;
    if (!Array.isArray(parsed.rows) || parsed.rows.length === 0) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function parsePaidPaymentsCard(raw: string): ChatPaidPaymentsData | null {
  try {
    const parsed = JSON.parse(raw) as ChatPaidPaymentsData;
    if (!parsed || typeof parsed !== 'object' || parsed.kind !== 'paid_payments') return null;
    if (!Array.isArray(parsed.rows) || parsed.rows.length === 0) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function parseDuePaymentsCard(raw: string): ChatDuePaymentsData | null {
  try {
    const parsed = JSON.parse(raw) as ChatDuePaymentsData;
    if (!parsed || typeof parsed !== 'object' || parsed.kind !== 'due_payments') return null;
    if (!Array.isArray(parsed.rows) || parsed.rows.length === 0) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function parseSignedContractsCard(raw: string): ChatSignedContractsData | null {
  try {
    const parsed = JSON.parse(raw) as ChatSignedContractsData;
    if (!parsed || typeof parsed !== 'object' || parsed.kind !== 'signed_contracts') return null;
    if (!Array.isArray(parsed.rows) || parsed.rows.length === 0) return null;
    return parsed;
  } catch {
    return null;
  }
}

export type ChatExpenseRow = {
  leadNumber?: string | null;
  name?: string | null;
  category?: string | null;
  amount?: string | null;
  by?: string | null;
};

export type ChatExpensesData = {
  kind: 'expenses';
  period?: string;
  count?: number;
  totals?: string | null;
  more?: number;
  rows: ChatExpenseRow[];
};

export type ChatEmployeePresenceRow = {
  employeeId?: number | null;
  name?: string | null;
  photoUrl?: string | null;
  place?: string | null;
  clockIn?: string | null;
  clockOut?: string | null;
  absent?: string | null;
};

export type ChatEmployeePresenceData = {
  kind: 'employee_presence';
  period?: string | null;
  office?: string | null;
  employee?: string | null;
  count?: number;
  more?: number;
  rows: ChatEmployeePresenceRow[];
};

export function parseEmployeePresenceCard(raw: string): ChatEmployeePresenceData | null {
  try {
    const parsed = JSON.parse(raw) as ChatEmployeePresenceData;
    if (!parsed || typeof parsed !== 'object' || parsed.kind !== 'employee_presence') return null;
    if (!Array.isArray(parsed.rows) || parsed.rows.length === 0) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function parseExpensesCard(raw: string): ChatExpensesData | null {
  try {
    const parsed = JSON.parse(raw) as ChatExpensesData;
    if (!parsed || typeof parsed !== 'object' || parsed.kind !== 'expenses') return null;
    if (!Array.isArray(parsed.rows) || parsed.rows.length === 0) return null;
    return parsed;
  } catch {
    return null;
  }
}

export type ChatCaseHandlingDocRow = {
  document?: string | null;
  status?: string | null;
  statusKey?: 'received' | 'outstanding' | 'not_relevant' | 'in_progress' | string | null;
  detail?: string | null;
};

export type ChatCaseHandlingMatch = {
  leadNumber?: string | null;
  leadName?: string | null;
  leadId?: string | null;
  person?: string | null;
  sheetName?: string | null;
  rowNumber?: number | null;
  receivedCount?: number | null;
  outstandingCount?: number | null;
  rows: ChatCaseHandlingDocRow[];
};

export type ChatCaseHandlingDocsData = {
  kind: 'case_handling_docs';
  query?: string | null;
  count?: number;
  matches: ChatCaseHandlingMatch[];
  note?: string | null;
  /** From the user’s ask language — drives column titles and status labels. */
  locale?: CaseHandlingChatLocale | null;
};

export function parseCaseHandlingDocsCard(raw: string): ChatCaseHandlingDocsData | null {
  try {
    const parsed = JSON.parse(raw) as ChatCaseHandlingDocsData;
    if (!parsed || typeof parsed !== 'object' || parsed.kind !== 'case_handling_docs') return null;
    if (!Array.isArray(parsed.matches) || parsed.matches.length === 0) return null;
    const matches = parsed.matches.filter(
      (match) => match && Array.isArray(match.rows) && match.rows.length > 0,
    );
    if (matches.length === 0) return null;
    return { ...parsed, matches };
  } catch {
    return null;
  }
}

export type ChatLeadSummaryRole = {
  role?: string | null;
  name?: string | null;
};

export type ChatLeadSummaryData = {
  kind: 'lead_summary';
  leadNumber?: string | null;
  name?: string | null;
  category?: string | null;
  topic?: string | null;
  stage?: string | null;
  team?: ChatLeadSummaryRole[];
};

export const LEAD_SUMMARY_ROLES = ['Handler', 'Expert', 'Manager', 'Closer', 'Scheduler'] as const;

function teamFromAssignedLines(text: string): ChatLeadSummaryRole[] {
  return LEAD_SUMMARY_ROLES.map((role) => {
    const re = new RegExp(`(?:^|\\n)(?:ASSIGNED\\s+)?${role}\\s*:\\s*([^\\n]+)`, 'i');
    const name = String(text.match(re)?.[1] || '').trim();
    return { role, name: !name || name === '—' ? '' : name };
  });
}

function mergeLeadSummaryTeam(
  ...lists: Array<ChatLeadSummaryRole[] | null | undefined>
): ChatLeadSummaryRole[] {
  const names = new Map<string, string>();
  for (const list of lists) {
    for (const row of list || []) {
      const role = String(row.role || '').trim();
      const name = String(row.name || '').trim();
      if (!role || !name || name === '—') continue;
      names.set(role, name);
    }
  }
  return LEAD_SUMMARY_ROLES.map((role) => ({ role, name: names.get(role) || '' }));
}

export function parseLeadSummaryCard(raw: string): ChatLeadSummaryData | null {
  const text = String(raw || '');
  const marker = text.indexOf('LEAD_SUMMARY_UI_JSON');
  const slice = marker >= 0 ? text.slice(marker) : text;
  const start = slice.lastIndexOf('{"kind":"lead_summary"') >= 0
    ? slice.lastIndexOf('{"kind":"lead_summary"')
    : slice.indexOf('{');
  if (start < 0) return null;
  let depth = 0;
  let parsed: ChatLeadSummaryData | null = null;
  for (let i = start; i < slice.length; i += 1) {
    if (slice[i] === '{') depth += 1;
    else if (slice[i] === '}') {
      depth -= 1;
      if (depth === 0) {
        try {
          const value = JSON.parse(slice.slice(start, i + 1)) as ChatLeadSummaryData;
          if (value?.kind === 'lead_summary') parsed = value;
        } catch {
          parsed = null;
        }
        break;
      }
    }
  }
  const fromLines = teamFromAssignedLines(text);
  const team = mergeLeadSummaryTeam(fromLines, parsed?.team);
  if (!parsed && !team.some((row) => row.name)) return null;
  return {
    kind: 'lead_summary',
    leadNumber: parsed?.leadNumber || null,
    name: parsed?.name || null,
    category: parsed?.category || null,
    topic: parsed?.topic || null,
    stage: parsed?.stage || null,
    team,
  };
}

function formatMeetingDate(raw?: string | null): string {
  const value = String(raw || '').trim();
  if (!value) return '—';
  const iso = value.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!iso) return value;
  const date = new Date(`${iso[1]}-${iso[2]}-${iso[3]}T12:00:00`);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleDateString('en-GB', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'Asia/Jerusalem',
  });
}

function textIsMostlyHebrew(text: string): boolean {
  const hebrew = (text.match(/[\u0590-\u05FF]/g) || []).length;
  if (!hebrew) return false;
  const latin = (text.match(/[A-Za-z]/g) || []).length;
  return hebrew >= latin;
}

function Field({
  label,
  value,
  rtl,
}: {
  label: string;
  value?: string | null;
  rtl?: boolean;
}) {
  const text = String(value ?? '').trim();
  if (!text || text === '—') return null;
  const useRtl = rtl ?? textIsMostlyHebrew(text);
  return (
    <div className={`ai-meeting-field ${useRtl ? 'ai-meeting-field-rtl' : ''}`} dir={useRtl ? 'rtl' : 'ltr'}>
      <div className="ai-meeting-field-label">{label}</div>
      <div className={`ai-meeting-field-value ${useRtl ? 'text-right' : 'text-left'}`}>{text}</div>
    </div>
  );
}

function MeetingCardBlock({
  title,
  meeting,
  caseBrief,
  leadNumber,
  displayName,
  emptyText,
}: {
  title: string;
  meeting?: ChatMeetingFact | null;
  caseBrief?: string | null;
  leadNumber?: string;
  displayName?: string;
  emptyText?: string;
}) {
  const missing = Boolean(meeting?.missing) || !meeting;
  const when = meeting && !meeting.missing
    ? [formatMeetingDate(meeting.date), meeting.time && meeting.time !== '—' ? meeting.time : '']
        .filter(Boolean)
        .join(' · ')
    : '';

  return (
    <div className="ai-meeting-card">
      <div className="ai-meeting-card-head">
        <span className="ai-meeting-card-title">{title}</span>
        {leadNumber ? (
          <span className="ai-meeting-card-lead">
            <ChatLeadNumberText text={leadNumber} />
            {displayName ? <span className="ai-meeting-card-name">{displayName}</span> : null}
          </span>
        ) : null}
      </div>
      {missing ? (
        <p className="ai-meeting-empty">{emptyText || 'No meeting on file.'}</p>
      ) : (
        <div className="ai-meeting-body">
          <div className="ai-meeting-when">
            <CalendarDaysIcon className="h-5 w-5 shrink-0" />
            <span>{when || '—'}</span>
          </div>
          {meeting?.location ? (
            <div className="ai-meeting-when">
              <MapPinIcon className="h-5 w-5 shrink-0" />
              <span>{meeting.location}</span>
            </div>
          ) : null}
          <Field label="Brief" value={meeting?.brief} />
          <Field label="Summary" value={meeting?.summary} />
          <Field label="Case brief" value={caseBrief} />
        </div>
      )}
    </div>
  );
}

/**
 * A meeting the chat just booked, rendered instead of the plain confirmation lines.
 *
 * The data is the booker's own summary, so the card and the sentence it replaces can never
 * disagree about the date, the calendar or what happened to the lead stage.
 */
export type ChatMeetingBookedData = AiMeetingSummary & { kind?: string };

/**
 * The meetings a booking tool just created, one card each.
 *
 * The tool writes its JSON on the single line after the marker — one object for one meeting, an
 * array when several were booked together — so the whole line can be parsed as it stands.
 */
export function parseMeetingBookedCards(raw: string): ChatMeetingBookedData[] {
  const text = String(raw || '');
  const marker = text.indexOf(MEETING_BOOKED_UI_MARKER);
  if (marker < 0) return [];
  const newline = text.indexOf('\n', marker);
  if (newline < 0) return [];
  try {
    const parsed = JSON.parse(text.slice(newline + 1).split('\n')[0].trim());
    const rows = (Array.isArray(parsed) ? parsed : [parsed]) as ChatMeetingBookedData[];
    return rows.filter((row) => row?.date && row?.time);
  } catch {
    return [];
  }
}

/** The confirmation lines with the card drawn, so the text is not said twice. */
export function stripMeetingBookedMarker(text: string): string {
  const marker = String(text || '').indexOf(MEETING_BOOKED_UI_MARKER);
  return marker < 0 ? String(text || '') : String(text || '').slice(0, marker).trimEnd();
}

/** One card per meeting booked in the same turn, stacked the way the other chat cards are. */
export function ChatMeetingBookedCards({ data }: { data: ChatMeetingBookedData[] }) {
  const rows = (data || []).filter(Boolean);
  if (rows.length === 0) return null;
  return (
    <div className="ai-meeting-stack">
      {rows.map((row, index) => (
        <ChatMeetingBookedCard key={`${row.leadNumber}-${row.date}-${row.time}-${index}`} data={row} />
      ))}
    </div>
  );
}

function ChatMeetingBookedCard({ data }: { data: ChatMeetingBookedData }) {
  const joinUrl = getValidTeamsLink(data.joinUrl || '');
  const location = cleanCardText(data.location);
  const manager = cleanCardText(data.manager);
  const helper = cleanCardText(data.helper);
  const when = [
    formatBookedMeetingDate(String(data.date || '')),
    cleanCardText(data.time),
    data.durationMinutes ? `${data.durationMinutes} min` : '',
  ]
    .filter(Boolean)
    .join(' · ');
  const notes = [
    data.replaced?.date
      ? `Replaces the meeting on ${formatBookedMeetingDate(String(data.replaced.date))}${
          data.replaced.time ? ` at ${data.replaced.time}` : ''
        }, now cancelled.`
      : '',
    ...(data.notes || []),
  ].filter(Boolean);

  return (
    <div className="ai-meeting-card">
      <div className="ai-meeting-card-head">
        <span className="ai-meeting-card-title">
          {data.mode === 'reschedule' ? 'Meeting moved' : 'Meeting created'}
        </span>
        {data.leadNumber ? (
          <span className="ai-meeting-card-lead">
            <ChatLeadNumberText text={data.leadNumber} />
            {data.leadName ? <span className="ai-meeting-card-name">{data.leadName}</span> : null}
          </span>
        ) : null}
      </div>
      <div className="ai-meeting-body">
        <div className="ai-meeting-when">
          <CalendarDaysIcon className="h-5 w-5 shrink-0" />
          <span>{when || '—'}</span>
        </div>
        {location ? (
          <div className="ai-meeting-when">
            <MapPinIcon className="h-5 w-5 shrink-0" />
            <span>{location}</span>
          </div>
        ) : null}
        {data.calendarLabel ? (
          <div className="ai-meeting-when">
            <BuildingOffice2Icon className="h-5 w-5 shrink-0" />
            <span>
              {data.calendarLabel}
              {data.isLegacy ? ' (legacy lead)' : ''}
            </span>
          </div>
        ) : null}
        <Field label="Manager" value={manager} rtl={false} />
        <Field label="Helper" value={helper} rtl={false} />
        <Field label="Lead stage" value={cleanCardText(data.stageNote)} rtl={false} />
        {notes.map((note) => (
          <p key={note} className="ai-meeting-empty">
            {note}
          </p>
        ))}
        {joinUrl ? (
          <a
            href={joinUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="ai-cal-meeting-join ai-send-btn self-start"
          >
            <VideoCameraIcon className="h-5 w-5 shrink-0" />
            Join
          </a>
        ) : null}
      </div>
    </div>
  );
}

export function ChatMeetingCards({
  data,
}: {
  data: ChatMeetingCardData;
}) {
  const asked = data.askedMeeting;
  const next = data.nextMeeting;
  const last = (data.recentPast || []).find(Boolean) || null;
  const extras = (data.otherUpcoming || []).filter((row): row is ChatMeetingFact => Boolean(row));

  const cards: React.ReactNode[] = [];
  if (asked) {
    cards.push(
      <MeetingCardBlock
        key="asked"
        title={asked.missing ? 'Meeting on that date' : 'Asked meeting'}
        meeting={asked}
        caseBrief={data.caseBrief}
        leadNumber={data.leadNumber}
        displayName={data.displayName}
        emptyText={`No meeting on ${formatMeetingDate(asked.date)}.`}
      />,
    );
  }
  cards.push(
    <MeetingCardBlock
      key="next"
      title="Next meeting"
      meeting={next}
      caseBrief={asked ? null : data.caseBrief}
      leadNumber={data.leadNumber}
      displayName={data.displayName}
      emptyText="No upcoming meeting."
    />,
  );
  if (!next && last) {
    cards.push(
      <MeetingCardBlock
        key="last"
        title="Last meeting"
        meeting={last}
        leadNumber={data.leadNumber}
        displayName={data.displayName}
      />,
    );
  }
  extras.slice(0, 2).forEach((row, index) => {
    cards.push(
      <MeetingCardBlock
        key={`extra-${index}`}
        title="Also upcoming"
        meeting={row}
        leadNumber={data.leadNumber}
        displayName={data.displayName}
      />,
    );
  });

  return <div className="ai-meeting-stack">{cards}</div>;
}

export function meetingPrepAskLabel(meeting: ChatCalendarMeetingItem): string {
  const leadNumber = cleanCardText(meeting.leadNumber);
  return leadNumber ? `Prep ${leadNumber}` : 'Prep meeting';
}

export function meetingPrepPrompt(
  meeting: ChatCalendarMeetingItem,
  dayDate?: string | null,
): string {
  const leadNumber = cleanCardText(meeting.leadNumber);
  const name = cleanCardText(meeting.name);
  const time = cleanCardText(meeting.time);
  const location = cleanCardText(meeting.location);
  const who = [leadNumber, name].filter(Boolean).join(' ');
  const when = [dayDate, time, location].filter(Boolean).join(' · ');
  const query = leadNumber || name;
  return (
    `Prep me for the meeting${when ? ` at ${when}` : ''}${who ? ` with ${who}` : ''}. ` +
    `ALWAYS call get_lead_case_file${query ? ` with query=${query}` : ''} and prep_meeting` +
    `${query ? ` with query=${query}` : ''}${dayDate ? ` and date=${dayDate}` : ''}. ` +
    'Read every block in the case file: facts, expert, notes, emails, WhatsApp, calls, meetings, proposal, and payments. ' +
    'Write a meeting briefing only, in this order: ' +
    'what the case is and what the client wants; ' +
    'keypoints for this meeting; ' +
    'important notes from communications and the case file; ' +
    '3 questions to ask. ' +
    'Do not greet. Do not write a General summary heading. Do not list team roles.'
  );
}

function MeetingPrepSparkle({ mark }: { mark: string }) {
  const gid = `ai-prep-grad-${mark.replace(/[^a-zA-Z0-9_-]/g, '') || 'x'}`;
  return (
    <svg viewBox="0 0 24 24" className="ai-cal-meeting-prep-spark" aria-hidden>
      <defs>
        <linearGradient id={gid} x1="2" y1="2" x2="22" y2="22" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#38bdf8" />
          <stop offset="48%" stopColor="#818cf8" />
          <stop offset="100%" stopColor="#c084fc" />
        </linearGradient>
      </defs>
      <path
        fill={`url(#${gid})`}
        d="M11.2 1.6c.18-.42.82-.42 1 0L14.1 7c.08.2.24.36.44.44l5.4 1.9c.42.18.42.82 0 1L14.54 12.3c-.2.08-.36.24-.44.44L12.2 18.1c-.18.42-.82.42-1 0L9.3 12.74c-.08-.2-.24-.36-.44-.44L3.46 10.4c-.42-.18-.42-.82 0-1L8.86 7.44c.2-.08.36-.24.44-.44L11.2 1.6z"
      />
      <path
        fill={`url(#${gid})`}
        d="M19.15 14.35c.12-.28.54-.28.66 0l.72 1.85c.05.13.15.23.28.28l1.85.72c.28.12.28.54 0 .66l-1.85.72c-.13.05-.23.15-.28.28l-.72 1.85c-.12.28-.54.28-.66 0l-.72-1.85a.45.45 0 00-.28-.28l-1.85-.72c-.28-.12-.28-.54 0-.66l1.85-.72c.13-.05.23-.15.28-.28l.72-1.85z"
      />
    </svg>
  );
}

function CalendarMeetingCard({
  meeting,
  employees,
  dark = false,
  disabled = false,
  onPrepMeeting,
}: {
  meeting: ChatCalendarMeetingItem;
  employees: ChatEmployeeHit[];
  dark?: boolean;
  disabled?: boolean;
  onPrepMeeting?: (meeting: ChatCalendarMeetingItem) => void;
}) {
  const time = cleanCardText(meeting.time);
  const name = cleanCardText(meeting.name);
  const stage = cleanCardText(meeting.stage);
  const leadNumber = cleanCardText(meeting.leadNumber);
  const location = cleanCardText(meeting.location);
  const manager = cleanCardText(meeting.manager);
  const helper = cleanCardText(meeting.helper);
  const joinUrl = getValidTeamsLink(meeting.joinUrl);
  const online = isOnlineMeetingLocation(location);
  const internal = Boolean(meeting.internal) || (!leadNumber && /^internal meeting$/i.test(name));
  const participants = uniqueCardPeople(meeting.participants || []);
  const people = internal
    ? []
    : [
        manager ? { role: 'Manager', name: manager } : null,
        helper && helper.toLowerCase() !== manager.toLowerCase()
          ? { role: 'Helper', name: helper }
          : null,
      ].filter((row): row is { role: string; name: string } => Boolean(row));
  const LocationIcon = meetingLocationIcon(location);
  const details = [
    { label: 'Category', value: cleanCardText(meeting.category) },
    { label: 'Total value', value: formatChatCurrencyText(cleanCardText(meeting.totalValue)) },
    { label: 'Topic', value: cleanCardText(meeting.topic) },
    { label: 'Scheduler', value: cleanCardText(meeting.scheduler), employee: true },
  ];

  const showFooter = Boolean(people.length || participants.length || (online && joinUrl));

  return (
    <div className="ai-cal-meeting-row">
      <div className="ai-meeting-card ai-cal-meeting-card">
        <div className="ai-cal-meeting-top">
          <div className="ai-cal-meeting-when">
            <span className="ai-cal-meeting-time">{time || '—'}</span>
            {location ? (
              <span className="ai-cal-meeting-loc">
                <LocationIcon className="ai-cal-meeting-loc-icon" />
                {location}
              </span>
            ) : null}
          </div>
          {leadNumber ? (
            <span className="ai-cal-meeting-lead">
              <ChatLeadNumberText text={leadNumber} />
            </span>
          ) : null}
        </div>
        {name ? <div className="ai-cal-meeting-name">{name}</div> : null}
        {!internal && stage ? (
          <div className="ai-cal-meeting-stage">
            <CalendarStageBadge stage={stage} dark={dark} />
          </div>
        ) : null}
        {showFooter ? (
          <div className="ai-cal-meeting-footer">
            {internal && participants.length ? (
              <div className="ai-cal-meeting-crew">
                <div className="ai-cal-meeting-participants">
                  {participants.map((person, index) => (
                    <div key={`${person}-${index}`} className="ai-cal-meeting-participant">
                      <ChatEmployeeNameText text={person} employees={employees} compact />
                    </div>
                  ))}
                </div>
              </div>
            ) : people.length ? (
              <div className="ai-cal-meeting-crew">
                <div className="ai-cal-meeting-people">
                  {people.map((person) => (
                    <div key={`${person.role}-${person.name}`} className="ai-cal-meeting-person">
                      <span className="ai-cal-meeting-role">{person.role}</span>
                      <ChatEmployeeNameText text={person.name} employees={employees} compact />
                    </div>
                  ))}
                </div>
              </div>
            ) : (
              <span />
            )}
            {online && joinUrl ? (
              <a
                href={joinUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="ai-cal-meeting-join ai-send-btn"
              >
                <VideoCameraIcon className="h-5 w-5 shrink-0" />
                Join
              </a>
            ) : null}
          </div>
        ) : null}
      </div>
      <div className="ai-meeting-card ai-cal-meeting-details">
        {leadNumber && onPrepMeeting ? (
          <button
            type="button"
            className="ai-cal-meeting-prep"
            title="Prep this meeting"
            aria-label={`Prep meeting for ${leadNumber}`}
            disabled={disabled}
            onClick={(event) => {
              event.preventDefault();
              event.stopPropagation();
              if (disabled) return;
              onPrepMeeting(meeting);
            }}
          >
            <MeetingPrepSparkle mark={leadNumber} />
          </button>
        ) : null}
        {details.map((row) => (
          <div key={row.label} className="ai-cal-meeting-detail">
            <span className="ai-cal-meeting-detail-label">{row.label}</span>
            <span className="ai-cal-meeting-detail-value">
              {row.employee && row.value ? (
                <ChatEmployeeNameText text={row.value} employees={employees} compact />
              ) : (
                row.value || '—'
              )}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

export function ChatCalendarMeetingCards({
  data,
  employees = [],
  dark = false,
  disabled = false,
  onPrepMeeting,
}: {
  data: ChatCalendarDayData;
  employees?: ChatEmployeeHit[];
  dark?: boolean;
  disabled?: boolean;
  onPrepMeeting?: (meeting: ChatCalendarMeetingItem, dayDate?: string) => void;
}) {
  return (
    <div className="ai-meeting-stack ai-cal-meeting-stack">
      {data.meetings.map((meeting, index) => (
        <CalendarMeetingCard
          key={`${meeting.leadNumber || meeting.name || 'meeting'}-${meeting.time || index}-${index}`}
          meeting={meeting}
          employees={employees}
          dark={dark}
          disabled={disabled}
          onPrepMeeting={
            onPrepMeeting
              ? (row) => onPrepMeeting(row, data.date)
              : undefined
          }
        />
      ))}
    </div>
  );
}

function paidDateOnly(paidAt: string): string {
  const raw = String(paidAt || '').trim();
  if (!raw) return '—';
  return raw.split(',')[0]?.trim() || raw;
}

type ChatSortDir = 'asc' | 'desc';

function chatSortDateKey(value: string): string {
  const raw = String(value || '').trim();
  if (!raw || raw === '—' || /^not sent$/i.test(raw) || /^sent$/i.test(raw)) return '';
  const dmy = raw.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  if (dmy) {
    return `${dmy[3]}-${dmy[2].padStart(2, '0')}-${dmy[1].padStart(2, '0')}`;
  }
  const iso = raw.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
  return raw.toLowerCase();
}

function chatSortAmountKey(value: string): number {
  const n = Number(String(value || '').replace(/[^0-9.-]/g, ''));
  return Number.isFinite(n) ? n : 0;
}

function chatSortTextKey(value: string): string {
  return String(value || '')
    .trim()
    .toLowerCase();
}

function useChatTableSort<T>(
  rows: T[],
  getValue: (row: T, key: string) => string | number,
  initialKey = '',
  initialDir: ChatSortDir = 'asc',
) {
  const [sortKey, setSortKey] = useState(initialKey);
  const [sortDir, setSortDir] = useState<ChatSortDir>(initialDir);

  const toggle = (key: string) => {
    if (sortKey === key) {
      setSortDir((dir) => (dir === 'asc' ? 'desc' : 'asc'));
      return;
    }
    setSortKey(key);
    setSortDir(key === 'amount' || key === 'value' ? 'desc' : 'asc');
  };

  const sorted = useMemo(() => {
    if (!sortKey) return rows;
    const copy = [...rows];
    copy.sort((a, b) => {
      const av = getValue(a, sortKey);
      const bv = getValue(b, sortKey);
      const aEmpty = av === '' || av === null || av === undefined;
      const bEmpty = bv === '' || bv === null || bv === undefined;
      if (aEmpty && bEmpty) return 0;
      if (aEmpty) return 1;
      if (bEmpty) return -1;
      let cmp = 0;
      if (typeof av === 'number' && typeof bv === 'number') cmp = av - bv;
      else {
        cmp = String(av).localeCompare(String(bv), undefined, {
          numeric: true,
          sensitivity: 'base',
        });
      }
      return sortDir === 'asc' ? cmp : -cmp;
    });
    return copy;
  }, [rows, sortKey, sortDir, getValue]);

  return { sorted, sortKey, sortDir, toggle };
}

function ChatSortableTh({
  label,
  column,
  sortKey,
  sortDir,
  onSort,
  className,
}: {
  label: string;
  column: string;
  sortKey: string;
  sortDir: ChatSortDir;
  onSort: (key: string) => void;
  className?: string;
}) {
  const active = sortKey === column;
  return (
    <th className={className}>
      <button
        type="button"
        className={`ai-signed-sort${active ? ' is-active' : ''}`}
        onClick={() => onSort(column)}
        aria-label={`Sort by ${label}`}
      >
        <span>{label}</span>
        <span className="ai-signed-sort-icon" aria-hidden="true">
          {active ? (sortDir === 'asc' ? '↑' : '↓') : '↕'}
        </span>
      </button>
    </th>
  );
}

export function ChatPaidPaymentsTable({ data }: { data: ChatPaidPaymentsData }) {
  const { sorted, sortKey, sortDir, toggle } = useChatTableSort(
    data.rows,
    (row, key) => {
      if (key === 'lead') return chatSortTextKey(cleanCardText(row.leadNumber));
      if (key === 'client') return chatSortTextKey(cleanCardText(row.name));
      if (key === 'amount') return chatSortAmountKey(cleanCardText(row.value));
      if (key === 'paid') return chatSortDateKey(paidDateOnly(cleanCardText(row.paidAt)));
      return '';
    },
    'paid',
    'desc',
  );

  return (
    <div className="ai-meeting-stack ai-fullwidth-card-stack">
      <div className="ai-meeting-card ai-signed-card">
        {data.period ? (
          <div className="ai-meeting-card-head">
            <span />
            <span className="ai-meeting-card-lead">{data.period}</span>
          </div>
        ) : null}
        <div className="ai-signed-table-wrap">
          <table className="ai-signed-table">
            <thead>
              <tr>
                <ChatSortableTh label="Lead" column="lead" sortKey={sortKey} sortDir={sortDir} onSort={toggle} />
                <ChatSortableTh label="Client" column="client" sortKey={sortKey} sortDir={sortDir} onSort={toggle} />
                <ChatSortableTh
                  label="Amount"
                  column="amount"
                  sortKey={sortKey}
                  sortDir={sortDir}
                  onSort={toggle}
                  className="ai-signed-value"
                />
                <ChatSortableTh
                  label="Paid"
                  column="paid"
                  sortKey={sortKey}
                  sortDir={sortDir}
                  onSort={toggle}
                  className="ai-signed-paid"
                />
              </tr>
            </thead>
            <tbody>
              {sorted.map((row, index) => {
                const leadNumber = cleanCardText(row.leadNumber);
                const name = cleanCardText(row.name);
                const value = formatChatCurrencyText(cleanCardText(row.value));
                const paidAt = paidDateOnly(cleanCardText(row.paidAt));
                return (
                  <tr key={`${leadNumber || name || 'row'}-${index}`}>
                    <td>{leadNumber ? <ChatLeadNumberText text={leadNumber} /> : '—'}</td>
                    <td>{name || '—'}</td>
                    <td className="ai-signed-value">{value || '—'}</td>
                    <td className="ai-signed-paid">{paidAt}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {data.totals || data.more || data.count ? (
          <div className="ai-signed-footer">
            {data.count ? <span>{data.count} paid</span> : null}
            {data.totals ? <span>Total {formatChatCurrencyText(data.totals)}</span> : null}
            {data.more ? <span>…and {data.more} more</span> : null}
          </div>
        ) : null}
      </div>
    </div>
  );
}

export function ChatDuePaymentsTable({ data }: { data: ChatDuePaymentsData }) {
  const showTax = data.showTaxReceipt !== false;
  const { sorted, sortKey, sortDir, toggle } = useChatTableSort(
    data.rows,
    (row, key) => {
      if (key === 'lead') return chatSortTextKey(cleanCardText(row.leadNumber));
      if (key === 'client') return chatSortTextKey(cleanCardText(row.name));
      if (key === 'amount') return chatSortAmountKey(cleanCardText(row.value));
      if (key === 'due') return chatSortDateKey(paidDateOnly(cleanCardText(row.dueAt)));
      if (key === 'invoice') return chatSortDateKey(paidDateOnly(cleanCardText(row.invoice)));
      if (key === 'tax') return chatSortDateKey(paidDateOnly(cleanCardText(row.taxReceipt)));
      return '';
    },
    showTax ? 'tax' : 'due',
    showTax ? 'desc' : 'asc',
  );

  return (
    <div className="ai-meeting-stack ai-fullwidth-card-stack">
      <div className="ai-meeting-card ai-signed-card">
        {data.period ? (
          <div className="ai-meeting-card-head">
            <span />
            <span className="ai-meeting-card-lead">{data.period}</span>
          </div>
        ) : null}
        <div className="ai-signed-table-wrap">
          <table className="ai-signed-table">
            <thead>
              <tr>
                <ChatSortableTh label="Lead" column="lead" sortKey={sortKey} sortDir={sortDir} onSort={toggle} />
                <ChatSortableTh label="Client" column="client" sortKey={sortKey} sortDir={sortDir} onSort={toggle} />
                <ChatSortableTh
                  label="Amount"
                  column="amount"
                  sortKey={sortKey}
                  sortDir={sortDir}
                  onSort={toggle}
                  className="ai-signed-value"
                />
                <ChatSortableTh
                  label="Due"
                  column="due"
                  sortKey={sortKey}
                  sortDir={sortDir}
                  onSort={toggle}
                  className="ai-signed-paid"
                />
                <ChatSortableTh label="Invoice" column="invoice" sortKey={sortKey} sortDir={sortDir} onSort={toggle} />
                {showTax ? (
                  <ChatSortableTh
                    label="Tax receipt"
                    column="tax"
                    sortKey={sortKey}
                    sortDir={sortDir}
                    onSort={toggle}
                    className="ai-signed-paid"
                  />
                ) : null}
              </tr>
            </thead>
            <tbody>
              {sorted.map((row, index) => {
                const leadNumber = cleanCardText(row.leadNumber);
                const name = cleanCardText(row.name);
                const value = formatChatCurrencyText(cleanCardText(row.value));
                const dueAt = paidDateOnly(cleanCardText(row.dueAt));
                const invoice = cleanCardText(row.invoice);
                const taxReceipt = paidDateOnly(cleanCardText(row.taxReceipt));
                return (
                  <tr key={`${leadNumber || name || 'row'}-${index}`}>
                    <td>{leadNumber ? <ChatLeadNumberText text={leadNumber} /> : '—'}</td>
                    <td>{name || '—'}</td>
                    <td className="ai-signed-value">{value || '—'}</td>
                    <td className="ai-signed-paid">{dueAt}</td>
                    <td>{invoice || '—'}</td>
                    {showTax ? <td className="ai-signed-paid">{taxReceipt || '—'}</td> : null}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {data.totals || data.more || data.count ? (
          <div className="ai-signed-footer">
            {data.count ? <span>{data.count} rows</span> : null}
            {data.totals ? <span>Total {formatChatCurrencyText(data.totals)}</span> : null}
            {data.more ? <span>…and {data.more} more</span> : null}
          </div>
        ) : null}
      </div>
    </div>
  );
}

export function ChatMissedCommsTable({ data }: { data: ChatMissedCommsData }) {
  const parts = [
    data.whatsapp ? `${data.whatsapp} WhatsApp` : '',
    data.email ? `${data.email} email` : '',
    data.calls ? `${data.calls} call${Number(data.calls) === 1 ? '' : 's'}` : '',
  ].filter(Boolean);
  const { sorted, sortKey, sortDir, toggle } = useChatTableSort(
    data.rows,
    (row, key) => {
      if (key === 'lead') return chatSortTextKey(cleanCardText(row.leadNumber));
      if (key === 'client') return chatSortTextKey(cleanCardText(row.name));
      if (key === 'channel') return chatSortTextKey(cleanCardText(row.channel));
      if (key === 'detail') return chatSortTextKey(cleanCardText(row.detail));
      if (key === 'when') return chatSortDateKey(paidDateOnly(cleanCardText(row.when)));
      return '';
    },
    'when',
    'desc',
  );

  return (
    <div className="ai-meeting-stack ai-fullwidth-card-stack">
      <div className="ai-meeting-card ai-signed-card">
        {data.period ? (
          <div className="ai-meeting-card-head">
            <span />
            <span className="ai-meeting-card-lead">{data.period}</span>
          </div>
        ) : null}
        <div className="ai-signed-table-wrap">
          <table className="ai-signed-table">
            <thead>
              <tr>
                <ChatSortableTh label="Lead" column="lead" sortKey={sortKey} sortDir={sortDir} onSort={toggle} />
                <ChatSortableTh label="Client" column="client" sortKey={sortKey} sortDir={sortDir} onSort={toggle} />
                <ChatSortableTh label="Channel" column="channel" sortKey={sortKey} sortDir={sortDir} onSort={toggle} />
                <ChatSortableTh label="Detail" column="detail" sortKey={sortKey} sortDir={sortDir} onSort={toggle} />
                <ChatSortableTh
                  label="When"
                  column="when"
                  sortKey={sortKey}
                  sortDir={sortDir}
                  onSort={toggle}
                  className="ai-signed-paid"
                />
              </tr>
            </thead>
            <tbody>
              {sorted.map((row, index) => {
                const leadNumber = cleanCardText(row.leadNumber);
                const name = cleanCardText(row.name);
                const channel = cleanCardText(row.channel);
                const detail = cleanCardText(row.detail);
                const when = paidDateOnly(cleanCardText(row.when));
                return (
                  <tr key={`${leadNumber || name || channel || 'row'}-${index}`}>
                    <td>{leadNumber ? <ChatLeadNumberText text={leadNumber} /> : '—'}</td>
                    <td>{name || '—'}</td>
                    <td>{channel || '—'}</td>
                    <td>{detail || '—'}</td>
                    <td className="ai-signed-paid">{when}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {data.count || parts.length || data.more ? (
          <div className="ai-signed-footer">
            {data.count ? <span>{data.count} missed</span> : null}
            {parts.length ? <span>{parts.join(' · ')}</span> : null}
            {data.more ? <span>…and {data.more} more</span> : null}
          </div>
        ) : null}
      </div>
    </div>
  );
}

export function ChatSignedContractsTable({
  data,
  employees = [],
}: {
  data: ChatSignedContractsData;
  employees?: ChatEmployeeHit[];
}) {
  const { sorted, sortKey, sortDir, toggle } = useChatTableSort(
    data.rows,
    (row, key) => {
      if (key === 'lead') return chatSortTextKey(cleanCardText(row.leadNumber));
      if (key === 'client') return chatSortTextKey(cleanCardText(row.name));
      if (key === 'closer') return chatSortTextKey(cleanCardText(row.closer));
      if (key === 'amount') return chatSortAmountKey(cleanCardText(row.value));
      return '';
    },
    'amount',
    'desc',
  );

  return (
    <div className="ai-meeting-stack ai-fullwidth-card-stack">
      <div className="ai-meeting-card ai-signed-card">
        {data.period ? (
          <div className="ai-meeting-card-head">
            <span />
            <span className="ai-meeting-card-lead">{data.period}</span>
          </div>
        ) : null}
        <div className="ai-signed-table-wrap">
          <table className="ai-signed-table">
            <thead>
              <tr>
                <ChatSortableTh label="Lead" column="lead" sortKey={sortKey} sortDir={sortDir} onSort={toggle} />
                <ChatSortableTh label="Client name" column="client" sortKey={sortKey} sortDir={sortDir} onSort={toggle} />
                <ChatSortableTh label="Closer" column="closer" sortKey={sortKey} sortDir={sortDir} onSort={toggle} />
                <ChatSortableTh
                  label="Total value"
                  column="amount"
                  sortKey={sortKey}
                  sortDir={sortDir}
                  onSort={toggle}
                  className="ai-signed-value"
                />
              </tr>
            </thead>
            <tbody>
              {sorted.map((row, index) => {
                const leadNumber = cleanCardText(row.leadNumber);
                const name = cleanCardText(row.name);
                const closer = cleanCardText(row.closer);
                const value = formatChatCurrencyText(cleanCardText(row.value));
                return (
                  <tr key={`${leadNumber || name || 'row'}-${index}`}>
                    <td>{leadNumber ? <ChatLeadNumberText text={leadNumber} /> : '—'}</td>
                    <td>{name || '—'}</td>
                    <td>
                      {closer ? (
                        <ChatEmployeeNameText text={closer} employees={employees} compact />
                      ) : (
                        '—'
                      )}
                    </td>
                    <td className="ai-signed-value">{value || '—'}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {data.totals || data.more ? (
          <div className="ai-signed-footer">
            {data.totals ? <span>Total {formatChatCurrencyText(data.totals)}</span> : null}
            {data.more ? <span>…and {data.more} more</span> : null}
          </div>
        ) : null}
      </div>
    </div>
  );
}

export function ChatEmployeePresenceTable({
  data,
  employees = [],
}: {
  data: ChatEmployeePresenceData;
  employees?: ChatEmployeeHit[];
}) {
  const peopleByName = new Map<string, ChatEmployeeHit>();
  for (const employee of employees) {
    peopleByName.set(employee.display_name.toLowerCase(), employee);
  }
  data.rows.forEach((row, index) => {
    const name = String(row.name || '').trim();
    if (name.length < 2) return;
    const key = name.toLowerCase();
    const existing = peopleByName.get(key);
    peopleByName.set(key, {
      id: Number(row.employeeId) || existing?.id || -(index + 1),
      display_name: existing?.display_name || name,
      photo_url: row.photoUrl ? String(row.photoUrl) : existing?.photo_url || null,
    });
  });
  const people = [...peopleByName.values()];
  const subtitle = [cleanCardText(data.office), cleanCardText(data.period)].filter(Boolean).join(' · ');

  return (
    <div className="ai-meeting-stack">
      <div className="ai-meeting-card ai-signed-card">
        {subtitle ? (
          <div className="ai-meeting-card-head">
            <span />
            <span className="ai-meeting-card-lead">{subtitle}</span>
          </div>
        ) : null}
        <div className="ai-signed-table-wrap">
          <table className="ai-signed-table">
            <thead>
              <tr>
                <th>Employee</th>
                <th>Place</th>
                <th>Clocked in</th>
                <th>Out</th>
                <th>Absent</th>
              </tr>
            </thead>
            <tbody>
              {data.rows.map((row, index) => {
                const name = cleanCardText(row.name);
                const place = cleanCardText(row.place);
                const clockIn = cleanCardText(row.clockIn);
                const clockOut = cleanCardText(row.clockOut);
                const absent = cleanCardText(row.absent);
                return (
                  <tr key={`${row.employeeId || name || 'row'}-${index}`}>
                    <td>
                      {name ? (
                        <span className="ai-presence-employee">
                          <ChatEmployeeAvatar name={name} employees={people} className="ai-presence-photo" size="2.15rem" />
                          <ChatEmployeeNameText text={name} employees={people} showPhoto={false} />
                        </span>
                      ) : (
                        '—'
                      )}
                    </td>
                    <td>{place || '—'}</td>
                    <td>{clockIn || '—'}</td>
                    <td>{clockOut || '—'}</td>
                    <td>
                      {absent ? <UnavailabilityTypeBadge type={absent} size="xs" borderless /> : '—'}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {data.more ? (
          <div className="ai-signed-footer">
            <span>…and {data.more} more</span>
          </div>
        ) : null}
      </div>
    </div>
  );
}

function caseHandlingStatusClass(statusKey?: string | null): string {
  const key = String(statusKey || '').toLowerCase();
  if (key === 'received') return 'ai-case-doc-received';
  if (key === 'outstanding') return 'ai-case-doc-outstanding';
  if (key === 'not_relevant') return 'ai-case-doc-na';
  return 'ai-case-doc-progress';
}

export function ChatCaseHandlingDocsTable({ data }: { data: ChatCaseHandlingDocsData }) {
  const locale: CaseHandlingChatLocale = data.locale === 'he' ? 'he' : 'en';
  const labels = caseHandlingTableLabels(locale);

  return (
    <div className="ai-meeting-stack" dir={locale === 'he' ? 'rtl' : 'ltr'}>
      {data.matches.map((match, matchIndex) => {
        const leadNumber = cleanCardText(match.leadNumber);
        const leadName = cleanCardText(match.leadName);
        const person = cleanCardText(match.person);
        const sheetName = cleanCardText(match.sheetName);
        const rowNumber = Number(match.rowNumber) || 0;
        const outstandingDocs = match.rows
          .filter((row) => String(row.statusKey || '').toLowerCase() === 'outstanding')
          .map((row) => localizeCaseHandlingDocument(cleanCardText(row.document), locale))
          .filter(Boolean);
        return (
          <div
            key={`${leadNumber || 'lead'}-${person || matchIndex}-${matchIndex}`}
            className="ai-meeting-card ai-signed-card"
          >
            <div className="ai-meeting-card-head">
              <span className="ai-meeting-card-lead">
                {person || labels.applicant}
                {leadNumber ? (
                  <>
                    {' · '}
                    <ChatLeadNumberText text={leadNumber} />
                  </>
                ) : null}
                {leadName ? ` · ${leadName}` : null}
              </span>
              <span className="ai-meeting-card-title">
                {[
                  sheetName || '',
                  rowNumber > 0 ? `${labels.row} ${rowNumber}` : '',
                ]
                  .filter(Boolean)
                  .join(' · ') || labels.caseHandling}
              </span>
            </div>
            <div className="ai-signed-table-wrap">
              <table className="ai-signed-table">
                <thead>
                  <tr>
                    <th>{labels.document}</th>
                    <th>{labels.status}</th>
                    <th>{labels.detail}</th>
                  </tr>
                </thead>
                <tbody>
                  {match.rows.map((row, index) => {
                    const document = localizeCaseHandlingDocument(
                      cleanCardText(row.document),
                      locale,
                    );
                    const status = caseHandlingStatusLabelLocalized(row.statusKey, locale);
                    const detail = localizeCaseHandlingDetail(cleanCardText(row.detail), locale);
                    return (
                      <tr key={`${document || 'doc'}-${index}`}>
                        <td>{document || '—'}</td>
                        <td>
                          <span className={`ai-case-doc-status ${caseHandlingStatusClass(row.statusKey)}`}>
                            {status}
                          </span>
                        </td>
                        <td className="ai-case-doc-detail">{detail || '—'}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            {(match.receivedCount != null || match.outstandingCount != null) && (
              <div className="ai-signed-footer">
                {match.receivedCount != null ? (
                  <span>
                    {match.receivedCount} {labels.received}
                  </span>
                ) : null}
                {match.outstandingCount != null ? (
                  <span>
                    {match.outstandingCount} {labels.outstanding}
                  </span>
                ) : null}
              </div>
            )}
            <div className="ai-case-doc-outstanding-summary">
              {outstandingDocs.length > 0 ? (
                <>
                  <strong>{labels.stillOutstanding}:</strong> {outstandingDocs.join(', ')}
                </>
              ) : (
                labels.nothingOutstanding
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}

export function ChatExpensesTable({
  data,
  employees = [],
}: {
  data: ChatExpensesData;
  employees?: ChatEmployeeHit[];
}) {
  const { sorted, sortKey, sortDir, toggle } = useChatTableSort(
    data.rows,
    (row, key) => {
      if (key === 'lead') {
        return chatSortTextKey(`${cleanCardText(row.leadNumber)} ${cleanCardText(row.name)}`);
      }
      if (key === 'category') return chatSortTextKey(cleanCardText(row.category));
      if (key === 'amount') return chatSortAmountKey(cleanCardText(row.amount));
      if (key === 'by') return chatSortTextKey(cleanCardText(row.by));
      return '';
    },
    'amount',
    'desc',
  );

  return (
    <div className="ai-meeting-stack">
      <div className="ai-meeting-card ai-signed-card">
        {data.period ? (
          <div className="ai-meeting-card-head">
            <span />
            <span className="ai-meeting-card-lead">{data.period}</span>
          </div>
        ) : null}
        <div className="ai-signed-table-wrap">
          <table className="ai-signed-table">
            <thead>
              <tr>
                <ChatSortableTh label="Lead" column="lead" sortKey={sortKey} sortDir={sortDir} onSort={toggle} />
                <ChatSortableTh label="Category" column="category" sortKey={sortKey} sortDir={sortDir} onSort={toggle} />
                <ChatSortableTh
                  label="Amount"
                  column="amount"
                  sortKey={sortKey}
                  sortDir={sortDir}
                  onSort={toggle}
                  className="ai-signed-value"
                />
                <ChatSortableTh label="By" column="by" sortKey={sortKey} sortDir={sortDir} onSort={toggle} />
              </tr>
            </thead>
            <tbody>
              {sorted.map((row, index) => {
                const leadNumber = cleanCardText(row.leadNumber);
                const name = cleanCardText(row.name);
                const category = cleanCardText(row.category);
                const amount = formatChatCurrencyText(cleanCardText(row.amount));
                const by = cleanCardText(row.by);
                return (
                  <tr key={`${leadNumber || name || category || 'row'}-${index}`}>
                    <td>
                      {leadNumber ? <ChatLeadNumberText text={leadNumber} /> : null}
                      {leadNumber && name ? ' ' : null}
                      {name || (!leadNumber ? '—' : null)}
                    </td>
                    <td>{category || '—'}</td>
                    <td className="ai-signed-value">{amount || '—'}</td>
                    <td>
                      {by ? (
                        <ChatEmployeeNameText text={by} employees={employees} compact />
                      ) : (
                        '—'
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {data.totals || data.more ? (
          <div className="ai-signed-footer">
            {data.totals ? <span>Total {formatChatCurrencyText(data.totals)}</span> : null}
            {data.more ? <span>…and {data.more} more</span> : null}
          </div>
        ) : null}
      </div>
    </div>
  );
}

const CASE_ABOUT_MARKER =
  /(?:^|\n+)\s*(?:[-*•]\s*)?(?:#{1,6}\s*)?(?:\*\*)?(?:case about|what (?:the )?case is about|about the case)(?:\*\*)?\s*[:—-]\s*/i;
const RISKS_MARKER = /(?:^|\n+)\s*(?:[-*•]\s*)?(?:#{1,6}\s*)?(?:\*\*)?risks?(?:\*\*)?\s*[:—-]\s*/i;
const NEXT_SUMMARY_SECTION =
  /(?:\n+)\s*(?:[-*•]\s*)?(?:#{1,6}\s*)?(?:\*\*)?(?:case about|what (?:the )?case is about|about the case|risks?)(?:\*\*)?\s*[:—-]\s*|(?:\n+)(?=[-*•]\s+)/i;

function cleanSummaryChunk(text: string): string {
  return String(text || '')
    .replace(/^(?:\*\*)?(?:general summary|case about)(?:\*\*)?\s*[:—-]?\s*$/gim, '')
    .replace(/^(?:\*\*)?(?:general summary|case about)(?:\*\*)?\s*[:—-]\s*/i, '')
    .replace(/^#{1,6}\s+.*$/gm, '')
    .replace(/(?:^|\n)\s*#{1,6}\s*$/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function extractLabeledBlock(raw: string, marker: RegExp): { remaining: string; value: string } {
  const source = new RegExp(marker.source, marker.flags);
  const match = source.exec(raw);
  if (!match || match.index == null) return { remaining: raw, value: '' };
  const after = raw.slice(match.index + match[0].length);
  const stop = after.search(NEXT_SUMMARY_SECTION);
  const value = cleanSummaryChunk(stop >= 0 ? after.slice(0, stop) : after);
  const remaining = `${raw.slice(0, match.index).trim()}\n${stop >= 0 ? after.slice(stop).trim() : ''}`.trim();
  return { remaining, value };
}

function peelOpeningNarrative(body: string): { caseAbout: string; body: string } {
  const raw = String(body || '').trim();
  if (!raw || /^(?:[-*•]|\d+[.)])\s/.test(raw)) return { caseAbout: '', body: raw };
  const split = raw.search(/\n+(?=[-*•]\s+)/);
  if (split < 0) return { caseAbout: '', body: raw };
  const opening = cleanSummaryChunk(raw.slice(0, split));
  const rest = raw.slice(split).trim();
  if (opening.split(/\s+/).length < 12) return { caseAbout: '', body: raw };
  return { caseAbout: opening, body: rest };
}

function splitTrailingProse(body: string): { body: string; trailing: string } {
  const raw = String(body || '').trim();
  const lines = raw.split('\n');
  let lastBullet = -1;
  lines.forEach((line, index) => {
    if (/^\s*(?:[-*•]|\d+[.)])\s/.test(line)) lastBullet = index;
  });
  if (lastBullet < 0 || lastBullet >= lines.length - 1) return { body: raw, trailing: '' };
  const trailing = cleanSummaryChunk(lines.slice(lastBullet + 1).join('\n'));
  if (!trailing) return { body: raw, trailing: '' };
  return { body: lines.slice(0, lastBullet + 1).join('\n').trim(), trailing };
}

function looksLikeRisk(text: string): boolean {
  return /\b(risk|hinder|stall|delay|block|stale|missing|not scheduled|not assigned|no recent|no meeting|no communication|may (?:hinder|delay|block|slow))\b/i.test(
    text,
  );
}

function splitProseByRisk(text: string): { narrative: string; risks: string } {
  const sentences = String(text || '')
    .split(/(?<=[.!?])\s+/)
    .map((part) => part.trim())
    .filter(Boolean);
  if (!sentences.length) return { narrative: '', risks: '' };
  const riskSents = sentences.filter((part) => looksLikeRisk(part));
  const otherSents = sentences.filter((part) => !looksLikeRisk(part));
  return { narrative: otherSents.join(' '), risks: riskSents.join(' ') };
}

function bulletValue(body: string, label: string): string {
  const re = new RegExp(
    `(?:^|\\n)\\s*[-*•]\\s*(?:\\*\\*)?${label}(?:\\*\\*)?\\s*[:—-]\\s*(.+)`,
    'i',
  );
  return String(body.match(re)?.[1] || '').replace(/\s+/g, ' ').trim();
}

function withSentence(text: string): string {
  const value = String(text || '').trim();
  if (!value) return '';
  return /[.!?]$/.test(value) ? value : `${value}.`;
}

export function fallbackNarrativeFromLeadSummary(
  data: ChatLeadSummaryData | null | undefined,
  body: string,
): string {
  const name = cleanCardText(data?.name);
  const topic = cleanCardText(data?.topic) || bulletValue(body, 'Topic');
  const facts = bulletValue(body, 'Key Facts') || bulletValue(body, 'Facts');
  const comms = bulletValue(body, 'Communications') || bulletValue(body, 'Last communication');
  const expert = bulletValue(body, 'Expert Assessment') || bulletValue(body, 'Eligibility');
  const meetings = bulletValue(body, 'Meetings');
  const bits: string[] = [];
  if (topic) {
    bits.push(name ? `${name} is inquiring about ${topic.replace(/\.$/, '')}.` : `The case concerns ${topic.replace(/\.$/, '')}.`);
  } else if (name) {
    bits.push(`This is the case for ${name}.`);
  }
  if (facts) bits.push(withSentence(facts));
  if (expert) bits.push(withSentence(expert));
  if (meetings) bits.push(withSentence(meetings));
  if (comms) bits.push(withSentence(comms));
  return bits.join(' ');
}

export function splitLeadSummaryParts(
  text: string,
  opts?: { loose?: boolean },
): { body: string; risks: string; caseAbout: string } {
  let raw = String(text || '').trim();
  if (!raw) return { body: '', risks: '', caseAbout: '' };

  const about = extractLabeledBlock(raw, CASE_ABOUT_MARKER);
  raw = about.remaining;
  let caseAbout = about.value;

  const risk = extractLabeledBlock(raw, RISKS_MARKER);
  raw = risk.remaining;
  let risks = risk.value;
  if (!risks) {
    const inline = raw.match(/^(?:[-*•]\s*)?(?:\*\*)?risks?(?:\*\*)?\s*[:—-]\s*([\s\S]+)$/i);
    if (inline) {
      risks = cleanSummaryChunk(String(inline[1] || '').replace(/^[-*•]\s*/, ''));
      raw = '';
    }
  }

  let body = cleanSummaryChunk(raw);
  if (!opts?.loose) {
    return { body, risks: cleanSummaryChunk(risks), caseAbout: cleanSummaryChunk(caseAbout) };
  }

  if (!caseAbout) {
    const peeled = peelOpeningNarrative(body);
    caseAbout = peeled.caseAbout;
    body = peeled.body;
  }

  const tail = splitTrailingProse(body);
  if (tail.trailing) {
    const split = splitProseByRisk(tail.trailing);
    body = tail.body;
    if (split.risks && !risks) risks = split.risks;
    else if (!split.narrative && tail.trailing && !risks && looksLikeRisk(tail.trailing)) {
      risks = tail.trailing;
    }
    if (split.narrative && !caseAbout) caseAbout = split.narrative;
    else if (!split.risks && tail.trailing && !caseAbout && !looksLikeRisk(tail.trailing)) {
      caseAbout = tail.trailing;
    }
  }

  return { body, risks: cleanSummaryChunk(risks), caseAbout: cleanSummaryChunk(caseAbout) };
}

export function ChatRisksBox({
  text,
  renderText,
}: {
  text?: string | null;
  renderText?: (text: string) => React.ReactNode;
}) {
  const risks = String(text || '').trim();
  if (!risks) return null;
  return (
    <div className="ai-lead-risks">
      <div className="ai-meeting-card-title">Risks</div>
      {renderText ? renderText(risks) : risks}
    </div>
  );
}

function asBulletPoints(text: string): string {
  const raw = String(text || '').trim();
  if (!raw) return '';
  if (/(^|\n)\s*(?:[-*•]|\d+[.)])\s/.test(raw)) return raw;
  const parts = raw
    .split(/(?<=[.!?])\s+(?=[A-Z\u0590-\u05FF])|\n+/)
    .map((part) => part.trim())
    .filter(Boolean);
  if (parts.length <= 1) return `- ${raw}`;
  return parts.map((part) => `- ${part.replace(/^[-*•]\s*/, '')}`).join('\n');
}

export function ChatLeadSummaryCards({
  data,
  employees = [],
  summaryText = '',
  renderText,
  dark = false,
}: {
  data: ChatLeadSummaryData;
  employees?: ChatEmployeeHit[];
  summaryText?: string;
  renderText?: (text: string) => React.ReactNode;
  dark?: boolean;
}) {
  const leadNumber = cleanCardText(data.leadNumber);
  const name = cleanCardText(data.name);
  const category = cleanCardText(data.category);
  const topic = cleanCardText(data.topic);
  const stage = cleanCardText(data.stage);
  const teamByRole = new Map(
    (data.team || []).map((row) => [String(row.role || '').trim(), cleanCardText(row.name)]),
  );
  const parts = splitLeadSummaryParts(summaryText, { loose: true });
  const body = parts.body;
  const caseAbout = parts.caseAbout || fallbackNarrativeFromLeadSummary(data, body);
  const risks = parts.risks;

  return (
    <div className="ai-meeting-stack">
      {caseAbout ? (
        <div className="ai-lead-case-about">
          {renderText ? renderText(caseAbout) : caseAbout}
        </div>
      ) : null}
      <div className="ai-meeting-card ai-signed-card">
        <div className="ai-signed-table-wrap">
          <table className="ai-signed-table">
            <thead>
              <tr>
                <th>Lead</th>
                <th>Stage</th>
                <th>Category</th>
                <th>Topic</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>
                  {leadNumber ? <ChatLeadNumberText text={leadNumber} /> : null}
                  {leadNumber && name ? ' ' : null}
                  {name || (!leadNumber ? '—' : null)}
                </td>
                <td>{stage ? <CalendarStageBadge stage={stage} dark={dark} /> : '—'}</td>
                <td>{category || '—'}</td>
                <td>{topic || '—'}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
      {body ? (
        <div className="ai-lead-summary-text">
          {renderText ? renderText(asBulletPoints(body)) : asBulletPoints(body)}
        </div>
      ) : null}
      <ChatRisksBox text={risks} renderText={renderText} />
      <div
        className="ai-lead-roles-grid"
        style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '0.7rem', width: '100%' }}
      >
        {LEAD_SUMMARY_ROLES.map((role) => {
          const person = teamByRole.get(role) || '';
          const Icon = getLeadRoleIcon(role.toLowerCase());
          return (
            <div key={role} className="ai-meeting-card ai-lead-role-cell">
              <div className="ai-lead-role-main">
                <span className="ai-lead-role-title">
                  <Icon className="ai-lead-role-icon" />
                  {role}
                </span>
                <span className="ai-lead-role-name">
                  {person ? (
                    <ChatEmployeeNameText text={person} employees={employees} showPhoto={false} />
                  ) : (
                    '—'
                  )}
                </span>
              </div>
              {person ? <ChatEmployeeAvatar name={person} employees={employees} /> : null}
            </div>
          );
        })}
      </div>
    </div>
  );
}
