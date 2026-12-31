const supabase = require('../config/supabase');
const { emailBodyText } = require('../lib/emailIntakeRelevance');
const { canonicalWhatsAppPhone, digitsOnlyPhone, whatsAppPhoneLookupNeedle } = require('../lib/whatsappPhone');
const {
  emptyLeadInteractions,
  formatWhatsAppInteractionLine,
  formatEmailInteractionLine,
  formatCallInteractionLine,
  formatManualInteractionLine,
} = require('../lib/whatsappIntakeLeadInteractions');

const EMAIL_SELECT = 'id, sent_at, direction, sender_email, sender_name, subject, body_preview, body_html, client_id';
const WA_SELECT = 'id, sent_at, direction, sender_name, message, caption, transcript, message_type, phone_number, whatsapp_message_id, lead_id';
const CALL_SELECT = 'id, cdate, time, direction, duration, source, destination, status, client_id';
const MANUAL_SELECT = 'id, kind, direction, raw_date, interaction_date, content, observation, employee';

function warnInteractions(scope, error) {
  if (/does not exist|schema cache/i.test(error?.message || '')) return;
  console.warn(`WhatsApp intake lead interactions ${scope} failed:`, error?.message || error);
}

function asList(value) {
  return Array.isArray(value) ? value : [];
}

function rowKey(row, fallback) {
  if (row?.id != null && row.id !== '') return `id:${row.id}`;
  return fallback;
}

function mergeByKey(rows, keyFn) {
  const byKey = new Map();
  for (const row of rows) {
    if (!row) continue;
    const key = keyFn(row);
    if (!key || byKey.has(key)) continue;
    byKey.set(key, row);
  }
  return [...byKey.values()];
}

function sortNewest(rows, field) {
  return [...rows].sort((a, b) => String(b?.[field] || '').localeCompare(String(a?.[field] || '')));
}

function normalizeEmail(value) {
  return String(value || '').trim().toLowerCase();
}

function excludeSet(values) {
  return new Set(asList(values).map((item) => String(item || '').trim()).filter(Boolean));
}

function phoneDigits(lead) {
  return canonicalWhatsAppPhone(lead?.phone || lead?.mobile) || digitsOnlyPhone(lead?.phone || lead?.mobile);
}

async function safeSelect(label, build) {
  try {
    const { data, error } = await build();
    if (error) {
      warnInteractions(label, error);
      return [];
    }
    return data || [];
  } catch (error) {
    warnInteractions(label, error);
    return [];
  }
}

async function loadLeadContactIfNeeded(lead, leadId) {
  if (lead?.email || lead?.phone || lead?.mobile || Array.isArray(lead?.manual_interactions)) {
    return { ...lead, id: lead.id || leadId };
  }
  if (!leadId) return lead || null;
  try {
    const { data, error } = await supabase
      .from('leads')
      .select('id, email, phone, mobile, manual_interactions')
      .eq('id', String(leadId))
      .maybeSingle();
    if (error) warnInteractions('lead contact', error);
    return { ...(lead || {}), ...(data || {}), id: leadId };
  } catch (error) {
    warnInteractions('lead contact', error);
    return { ...(lead || {}), id: leadId };
  }
}

async function loadWhatsApp(lead, { excludeIds, excludeWamids }) {
  const leadId = lead?.id;
  if (!leadId) return [];
  const rows = await safeSelect('whatsapp', () => supabase
    .from('whatsapp_messages')
    .select(WA_SELECT)
    .eq('lead_id', String(leadId))
    .order('sent_at', { ascending: false })
    .limit(24));
  return sortNewest(rows, 'sent_at')
    .filter((row) => {
      if (excludeIds.has(String(row.id || ''))) return false;
      if (row.whatsapp_message_id && excludeWamids.has(String(row.whatsapp_message_id))) return false;
      return Boolean(formatWhatsAppInteractionLine(row));
    })
    .slice(0, 12)
    .map(formatWhatsAppInteractionLine)
    .filter(Boolean);
}

async function loadEmails(lead, { excludeIds }) {
  const leadId = lead?.id ? String(lead.id) : '';
  const email = normalizeEmail(lead?.email).replace(/[%*,()]/g, '');
  const queries = [];
  if (leadId) {
    queries.push(safeSelect('emails by lead', () => supabase
      .from('emails')
      .select(EMAIL_SELECT)
      .eq('client_id', leadId)
      .order('sent_at', { ascending: false })
      .limit(12)));
  }
  if (email && email.includes('@')) {
    const since = new Date(Date.now() - 90 * 24 * 3600 * 1000).toISOString();
    queries.push(safeSelect('emails inbound address', () => supabase
      .from('emails')
      .select(EMAIL_SELECT)
      .eq('sender_email', email)
      .gte('sent_at', since)
      .order('sent_at', { ascending: false })
      .limit(8)));
  }
  const groups = await Promise.all(queries);
  const merged = mergeByKey(groups.flat(), (row) => rowKey(row, `${row.sent_at}:${row.subject}:${row.sender_email}`));
  return sortNewest(merged, 'sent_at')
    .filter((row) => !excludeIds.has(String(row.id || '')))
    .slice(0, 12)
    .map((row) => formatEmailInteractionLine({
      ...row,
      body: emailBodyText(row),
    }))
    .filter(Boolean);
}

function callMatchesPhone(row, digits) {
  if (!digits || digits.length < 7) return false;
  const needle = digits.slice(-7);
  const hay = `${digitsOnlyPhone(row?.source)} ${digitsOnlyPhone(row?.destination)}`;
  return hay.includes(needle);
}

async function loadCalls(lead) {
  const leadId = lead?.id ? String(lead.id) : '';
  const digits = phoneDigits(lead);
  const needle = whatsAppPhoneLookupNeedle(lead?.phone || lead?.mobile);
  const queries = [];
  if (leadId) {
    queries.push(safeSelect('calls by lead', () => supabase
      .from('call_logs')
      .select(CALL_SELECT)
      .eq('client_id', leadId)
      .order('cdate', { ascending: false })
      .limit(12)));
  }
  if (needle && needle.length >= 7) {
    queries.push(safeSelect('calls by phone', () => supabase
      .from('call_logs')
      .select(CALL_SELECT)
      .or(`source.ilike.%${needle}%,destination.ilike.%${needle}%`)
      .order('cdate', { ascending: false })
      .limit(12)));
  }
  const groups = await Promise.all(queries);
  const merged = mergeByKey(groups.flat(), (row) => rowKey(row, `${row.cdate}:${row.time}:${row.source}:${row.destination}`))
    .filter((row) => {
      if (leadId && String(row.client_id || '') === leadId) return true;
      if (row.client_id && leadId && String(row.client_id) !== leadId) return false;
      return callMatchesPhone(row, digits);
    });
  return sortNewest(merged, 'cdate')
    .slice(0, 8)
    .map(formatCallInteractionLine)
    .filter(Boolean);
}

function manualFromJson(item) {
  if (!item || typeof item !== 'object') return null;
  return {
    id: item.id,
    kind: item.kind,
    direction: item.direction,
    raw_date: item.raw_date || item.date,
    content: item.content,
    observation: item.observation,
  };
}

async function loadManuals(lead) {
  const leadId = lead?.id ? String(lead.id) : '';
  let jsonRows = asList(lead?.manual_interactions);
  if (!jsonRows.length && leadId) {
    jsonRows = await safeSelect('manual json', async () => {
      const { data, error } = await supabase
        .from('leads')
        .select('manual_interactions')
        .eq('id', leadId)
        .maybeSingle();
      if (error) return { data: [], error };
      return { data: asList(data?.manual_interactions), error: null };
    });
  }
  const fromJson = jsonRows.map(manualFromJson).filter(Boolean);
  const fromTable = leadId
    ? await safeSelect('manual table', () => supabase
      .from('lead_manual_interactions')
      .select(MANUAL_SELECT)
      .eq('lead_id', leadId)
      .order('raw_date', { ascending: false })
      .limit(20))
    : [];
  const merged = mergeByKey([...fromTable, ...fromJson], (row) => {
    const id = String(row.id || '').replace(/^manual_/, '');
    return id || `${row.raw_date}:${row.kind}:${row.content}`;
  });
  return sortNewest(merged, 'raw_date')
    .slice(0, 12)
    .map(formatManualInteractionLine)
    .filter(Boolean);
}

async function loadLeadInteractionsForIntake({
  lead = null,
  leadId = null,
  messages = [],
} = {}) {
  const id = lead?.id || leadId;
  if (!id) return emptyLeadInteractions();
  const contact = await loadLeadContactIfNeeded(lead, id);
  const excludeIds = excludeSet(asList(messages).map((row) => row?.id));
  const excludeWamids = excludeSet(asList(messages).map((row) => row?.whatsapp_message_id || row?.wamid));
  const [whatsapp, emails, calls, manuals] = await Promise.all([
    loadWhatsApp(contact, { excludeIds, excludeWamids }),
    loadEmails(contact, { excludeIds }),
    loadCalls(contact),
    loadManuals(contact),
  ]);
  return { whatsapp, emails, calls, manuals };
}

module.exports = {
  loadLeadInteractionsForIntake,
};
