const supabase = require('../config/supabase');
const whatsappStore = require('./whatsappIntakeStore');
const emailStore = require('./emailIntakeStore');
const {
  isMissingRelationError,
  manualInteractionIsEmployeeSaved,
  jsonManualInteractionsHaveEmployee,
  outboundWhatsAppIsEmployee,
  uniqueNonEmpty,
} = require('../lib/whatsappIntakeEmployeeInteraction');

const ACTIVE_LIFECYCLES = 'closed,opted_out,ineligible,human_owned';

function warnGuard(scope, error) {
  if (isMissingRelationError(error)) return;
  console.warn(`Intake employee-interaction guard ${scope} failed:`, error?.message || error);
}

async function leadHasEmployeeCrmInteraction(leadId) {
  if (!leadId) return false;
  const id = String(leadId);

  try {
    const { data, error } = await supabase
      .from('lead_manual_interactions')
      .select('id, employee, employee_id')
      .eq('lead_id', id)
      .limit(25);
    if (error) warnGuard('manual table', error);
    else if ((data || []).some(manualInteractionIsEmployeeSaved)) return true;
  } catch (error) {
    warnGuard('manual table', error);
  }

  try {
    const { data, error } = await supabase
      .from('leads')
      .select('manual_interactions')
      .eq('id', id)
      .maybeSingle();
    if (error) warnGuard('manual json', error);
    else if (jsonManualInteractionsHaveEmployee(data?.manual_interactions)) return true;
  } catch (error) {
    warnGuard('manual json', error);
  }

  try {
    const { data, error } = await supabase
      .from('whatsapp_messages')
      .select('id, direction, sender_name')
      .eq('lead_id', id)
      .eq('direction', 'out')
      .limit(25);
    if (error) warnGuard('whatsapp outbound', error);
    else if ((data || []).some(outboundWhatsAppIsEmployee)) return true;
  } catch (error) {
    warnGuard('whatsapp outbound', error);
  }

  return false;
}

async function markWhatsAppSessionHumanOwned(session) {
  if (!session?.id) return;
  if (['opted_out', 'closed', 'ineligible', 'human_owned'].includes(String(session.lifecycle || ''))) {
    return;
  }
  await whatsappStore.invalidatePendingSuggestions(session.id, 'human_takeover');
  if (session.conversation_id) {
    await whatsappStore.cancelOpenJobs(session.conversation_id, 'human_takeover');
  }
  await whatsappStore.updateSession(session.id, { lifecycle: 'human_owned' });
}

async function markEmailSessionHumanOwned(session) {
  if (!session?.id) return;
  if (['opted_out', 'closed', 'ineligible', 'human_owned'].includes(String(session.lifecycle || ''))) {
    return;
  }
  await emailStore.invalidatePendingSuggestions(session.id, 'human_takeover');
  if (session.conversation_id) {
    await emailStore.cancelOpenJobs(session.conversation_id, 'human_takeover');
  }
  await emailStore.updateSession(session.id, { lifecycle: 'human_owned' });
}

async function loadLeadContact(leadId) {
  if (!leadId) return null;
  const { data, error } = await supabase
    .from('leads')
    .select('id, phone, mobile, email')
    .eq('id', String(leadId))
    .maybeSingle();
  if (error) {
    warnGuard('lead contact', error);
    return null;
  }
  return data || null;
}

async function stopWhatsAppIntakeForLead(leadId, extraPhones = []) {
  const phones = [...extraPhones];
  if (leadId) {
    try {
      const { data, error } = await supabase
        .from('whatsapp_intake_sessions')
        .select('id, conversation_id, lifecycle')
        .eq('intake_created_lead_id', String(leadId))
        .not('lifecycle', 'in', `(${ACTIVE_LIFECYCLES})`);
      if (error) warnGuard('whatsapp sessions', error);
      else {
        for (const session of data || []) {
          await markWhatsAppSessionHumanOwned(session);
        }
      }
    } catch (error) {
      warnGuard('whatsapp sessions', error);
    }

    try {
      const { data, error } = await supabase
        .from('whatsapp_intake_conversations')
        .select('id, canonical_phone')
        .eq('lead_id', String(leadId));
      if (error) warnGuard('whatsapp conversations', error);
      else {
        for (const conversation of data || []) {
          phones.push(conversation.canonical_phone);
          const session = await whatsappStore.getActiveSession(conversation.id);
          await markWhatsAppSessionHumanOwned(session);
        }
      }
    } catch (error) {
      warnGuard('whatsapp conversations', error);
    }
  }

  const { handleManualStaffSend } = require('./whatsappIntakeWorker');
  for (const phone of uniqueNonEmpty(phones)) {
    try {
      await handleManualStaffSend(phone);
    } catch (error) {
      warnGuard(`whatsapp phone ${phone}`, error);
    }
  }
}

async function stopEmailIntakeForLead(leadId, extraEmails = []) {
  const emails = [...extraEmails];
  if (leadId) {
    try {
      const { data, error } = await supabase
        .from('email_intake_sessions')
        .select('id, conversation_id, lifecycle')
        .eq('intake_created_lead_id', String(leadId))
        .not('lifecycle', 'in', `(${ACTIVE_LIFECYCLES})`);
      if (error) warnGuard('email sessions', error);
      else {
        for (const session of data || []) {
          await markEmailSessionHumanOwned(session);
        }
      }
    } catch (error) {
      warnGuard('email sessions', error);
    }

    try {
      const { data, error } = await supabase
        .from('email_intake_conversations')
        .select('id, sender_email')
        .eq('lead_id', String(leadId));
      if (error) warnGuard('email conversations', error);
      else {
        for (const conversation of data || []) {
          emails.push(conversation.sender_email);
          const session = await emailStore.getActiveSession(conversation.id);
          await markEmailSessionHumanOwned(session);
        }
      }
    } catch (error) {
      warnGuard('email conversations', error);
    }
  }

  const { handleManualStaffSend } = require('./emailIntakeWorker');
  for (const email of uniqueNonEmpty(emails)) {
    try {
      await handleManualStaffSend(email);
    } catch (error) {
      warnGuard(`email ${email}`, error);
    }
  }
}

async function stopIntakeForLead({
  leadId = null,
  phone = null,
  email = null,
} = {}) {
  const lead = await loadLeadContact(leadId);
  await stopWhatsAppIntakeForLead(leadId, [phone, lead?.phone, lead?.mobile]);
  await stopEmailIntakeForLead(leadId, [email, lead?.email]);
  return { stopped: true };
}

async function stopIntakeIfEmployeeInteracted({ leadId = null, phone = null } = {}) {
  if (!leadId) return { stopped: false, reason: 'missing_lead' };
  const hasInteraction = await leadHasEmployeeCrmInteraction(leadId);
  if (!hasInteraction) return { stopped: false, reason: 'no_employee_interaction' };
  await stopIntakeForLead({ leadId, phone });
  return { stopped: true, reason: 'employee_interaction' };
}

module.exports = {
  leadHasEmployeeCrmInteraction,
  stopIntakeForLead,
  stopIntakeIfEmployeeInteracted,
};
