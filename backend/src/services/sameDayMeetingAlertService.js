const { DateTime } = require('luxon');
const supabase = require('../config/supabase');

const BUSINESS_TZ = 'Asia/Jerusalem';
const ALERT_EMPLOYEE_ID = 1;

function jerusalemToday(now = DateTime.now()) {
  return now.setZone(BUSINESS_TZ).toISODate();
}

function jerusalemDateFromTimestamp(value) {
  if (!value) return null;
  const parsed = DateTime.fromISO(String(value), { setZone: true });
  if (!parsed.isValid) return null;
  return parsed.setZone(BUSINESS_TZ).toISODate();
}

function isClientMeeting(meeting) {
  return Boolean(meeting?.client_id || meeting?.legacy_lead_id);
}

function isCancelledStatus(status) {
  return ['canceled', 'cancelled'].includes(String(status || '').trim().toLowerCase());
}

function isSameDayClientMeeting(meeting, today = jerusalemToday()) {
  if (!meeting || !isClientMeeting(meeting) || isCancelledStatus(meeting.status)) return false;
  if (String(meeting.meeting_date || '') !== today) return false;
  const createdDay = jerusalemDateFromTimestamp(meeting.created_at) || today;
  return createdDay === today;
}

function formatMeetingTime(value) {
  return String(value || '').slice(0, 5);
}

async function loadLeadSummary(meeting) {
  if (meeting?.client_id) {
    const { data } = await supabase
      .from('leads')
      .select('id, name, lead_number')
      .eq('id', meeting.client_id)
      .maybeSingle();
    if (data) {
      return {
        leadId: data.id,
        leadNumber: data.lead_number || null,
        clientName: data.name || null,
        leadPath: data.lead_number ? `/clients/${encodeURIComponent(data.lead_number)}` : null,
      };
    }
  }
  if (meeting?.legacy_lead_id) {
    const { data } = await supabase
      .from('leads_lead')
      .select('*')
      .eq('id', meeting.legacy_lead_id)
      .maybeSingle();
    if (data) {
      const clientName = data.name
        || [data.first_name, data.last_name].filter(Boolean).join(' ')
        || data.full_name
        || null;
      return {
        leadId: String(data.id),
        leadNumber: data.lead_number || `L${data.id}`,
        clientName,
        leadPath: `/clients/${encodeURIComponent(String(data.id))}`,
      };
    }
  }
  return {
    leadId: meeting?.client_id || (meeting?.legacy_lead_id != null ? String(meeting.legacy_lead_id) : null),
    leadNumber: null,
    clientName: null,
    leadPath: null,
  };
}

async function recordSameDayMeetingAlert(meeting) {
  if (!isSameDayClientMeeting(meeting)) return null;
  const lead = await loadLeadSummary(meeting);
  const row = {
    meeting_id: meeting.id,
    client_id: meeting.client_id || null,
    legacy_lead_id: meeting.legacy_lead_id || null,
    lead_number: lead.leadNumber,
    client_name: lead.clientName,
    meeting_date: meeting.meeting_date,
    meeting_time: formatMeetingTime(meeting.meeting_time),
    meeting_location: meeting.meeting_location || null,
  };
  const { data, error } = await supabase
    .from('same_day_meeting_alerts')
    .upsert(row, { onConflict: 'meeting_id', ignoreDuplicates: true })
    .select('*')
    .maybeSingle();
  if (error) {
    console.warn('Same-day meeting alert could not be stored:', error.message);
    return null;
  }
  return data;
}

async function backfillTodayAlerts() {
  const today = jerusalemToday();
  const start = DateTime.fromISO(today, { zone: BUSINESS_TZ }).startOf('day').toUTC().toISO();
  const { data: meetings, error } = await supabase
    .from('meetings')
    .select('id, created_at, meeting_date, meeting_time, meeting_location, status, client_id, legacy_lead_id')
    .eq('meeting_date', today)
    .gte('created_at', start);
  if (error) {
    console.warn('Same-day meeting alert backfill failed:', error.message);
    return;
  }
  for (const meeting of meetings || []) {
    if (isSameDayClientMeeting(meeting, today)) {
      await recordSameDayMeetingAlert(meeting);
    }
  }
}

async function listPendingAlerts() {
  await backfillTodayAlerts();
  const { data, error } = await supabase
    .from('same_day_meeting_alerts')
    .select('*')
    .is('confirmed_at', null)
    .order('created_at', { ascending: true });
  if (error) throw error;

  const alerts = [];
  for (const row of data || []) {
    const { data: meeting } = await supabase
      .from('meetings')
      .select('id, status, meeting_date, meeting_time, meeting_location, client_id, legacy_lead_id, created_at')
      .eq('id', row.meeting_id)
      .maybeSingle();
    if (!meeting || isCancelledStatus(meeting.status)) continue;
    if (String(meeting.meeting_date || '') !== jerusalemToday()) continue;
    const lead = await loadLeadSummary(meeting);
    alerts.push({
      id: row.id,
      meetingId: row.meeting_id,
      leadNumber: row.lead_number || lead.leadNumber,
      clientName: row.client_name || lead.clientName || 'Client',
      meetingDate: meeting.meeting_date || row.meeting_date,
      meetingTime: formatMeetingTime(meeting.meeting_time || row.meeting_time),
      meetingLocation: meeting.meeting_location || row.meeting_location || 'Meeting',
      leadPath: lead.leadPath,
      createdAt: row.created_at,
    });
  }
  return alerts;
}

async function confirmAlert(alertId, employeeId) {
  if (Number(employeeId) !== ALERT_EMPLOYEE_ID) {
    const error = new Error('Only employee 1 can confirm this alert');
    error.status = 403;
    throw error;
  }
  const { data, error } = await supabase
    .from('same_day_meeting_alerts')
    .update({
      confirmed_at: new Date().toISOString(),
      confirmed_by_employee_id: ALERT_EMPLOYEE_ID,
    })
    .eq('id', alertId)
    .is('confirmed_at', null)
    .select('*')
    .maybeSingle();
  if (error) throw error;
  return data;
}

module.exports = {
  ALERT_EMPLOYEE_ID,
  jerusalemToday,
  jerusalemDateFromTimestamp,
  isSameDayClientMeeting,
  recordSameDayMeetingAlert,
  listPendingAlerts,
  confirmAlert,
};
