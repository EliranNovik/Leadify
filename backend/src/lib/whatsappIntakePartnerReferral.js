const PARTNER_REFERRAL_MIN_CONFIDENCE = 0.75;

function normalizeTemplateLanguage(language) {
  const raw = String(language || '').trim().toLowerCase().replace(/-/g, '_');
  if (!raw) return '';
  if (raw === 'iw' || raw.startsWith('he')) return 'he';
  if (raw.startsWith('en')) return 'en';
  return raw.split('_')[0];
}

function partnerReferralTemplateIds(row) {
  const ids = [];
  const seen = new Set();
  const push = (value) => {
    const id = Number(value);
    if (!Number.isFinite(id) || id <= 0 || seen.has(id)) return;
    seen.add(id);
    ids.push(id);
  };
  for (const value of Array.isArray(row?.partner_referral_template_ids) ? row.partner_referral_template_ids : []) {
    push(value);
  }
  push(row?.partner_referral_template_id);
  return ids;
}

function partnerReferralRow(categoryConfig, categoryId) {
  const row = (categoryConfig || []).find((item) => Number(item.category_id) === Number(categoryId));
  if (!row || row.partner_referral !== true) return null;
  return row;
}

function partnerReferralConfig(categoryConfig, categoryId) {
  const row = partnerReferralRow(categoryConfig, categoryId);
  if (!row) return null;
  const templateIds = partnerReferralTemplateIds(row);
  if (!templateIds.length) return null;
  return { categoryId: Number(categoryId), templateIds, templateId: templateIds[0] };
}

function isOfficeDeclinedCategory(categoryConfig, categoryId) {
  const row = partnerReferralRow(categoryConfig, categoryId);
  return Boolean(row) && partnerReferralTemplateIds(row).length === 0;
}

function officeDeclineReply(language) {
  if (normalizeTemplateLanguage(language) === 'he') {
    return 'תודה על הפנייה. המשרד שלנו אינו מטפל עוד בנושא הזה. האם יש לך פנייה אחרת שעבורה אתה זקוק לעורך דין?';
  }
  return 'Thank you for reaching out. Our office no longer handles this matter. Do you have another inquiry for which you need a lawyer?';
}

function partnerReferralExplanationReply(language) {
  if (normalizeTemplateLanguage(language) === 'he') {
    return 'תודה על הפנייה. המשרד שלנו אינו מטפל בסוג התיק הזה, אך נוכל להפנות אתכם לעמיתים שלנו. מיד לאחר מכן אשלח את פרטי ההפניה.';
  }
  return 'Thank you for reaching out. Our office does not handle this type of case, but we can refer you to our colleagues. I will now send the referral details.';
}

function looksLikePartnerReferralExplanation(reply) {
  const text = String(reply || '');
  const declinesOffice = /(does not handle|do not handle|not handling|no longer handl|אינו מטפל|איננו מטפל|לא מטפל|איננו מטפלים)/i.test(text);
  const offersReferral = /(refer|colleague|referral|עמית|להפנות|הפניה|הפנייה)/i.test(text);
  return declinesOffice && offersReferral;
}

function ensurePartnerReferralExplanation(reply, language) {
  return looksLikePartnerReferralExplanation(reply)
    ? String(reply).trim()
    : partnerReferralExplanationReply(language);
}

function partnerReferralExplanationAlreadySent(messages) {
  const rows = Array.isArray(messages) ? messages : [];
  let lastInboundIndex = -1;
  for (let index = 0; index < rows.length; index += 1) {
    if (String(rows[index]?.direction || '') === 'in') lastInboundIndex = index;
  }
  const afterInbound = rows.slice(lastInboundIndex + 1);
  const sentTemplate = afterInbound.some((row) => (
    String(row?.direction || '') === 'out' && String(row?.message_type || '') === 'template'
  ));
  if (sentTemplate) return false;
  return afterInbound.some((row) => {
    if (String(row?.direction || '') !== 'out') return false;
    if (String(row?.message_type || '') === 'template') return false;
    return looksLikePartnerReferralExplanation(row?.message || row?.text || '');
  });
}

function pickPartnerReferralTemplate(templates, language) {
  const active = (templates || []).filter((row) => row && row.active !== false);
  if (!active.length) return null;
  const wanted = normalizeTemplateLanguage(language);
  if (wanted) {
    const match = active.find((row) => normalizeTemplateLanguage(row.language) === wanted);
    if (match) return match;
  }
  return active.find((row) => normalizeTemplateLanguage(row.language) === 'en') || active[0];
}

function categoryConfirmedForReferral({ session, classification, overrideId }) {
  if (overrideId) return true;
  if (String(classification?.status || '') !== 'matched') return false;
  if (!classification?.categoryId) return false;
  const confidence = classification.confidence;
  if (confidence == null || confidence === '') {
    return Boolean(String(session?.inquiry_summary || '').trim());
  }
  return Number(confidence) >= PARTNER_REFERRAL_MIN_CONFIDENCE;
}

function shouldSendPartnerReferral({
  session,
  classification,
  overrideId,
  categoryId,
  categoryConfig,
}) {
  if (session?.partner_referral_sent_at) return null;
  const config = partnerReferralConfig(categoryConfig, categoryId);
  if (!config) return null;
  if (!categoryConfirmedForReferral({ session, classification, overrideId })) return null;
  return config;
}

function shouldDeclineOfficeCategory({
  session,
  classification,
  overrideId,
  categoryId,
  categoryConfig,
}) {
  if (!isOfficeDeclinedCategory(categoryConfig, categoryId)) return false;
  return categoryConfirmedForReferral({ session, classification, overrideId });
}

module.exports = {
  PARTNER_REFERRAL_MIN_CONFIDENCE,
  normalizeTemplateLanguage,
  partnerReferralTemplateIds,
  partnerReferralRow,
  partnerReferralConfig,
  isOfficeDeclinedCategory,
  officeDeclineReply,
  partnerReferralExplanationReply,
  looksLikePartnerReferralExplanation,
  ensurePartnerReferralExplanation,
  partnerReferralExplanationAlreadySent,
  pickPartnerReferralTemplate,
  categoryConfirmedForReferral,
  shouldSendPartnerReferral,
  shouldDeclineOfficeCategory,
};
