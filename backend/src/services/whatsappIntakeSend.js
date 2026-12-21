const crypto = require('crypto');
const axios = require('axios');
const supabase = require('../config/supabase');
const { canonicalWhatsAppPhone, collectWhatsAppPhoneVariants } = require('../lib/whatsappPhone');
const store = require('./whatsappIntakeStore');
const { canSendAutomatedReply } = require('../lib/whatsappIntakeLifecycle');
const { automationModeForPhone } = require('../lib/whatsappIntakeTestMode');
const { conversationAlreadyIntroduced, conversationAlreadyMentionedLegalReview, formatIntakeWhatsAppReply, intakeQuestionState } = require('../lib/whatsappIntakeFormat');
const { selectCurrentIntakeMessages } = require('../lib/whatsappIntakeHistory');

const WHATSAPP_API_URL = 'https://graph.facebook.com/v19.0';

function replyHash(text) {
  return crypto.createHash('sha256').update(String(text || '')).digest('hex');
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

async function authorizeAutomatedSend({ config, conversation, session, phone, generation, reply, sendKind }) {
  const mode = automationModeForPhone(phone, config);
  if (mode === 'disabled') return { ok: false, error: 'Worker disabled' };
  if (sendKind === 'autopilot' && mode !== 'autopilot') {
    return { ok: false, error: 'Autopilot is not enabled for this conversation' };
  }
  if (!session || !canSendAutomatedReply(session.lifecycle)) {
    return { ok: false, error: 'Lifecycle does not allow an automated reply' };
  }
  if (Number(session.generation) !== Number(generation)) {
    return { ok: false, error: 'Suggestion is stale' };
  }
  if (Number(session.ai_reply_count || 0) >= Number(config.max_ai_replies || 20)) {
    return { ok: false, error: 'Reply limit reached' };
  }
  if (!(await companyLineWindowOpen(phone))) {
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

async function sendIntakeText({ conversation, session, suggestion, phone, reply, sendKind, config }) {
  const priorMessages = await store.loadConversationMessages(phone);
  const currentMessages = selectCurrentIntakeMessages(priorMessages, session);
  const questionState = intakeQuestionState(currentMessages, session);
  reply = formatIntakeWhatsAppReply(reply, {
    alreadyIntroduced: conversationAlreadyIntroduced(priorMessages),
    alreadyMentionedLegalReview: conversationAlreadyMentionedLegalReview(priorMessages),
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
      await supabase.from('whatsapp_messages').insert({
        lead_id: conversation.dataset === 'test' ? null : conversation.lead_id || null,
        legacy_id: conversation.dataset === 'test' ? null : conversation.legacy_id || null,
        contact_id: conversation.dataset === 'test' ? null : conversation.contact_id || null,
        phone_number: sendTo,
        sender_name: 'Intake Assistant',
        direction: 'out',
        message: reply,
        sent_at: new Date().toISOString(),
        whatsapp_message_id: whatsappMessageId,
        whatsapp_status: 'pending',
        message_type: 'text',
        business_phone_number_id: phoneNumberId,
      });
      await store.updateSession(session.id, {
        ai_reply_count: Number(session.ai_reply_count || 0) + 1,
      });
    }

    return { ok: deliveryState === 'sent', deliveryState, whatsappMessageId, error: errorText };
  } finally {
    await store.releaseSendLock(conversation.id, owner);
  }
}

module.exports = {
  replyHash,
  companyLineWindowOpen,
  authorizeAutomatedSend,
  sendIntakeText,
};
