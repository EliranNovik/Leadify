/**
 * PEX (partner-firm agent) owns delivery on their WhatsApp threads.
 * CRM still saves the row and pings PEX; Meta must not send those messages.
 */
function shouldSkipMetaWhatsAppSend({ isPexThread, forceMetaSend } = {}) {
  if (forceMetaSend) return false;
  return Boolean(isPexThread);
}

module.exports = {
  shouldSkipMetaWhatsAppSend,
};
