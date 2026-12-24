const crypto = require('crypto');
const axios = require('axios');

const TRANSLATE_MODEL = 'gpt-6-luna';
const MAX_TEXT_LENGTH = 8000;
const CACHE_LIMIT = 400;
const cache = new Map();

const TARGETS = {
  en: {
    name: 'English',
    prompt: 'Translate the user text into clear professional English. Keep names, dates, numbers, emails, phone numbers, and links unchanged. Preserve paragraph breaks. Return only the English translation.',
  },
  he: {
    name: 'Hebrew',
    prompt: 'Translate the user text into clear professional Hebrew. Keep names, dates, numbers, emails, phone numbers, and links unchanged. Preserve paragraph breaks. Return only the Hebrew translation.',
  },
};

function apiKey() {
  return (process.env.OPENAI_API_KEY || process.env.OPENAI_KEY || '').trim();
}

function normalizeText(value) {
  return String(value || '').replace(/\s+\n/g, '\n').trim();
}

function normalizeTarget(value) {
  const target = String(value || 'en').trim().toLowerCase();
  return TARGETS[target] ? target : null;
}

function cacheKey(text, target) {
  return crypto.createHash('sha256').update(`${target}\n${text}`).digest('hex');
}

function remember(key, value) {
  if (cache.has(key)) cache.delete(key);
  cache.set(key, value);
  if (cache.size > CACHE_LIMIT) {
    const oldest = cache.keys().next().value;
    cache.delete(oldest);
  }
}

async function translateInteractionText(text, targetLanguage) {
  const source = normalizeText(text).slice(0, MAX_TEXT_LENGTH);
  const target = normalizeTarget(targetLanguage);
  if (!source) {
    const error = new Error('Nothing to translate');
    error.status = 400;
    throw error;
  }
  if (!target) {
    const error = new Error('Choose English or Hebrew');
    error.status = 400;
    throw error;
  }

  const key = cacheKey(source, target);
  if (cache.has(key)) {
    return { translation: cache.get(key), cached: true, model: TRANSLATE_MODEL, target };
  }

  const token = apiKey();
  if (!token) {
    const error = new Error('OPENAI_API_KEY is not set on the backend');
    error.status = 500;
    throw error;
  }

  const response = await axios.post(
    'https://api.openai.com/v1/chat/completions',
    {
      model: TRANSLATE_MODEL,
      max_completion_tokens: 1800,
      messages: [
        { role: 'system', content: TARGETS[target].prompt },
        { role: 'user', content: source },
      ],
    },
    { headers: { Authorization: `Bearer ${token}` }, timeout: 45000 },
  );

  const translation = normalizeText(response.data?.choices?.[0]?.message?.content);
  if (!translation) {
    const error = new Error('Translation came back empty');
    error.status = 502;
    throw error;
  }

  remember(key, translation);
  return { translation, cached: false, model: TRANSLATE_MODEL, target };
}

async function translateInteractionToEnglish(text) {
  return translateInteractionText(text, 'en');
}

module.exports = {
  TRANSLATE_MODEL,
  translateInteractionText,
  translateInteractionToEnglish,
};
