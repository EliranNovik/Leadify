const LANGUAGE_SUFFIXES = new Set([
  'he', 'en', 'de', 'ru', 'pt', 'por',
  'hebrew', 'english', 'german', 'russian', 'portuguese',
]);

function emailTemplateFamilyKey(name) {
  const value = String(name || '')
    .trim()
    .toLowerCase()
    .replace(/refferal/g, 'referral')
    .replace(/[_+/.,-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const parts = value.split(' ').filter((part) => part && part !== 'and');
  while (parts.length > 1 && LANGUAGE_SUFFIXES.has(parts[parts.length - 1])) {
    parts.pop();
  }
  return parts.join(' ');
}

function sameLanguageEmailTemplateIds(templates, templateId) {
  const rows = Array.isArray(templates) ? templates : [];
  const chosen = rows.find((row) => Number(row.id) === Number(templateId));
  if (!chosen) return [Number(templateId)].filter((id) => Number.isFinite(id) && id > 0);
  const family = emailTemplateFamilyKey(chosen.name);
  if (!family) return [Number(chosen.id)];
  const ids = rows
    .filter((row) => emailTemplateFamilyKey(row.name) === family)
    .map((row) => Number(row.id))
    .filter((id) => Number.isFinite(id) && id > 0);
  return [...new Set(ids.length ? ids : [Number(chosen.id)])];
}

function expandAddedEmailTemplateFamilies(incomingIds, existingIds, templates) {
  const incoming = [...new Set((incomingIds || []).map(Number).filter((id) => Number.isFinite(id) && id > 0))];
  const existing = new Set((existingIds || []).map(Number).filter((id) => Number.isFinite(id) && id > 0));
  const added = incoming.filter((id) => !existing.has(id));
  if (!added.length) return incoming;
  const expanded = added.flatMap((id) => sameLanguageEmailTemplateIds(templates, id));
  return [...new Set([...incoming, ...expanded])];
}

module.exports = {
  emailTemplateFamilyKey,
  sameLanguageEmailTemplateIds,
  expandAddedEmailTemplateFamilies,
};
