const supabase = require('../config/supabase');
const { DEFAULT_CONFIG, DEFAULT_SYSTEM_PROMPT } = require('../lib/whatsappIntakeDefaults');
const { canonicalWhatsAppPhone, collectWhatsAppPhoneVariants } = require('../lib/whatsappPhone');
const { isTerminalLifecycle } = require('../lib/whatsappIntakeLifecycle');
const { COMPANY_LINE_ID } = require('../lib/whatsappIntakeDefaults');
const { extractParenthesizedSourceCode } = require('../lib/whatsappInboundSourceCode');
const { formatIntakeSourceNotes } = require('../lib/whatsappIntakeSourceNotes');

async function loadConfig() {
  const { data, error } = await supabase
    .from('whatsapp_intake_config')
    .select('*')
    .eq('id', 'default')
    .maybeSingle();
  if (error) {
    if (!/does not exist|schema cache/i.test(error.message || '')) {
      console.warn('WhatsApp intake config unavailable:', error.message);
    }
    return { ...DEFAULT_CONFIG };
  }
  if (!data) return { ...DEFAULT_CONFIG };
  return {
    ...DEFAULT_CONFIG,
    ...data,
    system_prompt: data.system_prompt || DEFAULT_SYSTEM_PROMPT,
  };
}

async function saveConfig(patch, userId) {
  const current = await loadConfig();
  const next = {
    ...current,
    ...patch,
    id: 'default',
    config_version: Number(current.config_version || 1) + 1,
    updated_at: new Date().toISOString(),
    updated_by: userId || null,
  };
  let { data, error } = await supabase
    .from('whatsapp_intake_config')
    .upsert(next)
    .select('*')
    .single();
  if (error && /outreach_template_ids|schema cache|column/i.test(error.message || '')) {
    const { outreach_template_ids: _ignoredIds, ...withoutOutreachTemplateIds } = next;
    ({ data, error } = await supabase
      .from('whatsapp_intake_config')
      .upsert(withoutOutreachTemplateIds)
      .select('*')
      .single());
  }
  if (error && /outreach_template_id|schema cache|column/i.test(error.message || '')) {
    const {
      outreach_template_id: _ignored,
      outreach_template_ids: _ignoredIds,
      ...withoutOutreachTemplate
    } = next;
    ({ data, error } = await supabase
      .from('whatsapp_intake_config')
      .upsert(withoutOutreachTemplate)
      .select('*')
      .single());
  }
  if (error) throw error;
  return data;
}

async function getOrCreateConversation(phone, dataset) {
  const canonical = canonicalWhatsAppPhone(phone);
  if (!canonical) throw new Error('Phone number is invalid');
  const { data: existing, error } = await supabase
    .from('whatsapp_intake_conversations')
    .select('*')
    .eq('canonical_phone', canonical)
    .eq('company_line_id', COMPANY_LINE_ID)
    .eq('dataset', dataset)
    .maybeSingle();
  if (error) throw error;
  if (existing) return existing;
  const { data, error: insertError } = await supabase
    .from('whatsapp_intake_conversations')
    .insert({
      canonical_phone: canonical,
      company_line_id: COMPANY_LINE_ID,
      dataset,
    })
    .select('*')
    .single();
  if (insertError) {
    const { data: raced } = await supabase
      .from('whatsapp_intake_conversations')
      .select('*')
      .eq('canonical_phone', canonical)
      .eq('company_line_id', COMPANY_LINE_ID)
      .eq('dataset', dataset)
      .maybeSingle();
    if (raced) return raced;
    throw insertError;
  }
  return data;
}

async function getActiveSession(conversationId) {
  const { data, error } = await supabase
    .from('whatsapp_intake_sessions')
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
    .from('whatsapp_intake_sessions')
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
    .from('whatsapp_intake_sessions')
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

async function closeSession(sessionId, reason) {
  if (!sessionId) return null;
  return updateSession(sessionId, {
    lifecycle: 'closed',
    handover_reason: reason || 'closed',
  });
}

async function updateSession(sessionId, patch) {
  const { data, error } = await supabase
    .from('whatsapp_intake_sessions')
    .update({ ...patch, updated_at: new Date().toISOString() })
    .eq('id', sessionId)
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
  await supabase.from('whatsapp_intake_conversations').update(patch).eq('id', conversationId);
}

async function findJobByKey(idempotencyKey) {
  const { data, error } = await supabase
    .from('whatsapp_intake_jobs')
    .select('id, status')
    .eq('idempotency_key', idempotencyKey)
    .maybeSingle();
  if (error) throw error;
  return data;
}

async function enqueueJob({ conversationId, sessionId, dataset, idempotencyKey, payload, availableAt, retryLimit }) {
  const { data, error } = await supabase
    .from('whatsapp_intake_jobs')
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
    .from('whatsapp_intake_jobs')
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
      .from('whatsapp_intake_jobs')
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
    .from('whatsapp_intake_jobs')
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
    .from('whatsapp_intake_jobs')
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
    .from('whatsapp_intake_suggestions')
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
    .from('whatsapp_intake_jobs')
    .update({
      status: 'cancelled',
      last_error: reason,
      updated_at: new Date().toISOString(),
    })
    .eq('conversation_id', conversationId)
    .in('status', ['queued', 'claimed']);
}

async function writeAudit(row) {
  await supabase.from('whatsapp_intake_audit').insert(row);
}

async function loadConversationMessages(phone) {
  const variants = collectWhatsAppPhoneVariants([phone]);
  const { data, error } = await supabase
    .from('whatsapp_messages')
    .select('id, whatsapp_message_id, direction, message, caption, sent_at, phone_number, sender_name, business_phone_number_id, lead_id, legacy_id, contact_id, is_read, profile_picture_url, message_type, template_id, media_url, media_id, media_filename, media_mime_type, media_size, voice_note, transcript')
    .in('phone_number', variants.length ? variants : [canonicalWhatsAppPhone(phone)])
    .order('sent_at', { ascending: false })
    .limit(400);
  if (error) throw error;
  return (data || [])
    .filter((row) => {
      const line = String(row.business_phone_number_id || '').trim();
      return !line || line === COMPANY_LINE_ID || line === '601524413037232';
    })
    .reverse()
    .slice(-200);
}

async function loadActiveCategories() {
  const { data, error } = await supabase
    .from('misc_category')
    .select('id, name, parent_id, active, misc_maincategory!parent_id ( id, name, active )')
    .order('name');
  if (error) throw error;
  return (data || []).filter((row) => row.active !== false);
}

async function loadCategoryConfig() {
  const { data, error } = await supabase.from('whatsapp_intake_category_config').select('*');
  if (error) throw error;
  return data || [];
}

async function loadSourceConfig() {
  const { data, error } = await supabase.from('whatsapp_intake_source_config').select('*');
  if (error) {
    if (!/does not exist|schema cache/i.test(error.message || '')) {
      console.warn('WhatsApp intake source config unavailable:', error.message);
    }
    return [];
  }
  return data || [];
}

async function loadActiveLeadSources() {
  const { data, error } = await supabase
    .from('misc_leadsource')
    .select('id, name, code, active')
    .eq('active', true)
    .order('name');
  if (error) throw error;
  return (data || []).filter((row) => String(row.name || '').trim());
}

function inboundSourceText(messages) {
  const inbound = [...(messages || [])].reverse().find((row) => String(row?.direction || '') === 'in');
  if (!inbound) return '';
  return [inbound.transcript, inbound.message, inbound.caption, inbound.text].filter(Boolean).join('\n');
}

async function resolveSourceIdFromLead(leadId) {
  if (!leadId) return null;
  const { data, error } = await supabase
    .from('leads')
    .select('source_id')
    .eq('id', leadId)
    .maybeSingle();
  if (error || data?.source_id == null) return null;
  const id = Number(data.source_id);
  return Number.isFinite(id) && id > 0 ? id : null;
}

async function resolveSourceIdFromCode(messages) {
  const code = extractParenthesizedSourceCode(inboundSourceText(messages));
  if (code == null) return null;
  const { data, error } = await supabase
    .from('misc_leadsource')
    .select('id')
    .eq('code', code)
    .maybeSingle();
  if (error || data?.id == null) return null;
  const id = Number(data.id);
  return Number.isFinite(id) && id > 0 ? id : null;
}

async function resolveIntakeSourceNotes({ session, messages, leadId } = {}) {
  const configs = await loadSourceConfig();
  if (!configs.length) return null;
  let sourceId = Number(session?.source_id);
  if (!Number.isFinite(sourceId) || sourceId <= 0) {
    sourceId = await resolveSourceIdFromLead(leadId || session?.intake_created_lead_id);
  }
  if (!Number.isFinite(sourceId) || sourceId <= 0) {
    sourceId = await resolveSourceIdFromCode(messages);
  }
  if (!Number.isFinite(sourceId) || sourceId <= 0) return null;
  const row = configs.find((item) => Number(item.source_id) === sourceId);
  if (!row) return null;
  let sourceName = null;
  try {
    const { data } = await supabase
      .from('misc_leadsource')
      .select('name')
      .eq('id', sourceId)
      .maybeSingle();
    sourceName = data?.name || null;
  } catch {
    sourceName = null;
  }
  return formatIntakeSourceNotes({
    ...row,
    source_name: sourceName,
  });
}

async function acquireSendLock(conversationId, owner, seconds = 20) {
  const now = new Date();
  const until = new Date(now.getTime() + seconds * 1000).toISOString();
  const { data: current } = await supabase
    .from('whatsapp_intake_conversations')
    .select('id, send_lock_owner, send_lock_until')
    .eq('id', conversationId)
    .maybeSingle();
  if (current?.send_lock_until && new Date(current.send_lock_until) > now && current.send_lock_owner !== owner) {
    return false;
  }
  const { data, error } = await supabase
    .from('whatsapp_intake_conversations')
    .update({ send_lock_owner: owner, send_lock_until: until, updated_at: now.toISOString() })
    .eq('id', conversationId)
    .select('id')
    .maybeSingle();
  return !error && Boolean(data);
}

async function releaseSendLock(conversationId, owner) {
  await supabase
    .from('whatsapp_intake_conversations')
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
  updateSession,
  attachLeadToConversation,
  findJobByKey,
  enqueueJob,
  claimNextJob,
  finishJob,
  requeueJob,
  invalidatePendingSuggestions,
  cancelOpenJobs,
  writeAudit,
  loadConversationMessages,
  loadActiveCategories,
  loadCategoryConfig,
  loadSourceConfig,
  loadActiveLeadSources,
  resolveIntakeSourceNotes,
  acquireSendLock,
  releaseSendLock,
  isTerminalLifecycle,
};
