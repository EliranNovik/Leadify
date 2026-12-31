function isHttpUrl(value) {
  return typeof value === 'string' && /^https?:\/\//i.test(value.trim());
}

function looksLikeDocumentPath(value) {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  if (!trimmed || /\s/.test(trimmed) || trimmed.length > 500) return false;
  if (trimmed.startsWith('/')) return true;
  if (/^IWIZ\//i.test(trimmed)) return true;
  return /\.pdf($|\?)/i.test(trimmed);
}

function coerceWizcloudUrl(server, value) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (isHttpUrl(trimmed)) return trimmed;
  if (!looksLikeDocumentPath(trimmed)) return null;
  const host = String(server || '')
    .replace(/^https?:\/\//i, '')
    .replace(/\/+$/, '');
  if (!host) return null;
  const path = trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
  return `https://${host}${path}`;
}

function walkValues(candidates, visit) {
  const queue = [...candidates];
  const seen = new Set();
  while (queue.length) {
    const value = queue.shift();
    if (value == null) continue;
    if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
      const found = visit(value);
      if (found) return found;
      continue;
    }
    if (typeof value !== 'object') continue;
    if (seen.has(value)) continue;
    seen.add(value);
    if (Array.isArray(value)) {
      queue.push(...value);
      continue;
    }
    for (const nested of Object.values(value)) queue.push(nested);
  }
  return null;
}

function extractWizcloudHttpUrl(...candidates) {
  return walkValues(candidates, (value) => (typeof value === 'string' && isHttpUrl(value) ? value.trim() : null));
}

function resolveWizcloudFileUrl(server, ...candidates) {
  const http = extractWizcloudHttpUrl(...candidates);
  if (http) return http;
  return walkValues(candidates, (value) => coerceWizcloudUrl(server, String(value)));
}

module.exports = {
  isHttpUrl,
  coerceWizcloudUrl,
  extractWizcloudHttpUrl,
  resolveWizcloudFileUrl,
};
