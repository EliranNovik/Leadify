const supabase = require('../config/supabase');
const { notifyConversationParticipants } = require('./rmqNotificationService');

function jerusalemDateKey(date = new Date()) {
  const fmt = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jerusalem',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  return fmt.format(date);
}

function addDays(dateKey, days) {
  const [year, month, day] = dateKey.split('-').map(Number);
  const next = new Date(Date.UTC(year, month - 1, day));
  next.setUTCDate(next.getUTCDate() + days);
  return next.toISOString().slice(0, 10);
}

function daysUntil(deadline, todayKey) {
  const due = Date.parse(`${String(deadline).slice(0, 10)}T00:00:00Z`);
  const today = Date.parse(`${todayKey}T00:00:00Z`);
  if (!Number.isFinite(due) || !Number.isFinite(today)) return null;
  return Math.round((due - today) / 86400000);
}

function formatPretty(dateKey) {
  const [year, month, day] = String(dateKey).slice(0, 10).split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, day)).toLocaleDateString('en-GB', {
    timeZone: 'UTC',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
}

async function resolveSenderUserId() {
  const configured = String(process.env.CASE_DEADLINE_RMQ_SENDER_USER_ID || process.env.USER_ID || '').trim();
  if (configured) return configured;
  const { data, error } = await supabase
    .from('users')
    .select('id')
    .eq('is_superuser', true)
    .eq('is_active', true)
    .limit(1)
    .maybeSingle();
  if (error) {
    console.warn('Deadline RMQ sender lookup failed', error.message || error);
    return null;
  }
  return data?.id || null;
}

async function handlerUserId(employeeId, handlerName) {
  if (employeeId != null && String(employeeId).trim() !== '') {
    const { data } = await supabase
      .from('users')
      .select('id, employee_id')
      .eq('employee_id', employeeId)
      .maybeSingle();
    if (data?.id) return { userId: String(data.id), employeeId: Number(data.employee_id) || Number(employeeId) };
  }
  const name = String(handlerName || '').trim();
  if (!name) return null;
  const { data: employee } = await supabase
    .from('tenants_employee')
    .select('id, display_name')
    .ilike('display_name', name)
    .limit(1)
    .maybeSingle();
  if (!employee?.id) return null;
  const { data: user } = await supabase
    .from('users')
    .select('id, employee_id')
    .eq('employee_id', employee.id)
    .maybeSingle();
  if (!user?.id) return null;
  return { userId: String(user.id), employeeId: Number(employee.id) };
}

async function alreadySent(leadType, leadId, kind, deadlineDate) {
  const { data } = await supabase
    .from('lead_deadline_sends')
    .select('id')
    .eq('lead_type', leadType)
    .eq('lead_id', String(leadId))
    .eq('kind', kind)
    .eq('deadline_date', deadlineDate)
    .maybeSingle();
  return Boolean(data?.id);
}

async function sendRmq({ senderUserId, handlerUserId, content }) {
  if (!senderUserId || !handlerUserId || senderUserId === handlerUserId) return null;
  const { data: conversationId, error: convError } = await supabase.rpc('create_direct_conversation', {
    user1_uuid: senderUserId,
    user2_uuid: handlerUserId,
  });
  if (convError || conversationId == null) {
    throw convError || new Error('Could not open RMQ conversation');
  }
  const { error: messageError } = await supabase.from('messages').insert({
    conversation_id: conversationId,
    sender_id: senderUserId,
    content,
    message_type: 'text',
  });
  if (messageError) throw messageError;
  try {
    await notifyConversationParticipants({
      conversationId,
      senderId: senderUserId,
      content,
      messageType: 'text',
    });
  } catch (error) {
    console.warn('Deadline RMQ push failed', error.message || error);
  }
  return conversationId;
}

function reminderCopy(row, days, kind) {
  const leadNumber = row.lead_number || row.id;
  const name = row.name || 'this case';
  const pretty = formatPretty(row.case_deadline);
  const when =
    days < 0 ? `overdue since ${pretty}` : days === 0 ? `due today (${pretty})` : days === 1 ? `due tomorrow (${pretty})` : `due in ${days} days (${pretty})`;
  const note = row.case_deadline_note ? `\nNote: ${row.case_deadline_note}` : '';
  const prefix = kind === 'reminder_1d' ? 'Urgent case deadline' : 'Case deadline reminder';
  return `${prefix} for ${leadNumber} ${name}: ${when}.${note}`.trim();
}

async function processRows(rows, leadType, todayKey, senderUserId, options) {
  const result = { considered: 0, sent: 0, skipped: 0, errors: [] };
  for (const row of rows || []) {
    const deadline = String(row.case_deadline || '').slice(0, 10);
    const days = daysUntil(deadline, todayKey);
    if (days == null || days > 7) continue;
    result.considered += 1;
    const uniqueKinds = [];
    if (days <= 7) uniqueKinds.push('reminder_7d');
    if (days <= 1) uniqueKinds.push('reminder_1d');
    const handler = await handlerUserId(row.case_handler_id, row.handler);
    if (!handler?.userId) {
      result.skipped += 1;
      continue;
    }
    for (const kind of uniqueKinds) {
      if (!options.force && (await alreadySent(leadType, row.id, kind, deadline))) {
        result.skipped += 1;
        continue;
      }
      try {
        const conversationId = await sendRmq({
          senderUserId,
          handlerUserId: handler.userId,
          content: reminderCopy(row, days, kind),
        });
        const { error } = await supabase.from('lead_deadline_sends').upsert(
          {
            lead_type: leadType,
            lead_id: String(row.id),
            kind,
            deadline_date: deadline,
            employee_id: handler.employeeId || null,
            rmq_conversation_id: conversationId || null,
            sent_at: new Date().toISOString(),
          },
          { onConflict: 'lead_type,lead_id,kind,deadline_date' },
        );
        if (error) throw error;
        result.sent += 1;
      } catch (error) {
        result.errors.push(error.message || String(error));
      }
    }
  }
  return result;
}

async function processCaseDeadlineReminders(options = {}) {
  const todayKey = jerusalemDateKey();
  const fromKey = addDays(todayKey, -14);
  const toKey = addDays(todayKey, 7);
  const senderUserId = await resolveSenderUserId();
  if (!senderUserId) {
    return { todayKey, sent: 0, skipped: 0, errors: ['No RMQ sender user configured'] };
  }

  let newQuery = supabase
    .from('leads')
    .select('id, lead_number, name, case_deadline, case_deadline_note, case_handler_id, handler')
    .not('case_deadline', 'is', null)
    .gte('case_deadline', fromKey)
    .lte('case_deadline', toKey)
    .limit(1000);
  let legacyQuery = supabase
    .from('leads_lead')
    .select('id, lead_number, name, case_deadline, case_deadline_note, case_handler_id')
    .not('case_deadline', 'is', null)
    .gte('case_deadline', fromKey)
    .lte('case_deadline', toKey)
    .limit(1000);

  if (options.leadType === 'new' && options.leadId) newQuery = newQuery.eq('id', options.leadId);
  if (options.leadType === 'legacy' && options.leadId) legacyQuery = legacyQuery.eq('id', options.leadId);

  const [newResult, legacyResult] = await Promise.all([
    options.leadType === 'legacy' ? Promise.resolve({ data: [], error: null }) : newQuery,
    options.leadType === 'new' ? Promise.resolve({ data: [], error: null }) : legacyQuery,
  ]);

  if (newResult.error) throw newResult.error;
  if (legacyResult.error) throw legacyResult.error;

  const newStats = await processRows(newResult.data, 'new', todayKey, senderUserId, options);
  const legacyStats = await processRows(legacyResult.data, 'legacy', todayKey, senderUserId, options);

  return {
    todayKey,
    sent: newStats.sent + legacyStats.sent,
    skipped: newStats.skipped + legacyStats.skipped,
    considered: newStats.considered + legacyStats.considered,
    errors: [...newStats.errors, ...legacyStats.errors],
  };
}

module.exports = {
  jerusalemDateKey,
  processCaseDeadlineReminders,
};
