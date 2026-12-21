const { canonicalWhatsAppPhone } = require('./whatsappPhone');

function parseTestPhones(value) {
  const raw = Array.isArray(value) ? value : String(value || '').split(/[\s,;]+/);
  const phones = [];
  const seen = new Set();
  for (const item of raw) {
    const canonical = canonicalWhatsAppPhone(item);
    if (!canonical || seen.has(canonical)) continue;
    seen.add(canonical);
    phones.push(canonical);
  }
  return phones;
}

function serializeTestPhones(value) {
  return parseTestPhones(value).join('\n');
}

function authorizedTestPhones(config) {
  if (!config?.test_mode_enabled) return [];
  return parseTestPhones(config.test_phones || config.test_phone);
}

function normalizedTestPhone(config) {
  return authorizedTestPhones(config)[0] || '';
}

function isAuthorizedTestPhone(phone, config) {
  const canonical = canonicalWhatsAppPhone(phone);
  if (!canonical) return false;
  return authorizedTestPhones(config).includes(canonical);
}

function datasetForPhone(phone, config) {
  return isAuthorizedTestPhone(phone, config) ? 'test' : 'production';
}

function automationModeForPhone(phone, config) {
  if (isAuthorizedTestPhone(phone, config)) {
    return config.test_mode || 'disabled';
  }
  if (!config?.enabled) return 'disabled';
  return config.mode || 'disabled';
}

module.exports = {
  authorizedTestPhones,
  normalizedTestPhone,
  parseTestPhones,
  serializeTestPhones,
  isAuthorizedTestPhone,
  datasetForPhone,
  automationModeForPhone,
};
