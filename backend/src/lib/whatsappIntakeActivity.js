const { canonicalWhatsAppPhone, collectWhatsAppPhoneVariants } = require('./whatsappPhone');

function displayPhone(phone) {
  const canonical = canonicalWhatsAppPhone(phone);
  return canonical ? `+${canonical}` : String(phone || '').trim();
}

function usablePersonName(value, phone) {
  const name = String(value || '').trim();
  if (!name) return '';
  if (name.toLowerCase() === 'intake assistant') return '';
  const digits = name.replace(/\D/g, '');
  const phoneDigits = canonicalWhatsAppPhone(phone);
  if (digits && phoneDigits && (digits === phoneDigits || digits === phoneDigits.slice(-digits.length))) return '';
  if (/^\+?\d[\d\s-]{6,}$/.test(name)) return '';
  return name;
}

function pickDisplayName({ clientName, senderName, phone }) {
  return usablePersonName(clientName, phone)
    || usablePersonName(senderName, phone)
    || displayPhone(phone)
    || 'Unknown contact';
}

function friendlyIntakeError(error) {
  const text = String(error || '').trim();
  if (!text) return 'The intake job failed.';
  if (/reply is required/i.test(text)) return 'The AI answer had no WhatsApp text to send. The worker retried, then stopped.';
  if (/did not return JSON/i.test(text)) return 'The AI did not return a usable structured reply. The worker retried, then stopped.';
  if (/reply violates legal intake limits/i.test(text)) return 'The assistant reply broke the legal intake limits.';
  if (/categoryId is not an active category/i.test(text)) return 'The assistant picked a category that is not active.';
  if (/Fact reference/i.test(text)) return 'The assistant cited a message that is not in this chat.';
  if (/OPENAI_API_KEY/i.test(text)) return 'The AI key is missing on the backend.';
  return text;
}

function friendlyAuditAction(action, detail = {}) {
  const value = String(action || '').trim();
  if (value === 'model_turn') {
    const classification = String(detail.classification || '').trim();
    const lifecycle = String(detail.lifecycle || '').trim();
    if (classification && lifecycle) return `Assistant processed the inquiry · ${classification} · ${lifecycle}`;
    return 'Assistant processed the inquiry';
  }
  return value.replace(/_/g, ' ') || 'Activity';
}

function previewText(value, max = 140) {
  const text = String(value || '').replace(/\s+/g, ' ').trim();
  if (!text) return '';
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

function clientKey(row) {
  return canonicalWhatsAppPhone(row?.phone || row?.displayPhone || row?.payload?.phone || '')
    || String(row?.conversation_id || row?.id || '');
}

function uniqueByClient(rows, countField) {
  const seen = new Map();
  for (const row of rows || []) {
    const key = clientKey(row);
    if (!key) continue;
    const current = seen.get(key);
    if (!current) {
      seen.set(key, { ...row, [countField]: 1 });
      continue;
    }
    current[countField] += 1;
  }
  return [...seen.values()];
}

async function loadActivityContext(supabase, { conversationIds, sessionIds }) {
  const conversations = conversationIds.length
    ? (await supabase.from('whatsapp_intake_conversations').select('id, canonical_phone, dataset, lead_id, legacy_id, contact_id').in('id', conversationIds)).data || []
    : [];
  const sessions = sessionIds.length
    ? (await supabase.from('whatsapp_intake_sessions').select('id, conversation_id, client_name, lifecycle, classification_status, inquiry_summary, language, last_inbound_at').in('id', sessionIds)).data || []
    : [];

  const conversationById = new Map(conversations.map((row) => [row.id, row]));
  const sessionById = new Map(sessions.map((row) => [row.id, row]));
  const phones = [...new Set(conversations.map((row) => canonicalWhatsAppPhone(row.canonical_phone)).filter(Boolean))];
  const variants = collectWhatsAppPhoneVariants(phones);
  const latestInboundByPhone = new Map();

  if (variants.length) {
    const { data: messages } = await supabase
      .from('whatsapp_messages')
      .select('phone_number, sender_name, message, caption, sent_at, direction')
      .eq('direction', 'in')
      .in('phone_number', variants)
      .order('sent_at', { ascending: false })
      .limit(400);
    for (const row of messages || []) {
      const phone = canonicalWhatsAppPhone(row.phone_number);
      if (!phone || latestInboundByPhone.has(phone)) continue;
      latestInboundByPhone.set(phone, row);
    }
  }

  return { conversationById, sessionById, latestInboundByPhone };
}

function attachChatContext(row, context) {
  const conversation = context.conversationById.get(row.conversation_id) || null;
  const session = context.sessionById.get(row.session_id) || null;
  const phone = canonicalWhatsAppPhone(conversation?.canonical_phone || row.payload?.phone || '');
  const inbound = phone ? context.latestInboundByPhone.get(phone) : null;
  const displayName = pickDisplayName({
    clientName: session?.client_name,
    senderName: inbound?.sender_name,
    phone,
  });
  return {
    ...row,
    phone: phone || null,
    displayPhone: displayPhone(phone),
    displayName,
    inquirySummary: session?.inquiry_summary || null,
    lifecycle: session?.lifecycle || row.detail?.lifecycle || null,
    classification: session?.classification_status || row.detail?.classification || null,
    language: session?.language || null,
    lastInboundPreview: previewText(inbound?.message || inbound?.caption || ''),
    lastInboundAt: inbound?.sent_at || session?.last_inbound_at || null,
    chatPath: phone ? `/whatsapp-leads?phone=${encodeURIComponent(phone)}` : null,
  };
}

async function enrichIntakeActivity(supabase, { failedJobs = [], audit = [] } = {}) {
  const conversationIds = [...new Set([...failedJobs, ...audit].map((row) => row.conversation_id).filter(Boolean))];
  const sessionIds = [...new Set([...failedJobs, ...audit].map((row) => row.session_id).filter(Boolean))];
  const context = await loadActivityContext(supabase, { conversationIds, sessionIds });
  const enrichedFailed = failedJobs.map((job) => ({
    ...attachChatContext(job, context),
    friendlyError: friendlyIntakeError(job.last_error),
  }));
  const enrichedAudit = audit.map((row) => ({
    ...attachChatContext(row, context),
    friendlyAction: friendlyAuditAction(row.action, row.detail || {}),
  }));
  return {
    failedJobs: uniqueByClient(enrichedFailed, 'failureCount'),
    audit: uniqueByClient(enrichedAudit, 'turnCount'),
  };
}

module.exports = {
  displayPhone,
  usablePersonName,
  pickDisplayName,
  friendlyIntakeError,
  friendlyAuditAction,
  previewText,
  clientKey,
  uniqueByClient,
  enrichIntakeActivity,
};
