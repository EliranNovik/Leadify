const { isDialableWhatsAppPhone, pickWhatsAppPhoneFromContactFields } = require('./whatsappPhone');
const { bookingConfirmationLanguage, HEBREW_LANGUAGE_ID } = require('./bookingConfirmationLanguage');

const WEBHOOK_CREATED_BY = new Set(['webhook@system', 'facebook@webhook']);
const INTAKE_CREATED_BY = new Set(['whatsapp-intake@system', 'email-intake@system']);
const WEBHOOK_LANDING_SOURCES = new Set(['webhook', 'facebook']);
const SYNTHETIC_INBOUND_ID = 'webhook-lead';

function utmParams(lead) {
  const raw = lead?.utm_params;
  return raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
}

function isWebhookCreatedLead(lead) {
  const by = String(lead?.created_by || '').trim().toLowerCase();
  return WEBHOOK_CREATED_BY.has(by);
}

function isManualCreatedLead(lead) {
  const by = String(lead?.created_by || '').trim();
  if (!by) return true;
  if (isWebhookCreatedLead(lead)) return false;
  if (/@system$/i.test(by)) return false;
  return /@/.test(by);
}

function leadArrivedViaEmail(lead) {
  const utm = utmParams(lead);
  if (utm.arrived_via_email) return true;
  if (String(lead?.source || '').trim().toLowerCase() === 'email') return true;
  if (/email-intake@/i.test(String(lead?.created_by || ''))) return true;
  return false;
}

function leadCreatedByIntake(lead) {
  const utm = utmParams(lead);
  if (utm.created_by_intake) return true;
  return INTAKE_CREATED_BY.has(String(lead?.created_by || '').trim().toLowerCase());
}

function categoryMatchedFromLead(lead) {
  const id = Number(lead?.category_id || lead?.final_category_id);
  return Number.isFinite(id) && id > 0;
}

function landingSourceFromLead(lead) {
  const by = String(lead?.created_by || '').trim().toLowerCase();
  return by === 'facebook@webhook' ? 'facebook' : 'webhook';
}

function isWebhookIntakeSession(session) {
  return WEBHOOK_LANDING_SOURCES.has(String(session?.landing_source || ''));
}

function isWebhookOutreachJob(job) {
  return Boolean(job?.payload?.outreach);
}

function languageHintFromLead(language) {
  const value = String(language || '').trim().toLowerCase();
  if (!value) return null;
  if (value.startsWith('he') || value === 'iw' || value.includes('hebrew') || value.includes('עבר')) return 'he';
  if (value.startsWith('en') || value.includes('english')) return 'en';
  if (value.length === 2) return value;
  return null;
}

function sessionLanguageFromLead(lead) {
  if (Number(lead?.language_id) === HEBREW_LANGUAGE_ID) return 'he';
  return languageHintFromLead(lead?.language) || lead?.language || null;
}

function collectTemplateIds(...sources) {
  const ids = [];
  const seen = new Set();
  const push = (value) => {
    const id = Number(value);
    if (!Number.isFinite(id) || id <= 0 || seen.has(id)) return;
    seen.add(id);
    ids.push(id);
  };
  for (const source of sources) {
    if (Array.isArray(source)) source.forEach(push);
    else push(source);
  }
  return ids;
}

function outreachSendLanguage(language, extra = {}) {
  return bookingConfirmationLanguage({
    language,
    language_id: extra.language_id,
  });
}

function outreachTemplateIds(config) {
  const ids = collectTemplateIds(config?.outreach_template_ids, config?.outreach_template_id);
  if (ids.length) return ids;
  return collectTemplateIds(process.env.WHATSAPP_INTAKE_OUTREACH_TEMPLATE_ID);
}

function phoneFromLead(lead) {
  return pickWhatsAppPhoneFromContactFields(lead?.phone, lead?.mobile);
}

function parseLeadJsonObject(value) {
  if (value && typeof value === 'object' && !Array.isArray(value)) return value;
  const text = String(value || '').trim();
  if (!text.startsWith('{')) return null;
  try {
    const parsed = JSON.parse(text);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function isInternalFormKey(key) {
  return /^(utm_|campaign|fbclid|gclid|ad_id|form_id|page_id|source_url)/i.test(String(key || ''));
}

function readableFactsFromObject(obj) {
  if (!obj || typeof obj !== 'object') return '';
  const nested = obj.query && typeof obj.query === 'object' ? obj.query : obj;
  const parts = [];
  const answers = String(nested.answers || '').trim();
  if (answers) parts.push(answers);
  const skip = new Set(['answers', 'query', 'utm_params']);
  for (const [key, value] of Object.entries(nested)) {
    if (skip.has(key) || isInternalFormKey(key)) continue;
    const text = String(value || '').trim();
    if (!text || /^no comments/i.test(text)) continue;
    if (key === 'country') parts.push(`Country selected on form: ${text}`);
    else if (key === 'comments') parts.push(`Comments: ${text}`);
    else if (key === 'desc' || key === 'facts' || key === 'topic' || key === 'about' || key === 'message' || key === 'additional_info') {
      parts.push(text);
    } else {
      parts.push(`${key.replace(/_/g, ' ')}: ${text}`);
    }
  }
  return [...new Set(parts)].join('\n').slice(0, 1200);
}

function extraInquiryTextFromLead(lead) {
  const fromBody = readableFactsFromObject(parseLeadJsonObject(lead?.inbound_request_body));
  if (fromBody) return fromBody;
  const body = lead?.inbound_request_body;
  if (body == null || body === '') return '';
  if (typeof body === 'string') return String(body).replace(/\s+/g, ' ').trim().slice(0, 800);
  return '';
}

function readableLeadFacts(lead) {
  const parsed = parseLeadJsonObject(lead?.facts);
  if (parsed) return readableFactsFromObject(parsed);
  return String(lead?.facts || '').trim();
}

function inquirySummaryFromLead(lead) {
  const topic = String(lead?.topic || '').trim();
  const facts = String(readableLeadFacts(lead) || extraInquiryTextFromLead(lead) || '').trim();
  if (topic && facts && !topic.includes(facts)) return `${topic}. ${facts}`.slice(0, 400);
  if (topic) return topic.slice(0, 400);
  if (facts) return facts.slice(0, 400);
  return 'Website inquiry';
}

function factText(item) {
  return String(typeof item === 'string' ? item : item?.text || '').trim();
}

function clipLeadNote(value, max = 1200) {
  const text = String(value || '').replace(/\s+/g, ' ').trim();
  if (!text) return '';
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

function leadCategoryLabel(lead) {
  const name = String(lead?.category_name || '').trim();
  const parent = String(lead?.parent_category_name || '').trim();
  if (name && parent && parent !== name) return `${parent} · ${name}`;
  return name;
}

function leadSourceLabel(lead) {
  const name = String(lead?.source_name || lead?.source || '').trim();
  const code = lead?.source_code != null && String(lead.source_code).trim() !== '' ? String(lead.source_code).trim() : '';
  if (name && code && !name.includes(code)) return `${name} (${code})`;
  return name || code;
}

function confirmedFactsFromLead(lead) {
  const out = [];
  const topic = String(lead?.topic || '').trim();
  const facts = readableLeadFacts(lead);
  const extra = extraInquiryTextFromLead(lead);
  if (topic) out.push({ text: `Topic: ${topic}` });
  if (facts) out.push({ text: facts });
  else if (extra) out.push({ text: extra });
  const category = leadCategoryLabel(lead);
  if (category) out.push({ text: `Saved category: ${category}` });
  const source = leadSourceLabel(lead);
  if (source) out.push({ text: `Source: ${source}` });
  return out;
}

function mergeIntakeFacts(existing, incoming) {
  const out = [];
  const seen = new Set();
  for (const item of [...(Array.isArray(existing) ? existing : []), ...(Array.isArray(incoming) ? incoming : [])]) {
    const text = factText(item);
    if (!text) continue;
    const key = text.toLowerCase().replace(/\s+/g, ' ');
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      text,
      messageIds: Array.isArray(item?.messageIds) ? item.messageIds : [],
    });
  }
  return out;
}

function keepWebhookLeadState(session, output) {
  if (!isWebhookIntakeSession(session) || !output) return output;
  const existingId = Number(session.category_override_id || session.category_id);
  const hadMatch = Number.isFinite(existingId) && existingId > 0
    && (session.classification_status === 'matched' || Number(session.confidence) === 1);
  const nextStatus = String(output.classification?.status || '');
  const nextId = Number(output.classification?.categoryId);
  const nextMatched = nextStatus === 'matched' && Number.isFinite(nextId) && nextId > 0;
  let classification = { ...(output.classification || {}) };
  if (hadMatch && !nextMatched) {
    classification = {
      ...classification,
      status: 'matched',
      categoryId: existingId,
      confidence: classification.confidence || session.confidence || 1,
    };
  } else if (nextStatus === 'unrelated' && (session.inquiry_summary || hadMatch)) {
    classification = {
      ...classification,
      status: hadMatch ? 'matched' : (session.classification_status || 'identifying'),
      categoryId: hadMatch ? existingId : classification.categoryId,
    };
  }
  const intake = { ...(output.intake || {}) };
  if (!String(intake.summary || '').trim()) intake.summary = session.inquiry_summary || intake.summary;
  if (!String(intake.clientName || '').trim()) intake.clientName = session.client_name || intake.clientName;
  intake.confirmedFacts = mergeIntakeFacts(session.confirmed_facts, intake.confirmedFacts);
  return { ...output, classification, intake };
}

function webhookLeadAsInbound(lead) {
  const parts = [
    'Submitted inquiry on file (not a WhatsApp message). Use this as the client request even if they later send only a greeting.',
  ];
  if (lead?.name) parts.push(`Name: ${lead.name}`);
  if (lead?.email) parts.push(`Email: ${lead.email}`);
  if (lead?.phone || lead?.mobile) parts.push(`Phone: ${lead.phone || lead.mobile}`);
  if (lead?.topic) parts.push(`Topic: ${lead.topic}`);
  const category = leadCategoryLabel(lead);
  if (category) parts.push(`Saved category: ${category}`);
  else if (lead?.category_id || lead?.final_category_id) {
    parts.push(`Saved category id: ${lead.category_id || lead.final_category_id}`);
  }
  const source = leadSourceLabel(lead);
  if (source) parts.push(`Source: ${source}`);
  if (lead?.source_url) parts.push(`Source URL: ${lead.source_url}`);
  const readableFacts = readableLeadFacts(lead);
  if (readableFacts) parts.push(`Facts: ${readableFacts}`);
  const extra = extraInquiryTextFromLead(lead);
  if (extra && extra !== readableFacts && extra !== String(lead?.topic || '').trim()) {
    parts.push(`Form details: ${extra}`);
  }
  const specialNotes = clipLeadNote(lead?.special_notes);
  const generalNotes = clipLeadNote(lead?.general_notes || lead?.notes);
  if (specialNotes || generalNotes) {
    parts.push('Office notes (internal, not a client message; do not read them aloud unless the client already said this):');
    if (generalNotes) parts.push(`General notes: ${generalNotes}`);
    if (specialNotes) parts.push(`Special notes: ${specialNotes}`);
  }
  if (lead?.language) parts.push(`Language: ${lead.language}`);
  return {
    id: SYNTHETIC_INBOUND_ID,
    direction: 'in',
    sender_name: lead?.name || 'Client',
    message: parts.join('\n') || 'The client submitted an inquiry through a website form.',
    sent_at: lead?.created_at || new Date().toISOString(),
    detectedLanguage: languageHintFromLead(lead?.language),
  };
}

function webhookLeadAsInboundFromSession(session) {
  if (!session) return null;
  const parts = [
    'Submitted inquiry on file (not a WhatsApp message). Use this as the client request even if they later send only a greeting.',
  ];
  if (session.client_name) parts.push(`Name: ${session.client_name}`);
  if (session.inquiry_summary) parts.push(`Request: ${session.inquiry_summary}`);
  const facts = (Array.isArray(session.confirmed_facts) ? session.confirmed_facts : [])
    .map((row) => (typeof row === 'string' ? row : String(row?.text || '')).trim())
    .filter(Boolean);
  if (facts.length) parts.push(`Details: ${facts.join(' ')}`);
  if (parts.length < 2) return null;
  return {
    id: SYNTHETIC_INBOUND_ID,
    direction: 'in',
    sender_name: session.client_name || 'Client',
    message: parts.join('\n'),
    sent_at: session.created_at || new Date().toISOString(),
    detectedLanguage: languageHintFromLead(session.language),
  };
}

function webhookLeadFilePrompt(session, lead = null) {
  if (!isWebhookIntakeSession(session) && !lead) return '';
  const facts = (Array.isArray(session?.confirmed_facts) ? session.confirmed_facts : [])
    .map((row) => (typeof row === 'string' ? row : String(row?.text || '')).trim())
    .filter(Boolean);
  const leadFacts = readableLeadFacts(lead);
  const extra = extraInquiryTextFromLead(lead);
  const topic = String(lead?.topic || '').trim();
  const hasLeadText = Boolean(topic || leadFacts || extra);
  const summary = hasLeadText ? inquirySummaryFromLead(lead) : (session?.inquiry_summary || 'unknown');
  const category = leadCategoryLabel(lead);
  const source = leadSourceLabel(lead);
  const specialNotes = clipLeadNote(lead?.special_notes);
  const generalNotes = clipLeadNote(lead?.general_notes || lead?.notes);
  return [
    'LEAD FILE ALREADY OPEN: This is the same CRM lead the office chatbot uses. Read topic, saved category, source, facts, general notes, and special notes before writing the first AI reply.',
    `Lead id: ${lead?.id || session?.intake_created_lead_id || 'unknown'}.`,
    `Client name: ${lead?.name || session?.client_name || 'unknown'}.`,
    `Email: ${lead?.email || 'unknown'}.`,
    `Language: ${sessionLanguageFromLead(lead || { language: session?.language }) || session?.language || 'unknown'}.`,
    `Topic: ${topic || summary || 'unknown'}.`,
    `Saved category: ${category || session?.category_id || lead?.category_id || lead?.final_category_id || 'none'}.`,
    `Source: ${source || 'unknown'}.`,
    `Facts: ${leadFacts || extra || facts.join(' ') || 'none yet'}.`,
    `General notes: ${generalNotes || 'none'}.`,
    `Special notes: ${specialNotes || 'none'}.`,
    'Use topic, saved category, source, facts, and notes to understand the inquiry. Do not read general notes or special notes aloud unless the client already said that information.',
    'A greeting-only WhatsApp reply such as hi, thanks, or ok is not a new inquiry. Introduce yourself, acknowledge this lead file, then continue intake from these details. Keep these facts in confirmedFacts and do not replace them with an empty list.',
  ].join(' ');
}

function withWebhookSyntheticInbound(messages, job, session) {
  const existing = Array.isArray(messages) ? messages : [];
  const outreach = isWebhookOutreachJob(job) || isWebhookIntakeSession(session);
  if (!outreach) return existing;
  if (existing.some((row) => String(row?.id || '') === SYNTHETIC_INBOUND_ID)) return existing;
  const synthetic = job?.payload?.syntheticInbound && job.payload.syntheticInbound.message
    ? job.payload.syntheticInbound
    : webhookLeadAsInboundFromSession(session);
  if (!synthetic) return existing;
  return [synthetic, ...existing];
}

function crmLinkIsDifferentCase(crmLink, leadId) {
  if (!crmLink?.leadId || !leadId) return false;
  return String(crmLink.leadId) !== String(leadId);
}

function webhookSessionOwnsCase(session, crmLink, ownedLeadId) {
  const owned = ownedLeadId || session?.intake_created_lead_id;
  if (!isWebhookIntakeSession(session) || !owned) return false;
  if (!crmLink?.linked) return true;
  if (!crmLink.leadId) return true;
  return String(crmLink.leadId) === String(owned);
}

function webhookOutreachPrompt({
  categoryMatched,
  smallWithoutMeeting = false,
  partnerReferral = false,
  officeDeclined = false,
} = {}) {
  const intro = [
    'This inquiry started from a website or Facebook form, not a WhatsApp message from the client.',
    'A CRM lead is already open with their submitted details. That is expected.',
    'Read CURRENT SESSION, LEAD FILE ALREADY OPEN, OTHER CRM INTERACTIONS, and the submitted-inquiry message in the history before you reply.',
    'The client may already have emailed, called, or written WhatsApp. Use those interactions; do not ignore them because this WhatsApp reply is only a greeting.',
    'The first WhatsApp message from the client may be only a greeting such as hi, hello, thanks, or ok. That greeting is not the inquiry. Do not start from scratch and do not ask what they need as if you have no file.',
    'The earlier template message is not the intake introduction. This first AI reply must introduce yourself as the law office virtual intake assistant.',
    'Acknowledge the submitted request in one sentence, then continue intake from those details.',
    'You may say they already sent an inquiry. Do not mention a webhook, Facebook, or that you reached out first.',
    'Do not treat this as an existing office case, do not set classification to unrelated, and do not stop talking because a lead is already open.',
    'After this first AI reply, follow the same WhatsApp intake rules as any other WhatsApp lead, including Small without meeting, partner referral, office-declined categories, eligibility, handover, and meeting booking.',
  ].join(' ');
  if (officeDeclined) {
    return `${intro} The matched category is no longer handled by this office. After the introduction, professionally say so and ask whether they have another legal inquiry. Do not collect intake for the declined category and do not offer a meeting.`;
  }
  if (partnerReferral) {
    return `${intro} The matched category is referred to colleagues. After the introduction, explain that this office does not handle this type of case and that we can refer the client to our colleagues. Do not ask more intake questions for this category and do not offer a meeting.`;
  }
  if (smallWithoutMeeting) {
    return `${intro} This category is Small without meeting. After the introduction, you may ask at most one essential question if a detail is still missing. Do not offer or book a meeting. If the form already makes the request clear, do not ask a question: say that a colleague will get back to the client and take over.`;
  }
  if (categoryMatched) {
    return `${intro} A service category is already matched from the submitted details. After the introduction, add one extra sentence welcoming the client and acknowledging that need, then ask the next follow-up questions as in a regular WhatsApp intake.`;
  }
  return `${intro} No service category is matched yet. Keep the introduction simple, thank them for the inquiry, and ask follow-up questions to understand the need. Do not invent a category.`;
}

function shouldSendWebhookAutomation(mode, session, outreach = false) {
  if (mode === 'disabled') return false;
  if (mode === 'autopilot') return true;
  if (mode === 'copilot' && (outreach || isWebhookIntakeSession(session))) return true;
  return false;
}

function outreachTemplateId(config) {
  return outreachTemplateIds(config)[0] || null;
}

function isWhatsAppWindowClosedError(error) {
  return /24-hour|window is closed|131047/i.test(String(error || ''));
}

function shouldStartWhatsAppIntakeForLead(lead) {
  if (!lead?.id) return { ok: false, reason: 'missing_lead' };
  if (!isWebhookCreatedLead(lead)) {
    if (isManualCreatedLead(lead)) return { ok: false, reason: 'manual_lead' };
    return { ok: false, reason: 'not_webhook_created' };
  }
  if (leadArrivedViaEmail(lead)) return { ok: false, reason: 'email_lead' };
  if (leadCreatedByIntake(lead)) return { ok: false, reason: 'intake_created' };
  if (!isDialableWhatsAppPhone(phoneFromLead(lead))) return { ok: false, reason: 'missing_phone' };
  return { ok: true };
}

module.exports = {
  WEBHOOK_CREATED_BY,
  SYNTHETIC_INBOUND_ID,
  isWebhookCreatedLead,
  isManualCreatedLead,
  leadArrivedViaEmail,
  leadCreatedByIntake,
  categoryMatchedFromLead,
  landingSourceFromLead,
  isWebhookIntakeSession,
  isWebhookOutreachJob,
  languageHintFromLead,
  sessionLanguageFromLead,
  collectTemplateIds,
  outreachSendLanguage,
  outreachTemplateIds,
  phoneFromLead,
  extraInquiryTextFromLead,
  readableLeadFacts,
  inquirySummaryFromLead,
  clipLeadNote,
  leadCategoryLabel,
  leadSourceLabel,
  confirmedFactsFromLead,
  mergeIntakeFacts,
  keepWebhookLeadState,
  crmLinkIsDifferentCase,
  webhookSessionOwnsCase,
  webhookLeadAsInbound,
  webhookLeadAsInboundFromSession,
  webhookLeadFilePrompt,
  withWebhookSyntheticInbound,
  webhookOutreachPrompt,
  shouldSendWebhookAutomation,
  outreachTemplateId,
  isWhatsAppWindowClosedError,
  shouldStartWhatsAppIntakeForLead,
};
