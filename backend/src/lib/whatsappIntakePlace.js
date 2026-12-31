const { DateTime } = require('luxon');
const {
  countryIsoFromAlias,
  extractCountryHint,
  looksLikeBareAcknowledgement,
  lookupCountryRecord,
} = require('./whatsappIntakeCountry');

const MULTI_TIMEZONE_COUNTRIES = new Set([
  'US', 'CA', 'RU', 'AU', 'BR', 'MX', 'ID', 'KZ', 'CD', 'GL', 'FM', 'KI', 'PF', 'MN',
]);

const PLACE_TIMEZONES = {
  'new york': { iso: 'US', city: 'New York', timezone: 'America/New_York' },
  'new york city': { iso: 'US', city: 'New York', timezone: 'America/New_York' },
  nyc: { iso: 'US', city: 'New York', timezone: 'America/New_York' },
  brooklyn: { iso: 'US', city: 'Brooklyn', timezone: 'America/New_York' },
  boston: { iso: 'US', city: 'Boston', timezone: 'America/New_York' },
  miami: { iso: 'US', city: 'Miami', timezone: 'America/New_York' },
  philadelphia: { iso: 'US', city: 'Philadelphia', timezone: 'America/New_York' },
  atlanta: { iso: 'US', city: 'Atlanta', timezone: 'America/New_York' },
  washington: { iso: 'US', city: 'Washington', timezone: 'America/New_York' },
  'washington dc': { iso: 'US', city: 'Washington DC', timezone: 'America/New_York' },
  'washington d c': { iso: 'US', city: 'Washington DC', timezone: 'America/New_York' },
  chicago: { iso: 'US', city: 'Chicago', timezone: 'America/Chicago' },
  houston: { iso: 'US', city: 'Houston', timezone: 'America/Chicago' },
  dallas: { iso: 'US', city: 'Dallas', timezone: 'America/Chicago' },
  austin: { iso: 'US', city: 'Austin', timezone: 'America/Chicago' },
  denver: { iso: 'US', city: 'Denver', timezone: 'America/Denver' },
  phoenix: { iso: 'US', city: 'Phoenix', timezone: 'America/Phoenix' },
  'los angeles': { iso: 'US', city: 'Los Angeles', timezone: 'America/Los_Angeles' },
  'san francisco': { iso: 'US', city: 'San Francisco', timezone: 'America/Los_Angeles' },
  'san diego': { iso: 'US', city: 'San Diego', timezone: 'America/Los_Angeles' },
  seattle: { iso: 'US', city: 'Seattle', timezone: 'America/Los_Angeles' },
  portland: { iso: 'US', city: 'Portland', timezone: 'America/Los_Angeles' },
  'las vegas': { iso: 'US', city: 'Las Vegas', timezone: 'America/Los_Angeles' },
  alabama: { iso: 'US', city: 'Alabama', timezone: 'America/Chicago' },
  alaska: { iso: 'US', city: 'Alaska', timezone: 'America/Anchorage' },
  arizona: { iso: 'US', city: 'Arizona', timezone: 'America/Phoenix' },
  arkansas: { iso: 'US', city: 'Arkansas', timezone: 'America/Chicago' },
  california: { iso: 'US', city: 'California', timezone: 'America/Los_Angeles' },
  colorado: { iso: 'US', city: 'Colorado', timezone: 'America/Denver' },
  connecticut: { iso: 'US', city: 'Connecticut', timezone: 'America/New_York' },
  delaware: { iso: 'US', city: 'Delaware', timezone: 'America/New_York' },
  florida: { iso: 'US', city: 'Florida', timezone: 'America/New_York' },
  hawaii: { iso: 'US', city: 'Hawaii', timezone: 'Pacific/Honolulu' },
  idaho: { iso: 'US', city: 'Idaho', timezone: 'America/Boise' },
  illinois: { iso: 'US', city: 'Illinois', timezone: 'America/Chicago' },
  indiana: { iso: 'US', city: 'Indiana', timezone: 'America/Indiana/Indianapolis' },
  iowa: { iso: 'US', city: 'Iowa', timezone: 'America/Chicago' },
  kansas: { iso: 'US', city: 'Kansas', timezone: 'America/Chicago' },
  kentucky: { iso: 'US', city: 'Kentucky', timezone: 'America/New_York' },
  louisiana: { iso: 'US', city: 'Louisiana', timezone: 'America/Chicago' },
  maine: { iso: 'US', city: 'Maine', timezone: 'America/New_York' },
  maryland: { iso: 'US', city: 'Maryland', timezone: 'America/New_York' },
  massachusetts: { iso: 'US', city: 'Massachusetts', timezone: 'America/New_York' },
  michigan: { iso: 'US', city: 'Michigan', timezone: 'America/Detroit' },
  minnesota: { iso: 'US', city: 'Minnesota', timezone: 'America/Chicago' },
  mississippi: { iso: 'US', city: 'Mississippi', timezone: 'America/Chicago' },
  missouri: { iso: 'US', city: 'Missouri', timezone: 'America/Chicago' },
  montana: { iso: 'US', city: 'Montana', timezone: 'America/Denver' },
  nebraska: { iso: 'US', city: 'Nebraska', timezone: 'America/Chicago' },
  nevada: { iso: 'US', city: 'Nevada', timezone: 'America/Los_Angeles' },
  'new hampshire': { iso: 'US', city: 'New Hampshire', timezone: 'America/New_York' },
  'new jersey': { iso: 'US', city: 'New Jersey', timezone: 'America/New_York' },
  'new mexico': { iso: 'US', city: 'New Mexico', timezone: 'America/Denver' },
  'north carolina': { iso: 'US', city: 'North Carolina', timezone: 'America/New_York' },
  'north dakota': { iso: 'US', city: 'North Dakota', timezone: 'America/Chicago' },
  ohio: { iso: 'US', city: 'Ohio', timezone: 'America/New_York' },
  oklahoma: { iso: 'US', city: 'Oklahoma', timezone: 'America/Chicago' },
  oregon: { iso: 'US', city: 'Oregon', timezone: 'America/Los_Angeles' },
  pennsylvania: { iso: 'US', city: 'Pennsylvania', timezone: 'America/New_York' },
  'rhode island': { iso: 'US', city: 'Rhode Island', timezone: 'America/New_York' },
  'south carolina': { iso: 'US', city: 'South Carolina', timezone: 'America/New_York' },
  'south dakota': { iso: 'US', city: 'South Dakota', timezone: 'America/Chicago' },
  tennessee: { iso: 'US', city: 'Tennessee', timezone: 'America/Chicago' },
  texas: { iso: 'US', city: 'Texas', timezone: 'America/Chicago' },
  utah: { iso: 'US', city: 'Utah', timezone: 'America/Denver' },
  vermont: { iso: 'US', city: 'Vermont', timezone: 'America/New_York' },
  virginia: { iso: 'US', city: 'Virginia', timezone: 'America/New_York' },
  'washington state': { iso: 'US', city: 'Washington State', timezone: 'America/Los_Angeles' },
  'west virginia': { iso: 'US', city: 'West Virginia', timezone: 'America/New_York' },
  wisconsin: { iso: 'US', city: 'Wisconsin', timezone: 'America/Chicago' },
  wyoming: { iso: 'US', city: 'Wyoming', timezone: 'America/Denver' },
  toronto: { iso: 'CA', city: 'Toronto', timezone: 'America/Toronto' },
  montreal: { iso: 'CA', city: 'Montreal', timezone: 'America/Toronto' },
  ottawa: { iso: 'CA', city: 'Ottawa', timezone: 'America/Toronto' },
  vancouver: { iso: 'CA', city: 'Vancouver', timezone: 'America/Vancouver' },
  calgary: { iso: 'CA', city: 'Calgary', timezone: 'America/Edmonton' },
  edmonton: { iso: 'CA', city: 'Edmonton', timezone: 'America/Edmonton' },
  winnipeg: { iso: 'CA', city: 'Winnipeg', timezone: 'America/Winnipeg' },
  halifax: { iso: 'CA', city: 'Halifax', timezone: 'America/Halifax' },
  moscow: { iso: 'RU', city: 'Moscow', timezone: 'Europe/Moscow' },
  'saint petersburg': { iso: 'RU', city: 'Saint Petersburg', timezone: 'Europe/Moscow' },
  'st petersburg': { iso: 'RU', city: 'Saint Petersburg', timezone: 'Europe/Moscow' },
  'st petersburg russia': { iso: 'RU', city: 'Saint Petersburg', timezone: 'Europe/Moscow' },
  kazan: { iso: 'RU', city: 'Kazan', timezone: 'Europe/Moscow' },
  sochi: { iso: 'RU', city: 'Sochi', timezone: 'Europe/Moscow' },
  yekaterinburg: { iso: 'RU', city: 'Yekaterinburg', timezone: 'Asia/Yekaterinburg' },
  ekaterinburg: { iso: 'RU', city: 'Yekaterinburg', timezone: 'Asia/Yekaterinburg' },
  novosibirsk: { iso: 'RU', city: 'Novosibirsk', timezone: 'Asia/Novosibirsk' },
  krasnoyarsk: { iso: 'RU', city: 'Krasnoyarsk', timezone: 'Asia/Krasnoyarsk' },
  irkutsk: { iso: 'RU', city: 'Irkutsk', timezone: 'Asia/Irkutsk' },
  vladivostok: { iso: 'RU', city: 'Vladivostok', timezone: 'Asia/Vladivostok' },
  sydney: { iso: 'AU', city: 'Sydney', timezone: 'Australia/Sydney' },
  melbourne: { iso: 'AU', city: 'Melbourne', timezone: 'Australia/Melbourne' },
  brisbane: { iso: 'AU', city: 'Brisbane', timezone: 'Australia/Brisbane' },
  perth: { iso: 'AU', city: 'Perth', timezone: 'Australia/Perth' },
  adelaide: { iso: 'AU', city: 'Adelaide', timezone: 'Australia/Adelaide' },
  darwin: { iso: 'AU', city: 'Darwin', timezone: 'Australia/Darwin' },
  'sao paulo': { iso: 'BR', city: 'Sao Paulo', timezone: 'America/Sao_Paulo' },
  'rio de janeiro': { iso: 'BR', city: 'Rio de Janeiro', timezone: 'America/Sao_Paulo' },
  manaus: { iso: 'BR', city: 'Manaus', timezone: 'America/Manaus' },
  'mexico city': { iso: 'MX', city: 'Mexico City', timezone: 'America/Mexico_City' },
  tijuana: { iso: 'MX', city: 'Tijuana', timezone: 'America/Tijuana' },
  cancun: { iso: 'MX', city: 'Cancun', timezone: 'America/Cancun' },
  jakarta: { iso: 'ID', city: 'Jakarta', timezone: 'Asia/Jakarta' },
  bali: { iso: 'ID', city: 'Bali', timezone: 'Asia/Makassar' },
  almaty: { iso: 'KZ', city: 'Almaty', timezone: 'Asia/Almaty' },
  astana: { iso: 'KZ', city: 'Astana', timezone: 'Asia/Almaty' },
  aqtobe: { iso: 'KZ', city: 'Aqtobe', timezone: 'Asia/Aqtobe' },
  london: { iso: 'GB', city: 'London', timezone: 'Europe/London' },
  paris: { iso: 'FR', city: 'Paris', timezone: 'Europe/Paris' },
  berlin: { iso: 'DE', city: 'Berlin', timezone: 'Europe/Berlin' },
  kyiv: { iso: 'UA', city: 'Kyiv', timezone: 'Europe/Kyiv' },
  kiev: { iso: 'UA', city: 'Kyiv', timezone: 'Europe/Kyiv' },
  'tel aviv': { iso: 'IL', city: 'Tel Aviv', timezone: 'Asia/Jerusalem' },
  jerusalem: { iso: 'IL', city: 'Jerusalem', timezone: 'Asia/Jerusalem' },
  haifa: { iso: 'IL', city: 'Haifa', timezone: 'Asia/Jerusalem' },
  'beer sheva': { iso: 'IL', city: 'Beer Sheva', timezone: 'Asia/Jerusalem' },
  'beersheba': { iso: 'IL', city: 'Beer Sheva', timezone: 'Asia/Jerusalem' },
  'beer sheba': { iso: 'IL', city: 'Beer Sheva', timezone: 'Asia/Jerusalem' },
  netanya: { iso: 'IL', city: 'Netanya', timezone: 'Asia/Jerusalem' },
  herzliya: { iso: 'IL', city: 'Herzliya', timezone: 'Asia/Jerusalem' },
  ashdod: { iso: 'IL', city: 'Ashdod', timezone: 'Asia/Jerusalem' },
  ashkelon: { iso: 'IL', city: 'Ashkelon', timezone: 'Asia/Jerusalem' },
  holon: { iso: 'IL', city: 'Holon', timezone: 'Asia/Jerusalem' },
  'rishon lezion': { iso: 'IL', city: 'Rishon LeZion', timezone: 'Asia/Jerusalem' },
  'petah tikva': { iso: 'IL', city: 'Petah Tikva', timezone: 'Asia/Jerusalem' },
  'bnei brak': { iso: 'IL', city: 'Bnei Brak', timezone: 'Asia/Jerusalem' },
  'ramat gan': { iso: 'IL', city: 'Ramat Gan', timezone: 'Asia/Jerusalem' },
  rehovot: { iso: 'IL', city: 'Rehovot', timezone: 'Asia/Jerusalem' },
  'kfar saba': { iso: 'IL', city: 'Kfar Saba', timezone: 'Asia/Jerusalem' },
  raanana: { iso: 'IL', city: 'Raanana', timezone: 'Asia/Jerusalem' },
  modiin: { iso: 'IL', city: 'Modiin', timezone: 'Asia/Jerusalem' },
  eilat: { iso: 'IL', city: 'Eilat', timezone: 'Asia/Jerusalem' },
  nazareth: { iso: 'IL', city: 'Nazareth', timezone: 'Asia/Jerusalem' },
  acre: { iso: 'IL', city: 'Acre', timezone: 'Asia/Jerusalem' },
  tiberias: { iso: 'IL', city: 'Tiberias', timezone: 'Asia/Jerusalem' },
  hadera: { iso: 'IL', city: 'Hadera', timezone: 'Asia/Jerusalem' },
  'bat yam': { iso: 'IL', city: 'Bat Yam', timezone: 'Asia/Jerusalem' },
  munich: { iso: 'DE', city: 'Munich', timezone: 'Europe/Berlin' },
  frankfurt: { iso: 'DE', city: 'Frankfurt', timezone: 'Europe/Berlin' },
  hamburg: { iso: 'DE', city: 'Hamburg', timezone: 'Europe/Berlin' },
  vienna: { iso: 'AT', city: 'Vienna', timezone: 'Europe/Vienna' },
  amsterdam: { iso: 'NL', city: 'Amsterdam', timezone: 'Europe/Amsterdam' },
  madrid: { iso: 'ES', city: 'Madrid', timezone: 'Europe/Madrid' },
  rome: { iso: 'IT', city: 'Rome', timezone: 'Europe/Rome' },
  zurich: { iso: 'CH', city: 'Zurich', timezone: 'Europe/Zurich' },
  geneva: { iso: 'CH', city: 'Geneva', timezone: 'Europe/Zurich' },
  dubai: { iso: 'AE', city: 'Dubai', timezone: 'Asia/Dubai' },
  jenin: { iso: 'PS', city: 'Jenin', timezone: 'Asia/Hebron' },
  nablus: { iso: 'PS', city: 'Nablus', timezone: 'Asia/Hebron' },
  ramallah: { iso: 'PS', city: 'Ramallah', timezone: 'Asia/Hebron' },
  hebron: { iso: 'PS', city: 'Hebron', timezone: 'Asia/Hebron' },
  bethlehem: { iso: 'PS', city: 'Bethlehem', timezone: 'Asia/Hebron' },
  tulkarm: { iso: 'PS', city: 'Tulkarm', timezone: 'Asia/Hebron' },
  qalqilya: { iso: 'PS', city: 'Qalqilya', timezone: 'Asia/Hebron' },
  jericho: { iso: 'PS', city: 'Jericho', timezone: 'Asia/Hebron' },
  gaza: { iso: 'PS', city: 'Gaza', timezone: 'Asia/Gaza' },
  'גנין': { iso: 'PS', city: 'Jenin', timezone: 'Asia/Hebron' },
  'שכם': { iso: 'PS', city: 'Nablus', timezone: 'Asia/Hebron' },
  'רמאללה': { iso: 'PS', city: 'Ramallah', timezone: 'Asia/Hebron' },
  'חברון': { iso: 'PS', city: 'Hebron', timezone: 'Asia/Hebron' },
  'בית לחם': { iso: 'PS', city: 'Bethlehem', timezone: 'Asia/Hebron' },
  'טולכרם': { iso: 'PS', city: 'Tulkarm', timezone: 'Asia/Hebron' },
  'קלקיליה': { iso: 'PS', city: 'Qalqilya', timezone: 'Asia/Hebron' },
  'יריחו': { iso: 'PS', city: 'Jericho', timezone: 'Asia/Hebron' },
  'עזה': { iso: 'PS', city: 'Gaza', timezone: 'Asia/Gaza' },
  'ניו יורק': { iso: 'US', city: 'New York', timezone: 'America/New_York' },
  'לוס אנג\'לס': { iso: 'US', city: 'Los Angeles', timezone: 'America/Los_Angeles' },
  'לוס אנגלס': { iso: 'US', city: 'Los Angeles', timezone: 'America/Los_Angeles' },
  שיקגו: { iso: 'US', city: 'Chicago', timezone: 'America/Chicago' },
  מיאמי: { iso: 'US', city: 'Miami', timezone: 'America/New_York' },
  קליפורניה: { iso: 'US', city: 'California', timezone: 'America/Los_Angeles' },
  פלורידה: { iso: 'US', city: 'Florida', timezone: 'America/New_York' },
  טקסס: { iso: 'US', city: 'Texas', timezone: 'America/Chicago' },
  מוסקבה: { iso: 'RU', city: 'Moscow', timezone: 'Europe/Moscow' },
  'סנט פטרבורג': { iso: 'RU', city: 'Saint Petersburg', timezone: 'Europe/Moscow' },
  ולדיווסטוק: { iso: 'RU', city: 'Vladivostok', timezone: 'Asia/Vladivostok' },
  טורונטו: { iso: 'CA', city: 'Toronto', timezone: 'America/Toronto' },
  ונקובר: { iso: 'CA', city: 'Vancouver', timezone: 'America/Vancouver' },
  סידני: { iso: 'AU', city: 'Sydney', timezone: 'Australia/Sydney' },
  לונדון: { iso: 'GB', city: 'London', timezone: 'Europe/London' },
  חיפה: { iso: 'IL', city: 'Haifa', timezone: 'Asia/Jerusalem' },
  'באר שבע': { iso: 'IL', city: 'Beer Sheva', timezone: 'Asia/Jerusalem' },
  'באר-שבע': { iso: 'IL', city: 'Beer Sheva', timezone: 'Asia/Jerusalem' },
  נתניה: { iso: 'IL', city: 'Netanya', timezone: 'Asia/Jerusalem' },
  הרצליה: { iso: 'IL', city: 'Herzliya', timezone: 'Asia/Jerusalem' },
  אשדוד: { iso: 'IL', city: 'Ashdod', timezone: 'Asia/Jerusalem' },
  אשקלון: { iso: 'IL', city: 'Ashkelon', timezone: 'Asia/Jerusalem' },
  חולון: { iso: 'IL', city: 'Holon', timezone: 'Asia/Jerusalem' },
  'ראשון לציון': { iso: 'IL', city: 'Rishon LeZion', timezone: 'Asia/Jerusalem' },
  'פתח תקווה': { iso: 'IL', city: 'Petah Tikva', timezone: 'Asia/Jerusalem' },
  'בני ברק': { iso: 'IL', city: 'Bnei Brak', timezone: 'Asia/Jerusalem' },
  'רמת גן': { iso: 'IL', city: 'Ramat Gan', timezone: 'Asia/Jerusalem' },
  רחובות: { iso: 'IL', city: 'Rehovot', timezone: 'Asia/Jerusalem' },
  'כפר סבא': { iso: 'IL', city: 'Kfar Saba', timezone: 'Asia/Jerusalem' },
  רעננה: { iso: 'IL', city: 'Raanana', timezone: 'Asia/Jerusalem' },
  מודיעין: { iso: 'IL', city: 'Modiin', timezone: 'Asia/Jerusalem' },
  אילת: { iso: 'IL', city: 'Eilat', timezone: 'Asia/Jerusalem' },
  נצרת: { iso: 'IL', city: 'Nazareth', timezone: 'Asia/Jerusalem' },
  עכו: { iso: 'IL', city: 'Acre', timezone: 'Asia/Jerusalem' },
  טבריה: { iso: 'IL', city: 'Tiberias', timezone: 'Asia/Jerusalem' },
  חדרה: { iso: 'IL', city: 'Hadera', timezone: 'Asia/Jerusalem' },
  'בת ים': { iso: 'IL', city: 'Bat Yam', timezone: 'Asia/Jerusalem' },
  'תל אביב': { iso: 'IL', city: 'Tel Aviv', timezone: 'Asia/Jerusalem' },
  ירושלים: { iso: 'IL', city: 'Jerusalem', timezone: 'Asia/Jerusalem' },
  ברלין: { iso: 'DE', city: 'Berlin', timezone: 'Europe/Berlin' },
  מינכן: { iso: 'DE', city: 'Munich', timezone: 'Europe/Berlin' },
  פרנקפורט: { iso: 'DE', city: 'Frankfurt', timezone: 'Europe/Berlin' },
  המבורג: { iso: 'DE', city: 'Hamburg', timezone: 'Europe/Berlin' },
  פריז: { iso: 'FR', city: 'Paris', timezone: 'Europe/Paris' },
  וינה: { iso: 'AT', city: 'Vienna', timezone: 'Europe/Vienna' },
  אמסטרדם: { iso: 'NL', city: 'Amsterdam', timezone: 'Europe/Amsterdam' },
  מדריד: { iso: 'ES', city: 'Madrid', timezone: 'Europe/Madrid' },
  רומא: { iso: 'IT', city: 'Rome', timezone: 'Europe/Rome' },
  ציריך: { iso: 'CH', city: 'Zurich', timezone: 'Europe/Zurich' },
  זנבה: { iso: 'CH', city: 'Geneva', timezone: 'Europe/Zurich' },
  "ז'נבה": { iso: 'CH', city: 'Geneva', timezone: 'Europe/Zurich' },
  דובאי: { iso: 'AE', city: 'Dubai', timezone: 'Asia/Dubai' },
};

const PLACE_KEYS = Object.keys(PLACE_TIMEZONES).sort((left, right) => right.length - left.length);

function normalizePlaceText(value) {
  return String(value || '')
    .trim()
    .toLowerCase()
    .replace(/[״"'׳’‘`]/g, '')
    .replace(/[.,]/g, ' ')
    .replace(/\s+/g, ' ');
}

function isValidIanaTimezone(value) {
  const zone = String(value || '').trim();
  if (!zone) return false;
  return DateTime.now().setZone(zone).isValid;
}

function countryHasMultipleTimezones(iso) {
  return MULTI_TIMEZONE_COUNTRIES.has(String(iso || '').trim().toUpperCase());
}

function textHasPlace(normalized, key) {
  if (!normalized || !key) return false;
  if (/[\u0590-\u05FF]/.test(key)) return normalized.includes(key);
  const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(?:^|[^a-z0-9])${escaped}(?:$|[^a-z0-9])`).test(` ${normalized} `);
}

function findPlaceInText(text, { countryIso = null } = {}) {
  const normalized = normalizePlaceText(text);
  if (!normalized) return null;
  const expectedIso = countryIso ? String(countryIso).toUpperCase() : null;
  for (const key of PLACE_KEYS) {
    if (!textHasPlace(normalized, key)) continue;
    const place = PLACE_TIMEZONES[key];
    if (expectedIso && place.iso !== expectedIso) continue;
    if (key === 'washington' && /washington state/.test(normalized)) continue;
    return { ...place };
  }
  return null;
}

function extractPlaceHint(text) {
  const value = String(text || '').trim();
  if (!value || looksLikeBareAcknowledgement(value)) return null;
  const fromMatch = value.match(/(?:from|in|live in|located in|based in|currently in|מ|גר ב|גרה ב|נמצא ב|נמצאת ב)\s+([A-Za-z\u0590-\u05FF][A-Za-z\u0590-\u05FF\s.',-]{1,60})/i);
  if (fromMatch) {
    const hint = fromMatch[1].trim();
    return looksLikeBareAcknowledgement(hint) ? null : hint;
  }
  if (value.length <= 60 && !/\d/.test(value) && !/[?؟]/.test(value)) return value;
  return extractCountryHint(value);
}

function normalizeLocationText(text) {
  return String(text || '')
    .replace(/[\u2018\u2019\u02BC]/g, "'")
    .trim();
}

function looksLikeFamilyOrigin(text) {
  return /(סבא|סבתא|grandfather|grandmother|נולד|נולדה|born in|family from|המשפחה|הורים|parents from|מוצא)/i.test(String(text || ''));
}

function looksLikeCurrentLocationAnswer(text) {
  const value = normalizeLocationText(text);
  if (!value) return false;
  if (looksLikeFamilyOrigin(value) || looksLikeBareAcknowledgement(value)) return false;
  if (/(i am in|i'm in|i live in|currently in|based in|located in|אני ב|אני נמצא|אני נמצאת|גר ב|גרה ב|נמצא ב|נמצאת ב)/i.test(value)) {
    return true;
  }
  if (value.length > 40 || /\d/.test(value) || /[?؟]/.test(value)) return false;
  if (countryIsoFromAlias(value)) return true;
  const place = findPlaceInText(value);
  if (!place) return false;
  const normalized = normalizePlaceText(value);
  const city = normalizePlaceText(place.city);
  const hebrewCity = Object.keys(PLACE_TIMEZONES).find((key) => PLACE_TIMEZONES[key].city === place.city && /[\u0590-\u05FF]/.test(key) && normalized === normalizePlaceText(key));
  return normalized === city || Boolean(hebrewCity) || normalized.split(' ').length <= 3;
}

function collectPlaceTexts({ session, inboundText, messages }) {
  const texts = [];
  if (looksLikeCurrentLocationAnswer(inboundText)) texts.push(normalizeLocationText(inboundText));
  for (let index = (messages || []).length - 1; index >= 0; index -= 1) {
    if (String(messages[index]?.direction || '') !== 'in') continue;
    const text = messages[index]?.message || messages[index]?.text || messages[index]?.transcript;
    if (looksLikeCurrentLocationAnswer(text)) texts.push(normalizeLocationText(text));
  }
  if (!texts.length) {
    texts.push(session?.client_city, session?.client_country);
  }
  return texts.filter(Boolean);
}

async function countryFromHint(hint) {
  if (!hint) return null;
  const aliasIso = countryIsoFromAlias(hint);
  try {
    const record = await lookupCountryRecord(aliasIso || hint);
    if (record?.iso_code) {
      return {
        iso: record.iso_code,
        name: record.name || String(hint).trim(),
        timezone: record.timezone || null,
      };
    }
  } catch (error) {
    if (aliasIso) return { iso: aliasIso, name: String(hint).trim(), timezone: null };
  }
  if (aliasIso) return { iso: aliasIso, name: String(hint).trim(), timezone: null };
  return null;
}

async function resolveClientPlace({ session, output, inboundText, messages }) {
  const latestPlaceText = [inboundText, ...[...(messages || [])].reverse()
    .filter((row) => String(row?.direction || '') === 'in')
    .map((row) => row?.message || row?.text || row?.transcript)]
    .find((text) => looksLikeCurrentLocationAnswer(text));

  if (!latestPlaceText && isValidIanaTimezone(session?.client_timezone) && session?.client_country) {
    return {
      iso: String(session.client_country).toUpperCase(),
      name: session.client_country,
      city: session.client_city || null,
      timezone: session.client_timezone,
      needsCity: false,
    };
  }

  const texts = collectPlaceTexts({ session, inboundText, messages });
  let country = null;
  let cityPlace = null;

  for (const text of texts) {
    const hint = extractPlaceHint(text) || text;
    if (!country) country = await countryFromHint(hint);
    if (!country) {
      const nestedCountry = String(text).match(/\b(usa|united states|russia|canada|australia|israel|ישראל|ארהב|ארה״ב|רוסיה|קנדה)\b/i);
      if (nestedCountry) country = await countryFromHint(nestedCountry[1]);
    }
    const found = findPlaceInText(text, { countryIso: country?.iso || null });
    if (found) {
      cityPlace = found;
      break;
    }
  }

  if (cityPlace) {
    return {
      iso: cityPlace.iso,
      name: country?.iso === cityPlace.iso ? country.name : cityPlace.iso,
      city: cityPlace.city,
      timezone: cityPlace.timezone,
      needsCity: false,
    };
  }

  if (!country) {
    for (const text of texts) {
      country = await countryFromHint(extractPlaceHint(text) || text);
      if (country) break;
    }
  }

  if (!country?.iso) return null;

  if (countryHasMultipleTimezones(country.iso) || !country.timezone) {
    return {
      iso: country.iso,
      name: country.name,
      city: null,
      timezone: null,
      needsCity: true,
    };
  }

  return {
    iso: country.iso,
    name: country.name,
    city: null,
    timezone: country.timezone,
    needsCity: false,
  };
}

module.exports = {
  MULTI_TIMEZONE_COUNTRIES,
  countryHasMultipleTimezones,
  findPlaceInText,
  extractPlaceHint,
  looksLikeCurrentLocationAnswer,
  looksLikeFamilyOrigin,
  isValidIanaTimezone,
  resolveClientPlace,
};
