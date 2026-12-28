const supabase = require('../config/supabase');

const REFRESH_MS = 60 * 1000;
let cachedBlockedSenders = new Set();
let lastLoadedAt = 0;
let loadPromise = null;

function normalizeSenderEmail(email) {
  return String(email || '').trim().toLowerCase();
}

async function refreshBlockedEmailSenders({ force = false } = {}) {
  if (!force && Date.now() - lastLoadedAt < REFRESH_MS && cachedBlockedSenders.size >= 0 && lastLoadedAt) {
    return cachedBlockedSenders;
  }
  if (loadPromise) return loadPromise;

  loadPromise = (async () => {
    const { data, error } = await supabase
      .from('blocked_email_senders')
      .select('sender_email');
    if (error) {
      console.warn('Could not load blocked email senders:', error.message || error);
      return cachedBlockedSenders;
    }
    cachedBlockedSenders = new Set(
      (data || [])
        .map((row) => normalizeSenderEmail(row.sender_email))
        .filter(Boolean),
    );
    lastLoadedAt = Date.now();
    return cachedBlockedSenders;
  })();

  try {
    return await loadPromise;
  } finally {
    loadPromise = null;
  }
}

function isDbBlockedEmailSender(email) {
  const normalized = normalizeSenderEmail(email);
  return Boolean(normalized) && cachedBlockedSenders.has(normalized);
}

module.exports = {
  refreshBlockedEmailSenders,
  isDbBlockedEmailSender,
};
