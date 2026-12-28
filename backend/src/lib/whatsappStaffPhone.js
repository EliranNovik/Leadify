const { canonicalWhatsAppPhone, digitsOnlyPhone } = require('./whatsappPhone');

const COMPANY_WHATSAPP_DISPLAY_PHONE = '972552780162';

function phoneDigits(value) {
  return digitsOnlyPhone(value);
}

function canonicalPhone(value) {
  return canonicalWhatsAppPhone(value) || phoneDigits(value);
}

function phonesMatch(left, right) {
  const a = canonicalPhone(left);
  const b = canonicalPhone(right);
  return Boolean(a && b && a === b);
}

function isGenericContactName(name) {
  const trimmed = String(name || '').trim();
  return !trimmed || /^call from\b/i.test(trimmed);
}

/**
 * History threads should be keyed by the customer, never by the WABA's own number.
 * Media follow-ups sometimes omit `to`, which previously stored outbound rows under the business phone.
 */
function resolveHistoryCustomerPhone({
  threadId,
  from,
  to,
  displayPhone,
  outbound = false,
} = {}) {
  const business = canonicalPhone(displayPhone);
  const ordered = outbound ? [threadId, to, from] : [threadId, from, to];
  for (const value of ordered) {
    const digits = canonicalPhone(value);
    if (digits && digits !== business) return String(value).trim();
  }
  return '';
}

function isWabaOwnNumberChat(customerPhone, displayPhone) {
  return phonesMatch(customerPhone, displayPhone);
}

function staffPhoneSetFromRows(rows, extraPhones = []) {
  const phones = new Set();
  const add = (value) => {
    const digits = canonicalPhone(value);
    if (digits) phones.add(digits);
  };
  add(COMPANY_WHATSAPP_DISPLAY_PHONE);
  for (const extra of extraPhones) add(extra);
  for (const row of rows || []) add(row?.display_phone_number);
  return phones;
}

function isStaffWhatsAppPhone(phone, staffPhones) {
  const digits = canonicalPhone(phone);
  return Boolean(digits && staffPhones && staffPhones.has(digits));
}

function staffContactScore(contact, staffPhone) {
  const phoneMatch = phonesMatch(contact?.phone, staffPhone);
  const mobileMatch = phonesMatch(contact?.mobile, staffPhone);
  const generic = isGenericContactName(contact?.name);
  const companyLike = /\b(ltd|inc|llc|tours|company|co\.)\b/i.test(String(contact?.name || ''));
  return (phoneMatch ? 4 : 0) + (mobileMatch ? 1 : 0) + (generic || companyLike ? 0 : 2);
}

/** One staff-number chat should attach to a single CRM contact, not every row that stored that mobile. */
function pickStaffConversationContact(contacts, staffPhone) {
  const list = Array.isArray(contacts) ? contacts.filter(Boolean) : [];
  if (!list.length) return null;
  return [...list].sort((left, right) => {
    const scoreDiff = staffContactScore(right, staffPhone) - staffContactScore(left, staffPhone);
    if (scoreDiff) return scoreDiff;
    return Number(left.id) - Number(right.id);
  })[0];
}

function restrictMatchesForStaffPhone({
  staffPhone,
  contacts = [],
  matchingContactIds = [],
  matchingContactsWithLeads = [],
  matchingLeads = [],
} = {}) {
  const matchedContacts = contacts.filter((contact) => matchingContactIds.includes(contact.id));
  const chosen = pickStaffConversationContact(matchedContacts, staffPhone);
  if (!chosen) {
    return {
      matchingContactIds: [],
      matchingContactsWithLeads: [],
      matchingLeads: matchingLeads.slice(0, 1),
    };
  }

  const chosenLinks = matchingContactsWithLeads.find((row) => row.contactId === chosen.id);
  const allowedNew = new Set();
  const allowedLegacy = new Set();
  for (const link of chosenLinks?.contactLinks || []) {
    if (link?.newlead_id) allowedNew.add(String(link.newlead_id));
    if (link?.lead_id != null) allowedLegacy.add(Number(link.lead_id));
  }
  if (chosen.newlead_id) allowedNew.add(String(chosen.newlead_id));

  return {
    matchingContactIds: [chosen.id],
    matchingContactsWithLeads: chosenLinks ? [chosenLinks] : [{ contactId: chosen.id, contactLinks: [] }],
    matchingLeads: matchingLeads.filter((lead) => {
      if (lead?.type === 'new') return allowedNew.has(String(lead.data?.id));
      if (lead?.type === 'legacy') return allowedLegacy.has(Number(lead.data?.id));
      return false;
    }),
  };
}

module.exports = {
  COMPANY_WHATSAPP_DISPLAY_PHONE,
  resolveHistoryCustomerPhone,
  isWabaOwnNumberChat,
  staffPhoneSetFromRows,
  isStaffWhatsAppPhone,
  pickStaffConversationContact,
  restrictMatchesForStaffPhone,
  canonicalPhone,
};
