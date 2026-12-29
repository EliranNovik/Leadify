const OFFICE_EMAIL = 'office@lawoffice.org.il';

const AUTOMATED_SENDER =
  /(?:^|[._+-])(no[-_.]?reply|noreply|donotreply|do[-_.]?not[-_.]?reply|mailer-daemon|postmaster|bounce|notifications?|newsletter|news|marketing|promo|offers?)(?:@|$)/i;

const AUTOMATED_SUBJECT =
  /\b(unsubscribe|newsletter|weekly digest|out of office|automatic reply|auto[- ]?reply|delivery status|undeliverable|mail delivery failed|verify your email|confirm your (email|subscription)|password reset|invoice from|your receipt|order confirmation)\b/i;

const SPAM_BODY =
  /\b(viagra|cialis|crypto giveaway|you have won|claim your prize|wire transfer urgently|nigerian prince)\b/i;

function normalizeEmail(value) {
  return String(value || '').trim().toLowerCase();
}

function stripQuotedEmailHtml(value) {
  return String(value || '')
    .replace(/<blockquote\b[\s\S]*$/i, '')
    .replace(
      /<div\b[^>]*(?:gmail_quote|gmail_extra|yahoo_quoted|moz-cite-prefix|OutlookMessageHeader|divRplyFwdMsg)[^>]*>[\s\S]*$/i,
      '',
    );
}

function stripQuotedEmailText(value) {
  const text = String(value || '');
  const cutAt = text.search(
    /(?:^|\n)(?:On\s.+wrote:|בתאריך\s.+כתב|-----Original Message-----|-----Ursprüngliche Nachricht-----|From:\s.+\sSent:\s)/im,
  );
  return (cutAt >= 0 ? text.slice(0, cutAt) : text).trim();
}

function decodeHtmlEntities(value) {
  return String(value || '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/g, "'");
}

function stripHtml(value) {
  return decodeHtmlEntities(
    String(value || '')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<\/(p|div|h[1-6]|li|tr|table|blockquote)\s*>/gi, '\n')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<li\b[^>]*>/gi, '\n')
      .replace(/<[^>]+>/g, ' '),
  )
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}

function quotedHtmlForIntake(html) {
  const source = String(html || '');
  const strippedHtml = stripQuotedEmailHtml(source);
  const strippedText = stripHtml(strippedHtml);
  const fullText = stripHtml(source);
  if (strippedText.length >= 20 && strippedText.length < fullText.length) return strippedHtml;
  if (!strippedText && fullText) return source;
  return strippedHtml || source;
}

function emailBodyText(row) {
  const html = String(row?.body_html || '');
  const preview = String(row?.body_preview || row?.message || '');
  const htmlText = stripHtml(quotedHtmlForIntake(html));
  const previewText = stripQuotedEmailText(stripHtml(preview));
  const source = htmlText.length >= Math.max(20, previewText.length) ? htmlText : previewText;
  const withoutQuote = stripQuotedEmailText(source);
  if (withoutQuote.length >= 20 && withoutQuote.length < source.length) return withoutQuote;
  return source || previewText;
}

function emailHasFullBody(row) {
  const htmlText = stripHtml(row?.body_html);
  if (htmlText.length >= 40) return true;
  const preview = stripHtml(row?.body_preview || row?.message || '');
  if (preview.length >= 400) return true;
  if (htmlText.length >= preview.length && htmlText.length >= 20) return true;
  if (preview.length > 0 && preview.length < 200 && /[.!?؟…]\s*$/.test(preview)) return true;
  return false;
}

function isOfficeInboxEmail(row) {
  const recipients = String(row?.recipient_list || '').toLowerCase();
  return recipients.includes(OFFICE_EMAIL);
}

function isInternalLawOfficeSender(email) {
  return normalizeEmail(email).endsWith('@lawoffice.org.il');
}

function heuristicSkipReason(row) {
  const sender = normalizeEmail(row?.sender_email);
  const subject = String(row?.subject || '');
  const body = emailBodyText(row);
  if (!sender || !sender.includes('@')) return 'missing_sender';
  if (isInternalLawOfficeSender(sender)) return 'internal_sender';
  if (AUTOMATED_SENDER.test(sender)) return 'automated_sender';
  if (AUTOMATED_SUBJECT.test(subject)) return 'automated_subject';
  if (SPAM_BODY.test(`${subject} ${body}`)) return 'spam_content';
  if (!subject.trim() && body.length < 12) return 'empty_message';
  if (/unsubscribe/i.test(body) && body.length < 400 && !/\b(citizenship|passport|visa|lawyer|attorney|אזרחות|דרכון)\b/i.test(body)) {
    return 'newsletter';
  }
  return null;
}

function shouldReplyToEmail({ heuristicReason, classificationStatus, shouldReply }) {
  if (heuristicReason) return false;
  if (shouldReply === false) return false;
  if (String(classificationStatus || '') === 'unrelated') return false;
  return true;
}

module.exports = {
  OFFICE_EMAIL,
  normalizeEmail,
  stripHtml,
  stripQuotedEmailText,
  emailBodyText,
  emailHasFullBody,
  isOfficeInboxEmail,
  isInternalLawOfficeSender,
  heuristicSkipReason,
  shouldReplyToEmail,
};
