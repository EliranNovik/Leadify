function factLines(facts) {
  return (facts || [])
    .map((fact) => (typeof fact === 'string' ? fact : String(fact?.text || '')).trim())
    .filter(Boolean);
}

function dateLines(dates) {
  return (dates || [])
    .map((item) => {
      if (typeof item === 'string') return item.trim();
      return String(item?.text || item?.date || '').trim();
    })
    .filter(Boolean);
}

function formatWhatsAppIntakeCaseFacts(session) {
  if (!session) return '';
  const sections = [];
  if (String(session.inquiry_summary || '').trim()) sections.push(`Summary: ${String(session.inquiry_summary).trim()}`);
  if (String(session.desired_outcome || '').trim()) sections.push(`Desired outcome: ${String(session.desired_outcome).trim()}`);
  if (String(session.client_name || '').trim()) sections.push(`Client name: ${String(session.client_name).trim()}`);
  if (String(session.language || '').trim()) sections.push(`Language: ${String(session.language).trim()}`);
  if (String(session.jurisdiction || '').trim()) sections.push(`Jurisdiction: ${String(session.jurisdiction).trim()}`);
  const confirmed = factLines(session.confirmed_facts);
  if (confirmed.length) sections.push(`Confirmed facts:\n${confirmed.map((line) => `- ${line}`).join('\n')}`);
  const assumed = factLines(session.assumed_facts);
  if (assumed.length) sections.push(`Assumed facts:\n${assumed.map((line) => `- ${line}`).join('\n')}`);
  const missing = (session.missing_information || []).map((item) => String(item || '').trim()).filter(Boolean);
  if (missing.length) sections.push(`Missing information:\n${missing.map((line) => `- ${line}`).join('\n')}`);
  const dates = dateLines(session.important_dates);
  if (dates.length) sections.push(`Important dates:\n${dates.map((line) => `- ${line}`).join('\n')}`);
  if (String(session.handover_reason || '').trim()) sections.push(`Handover: ${String(session.handover_reason).trim()}`);
  return sections.join('\n');
}

function extractEmailFromText(text) {
  const match = String(text || '').match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i);
  return match ? match[0] : null;
}

function extractEmailFromMessages(messages) {
  for (let index = (messages || []).length - 1; index >= 0; index -= 1) {
    const row = messages[index];
    if (String(row?.direction || '') !== 'in') continue;
    const email = extractEmailFromText(row.transcript || row.message || row.caption || '');
    if (email) return email;
  }
  return null;
}

module.exports = {
  formatWhatsAppIntakeCaseFacts,
  extractEmailFromText,
  extractEmailFromMessages,
};
