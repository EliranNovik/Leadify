const WHATSAPP_DELIVERY_REASONS = {
  130429: 'WhatsApp rate-limited this send. Try again in a few minutes.',
  131021: 'WhatsApp blocked a message from a number to itself.',
  131026: 'WhatsApp could not deliver this message. The number may not have WhatsApp, or the account cannot receive messages.',
  131031: 'This WhatsApp business account is locked.',
  131045: 'WhatsApp temporarily limited messages to this number.',
  131047: 'More than 24 hours have passed since the customer last replied. Send a template to reopen the chat.',
  131048: 'WhatsApp held this message because of spam limits.',
  131049: 'This number cannot receive marketing or utility messages right now.',
  131051: 'WhatsApp does not support this message type.',
  131053: 'WhatsApp could not download the media for this message.',
  132000: 'The WhatsApp template is missing or incomplete.',
  132001: 'The WhatsApp template was not found. Sync templates in Admin.',
  132005: 'This WhatsApp template is paused.',
  132007: 'This WhatsApp template is disabled.',
  132012: 'The template parameter count does not match Meta.',
  132015: 'This WhatsApp template is paused.',
  132016: 'This WhatsApp template is disabled.',
  133010: 'This phone number is not registered on WhatsApp.',
};

function uniqueErrorParts(values) {
  const seen = new Set();
  const parts = [];
  for (const value of values) {
    const text = String(value ?? '').replace(/\s+/g, ' ').trim().replace(/[.]+$/g, '');
    if (!text) continue;
    const key = text.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    parts.push(text);
  }
  return parts;
}

function parseWhatsAppErrorCode(raw) {
  const match = String(raw || '').match(/\b(13\d{4})\b/);
  if (!match) return null;
  const code = Number(match[1]);
  return Number.isFinite(code) ? code : null;
}

function formatWhatsAppDeliveryError(fields = {}) {
  const code = Number(fields.code);
  if (Number.isFinite(code) && WHATSAPP_DELIVERY_REASONS[code]) {
    return `${WHATSAPP_DELIVERY_REASONS[code]} (${code})`;
  }
  const parts = uniqueErrorParts([
    fields.code,
    fields.title,
    fields.message,
    fields.details,
    fields.userMsg,
  ]);
  return parts.length ? parts.join(' · ') : null;
}

module.exports = {
  WHATSAPP_DELIVERY_REASONS,
  parseWhatsAppErrorCode,
  formatWhatsAppDeliveryError,
};
