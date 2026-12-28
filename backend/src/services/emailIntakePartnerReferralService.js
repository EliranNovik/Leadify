const supabase = require('../config/supabase');
const {
  parseEmailTemplateContent,
  fillEmailTemplateParams,
  stripRemainingBraces,
} = require('../lib/emailTemplateContent');
const {
  normalizeTemplateLanguage,
  pickPartnerReferralTemplate,
  partnerReferralExplanationReply,
} = require('../lib/whatsappIntakePartnerReferral');

function templateIsActive(value) {
  return value !== false && value !== 'f' && value !== 'false';
}

function languageCodeFromName(name) {
  const code = normalizeTemplateLanguage(name);
  return code === 'por' ? 'pt' : code;
}

async function loadActiveEmailTemplates(templateIds) {
  const ids = [...new Set((templateIds || []).map((id) => Number(id)).filter((id) => Number.isFinite(id) && id > 0))];
  if (!ids.length) return [];
  const [{ data, error }, { data: languages, error: languageError }] = await Promise.all([
    supabase
      .from('misc_emailtemplate')
      .select('id, name, content, language_id, active')
      .in('id', ids),
    supabase.from('misc_language').select('id, name'),
  ]);
  if (error) throw error;
  if (languageError) throw languageError;
  const languageById = new Map((languages || []).map((row) => [Number(row.id), languageCodeFromName(row.name)]));
  return (data || [])
    .filter((row) => templateIsActive(row.active))
    .map((row) => ({
      id: Number(row.id),
      name: String(row.name || `Template ${row.id}`).trim(),
      content: parseEmailTemplateContent(row.content),
      language: languageById.get(Number(row.language_id)) || '',
      language_id: row.language_id || null,
      active: true,
    }));
}

function fillPartnerReferralEmailTemplate(template, { clientName } = {}) {
  const name = String(clientName || '').trim();
  const filled = fillEmailTemplateParams(template?.content || '', {
    name,
    client_name: name,
  });
  return stripRemainingBraces(filled);
}

async function resolveEmailPartnerReferralReply({
  templateIds,
  language,
  clientName,
} = {}) {
  const templates = await loadActiveEmailTemplates(templateIds);
  const chosen = pickPartnerReferralTemplate(templates, language);
  if (!chosen?.id) return null;
  const templateText = fillPartnerReferralEmailTemplate(chosen, { clientName });
  if (!templateText) return null;
  const explanation = partnerReferralExplanationReply(language);
  return {
    templateId: chosen.id,
    templateName: chosen.name,
    explanation,
    templateText,
    reply: [explanation, templateText].filter(Boolean).join('\n\n'),
    replies: [explanation, templateText].filter(Boolean),
  };
}

module.exports = {
  loadActiveEmailTemplates,
  fillPartnerReferralEmailTemplate,
  resolveEmailPartnerReferralReply,
};
