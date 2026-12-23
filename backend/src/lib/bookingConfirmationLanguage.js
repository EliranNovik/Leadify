const HEBREW_LANGUAGE_ID = 2;
const ENGLISH_LANGUAGE_ID = 1;

function bookingConfirmationLanguage(lead = {}) {
  if (lead.language_id != null && Number(lead.language_id) === HEBREW_LANGUAGE_ID) return 'he';
  const name = String(lead.language || lead.language_name || '').trim().toLowerCase();
  if (name.startsWith('he') || name === 'iw' || name.includes('hebrew') || name.includes('עברית')) return 'he';
  return 'en';
}

function templateMatchesLanguage(template, lang) {
  const value = String(template?.language || '').trim().toLowerCase();
  if (lang === 'he') return value.startsWith('he') || value === 'iw';
  return value.startsWith('en');
}

function pickBookingWhatsAppTemplate(templates, lang) {
  const rows = Array.isArray(templates) ? templates : [];
  return rows.find((template) => template.name === 'reminder_of_a_meeting' && templateMatchesLanguage(template, lang))
    || rows.find((template) => templateMatchesLanguage(template, lang))
    || null;
}

module.exports = {
  HEBREW_LANGUAGE_ID,
  ENGLISH_LANGUAGE_ID,
  bookingConfirmationLanguage,
  templateMatchesLanguage,
  pickBookingWhatsAppTemplate,
};
