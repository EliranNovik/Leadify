const supabase = require('../config/supabase');
const store = require('../services/whatsappIntakeStore');
const { callIntakeModel, extractJson } = require('../services/whatsappIntakeWorker');
const { sendIntakeText } = require('../services/whatsappIntakeSend');
const { validateStructuredOutput } = require('../lib/whatsappIntakeValidate');
const { canonicalWhatsAppPhone } = require('../lib/whatsappPhone');
const { conversationAlreadyIntroduced, conversationAlreadyMentionedLegalReview, intakeQuestionState } = require('../lib/whatsappIntakeFormat');
const {
  authorizedTestPhones,
  datasetForPhone,
  isAuthorizedTestPhone,
  automationModeForPhone,
  serializeTestPhones,
} = require('../lib/whatsappIntakeTestMode');
const { DEFAULT_SYSTEM_PROMPT } = require('../lib/whatsappIntakeDefaults');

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
    const { data: failedJobs } = await supabase
      .from('whatsapp_intake_jobs')
      .select('*')
      .eq('status', 'failed')
      .order('updated_at', { ascending: false })
      .limit(50);
    const { data: audit } = await supabase
      .from('whatsapp_intake_audit')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(80);
    const testPhones = authorizedTestPhones({ ...config, test_mode_enabled: true });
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
      'enabled', 'mode', 'model', 'system_prompt', 'office_knowledge', 'conversation_rules',
      'restricted_topics', 'escalation_rules', 'category_instructions', 'max_ai_replies',
      'max_questions_per_message', 'debounce_ms', 'job_retry_limit', 'web_search_copilot',
      'web_search_autopilot', 'opt_out_phrases', 'completion_required_fields',
      'responsible_user_ids', 'test_mode_enabled', 'test_phone', 'test_mode',
    ];
    const patch = {};
    for (const key of allowed) {
      if (req.body[key] !== undefined) patch[key] = req.body[key];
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
    const row = {
      category_id: categoryId,
      description: req.body.description || null,
      relevant_questions: req.body.relevant_questions || [],
      required_information: req.body.required_information || [],
      exclusions: req.body.exclusions || [],
      escalation_conditions: req.body.escalation_conditions || [],
      updated_at: new Date().toISOString(),
      updated_by: req.adminUserRow?.id || null,
    };
    const { data, error } = await supabase
      .from('whatsapp_intake_category_config')
      .upsert(row)
      .select('*')
      .single();
    if (error) throw error;
    res.json({ success: true, categoryConfig: data });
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
    const result = await sendIntakeText({
      conversation: bundle.conversation,
      session: bundle.session,
      suggestion: bundle.suggestion,
      phone: bundle.conversation.canonical_phone,
      reply,
      sendKind,
      config: { ...config, enabled: true },
    });
    if (!result.ok) {
      return res.status(400).json({ success: false, error: result.error, deliveryState: result.deliveryState });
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

exports.playground = async (req, res) => {
  try {
    const config = await store.loadConfig();
    const categories = await store.loadActiveCategories();
    const categoryConfig = await store.loadCategoryConfig();
    const messages = Array.isArray(req.body.messages) ? req.body.messages : [];
    const session = {
      lifecycle: 'identifying',
      classification_status: 'identifying',
      confirmed_facts: [],
      missing_information: [],
    };
    const raw = await callIntakeModel({ config, categories, categoryConfig, messages, session });
    const questionState = intakeQuestionState(messages, session);
    const validated = validateStructuredOutput(raw, {
      activeCategoryIds: categories.map((row) => row.id),
      conversationMessageIds: messages.map((row) => row.id).filter(Boolean),
      alreadyIntroduced: conversationAlreadyIntroduced(messages),
      alreadyMentionedLegalReview: conversationAlreadyMentionedLegalReview(messages),
      phase: questionState.phase,
      remainingQuestions: questionState.remainingQuestions,
      language: questionState.language,
    });
    res.json({
      success: validated.ok,
      output: validated.ok ? validated.value : raw,
      error: validated.ok ? null : validated.error,
      sentWhatsApp: false,
    });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message, sentWhatsApp: false });
  }
};

exports.extractJson = extractJson;
