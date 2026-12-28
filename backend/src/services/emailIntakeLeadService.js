const supabase = require('../config/supabase');
const { formatWhatsAppIntakeCaseFacts } = require('../lib/whatsappIntakeCaseFacts');
const { isAuthorizedTestEmail } = require('../lib/emailIntakeTestMode');
const { createLeadRow, languageFields, intakeLeadDisplayName, loadExistingIntakeLead } = require('./whatsappIntakeLeadService');
const store = require('./emailIntakeStore');
const { findExistingCaseForInbound } = require('./emailIntakeExistingCaseService');
const { looksLikeExistingCaseFollowUp } = require('../lib/emailIntakeExistingCase');

async function createEmailIntakeLead({ conversation, session, messages, categoryName }) {
  if (session?.intake_created_lead_id) {
    const existingLead = await loadExistingIntakeLead(session.intake_created_lead_id);
    if (existingLead) {
      return { created: false, leadId: existingLead.id, leadNumber: existingLead.lead_number || null };
    }
  }

  const config = await store.loadConfig();
  const senderEmail = String(conversation?.sender_email || '').trim().toLowerCase();
  const testLead = isAuthorizedTestEmail(senderEmail, config);
  if (!testLead && conversation?.lead_id) {
    const existingLead = await loadExistingIntakeLead(conversation.lead_id);
    if (existingLead) {
      return {
        created: false,
        skipped: 'existing_case',
        leadId: existingLead.id,
        leadNumber: existingLead.lead_number || null,
      };
    }
  }
  if (!testLead) {
    const inbound = [...(messages || [])].reverse().find((row) => String(row?.direction || '') === 'in');
    const existingCase = await findExistingCaseForInbound({
      senderEmail,
      inbound: inbound || { sender_email: senderEmail },
    });
    if (existingCase?.found) {
      return {
        created: false,
        skipped: 'existing_case',
        leadId: existingCase.leadId || null,
        leadNumber: null,
      };
    }
    if (looksLikeExistingCaseFollowUp({
      subject: inbound?.subject,
      body: inbound?.message || inbound?.text,
    })) {
      return {
        created: false,
        skipped: 'existing_case_follow_up',
        leadId: null,
        leadNumber: null,
      };
    }
  }

  const langs = languageFields(session, messages);
  const inbound = [...(messages || [])].reverse().find((row) => String(row?.direction || '') === 'in');
  const name = intakeLeadDisplayName(
    session?.client_name || inbound?.sender_name || senderEmail || 'Email Lead',
    testLead,
  );
  const topic = String(session?.inquiry_summary || categoryName || 'Email Inquiry').trim().slice(0, 180);

  const created = await createLeadRow({
    name,
    email: senderEmail || null,
    phone: null,
    topic,
    language: langs.language,
    source: 'Email',
    sourceCode: null,
  });

  const facts = formatWhatsAppIntakeCaseFacts(session);
  const now = new Date().toISOString();
  const patch = {
    language_id: langs.language_id,
    utm_params: {
      arrived_via_email: true,
      created_by_intake: true,
      created_by_intake_test: testLead,
    },
  };
  if (session?.category_override_id || session?.category_id) {
    patch.category_id = session.category_override_id || session.category_id;
  }
  if (facts) {
    patch.facts = facts;
    patch.facts_created_by = 'email-intake@system';
    patch.facts_created_at = now;
    patch.facts_last_edited_by = 'email-intake@system';
    patch.facts_last_edited_at = now;
  }

  const { error: updateError } = await supabase.from('leads').update(patch).eq('id', created.id);
  if (updateError) console.warn('Email intake lead enrich failed:', updateError.message);

  await store.attachLeadToConversation(conversation.id, { lead_id: created.id });
  try {
    const { linkEmailThreadToLead } = require('./emailIntakeAttachmentService');
    await linkEmailThreadToLead(senderEmail, created.id);
  } catch (error) {
    console.warn('Email intake could not link emails to the new lead:', error.message);
  }
  try {
    await store.updateSession(session.id, { intake_created_lead_id: created.id });
  } catch (error) {
    console.warn('Email intake could not store created lead id:', error.message);
  }

  return {
    created: true,
    leadId: created.id,
    leadNumber: created.lead_number || null,
  };
}

async function ensurePartnerReferralLead({
  conversation,
  session,
  messages,
  categoryName,
  senderEmail,
  persist = true,
} = {}) {
  return ensureSmallWithoutMeetingLead({
    conversation,
    session,
    messages,
    categoryName,
    senderEmail,
    persist,
  });
}

async function ensureSmallWithoutMeetingLead({
  conversation,
  session,
  messages,
  categoryName,
  senderEmail,
  persist = true,
} = {}) {
  if (!persist) {
    return {
      created: !session?.intake_created_lead_id,
      leadId: session?.intake_created_lead_id || 'playground',
      simulated: true,
    };
  }

  const lead = await createEmailIntakeLead({
    conversation,
    session,
    messages,
    categoryName,
  });
  const leadId = lead?.leadId || null;
  if (leadId && lead.skipped !== 'existing_case') {
    try {
      const { fileEmailIntakeAttachmentsToLead } = require('./emailIntakeAttachmentService');
      await fileEmailIntakeAttachmentsToLead({
        senderEmail: senderEmail || conversation?.sender_email,
        leadId,
        messages,
      });
    } catch (error) {
      console.warn('Email intake could not file attachments on the lead:', error.message || error);
    }
  }
  return lead;
}

module.exports = {
  createEmailIntakeLead,
  ensureSmallWithoutMeetingLead,
  ensurePartnerReferralLead,
};
