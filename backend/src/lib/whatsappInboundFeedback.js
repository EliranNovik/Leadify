function firstNonEmpty(...values) {
  for (const value of values) {
    const text = String(value ?? '').trim();
    if (text && text !== 'undefined' && text !== 'null') return text;
  }
  return '';
}

function formatInboundButtonMessage(button) {
  const text = firstNonEmpty(button?.text, button?.title);
  const payload = firstNonEmpty(button?.payload, button?.id);
  if (/^reschedule$/i.test(payload) || /^reschedule$/i.test(text)) {
    return {
      message: '📅 Client clicked "Reschedule" button',
      messageType: 'button_response',
    };
  }
  const label = text || payload || 'Button reply';
  return {
    message: `WhatsApp button: ${label}`,
    messageType: 'button_response',
  };
}

function formatInboundInteractiveMessage(interactive) {
  if (interactive?.type === 'button_reply') {
    const label = firstNonEmpty(
      interactive.button_reply?.title,
      interactive.button_reply?.id,
    );
    return {
      message: `WhatsApp button: ${label || 'Button reply'}`,
      messageType: 'button_response',
    };
  }
  if (interactive?.type === 'list_reply') {
    const label = firstNonEmpty(
      interactive.list_reply?.title,
      interactive.list_reply?.description,
      interactive.list_reply?.id,
    );
    return {
      message: `WhatsApp list: ${label || 'List option'}`,
      messageType: 'list_response',
    };
  }
  if (interactive?.type === 'nfm_reply') {
    const body = firstNonEmpty(
      interactive.nfm_reply?.body,
      interactive.nfm_reply?.name,
    );
    return {
      message: body ? `WhatsApp form: ${body}` : 'WhatsApp form reply',
      messageType: 'text',
    };
  }
  return {
    message: `[Interactive WhatsApp message: ${interactive?.type || 'unknown'}]`,
    messageType: 'text',
  };
}

function formatInboundReactionMessage(reaction) {
  const emoji = firstNonEmpty(reaction?.emoji);
  if (!emoji) {
    return {
      message: 'WhatsApp reaction removed',
      messageType: 'text',
    };
  }
  return {
    message: `Reacted ${emoji}`,
    messageType: 'text',
  };
}

/** Meta sometimes reuses the original message id for a reaction; never collide with the parent row. */
function uniqueReactionWhatsAppId(messageId, reaction) {
  const parent = firstNonEmpty(reaction?.message_id);
  const id = firstNonEmpty(messageId);
  const emoji = firstNonEmpty(reaction?.emoji) || 'removed';
  if (id && id !== parent) return id;
  if (parent) return `${parent}:reaction:${emoji}`;
  if (id) return `${id}:reaction:${emoji}`;
  return `reaction:${emoji}`;
}

module.exports = {
  firstNonEmpty,
  formatInboundButtonMessage,
  formatInboundInteractiveMessage,
  formatInboundReactionMessage,
  uniqueReactionWhatsAppId,
};
