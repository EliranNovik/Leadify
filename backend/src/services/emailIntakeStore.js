const supabase = require('../config/supabase');
const whatsappStore = require('./whatsappIntakeStore');
const { isTerminalLifecycle } = require('../lib/whatsappIntakeLifecycle');
const { OFFICE_EMAIL, normalizeEmail, emailBodyText, emailHasFullBody, isOfficeInboxEmail } = require('../lib/emailIntakeRelevance');
const {
  isAlwaysVisibleEmailLeadsSender,
  startOfTodayOfficeIso,
} = require('../lib/emailLeadsTestSenders');

function asJsonArray(value) {
  if (Array.isArray(value)) return value;
  if (typeof value === 'string') {
    try {
      const parsed = JSON.parse(value);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }
  return [];
}

async function attachEmailBodies(rows) {
  const ids = [...new Set((rows || []).map((row) => row?.id).filter((id) => id != null))];
  if (!ids.length) return rows || [];
  let bodyRows = [];
  const { data, error } = await supabase
    .from('email_bodies')
    .select('email_id, body_html')
    .in('email_id', ids);
  if (error && !/does not exist|schema cache/i.test(error.message || '')) throw error;
  bodyRows = data || [];
  const byId = new Map(
    bodyRows
      .filter((row) => row?.body_html)
      .map((row) => [String(row.email_id), String(row.body_html)]),
  );
  const missing = ids.filter((id) => !byId.has(String(id)));
  if (missing.length) {
    const { data, error } = await supabase
      .from('emails')
      .select('id, body_html, body_preview')
      .in('id', missing);
    if (error) throw error;
    for (const row of data || []) {
      if (row.body_html) byId.set(String(row.id), String(row.body_html));
    }
  }
  return (rows || []).map((row) => {
    const html = byId.get(String(row.id));
    if (!html) return row;
    return {
      ...row,
      body_html: html,
    };
  });
}

const DEFAULT_EMAIL_CONFIG = {
  id: 'default',
  enabled: false,
  mode: 'copilot',
  model: null,
  max_ai_replies: 20,
  debounce_ms: 4000,
  job_retry_limit: 5,
  job_lease_seconds: 60,
  lookback_hours: 6,
  opt_out_phrases: ['stop', 'unsubscribe', 'הסר', 'תפסיק'],
  test_mode_enabled: false,
  test_email: null,
  test_mode: 'copilot',
  office_mailbox_user_id: null,
};

async function loadConfig() {
  const shared = await whatsappStore.loadConfig();
  const { data, error } = await supabase
    .from('email_intake_config')
    .select('*')
    .eq('id', 'default')
    .maybeSingle();
  if (error) {
    if (!/does not exist|schema cache/i.test(error.message || '')) {
      console.warn('Email intake config unavailable:', error.message);
    }
    return {
      ...shared,
      ...DEFAULT_EMAIL_CONFIG,
      model: shared.model,
    };
  }
  return {
    ...shared,
    ...DEFAULT_EMAIL_CONFIG,
    ...(data || {}),
    system_prompt: shared.system_prompt,
    office_knowledge: shared.office_knowledge,
    conversation_rules: shared.conversation_rules,
    restricted_topics: shared.restricted_topics,
    escalation_rules: shared.escalation_rules,
    category_instructions: shared.category_instructions,
    completion_required_fields: shared.completion_required_fields,
    prompt_version: shared.prompt_version,
    config_version: shared.config_version,
    model: data?.model || shared.model,
  };
}

async function saveConfig(patch, userId) {
  const current = await loadConfig();
  const next = {
    id: 'default',
    enabled: patch.enabled !== undefined ? patch.enabled : current.enabled,
    mode: patch.mode !== undefined ? patch.mode : current.mode,
    model: patch.model !== undefined ? patch.model : current.model,
    max_ai_replies: patch.max_ai_replies !== undefined ? patch.max_ai_replies : current.max_ai_replies,
    debounce_ms: patch.debounce_ms !== undefined ? patch.debounce_ms : current.debounce_ms,
    job_retry_limit: patch.job_retry_limit !== undefined ? patch.job_retry_limit : current.job_retry_limit,
    job_lease_seconds: patch.job_lease_seconds !== undefined ? patch.job_lease_seconds : current.job_lease_seconds,
    lookback_hours: patch.lookback_hours !== undefined ? patch.lookback_hours : current.lookback_hours,
    opt_out_phrases: patch.opt_out_phrases !== undefined ? patch.opt_out_phrases : current.opt_out_phrases,
    test_mode_enabled: patch.test_mode_enabled !== undefined ? patch.test_mode_enabled : current.test_mode_enabled,
    test_email: patch.test_email !== undefined ? patch.test_email : current.test_email,
    test_mode: patch.test_mode !== undefined ? patch.test_mode : current.test_mode,
    office_mailbox_user_id: patch.office_mailbox_user_id !== undefined
      ? patch.office_mailbox_user_id
      : current.office_mailbox_user_id,
    updated_at: new Date().toISOString(),
    updated_by: userId || null,
  };
  const { data, error } = await supabase
    .from('email_intake_config')
    .upsert(next)
    .select('*')
    .single();
  if (error) throw error;
  return loadConfig();
}

async function getOrCreateConversation(senderEmail, dataset) {
  const sender = normalizeEmail(senderEmail);
  if (!sender) throw new Error('Sender email is invalid');
  const { data: existing, error } = await supabase
    .from('email_intake_conversations')
    .select('*')
    .eq('sender_email', sender)
    .eq('office_email', OFFICE_EMAIL)
    .eq('dataset', dataset)
    .maybeSingle();
  if (error) throw error;
  if (existing) return existing;
  const { data, error: insertError } = await supabase
    .from('email_intake_conversations')
    .insert({
      sender_email: sender,
      office_email: OFFICE_EMAIL,
      dataset,
    })
    .select('*')
    .single();
  if (insertError) {
    const { data: raced } = await supabase
      .from('email_intake_conversations')
      .select('*')
      .eq('sender_email', sender)
      .eq('office_email', OFFICE_EMAIL)
      .eq('dataset', dataset)
      .maybeSingle();
    if (raced) return raced;
    throw insertError;
  }
  return data;
}

async function getActiveSession(conversationId) {
  const { data, error } = await supabase
    .from('email_intake_sessions')
    .select('*')
    .eq('conversation_id', conversationId)
    .not('lifecycle', 'in', '(closed,opted_out,ineligible)')
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw error;
  return data;
}

async function getLatestSession(conversationId) {
  const { data, error } = await supabase
    .from('email_intake_sessions')
    .select('*')
    .eq('conversation_id', conversationId)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw error;
  return data;
}

async function createSession(conversation, extras = {}) {
  const { data, error } = await supabase
    .from('email_intake_sessions')
    .insert({
      conversation_id: conversation.id,
      dataset: conversation.dataset,
      lifecycle: 'opened',
      ...extras,
    })
    .select('*')
    .single();
  if (error) throw error;
  return data;
}

async function attachLeadToConversation(conversationId, lead) {
  if (!conversationId || !lead) return;
  const patch = { updated_at: new Date().toISOString() };
  if (lead.lead_id) patch.lead_id = lead.lead_id;
  if (lead.legacy_id) patch.legacy_id = lead.legacy_id;
  if (lead.contact_id) patch.contact_id = lead.contact_id;
  await supabase.from('email_intake_conversations').update(patch).eq('id', conversationId);
}

async function closeSession(sessionId, reason) {
  if (!sessionId) return null;
  return updateSession(sessionId, {
    lifecycle: 'closed',
    handover_reason: reason || 'closed',
  });
}

async function updateSession(sessionId, patch) {
  const { data, error } = await supabase
    .from('email_intake_sessions')
    .update({ ...patch, updated_at: new Date().toISOString() })
    .eq('id', sessionId)
    .select('*')
    .single();
  if (error) throw error;
  return data;
}

async function findJobByKey(idempotencyKey) {
  const { data, error } = await supabase
    .from('email_intake_jobs')
    .select('id, status')
    .eq('idempotency_key', idempotencyKey)
    .maybeSingle();
  if (error) throw error;
  return data;
}

async function enqueueJob({ conversationId, sessionId, dataset, idempotencyKey, payload, availableAt, retryLimit }) {
  const { data, error } = await supabase
    .from('email_intake_jobs')
    .insert({
      conversation_id: conversationId,
      session_id: sessionId,
      dataset,
      idempotency_key: idempotencyKey,
      payload: payload || {},
      available_at: availableAt || new Date().toISOString(),
      retry_limit: retryLimit || 5,
    })
    .select('*')
    .maybeSingle();
  if (error) {
    if (String(error.message || '').includes('duplicate') || error.code === '23505') {
      return null;
    }
    throw error;
  }
  return data;
}

async function claimNextJob(workerId, leaseSeconds) {
  const now = new Date();
  const leaseUntil = new Date(now.getTime() + leaseSeconds * 1000).toISOString();
  const { data: candidates, error } = await supabase
    .from('email_intake_jobs')
    .select('*')
    .in('status', ['queued', 'claimed'])
    .lte('available_at', now.toISOString())
    .order('available_at', { ascending: true })
    .limit(8);
  if (error) throw error;
  for (const job of candidates || []) {
    const leaseExpired = job.status === 'claimed' && job.lease_until && new Date(job.lease_until) <= now;
    if (job.status === 'claimed' && !leaseExpired) continue;
    const { data: claimed, error: claimError } = await supabase
      .from('email_intake_jobs')
      .update({
        status: 'claimed',
        claimed_by: workerId,
        lease_until: leaseUntil,
        attempt_count: Number(job.attempt_count || 0) + 1,
        updated_at: now.toISOString(),
      })
      .eq('id', job.id)
      .eq('status', job.status)
      .select('*')
      .maybeSingle();
    if (!claimError && claimed) return claimed;
  }
  return null;
}

async function finishJob(jobId, status, lastError) {
  await supabase
    .from('email_intake_jobs')
    .update({
      status,
      last_error: lastError || null,
      lease_until: null,
      updated_at: new Date().toISOString(),
    })
    .eq('id', jobId);
}

async function requeueJob(job, errorText) {
  const attempts = Number(job.attempt_count || 0);
  const retryLimit = Number(job.retry_limit || 5);
  if (attempts >= retryLimit) {
    await finishJob(job.id, 'failed', errorText);
    return 'failed';
  }
  const delayMs = Math.min(60000, 2000 * attempts);
  await supabase
    .from('email_intake_jobs')
    .update({
      status: 'queued',
      last_error: errorText,
      claimed_by: null,
      lease_until: null,
      available_at: new Date(Date.now() + delayMs).toISOString(),
      updated_at: new Date().toISOString(),
    })
    .eq('id', job.id);
  return 'queued';
}

async function invalidatePendingSuggestions(sessionId, reason) {
  await supabase
    .from('email_intake_suggestions')
    .update({
      status: 'invalidated',
      invalidation_reason: reason,
      updated_at: new Date().toISOString(),
    })
    .eq('session_id', sessionId)
    .eq('status', 'pending');
}

async function cancelOpenJobs(conversationId, reason) {
  await supabase
    .from('email_intake_jobs')
    .update({
      status: 'cancelled',
      last_error: reason,
      updated_at: new Date().toISOString(),
    })
    .eq('conversation_id', conversationId)
    .in('status', ['queued', 'claimed']);
}

async function writeAudit(row) {
  await supabase.from('email_intake_audit').insert(row);
}

function mapEmailRow(row) {
  const incoming = String(row.direction || '').toLowerCase() !== 'outgoing';
  return {
    id: String(row.id),
    message_id: row.message_id || null,
    direction: incoming ? 'in' : 'out',
    message: emailBodyText(row),
    bodyReady: emailHasFullBody(row) || emailBodyText(row).length >= 400,
    caption: row.subject || '',
    subject: row.subject || '',
    sent_at: row.sent_at,
    sender_name: incoming ? (row.sender_name || row.sender_email) : 'Intake Assistant',
    sender_email: row.sender_email,
    recipient_list: row.recipient_list,
    client_id: row.client_id || null,
    legacy_id: row.legacy_id || null,
    contact_id: row.contact_id || null,
    attachments: row.attachments || [],
  };
}

async function loadConversationMessages(senderEmail) {
  const sender = normalizeEmail(senderEmail);
  const testSender = isAlwaysVisibleEmailLeadsSender(sender);
  const since = testSender
    ? startOfTodayOfficeIso()
    : new Date(Date.now() - 30 * 24 * 3600 * 1000).toISOString();
  const days = testSender ? 1 : 30;

  const { data: incomingRaw, error: inError } = await supabase
    .from('emails')
    .select('id, message_id, sender_name, sender_email, recipient_list, subject, body_html, body_preview, sent_at, direction, client_id, legacy_id, contact_id, attachments')
    .eq('sender_email', sender)
    .eq('direction', 'incoming')
    .gte('sent_at', since)
    .order('sent_at', { ascending: false })
    .limit(80);
  if (inError) throw inError;
  const incoming = (incomingRaw || []).filter((row) => isOfficeInboxEmail(row) || testSender);

  let outgoing = [];
  const outgoingRes = await supabase.rpc('email_office_thread_outgoing_to_sender', {
    p_sender_email: sender,
    p_days: days,
    p_limit: 80,
  });
  if (!outgoingRes.error) {
    outgoing = asJsonArray(outgoingRes.data);
  } else {
    const { data: outgoingRaw, error: outError } = await supabase
      .from('emails')
      .select('id, message_id, sender_name, sender_email, recipient_list, subject, body_html, body_preview, sent_at, direction, client_id, legacy_id, contact_id, attachments')
      .eq('direction', 'outgoing')
      .gte('sent_at', since)
      .order('sent_at', { ascending: false })
      .limit(200);
    if (outError) throw outError;
    outgoing = (outgoingRaw || []).filter((row) => String(row.recipient_list || '').toLowerCase().includes(sender));
  }

  const byId = new Map();
  for (const row of [...incoming, ...outgoing]) {
    if (testSender && new Date(row.sent_at).getTime() < new Date(since).getTime()) continue;
    byId.set(String(row.id), row);
  }
  const withBodies = await attachEmailBodies([...byId.values()]);
  const seen = new Set();
  return withBodies
    .sort((a, b) => new Date(a.sent_at).getTime() - new Date(b.sent_at).getTime())
    .filter((row) => {
      const direction = String(row.direction || '').toLowerCase() === 'outgoing' ? 'out' : 'in';
      const key = [
        direction,
        row.sent_at || '',
        String(row.sender_email || '').toLowerCase(),
        String(row.body_preview || row.subject || '').replace(/\s+/g, ' ').trim().slice(0, 180),
      ].join('|');
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .slice(-120)
    .map(mapEmailRow);
}

async function loadRecentOfficeInbound(lookbackHours = 6) {
  const since = new Date(Date.now() - Math.max(1, Number(lookbackHours) || 6) * 3600 * 1000).toISOString();
  const { data, error } = await supabase
    .from('emails')
    .select('id, message_id, sender_name, sender_email, recipient_list, subject, body_html, body_preview, sent_at, direction, client_id, legacy_id, contact_id')
    .eq('direction', 'incoming')
    .gte('sent_at', since)
    .order('sent_at', { ascending: false })
    .limit(400);
  if (error) throw error;
  const officeRows = (data || [])
    .filter((row) => isOfficeInboxEmail(row))
    .sort((a, b) => new Date(a.sent_at).getTime() - new Date(b.sent_at).getTime())
    .slice(0, 80);
  return attachEmailBodies(officeRows);
}

async function resolveOfficeMailboxUserId(config) {
  const envId = String(process.env.OFFICE_MAILBOX_USER_ID || '').trim();
  if (envId) return envId;
  if (config?.office_mailbox_user_id) return config.office_mailbox_user_id;
  const { data, error } = await supabase
    .from('mailbox_tokens')
    .select('user_id, mailbox_address, status')
    .ilike('mailbox_address', OFFICE_EMAIL)
    .eq('status', 'connected')
    .limit(1)
    .maybeSingle();
  if (error) throw error;
  if (data?.user_id) return data.user_id;

  const delegateEmail = String(process.env.OFFICE_MAILBOX_DELEGATE_EMAIL || 'eliran@lawoffice.org.il')
    .trim()
    .toLowerCase();
  const { data: delegate, error: delegateError } = await supabase
    .from('mailbox_tokens')
    .select('user_id, mailbox_address, status')
    .ilike('mailbox_address', delegateEmail)
    .eq('status', 'connected')
    .limit(1)
    .maybeSingle();
  if (delegateError) throw delegateError;
  return delegate?.user_id || null;
}

async function acquireSendLock(conversationId, owner, seconds = 30) {
  const now = new Date();
  const until = new Date(now.getTime() + seconds * 1000).toISOString();
  const { data: current } = await supabase
    .from('email_intake_conversations')
    .select('id, send_lock_owner, send_lock_until')
    .eq('id', conversationId)
    .maybeSingle();
  if (current?.send_lock_until && new Date(current.send_lock_until) > now && current.send_lock_owner !== owner) {
    return false;
  }
  const { data, error } = await supabase
    .from('email_intake_conversations')
    .update({ send_lock_owner: owner, send_lock_until: until, updated_at: now.toISOString() })
    .eq('id', conversationId)
    .select('id')
    .maybeSingle();
  return !error && Boolean(data);
}

async function releaseSendLock(conversationId, owner) {
  await supabase
    .from('email_intake_conversations')
    .update({ send_lock_owner: null, send_lock_until: null, updated_at: new Date().toISOString() })
    .eq('id', conversationId)
    .eq('send_lock_owner', owner);
}

module.exports = {
  loadConfig,
  saveConfig,
  getOrCreateConversation,
  getActiveSession,
  getLatestSession,
  createSession,
  closeSession,
  attachLeadToConversation,
  updateSession,
  findJobByKey,
  enqueueJob,
  claimNextJob,
  finishJob,
  requeueJob,
  invalidatePendingSuggestions,
  cancelOpenJobs,
  writeAudit,
  loadConversationMessages,
  loadRecentOfficeInbound,
  resolveOfficeMailboxUserId,
  acquireSendLock,
  releaseSendLock,
  loadActiveCategories: whatsappStore.loadActiveCategories,
  loadCategoryConfig: whatsappStore.loadCategoryConfig,
  isTerminalLifecycle,
};
