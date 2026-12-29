'use strict';

function trimId(value) {
  return String(value || '').trim();
}

function isCompanySendLine(phoneNumberId, companyPhoneNumberId) {
  const id = trimId(phoneNumberId);
  const companyId = trimId(companyPhoneNumberId);
  return !id || Boolean(companyId) && id === companyId;
}

function graphMessagesUrl(apiBase, phoneNumberId) {
  return `${String(apiBase || '').replace(/\/+$/, '')}/${trimId(phoneNumberId)}/messages`;
}

function graphMediaUrl(apiBase, phoneNumberId) {
  return `${String(apiBase || '').replace(/\/+$/, '')}/${trimId(phoneNumberId)}/media`;
}

/** PostgREST filter: company line includes untagged rows; employee lines are exact. */
function customerWindowOrFilter(phoneNumberId, companyPhoneNumberId) {
  const companyId = trimId(companyPhoneNumberId);
  if (isCompanySendLine(phoneNumberId, companyId)) {
    return `business_phone_number_id.is.null,business_phone_number_id.eq.${companyId}`;
  }
  return null;
}

module.exports = {
  isCompanySendLine,
  graphMessagesUrl,
  graphMediaUrl,
  customerWindowOrFilter,
};
