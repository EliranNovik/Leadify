const { normalizeIntakeLanguage, replyMatchesLanguage } = require('./intakeReplyLanguage');

const PARTNER_REFERRAL_MIN_CONFIDENCE = 0.75;

function normalizeTemplateLanguage(language) {
  return normalizeIntakeLanguage(language);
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

function partnerReferralEmailTemplateIds(row) {
  const ids = [];
  const seen = new Set();
  const push = (value) => {
    const id = Number(value);
    if (!Number.isFinite(id) || id <= 0 || seen.has(id)) return;
    seen.add(id);
    ids.push(id);
  };
  for (const value of Array.isArray(row?.partner_referral_email_template_ids) ? row.partner_referral_email_template_ids : []) {
    push(value);
  }
  push(row?.partner_referral_email_template_id);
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

function emailPartnerReferralConfig(categoryConfig, categoryId) {
  const row = partnerReferralRow(categoryConfig, categoryId);
  if (!row) return null;
  const templateIds = partnerReferralEmailTemplateIds(row);
  if (!templateIds.length) return null;
  return { categoryId: Number(categoryId), templateIds, templateId: templateIds[0] };
}

function isEmailOfficeDeclinedCategory(categoryConfig, categoryId) {
  const row = partnerReferralRow(categoryConfig, categoryId);
  return Boolean(row) && partnerReferralEmailTemplateIds(row).length === 0;
}

const OFFICE_DECLINE_REPLIES = {
  en: 'Thank you for reaching out. Our office no longer handles this matter. Do you have another inquiry for which you need a lawyer?',
  he: 'תודה על הפנייה. המשרד שלנו אינו מטפל עוד בנושא הזה. האם יש לך פנייה אחרת שעבורה אתה זקוק לעורך דין?',
  ar: 'شكراً لتواصلكم. مكتبنا لم يعد يتولى هذا النوع من القضايا. هل لديكم استفسار آخر تحتاجون فيه إلى محامٍ؟',
  ru: 'Спасибо за обращение. Наш офис больше не ведёт такие дела. Есть ли у вас другой вопрос, по которому нужен юрист?',
  uk: 'Дякуємо за звернення. Наш офіс більше не веде такі справи. Чи є у вас інше питання, щодо якого потрібен юрист?',
  fr: 'Merci pour votre message. Notre cabinet ne traite plus ce type de dossier. Avez-vous une autre demande pour laquelle vous avez besoin d’un avocat ?',
  es: 'Gracias por escribirnos. Nuestro despacho ya no lleva este tipo de asunto. ¿Tiene otra consulta para la que necesite un abogado?',
  de: 'Vielen Dank für Ihre Nachricht. Unsere Kanzlei bearbeitet diese Angelegenheit nicht mehr. Haben Sie ein anderes Anliegen, für das Sie einen Anwalt benötigen?',
  pt: 'Obrigado pelo contacto. O nosso escritório já não trata deste tipo de assunto. Tem outra questão para a qual precise de um advogado?',
};

const PARTNER_REFERRAL_REPLIES = {
  en: 'Thank you for reaching out. Our office does not handle this type of case, but we can refer you to our colleagues. I will now send the referral details.',
  he: 'תודה על הפנייה. המשרד שלנו אינו מטפל בסוג התיק הזה, אך נוכל להפנות אתכם לעמיתים שלנו. מיד לאחר מכן אשלח את פרטי ההפניה.',
  ar: 'شكراً لتواصلكم. مكتبنا لا يتولى هذا النوع من القضايا، لكن يمكننا إحالتكم إلى زملائنا. سأرسل الآن تفاصيل الإحالة.',
  ru: 'Спасибо за обращение. Наш офис не ведёт такие дела, но мы можем направить вас к нашим коллегам. Сейчас я отправлю данные для обращения.',
  uk: 'Дякуємо за звернення. Наш офіс не веде такі справи, але ми можемо направити вас до наших колег. Зараз я надішлю деталі направлення.',
  fr: 'Merci pour votre message. Notre cabinet ne traite pas ce type de dossier, mais nous pouvons vous orienter vers nos collègues. Je vais maintenant envoyer les détails de cette orientation.',
  es: 'Gracias por escribirnos. Nuestro despacho no lleva este tipo de asunto, pero podemos remitirle a nuestros colegas. Ahora enviaré los datos de la remisión.',
  de: 'Vielen Dank für Ihre Nachricht. Unsere Kanzlei bearbeitet diese Art von Fall nicht, wir können Sie aber an unsere Kollegen verweisen. Ich sende Ihnen gleich die Angaben dazu.',
  pt: 'Obrigado pelo contacto. O nosso escritório não trata deste tipo de caso, mas podemos encaminhá-lo para os nossos colegas. Vou enviar agora os dados desse encaminhamento.',
};

function cannedReplyForLanguage(map, language) {
  const code = normalizeTemplateLanguage(language) || 'en';
  return map[code] || map.en;
}

function officeDeclineReply(language) {
  return cannedReplyForLanguage(OFFICE_DECLINE_REPLIES, language);
}

function partnerReferralExplanationReply(language) {
  return cannedReplyForLanguage(PARTNER_REFERRAL_REPLIES, language);
}

function looksLikeOfficeDeclineReply(reply) {
  const text = String(reply || '');
  const declinesOffice = /(does not handle|do not handle|not handling|no longer handl|אינו מטפל|איננו מטפל|לא מטפל|איננו מטפלים|لم يعد|لا يتولى|لا نعالج|не ведёт|не ведет|не занимается|не веде|ne traite plus|ya no lleva|nicht mehr|já não trata|ja nao trata)/i.test(text);
  const asksOtherMatter = /(lawyer|attorney|עורך דין|פנייה אחרת|another inquiry|other inquiry|محام|استفسار آخر|юрист|адвокат|інше питання|avocat|autre demande|abogado|otra consulta|anwalt|anderes Anliegen|advogado|outra questão)/i.test(text);
  return declinesOffice && asksOtherMatter;
}

function looksLikePartnerReferralExplanation(reply) {
  const text = String(reply || '');
  const declinesOffice = /(does not handle|do not handle|not handling|no longer handl|אינו מטפל|איננו מטפל|לא מטפל|איננו מטפלים|لا يتولى|не ведёт|не ведет|ne traite pas|no lleva|bearbeitet diese Art|não trata|nao trata)/i.test(text);
  const offersReferral = /(refer|colleague|referral|עמית|להפנות|הפניה|הפנייה|إحالة|زملائ|коллег|колег|orienter|collègues|colegas|verweisen|Kollegen)/i.test(text);
  return declinesOffice && offersReferral;
}

function resolveOfficeDeclineReply(reply, language) {
  const text = String(reply || '').trim();
  if (text && looksLikeOfficeDeclineReply(text) && replyMatchesLanguage(text, language)) {
    return text;
  }
  return officeDeclineReply(language);
}

function ensurePartnerReferralExplanation(reply, language) {
  const text = String(reply || '').trim();
  return looksLikePartnerReferralExplanation(text) && replyMatchesLanguage(text, language)
    ? text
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

function shouldSendEmailPartnerReferral({
  session,
  classification,
  overrideId,
  categoryId,
  categoryConfig,
}) {
  if (session?.partner_referral_sent_at) return null;
  const config = emailPartnerReferralConfig(categoryConfig, categoryId);
  if (!config) return null;
  if (!categoryConfirmedForReferral({ session, classification, overrideId })) return null;
  return config;
}

function shouldDeclineEmailOfficeCategory({
  session,
  classification,
  overrideId,
  categoryId,
  categoryConfig,
}) {
  if (!isEmailOfficeDeclinedCategory(categoryConfig, categoryId)) return false;
  return categoryConfirmedForReferral({ session, classification, overrideId });
}

function shouldCreatePartnerReferralLead({
  session,
  classification,
  overrideId,
  categoryId,
  categoryConfig,
  channel = 'whatsapp',
} = {}) {
  if (session?.intake_created_lead_id) return false;
  const config = channel === 'email'
    ? emailPartnerReferralConfig(categoryConfig, categoryId)
    : partnerReferralConfig(categoryConfig, categoryId);
  if (!config) return false;
  return categoryConfirmedForReferral({ session, classification, overrideId });
}

module.exports = {
  PARTNER_REFERRAL_MIN_CONFIDENCE,
  normalizeTemplateLanguage,
  partnerReferralTemplateIds,
  partnerReferralEmailTemplateIds,
  partnerReferralRow,
  partnerReferralConfig,
  emailPartnerReferralConfig,
  isOfficeDeclinedCategory,
  isEmailOfficeDeclinedCategory,
  officeDeclineReply,
  partnerReferralExplanationReply,
  looksLikeOfficeDeclineReply,
  resolveOfficeDeclineReply,
  looksLikePartnerReferralExplanation,
  ensurePartnerReferralExplanation,
  partnerReferralExplanationAlreadySent,
  pickPartnerReferralTemplate,
  categoryConfirmedForReferral,
  shouldSendPartnerReferral,
  shouldDeclineOfficeCategory,
  shouldSendEmailPartnerReferral,
  shouldDeclineEmailOfficeCategory,
  shouldCreatePartnerReferralLead,
};
