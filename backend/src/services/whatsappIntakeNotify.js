const pushNotificationService = require('./pushNotificationService');

async function notifyIntakeStaff({ config, session, conversation, urgent }) {
  const title = urgent ? 'Urgent WhatsApp intake review' : 'WhatsApp intake ready for review';
  const body = urgent
    ? 'An intake conversation needs urgent staff attention.'
    : 'An intake conversation is ready for legal team review.';
  const url = conversation?.lead_id
    ? `/whatsapp?lead=${encodeURIComponent(conversation.lead_id)}`
    : `/whatsapp-leads?phone=${encodeURIComponent(conversation?.canonical_phone || '')}`;
  const payload = {
    title,
    body,
    url,
    type: 'whatsapp_intake',
    id: session?.id || conversation?.id || null,
    tag: `whatsapp-intake-${session?.id || conversation?.id || 'unknown'}`,
  };

  const userIds = Array.isArray(config?.responsible_user_ids) ? config.responsible_user_ids.filter(Boolean) : [];
  try {
    if (userIds.length === 0) {
      await pushNotificationService.sendNotificationToAll(payload);
      return;
    }
    await Promise.all(userIds.map((userId) => pushNotificationService.sendNotificationToUser(userId, payload)));
  } catch (error) {
    console.warn('WhatsApp intake notification failed:', error.message || error);
  }
}

module.exports = { notifyIntakeStaff };
