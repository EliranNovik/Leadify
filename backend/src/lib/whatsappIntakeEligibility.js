const COMPANY_LINE_ID = process.env.PHONE_NUMBER_ID || '601524413037232';

function isCompanyWhatsAppBusinessNumber(id) {
  const value = String(id || '').trim();
  return !value || value === COMPANY_LINE_ID || value === '601524413037232';
}

const { isAuthorizedTestPhone } = require('./whatsappIntakeTestMode');
const { isTerminalLifecycle } = require('./whatsappIntakeLifecycle');

function isCompanyLineMessage(message) {
  return isCompanyWhatsAppBusinessNumber(message?.business_phone_number_id);
}

function isInboundClientMessage(message) {
  return String(message?.direction || '') === 'in';
}

/**
 * Standard intake eligibility. Test phone bypasses CRM-link and stage restrictions only.
 * Company line, inbound direction, opt-out, takeover, and terminal lifecycle still apply.
 */
function intakeOwnsLinkedLead(session, linkedLeadId) {
  const created = session?.intake_created_lead_id;
  return Boolean(created && linkedLeadId && String(created) === String(linkedLeadId));
}

function evaluateIntakeEligibility({
  phone,
  message,
  session,
  config,
  linkedToExistingCase = false,
  linkedLeadId = null,
  leadStage = null,
  landingWhatsAppLead = false,
}) {
  if (!isInboundClientMessage(message) && message) {
    return { eligible: false, reason: 'not_inbound' };
  }
  if (message && !isCompanyLineMessage(message)) {
    return { eligible: false, reason: 'not_company_line' };
  }

  const testBypass = isAuthorizedTestPhone(phone, config);
  if (!testBypass) {
    if (
      linkedToExistingCase
      && !intakeOwnsLinkedLead(session, linkedLeadId)
      && !landingWhatsAppLead
      && !session?.email_intake_conversation_id
    ) {
      return { eligible: false, reason: 'existing_case' };
    }
    if (leadStage != null && Number(leadStage) >= 60) {
      return { eligible: false, reason: 'outside_intake_stage' };
    }
  }

  if (session && isTerminalLifecycle(session.lifecycle)) {
    return { eligible: false, reason: 'terminal_session', testBypass };
  }
  if (session && (session.lifecycle === 'human_owned' || session.lifecycle === 'paused')) {
    return { eligible: true, reason: session.lifecycle, automationPaused: true, testBypass };
  }

  return { eligible: true, reason: testBypass ? 'test_mode' : 'intake', testBypass };
}

function shouldShowOnWhatsAppLeads({ phone, config, normallyVisible }) {
  if (normallyVisible) return true;
  return isAuthorizedTestPhone(phone, config);
}

module.exports = {
  isCompanyLineMessage,
  isInboundClientMessage,
  intakeOwnsLinkedLead,
  evaluateIntakeEligibility,
  shouldShowOnWhatsAppLeads,
};
