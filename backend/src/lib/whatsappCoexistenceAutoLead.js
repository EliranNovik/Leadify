const { canonicalWhatsAppPhone } = require('./whatsappPhone');

function crmLinkHasLead(link) {
  return Boolean(link?.leadId) || link?.legacyId != null;
}

function phonesAreSameNumber(left, right) {
  const a = canonicalWhatsAppPhone(left);
  const b = canonicalWhatsAppPhone(right);
  return Boolean(a && b && a === b);
}

function isProtectedStaffPhone(phone, protectedPhones) {
  const canonical = canonicalWhatsAppPhone(phone);
  return Boolean(canonical && protectedPhones && protectedPhones.has(canonical));
}

/**
 * Create a lead only when the toggle is on and every lookup finished with no lead.
 * A CRM contact without a lead is still eligible. Any doubt skips creation.
 * WABA numbers and stored employee phones never become auto leads.
 */
function shouldAutoCreateLead({
  enabled,
  phone,
  ownPhone,
  link,
  lookupFailed,
  protectedPhones,
  staffLookupFailed,
} = {}) {
  if (!enabled) return false;
  if (lookupFailed || staffLookupFailed) return false;
  const canonical = canonicalWhatsAppPhone(phone);
  if (!canonical) return false;
  if (phonesAreSameNumber(canonical, ownPhone)) return false;
  if (isProtectedStaffPhone(canonical, protectedPhones)) return false;
  if (crmLinkHasLead(link)) return false;
  return true;
}

module.exports = {
  crmLinkHasLead,
  phonesAreSameNumber,
  isProtectedStaffPhone,
  shouldAutoCreateLead,
};
