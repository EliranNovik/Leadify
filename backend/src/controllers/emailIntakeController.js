const supabase = require('../config/supabase');
const store = require('../services/emailIntakeStore');
const { sendIntakeEmail } = require('../services/emailIntakeSend');
const {
  authorizedTestEmails,
  datasetForEmail,
  automationModeForEmail,
  serializeTestEmails,
} = require('../lib/emailIntakeTestMode');
const { normalizeEmail } = require('../lib/emailIntakeRelevance');
const { callIntakeModel } = require('../services/whatsappIntakeWorker');
const { validateStructuredOutput } = require('../lib/whatsappIntakeValidate');
const {
  conversationAlreadyIntroduced,
  conversationAlreadyMentionedLegalReview,
  intakeQuestionState,
} = require('../lib/whatsappIntakeFormat');
const {
  shouldSendPartnerReferral,
  shouldDeclineOfficeCategory,
  resolveOfficeDeclineReply,
  ensurePartnerReferralExplanation,
} = require('../lib/whatsappIntakePartnerReferral');
const { runIntakeCrmActions } = require('../services/whatsappIntakeCrmActions');
const { createEmailIntakeLead } = require('../services/emailIntakeLeadService');
const {
  combineEmailIntakeAndMeeting,
  tidyEmailIntakeReply,
  polishEmailIntakeReply,
  applyEmailKeywordBold,
  replySubject,
  replyLanguage,
  emailLooksClearEnough,
  ensureEmailFollowUpQuestions,
  shapeClearEmailIntakeReply,
  resolveEmailClientName,
  ensureEmailClientGreeting,
} = require('../lib/emailIntakeFormat');
const { ensureEmailDocumentAcknowledgement } = require('../lib/emailIntakeAttachments');
const { prepareEmailIntakeAttachments } = require('../services/emailIntakeAttachmentService');

function playgroundSession(raw) {
  const session = raw && typeof raw === 'object' ? raw : {};
  return {
    lifecycle: session.lifecycle || 'identifying',
    classification_status: session.classification_status || 'identifying',
    category_id: session.category_id || null,
    category_override_id: session.category_override_id || null,
    confidence: session.confidence || null,
    inquiry_summary: session.inquiry_summary || null,
    confirmed_facts: Array.isArray(session.confirmed_facts) ? session.confirmed_facts : [],
    missing_information: Array.isArray(session.missing_information) ? session.missing_information : [],
    language: session.language || null,
    client_name: session.client_name || null,
    desired_outcome: session.desired_outcome || null,
    jurisdiction: session.jurisdiction || null,
    partner_referral_sent_at: session.partner_referral_sent_at || null,
    intake_created_lead_id: session.intake_created_lead_id || null,
    intake_meeting_id: session.intake_meeting_id || null,
    meeting_offer_asked_at: session.meeting_offer_asked_at || null,
    client_country: session.client_country || null,
    client_city: session.client_city || null,
    client_timezone: session.client_timezone || null,
    meeting_location: session.meeting_location || null,
  };
}

function publicRuntime(config) {
  const testEmails = authorizedTestEmails(config);
  return {
    enabled: Boolean(config.enabled),
    mode: config.mode,
    testModeEnabled: Boolean(config.test_mode_enabled),
    testEmails,
    testEmail: testEmails[0] || '',
    testMode: config.test_mode,
    productionAutomationDisabled: !config.enabled || config.mode === 'disabled',
  };
}

async function loadSessionBundle(senderEmail, config) {
  const sender = normalizeEmail(senderEmail);
  if (!sender) return null;
  const dataset = datasetForEmail(sender, config);
  const conversation = await store.getOrCreateConversation(sender, dataset);
  const session = await store.getActiveSession(conversation.id) || await store.getLatestSession(conversation.id);
  let suggestion = null;
  if (session) {
    const { data } = await supabase
      .from('email_intake_suggestions')
      .select('*')
      .eq('session_id', session.id)
      .eq('status', 'pending')
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    suggestion = data || null;
  }
  return {
    conversation,
    session,
    suggestion,
    automationMode: automationModeForEmail(sender, config),
  };
}

exports.getRuntime = async (req, res) => {
  try {
    const config = await store.loadConfig();
    const mailboxUserId = await store.resolveOfficeMailboxUserId(config);
    res.json({
      success: true,
      runtime: {
        ...publicRuntime(config),
        officeMailboxConnected: Boolean(mailboxUserId),
      },
    });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
};

exports.getSession = async (req, res) => {
  try {
    const config = await store.loadConfig();
    const bundle = await loadSessionBundle(req.query.email, config);
    if (!bundle) return res.status(400).json({ success: false, error: 'Email is required' });
    const categories = await store.loadActiveCategories();
    res.json({ success: true, ...bundle, categories });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
};

exports.getAdminConfig = async (req, res) => {
  try {
    const config = await store.loadConfig();
    const { data: failedJobs } = await supabase
      .from('email_intake_jobs')
      .select('*')
      .eq('status', 'failed')
      .order('updated_at', { ascending: false })
      .limit(80);
    const { data: audit } = await supabase
      .from('email_intake_audit')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(300);
    const mailboxUserId = await store.resolveOfficeMailboxUserId(config);
    const testEmails = authorizedTestEmails({ ...config, test_mode_enabled: true });
    res.json({
      success: true,
      config: {
        ...config,
        test_emails: testEmails,
        test_email: testEmails.join('\n'),
        office_mailbox_connected: Boolean(mailboxUserId),
        office_mailbox_user_id: mailboxUserId,
      },
      failedJobs: failedJobs || [],
      audit: audit || [],
    });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
};

exports.saveAdminConfig = async (req, res) => {
  try {
    const allowed = [
      'enabled', 'mode', 'model', 'max_ai_replies', 'debounce_ms', 'job_retry_limit',
      'lookback_hours', 'opt_out_phrases', 'test_mode_enabled', 'test_email', 'test_mode',
      'office_mailbox_user_id',
    ];
    const patch = {};
    for (const key of allowed) {
      if (req.body[key] !== undefined) patch[key] = req.body[key];
    }
    if (patch.test_email !== undefined || req.body.test_emails !== undefined) {
      patch.test_email = serializeTestEmails(req.body.test_emails ?? patch.test_email);
    }
    if (patch.mode === 'disabled') patch.enabled = false;
    const saved = await store.saveConfig(patch, req.adminUserRow?.id);
    const testEmails = authorizedTestEmails({ ...saved, test_mode_enabled: true });
    const mailboxUserId = await store.resolveOfficeMailboxUserId(saved);
    res.json({
      success: true,
      config: {
        ...saved,
        test_emails: testEmails,
        test_email: testEmails.join('\n'),
        office_mailbox_connected: Boolean(mailboxUserId),
      },
    });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
};

async function mutateSession(req, res, mutator) {
  try {
    const config = await store.loadConfig();
    const bundle = await loadSessionBundle(req.body.email, config);
    if (!bundle?.session) return res.status(404).json({ success: false, error: 'Session not found' });
    await mutator(bundle);
    const next = await loadSessionBundle(req.body.email, config);
    res.json({ success: true, ...next });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
}

exports.takeover = (req, res) => mutateSession(req, res, async (bundle) => {
  await store.invalidatePendingSuggestions(bundle.session.id, 'human_takeover');
  await store.cancelOpenJobs(bundle.conversation.id, 'human_takeover');
  await store.updateSession(bundle.session.id, { lifecycle: 'human_owned' });
});

exports.pause = (req, res) => mutateSession(req, res, async (bundle) => {
  await store.updateSession(bundle.session.id, { lifecycle: 'paused' });
});

exports.resume = (req, res) => mutateSession(req, res, async (bundle) => {
  await store.updateSession(bundle.session.id, { lifecycle: 'collecting' });
});

exports.overrideCategory = (req, res) => mutateSession(req, res, async (bundle) => {
  const categoryId = Number(req.body.categoryId);
  if (!Number.isFinite(categoryId)) throw new Error('categoryId is required');
  await store.updateSession(bundle.session.id, {
    category_override_id: categoryId,
    category_override_at: new Date().toISOString(),
    classification_status: 'matched',
    category_id: categoryId,
  });
});

exports.releaseOverride = (req, res) => mutateSession(req, res, async (bundle) => {
  await store.updateSession(bundle.session.id, {
    category_override_id: null,
    category_override_at: null,
  });
});

exports.approveSuggestion = async (req, res) => {
  try {
    const config = await store.loadConfig();
    const bundle = await loadSessionBundle(req.body.email, config);
    if (!bundle?.session || !bundle.suggestion) {
      return res.status(404).json({ success: false, error: 'Suggestion not found' });
    }
    const reply = String(req.body.reply || bundle.suggestion.reply_text || '').trim();
    const messages = await store.loadConversationMessages(req.body.email);
    const latestInbound = [...messages].reverse().find((row) => row.direction === 'in');
    const sent = await sendIntakeEmail({
      conversation: bundle.conversation,
      session: bundle.session,
      senderEmail: normalizeEmail(req.body.email),
      reply,
      subject: latestInbound?.subject,
      sendKind: req.body.reply && req.body.reply !== bundle.suggestion.reply_text ? 'copilot_edit' : 'copilot_approve',
      config: { ...config, mode: 'autopilot', enabled: true },
    });
    if (!sent.ok) return res.status(400).json({ success: false, error: sent.error });
    await supabase
      .from('email_intake_suggestions')
      .update({ status: 'sent', updated_at: new Date().toISOString() })
      .eq('id', bundle.suggestion.id);
    const next = await loadSessionBundle(req.body.email, config);
    res.json({ success: true, ...next });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
};

exports.playground = async (req, res) => {
  try {
    const config = await store.loadConfig();
    const categories = await store.loadActiveCategories();
    const categoryConfig = await store.loadCategoryConfig();
    const incoming = Array.isArray(req.body.messages) ? req.body.messages : [];
    const session = playgroundSession(req.body.session);
    let messages = incoming.map((row, index) => ({
      id: row.id || index + 1,
      direction: row.direction === 'out' ? 'out' : 'in',
      message: String(row.message || row.text || ''),
      sender_name: row.sender_name || (row.direction === 'out' ? 'Intake Assistant' : 'Client'),
      sent_at: row.sent_at || new Date().toISOString(),
      subject: row.subject || req.body.subject || null,
      attachments: Array.isArray(row.attachments) ? row.attachments : [],
    }));
    messages = await prepareEmailIntakeAttachments(messages, { model: config.model });
    const raw = await callIntakeModel({
      config,
      categories,
      categoryConfig,
      messages,
      session,
      channel: 'email',
    });
    const questionState = intakeQuestionState(messages, session, { channel: 'email' });
    const validated = validateStructuredOutput(raw, {
      activeCategoryIds: categories.map((row) => row.id),
      conversationMessageIds: messages.map((row) => row.id).filter(Boolean),
      alreadyIntroduced: conversationAlreadyIntroduced(messages),
      alreadyMentionedLegalReview: conversationAlreadyMentionedLegalReview(messages),
      phase: questionState.phase,
      remainingQuestions: questionState.remainingQuestions,
      language: questionState.language,
      channel: 'email',
    });
    if (!validated.ok) {
      return res.json({
        success: false,
        output: raw,
        reply: null,
        session,
        error: validated.error,
        sentEmail: false,
      });
    }

    const output = validated.value;
    if (output.shouldReply === false || output.classification.status === 'unrelated') {
      return res.json({
        success: true,
        output,
        reply: 'This email would be skipped. The assistant replies only to a legal inquiry this office handles.',
        replies: ['This email would be skipped. The assistant replies only to a legal inquiry this office handles.'],
        session,
        skipped: true,
        sentEmail: false,
      });
    }

    const categoryId = session.category_override_id || output.classification.categoryId;
    const nextSession = {
      ...session,
      lifecycle: output.intakeStatus,
      classification_status: output.classification.status,
      category_id: categoryId,
      confidence: output.classification.confidence,
      inquiry_summary: output.intake.summary || session.inquiry_summary,
      confirmed_facts: output.intake.confirmedFacts,
      missing_information: output.intake.missingInformation,
      language: require('../lib/intakeReplyLanguage').resolveIntakeLanguage({
        messages,
        sessionLanguage: session.language,
        modelLanguage: output.intake.language,
        inboundText: [...messages].reverse().find((row) => String(row?.direction || '') === 'in')?.message || '',
      }) || session.language,
      client_name: output.intake.clientName || session.client_name,
      desired_outcome: output.intake.desiredOutcome || session.desired_outcome,
      jurisdiction: output.intake.jurisdiction || session.jurisdiction,
    };
    const referralDecision = {
      session: nextSession,
      classification: {
        status: nextSession.classification_status,
        categoryId: nextSession.category_id,
        confidence: output.classification.confidence,
      },
      overrideId: session.category_override_id,
      categoryId,
      categoryConfig,
    };

    let reply = output.reply;
    if (shouldDeclineOfficeCategory(referralDecision)) {
      reply = resolveOfficeDeclineReply(reply, nextSession.language || output.intake.language);
    } else if (shouldSendPartnerReferral(referralDecision)) {
      reply = ensurePartnerReferralExplanation(reply, nextSession.language || output.intake.language);
    } else {
      const inbound = [...messages].reverse().find((row) => String(row?.direction || '') === 'in');
      const categoryName = (categories.find((row) => Number(row.id) === Number(categoryId)) || {}).name || null;
      const clearEnough = emailLooksClearEnough({
        output,
        categoryName,
        inboundText: inbound?.message || '',
        categoryConfig,
        messages,
      });
      if (clearEnough) {
        output.enoughInformation = true;
        output.intakeStatus = 'ready_for_review';
        nextSession.lifecycle = 'ready_for_review';
        reply = shapeClearEmailIntakeReply({
          output,
          language: replyLanguage(nextSession, inbound?.message || reply),
          alreadyIntroduced: conversationAlreadyIntroduced(messages),
          categoryName,
          clientName: resolveEmailClientName({
            senderName: inbound?.sender_name,
            senderEmail: inbound?.sender_email,
            inboundText: inbound?.message || '',
            modelName: output.intake.clientName,
            sessionName: nextSession.client_name,
          }),
        });
      } else {
        reply = ensureEmailFollowUpQuestions(reply, {
          inboundText: inbound?.message || '',
          categoryName,
          categoryConfig,
          categoryId,
          missingInformation: output.intake.missingInformation,
          language: replyLanguage(nextSession, inbound?.message || reply),
          clearEnough,
          phase: questionState.phase,
        });
      }
      const modelReply = reply;
      const crm = await runIntakeCrmActions({
        conversation: { id: 'playground', sender_email: 'playground@example.com' },
        session: nextSession,
        output: { ...output, reply },
        phone: null,
        messages,
        inboundText: inbound?.message || '',
        categoryConfig,
        categoryName,
        persist: false,
        prepareOnly: false,
        channel: 'email',
        sessionStore: store,
        createLead: createEmailIntakeLead,
      });
      if (crm.reply) {
        reply = !clearEnough && questionState.phase === 'collecting'
          ? combineEmailIntakeAndMeeting(modelReply, crm.reply)
          : crm.reply;
      }
      if (crm.session) Object.assign(nextSession, crm.session);
    }

    const latestInbound = [...messages].reverse().find((row) => String(row?.direction || '') === 'in');
    reply = ensureEmailDocumentAcknowledgement(
      reply,
      latestInbound?.message || '',
      replyLanguage(nextSession, latestInbound?.message || reply),
      { messages },
    );
    reply = ensureEmailClientGreeting(reply, {
      language: replyLanguage(nextSession, latestInbound?.message || reply),
      alreadyIntroduced: conversationAlreadyIntroduced(messages),
      senderName: latestInbound?.sender_name,
      senderEmail: latestInbound?.sender_email,
      inboundText: latestInbound?.message || '',
      modelName: output.intake.clientName,
      sessionName: nextSession.client_name,
    });
    reply = applyEmailKeywordBold(polishEmailIntakeReply(tidyEmailIntakeReply(reply)));
    const subject = replySubject(req.body.subject || messages.find((row) => row.subject)?.subject);
    res.json({
      success: true,
      output: { ...output, reply },
      reply,
      replies: [reply],
      subject,
      session: nextSession,
      error: null,
      sentEmail: false,
    });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message, sentEmail: false });
  }
};

exports.continueWhatsApp = async (req, res) => {
  try {
    const { recordContinueClick } = require('../services/emailWhatsAppContinueService');
    const result = await recordContinueClick(req.params.token, {
      userAgent: req.get('user-agent'),
    });
    return res.redirect(302, result.redirect || 'https://wa.me/972552780162');
  } catch (error) {
    console.warn('Email WhatsApp continue redirect failed:', error.message || error);
    return res.redirect(302, 'https://wa.me/972552780162');
  }
};

exports.staffSend = async (req, res) => {
  try {
    const { handleManualStaffSend } = require('../services/emailIntakeWorker');
    await handleManualStaffSend(req.body.email);
    res.json({ success: true });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
};
