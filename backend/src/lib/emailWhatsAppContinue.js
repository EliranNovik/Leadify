const crypto = require('crypto');

const OFFICE_WHATSAPP_DIGITS = '972552780162';
const CONTINUE_CODE_LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
const CONTINUE_CODE_DIGITS = '23456789';
const CONTINUE_CLICK_WINDOW_MS = 45 * 60 * 1000;

function continuePublicBaseUrl() {
  const explicit = String(
    process.env.EMAIL_INTAKE_CONTINUE_BASE_URL
    || process.env.BACKEND_PUBLIC_URL
    || '',
  ).trim();
  if (explicit) return explicit.replace(/\/$/, '');
  return 'https://leadify-crm-backend.onrender.com';
}

function generateContinueToken() {
  return crypto.randomBytes(24).toString('hex');
}

function generateContinueCode() {
  const chars = [];
  for (let i = 0; i < 3; i += 1) {
    chars.push(CONTINUE_CODE_LETTERS[crypto.randomInt(CONTINUE_CODE_LETTERS.length)]);
    chars.push(CONTINUE_CODE_DIGITS[crypto.randomInt(CONTINUE_CODE_DIGITS.length)]);
  }
  for (let i = chars.length - 1; i > 0; i -= 1) {
    const j = crypto.randomInt(i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  return chars.join('');
}

function normalizeContinueCode(value) {
  return String(value || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
}

function isContinueCodeShape(value) {
  const code = normalizeContinueCode(value);
  return /^[A-HJ-NP-Z2-9]{6}$/.test(code) && /[A-HJ-NP-Z]/.test(code) && /[2-9]/.test(code);
}

function extractContinueCodes(text) {
  const source = String(text || '').toUpperCase();
  const found = source.match(/[A-HJ-NP-Z2-9]{6}/g) || [];
  return [...new Set(found.filter(isContinueCodeShape))];
}

function isHebrewContinueLanguage(language) {
  const value = String(language || '').toLowerCase();
  return value.startsWith('he') || value.includes('hebrew') || value.includes('עבר');
}

function continuePrefillText(code, language) {
  const safeCode = normalizeContinueCode(code);
  if (isHebrewContinueLanguage(language)) {
    return `שלום, אני ממשיך את הפנייה מהמייל. קוד: ${safeCode}`;
  }
  return `Hello, I am continuing from the office email. Code: ${safeCode}`;
}

function continueBackupLine(code, language) {
  const safeCode = normalizeContinueCode(code);
  if (isHebrewContinueLanguage(language)) {
    return `אם וואטסאפ נפתח בלי ההודעה, שלחו את הקוד ${safeCode}.`;
  }
  return `If WhatsApp opens without this message, send code ${safeCode}.`;
}

function continueRedirectUrl(token) {
  const safeToken = String(token || '').trim();
  if (!safeToken) return `https://wa.me/${OFFICE_WHATSAPP_DIGITS}`;
  return `${continuePublicBaseUrl()}/api/email-intake/continue-whatsapp/${encodeURIComponent(safeToken)}`;
}

function whatsappDeepLink(code, language) {
  const text = continuePrefillText(code, language);
  return `https://wa.me/${OFFICE_WHATSAPP_DIGITS}?text=${encodeURIComponent(text)}`;
}

function continueConfirmationReply(language, kind = 'single') {
  const hebrew = isHebrewContinueLanguage(language);
  if (kind === 'multiple') {
    return hebrew
      ? 'כדי להמשיך את הפנייה מהמייל, שלחו את קוד ההמשך שמופיע במייל, או את כתובת המייל שממנה פניתם.'
      : 'To continue the inquiry from email, send the continue code shown in the email, or the email address you wrote from.';
  }
  return hebrew
    ? 'האם אתם ממשיכים את הפנייה שהתחלתם במייל מול המשרד? השיבו כן או לא.'
    : 'Are you continuing the inquiry you started by email with this office? Reply yes or no.';
}

function looksLikeContinueYes(text) {
  const value = String(text || '').replace(/\s+/g, ' ').trim();
  return /^(yes|yeah|yep|correct|that'?s me|this is me|כן|נכון|זה אני|ממשיך|ממשיכה)([\s!.]*)$/i.test(value)
    || /^(yes|כן)\b/i.test(value);
}

function looksLikeContinueNo(text) {
  const value = String(text || '').replace(/\s+/g, ' ').trim();
  return /^(no|nope|not me|לא|לא אני)([\s!.]*)$/i.test(value)
    || /^(no|לא)\b/i.test(value);
}

function extractEmailAddress(text) {
  const match = String(text || '').match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i);
  return match ? match[0].trim().toLowerCase() : '';
}

function whatsappSessionLooksFresh(session, messages) {
  if (session?.email_intake_conversation_id) return false;
  if (session?.intake_created_lead_id || session?.category_id || session?.inquiry_summary) return false;
  if (String(session?.lifecycle || '') === 'ineligible') return true;
  const inboundCount = (messages || []).filter((row) => String(row?.direction || '') === 'in').length;
  return inboundCount <= 6;
}

function isMissingContinueSchema(error) {
  return /does not exist|schema cache|whatsapp_continue|email_intake_whatsapp_clicks|email_continue_/i.test(
    String(error?.message || error || ''),
  );
}

module.exports = {
  OFFICE_WHATSAPP_DIGITS,
  CONTINUE_CLICK_WINDOW_MS,
  continuePublicBaseUrl,
  generateContinueToken,
  generateContinueCode,
  normalizeContinueCode,
  isContinueCodeShape,
  extractContinueCodes,
  continuePrefillText,
  continueBackupLine,
  continueRedirectUrl,
  whatsappDeepLink,
  continueConfirmationReply,
  looksLikeContinueYes,
  looksLikeContinueNo,
  extractEmailAddress,
  whatsappSessionLooksFresh,
  isMissingContinueSchema,
  isHebrewContinueLanguage,
};
