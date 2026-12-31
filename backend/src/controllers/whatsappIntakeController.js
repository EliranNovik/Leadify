const supabase = require('../config/supabase');
const store = require('../services/whatsappIntakeStore');
const { callIntakeModel, extractJson } = require('../services/whatsappIntakeWorker');
const { sendIntakeText, sendIntakeTemplate, loadActiveTemplates } = require('../services/whatsappIntakeSend');
const { expandAddedEmailTemplateFamilies } = require('../lib/emailTemplateFamilies');
const { validateStructuredOutput } = require('../lib/whatsappIntakeValidate');
const { canonicalWhatsAppPhone } = require('../lib/whatsappPhone');
const { conversationAlreadyIntroduced, conversationAlreadyMentionedLegalReview, conversationAlreadyMentionedMeetingCost, intakeQuestionState } = require('../lib/whatsappIntakeFormat');
const {
  shouldSendPartnerReferral,
  shouldDeclineOfficeCategory,
  shouldCreatePartnerReferralLead,
  pickPartnerReferralTemplate,
  resolveOfficeDeclineReply,
  ensurePartnerReferralExplanation,
} = require('../lib/whatsappIntakePartnerReferral');
const { runIntakeCrmActions } = require('../services/whatsappIntakeCrmActions');
const { ensurePartnerReferralLead, ensureSmallWithoutMeetingLead } = require('../services/whatsappIntakeLeadService');
const {
  isSmallWithoutMeetingCategory,
  shouldHandleWhatsAppSmallWithoutMeeting,
  remainingWhatsAppSmallWithoutMeetingQuestions,
  shapeWhatsAppSmallWithoutMeetingReply,
} = require('../lib/whatsappIntakeSmallWithoutMeeting');
const { intakeMessageText } = require('../lib/whatsappIntakeMedia');
const {
  authorizedTestPhones,
  datasetForPhone,
  isAuthorizedTestPhone,
  automationModeForPhone,
  serializeTestPhones,
} = require('../lib/whatsappIntakeTestMode');
const { DEFAULT_SYSTEM_PROMPT } = require('../lib/whatsappIntakeDefaults');
const { enrichIntakeActivity } = require('../lib/whatsappIntakeActivity');
const { collectTemplateIds, keepWebhookLeadState, mergeIntakeFacts } = require('../lib/whatsappWebhookLeadIntake');

function publicRuntime(config) {
  const testPhones = authorizedTestPhones(config);
  return {
    enabled: Boolean(config.enabled),
    mode: config.mode,
    testModeEnabled: Boolean(config.test_mode_enabled),
    testPhones,
    testPhone: testPhones[0] || '',
    testMode: config.test_mode,
    productionAutomationDisabled: !config.enabled || config.mode === 'disabled',
  };
}

function testConversationFromMessages(phone, messages) {
  if (!messages.length) return null;
  const latest = messages[messages.length - 1];
  const latestInbound = [...messages].reverse().find((row) => row.direction === 'in') || latest;
  const inboundName = String(latestInbound.sender_name || '').trim();
  return {
    id: latest.id,
    phone_number: phone,
    stored_phone_number: latest.phone_number || phone,
    sender_name: inboundName && inboundName.toLowerCase() !== 'intake assistant' ? inboundName : phone,
    message: latest.message || latest.caption || '',
    message_count: messages.length,
    unread_count: messages.filter((row) => row.direction === 'in' && !row.is_read).length,
    last_message_at: latest.sent_at,
    profile_picture_url: latest.profile_picture_url || latestInbound.profile_picture_url || null,
    is_connected: false,
    lead_id: latest.lead_id || latestInbound.lead_id || null,
    legacy_id: latest.legacy_id || latestInbound.legacy_id || null,
  };
}

async function loadSessionBundle(phone, config) {
  const canonical = canonicalWhatsAppPhone(phone);
  if (!canonical) return null;
  const dataset = datasetForPhone(canonical, config);
  const conversation = await store.getOrCreateConversation(canonical, dataset);
  const session = await store.getActiveSession(conversation.id);
  let suggestion = null;
  if (session) {
    const { data } = await supabase
      .from('whatsapp_intake_suggestions')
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
    testConversation: isAuthorizedTestPhone(canonical, config),
    automationMode: automationModeForPhone(canonical, config),
    productionAutomationDisabled: !config.enabled || config.mode === 'disabled',
  };
}

exports.getRuntime = async (req, res) => {
  try {
    const config = await store.loadConfig();
    res.json({ success: true, runtime: publicRuntime(config) });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
};

exports.getTestConversation = async (req, res) => {
  try {
    const config = await store.loadConfig();
    const phones = authorizedTestPhones(config);
    const conversations = [];
    for (const phone of phones) {
      const messages = await store.loadConversationMessages(phone);
      const conversation = testConversationFromMessages(phone, messages);
      if (conversation) conversations.push(conversation);
    }
    res.json({
      success: true,
      conversations,
      conversation: conversations[0] || null,
    });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
};

exports.getSession = async (req, res) => {
  try {
    const config = await store.loadConfig();
    const bundle = await loadSessionBundle(req.query.phone, config);
    if (!bundle) return res.status(400).json({ success: false, error: 'Phone is required' });
    const categories = await store.loadActiveCategories();
    res.json({ success: true, ...bundle, categories });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
};

exports.getAdminConfig = async (req, res) => {
  try {
    const config = await store.loadConfig();
    const categories = await store.loadActiveCategories();
    const categoryConfig = await store.loadCategoryConfig();
    const sources = await store.loadActiveLeadSources();
    const sourceConfig = await store.loadSourceConfig();
    const { data: failedJobs } = await supabase
      .from('whatsapp_intake_jobs')
      .select('*')
      .eq('status', 'failed')
      .order('updated_at', { ascending: false })
      .limit(80);
    const { data: audit } = await supabase
      .from('whatsapp_intake_audit')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(300);
    const testPhones = authorizedTestPhones({ ...config, test_mode_enabled: true });
    const activity = await enrichIntakeActivity(supabase, {
      failedJobs: failedJobs || [],
      audit: audit || [],
    });
    res.json({
      success: true,
      config: {
        ...config,
        system_prompt: config.system_prompt || DEFAULT_SYSTEM_PROMPT,
        test_phones: testPhones,
        test_phone: testPhones.join('\n'),
      },
      categories,
      categoryConfig,
      sources,
      sourceConfig,
      failedJobs: activity.failedJobs,
      audit: activity.audit,
    });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
};

exports.saveAdminConfig = async (req, res) => {
  try {
    const allowed = [
      'enabled', 'mode', 'model', 'system_prompt', 'office_knowledge', 'conversation_rules',
      'restricted_topics', 'escalation_rules', 'category_instructions', 'max_ai_replies',
      'max_questions_per_message', 'debounce_ms', 'job_retry_limit', 'web_search_copilot',
      'web_search_autopilot', 'opt_out_phrases', 'completion_required_fields',
      'responsible_user_ids', 'test_mode_enabled', 'test_phone', 'test_mode',
      'outreach_template_id',
      'outreach_template_ids',
    ];
    const patch = {};
    for (const key of allowed) {
      if (req.body[key] !== undefined) patch[key] = req.body[key];
    }
    if (patch.outreach_template_ids !== undefined || patch.outreach_template_id !== undefined) {
      const ids = collectTemplateIds(
        patch.outreach_template_ids,
        patch.outreach_template_id,
      );
      patch.outreach_template_ids = ids;
      patch.outreach_template_id = ids[0] || null;
    }
    if (patch.test_phone !== undefined || req.body.test_phones !== undefined) {
      patch.test_phone = serializeTestPhones(req.body.test_phones ?? patch.test_phone);
    }
    if (patch.mode === 'disabled') patch.enabled = false;
    const saved = await store.saveConfig(patch, req.adminUserRow?.id);
    if (!saved.test_mode_enabled || patch.test_phone) {
      // Changing or disabling test mode restores normal eligibility on the next request.
    }
    const testPhones = authorizedTestPhones({ ...saved, test_mode_enabled: true });
    res.json({
      success: true,
      config: { ...saved, test_phones: testPhones, test_phone: testPhones.join('\n') },
    });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
};

exports.saveCategoryConfig = async (req, res) => {
  try {
    const categoryId = Number(req.body.category_id);
    if (!Number.isFinite(categoryId)) {
      return res.status(400).json({ success: false, error: 'category_id is required' });
    }
    const categories = await store.loadActiveCategories();
    if (!categories.some((row) => Number(row.id) === categoryId)) {
      return res.status(400).json({ success: false, error: 'Unknown category' });
    }
    const { data: existing } = await supabase
      .from('whatsapp_intake_category_config')
      .select('*')
      .eq('category_id', categoryId)
      .maybeSingle();
    const partnerReferral = req.body.partner_referral !== undefined
      ? Boolean(req.body.partner_referral)
      : Boolean(existing?.partner_referral);
    const collectTemplateIds = (incomingIds, existingIds, legacyId) => {
      const templateIds = [];
      const seenTemplateIds = new Set();
      const pushTemplateId = (value) => {
        const id = Number(value);
        if (!Number.isFinite(id) || id <= 0 || seenTemplateIds.has(id)) return;
        seenTemplateIds.add(id);
        templateIds.push(id);
      };
      if (Array.isArray(incomingIds)) incomingIds.forEach(pushTemplateId);
      else {
        (Array.isArray(existingIds) ? existingIds : []).forEach(pushTemplateId);
        pushTemplateId(legacyId);
      }
      return templateIds;
    };
    const templateIds = collectTemplateIds(
      Array.isArray(req.body.partner_referral_template_ids) ? req.body.partner_referral_template_ids : null,
      existing?.partner_referral_template_ids,
      req.body.partner_referral_template_id !== undefined
        ? req.body.partner_referral_template_id
        : existing?.partner_referral_template_id,
    );
    let emailTemplateIds = collectTemplateIds(
      Array.isArray(req.body.partner_referral_email_template_ids) ? req.body.partner_referral_email_template_ids : null,
      existing?.partner_referral_email_template_ids,
      req.body.partner_referral_email_template_id !== undefined
        ? req.body.partner_referral_email_template_id
        : existing?.partner_referral_email_template_id,
    );
    if (partnerReferral && Array.isArray(req.body.partner_referral_email_template_ids)) {
      const { data: allEmailTemplates, error: emailTemplateError } = await supabase
        .from('misc_emailtemplate')
        .select('id, name, active');
      if (emailTemplateError) throw emailTemplateError;
      const activeEmailTemplates = (allEmailTemplates || []).filter((row) => (
        row.active !== false && row.active !== 'f' && row.active !== 'false'
      ));
      const existingEmailIds = collectTemplateIds(
        null,
        existing?.partner_referral_email_template_ids,
        existing?.partner_referral_email_template_id,
      );
      emailTemplateIds = expandAddedEmailTemplateFamilies(
        emailTemplateIds,
        existingEmailIds,
        activeEmailTemplates,
      );
    }
    if (partnerReferral && templateIds.length > 0) {
      const { data: templates } = await supabase
        .from('whatsapp_templates_v2')
        .select('id, active')
        .in('id', templateIds);
      const activeIds = new Set((templates || []).filter((row) => row.active !== false).map((row) => Number(row.id)));
      if (templateIds.some((id) => !activeIds.has(id))) {
        return res.status(400).json({ success: false, error: 'Choose active WhatsApp templates' });
      }
    }
    if (partnerReferral && emailTemplateIds.length > 0) {
      const { data: templates } = await supabase
        .from('misc_emailtemplate')
        .select('id, active')
        .in('id', emailTemplateIds);
      const activeIds = new Set((templates || []).filter((row) => (
        row.active !== false && row.active !== 'f' && row.active !== 'false'
      )).map((row) => Number(row.id)));
      if (emailTemplateIds.some((id) => !activeIds.has(id))) {
        return res.status(400).json({ success: false, error: 'Choose active email templates' });
      }
    }
    const row = {
      category_id: categoryId,
      description: req.body.description !== undefined ? (req.body.description || null) : (existing?.description || null),
      relevant_questions: req.body.relevant_questions || existing?.relevant_questions || [],
      required_information: req.body.required_information || existing?.required_information || [],
      exclusions: req.body.exclusions || existing?.exclusions || [],
      escalation_conditions: req.body.escalation_conditions || existing?.escalation_conditions || [],
      partner_referral: partnerReferral,
      partner_referral_template_id: partnerReferral ? templateIds[0] : null,
      partner_referral_template_ids: partnerReferral ? templateIds : [],
      partner_referral_email_template_id: partnerReferral ? emailTemplateIds[0] : null,
      partner_referral_email_template_ids: partnerReferral ? emailTemplateIds : [],
      updated_at: new Date().toISOString(),
      updated_by: req.adminUserRow?.id || null,
    };
    const savingEmailTemplates = Array.isArray(req.body.partner_referral_email_template_ids)
      || req.body.partner_referral_email_template_id !== undefined;
    let { data, error } = await supabase
      .from('whatsapp_intake_category_config')
      .upsert(row)
      .select('*')
      .single();
    if (error && /partner_referral_email_template/i.test(error.message || '')) {
      if (savingEmailTemplates) {
        return res.status(400).json({
          success: false,
          error: 'Run sql/2026-12-28_email_intake_partner_referral_templates.sql, then save the email templates again.',
        });
      }
      const fallbackRow = { ...row };
      delete fallbackRow.partner_referral_email_template_id;
      delete fallbackRow.partner_referral_email_template_ids;
      ({ data, error } = await supabase
        .from('whatsapp_intake_category_config')
        .upsert(fallbackRow)
        .select('*')
        .single());
    }
    if (error) throw error;
    res.json({ success: true, categoryConfig: data });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
};

exports.saveSourceConfig = async (req, res) => {
  try {
    const sourceId = Number(req.body.source_id);
    if (!Number.isFinite(sourceId) || sourceId <= 0) {
      return res.status(400).json({ success: false, error: 'source_id is required' });
    }
    const sources = await store.loadActiveLeadSources();
    if (!sources.some((row) => Number(row.id) === sourceId)) {
      return res.status(400).json({ success: false, error: 'Unknown source' });
    }
    const { data: existing } = await supabase
      .from('whatsapp_intake_source_config')
      .select('*')
      .eq('source_id', sourceId)
      .maybeSingle();
    const row = {
      source_id: sourceId,
      remarks: req.body.remarks !== undefined ? (req.body.remarks || null) : (existing?.remarks || null),
      differences: req.body.differences !== undefined ? (req.body.differences || null) : (existing?.differences || null),
      updated_at: new Date().toISOString(),
      updated_by: req.adminUserRow?.id || null,
    };
    const { data, error } = await supabase
      .from('whatsapp_intake_source_config')
      .upsert(row)
      .select('*')
      .single();
    if (error) {
      if (/does not exist|schema cache/i.test(error.message || '')) {
        return res.status(400).json({
          success: false,
          error: 'Run sql/2026-12-31_whatsapp_intake_source_config.sql, then save the source notes again.',
        });
      }
      throw error;
    }
    res.json({ success: true, sourceConfig: data });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
};

async function mutateSession(req, res, mutator) {
  try {
    const config = await store.loadConfig();
    const bundle = await loadSessionBundle(req.body.phone, config);
    if (!bundle?.session) return res.status(404).json({ success: false, error: 'No active intake session' });
    const session = await mutator(bundle, config);
    res.json({ success: true, session });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
}

exports.takeover = (req, res) => mutateSession(req, res, async (bundle) => {
  await store.invalidatePendingSuggestions(bundle.session.id, 'human_takeover');
  await store.cancelOpenJobs(bundle.conversation.id, 'human_takeover');
  return store.updateSession(bundle.session.id, { lifecycle: 'human_owned' });
});

exports.stopForLead = async (req, res) => {
  try {
    const leadId = req.body?.leadId || req.body?.clientId || null;
    const phone = req.body?.phone || req.body?.phoneNumber || null;
    const email = req.body?.email || null;
    if (!leadId && !phone && !email) {
      return res.status(400).json({ success: false, error: 'leadId, phone, or email is required' });
    }
    const { stopIntakeForLead } = require('../services/whatsappIntakeEmployeeGuard');
    await stopIntakeForLead({ leadId, phone, email });
    res.json({ success: true, stopped: true });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
};

exports.pause = (req, res) => mutateSession(req, res, async (bundle) => {
  await store.invalidatePendingSuggestions(bundle.session.id, 'paused');
  return store.updateSession(bundle.session.id, { lifecycle: 'paused' });
});

exports.resume = (req, res) => mutateSession(req, res, async (bundle) => {
  return store.updateSession(bundle.session.id, { lifecycle: 'collecting' });
});

exports.overrideCategory = (req, res) => mutateSession(req, res, async (bundle) => {
  const categoryId = Number(req.body.categoryId);
  const categories = await store.loadActiveCategories();
  if (!categories.some((row) => Number(row.id) === categoryId)) {
    throw new Error('Unknown category');
  }
  return store.updateSession(bundle.session.id, {
    category_override_id: categoryId,
    category_override_by: req.staffUserRow?.id || null,
    category_override_at: new Date().toISOString(),
    category_id: categoryId,
    classification_status: 'matched',
  });
});

exports.releaseOverride = (req, res) => mutateSession(req, res, async (bundle) => {
  return store.updateSession(bundle.session.id, {
    category_override_id: null,
    category_override_by: null,
    category_override_at: null,
  });
});

exports.approveSuggestion = async (req, res) => {
  try {
    const config = await store.loadConfig();
    const bundle = await loadSessionBundle(req.body.phone, config);
    if (!bundle?.session || !bundle.suggestion) {
      return res.status(404).json({ success: false, error: 'No pending suggestion' });
    }
    const edited = typeof req.body.reply === 'string' ? req.body.reply.trim() : '';
    const reply = edited || bundle.suggestion.reply_text;
    const sendKind = edited && edited !== bundle.suggestion.reply_text ? 'copilot_edit' : 'copilot_approve';
    const partnerTemplateId = Number(bundle.suggestion.structured_output?.partnerReferralTemplateId);
    const sendPartnerTemplate = Number.isFinite(partnerTemplateId) && partnerTemplateId > 0;
    const smallWithoutMeeting = Boolean(bundle.suggestion.structured_output?.smallWithoutMeeting);
    const textResult = await sendIntakeText({
      conversation: bundle.conversation,
      session: bundle.session,
      suggestion: bundle.suggestion,
      phone: bundle.conversation.canonical_phone,
      reply,
      sendKind,
      config: { ...config, enabled: true },
      preserveReply: sendPartnerTemplate || smallWithoutMeeting,
    });
    if (!textResult.ok && !(sendPartnerTemplate && textResult.duplicate)) {
      return res.status(400).json({ success: false, error: textResult.error, deliveryState: textResult.deliveryState });
    }
    let result = textResult;
    if (sendPartnerTemplate) {
      try {
        const messages = await store.loadConversationMessages(bundle.conversation.canonical_phone);
        const categories = await store.loadActiveCategories();
        const categoryId = bundle.session.category_override_id || bundle.session.category_id;
        const categoryName = (categories.find((row) => Number(row.id) === Number(categoryId)) || {}).name || null;
        const lead = await ensurePartnerReferralLead({
          conversation: bundle.conversation,
          session: bundle.session,
          phone: bundle.conversation.canonical_phone,
          messages,
          categoryName,
          persist: true,
        });
        if (lead?.leadId && lead.skipped !== 'existing_case') {
          bundle.session.intake_created_lead_id = lead.leadId;
        }
      } catch (error) {
        console.warn('WhatsApp intake could not create the partner referral lead:', error.message || error);
      }
      const sessionAfterExplanation = await store.getActiveSession(bundle.conversation.id) || bundle.session;
      result = await sendIntakeTemplate({
        conversation: bundle.conversation,
        session: sessionAfterExplanation,
        suggestion: bundle.suggestion,
        phone: bundle.conversation.canonical_phone,
        templateId: partnerTemplateId,
        sendKind,
        config: { ...config, enabled: true },
      });
      if (!result.ok) {
        return res.status(400).json({ success: false, error: result.error, deliveryState: result.deliveryState });
      }
    } else if (smallWithoutMeeting) {
      const output = bundle.suggestion.structured_output || {};
      if (output.smallWithoutMeetingHandover && !bundle.session.intake_created_lead_id) {
        try {
          const messages = await store.loadConversationMessages(bundle.conversation.canonical_phone);
          const categories = await store.loadActiveCategories();
          const categoryId = bundle.session.category_override_id || bundle.session.category_id;
          const categoryName = (categories.find((row) => Number(row.id) === Number(categoryId)) || {}).name || null;
          const lead = await ensureSmallWithoutMeetingLead({
            conversation: bundle.conversation,
            session: bundle.session,
            phone: bundle.conversation.canonical_phone,
            messages,
            categoryName,
            persist: true,
          });
          if (lead?.leadId && lead.skipped !== 'existing_case') {
            bundle.session.intake_created_lead_id = lead.leadId;
          }
        } catch (error) {
          console.warn('WhatsApp intake could not create the Small without meeting lead:', error.message || error);
        }
      }
      if (output.smallWithoutMeetingHandover) {
        await store.updateSession(bundle.session.id, {
          lifecycle: 'ready_for_review',
          requires_human: true,
          handover_reason: 'small_without_meeting',
        });
      }
    } else {
      const output = bundle.suggestion.structured_output || {};
      const messages = await store.loadConversationMessages(bundle.conversation.canonical_phone);
      const categoryConfig = await store.loadCategoryConfig();
      const categories = await store.loadActiveCategories();
      const categoryId = bundle.session.category_override_id || bundle.session.category_id;
      const categoryName = (categories.find((row) => Number(row.id) === Number(categoryId)) || {}).name || null;
      const latestInbound = [...messages].reverse().find((row) => String(row?.direction || '') === 'in');
      const crm = await runIntakeCrmActions({
        conversation: bundle.conversation,
        session: bundle.session,
        output: { ...output, reply },
        phone: bundle.conversation.canonical_phone,
        messages,
        inboundText: intakeMessageText(latestInbound) || latestInbound?.message || latestInbound?.text || '',
        categoryConfig,
        categoryName,
        persist: true,
      });
      if (crm.reply && crm.reply !== reply && (crm.meeting?.booked || crm.slots?.length || /not available|אינה פנויה/i.test(crm.reply))) {
        const sessionAfterLead = await store.getActiveSession(bundle.conversation.id) || bundle.session;
        await sendIntakeText({
          conversation: bundle.conversation,
          session: sessionAfterLead,
          suggestion: bundle.suggestion,
          phone: bundle.conversation.canonical_phone,
          reply: crm.reply.replace(reply, '').trim() || crm.reply,
          sendKind,
          config: { ...config, enabled: true },
          preserveReply: true,
        });
      }
    }
    await supabase
      .from('whatsapp_intake_suggestions')
      .update({ status: sendKind === 'copilot_edit' ? 'edited' : 'approved', updated_at: new Date().toISOString() })
      .eq('id', bundle.suggestion.id);
    res.json({ success: true, result });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
};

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

exports.playground = async (req, res) => {
  try {
    const config = await store.loadConfig();
    const categories = await store.loadActiveCategories();
    const categoryConfig = await store.loadCategoryConfig();
    const incoming = Array.isArray(req.body.messages) ? req.body.messages : [];
    const session = playgroundSession(req.body.session);
    const messages = await require('../services/whatsappIntakeMediaService').prepareIntakeMediaMessages(incoming, { model: config.model });
    const raw = await callIntakeModel({ config, categories, categoryConfig, messages, session });
    const questionState = intakeQuestionState(messages, session);
    const sessionSmallWithoutMeeting = isSmallWithoutMeetingCategory(
      categories,
      session.category_override_id || session.category_id,
    );
    const validated = validateStructuredOutput(raw, {
      activeCategoryIds: categories.map((row) => row.id),
      conversationMessageIds: messages.map((row) => row.id).filter(Boolean),
      alreadyIntroduced: conversationAlreadyIntroduced(messages),
      alreadyMentionedLegalReview: conversationAlreadyMentionedLegalReview(messages),
      alreadyMentionedMeetingCost: conversationAlreadyMentionedMeetingCost(messages),
      phase: questionState.phase,
      remainingQuestions: sessionSmallWithoutMeeting
        ? remainingWhatsAppSmallWithoutMeetingQuestions(questionState.questionsAsked)
        : questionState.remainingQuestions,
      language: questionState.language,
    });
    if (!validated.ok) {
      return res.json({
        success: false,
        output: raw,
        reply: null,
        session,
        error: validated.error,
        sentWhatsApp: false,
      });
    }

    const output = keepWebhookLeadState(session, validated.value);
    const categoryId = session.category_override_id || output.classification.categoryId || session.category_id;
    const nextSession = {
      ...session,
      lifecycle: output.intakeStatus,
      classification_status: output.classification.status,
      category_id: categoryId,
      confidence: output.classification.confidence,
      inquiry_summary: output.intake.summary || session.inquiry_summary,
      confirmed_facts: mergeIntakeFacts(
        session.confirmed_facts,
        output.intake.confirmedFacts,
      ),
      missing_information: output.intake.missingInformation,
      language: require('../lib/intakeReplyLanguage').resolveIntakeLanguage({
        messages,
        sessionLanguage: session.language,
        modelLanguage: output.intake.language,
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
    let replies = [reply];
    if (shouldDeclineOfficeCategory(referralDecision)) {
      reply = resolveOfficeDeclineReply(reply, nextSession.language || output.intake.language);
      replies = [reply];
    } else {
      const partnerReferral = shouldSendPartnerReferral(referralDecision);
      const smallWithoutMeeting = !partnerReferral && shouldHandleWhatsAppSmallWithoutMeeting({
        categories,
        categoryId,
        classificationStatus: nextSession.classification_status,
        confidence: output.classification.confidence,
      });
      if (partnerReferral) {
        reply = ensurePartnerReferralExplanation(reply, nextSession.language || output.intake.language);
        const templates = await loadActiveTemplates(partnerReferral.templateIds);
        const chosen = pickPartnerReferralTemplate(templates, nextSession.language || output.intake.language);
        const templateText = chosen?.content || chosen?.name || '';
        replies = templateText ? [reply, templateText] : [reply];
        if (templateText) nextSession.partner_referral_sent_at = new Date().toISOString();
        if (shouldCreatePartnerReferralLead({ ...referralDecision, channel: 'whatsapp' })) {
          const lead = await ensurePartnerReferralLead({
            conversation: { id: 'playground' },
            session: nextSession,
            phone: 'playground',
            messages,
            categoryName: (categories.find((row) => Number(row.id) === Number(categoryId)) || {}).name || null,
            persist: false,
          });
          if (lead?.leadId) nextSession.intake_created_lead_id = lead.leadId;
        }
      } else if (smallWithoutMeeting) {
        const shaped = shapeWhatsAppSmallWithoutMeetingReply({
          reply,
          language: nextSession.language || output.intake.language,
          alreadyIntroduced: conversationAlreadyIntroduced(messages),
          questionsAsked: questionState.questionsAsked,
          clientName: nextSession.client_name || output.intake.clientName,
          phase: questionState.phase,
        });
        reply = shaped.reply;
        replies = [reply];
        output.reply = reply;
        output.smallWithoutMeeting = true;
        output.smallWithoutMeetingHandover = shaped.handover;
        output.meeting = { requested: false, confirmed: false };
        if (shaped.handover) {
          output.intakeStatus = 'ready_for_review';
          nextSession.lifecycle = 'ready_for_review';
          const lead = await ensureSmallWithoutMeetingLead({
            conversation: { id: 'playground' },
            session: nextSession,
            phone: 'playground',
            messages,
            categoryName: (categories.find((row) => Number(row.id) === Number(categoryId)) || {}).name || null,
            persist: false,
          });
          if (lead?.leadId) nextSession.intake_created_lead_id = lead.leadId;
        }
      } else {
        const inboundText = [...messages].reverse().find((row) => String(row?.direction || '') === 'in');
        const categoryName = (categories.find((row) => Number(row.id) === Number(categoryId)) || {}).name || null;
        const crm = await runIntakeCrmActions({
          conversation: { id: 'playground' },
          session: nextSession,
          output: { ...output, reply },
          phone: 'playground',
          messages,
          inboundText: inboundText?.message || inboundText?.text || '',
          categoryConfig,
          categoryName,
          persist: false,
        });
        if (crm.reply) {
          reply = crm.reply;
          if (crm.reply !== output.reply && crm.reply.startsWith(output.reply)) {
            replies = [output.reply, crm.reply.slice(output.reply.length).trim()].filter(Boolean);
          } else {
            replies = [crm.reply];
          }
        }
        if (crm.session) Object.assign(nextSession, crm.session);
      }
    }

    res.json({
      success: true,
      output: { ...output, reply },
      reply,
      replies,
      session: nextSession,
      error: null,
      sentWhatsApp: false,
    });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message, sentWhatsApp: false });
  }
};

exports.extractJson = extractJson;
