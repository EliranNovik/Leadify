const store = require('./emailIntakeStore');
const { callIntakeModel } = require('./whatsappIntakeWorker');
const { sendIntakeEmail } = require('./emailIntakeSend');
const { validateStructuredOutput, messageLooksLikeOptOut, completenessScore } = require('../lib/whatsappIntakeValidate');
const { nextLifecycleAfterModel, canCreateCopilotSuggestion, canSendAutomatedReply } = require('../lib/whatsappIntakeLifecycle');
const { conversationAlreadyIntroduced, conversationAlreadyMentionedLegalReview, intakeQuestionState } = require('../lib/whatsappIntakeFormat');
const {
  combineEmailIntakeAndMeeting,
  emailLooksClearEnough,
  ensureEmailFollowUpQuestions,
  ensureEmailMeetingInterestAsk,
  inboundLooksLikeMeetingDetail,
  selectCurrentEmailIntakeMessages,
  shapeClearEmailIntakeReply,
  replyLanguage,
  resolveEmailClientName,
  ensureEmailClientGreeting,
} = require('../lib/emailIntakeFormat');
const {
  TEST_NEW_INQUIRY_SOURCE,
  shouldRestartTestInquiry,
} = require('../lib/whatsappIntakeNewInquiry');
const { ensureEmailDocumentAcknowledgement } = require('../lib/emailIntakeAttachments');
const {
  prepareEmailIntakeAttachments,
  fileEmailIntakeAttachmentsToLead,
} = require('./emailIntakeAttachmentService');
const { runIntakeCrmActions } = require('./whatsappIntakeCrmActions');
const { clientAskedToBookMeeting, clientAskedForConsultation } = require('../lib/whatsappIntakeActions');
const { createEmailIntakeLead, ensureSmallWithoutMeetingLead, ensurePartnerReferralLead } = require('./emailIntakeLeadService');
const { resumeEmailAfterWhatsAppPause } = require('./emailWhatsAppContinueService');
const {
  datasetForEmail,
  automationModeForEmail,
  isAuthorizedTestEmail,
} = require('../lib/emailIntakeTestMode');
const {
  normalizeEmail,
  heuristicSkipReason,
  shouldReplyToEmail,
  isOfficeInboxEmail,
} = require('../lib/emailIntakeRelevance');
const { shouldSkipExistingCase, shouldSkipExistingCaseFollowUp } = require('../lib/emailIntakeExistingCase');
const { findExistingCaseForInbound } = require('./emailIntakeExistingCaseService');
const {
  shouldSendEmailPartnerReferral,
  shouldDeclineEmailOfficeCategory,
  shouldCreatePartnerReferralLead,
  resolveOfficeDeclineReply,
  ensurePartnerReferralExplanation,
} = require('../lib/whatsappIntakePartnerReferral');
const { resolveEmailPartnerReferralReply } = require('./emailIntakePartnerReferralService');
const {
  isAlwaysVisibleEmailLeadsSender,
  isOnOrAfterAlwaysVisibleTestCutoff,
} = require('../lib/emailLeadsTestSenders');
const {
  shouldTransferSmallWithoutMeeting,
  smallWithoutMeetingTransferReply,
  smallWithoutMeetingRecipients,
  forwardSubject,
} = require('../lib/emailIntakeSmallWithoutMeeting');

async function ensureSession(conversation) {
  const session = await store.getActiveSession(conversation.id);
  if (session) return session;
  const latest = await store.getLatestSession(conversation.id);
  if (latest && (latest.lifecycle === 'ineligible' || latest.lifecycle === 'opted_out')) {
    return latest;
  }
  return store.createSession(conversation, {
    landing_source: 'email',
    client_name: null,
  });
}

async function restartTestInquirySession(conversation, session, latestInbound) {
  await store.closeSession(session.id, TEST_NEW_INQUIRY_SOURCE);
  await store.invalidatePendingSuggestions(session.id, TEST_NEW_INQUIRY_SOURCE);
  const startedAt = latestInbound?.sent_at || new Date().toISOString();
  return store.createSession(conversation, {
    landing_source: TEST_NEW_INQUIRY_SOURCE,
    client_name: null,
    created_at: startedAt,
    last_inbound_at: startedAt,
  });
}

async function skipWithoutReply({ job, session, conversation, dataset, reason, classification }) {
  if (session && !['human_owned', 'paused', 'opted_out', 'closed'].includes(session.lifecycle)) {
    await store.updateSession(session.id, {
      lifecycle: classification === 'unrelated' ? 'ineligible' : session.lifecycle,
      classification_status: classification || session.classification_status,
      skip_reason: reason,
    });
  }
  if (session) await store.invalidatePendingSuggestions(session.id, reason);
  await store.writeAudit({
    conversation_id: conversation?.id || null,
    session_id: session?.id || null,
    dataset,
    action: 'skipped_no_reply',
    detail: { reason, classification: classification || null },
  });
  await store.finishJob(job.id, 'succeeded');
}

async function processInboundJob(job) {
  const config = await store.loadConfig();
  const senderEmail = normalizeEmail(job.payload?.senderEmail);
  const dataset = datasetForEmail(senderEmail, config);
  if (!senderEmail) {
    await store.finishJob(job.id, 'cancelled', 'missing_sender');
    return;
  }
  if (job.dataset !== dataset) {
    await store.finishJob(job.id, 'cancelled', 'dataset_mismatch');
    return;
  }

  const conversation = await store.getOrCreateConversation(senderEmail, dataset);
  let session = await ensureSession(conversation);
  let messages = await store.loadConversationMessages(senderEmail);
  messages = await prepareEmailIntakeAttachments(messages, { model: config.model });
  const latestInbound = [...messages].reverse().find((row) => row.direction === 'in');
  const inboundText = latestInbound?.message || '';
  const attempts = Number(job.attempt_count || 0);
  const retryLimit = Number(job.retry_limit || 5);
  if (latestInbound && latestInbound.bodyReady === false && attempts < retryLimit) {
    throw new Error('email_body_not_ready');
  }
  const latestOutbound = [...messages].reverse().find((row) => row.direction === 'out');
  if (
    latestInbound
    && latestOutbound
    && new Date(latestOutbound.sent_at).getTime() >= new Date(latestInbound.sent_at).getTime()
  ) {
    await store.finishJob(job.id, 'succeeded');
    return;
  }

  if (messageLooksLikeOptOut(inboundText, config.opt_out_phrases)) {
    await store.updateSession(session.id, { lifecycle: 'opted_out' });
    await store.invalidatePendingSuggestions(session.id, 'opt_out');
    await store.finishJob(job.id, 'succeeded');
    return;
  }

  if (session.lifecycle === 'paused' && session.handover_reason === 'continued_on_whatsapp') {
    session = await resumeEmailAfterWhatsAppPause(conversation, session);
  }
  if (shouldRestartTestInquiry({
    testPhone: isAuthorizedTestEmail(senderEmail, config),
    session,
    inboundText,
  })) {
    session = await restartTestInquirySession(conversation, session, latestInbound);
  }
  messages = selectCurrentEmailIntakeMessages(messages, session);

  const existingCase = await findExistingCaseForInbound({
    senderEmail,
    inbound: latestInbound,
  });
  if (shouldSkipExistingCase({
    existingCase,
    session,
    testEmail: isAuthorizedTestEmail(senderEmail, config),
  })) {
    await skipWithoutReply({
      job,
      session,
      conversation,
      dataset,
      reason: 'existing_case',
      classification: session.classification_status,
    });
    return;
  }
  if (shouldSkipExistingCaseFollowUp({ inbound: latestInbound, session })) {
    await skipWithoutReply({
      job,
      session,
      conversation,
      dataset,
      reason: 'existing_case_follow_up',
      classification: session.classification_status,
    });
    return;
  }
  if (session.lifecycle === 'human_owned' || session.lifecycle === 'paused') {
    await store.finishJob(job.id, 'succeeded');
    return;
  }

  const employeeLeadId = session.intake_created_lead_id || conversation.lead_id || null;
  if (employeeLeadId) {
    const { stopIntakeIfEmployeeInteracted } = require('./whatsappIntakeEmployeeGuard');
    const takeover = await stopIntakeIfEmployeeInteracted({ leadId: employeeLeadId });
    if (takeover.stopped) {
      await store.finishJob(job.id, 'succeeded');
      return;
    }
  }
  if (['closed', 'opted_out', 'ineligible'].includes(session.lifecycle) && !isAuthorizedTestEmail(senderEmail, config)) {
    await store.finishJob(job.id, 'succeeded');
    return;
  }

  const mode = automationModeForEmail(senderEmail, config);
  if (mode === 'disabled') {
    await store.invalidatePendingSuggestions(session.id, 'automation_disabled');
    await store.finishJob(job.id, 'succeeded');
    return;
  }

  const heuristicReason = heuristicSkipReason({
    sender_email: senderEmail,
    subject: latestInbound?.subject,
    body_html: latestInbound?.message,
    body_preview: latestInbound?.message,
  });
  if (heuristicReason && !session.inquiry_summary) {
    await skipWithoutReply({
      job,
      session,
      conversation,
      dataset,
      reason: heuristicReason,
      classification: 'unrelated',
    });
    return;
  }

  const categories = await store.loadActiveCategories();
  const categoryConfig = await store.loadCategoryConfig();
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
    conversationMessageIds: messages.map((row) => row.id),
    alreadyIntroduced: conversationAlreadyIntroduced(messages, session),
    alreadyMentionedLegalReview: conversationAlreadyMentionedLegalReview(messages),
    phase: questionState.phase,
    remainingQuestions: questionState.remainingQuestions,
    language: questionState.language,
    channel: 'email',
  });
  if (!validated.ok) throw new Error(validated.error);

  const output = validated.value;
  const overrideId = session.category_override_id;
  const categoryId = overrideId || output.classification.categoryId;
  const required = [
    ...(config.completion_required_fields || []),
    ...((categoryConfig.find((row) => Number(row.category_id) === Number(categoryId)) || {}).required_information || []),
  ];

  const replyAllowed = shouldReplyToEmail({
    heuristicReason: null,
    classificationStatus: overrideId ? 'matched' : output.classification.status,
    shouldReply: output.shouldReply,
  });

  if (!replyAllowed) {
    await skipWithoutReply({
      job,
      session,
      conversation,
      dataset,
      reason: output.skipReason || 'unrelated',
      classification: 'unrelated',
    });
    return;
  }

  const categoryName = (categories.find((row) => Number(row.id) === Number(categoryId)) || {}).name || null;
  const transferSmallWithoutMeeting = shouldTransferSmallWithoutMeeting({
    categories,
    categoryId,
    classificationStatus: overrideId ? 'matched' : output.classification.status,
    confidence: output.classification.confidence,
  });
  const clearEnough = transferSmallWithoutMeeting || emailLooksClearEnough({
    output,
    categoryName,
    inboundText,
    categoryConfig,
    categories,
    messages,
  });
  if (clearEnough) {
    output.enoughInformation = true;
    output.intakeStatus = 'ready_for_review';
    if (output.eligibilityPlausible !== false) output.eligibilityPlausible = true;
  }

  const nextLifecycle = nextLifecycleAfterModel(session.lifecycle, output);
  const updated = await store.updateSession(session.id, {
    lifecycle: nextLifecycle,
    classification_status: overrideId ? 'matched' : output.classification.status,
    category_id: categoryId,
    confidence: output.classification.confidence,
    client_name: resolveEmailClientName({
      senderName: latestInbound?.sender_name,
      senderEmail: latestInbound?.sender_email || senderEmail,
      inboundText,
      modelName: output.intake.clientName,
      sessionName: session.client_name,
    }) || session.client_name || null,
    language: require('../lib/intakeReplyLanguage').resolveIntakeLanguage({
      messages,
      sessionLanguage: session.language,
      modelLanguage: output.intake.language,
      inboundText,
    }) || session.language,
    inquiry_summary: output.intake.summary || session.inquiry_summary,
    desired_outcome: output.intake.desiredOutcome || session.desired_outcome,
    jurisdiction: output.intake.jurisdiction || session.jurisdiction,
    confirmed_facts: output.intake.confirmedFacts,
    assumed_facts: output.intake.assumedFacts,
    missing_information: output.intake.missingInformation,
    important_dates: output.intake.importantDates,
    urgency: output.urgency,
    requires_human: output.requiresHuman,
    handover_reason: output.handoverReason,
    last_inbound_at: latestInbound?.sent_at || session.last_inbound_at,
    last_processed_message_id: latestInbound?.message_id || session.last_processed_message_id,
    completeness: completenessScore({
      inquiry_summary: output.intake.summary,
      desired_outcome: output.intake.desiredOutcome,
      jurisdiction: output.intake.jurisdiction,
      client_name: output.intake.clientName,
    }, required),
    generation: Number(session.generation || 1) + 1,
    skip_reason: null,
  });

  await store.invalidatePendingSuggestions(session.id, 'newer_model_turn');

  const referralDecision = {
    session: updated,
    classification: {
      status: updated.classification_status,
      categoryId: updated.category_id,
      confidence: updated.confidence,
    },
    overrideId,
    categoryId,
    categoryConfig,
  };
  const emailOfficeDeclined = shouldDeclineEmailOfficeCategory(referralDecision);
  const emailPartnerReferral = shouldSendEmailPartnerReferral(referralDecision);
  if (emailOfficeDeclined) {
    output.reply = resolveOfficeDeclineReply(
      output.reply,
      updated.language || output.intake.language,
    );
  } else if (emailPartnerReferral) {
    output.reply = ensurePartnerReferralExplanation(
      output.reply,
      updated.language || output.intake.language,
    );
    const referralReply = await resolveEmailPartnerReferralReply({
      templateIds: emailPartnerReferral.templateIds,
      language: updated.language || output.intake.language,
      clientName: resolveEmailClientName({
        senderName: latestInbound?.sender_name,
        senderEmail: latestInbound?.sender_email || senderEmail,
        inboundText,
        modelName: output.intake.clientName,
        sessionName: updated.client_name,
      }),
    });
    if (!referralReply?.reply) throw new Error('Partner referral email template is missing');
    output.reply = referralReply.reply;
    output.partnerReferralEmailTemplateId = referralReply.templateId;
    output.partnerReferralReplies = referralReply.replies;
  } else if (transferSmallWithoutMeeting) {
    output.smallWithoutMeetingTransfer = true;
    output.reply = smallWithoutMeetingTransferReply({
      language: replyLanguage(updated, inboundText),
      clientName: resolveEmailClientName({
        senderName: latestInbound?.sender_name,
        senderEmail: latestInbound?.sender_email || senderEmail,
        inboundText,
        modelName: output.intake.clientName,
        sessionName: updated.client_name,
      }),
      alreadyIntroduced: conversationAlreadyIntroduced(messages, session),
      subject: latestInbound?.subject,
      senderEmail,
      inboundText,
    });
  }

  const skipIntakeShaping = transferSmallWithoutMeeting || emailOfficeDeclined || Boolean(emailPartnerReferral);
  if (!skipIntakeShaping && clearEnough) {
    output.reply = shapeClearEmailIntakeReply({
      output,
      language: replyLanguage(updated, inboundText),
      alreadyIntroduced: conversationAlreadyIntroduced(messages, session),
      categoryName,
      clientName: resolveEmailClientName({
        senderName: latestInbound?.sender_name,
        senderEmail: latestInbound?.sender_email || senderEmail,
        inboundText,
        modelName: output.intake.clientName,
        sessionName: updated.client_name,
      }),
    });
  } else if (!skipIntakeShaping) {
    const alreadyBooking = clientAskedToBookMeeting(inboundText)
      || clientAskedForConsultation(inboundText)
      || inboundLooksLikeMeetingDetail(inboundText);
    if (!alreadyBooking) {
      output.reply = ensureEmailFollowUpQuestions(output.reply, {
        inboundText,
        categoryName,
        categoryConfig,
        categoryId,
        missingInformation: output.intake.missingInformation,
        language: replyLanguage(updated, inboundText),
        clearEnough,
        phase: questionState.phase,
      });
      output.reply = ensureEmailMeetingInterestAsk(
        output.reply,
        replyLanguage(updated, inboundText),
      );
    }
  }
  const modelReply = output.reply;
  if (emailOfficeDeclined) {
    // Toggle on with no email template: the office does not work this category, so no lead is opened.
  } else if (emailPartnerReferral || shouldCreatePartnerReferralLead({ ...referralDecision, channel: 'email' })) {
    const persistCrm = dataset === 'production' || isAuthorizedTestEmail(senderEmail, config);
    if (persistCrm) {
      try {
        const lead = await ensurePartnerReferralLead({
          conversation,
          session: updated,
          messages,
          categoryName,
          senderEmail,
          persist: true,
        });
        if (lead?.leadId && lead.skipped !== 'existing_case') {
          updated.intake_created_lead_id = lead.leadId;
        }
      } catch (error) {
        console.warn('Email intake could not create the partner referral lead:', error.message || error);
      }
    }
  } else if (transferSmallWithoutMeeting) {
    const persistCrm = dataset === 'production' || isAuthorizedTestEmail(senderEmail, config);
    if (persistCrm) {
      try {
        const lead = await ensureSmallWithoutMeetingLead({
          conversation,
          session: updated,
          messages,
          categoryName,
          senderEmail,
          persist: true,
        });
        if (lead?.leadId && lead.skipped !== 'existing_case') {
          updated.intake_created_lead_id = lead.leadId;
        } else if (!lead?.leadId) {
          console.warn('Email intake Small without meeting lead was not created');
        }
      } catch (error) {
        console.warn('Email intake could not create the Small without meeting lead:', error.message || error);
      }
    }
  } else {
    const persistCrm = dataset === 'production' || isAuthorizedTestEmail(senderEmail, config);
    const crm = await runIntakeCrmActions({
      conversation,
      session: updated,
      output,
      phone: null,
      messages,
      inboundText,
      categoryConfig,
      categoryName,
      persist: persistCrm && mode === 'autopilot',
      prepareOnly: mode !== 'autopilot',
      channel: 'email',
      sessionStore: store,
      createLead: createEmailIntakeLead,
    });
    if (crm.session?.intake_created_lead_id) {
      updated.intake_created_lead_id = crm.session.intake_created_lead_id;
    }
    if (crm.session?.intake_meeting_id) {
      updated.intake_meeting_id = crm.session.intake_meeting_id;
    }
    const intakeActions = require('../lib/whatsappIntakeActions');
    if (typeof crm.reply === 'string' && crm.reply.trim()) {
      output.reply = !clearEnough && questionState.phase === 'collecting'
        ? combineEmailIntakeAndMeeting(modelReply, crm.reply)
        : crm.reply;
    } else if (typeof crm.reply === 'string' && !crm.meeting?.booked) {
      output.reply = crm.slots?.length
        ? intakeActions.meetingAvailabilityReply(replyLanguage(updated, inboundText), { offers: crm.slots })
        : intakeActions.stripModelBookingConfirm(modelReply);
      if (!String(output.reply || '').trim()) {
        output.reply = intakeActions.meetingDateTimeQuestion(replyLanguage(updated, inboundText));
      }
    }
    if (persistCrm && mode === 'autopilot' && updated.intake_created_lead_id) {
      try {
        await fileEmailIntakeAttachmentsToLead({
          senderEmail,
          leadId: updated.intake_created_lead_id,
          messages,
        });
      } catch (error) {
        console.warn('Email intake could not file attachments on the lead:', error.message || error);
      }
    }
  }
  if (!skipIntakeShaping) {
    output.reply = ensureEmailDocumentAcknowledgement(output.reply, inboundText, replyLanguage(updated, inboundText), { messages });
    output.reply = ensureEmailClientGreeting(output.reply, {
      language: replyLanguage(updated, inboundText),
      alreadyIntroduced: conversationAlreadyIntroduced(messages, session),
      senderName: latestInbound?.sender_name,
      senderEmail: latestInbound?.sender_email || senderEmail,
      inboundText,
      modelName: output.intake.clientName,
      sessionName: updated.client_name,
    });
    output.reply = require('../lib/emailIntakeFormat').polishEmailIntakeReply(
      require('../lib/emailIntakeFormat').tidyEmailIntakeReply(output.reply),
    );
    if (!updated.intake_meeting_id) {
      output.reply = require('../lib/whatsappIntakeActions').stripModelBookingConfirm(output.reply);
    }
  }

  if (canCreateCopilotSuggestion(updated.lifecycle) && (mode === 'copilot' || updated.lifecycle === 'paused')) {
    await require('../config/supabase').from('email_intake_suggestions').insert({
      session_id: updated.id,
      conversation_id: conversation.id,
      dataset,
      generation: updated.generation,
      reply_text: output.reply,
      structured_output: output.partnerReferralEmailTemplateId
        ? { ...output, partnerReferralEmailTemplateId: output.partnerReferralEmailTemplateId }
        : output,
      status: 'pending',
      source_message_ids: messages.map((row) => row.id),
    });
  }

  if (mode === 'autopilot' && canSendAutomatedReply(updated.lifecycle)) {
    const transferRecipients = transferSmallWithoutMeeting && !emailOfficeDeclined && !emailPartnerReferral
      ? smallWithoutMeetingRecipients(senderEmail)
      : null;
    const sent = await sendIntakeEmail({
      conversation,
      session: updated,
      senderEmail,
      reply: output.reply,
      subject: latestInbound?.subject,
      sendKind: 'autopilot',
      config,
      inboundKey: `${latestInbound?.sent_at || ''}:${inboundText}`,
      ...(transferRecipients
        ? {
          to: transferRecipients.to,
          cc: transferRecipients.cc,
          skipWhatsAppContinue: true,
          subjectOverride: forwardSubject(latestInbound?.subject),
        }
        : emailPartnerReferral
          ? { skipWhatsAppContinue: true }
          : {}),
    });
    if (!sent?.ok) throw new Error(sent?.error || 'Email intake reply failed');
    if (transferSmallWithoutMeeting && !emailOfficeDeclined && !emailPartnerReferral) {
      await store.updateSession(updated.id, {
        lifecycle: 'human_owned',
        requires_human: true,
        handover_reason: 'transferred_small_without_meeting',
      });
    } else if (emailPartnerReferral && output.partnerReferralEmailTemplateId) {
      await store.updateSession(updated.id, {
        partner_referral_sent_at: new Date().toISOString(),
        partner_referral_template_id: output.partnerReferralEmailTemplateId,
        lifecycle: 'ready_for_review',
        requires_human: true,
        handover_reason: 'partner_referral',
      });
    }
  }

  await store.writeAudit({
    conversation_id: conversation.id,
    session_id: updated.id,
    dataset,
    action: 'model_turn',
    detail: { mode, classification: updated.classification_status, lifecycle: updated.lifecycle },
    model_version: config.model,
    prompt_version: config.prompt_version,
    config_version: config.config_version,
  });

  await store.finishJob(job.id, 'succeeded');
}

async function processClaimedJob(job) {
  try {
    if (job.job_type === 'playground') {
      await store.finishJob(job.id, 'succeeded');
      return;
    }
    await processInboundJob(job);
  } catch (error) {
    await store.requeueJob(job, error.message || String(error));
  }
}

async function enqueueOfficeEmailIntake(row) {
  if (!row || String(row.direction || '').toLowerCase() === 'outgoing') return null;
  if (!isOfficeInboxEmail(row)) return null;
  const senderEmail = normalizeEmail(row.sender_email);
  if (!senderEmail) return null;
  if (isAlwaysVisibleEmailLeadsSender(senderEmail) && !isOnOrAfterAlwaysVisibleTestCutoff(row.sent_at)) {
    return null;
  }

  const config = await store.loadConfig();
  const dataset = datasetForEmail(senderEmail, config);
  const mode = automationModeForEmail(senderEmail, config);
  if (mode === 'disabled') return null;

  const idempotencyKey = `inbound:${dataset}:${row.message_id || row.id}`;
  if (await store.findJobByKey(idempotencyKey)) return null;
  const contentKey = `inbound-content:${dataset}:${senderEmail}:${row.sent_at || ''}:${String(row.body_preview || row.subject || '').replace(/\s+/g, ' ').trim().slice(0, 180)}`;
  if (await store.findJobByKey(contentKey)) return null;
  const conversation = await store.getOrCreateConversation(senderEmail, dataset);
  const session = await ensureSession(conversation);
  return store.enqueueJob({
    conversationId: conversation.id,
    sessionId: session.id,
    dataset,
    idempotencyKey: contentKey,
    payload: {
      senderEmail,
      emailId: row.id,
      messageId: row.message_id || null,
      subject: row.subject || null,
      messageKey: idempotencyKey,
    },
    availableAt: new Date(Date.now() + Number(config.debounce_ms || 4000)).toISOString(),
    retryLimit: config.job_retry_limit,
  });
}

async function enqueueRecentOfficeInbound() {
  const config = await store.loadConfig();
  const productionOn = Boolean(config.enabled) && config.mode !== 'disabled';
  if (!productionOn && !config.test_mode_enabled) return 0;
  const rows = await store.loadRecentOfficeInbound(config.lookback_hours);
  let queued = 0;
  for (const row of rows) {
    const job = await enqueueOfficeEmailIntake(row);
    if (job) queued += 1;
  }
  return queued;
}

async function handleManualStaffSend(senderEmail) {
  const config = await store.loadConfig();
  const sender = normalizeEmail(senderEmail);
  if (!sender) return;
  const dataset = datasetForEmail(sender, config);
  const conversation = await store.getOrCreateConversation(sender, dataset);
  const session = await store.getActiveSession(conversation.id);
  if (!session) return;
  await store.invalidatePendingSuggestions(session.id, 'human_takeover');
  await store.cancelOpenJobs(conversation.id, 'human_takeover');
  if (!['opted_out', 'closed', 'ineligible'].includes(session.lifecycle)) {
    await store.updateSession(session.id, { lifecycle: 'human_owned' });
  }
}

module.exports = {
  processInboundJob,
  processClaimedJob,
  enqueueOfficeEmailIntake,
  enqueueRecentOfficeInbound,
  handleManualStaffSend,
};
