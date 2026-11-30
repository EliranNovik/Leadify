/**
 * Shared Pelecard status-code helpers (backend).
 * Keep in sync with src/lib/pelecardErrors.ts for client copy.
 */

function normalizePelecardStatusCode(statusCode) {
  const raw = String(statusCode || '').trim();
  if (!raw) return '';
  if (/^\d+$/.test(raw)) {
    const trimmed = raw.replace(/^0+(?=\d)/, '') || '0';
    if (trimmed === '0') return '000';
    return trimmed.length <= 3 ? trimmed.padStart(3, '0') : trimmed;
  }
  return raw;
}

/** 0311 / 311 — duplicate request already in process (not a card decline). */
function isPelecardInFlightDuplicateCode(statusCode) {
  const code = normalizePelecardStatusCode(statusCode);
  return code === '311';
}

function extractPelecardErrCode(pelecardData) {
  const err = pelecardData?.Error;
  if (!err || typeof err !== 'object') return '';
  return normalizePelecardStatusCode(err.ErrCode ?? err.Code ?? err.code);
}

module.exports = {
  normalizePelecardStatusCode,
  isPelecardInFlightDuplicateCode,
  extractPelecardErrCode,
};
