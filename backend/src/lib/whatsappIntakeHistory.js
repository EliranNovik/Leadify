const SESSION_LOOKBACK_MS = 6 * 60 * 60 * 1000;
const EPISODE_GAP_MS = 12 * 60 * 60 * 1000;
const NOTICE_SENDERS = new Set(['whatsapp notice', 'clock-in alert']);

function messageTime(row) {
  const value = new Date(row?.sent_at || 0).getTime();
  return Number.isFinite(value) ? value : 0;
}

function isNoticeMessage(row) {
  return NOTICE_SENDERS.has(String(row?.sender_name || '').trim().toLowerCase());
}

function dedupeConversationMessages(messages) {
  const seen = new Set();
  const unique = [];
  for (const row of messages || []) {
    if (isNoticeMessage(row)) continue;
    const key = String(row?.whatsapp_message_id || row?.id || '').trim();
    if (key) {
      if (seen.has(key)) continue;
      seen.add(key);
    }
    unique.push(row);
  }
  return unique;
}

function currentEpisodeMessages(messages) {
  if (!messages.length) return [];
  let start = 0;
  for (let index = messages.length - 1; index > 0; index -= 1) {
    if (messageTime(messages[index]) - messageTime(messages[index - 1]) > EPISODE_GAP_MS) {
      start = index;
      break;
    }
  }
  return messages.slice(start);
}

function selectCurrentIntakeMessages(messages, session) {
  const episode = currentEpisodeMessages(dedupeConversationMessages(messages));
  const sessionStart = session?.created_at ? new Date(session.created_at).getTime() : NaN;
  if (!Number.isFinite(sessionStart)) return episode;
  const restarted = String(session?.landing_source || '') === 'test_new_inquiry';
  const windowStart = restarted ? sessionStart : sessionStart - SESSION_LOOKBACK_MS;
  return episode.filter((row) => messageTime(row) >= windowStart);
}

module.exports = {
  SESSION_LOOKBACK_MS,
  EPISODE_GAP_MS,
  dedupeConversationMessages,
  selectCurrentIntakeMessages,
};
