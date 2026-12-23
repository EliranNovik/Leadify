const { normalizeEmail } = require('./emailIntakeRelevance');
const { isAlwaysVisibleEmailLeadsSender } = require('./emailLeadsTestSenders');

function parseTestEmails(value) {
  const raw = Array.isArray(value) ? value : String(value || '').split(/[\s,;]+/);
  const emails = [];
  const seen = new Set();
  for (const item of raw) {
    const email = normalizeEmail(item);
    if (!email || !email.includes('@') || seen.has(email)) continue;
    seen.add(email);
    emails.push(email);
  }
  return emails;
}

function serializeTestEmails(value) {
  return parseTestEmails(value).join('\n');
}

function authorizedTestEmails(config) {
  if (!config?.test_mode_enabled) return [];
  return parseTestEmails(config.test_emails || config.test_email);
}

function isAuthorizedTestEmail(email, config) {
  const normalized = normalizeEmail(email);
  if (!normalized) return false;
  if (isAlwaysVisibleEmailLeadsSender(normalized)) return true;
  return authorizedTestEmails(config).includes(normalized);
}

function datasetForEmail(email, config) {
  return isAuthorizedTestEmail(email, config) ? 'test' : 'production';
}

function automationModeForEmail(email, config) {
  if (isAlwaysVisibleEmailLeadsSender(email) || (config?.test_mode_enabled && isAuthorizedTestEmail(email, config))) {
    if (config?.test_mode_enabled) return config.test_mode || 'disabled';
    if (!config?.enabled) return 'disabled';
    return config.mode || 'disabled';
  }
  if (!config?.enabled) return 'disabled';
  return config.mode || 'disabled';
}

module.exports = {
  parseTestEmails,
  serializeTestEmails,
  authorizedTestEmails,
  isAuthorizedTestEmail,
  datasetForEmail,
  automationModeForEmail,
};
