const JUNK_NAMES = new Set(['.ds_store', 'thumbs.db', 'desktop.ini', '.spotlight-v100', '.trashes']);

function basenameOf(pathOrName) {
  const value = String(pathOrName || '').replace(/\\/g, '/');
  const parts = value.split('/').filter(Boolean);
  return parts[parts.length - 1] || value;
}

function isDesktopDriveJunkName(pathOrName) {
  const name = basenameOf(pathOrName).trim();
  if (!name) return false;
  const lower = name.toLowerCase();
  if (JUNK_NAMES.has(lower)) return true;
  if (lower.startsWith('~$')) return true;
  if (lower.startsWith('._')) return true;
  if (lower.endsWith('.tmp') && lower.startsWith('~')) return true;
  return false;
}

module.exports = {
  isDesktopDriveJunkName,
};
