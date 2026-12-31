const SYSTEM_EMPLOYEE_MARKERS = [
  'intake assistant',
  'whatsapp-intake',
  'email-intake',
  'webhook@system',
  'facebook@webhook',
];

function isMissingRelationError(error) {
  const message = String(error?.message || error?.code || '');
  return error?.code === '42P01'
    || error?.code === 'PGRST205'
    || /does not exist|schema cache/i.test(message);
}

function isSystemLoggedEmployee(value) {
  const text = String(value || '').trim().toLowerCase();
  if (!text) return false;
  return SYSTEM_EMPLOYEE_MARKERS.some((marker) => text.includes(marker));
}

function manualInteractionIsEmployeeSaved(row) {
  if (!row || typeof row !== 'object') return false;
  if (isSystemLoggedEmployee(row.employee) || isSystemLoggedEmployee(row.employee_name)) {
    return false;
  }
  return true;
}

function jsonManualInteractionsHaveEmployee(json) {
  if (!Array.isArray(json)) return false;
  return json.some(manualInteractionIsEmployeeSaved);
}

function outboundWhatsAppIsEmployee(row) {
  if (!row || typeof row !== 'object') return false;
  if (String(row.direction || '').toLowerCase() !== 'out') return false;
  const sender = String(row.sender_name || '').trim().toLowerCase();
  if (!sender) return true;
  if (isSystemLoggedEmployee(sender)) return false;
  return true;
}

function outboundEmailIsEmployee(row) {
  if (!row || typeof row !== 'object') return false;
  const direction = String(row.direction || '').trim().toLowerCase();
  if (direction !== 'out' && direction !== 'outgoing') return false;
  const sender = String(row.sender_name || row.from_name || row.from || '').trim().toLowerCase();
  if (isSystemLoggedEmployee(sender)) return false;
  return true;
}

function uniqueNonEmpty(values) {
  const seen = new Set();
  const out = [];
  for (const value of values || []) {
    const text = String(value || '').trim();
    if (!text || seen.has(text)) continue;
    seen.add(text);
    out.push(text);
  }
  return out;
}

module.exports = {
  SYSTEM_EMPLOYEE_MARKERS,
  isMissingRelationError,
  isSystemLoggedEmployee,
  manualInteractionIsEmployeeSaved,
  jsonManualInteractionsHaveEmployee,
  outboundWhatsAppIsEmployee,
  outboundEmailIsEmployee,
  uniqueNonEmpty,
};
