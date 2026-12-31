const crypto = require('crypto');
const axios = require('axios');
const supabase = require('../config/supabase');
const { canonicalWhatsAppPhone, collectWhatsAppPhoneVariants, toWhatsAppApiLanguageCode } = require('../lib/whatsappPhone');
const store = require('./whatsappIntakeStore');
const { canSendAutomatedReply } = require('../lib/whatsappIntakeLifecycle');
const { automationModeForPhone } = require('../lib/whatsappIntakeTestMode');
const { conversationAlreadyIntroduced, conversationAlreadyMentionedLegalReview, conversationAlreadyMentionedMeetingCost, formatIntakeWhatsAppReply, intakeQuestionState, normalizeWhatsAppMarkup } = require('../lib/whatsappIntakeFormat');
const { selectCurrentIntakeMessages } = require('../lib/whatsappIntakeHistory');
const { TYPING_GRAPH_VERSION, typingIndicatorPayload } = require('../lib/whatsappIntakeTyping');
const { resolveIntakeCrmLink } = require('../lib/whatsappIntakeCrmLink');
const { isAuthorizedTestPhone } = require('../lib/whatsappIntakeTestMode');
const { intakeOwnsLinkedLead } = require('../lib/whatsappIntakeEligibility');
const { webhookSessionOwnsCase } = require('../lib/whatsappWebhookLeadIntake');

const WHATSAPP_API_URL = 'https://graph.facebook.com/v19.0';
const WHATSAPP_TYPING_API_URL = `https://graph.facebook.com/${TYPING_GRAPH_VERSION}`;

function replyHash(text) {
  return crypto.createHash('sha256').update(String(text || '')).digest('hex');
}

function rpcMissing(error) {
  const msg = String(error?.message || '').toLowerCase();
  return msg.includes('could not find the function') || msg.includes('schema cache');
}

async function persistIntakeWhatsAppMessage(row) {
  const payload = { p_row: row };
  let rpcData = null;
  let rpcError = null;
  ({ data: rpcData, error: rpcError } = await supabase.rpc('insert_whatsapp_message', payload));
  if (rpcError && rpcMissing(rpcError)) {
    ({ data: rpcData, error: rpcError } = await supabase.rpc('insert_whatsapp_outgoing', payload));
  }
  if (!rpcError && rpcData) return { ok: true };
  if (rpcError && !rpcMissing(rpcError)) {
    console.warn('WhatsApp intake persist RPC failed, falling back to table insert:', rpcError.message);
  }
  const { error } = await supabase.from('whatsapp_messages').insert(row);
  if (error) {
    console.error('WhatsApp intake message was sent but not saved to CRM:', error.message || error);
    return { ok: false, error: error.message || String(error) };
  }
  return { ok: true };
}

function intakeOutboundMessageRow({
  session,
  conversation,
  phone,
  message,
  whatsappMessageId,
  phoneNumberId,
  messageType = 'text',
  templateId = null,
}) {
  const ownedLeadId = session?.intake_created_lead_id || null;
  return {
    lead_id: ownedLeadId || conversation.lead_id || null,
    legacy_id: ownedLeadId ? null : (conversation.legacy_id || null),
    contact_id: ownedLeadId ? null : (conversation.contact_id || null),
    phone_number: phone,
    sender_name: 'Intake Assistant',
    direction: 'out',
    message,
    template_id: templateId,
    sent_at: new Date().toISOString(),
    whatsapp_message_id: whatsappMessageId,
    whatsapp_status: whatsappMessageId ? 'sent' : 'pending',
    // DB check whatsapp_messages_message_type_check does not allow 'template'.
    message_type: messageType === 'template' ? 'text' : (messageType || 'text'),
    whatsapp_timestamp: new Date().toISOString(),
    business_phone_number_id: phoneNumberId,
  };
}

async function companyLineWindowOpen(phone) {
  const variants = collectWhatsAppPhoneVariants([phone]);
  const phoneNumberId = process.env.PHONE_NUMBER_ID;
  if (!variants.length || !phoneNumberId) return false;
  const since = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  const { data, error } = await supabase
    .from('whatsapp_messages')
    .select('id')
    .eq('direction', 'in')
    .gte('sent_at', since)
    .in('phone_number', variants)
    .or(`business_phone_number_id.is.null,business_phone_number_id.eq.${phoneNumberId}`)
    .limit(1);
  if (error) return false;
  return Array.isArray(data) && data.length > 0;
}

async function authorizeAutomatedSend({
  config,
  conversation,
  session,
  phone,
  generation,
  reply,
  sendKind,
  requireOpenWindow = true,
  allowSendInCopilot = false,
}) {
  const mode = automationModeForPhone(phone, config);
  if (mode === 'disabled') return { ok: false, error: 'Worker disabled' };
  if (sendKind === 'autopilot' && mode !== 'autopilot' && !(allowSendInCopilot && mode === 'copilot')) {
    return { ok: false, error: 'Autopilot is not enabled for this conversation' };
  }
  if (!session || !canSendAutomatedReply(session.lifecycle)) {
    return { ok: false, error: 'Lifecycle does not allow an automated reply' };
  }
  if (!isAuthorizedTestPhone(phone, config)) {
    const crmLink = await resolveIntakeCrmLink(phone);
    const ownsLead = intakeOwnsLinkedLead(session, crmLink.leadId)
      || webhookSessionOwnsCase(session, crmLink);
    if (crmLink.linked && !ownsLead) {
      return { ok: false, error: 'Existing CRM case' };
    }
  }
  if (Number(session.generation) !== Number(generation)) {
    return { ok: false, error: 'Suggestion is stale' };
  }
  if (Number(session.ai_reply_count || 0) >= Number(config.max_ai_replies || 20)) {
    return { ok: false, error: 'Reply limit reached' };
  }
  if (requireOpenWindow && !(await companyLineWindowOpen(phone))) {
    return { ok: false, error: 'WhatsApp 24-hour window is closed' };
  }
  const hash = replyHash(reply);
  const { data: existing } = await supabase
    .from('whatsapp_intake_send_attempts')
    .select('id, delivery_state')
    .eq('conversation_id', conversation.id)
    .eq('reply_hash', hash)
    .in('delivery_state', ['pending', 'sent', 'uncertain'])
    .limit(1);
  if (existing && existing.length) {
    return { ok: false, error: 'Duplicate send blocked', duplicate: true };
  }
  return { ok: true, hash };
}

async function showIntakeTyping(messageId) {
  const payload = typingIndicatorPayload(messageId);
  const phoneNumberId = process.env.PHONE_NUMBER_ID;
  const token = process.env.WHATSAPP_ACCESS_TOKEN;
  if (!payload || !phoneNumberId || !token) return { ok: false };
  try {
    const response = await axios.post(
      `${WHATSAPP_TYPING_API_URL}/${phoneNumberId}/messages`,
      payload,
      { headers: { Authorization: `Bearer ${token}` }, timeout: 8000 },
    );
    return { ok: response.data?.success === true };
  } catch {
    return { ok: false };
  }
}

async function sendIntakeText({
  conversation,
  session,
  suggestion,
  phone,
  reply,
  sendKind,
  config,
  preserveReply = false,
  requireOpenWindow = true,
  allowSendInCopilot = false,
}) {
  const priorMessages = await store.loadConversationMessages(phone);
  const currentMessages = selectCurrentIntakeMessages(priorMessages, session);
  const questionState = intakeQuestionState(currentMessages, session);
  reply = preserveReply
    ? normalizeWhatsAppMarkup(reply)
    : formatIntakeWhatsAppReply(reply, {
      alreadyIntroduced: conversationAlreadyIntroduced(currentMessages, session),
      alreadyMentionedLegalReview: conversationAlreadyMentionedLegalReview(currentMessages),
      alreadyMentionedMeetingCost: conversationAlreadyMentionedMeetingCost(currentMessages),
      phase: questionState.phase,
      remainingQuestions: questionState.remainingQuestions,
      language: questionState.language,
    });
  const owner = `intake-${sendKind}-${session.id}`;
  const locked = await store.acquireSendLock(conversation.id, owner, 25);
  if (!locked) {
    return { ok: false, error: 'Conversation send lock is held' };
  }

  const localKey = `${conversation.id}:${session.generation}:${replyHash(reply)}:${sendKind}`;
  try {
    const authz = await authorizeAutomatedSend({
      config,
      conversation,
      session,
      phone,
      generation: session.generation,
      reply,
      sendKind,
      requireOpenWindow,
      allowSendInCopilot,
    });
    if (!authz.ok) return authz;

    const { data: attempt, error: attemptError } = await supabase
      .from('whatsapp_intake_send_attempts')
      .insert({
        conversation_id: conversation.id,
        session_id: session.id,
        suggestion_id: suggestion?.id || null,
        dataset: conversation.dataset,
        send_kind: sendKind,
        local_idempotency_key: localKey,
        reply_hash: authz.hash,
        delivery_state: 'pending',
      })
      .select('*')
      .single();
    if (attemptError) {
      return { ok: false, error: 'Send attempt already recorded' };
    }

    const phoneNumberId = process.env.PHONE_NUMBER_ID;
    const token = process.env.WHATSAPP_ACCESS_TOKEN;
    const sendTo = canonicalWhatsAppPhone(phone);
    let deliveryState = 'failed';
    let whatsappMessageId = null;
    let errorText = null;

    try {
      if (!phoneNumberId || !token) {
        throw new Error('WhatsApp credentials are not configured');
      }
      const response = await axios.post(
        `${WHATSAPP_API_URL}/${phoneNumberId}/messages`,
        {
          messaging_product: 'whatsapp',
          to: sendTo,
          type: 'text',
          text: { body: reply },
        },
        { headers: { Authorization: `Bearer ${token}` }, timeout: 20000 },
      );
      whatsappMessageId = response.data?.messages?.[0]?.id || null;
      deliveryState = whatsappMessageId ? 'sent' : 'uncertain';
    } catch (error) {
      const status = error.response?.status;
      deliveryState = status && status >= 400 && status < 500 ? 'failed' : 'uncertain';
      errorText = error.response?.data?.error?.message || error.message;
    }

    await supabase
      .from('whatsapp_intake_send_attempts')
      .update({
        delivery_state: deliveryState,
        whatsapp_message_id: whatsappMessageId,
        error_text: errorText,
        updated_at: new Date().toISOString(),
      })
      .eq('id', attempt.id);

    if (deliveryState === 'sent') {
      await persistIntakeWhatsAppMessage(intakeOutboundMessageRow({
        session,
        conversation,
        phone: sendTo,
        message: reply,
        whatsappMessageId,
        phoneNumberId,
      }));
      await store.updateSession(session.id, {
        ai_reply_count: Number(session.ai_reply_count || 0) + 1,
      });
    }

    return { ok: deliveryState === 'sent', deliveryState, whatsappMessageId, error: errorText };
  } finally {
    await store.releaseSendLock(conversation.id, owner);
  }
}

async function loadActiveTemplate(templateId) {
  const id = Number(templateId);
  if (!Number.isFinite(id) || id <= 0) return { error: 'Template is required' };
  const { data, error } = await supabase
    .from('whatsapp_templates_v2')
    .select('id, name, language, content, params, active')
    .eq('id', id)
    .maybeSingle();
  if (error) return { error: error.message };
  if (!data) return { error: 'WhatsApp template was not found' };
  if (data.active === false) return { error: 'WhatsApp template is not active' };
  if (!data.name) return { error: 'WhatsApp template has no name' };
  return { template: data };
}

async function loadActiveTemplates(templateIds) {
  const ids = [...new Set((templateIds || []).map(Number).filter((id) => Number.isFinite(id) && id > 0))];
  if (!ids.length) return [];
  const { data, error } = await supabase
    .from('whatsapp_templates_v2')
    .select('id, name, language, content, params, active')
    .in('id', ids);
  if (error) throw error;
  return (data || []).filter((row) => row.active !== false && row.name);
}

async function loadTemplateFamily(templateIds) {
  const loaded = await loadActiveTemplates(templateIds);
  const names = [...new Set(loaded.map((row) => String(row.name || '').trim()).filter(Boolean))];
  if (!names.length) return loaded;
  const { data, error } = await supabase
    .from('whatsapp_templates_v2')
    .select('id, name, language, content, params, active')
    .in('name', names);
  if (error) return loaded;
  const byId = new Map();
  for (const row of [...loaded, ...(data || [])]) {
    if (!row || row.active === false || !row.name) continue;
    byId.set(Number(row.id), row);
  }
  return [...byId.values()];
}

function templateBodyParameters(template, session) {
  const count = Number(template?.params) || 0;
  if (count <= 0) return [];
  const clientName = String(session?.client_name || '').trim() || 'Client';
  return Array.from({ length: count }, (_, index) => ({
    type: 'text',
    text: index === 0 ? clientName : 'N/A',
  }));
}

async function sendIntakeTemplate({
  conversation,
  session,
  suggestion,
  phone,
  templateId,
  sendKind,
  config,
  allowSendInCopilot = false,
  markPartnerReferral = true,
}) {
  const loaded = await loadActiveTemplate(templateId);
  if (loaded.error) return { ok: false, error: loaded.error };
  const template = loaded.template;
  const preview = String(template.content || template.name || 'Partner referral').trim();
  const owner = `intake-${sendKind}-${session.id}`;
  const locked = await store.acquireSendLock(conversation.id, owner, 25);
  if (!locked) {
    return { ok: false, error: 'Conversation send lock is held' };
  }

  const localKey = `${conversation.id}:${session.generation}:template:${template.id}:${sendKind}`;
  try {
    const authz = await authorizeAutomatedSend({
      config,
      conversation,
      session,
      phone,
      generation: session.generation,
      reply: preview,
      sendKind,
      requireOpenWindow: false,
      allowSendInCopilot,
    });
    if (!authz.ok) return authz;

    const { data: attempt, error: attemptError } = await supabase
      .from('whatsapp_intake_send_attempts')
      .insert({
        conversation_id: conversation.id,
        session_id: session.id,
        suggestion_id: suggestion?.id || null,
        dataset: conversation.dataset,
        send_kind: sendKind,
        local_idempotency_key: localKey,
        reply_hash: authz.hash,
        delivery_state: 'pending',
      })
      .select('*')
      .single();
    if (attemptError) {
      return { ok: false, error: 'Send attempt already recorded' };
    }

    const phoneNumberId = process.env.PHONE_NUMBER_ID;
    const token = process.env.WHATSAPP_ACCESS_TOKEN;
    const sendTo = canonicalWhatsAppPhone(phone);
    let deliveryState = 'failed';
    let whatsappMessageId = null;
    let errorText = null;
    const parameters = templateBodyParameters(template, session);

    try {
      if (!phoneNumberId || !token) {
        throw new Error('WhatsApp credentials are not configured');
      }
      const payload = {
        messaging_product: 'whatsapp',
        to: sendTo,
        type: 'template',
        template: {
          name: template.name,
          language: { code: toWhatsAppApiLanguageCode(template.language) },
        },
      };
      if (parameters.length) {
        payload.template.components = [{ type: 'body', parameters }];
      }
      const response = await axios.post(
        `${WHATSAPP_API_URL}/${phoneNumberId}/messages`,
        payload,
        { headers: { Authorization: `Bearer ${token}` }, timeout: 20000 },
      );
      whatsappMessageId = response.data?.messages?.[0]?.id || null;
      deliveryState = whatsappMessageId ? 'sent' : 'uncertain';
    } catch (error) {
      const status = error.response?.status;
      deliveryState = status && status >= 400 && status < 500 ? 'failed' : 'uncertain';
      errorText = error.response?.data?.error?.message || error.message;
    }

    await supabase
      .from('whatsapp_intake_send_attempts')
      .update({
        delivery_state: deliveryState,
        whatsapp_message_id: whatsappMessageId,
        error_text: errorText,
        updated_at: new Date().toISOString(),
      })
      .eq('id', attempt.id);

    if (deliveryState === 'sent') {
      await persistIntakeWhatsAppMessage(intakeOutboundMessageRow({
        session,
        conversation,
        phone: sendTo,
        message: preview,
        whatsappMessageId,
        phoneNumberId,
        templateId: Number(template.id) || null,
      }));
      const sessionPatch = {
        ai_reply_count: Number(session.ai_reply_count || 0) + 1,
      };
      if (markPartnerReferral) {
        sessionPatch.partner_referral_sent_at = new Date().toISOString();
        sessionPatch.partner_referral_template_id = template.id;
        sessionPatch.lifecycle = 'ready_for_review';
        sessionPatch.requires_human = true;
        sessionPatch.handover_reason = 'partner_referral';
      }
      await store.updateSession(session.id, sessionPatch);
    }

    return { ok: deliveryState === 'sent', deliveryState, whatsappMessageId, error: errorText, preview };
  } finally {
    await store.releaseSendLock(conversation.id, owner);
  }
}

module.exports = {
  replyHash,
  companyLineWindowOpen,
  authorizeAutomatedSend,
  sendIntakeText,
  sendIntakeTemplate,
  showIntakeTyping,
  loadActiveTemplate,
  loadActiveTemplates,
  loadTemplateFamily,
};
