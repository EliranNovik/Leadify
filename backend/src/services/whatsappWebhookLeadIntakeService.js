const supabase = require('../config/supabase');
const { canonicalWhatsAppPhone } = require('../lib/whatsappPhone');
const { resolveIntakeCrmLink } = require('../lib/whatsappIntakeCrmLink');
const { datasetForPhone } = require('../lib/whatsappIntakeTestMode');
const {
  shouldStartWhatsAppIntakeForLead,
  landingSourceFromLead,
  categoryMatchedFromLead,
  sessionLanguageFromLead,
  inquirySummaryFromLead,
  confirmedFactsFromLead,
  phoneFromLead,
  webhookLeadAsInbound,
  webhookLeadAsInboundFromSession,
  crmLinkIsDifferentCase,
  isWebhookIntakeSession,
} = require('../lib/whatsappWebhookLeadIntake');
const store = require('./whatsappIntakeStore');
const { leadHasEmployeeCrmInteraction } = require('./whatsappIntakeEmployeeGuard');

const LEAD_COLUMNS = [
  'id',
  'lead_number',
  'name',
  'email',
  'phone',
  'mobile',
  'topic',
  'facts',
  'category_id',
  'final_category_id',
  'source_id',
  'language',
  'language_id',
  'created_by',
  'source',
  'utm_params',
  'source_url',
  'inbound_request_body',
  'special_notes',
  'general_notes',
  'manual_interactions',
  'created_at',
].join(', ');

function relationName(value) {
  if (!value) return '';
  const row = Array.isArray(value) ? value[0] : value;
  return String(row?.name || '').trim();
}

async function enrichLeadLookups(lead) {
  if (!lead) return lead;
  const categoryId = Number(lead.category_id || lead.final_category_id);
  const sourceId = Number(lead.source_id);
  let category = null;
  let source = null;
  try {
    const [categoryRes, sourceRes] = await Promise.all([
      Number.isFinite(categoryId) && categoryId > 0
        ? supabase
          .from('misc_category')
          .select('id, name, parent_id, misc_maincategory!parent_id ( name )')
          .eq('id', categoryId)
          .maybeSingle()
        : Promise.resolve({ data: null }),
      Number.isFinite(sourceId) && sourceId > 0
        ? supabase.from('misc_leadsource').select('id, name, code').eq('id', sourceId).maybeSingle()
        : Promise.resolve({ data: null }),
    ]);
    category = categoryRes.data;
    source = sourceRes.data;
    if (categoryRes.error) {
      console.warn('WhatsApp webhook intake category lookup failed:', categoryRes.error.message);
    }
    if (sourceRes.error) {
      console.warn('WhatsApp webhook intake source lookup failed:', sourceRes.error.message);
    }
    if (!category && Number.isFinite(categoryId) && categoryId > 0) {
      const { data: simple } = await supabase
        .from('misc_category')
        .select('id, name, parent_id')
        .eq('id', categoryId)
        .maybeSingle();
      if (simple) {
        let parentName = null;
        if (simple.parent_id) {
          const { data: parentRow } = await supabase
            .from('misc_maincategory')
            .select('name')
            .eq('id', simple.parent_id)
            .maybeSingle();
          parentName = parentRow?.name || null;
        }
        category = { ...simple, misc_maincategory: parentName ? { name: parentName } : null };
      }
    }
  } catch (error) {
    console.warn('WhatsApp webhook intake lead lookup enrichment failed:', error.message || error);
  }
  return {
    ...lead,
    category_name: category?.name || lead.category_name || null,
    parent_category_name: relationName(category?.misc_maincategory) || lead.parent_category_name || null,
    source_name: source?.name || lead.source_name || lead.source || null,
    source_code: source?.code != null ? source.code : lead.source_code,
  };
}

async function loadLeadForWebhookIntake(leadId) {
  if (!leadId) return null;
  const { data, error } = await supabase
    .from('leads')
    .select(LEAD_COLUMNS)
    .eq('id', leadId)
    .maybeSingle();
  if (error) {
    if (/column|schema cache|does not exist/i.test(error.message || '')) {
      const { data: fallback, error: fallbackError } = await supabase
        .from('leads')
        .select('id, lead_number, name, email, phone, topic, facts, category_id, language, created_by, source, source_id, utm_params, special_notes, created_at')
        .eq('id', leadId)
        .maybeSingle();
      if (fallbackError) throw fallbackError;
      return enrichLeadLookups(fallback || null);
    }
    throw error;
  }
  return enrichLeadLookups(data || null);
}

async function leadHasEmailIntakeConversation(leadId) {
  if (!leadId) return false;
  try {
    const { data, error } = await supabase
      .from('email_intake_conversations')
      .select('id')
      .eq('lead_id', leadId)
      .limit(1)
      .maybeSingle();
    if (error) {
      if (!/does not exist|schema cache/i.test(error.message || '')) {
        console.warn('WhatsApp webhook intake email-conversation check failed:', error.message);
      }
      return false;
    }
    return Boolean(data?.id);
  } catch (error) {
    console.warn('WhatsApp webhook intake email-conversation check failed:', error.message || error);
    return false;
  }
}

function crmLinkBlocksOutreach(crmLink, leadId) {
  return crmLinkIsDifferentCase(crmLink, leadId);
}

async function resolveWebhookLeadContext(session) {
  const leadId = session?.intake_created_lead_id;
  if (!isWebhookIntakeSession(session) || !leadId) {
    return { lead: null, syntheticInbound: webhookLeadAsInboundFromSession(session) };
  }
  try {
    const lead = await loadLeadForWebhookIntake(leadId);
    return {
      lead: lead || null,
      syntheticInbound: lead ? webhookLeadAsInbound(lead) : webhookLeadAsInboundFromSession(session),
    };
  } catch (error) {
    console.warn('WhatsApp intake could not reload webhook lead:', error.message || error);
    return { lead: null, syntheticInbound: webhookLeadAsInboundFromSession(session) };
  }
}

async function startWhatsAppIntakeForWebhookLead(leadId) {
  const lead = await loadLeadForWebhookIntake(leadId);
  const gate = shouldStartWhatsAppIntakeForLead(lead);
  if (!gate.ok) {
    if (gate.reason !== 'missing_lead') {
      console.log(`WhatsApp intake outreach skipped for lead ${leadId}: ${gate.reason}`);
    }
    return { started: false, reason: gate.reason };
  }

  if (await leadHasEmailIntakeConversation(lead.id)) {
    console.log(`WhatsApp intake outreach skipped for lead ${lead.id}: email_intake_conversation`);
    return { started: false, reason: 'email_intake_conversation' };
  }

  if (await leadHasEmployeeCrmInteraction(lead.id)) {
    console.log(`WhatsApp intake outreach skipped for lead ${lead.id}: employee_interaction`);
    return { started: false, reason: 'employee_interaction' };
  }

  const config = await store.loadConfig();
  const phone = canonicalWhatsAppPhone(phoneFromLead(lead));
  const dataset = datasetForPhone(phone, config);
  const idempotencyKey = `outreach:${dataset}:${lead.id}`;
  if (await store.findJobByKey(idempotencyKey)) {
    return { started: false, reason: 'already_queued' };
  }

  const conversation = await store.getOrCreateConversation(phone, dataset);
  const messages = await store.loadConversationMessages(phone);
  if (messages.length) {
    console.log(`WhatsApp intake outreach skipped for lead ${lead.id}: existing_whatsapp_thread`);
    return { started: false, reason: 'existing_whatsapp_thread' };
  }

  const active = await store.getActiveSession(conversation.id);
  if (active) {
    console.log(`WhatsApp intake outreach skipped for lead ${lead.id}: active_session`);
    return { started: false, reason: 'active_session' };
  }

  const latest = await store.getLatestSession(conversation.id);
  if (latest && ['opted_out', 'human_owned'].includes(String(latest.lifecycle || ''))) {
    console.log(`WhatsApp intake outreach skipped for lead ${lead.id}: ${latest.lifecycle}_session`);
    return { started: false, reason: `${latest.lifecycle}_session` };
  }
  if (
    latest
    && latest.lifecycle === 'ineligible'
    && !(isWebhookIntakeSession(latest) && String(latest.intake_created_lead_id || '') === String(lead.id))
  ) {
    console.log(`WhatsApp intake outreach skipped for lead ${lead.id}: ineligible_session`);
    return { started: false, reason: 'ineligible_session' };
  }

  if (dataset === 'production') {
    const crmLink = await resolveIntakeCrmLink(phone);
    if (crmLinkBlocksOutreach(crmLink, lead.id)) {
      console.log(`WhatsApp intake outreach skipped for lead ${lead.id}: existing_case`);
      return { started: false, reason: 'existing_case' };
    }
  }
  await store.attachLeadToConversation(conversation.id, { lead_id: lead.id });

  const matched = categoryMatchedFromLead(lead);
  const session = await store.createSession(conversation, {
    landing_source: landingSourceFromLead(lead),
    client_name: lead.name || null,
    language: sessionLanguageFromLead(lead),
    intake_created_lead_id: lead.id,
    category_id: matched ? Number(lead.category_id || lead.final_category_id) : null,
    classification_status: matched ? 'matched' : 'identifying',
    confidence: matched ? 1 : null,
    inquiry_summary: inquirySummaryFromLead(lead),
    confirmed_facts: confirmedFactsFromLead(lead),
  });

  const job = await store.enqueueJob({
    conversationId: conversation.id,
    sessionId: session.id,
    dataset,
    idempotencyKey,
    payload: {
      phone,
      outreach: true,
      leadId: lead.id,
      requireOpenWindow: false,
      landingSource: landingSourceFromLead(lead),
      syntheticInbound: webhookLeadAsInbound(lead),
    },
    availableAt: new Date().toISOString(),
    retryLimit: config.job_retry_limit,
  });

  if (!job) return { started: false, reason: 'already_queued' };
  console.log(`WhatsApp intake outreach queued for webhook lead ${lead.id} (${lead.lead_number || ''})`);
  return { started: true, reason: 'queued', job, session };
}

module.exports = {
  loadLeadForWebhookIntake,
  resolveWebhookLeadContext,
  startWhatsAppIntakeForWebhookLead,
};
