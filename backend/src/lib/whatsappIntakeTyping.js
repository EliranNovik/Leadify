const { canSendAutomatedReply } = require('./whatsappIntakeLifecycle');

const TYPING_GRAPH_VERSION = 'v25.0';
const TYPING_INDICATOR_TTL_MS = 25000;

function inboundWhatsAppMessageId(value) {
  const id = String(value || '').trim();
  return id.startsWith('wamid.') ? id : '';
}

function shouldShowIntakeTyping({
  mode,
  lifecycle,
  automationPaused = false,
  messageId,
} = {}) {
  if (String(mode || '') !== 'autopilot') return false;
  if (automationPaused) return false;
  if (!canSendAutomatedReply(lifecycle)) return false;
  return Boolean(inboundWhatsAppMessageId(messageId));
}

function typingIndicatorPayload(messageId) {
  const id = inboundWhatsAppMessageId(messageId);
  if (!id) return null;
  return {
    messaging_product: 'whatsapp',
    status: 'read',
    message_id: id,
    typing_indicator: { type: 'text' },
  };
}

function startIntakeTyping(sendTyping) {
  const inflight = Promise.resolve()
    .then(() => sendTyping())
    .catch(() => null);

  return {
    async stop() {
      await inflight;
    },
  };
}

module.exports = {
  TYPING_GRAPH_VERSION,
  TYPING_INDICATOR_TTL_MS,
  inboundWhatsAppMessageId,
  shouldShowIntakeTyping,
  typingIndicatorPayload,
  startIntakeTyping,
};
