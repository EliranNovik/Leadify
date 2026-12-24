const supabase = require('../config/supabase');
const emailStore = require('./emailIntakeStore');
const whatsappStore = require('./whatsappIntakeStore');
const { canonicalWhatsAppPhone } = require('../lib/whatsappPhone');
const { resolveIntakeCrmLink } = require('../lib/whatsappIntakeCrmLink');
const {
  CONTINUE_CLICK_WINDOW_MS,
  generateContinueToken,
  generateContinueCode,
  extractContinueCodes,
  extractEmailAddress,
  continueConfirmationReply,
  looksLikeContinueYes,
  looksLikeContinueNo,
  whatsappSessionLooksFresh,
  sessionNeedsEmailContinueCopy,
  isMissingContinueSchema,
  whatsappDeepLink,
} = require('../lib/emailWhatsAppContinue');
const { emailBodyText } = require('../lib/emailIntakeRelevance');

const EMAIL_SESSION_COPY_FIELDS = [
  'classification_status',
  'category_id',
  'category_override_id',
  'confidence',
  'client_name',
  'language',
  'inquiry_summary',
  'desired_outcome',
  'jurisdiction',
  'confirmed_facts',
  'assumed_facts',
  'missing_information',
  'important_dates',
  'completeness',
  'urgency',
  'intake_created_lead_id',
  'intake_meeting_id',
  'meeting_offer_asked_at',
  'client_country',
  'client_city',
  'client_timezone',
  'meeting_location',
  'partner_referral_sent_at',
  'partner_referral_template_id',
];

async function loadContinueConversation(conversationId) {
  const { data, error } = await supabase
    .from('email_intake_conversations')
    .select('*')
    .eq('id', conversationId)
    .maybeSingle();
  if (error) throw error;
  return data;
}

async function ensureContinueIdentity(conversation) {
  if (!conversation?.id) return conversation;
  let current = conversation;
  try {
    current = await loadContinueConversation(conversation.id) || conversation;
  } catch (error) {
    if (isMissingContinueSchema(error)) return conversation;
    throw error;
  }
  if (current.whatsapp_continue_code && current.whatsapp_continue_token) return current;

  for (let attempt = 0; attempt < 8; attempt += 1) {
    const patch = { updated_at: new Date().toISOString() };
    if (!current.whatsapp_continue_code) patch.whatsapp_continue_code = generateContinueCode();
    if (!current.whatsapp_continue_token) patch.whatsapp_continue_token = generateContinueToken();
    let query = supabase
      .from('email_intake_conversations')
      .update(patch)
      .eq('id', current.id);
    if (patch.whatsapp_continue_code) query = query.is('whatsapp_continue_code', null);
    if (patch.whatsapp_continue_token) query = query.is('whatsapp_continue_token', null);
    const { data, error } = await query.select('*').maybeSingle();
    if (!error && data?.whatsapp_continue_code && data?.whatsapp_continue_token) return data;
    if (isMissingContinueSchema(error)) return current;
    if (error && !/duplicate|unique/i.test(error.message || '')) {
      console.warn('Email WhatsApp continue identity failed:', error.message || error);
      return current;
    }
    try {
      current = await loadContinueConversation(conversation.id) || current;
    } catch (reloadError) {
      if (isMissingContinueSchema(reloadError)) return current;
      throw reloadError;
    }
    if (current.whatsapp_continue_code && current.whatsapp_continue_token) return current;
  }
  return current;
}

async function recordContinueClick(token, { userAgent } = {}) {
  const safeToken = String(token || '').trim();
  if (!safeToken) return { ok: false, redirect: whatsappDeepLink('') };
  const { data: conversation, error } = await supabase
    .from('email_intake_conversations')
    .select('*')
    .eq('whatsapp_continue_token', safeToken)
    .maybeSingle();
  if (error) {
    if (isMissingContinueSchema(error)) return { ok: false, redirect: `https://wa.me/972552780162` };
    throw error;
  }
  if (!conversation) return { ok: false, redirect: 'https://wa.me/972552780162' };

  await supabase.from('email_intake_whatsapp_clicks').insert({
    conversation_id: conversation.id,
    continue_token: safeToken,
    user_agent: String(userAgent || '').slice(0, 300) || null,
  });
  await supabase
    .from('email_intake_conversations')
    .update({
      whatsapp_clicked_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    })
    .eq('id', conversation.id);

  return {
    ok: true,
    conversation,
    redirect: whatsappDeepLink(conversation.whatsapp_continue_code),
  };
}

async function findConversationByCode(code) {
  const { data, error } = await supabase
    .from('email_intake_conversations')
    .select('*')
    .eq('whatsapp_continue_code', code)
    .maybeSingle();
  if (error) throw error;
  return data;
}

async function findConversationByEmail(email) {
  const sender = String(email || '').trim().toLowerCase();
  if (!sender) return null;
  const { data, error } = await supabase
    .from('email_intake_conversations')
    .select('*')
    .eq('sender_email', sender)
    .order('updated_at', { ascending: false })
    .limit(1);
  if (error) throw error;
  return data?.[0] || null;
}

async function recentUnmatchedClicks() {
  const since = new Date(Date.now() - CONTINUE_CLICK_WINDOW_MS).toISOString();
  const { data, error } = await supabase
    .from('email_intake_whatsapp_clicks')
    .select('id, conversation_id, clicked_at, linked_phone')
    .is('linked_phone', null)
    .gte('clicked_at', since)
    .order('clicked_at', { ascending: false });
  if (error) throw error;
  const conversationIds = [...new Set((data || []).map((row) => row.conversation_id).filter(Boolean))];
  if (!conversationIds.length) return [];
  const { data: conversations, error: conversationError } = await supabase
    .from('email_intake_conversations')
    .select('*')
    .in('id', conversationIds)
    .eq('continued_on_whatsapp', false);
  if (conversationError) throw conversationError;
  return conversations || [];
}

async function writePhoneToLead(leadId, phone) {
  if (!leadId || !phone) return;
  const { data: lead } = await supabase
    .from('leads')
    .select('id, phone, mobile')
    .eq('id', leadId)
    .maybeSingle();
  if (!lead) return;
  if (String(lead.phone || '').trim() || String(lead.mobile || '').trim()) return;
  await supabase.from('leads').update({ phone }).eq('id', leadId);
}

function copyEmailSessionPatch(emailSession, emailConversation) {
  const patch = {
    landing_source: 'email_continue',
    email_intake_conversation_id: emailConversation.id,
    email_continue_pending_id: null,
    email_continue_asked_at: null,
    email_continue_ask_kind: null,
  };
  for (const field of EMAIL_SESSION_COPY_FIELDS) {
    if (emailSession?.[field] != null) patch[field] = emailSession[field];
  }
  if (emailSession?.lifecycle && !['closed', 'opted_out', 'ineligible', 'human_owned'].includes(emailSession.lifecycle)) {
    patch.lifecycle = emailSession.lifecycle === 'paused' ? 'collecting' : emailSession.lifecycle;
  }
  if (emailSession?.handover_reason && emailSession.handover_reason !== 'continued_on_whatsapp') {
    patch.handover_reason = emailSession.handover_reason;
  }
  return patch;
}

async function linkPhoneToEmailConversation({
  emailConversation,
  phone,
  whatsappConversation,
  whatsappSession,
  messages,
  adoptEmailInquiry = false,
}) {
  const canonical = canonicalWhatsAppPhone(phone);
  if (!emailConversation?.id || !canonical) return { linked: false, reason: 'missing_identity' };
  if (emailConversation.whatsapp_linked_phone && emailConversation.whatsapp_linked_phone !== canonical) {
    return { linked: false, reason: 'already_linked_other_phone' };
  }

  const emailSession = await emailStore.getActiveSession(emailConversation.id)
    || await emailStore.getLatestSession(emailConversation.id);
  const emailLeadId = emailSession?.intake_created_lead_id || emailConversation.lead_id || null;
  const crmLink = await resolveIntakeCrmLink(canonical, messages);
  const phoneBelongsToOtherCase = Boolean(
    crmLink.linked && emailLeadId && String(crmLink.leadId) !== String(emailLeadId),
  );
  const freshWhatsApp = whatsappSessionLooksFresh(whatsappSession, messages)
    || String(whatsappSession?.lifecycle || '') === 'ineligible';
  const shouldCopyEmail = Boolean(emailSession) && (
    adoptEmailInquiry
    || freshWhatsApp
    || sessionNeedsEmailContinueCopy(whatsappSession, emailSession)
  );
  let nextSession = whatsappSession;

  if (shouldCopyEmail) {
    nextSession = await whatsappStore.updateSession(whatsappSession.id, copyEmailSessionPatch(emailSession, emailConversation));
  } else {
    nextSession = await whatsappStore.updateSession(whatsappSession.id, {
      email_intake_conversation_id: emailConversation.id,
      email_continue_pending_id: null,
      email_continue_asked_at: null,
      email_continue_ask_kind: null,
      landing_source: 'email_continue',
      lifecycle: ['ineligible', 'closed'].includes(String(whatsappSession.lifecycle || ''))
        ? (emailSession?.lifecycle && !['closed', 'opted_out', 'ineligible', 'human_owned'].includes(emailSession.lifecycle)
          ? emailSession.lifecycle
          : 'collecting')
        : whatsappSession.lifecycle,
    });
  }

  const leadId = emailSession?.intake_created_lead_id || emailConversation.lead_id || null;
  if (leadId && !phoneBelongsToOtherCase) {
    await writePhoneToLead(leadId, canonical);
    await whatsappStore.attachLeadToConversation(whatsappConversation.id, { lead_id: leadId });
    if (!nextSession.intake_created_lead_id) {
      nextSession = await whatsappStore.updateSession(nextSession.id, { intake_created_lead_id: leadId });
    }
  }

  const now = new Date().toISOString();
  await supabase
    .from('email_intake_conversations')
    .update({
      whatsapp_linked_phone: canonical,
      whatsapp_linked_at: now,
      continued_on_whatsapp: true,
      updated_at: now,
    })
    .eq('id', emailConversation.id);
  await supabase
    .from('email_intake_whatsapp_clicks')
    .update({ linked_phone: canonical, linked_at: now })
    .eq('conversation_id', emailConversation.id)
    .is('linked_phone', null);

  if (emailSession && !['human_owned', 'closed', 'opted_out', 'ineligible'].includes(emailSession.lifecycle)) {
    await emailStore.updateSession(emailSession.id, {
      lifecycle: 'paused',
      handover_reason: 'continued_on_whatsapp',
    });
  }

  return { linked: true, session: nextSession, emailSession, copied: Boolean(shouldCopyEmail) };
}

async function loadEmailContinueContext(conversationId) {
  if (!conversationId) return null;
  const conversation = await loadContinueConversation(conversationId);
  if (!conversation) return null;
  const session = await emailStore.getActiveSession(conversation.id)
    || await emailStore.getLatestSession(conversation.id);
  let messages = [];
  try {
    messages = await emailStore.loadConversationMessages(conversation.sender_email);
  } catch (error) {
    console.warn('Email continue history could not be loaded:', error.message || error);
  }
  const history = (messages || []).slice(-12).map((row) => ({
    direction: row.direction,
    sent_at: row.sent_at,
    subject: row.subject || null,
    text: String(emailBodyText(row) || '').slice(0, 1200),
  })).filter((row) => row.text);
  return {
    conversationId: conversation.id,
    senderEmail: conversation.sender_email || null,
    summary: session?.inquiry_summary || null,
    facts: session?.confirmed_facts || [],
    categoryId: session?.category_override_id || session?.category_id || null,
    leadId: session?.intake_created_lead_id || conversation.lead_id || null,
    meetingId: session?.intake_meeting_id || null,
    meetingLocation: session?.meeting_location || null,
    history,
  };
}

async function resolveEmailContinueTarget(inboundText) {
  for (const code of extractContinueCodes(inboundText)) {
    const conversation = await findConversationByCode(code);
    if (conversation) return { conversation, match: 'code' };
  }
  const email = extractEmailAddress(inboundText);
  if (email) {
    const conversation = await findConversationByEmail(email);
    if (conversation?.whatsapp_continue_code) return { conversation, match: 'email' };
  }
  return null;
}

async function handleWhatsAppEmailContinue({
  conversation,
  session,
  phone,
  messages,
  latestInbound,
  language,
}) {
  const inboundText = String(latestInbound?.transcript || latestInbound?.message || '').trim();
  try {
    if (session?.email_intake_conversation_id) {
      const emailConversation = await loadContinueConversation(session.email_intake_conversation_id);
      const emailSession = emailConversation
        ? (await emailStore.getActiveSession(emailConversation.id) || await emailStore.getLatestSession(emailConversation.id))
        : null;
      if (emailConversation && sessionNeedsEmailContinueCopy(session, emailSession)) {
        const linked = await linkPhoneToEmailConversation({
          emailConversation,
          phone,
          whatsappConversation: conversation,
          whatsappSession: session,
          messages,
          adoptEmailInquiry: true,
        });
        return { handled: false, session: linked.session || session, conversation, linked: linked.linked };
      }
      return { handled: false, session, conversation };
    }

    if (session?.email_continue_pending_id && session?.email_continue_asked_at) {
      if (looksLikeContinueYes(inboundText)) {
        const { data: pending } = await supabase
          .from('email_intake_conversations')
          .select('*')
          .eq('id', session.email_continue_pending_id)
          .maybeSingle();
        if (pending) {
          const linked = await linkPhoneToEmailConversation({
            emailConversation: pending,
            phone,
            whatsappConversation: conversation,
            whatsappSession: session,
            messages,
            adoptEmailInquiry: true,
          });
          return { handled: false, session: linked.session || session, conversation, linked: linked.linked };
        }
      }
      if (looksLikeContinueNo(inboundText)) {
        const cleared = await whatsappStore.updateSession(session.id, {
          email_continue_pending_id: null,
          email_continue_asked_at: null,
          email_continue_ask_kind: null,
        });
        return { handled: false, session: cleared, conversation };
      }
      const retryTarget = await resolveEmailContinueTarget(inboundText);
      if (retryTarget?.conversation) {
        const linked = await linkPhoneToEmailConversation({
          emailConversation: retryTarget.conversation,
          phone,
          whatsappConversation: conversation,
          whatsappSession: session,
          messages,
          adoptEmailInquiry: true,
        });
        if (linked.linked) {
          return { handled: false, session: linked.session || session, conversation, linked: true };
        }
      }
      const reopen = await reopenSessionForContinue(session);
      return {
        handled: true,
        reply: continueConfirmationReply(language || reopen.language || session.language, session.email_continue_ask_kind || 'single'),
        session: reopen,
        conversation,
      };
    }

    const coded = await resolveEmailContinueTarget(inboundText);
    if (coded?.conversation) {
      const linked = await linkPhoneToEmailConversation({
        emailConversation: coded.conversation,
        phone,
        whatsappConversation: conversation,
        whatsappSession: session,
        messages,
        adoptEmailInquiry: true,
      });
      if (linked.linked) {
        return { handled: false, session: linked.session || session, conversation, linked: true };
      }
      if (linked.reason === 'already_linked_other_phone') {
        return {
          handled: true,
          reply: language === 'he' || /[\u0590-\u05FF]/.test(inboundText)
            ? 'קוד ההמשך הזה כבר מחובר למספר וואטסאפ אחר. אם זו הפנייה שלכם, כתבו לנו כאן ונבדוק.'
            : 'This continue code is already connected to another WhatsApp number. If this is your inquiry, write here and we will check.',
          session,
          conversation,
        };
      }
    }

    if (!whatsappSessionLooksFresh(session, messages)) {
      return { handled: false, session, conversation };
    }

    const unmatched = await recentUnmatchedClicks();
    if (!unmatched.length) return { handled: false, session, conversation };

    const askKind = unmatched.length === 1 ? 'single' : 'multiple';
    const pendingId = unmatched.length === 1 ? unmatched[0].id : null;
    const updated = await whatsappStore.updateSession(session.id, {
      email_continue_pending_id: pendingId,
      email_continue_asked_at: new Date().toISOString(),
      email_continue_ask_kind: askKind,
      lifecycle: String(session.lifecycle || '') === 'ineligible' ? 'identifying' : session.lifecycle,
    });
    return {
      handled: true,
      reply: continueConfirmationReply(language || session.language || inboundText, askKind),
      session: updated,
      conversation,
    };
  } catch (error) {
    if (isMissingContinueSchema(error)) return { handled: false, session, conversation };
    console.warn('Email WhatsApp continue handling failed:', error.message || error);
    return { handled: false, session, conversation };
  }
}

async function reopenSessionForContinue(session) {
  if (!session?.id || String(session.lifecycle || '') !== 'ineligible') return session;
  return whatsappStore.updateSession(session.id, { lifecycle: 'identifying' });
}

async function resumeEmailAfterWhatsAppPause(conversation, session) {
  if (!conversation?.continued_on_whatsapp) return session;
  if (session?.lifecycle !== 'paused' || session?.handover_reason !== 'continued_on_whatsapp') return session;
  return emailStore.updateSession(session.id, {
    lifecycle: session.classification_status === 'matched' ? 'ready_for_review' : 'identifying',
    handover_reason: null,
  });
}

module.exports = {
  ensureContinueIdentity,
  recordContinueClick,
  handleWhatsAppEmailContinue,
  resumeEmailAfterWhatsAppPause,
  linkPhoneToEmailConversation,
  loadEmailContinueContext,
};
