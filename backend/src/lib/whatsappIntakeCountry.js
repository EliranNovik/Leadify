const COUNTRY_ALIASES = {
  il: 'IL',
  israel: 'IL',
  'ישראל': 'IL',
  us: 'US',
  usa: 'US',
  'united states': 'US',
  'united states of america': 'US',
  america: 'US',
  'ארהב': 'US',
  'ארה״ב': 'US',
  'ארצות הברית': 'US',
  uk: 'GB',
  'united kingdom': 'GB',
  england: 'GB',
  britain: 'GB',
  'great britain': 'GB',
  'בריטניה': 'GB',
  'אנגליה': 'GB',
  ca: 'CA',
  canada: 'CA',
  'קנדה': 'CA',
  au: 'AU',
  australia: 'AU',
  'אוסטרליה': 'AU',
  de: 'DE',
  germany: 'DE',
  'גרמניה': 'DE',
  at: 'AT',
  austria: 'AT',
  'אוסטריה': 'AT',
  fr: 'FR',
  france: 'FR',
  'צרפת': 'FR',
  ru: 'RU',
  russia: 'RU',
  'רוסיה': 'RU',
  ua: 'UA',
  ukraine: 'UA',
  'אוקראינה': 'UA',
  za: 'ZA',
  'south africa': 'ZA',
  'דרום אפריקה': 'ZA',
  br: 'BR',
  brazil: 'BR',
  'ברזיל': 'BR',
  ar: 'AR',
  argentina: 'AR',
  'ארגנטינה': 'AR',
  mx: 'MX',
  mexico: 'MX',
  'מקסיקו': 'MX',
};

function normalizeCountryText(value) {
  return String(value || '')
    .trim()
    .toLowerCase()
    .replace(/[״"']/g, '')
    .replace(/\s+/g, ' ');
}

const NOT_COUNTRY_WORDS = new Set([
  'no', 'yes', 'ok', 'hi', 'hey', 'in', 'on', 'at', 'to', 'or', 'be', 'do', 'so', 'me',
  'my', 'we', 'he', 'it', 'if', 'as', 'an', 'am', 'is', 'by', 'id', 're', 'pm', 'yea',
  'yeah', 'yep', 'nope', 'sure', 'fine', 'not', 'now', 'new',
]);

function looksLikeBareAcknowledgement(value) {
  return /^(yes|no|ok|okay|okey|sure|fine|thanks?|thank you|hi|hey|yea|yeah|yep|nope|כן|לא|אוקיי|בסדר)[\s!.]*$/i.test(
    String(value || '').trim(),
  );
}

function countryIsoFromAlias(value) {
  const normalized = normalizeCountryText(value);
  if (!normalized || NOT_COUNTRY_WORDS.has(normalized) || looksLikeBareAcknowledgement(normalized)) return null;
  if (COUNTRY_ALIASES[normalized]) return COUNTRY_ALIASES[normalized];
  return null;
}

function extractCountryHint(text) {
  const value = String(text || '').trim();
  if (!value || looksLikeBareAcknowledgement(value)) return null;
  const fromMatch = value.match(/(?:from|in|live in|located in|based in|מ|גר ב|גרה ב|נמצא ב|נמצאת ב)\s+([A-Za-z\u0590-\u05FF][A-Za-z\u0590-\u05FF\s.'-]{1,40})/i);
  if (fromMatch) {
    const hint = fromMatch[1].trim();
    return looksLikeBareAcknowledgement(hint) || NOT_COUNTRY_WORDS.has(normalizeCountryText(hint)) ? null : hint;
  }
  if (value.length <= 40 && !/\d/.test(value) && !/[?؟]/.test(value)) return value;
  return null;
}

async function lookupCountryRecord(hint) {
  const iso = countryIsoFromAlias(hint);
  const supabase = require('../config/supabase');
  if (iso) {
    const { data } = await supabase
      .from('misc_country')
      .select('iso_code, name, timezone')
      .eq('iso_code', iso)
      .limit(1);
    if (data?.[0]?.iso_code) return data[0];
  }

  const name = String(hint || '').trim();
  if (!name) return null;
  const { data } = await supabase
    .from('misc_country')
    .select('iso_code, name, timezone')
    .ilike('name', name)
    .limit(1)
    .maybeSingle();
  return data || null;
}

async function resolveClientCountry({ session, output, inboundText, messages }) {
  const candidates = [
    output?.meeting?.country,
    session?.client_country,
    extractCountryHint(inboundText),
  ];
  for (let index = (messages || []).length - 1; index >= 0; index -= 1) {
    if (String(messages[index]?.direction || '') !== 'in') continue;
    candidates.push(extractCountryHint(messages[index]?.message || messages[index]?.text || messages[index]?.transcript));
  }

  for (const candidate of candidates) {
    if (!candidate) continue;
    const aliasIso = countryIsoFromAlias(candidate);
    if (aliasIso) {
      try {
        const record = await lookupCountryRecord(aliasIso);
        return {
          iso: record?.iso_code || aliasIso,
          name: record?.name || String(candidate).trim(),
          timezone: record?.timezone || null,
        };
      } catch (error) {
        return { iso: aliasIso, name: String(candidate).trim(), timezone: null };
      }
    }
    try {
      const record = await lookupCountryRecord(candidate);
      if (record?.iso_code) {
        return { iso: record.iso_code, name: record.name || String(candidate).trim(), timezone: record.timezone || null };
      }
    } catch (error) {
      // Keep looking through later hints if the country table is unavailable.
    }
  }
  return null;
}

module.exports = {
  COUNTRY_ALIASES,
  countryIsoFromAlias,
  extractCountryHint,
  looksLikeBareAcknowledgement,
  lookupCountryRecord,
  resolveClientCountry,
};
