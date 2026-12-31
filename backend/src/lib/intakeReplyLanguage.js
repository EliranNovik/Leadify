const { detectTextLanguage } = require('./whatsappIntakeMedia');

const LANGUAGE_ALIASES = {
  iw: 'he',
  he: 'he',
  hebrew: 'he',
  en: 'en',
  english: 'en',
  ar: 'ar',
  arabic: 'ar',
  ru: 'ru',
  russian: 'ru',
  uk: 'uk',
  ukrainian: 'uk',
  fr: 'fr',
  french: 'fr',
  es: 'es',
  spanish: 'es',
  de: 'de',
  german: 'de',
  pt: 'pt',
  portuguese: 'pt',
};

function normalizeIntakeLanguage(language) {
  const raw = String(language || '').trim().toLowerCase().replace(/-/g, '_');
  if (!raw) return '';
  if (LANGUAGE_ALIASES[raw]) return LANGUAGE_ALIASES[raw];
  const short = raw.split('_')[0];
  return LANGUAGE_ALIASES[short] || short;
}

function detectIntakeLanguage(text) {
  return detectTextLanguage(text) || '';
}

const BARE_GREETING_RE = /^(hello|hi|hey|good (morning|afternoon|evening)|shalom|thanks?|thank you|ok|okay|שלום|היי|הי|תודה|אוקיי)[\s,!.]*$/i;

function isBareGreeting(text) {
  return BARE_GREETING_RE.test(String(text || '').trim());
}

function latestInboundLanguage(messages) {
  for (let index = (messages || []).length - 1; index >= 0; index -= 1) {
    const row = messages[index];
    if (String(row?.direction || '') !== 'in') continue;
    const text = row?.transcript || row?.mediaAnalysis || row?.caption || row?.message || row?.text;
    if (isBareGreeting(text)) return '';
    const detected = normalizeIntakeLanguage(row?.detectedLanguage)
      || detectIntakeLanguage(text);
    if (detected) return detected;
    break;
  }
  return '';
}

function resolveIntakeLanguage({
  messages,
  sessionLanguage,
  modelLanguage,
  inboundText,
} = {}) {
  const inbound = latestInboundLanguage(messages)
    || (isBareGreeting(inboundText) ? '' : detectIntakeLanguage(inboundText));
  if (inbound) return inbound;
  return normalizeIntakeLanguage(modelLanguage)
    || normalizeIntakeLanguage(sessionLanguage)
    || 'en';
}

function replyMatchesLanguage(reply, language) {
  const text = String(reply || '');
  const code = normalizeIntakeLanguage(language) || 'en';
  if (code === 'he') return /[\u0590-\u05FF]/.test(text);
  if (code === 'ar') return /[\u0600-\u06FF]/.test(text);
  if (code === 'ru' || code === 'uk') return /[\u0400-\u04FF]/.test(text);
  if (code === 'en') return /[A-Za-z]/.test(text) && !/[\u0590-\u05FF\u0600-\u06FF\u0400-\u04FF]/.test(text);
  return /[A-Za-z\u00C0-\u024F]/.test(text);
}

module.exports = {
  normalizeIntakeLanguage,
  detectIntakeLanguage,
  isBareGreeting,
  latestInboundLanguage,
  resolveIntakeLanguage,
  replyMatchesLanguage,
};
