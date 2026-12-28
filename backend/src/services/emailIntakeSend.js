const crypto = require('crypto');
const graphMailboxSyncService = require('./graphMailboxSyncService');
const store = require('./emailIntakeStore');
const {
  formatIntakeEmailReply,
  tidyEmailIntakeReply,
  polishEmailIntakeReply,
  replySubject,
  replyLanguage,
  appendWhatsAppContinue,
} = require('../lib/emailIntakeFormat');
const { buildOfficeIntakeSignature } = require('../lib/officeEmailSignature');
const { canSendAutomatedReply } = require('../lib/whatsappIntakeLifecycle');
const { automationModeForEmail } = require('../lib/emailIntakeTestMode');
const { ensureContinueIdentity } = require('./emailWhatsAppContinueService');
const { continueRedirectUrl } = require('../lib/emailWhatsAppContinue');

function replyHash(text) {
  return crypto.createHash('sha256').update(String(text || '')).digest('hex');
}

async function sendIntakeEmail({
  conversation,
  session,
  senderEmail,
  reply,
  subject,
  sendKind,
  config,
  inboundKey,
  to,
  cc,
  skipWhatsAppContinue = false,
  subjectOverride,
}) {
  const mode = automationModeForEmail(senderEmail, config);
  if (sendKind === 'autopilot' && mode !== 'autopilot') {
    return { ok: false, error: 'Autopilot is not enabled for this sender' };
  }
  if (!canSendAutomatedReply(session.lifecycle) && sendKind === 'autopilot') {
    return { ok: false, error: 'Session cannot send an automated reply' };
  }
  if (Number(session.ai_reply_count || 0) >= Number(config.max_ai_replies || 20)) {
    return { ok: false, error: 'Maximum AI replies reached' };
  }

  const mailboxUserId = await store.resolveOfficeMailboxUserId(config);
  if (!mailboxUserId) {
    return { ok: false, error: 'Office mailbox is not connected' };
  }

  const plain = polishEmailIntakeReply(tidyEmailIntakeReply(String(reply || '').trim()));
  if (!plain) return { ok: false, error: 'Reply is empty' };
  const language = replyLanguage(session, plain);
  let continueInfo = {};
  try {
    const identified = await ensureContinueIdentity(conversation);
    if (identified?.whatsapp_continue_code && identified?.whatsapp_continue_token) {
      continueInfo = {
        code: identified.whatsapp_continue_code,
        href: continueRedirectUrl(identified.whatsapp_continue_token),
      };
    }
  } catch (continueError) {
    console.warn('Email WhatsApp continue identity unavailable:', continueError.message || continueError);
  }
  let html = skipWhatsAppContinue
    ? formatIntakeEmailReply(plain)
    : appendWhatsAppContinue(
      formatIntakeEmailReply(plain),
      language,
      continueInfo,
    );
  let signatureAttachments = [];
  let fromName = 'Decker Pex & Co. Law Offices';
  try {
    const signature = await buildOfficeIntakeSignature();
    if (signature.html) html += signature.html;
    signatureAttachments = signature.attachments || [];
    if (signature.fromName) fromName = signature.fromName;
  } catch (signatureError) {
    console.warn('Office signature unavailable:', signatureError.message || signatureError);
  }
  const hash = replyHash(plain);
  const inboundHash = replyHash(inboundKey || `${session.generation}:${hash}`);
  const idempotencyKey = `${conversation.id}:inbound:${inboundHash}`;

  const locked = await store.acquireSendLock(conversation.id, idempotencyKey, 40);
  if (!locked) return { ok: false, error: 'Send lock is busy' };

  try {
    const { data: existing } = await require('../config/supabase')
      .from('email_intake_send_attempts')
      .select('id, delivery_state')
      .eq('conversation_id', conversation.id)
      .eq('local_idempotency_key', idempotencyKey)
      .eq('delivery_state', 'sent')
      .maybeSingle();
    if (existing) return { ok: true, duplicate: true };

    await require('../config/supabase').from('email_intake_send_attempts').upsert({
      conversation_id: conversation.id,
      session_id: session.id,
      dataset: conversation.dataset,
      send_kind: sendKind,
      local_idempotency_key: idempotencyKey,
      reply_hash: hash,
      delivery_state: 'pending',
    }, { onConflict: 'local_idempotency_key' });

    const toRecipients = Array.isArray(to) && to.length ? to : [senderEmail];
    const ccRecipients = Array.isArray(cc) ? cc.filter(Boolean) : [];
    const result = await graphMailboxSyncService.sendEmail(mailboxUserId, {
      to: toRecipients,
      ...(ccRecipients.length ? { cc: ccRecipients } : {}),
      subject: subjectOverride || replySubject(subject),
      bodyHtml: html,
      attachments: signatureAttachments,
      sendAsMailbox: 'office@lawoffice.org.il',
      sendAsName: fromName,
      context: {
        contactEmail: senderEmail,
        contactName: session.client_name || senderEmail,
        intakeAssisted: true,
      },
    });

    await require('../config/supabase')
      .from('email_intake_send_attempts')
      .update({
        delivery_state: 'sent',
        email_message_id: result?.id || result?.messageId || null,
        updated_at: new Date().toISOString(),
      })
      .eq('local_idempotency_key', idempotencyKey);

    await store.updateSession(session.id, {
      ai_reply_count: Number(session.ai_reply_count || 0) + 1,
    });
    return { ok: true, result };
  } catch (error) {
    await require('../config/supabase')
      .from('email_intake_send_attempts')
      .update({
        delivery_state: 'failed',
        error_text: error.message || String(error),
        updated_at: new Date().toISOString(),
      })
      .eq('local_idempotency_key', idempotencyKey);
    return { ok: false, error: error.message || String(error) };
  } finally {
    await store.releaseSendLock(conversation.id, idempotencyKey);
  }
}

module.exports = {
  sendIntakeEmail,
};
