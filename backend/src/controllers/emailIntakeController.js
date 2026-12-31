const supabase = require('../config/supabase');
const store = require('../services/emailIntakeStore');
const { sendIntakeEmail } = require('../services/emailIntakeSend');
const {
  authorizedTestEmails,
  datasetForEmail,
  automationModeForEmail,
  serializeTestEmails,
  isAuthorizedTestEmail,
} = require('../lib/emailIntakeTestMode');
const { normalizeEmail } = require('../lib/emailIntakeRelevance');
const { shouldSkipExistingCase, shouldSkipExistingCaseFollowUp } = require('../lib/emailIntakeExistingCase');
const { findExistingCaseForInbound } = require('../services/emailIntakeExistingCaseService');
const { callIntakeModel } = require('../services/whatsappIntakeWorker');
const { validateStructuredOutput } = require('../lib/whatsappIntakeValidate');
const {
  conversationAlreadyIntroduced,
  conversationAlreadyMentionedLegalReview,
  intakeQuestionState,
} = require('../lib/whatsappIntakeFormat');
const {
  shouldSendEmailPartnerReferral,
  shouldDeclineEmailOfficeCategory,
  shouldCreatePartnerReferralLead,
  resolveOfficeDeclineReply,
} = require('../lib/whatsappIntakePartnerReferral');
const { resolveEmailPartnerReferralReply } = require('../services/emailIntakePartnerReferralService');
const { runIntakeCrmActions } = require('../services/whatsappIntakeCrmActions');
const { createEmailIntakeLead, ensureSmallWithoutMeetingLead, ensurePartnerReferralLead } = require('../services/emailIntakeLeadService');
const {
  combineEmailIntakeAndMeeting,
  tidyEmailIntakeReply,
  polishEmailIntakeReply,
  applyEmailKeywordBold,
  replySubject,
  replyLanguage,
  emailLooksClearEnough,
  ensureEmailFollowUpQuestions,
  ensureEmailMeetingInterestAsk,
  inboundLooksLikeMeetingDetail,
  shapeClearEmailIntakeReply,
  resolveEmailClientName,
  ensureEmailClientGreeting,
} = require('../lib/emailIntakeFormat');
const { ensureEmailDocumentAcknowledgement } = require('../lib/emailIntakeAttachments');
const { stripModelBookingConfirm, meetingDateTimeQuestion, clientAskedToBookMeeting, clientAskedForConsultation } = require('../lib/whatsappIntakeActions');
const { intakeMessageText } = require('../lib/whatsappIntakeMedia');
const {
  shouldTransferSmallWithoutMeeting,
  smallWithoutMeetingTransferReply,
  smallWithoutMeetingRecipients,
  forwardSubject,
} = require('../lib/emailIntakeSmallWithoutMeeting');
const { prepareEmailIntakeAttachments, fileEmailIntakeAttachmentsToLead } = require('../services/emailIntakeAttachmentService');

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
    const existingCase = await findExistingCaseForInbound({
      senderEmail: normalizeEmail(req.body.email),
      inbound: latestInbound,
    });
    if (shouldSkipExistingCase({
      existingCase,
      session: bundle.session,
      testEmail: isAuthorizedTestEmail(normalizeEmail(req.body.email), config),
    })) {
      return res.status(400).json({
        success: false,
        error: 'This email belongs to an existing client lead, so the intake assistant will not reply or create a new lead.',
      });
    }
    if (shouldSkipExistingCaseFollowUp({ inbound: latestInbound, session: bundle.session })) {
      return res.status(400).json({
        success: false,
        error: 'This email asks about an existing case or update, so the intake assistant will not reply or create a new lead.',
      });
    }
    const transfer = Boolean(bundle.suggestion.structured_output?.smallWithoutMeetingTransfer);
    const partnerReferralTemplateId = Number(bundle.suggestion.structured_output?.partnerReferralEmailTemplateId);
    const partnerReferral = Number.isFinite(partnerReferralTemplateId) && partnerReferralTemplateId > 0;
    const transferRecipients = transfer
      ? smallWithoutMeetingRecipients(normalizeEmail(req.body.email))
      : null;
    if (partnerReferral && !bundle.session.intake_created_lead_id) {
      try {
        const categories = await store.loadActiveCategories();
        const categoryId = bundle.session.category_override_id || bundle.session.category_id;
        const categoryName = (categories.find((row) => Number(row.id) === Number(categoryId)) || {}).name || null;
        const lead = await ensurePartnerReferralLead({
          conversation: bundle.conversation,
          session: bundle.session,
          messages,
          categoryName,
          senderEmail: normalizeEmail(req.body.email),
          persist: true,
        });
        if (lead?.leadId && lead.skipped !== 'existing_case') {
          bundle.session.intake_created_lead_id = lead.leadId;
        }
      } catch (error) {
        console.warn('Email intake could not create the partner referral lead:', error.message || error);
      }
    }
    if (transfer && !bundle.session.intake_created_lead_id) {
      try {
        const categories = await store.loadActiveCategories();
        const categoryId = bundle.session.category_override_id || bundle.session.category_id;
        const categoryName = (categories.find((row) => Number(row.id) === Number(categoryId)) || {}).name || null;
        const lead = await ensureSmallWithoutMeetingLead({
          conversation: bundle.conversation,
          session: bundle.session,
          messages,
          categoryName,
          senderEmail: normalizeEmail(req.body.email),
          persist: true,
        });
        if (lead?.leadId && lead.skipped !== 'existing_case') {
          bundle.session.intake_created_lead_id = lead.leadId;
        }
      } catch (error) {
        console.warn('Email intake could not create the Small without meeting lead:', error.message || error);
      }
    }
    let replyToSend = reply;
    if (!partnerReferral && !transfer) {
      try {
        const categories = await store.loadActiveCategories();
        const categoryConfig = await store.loadCategoryConfig();
        const categoryId = bundle.session.category_override_id || bundle.session.category_id;
        const categoryName = (categories.find((row) => Number(row.id) === Number(categoryId)) || {}).name || null;
        const output = bundle.suggestion.structured_output || {};
        const crm = await runIntakeCrmActions({
          conversation: bundle.conversation,
          session: bundle.session,
          output: { ...output, reply: replyToSend },
          phone: null,
          messages,
          inboundText: intakeMessageText(latestInbound) || latestInbound?.message || latestInbound?.text || '',
          categoryConfig,
          categoryName,
          persist: true,
          channel: 'email',
          sessionStore: store,
          createLead: createEmailIntakeLead,
        });
        if (crm.session?.intake_created_lead_id) {
          bundle.session.intake_created_lead_id = crm.session.intake_created_lead_id;
        }
        if (crm.reply && (crm.meeting?.booked || crm.slots?.length || /not available|אינה פנויה/i.test(crm.reply))) {
          replyToSend = crm.reply;
        } else if (!crm.meeting?.booked) {
          replyToSend = stripModelBookingConfirm(replyToSend) || replyToSend;
        }
        if (bundle.session.intake_created_lead_id) {
          await fileEmailIntakeAttachmentsToLead({
            senderEmail: normalizeEmail(req.body.email),
            leadId: bundle.session.intake_created_lead_id,
            messages,
          }).catch((error) => {
            console.warn('Email intake could not file attachments on the lead:', error.message || error);
          });
        }
      } catch (error) {
        console.warn('Email intake could not persist CRM on approve:', error.message || error);
      }
    }
    const sent = await sendIntakeEmail({
      conversation: bundle.conversation,
      session: bundle.session,
      senderEmail: normalizeEmail(req.body.email),
      reply: replyToSend,
      subject: latestInbound?.subject,
      sendKind: req.body.reply && req.body.reply !== bundle.suggestion.reply_text ? 'copilot_edit' : 'copilot_approve',
      config: { ...config, mode: 'autopilot', enabled: true },
      ...(transferRecipients
        ? {
          to: transferRecipients.to,
          cc: transferRecipients.cc,
          skipWhatsAppContinue: true,
          subjectOverride: forwardSubject(latestInbound?.subject),
        }
        : partnerReferral
          ? { skipWhatsAppContinue: true }
          : {}),
    });
    if (!sent.ok) return res.status(400).json({ success: false, error: sent.error });
    if (transfer) {
      await store.updateSession(bundle.session.id, {
        lifecycle: 'human_owned',
        requires_human: true,
        handover_reason: 'transferred_small_without_meeting',
      });
    } else if (partnerReferral) {
      await store.updateSession(bundle.session.id, {
        partner_referral_sent_at: new Date().toISOString(),
        partner_referral_template_id: partnerReferralTemplateId,
        lifecycle: 'ready_for_review',
        requires_human: true,
        handover_reason: 'partner_referral',
      });
    }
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
    const playgroundInbound = [...messages].reverse().find((row) => String(row?.direction || '') === 'in');
    const existingCase = await findExistingCaseForInbound({
      senderEmail: normalizeEmail(req.body.email || playgroundInbound?.sender_email),
      inbound: {
        ...(playgroundInbound || {}),
        subject: playgroundInbound?.subject || req.body.subject,
        sender_email: req.body.email || playgroundInbound?.sender_email,
      },
    });
    if (shouldSkipExistingCase({ existingCase, session })) {
      return res.json({
        success: true,
        skipped: true,
        reply: 'This email belongs to an existing client lead. The intake assistant does not reply and does not create a new lead.',
        replies: ['This email belongs to an existing client lead. The intake assistant does not reply and does not create a new lead.'],
        session,
        sentEmail: false,
      });
    }
    if (shouldSkipExistingCaseFollowUp({
      inbound: {
        subject: playgroundInbound?.subject || req.body.subject,
        message: playgroundInbound?.message || '',
      },
      session,
    })) {
      return res.json({
        success: true,
        skipped: true,
        reply: 'This email asks about an existing case or update. The intake assistant does not reply and does not create a new lead.',
        replies: ['This email asks about an existing case or update. The intake assistant does not reply and does not create a new lead.'],
        session,
        sentEmail: false,
      });
    }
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
      alreadyIntroduced: conversationAlreadyIntroduced(messages, session),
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
    let replies = null;
    const inboundForTransfer = [...messages].reverse().find((row) => String(row?.direction || '') === 'in');
    const emailOfficeDeclined = shouldDeclineEmailOfficeCategory(referralDecision);
    const emailPartnerReferral = shouldSendEmailPartnerReferral(referralDecision);
    const transferSmallWithoutMeeting = !emailOfficeDeclined && !emailPartnerReferral && shouldTransferSmallWithoutMeeting({
      categories,
      categoryId,
      classificationStatus: nextSession.classification_status,
      confidence: output.classification.confidence,
    });
    if (emailOfficeDeclined) {
      reply = resolveOfficeDeclineReply(reply, nextSession.language || output.intake.language);
    } else if (emailPartnerReferral) {
      const referralReply = await resolveEmailPartnerReferralReply({
        templateIds: emailPartnerReferral.templateIds,
        language: nextSession.language || output.intake.language,
        clientName: resolveEmailClientName({
          senderName: inboundForTransfer?.sender_name,
          senderEmail: inboundForTransfer?.sender_email,
          inboundText: inboundForTransfer?.message || '',
          modelName: output.intake.clientName,
          sessionName: nextSession.client_name,
        }),
      });
      if (!referralReply?.reply) {
        return res.status(400).json({ success: false, error: 'Partner referral email template is missing', sentEmail: false });
      }
      reply = referralReply.reply;
      replies = referralReply.replies;
      output.partnerReferralEmailTemplateId = referralReply.templateId;
      nextSession.partner_referral_sent_at = new Date().toISOString();
      if (shouldCreatePartnerReferralLead({ ...referralDecision, channel: 'email' })) {
        const lead = await ensurePartnerReferralLead({
          conversation: { id: 'playground', sender_email: inboundForTransfer?.sender_email || 'playground@example.com' },
          session: nextSession,
          messages,
          categoryName: (categories.find((row) => Number(row.id) === Number(categoryId)) || {}).name || null,
          senderEmail: inboundForTransfer?.sender_email,
          persist: false,
        });
        if (lead?.leadId) nextSession.intake_created_lead_id = lead.leadId;
      }
    } else if (transferSmallWithoutMeeting) {
      output.smallWithoutMeetingTransfer = true;
      output.enoughInformation = true;
      output.intakeStatus = 'ready_for_review';
      nextSession.lifecycle = 'ready_for_review';
      reply = smallWithoutMeetingTransferReply({
        language: replyLanguage(nextSession, inboundForTransfer?.message || reply),
        clientName: resolveEmailClientName({
          senderName: inboundForTransfer?.sender_name,
          senderEmail: inboundForTransfer?.sender_email,
          inboundText: inboundForTransfer?.message || '',
          modelName: output.intake.clientName,
          sessionName: nextSession.client_name,
        }),
        alreadyIntroduced: conversationAlreadyIntroduced(messages, nextSession),
        subject: inboundForTransfer?.subject || req.body.subject,
        senderEmail: inboundForTransfer?.sender_email,
        inboundText: inboundForTransfer?.message || '',
      });
      const lead = await ensureSmallWithoutMeetingLead({
        conversation: { id: 'playground', sender_email: inboundForTransfer?.sender_email || 'playground@example.com' },
        session: nextSession,
        messages,
        categoryName: (categories.find((row) => Number(row.id) === Number(categoryId)) || {}).name || null,
        senderEmail: inboundForTransfer?.sender_email,
        persist: false,
      });
      if (lead?.leadId) nextSession.intake_created_lead_id = lead.leadId;
    } else {
      const inbound = [...messages].reverse().find((row) => String(row?.direction || '') === 'in');
      const categoryName = (categories.find((row) => Number(row.id) === Number(categoryId)) || {}).name || null;
      const clearEnough = emailLooksClearEnough({
        output,
        categoryName,
        inboundText: inbound?.message || '',
        categoryConfig,
        categories,
        messages,
      });
      if (clearEnough) {
        output.enoughInformation = true;
        output.intakeStatus = 'ready_for_review';
        if (output.eligibilityPlausible !== false) output.eligibilityPlausible = true;
        nextSession.lifecycle = 'ready_for_review';
        reply = shapeClearEmailIntakeReply({
          output,
          language: replyLanguage(nextSession, inbound?.message || reply),
          alreadyIntroduced: conversationAlreadyIntroduced(messages, nextSession),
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
        const alreadyBooking = clientAskedToBookMeeting(inbound?.message || '')
          || clientAskedForConsultation(inbound?.message || '')
          || inboundLooksLikeMeetingDetail(inbound?.message || '');
        if (!alreadyBooking) {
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
          reply = ensureEmailMeetingInterestAsk(
            reply,
            replyLanguage(nextSession, inbound?.message || reply),
          );
        }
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
      if (typeof crm.reply === 'string' && crm.reply.trim()) {
        reply = !clearEnough && questionState.phase === 'collecting'
          ? combineEmailIntakeAndMeeting(modelReply, crm.reply)
          : crm.reply;
      } else if (typeof crm.reply === 'string' && !crm.meeting?.booked) {
        reply = stripModelBookingConfirm(modelReply);
        if (!String(reply || '').trim()) {
          reply = meetingDateTimeQuestion(replyLanguage(nextSession, inbound?.message || ''));
        }
      }
      if (crm.session) Object.assign(nextSession, crm.session);
    }

    const latestInbound = [...messages].reverse().find((row) => String(row?.direction || '') === 'in');
    if (!transferSmallWithoutMeeting && !emailOfficeDeclined && !emailPartnerReferral) {
      reply = ensureEmailDocumentAcknowledgement(
        reply,
        latestInbound?.message || '',
        replyLanguage(nextSession, latestInbound?.message || reply),
        { messages },
      );
      reply = ensureEmailClientGreeting(reply, {
        language: replyLanguage(nextSession, latestInbound?.message || reply),
        alreadyIntroduced: conversationAlreadyIntroduced(messages, nextSession),
        senderName: latestInbound?.sender_name,
        senderEmail: latestInbound?.sender_email,
        inboundText: latestInbound?.message || '',
        modelName: output.intake.clientName,
        sessionName: nextSession.client_name,
      });
      reply = applyEmailKeywordBold(polishEmailIntakeReply(tidyEmailIntakeReply(reply)));
      if (!nextSession.intake_meeting_id) {
        reply = stripModelBookingConfirm(reply);
      }
    }
    const subject = transferSmallWithoutMeeting
      ? forwardSubject(req.body.subject || latestInbound?.subject || messages.find((row) => row.subject)?.subject)
      : replySubject(req.body.subject || messages.find((row) => row.subject)?.subject);
    res.json({
      success: true,
      output: { ...output, reply },
      reply,
      replies: replies || [reply],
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
