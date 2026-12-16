import { supabase } from '../supabase';
import type { LeadStageSnapshot } from './stageExpectations';
import type { LeadIntelligenceInsight } from './types';

const CANCELLED = /cancel|no-?show|deleted|dropped/i;
const FALSE_MISSING_MEETING = /meeting date is missing|no meeting date/i;

function filled(value: unknown): boolean {
  if (value == null) return false;
  const text = String(value).trim();
  return Boolean(text) && text !== '---' && text !== '--' && text !== '0';
}

type MeetingRow = {
  meeting_date?: string | null;
  meeting_time?: string | null;
  status?: string | null;
  meeting_brief?: string | null;
  meeting_summary_notes?: string | null;
};

/** The meetings table holds the booked date. The lead row often does not. */
export async function attachScheduledMeeting(lead: LeadStageSnapshot): Promise<LeadStageSnapshot> {
  if (filled(lead.meeting_date)) return lead;
  const id = String(lead.id ?? '').replace(/^legacy_/i, '').trim();
  if (!id) return lead;
  const legacy = lead.lead_type === 'legacy' || String(lead.id ?? '').startsWith('legacy_');
  const query = supabase
    .from('meetings')
    .select('meeting_date, meeting_time, status, meeting_brief, meeting_summary_notes')
    .order('meeting_date', { ascending: false })
    .limit(8);
  const { data, error } = legacy
    ? await query.eq('legacy_lead_id', id)
    : await query.eq('client_id', id);
  if (error || !data?.length) return lead;
  const rows = (data as MeetingRow[]).filter(
    (row) => filled(row.meeting_date) && !CANCELLED.test(String(row.status || '')),
  );
  if (!rows.length) return lead;
  const today = new Date().toISOString().slice(0, 10);
  const upcoming = rows
    .filter((row) => String(row.meeting_date) >= today)
    .sort((a, b) => String(a.meeting_date).localeCompare(String(b.meeting_date)));
  const chosen = upcoming[0] || rows[0];
  return {
    ...lead,
    meeting_date: chosen.meeting_date,
    meeting_time: chosen.meeting_time || lead.meeting_time,
    meeting_brief: filled(lead.meeting_brief)
      ? lead.meeting_brief
      : chosen.meeting_summary_notes || chosen.meeting_brief || lead.meeting_brief,
  };
}

export function scheduledMeetingLabel(lead: LeadStageSnapshot): string {
  if (!filled(lead.meeting_date)) return 'none';
  const time = filled(lead.meeting_time) ? ` ${String(lead.meeting_time).slice(0, 5)}` : '';
  return `${lead.meeting_date}${time}`;
}

export function hideFalseMissingMeeting(
  insight: LeadIntelligenceInsight,
  lead: LeadStageSnapshot,
): LeadIntelligenceInsight {
  if (!filled(lead.meeting_date)) return insight;
  const drop = (title: string, detail = '') => FALSE_MISSING_MEETING.test(`${title} ${detail}`);
  const nextSteps = (insight.nextSteps || []).filter((step) => !drop(step.title, step.detail));
  const outstanding = insight.outstanding.filter((row) => !drop(row.title, row.detail));
  const summary = insight.summary
    .split(/\n+/)
    .map((line) => line.replace(/,?\s*despite the missing-date stage flag\.?/i, '').trim())
    .filter((line) => line && !drop(line))
    .join('\n');
  const nextAction = drop(insight.nextAction) ? nextSteps[0]?.title || outstanding[0]?.title || '' : insight.nextAction;
  return { ...insight, summary, nextSteps, outstanding, nextAction };
}
