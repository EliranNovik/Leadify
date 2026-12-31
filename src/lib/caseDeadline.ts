import { supabase } from './supabase';

export type CaseDeadlineTone = 'grey' | 'orange' | 'red';
export type CaseDeadlineLeadType = 'new' | 'legacy';

export type CaseDeadlineAlert = {
  key: string;
  leadType: CaseDeadlineLeadType;
  leadId: string;
  leadRouteId: string;
  leadNumber: string;
  leadName: string;
  deadline: string;
  note: string;
  daysUntil: number;
  tone: CaseDeadlineTone;
};

function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

/** Calendar date in Asia/Jerusalem (YYYY-MM-DD). */
export function jerusalemDateKey(date: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jerusalem',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const byType = Object.fromEntries(parts.filter((part) => part.type !== 'literal').map((part) => [part.type, part.value]));
  return `${byType.year}-${byType.month}-${byType.day}`;
}

export function normalizeDeadlineDate(value: string | null | undefined): string {
  const raw = String(value || '').trim();
  if (!raw) return '';
  const match = raw.match(/^(\d{4}-\d{2}-\d{2})/);
  return match ? match[1] : '';
}

export function addDaysToDateKey(dateKey: string, days: number): string {
  const [year, month, day] = dateKey.split('-').map(Number);
  const utc = Date.UTC(year, (month || 1) - 1, day || 1);
  const next = new Date(utc + days * 86400000);
  return `${next.getUTCFullYear()}-${pad2(next.getUTCMonth() + 1)}-${pad2(next.getUTCDate())}`;
}

export function daysUntilDeadline(
  deadline: string | null | undefined,
  todayKey: string = jerusalemDateKey(),
): number | null {
  const key = normalizeDeadlineDate(deadline);
  if (!key) return null;
  const today = Date.parse(`${todayKey}T00:00:00Z`);
  const due = Date.parse(`${key}T00:00:00Z`);
  if (!Number.isFinite(today) || !Number.isFinite(due)) return null;
  return Math.round((due - today) / 86400000);
}

export function caseDeadlineTone(daysUntil: number | null): CaseDeadlineTone {
  if (daysUntil == null || daysUntil > 7) return 'grey';
  if (daysUntil <= 1) return 'red';
  return 'orange';
}

export function formatDeadlineTitle(daysUntil: number | null): string {
  if (daysUntil == null) return 'Deadline';
  if (daysUntil < 0) return 'Deadline missed';
  if (daysUntil === 0) return 'Deadline today';
  if (daysUntil === 1) return 'Deadline tomorrow';
  if (daysUntil <= 7) return 'Deadline approaching';
  return 'Deadline';
}

export function formatDeadlineDayCount(daysUntil: number | null): string {
  if (daysUntil == null) return '';
  if (daysUntil < 0) {
    const late = Math.abs(daysUntil);
    return late === 1 ? '1 day late' : `${late} days late`;
  }
  if (daysUntil === 0) return 'Today';
  if (daysUntil === 1) return '1 day';
  return `${daysUntil} days`;
}

export function formatDeadlineLabel(deadline: string | null | undefined, daysUntil: number | null): string {
  const key = normalizeDeadlineDate(deadline);
  if (!key) return 'Set deadline';
  const pretty = formatDeadlinePretty(key);
  if (daysUntil == null) return pretty;
  if (daysUntil < 0) return `Deadline missed · ${pretty}`;
  if (daysUntil === 0) return `Deadline today · ${pretty}`;
  if (daysUntil === 1) return `Deadline tomorrow · ${pretty}`;
  if (daysUntil <= 7) return `Deadline approaching · ${pretty}`;
  return pretty;
}

export function formatDeadlinePretty(dateKey: string): string {
  const [year, month, day] = dateKey.split('-').map(Number);
  const date = new Date(Date.UTC(year, (month || 1) - 1, day || 1));
  return date.toLocaleDateString('en-GB', {
    timeZone: 'UTC',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
}

export function isLegacyDeadlineClient(client: { id?: string | number; lead_type?: string } | null | undefined): boolean {
  return Boolean(
    client?.lead_type === 'legacy' || String(client?.id ?? '').startsWith('legacy_'),
  );
}

export function deadlineLeadIdentity(client: {
  id?: string | number;
  lead_type?: string;
  lead_number?: string | null;
  manual_id?: string | null;
}): { leadType: CaseDeadlineLeadType; leadId: string; table: 'leads' | 'leads_lead' } | null {
  if (client?.id == null) return null;
  const legacy = isLegacyDeadlineClient(client);
  return {
    leadType: legacy ? 'legacy' : 'new',
    leadId: legacy ? String(client.id).replace(/^legacy_/, '') : String(client.id),
    table: legacy ? 'leads_lead' : 'leads',
  };
}

export function deadlineBellKey(alert: Pick<CaseDeadlineAlert, 'leadType' | 'leadId' | 'deadline'>): string {
  return `deadline_bell:${alert.leadType}:${alert.leadId}:${alert.deadline}`;
}

export function deadlineModalKey(alert: Pick<CaseDeadlineAlert, 'leadType' | 'leadId' | 'deadline'>): string {
  return `deadline_modal:${alert.leadType}:${alert.leadId}:${alert.deadline}`;
}

export function handlerMatchesEmployee(
  row: { case_handler_id?: unknown; handler?: unknown },
  employeeId: string | number | null | undefined,
  displayNames: string[] = [],
): boolean {
  if (employeeId == null || String(employeeId).trim() === '') return false;
  const id = String(employeeId).trim();
  if (row.case_handler_id != null && String(row.case_handler_id).trim() === id) return true;
  const handlerName = String(row.handler || '').trim().toLowerCase();
  if (!handlerName) return false;
  return displayNames.some((name) => name.trim().toLowerCase() === handlerName);
}

function leadRouteId(row: { id?: unknown; lead_number?: unknown; manual_id?: unknown }, leadType: CaseDeadlineLeadType): string {
  const leadNumber = String(row.lead_number || '').trim();
  if (leadNumber) return leadNumber;
  if (leadType === 'legacy') return String(row.id || '').trim();
  return String(row.manual_id || row.id || '').trim();
}

function toAlert(
  row: {
    id?: unknown;
    lead_number?: unknown;
    manual_id?: unknown;
    name?: unknown;
    case_deadline?: unknown;
    case_deadline_note?: unknown;
  },
  leadType: CaseDeadlineLeadType,
  todayKey: string,
): CaseDeadlineAlert | null {
  const deadline = normalizeDeadlineDate(String(row.case_deadline || ''));
  if (!deadline) return null;
  const daysUntil = daysUntilDeadline(deadline, todayKey);
  if (daysUntil == null) return null;
  const leadId = String(row.id ?? '');
  const leadNumber = String(row.lead_number || row.manual_id || leadId);
  return {
    key: `${leadType}:${leadId}:${deadline}`,
    leadType,
    leadId,
    leadRouteId: leadRouteId(row, leadType),
    leadNumber,
    leadName: String(row.name || '').trim() || 'Unnamed lead',
    deadline,
    note: String(row.case_deadline_note || '').trim(),
    daysUntil,
    tone: caseDeadlineTone(daysUntil),
  };
}

export async function saveCaseDeadline(params: {
  client: { id?: string | number; lead_type?: string };
  deadline: string | null;
  note: string | null;
}): Promise<{ error: string | null }> {
  const identity = deadlineLeadIdentity(params.client);
  if (!identity) return { error: 'Lead is missing' };
  const deadline = normalizeDeadlineDate(params.deadline) || null;
  const note = String(params.note || '').trim() || null;
  const { error } = await supabase
    .from(identity.table)
    .update({ case_deadline: deadline, case_deadline_note: note })
    .eq('id', identity.leadId);
  if (error) return { error: error.message || 'Could not save deadline' };
  return { error: null };
}

export function deadlineSendKinds(daysUntil: number): Array<'reminder_7d' | 'reminder_1d'> {
  const kinds: Array<'reminder_7d' | 'reminder_1d'> = [];
  if (daysUntil <= 7) kinds.push('reminder_7d');
  if (daysUntil <= 1) kinds.push('reminder_1d');
  return kinds;
}

export async function recordDeadlineSends(params: {
  client: { id?: string | number; lead_type?: string };
  deadline: string;
  daysUntil: number;
  employeeId?: number | null;
  conversationId?: number | string | null;
}): Promise<void> {
  const identity = deadlineLeadIdentity(params.client);
  const deadline = normalizeDeadlineDate(params.deadline);
  if (!identity || !deadline) return;
  const rows = deadlineSendKinds(params.daysUntil).map((kind) => ({
    lead_type: identity.leadType,
    lead_id: identity.leadId,
    kind,
    deadline_date: deadline,
    employee_id: params.employeeId ?? null,
    rmq_conversation_id: params.conversationId ?? null,
    sent_at: new Date().toISOString(),
  }));
  if (rows.length === 0) return;
  const { error } = await supabase.from('lead_deadline_sends').upsert(rows, {
    onConflict: 'lead_type,lead_id,kind,deadline_date',
  });
  if (error) console.error('Deadline send log failed', error);
}

export async function sendDeadlineRmqToHandler(params: {
  senderUserId: string;
  handlerEmployeeId: string | number | null | undefined;
  content: string;
}): Promise<number | string | null> {
  const senderUserId = String(params.senderUserId || '').trim();
  const handlerEmployeeId = params.handlerEmployeeId;
  if (!senderUserId || handlerEmployeeId == null || String(handlerEmployeeId).trim() === '') return null;

  const { data: handlerUser } = await supabase
    .from('users')
    .select('id')
    .eq('employee_id', handlerEmployeeId)
    .maybeSingle();
  const handlerUserId = handlerUser?.id ? String(handlerUser.id) : '';
  if (!handlerUserId || handlerUserId === senderUserId) return null;

  const { data: conversationId, error: convError } = await supabase.rpc('create_direct_conversation', {
    user1_uuid: senderUserId,
    user2_uuid: handlerUserId,
  });
  if (convError || conversationId == null) {
    console.error('Deadline RMQ conversation failed', convError);
    return null;
  }

  const { error: messageError } = await supabase.from('messages').insert({
    conversation_id: conversationId,
    sender_id: senderUserId,
    content: params.content,
    message_type: 'text',
  });
  if (messageError) {
    console.error('Deadline RMQ message failed', messageError);
  }
  return conversationId;
}

export function deadlineRmqCopy(alert: Pick<CaseDeadlineAlert, 'leadNumber' | 'leadName' | 'deadline' | 'daysUntil' | 'note'>): string {
  const when = formatDeadlineLabel(alert.deadline, alert.daysUntil);
  const note = alert.note ? `\nNote: ${alert.note}` : '';
  return `Case deadline reminder for ${alert.leadNumber} ${alert.leadName}. ${when}.${note}`.trim();
}

export async function fetchHandlerDeadlineAlerts(params: {
  employeeId: string | number | null | undefined;
  displayNames?: string[];
}): Promise<CaseDeadlineAlert[]> {
  const employeeId = params.employeeId;
  if (employeeId == null || String(employeeId).trim() === '') return [];
  const todayKey = jerusalemDateKey();
  const fromKey = addDaysToDateKey(todayKey, -30);
  const toKey = addDaysToDateKey(todayKey, 7);
  const names = [...new Set((params.displayNames || []).map((name) => name.trim()).filter(Boolean))];

  const deadlineWindow = (query: any) =>
    query.not('case_deadline', 'is', null).gte('case_deadline', fromKey).lte('case_deadline', toKey).limit(80);

  const [newById, legacyById, newByName] = await Promise.all([
    deadlineWindow(
      supabase
        .from('leads')
        .select('id, lead_number, manual_id, name, case_deadline, case_deadline_note, case_handler_id, handler')
        .eq('case_handler_id', employeeId),
    ),
    deadlineWindow(
      supabase
        .from('leads_lead')
        .select('id, lead_number, manual_id, name, case_deadline, case_deadline_note, case_handler_id')
        .eq('case_handler_id', employeeId),
    ),
    names.length > 0
      ? deadlineWindow(
          supabase
            .from('leads')
            .select('id, lead_number, manual_id, name, case_deadline, case_deadline_note, case_handler_id, handler')
            .in('handler', names),
        )
      : Promise.resolve({ data: [], error: null }),
  ]);

  if (newById.error) console.error('Deadline new-lead fetch failed', newById.error);
  if (legacyById.error) console.error('Deadline legacy-lead fetch failed', legacyById.error);
  if (newByName.error) console.error('Deadline handler-name fetch failed', newByName.error);

  const seen = new Set<string>();
  const alerts: CaseDeadlineAlert[] = [];
  const pushRow = (row: { case_handler_id?: unknown; handler?: unknown }, leadType: CaseDeadlineLeadType) => {
    if (!handlerMatchesEmployee(row, employeeId, names)) return;
    const alert = toAlert(row, leadType, todayKey);
    if (!alert || alert.daysUntil > 7 || seen.has(alert.key)) return;
    seen.add(alert.key);
    alerts.push(alert);
  };

  for (const row of newById.data || []) pushRow(row, 'new');
  for (const row of newByName.data || []) pushRow(row, 'new');
  for (const row of legacyById.data || []) pushRow(row, 'legacy');

  return alerts.sort((a, b) => a.daysUntil - b.daysUntil || a.leadNumber.localeCompare(b.leadNumber));
}

export function resolveHandlerEmployeeId(client: {
  case_handler_id?: unknown;
  handler?: unknown;
  lead_type?: string;
} | null | undefined, employees: Array<{ id?: unknown; display_name?: unknown }> = []): number | null {
  const raw = client?.case_handler_id;
  if (raw != null && String(raw).trim() !== '') {
    const numeric = Number(raw);
    if (Number.isFinite(numeric) && numeric > 0) return numeric;
  }
  const name = String(client?.handler || '').trim().toLowerCase();
  if (!name) return null;
  const match = employees.find((employee) => String(employee.display_name || '').trim().toLowerCase() === name);
  const id = match?.id == null ? NaN : Number(match.id);
  return Number.isFinite(id) && id > 0 ? id : null;
}
