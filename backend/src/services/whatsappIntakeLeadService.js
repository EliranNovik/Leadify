const supabase = require('../config/supabase');
const { canonicalWhatsAppPhone, collectWhatsAppPhoneVariants } = require('../lib/whatsappPhone');
const { extractParenthesizedSourceCode, messageTextHasHebrew } = require('../lib/whatsappInboundSourceCode');
const { resolveIntakeCrmLink } = require('../lib/whatsappIntakeCrmLink');
const { formatWhatsAppIntakeCaseFacts, extractEmailFromMessages } = require('../lib/whatsappIntakeCaseFacts');
const { isAuthorizedTestPhone } = require('../lib/whatsappIntakeTestMode');
const store = require('./whatsappIntakeStore');

function intakeLeadDisplayName(name, testLead) {
  const base = String(name || '').trim() || 'WhatsApp Lead';
  if (!testLead) return base;
  if (/\(test\)\s*$/i.test(base)) return base;
  return `${base} (test)`;
}

function languageFields(session, messages) {
  const stored = String(session?.language || '').trim().toLowerCase();
  const hebrew = stored.startsWith('he') || stored === 'iw' || stored.includes('hebrew')
    || (messages || []).some((row) => String(row?.direction || '') === 'in' && messageTextHasHebrew(row.transcript || row.message || ''));
  return hebrew
    ? { language: 'HE', language_id: 2 }
    : { language: 'English', language_id: 1 };
}

async function resolveWhatsAppSource(messages) {
  const inbound = [...(messages || [])].reverse().find((row) => String(row?.direction || '') === 'in');
  const text = [inbound?.message, inbound?.caption, inbound?.transcript].filter(Boolean).join('\n');
  const sourceCode = extractParenthesizedSourceCode(text);
  if (sourceCode == null) return { source: 'WhatsApp', sourceCode: null, sourceId: null };
  const { data } = await supabase
    .from('misc_leadsource')
    .select('id, name, active')
    .eq('code', sourceCode)
    .maybeSingle();
  if (!data || data.active === false) return { source: 'WhatsApp', sourceCode: null, sourceId: null };
  return { source: data.name || 'WhatsApp', sourceCode, sourceId: data.id };
}

async function createLeadRow({ name, email, phone, topic, language, source, sourceCode, createdBy }) {
  const createdByValue = String(createdBy || '').trim() || 'whatsapp-intake@system';
  const payload = {
    p_lead_name: name,
    p_lead_email: email,
    p_lead_phone: phone,
    p_lead_topic: topic,
    p_lead_language: language,
    p_lead_source: source,
    p_created_by: createdByValue,
    p_balance_currency: 'NIS',
    p_proposal_currency: 'NIS',
  };
  if (sourceCode != null) {
    const created = await supabase.rpc('create_lead_with_source_validation', {
      ...payload,
      p_source_code: sourceCode,
      p_language_id: language === 'HE' ? 2 : 1,
    });
    if (!created.error && created.data?.[0]?.id) return created.data[0];
  }
  const v4 = await supabase.rpc('create_new_lead_v4', payload);
  if (!v4.error && v4.data?.[0]?.id) return v4.data[0];
  const v3 = await supabase.rpc('create_new_lead_v3', {
    p_lead_name: name,
    p_lead_email: email,
    p_lead_phone: phone,
    p_lead_topic: topic,
    p_lead_language: language,
    p_lead_source: source,
    p_created_by: createdByValue,
  });
  if (v3.error) throw v3.error;
  if (!v3.data?.[0]?.id) throw new Error('Lead create returned no id');
  return v3.data[0];
}

async function linkPhoneMessagesToLead(phone, leadId) {
  const variants = collectWhatsAppPhoneVariants([phone]);
  if (!variants.length || !leadId) return 0;
  const { data, error } = await supabase
    .from('whatsapp_messages')
    .update({ lead_id: leadId })
    .in('phone_number', variants)
    .is('lead_id', null)
    .is('legacy_id', null)
    .select('id');
  if (error) throw error;
  return (data || []).length;
}

async function copyPhoneMessagesToLead(phone, leadId) {
  const variants = collectWhatsAppPhoneVariants([phone]);
  if (!variants.length || !leadId) return 0;
  const { data, error } = await supabase
    .from('whatsapp_messages')
    .select('whatsapp_message_id, phone_number, sender_name, direction, message, caption, sent_at, whatsapp_status, message_type, media_url, media_id, media_filename, media_mime_type, media_size, voice_note, transcript, template_id, business_phone_number_id, lead_id')
    .in('phone_number', variants)
    .order('sent_at', { ascending: true })
    .limit(400);
  if (error) throw error;

  const existingIds = new Set(
    (data || [])
      .filter((row) => String(row.lead_id || '') === String(leadId) && row.whatsapp_message_id)
      .map((row) => String(row.whatsapp_message_id)),
  );
  const copies = [];
  const seen = new Set(existingIds);
  for (const row of data || []) {
    const messageId = String(row.whatsapp_message_id || '').trim();
    if (!messageId || seen.has(messageId)) continue;
    seen.add(messageId);
    copies.push({
      lead_id: leadId,
      legacy_id: null,
      contact_id: null,
      phone_number: row.phone_number,
      sender_name: row.sender_name,
      direction: row.direction,
      message: row.message,
      caption: row.caption,
      sent_at: row.sent_at,
      whatsapp_status: row.whatsapp_status,
      message_type: row.message_type,
      media_url: row.media_url,
      media_id: row.media_id,
      media_filename: row.media_filename,
      media_mime_type: row.media_mime_type,
      media_size: row.media_size,
      voice_note: row.voice_note,
      transcript: row.transcript,
      template_id: row.template_id,
      whatsapp_message_id: row.whatsapp_message_id,
      business_phone_number_id: row.business_phone_number_id,
    });
  }
  if (!copies.length) return 0;
  const inserted = await supabase.from('whatsapp_messages').insert(copies).select('id');
  if (inserted.error) throw inserted.error;
  return (inserted.data || []).length;
}

async function loadExistingIntakeLead(leadId) {
  if (!leadId) return null;
  const { data } = await supabase.from('leads').select('id, lead_number').eq('id', leadId).maybeSingle();
  return data || null;
}

async function createIntakeLead({ conversation, session, phone, messages, categoryName }) {
  if (session?.intake_created_lead_id) {
    const existingLead = await loadExistingIntakeLead(session.intake_created_lead_id);
    if (existingLead) {
      return { created: false, leadId: existingLead.id, leadNumber: existingLead.lead_number || null };
    }
  }

  const config = await store.loadConfig();
  const testLead = isAuthorizedTestPhone(phone, config);
  const existing = await resolveIntakeCrmLink(phone, messages);
  if (!testLead && existing.linked && String(existing.leadId || '') !== String(session?.intake_created_lead_id || '')) {
    return { created: false, skipped: 'existing_case' };
  }

  const canonical = canonicalWhatsAppPhone(phone);
  const langs = languageFields(session, messages);
  const source = await resolveWhatsAppSource(messages);
  const email = extractEmailFromMessages(messages);
  const inbound = [...(messages || [])].reverse().find((row) => String(row?.direction || '') === 'in');
  const name = intakeLeadDisplayName(session?.client_name || inbound?.sender_name || canonical || 'WhatsApp Lead', testLead);
  const topic = String(session?.inquiry_summary || categoryName || 'WhatsApp Inquiry').trim().slice(0, 180);

  const created = await createLeadRow({
    name,
    email,
    phone: canonical,
    topic,
    language: langs.language,
    source: source.source,
    sourceCode: source.sourceCode,
  });

  const facts = formatWhatsAppIntakeCaseFacts(session);
  const now = new Date().toISOString();
  const patch = {
    language_id: langs.language_id,
    utm_params: {
      arrived_via_whatsapp: true,
      whatsapp_source_code: source.sourceCode,
      created_by_intake: true,
      created_by_intake_test: testLead,
    },
  };
  if (session?.category_override_id || session?.category_id) {
    patch.category_id = session.category_override_id || session.category_id;
  }
  if (source.sourceId) patch.source_id = source.sourceId;
  if (facts) {
    patch.facts = facts;
    patch.facts_created_by = 'whatsapp-intake@system';
    patch.facts_created_at = now;
    patch.facts_last_edited_by = 'whatsapp-intake@system';
    patch.facts_last_edited_at = now;
  }
  if (session?.jurisdiction) patch.topic = topic;

  const { error: updateError } = await supabase.from('leads').update(patch).eq('id', created.id);
  if (updateError) console.warn('WhatsApp intake lead enrich failed:', updateError.message);

  await linkPhoneMessagesToLead(canonical, created.id);
  if (testLead) {
    try {
      await copyPhoneMessagesToLead(canonical, created.id);
    } catch (error) {
      console.warn('WhatsApp intake could not copy test messages onto the new lead:', error.message);
    }
  }
  await store.attachLeadToConversation(conversation.id, { lead_id: created.id });
  try {
    await store.updateSession(session.id, { intake_created_lead_id: created.id });
  } catch (error) {
    console.warn('WhatsApp intake could not store created lead id:', error.message);
  }

  return {
    created: true,
    leadId: created.id,
    leadNumber: created.lead_number || null,
  };
}

async function ensureSmallWithoutMeetingLead({
  conversation,
  session,
  phone,
  messages,
  categoryName,
  persist = true,
} = {}) {
  return ensurePartnerReferralLead({
    conversation,
    session,
    phone,
    messages,
    categoryName,
    persist,
  });
}

async function ensurePartnerReferralLead({
  conversation,
  session,
  phone,
  messages,
  categoryName,
  persist = true,
} = {}) {
  if (session?.intake_created_lead_id) {
    return {
      created: false,
      leadId: session.intake_created_lead_id,
    };
  }
  if (!persist) {
    return {
      created: true,
      leadId: 'playground',
      simulated: true,
    };
  }
  return createIntakeLead({
    conversation,
    session,
    phone,
    messages,
    categoryName,
  });
}

module.exports = {
  createIntakeLead,
  ensurePartnerReferralLead,
  ensureSmallWithoutMeetingLead,
  createLeadRow,
  languageFields,
  intakeLeadDisplayName,
  loadExistingIntakeLead,
};
