function clipText(value, max = 700) {
  const text = String(value || '').replace(/\s+/g, ' ').trim();
  if (!text) return '';
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

function whenStamp(value) {
  const text = String(value || '').trim();
  if (!text) return '';
  return text.slice(0, 16);
}

function directionLabel(value) {
  const raw = String(value || '').trim().toLowerCase();
  if (raw === 'out' || raw === 'outgoing' || raw === 'outbound') return 'out';
  if (raw === 'in' || raw === 'incoming' || raw === 'inbound') return 'in';
  return raw || '?';
}

function emptyLeadInteractions() {
  return { whatsapp: [], emails: [], calls: [], manuals: [] };
}

function hasLeadInteractions(bundle) {
  return Boolean(
    bundle?.whatsapp?.length
    || bundle?.emails?.length
    || bundle?.calls?.length
    || bundle?.manuals?.length,
  );
}

function formatLeadInteractionsPrompt(bundle) {
  if (!bundle) return '';
  const { whatsapp = [], emails = [], calls = [], manuals = [] } = bundle;
  const intro = [
    'OTHER CRM INTERACTIONS: Same sources as the lead Interactions tab (emails, calls, WhatsApp, logged notes).',
    'The client may already have emailed, tried to call, or written WhatsApp besides this current thread.',
    'Read these before answering. Do not ask them to repeat something already said on another channel.',
    'Do not tell the client you have not heard from them if they already contacted the office.',
    'Do not mention this interactions list, the CRM, or internal notes aloud.',
  ].join(' ');
  if (!whatsapp.length && !emails.length && !calls.length && !manuals.length) {
    return `${intro} No other emails, calls, WhatsApp, or logged interactions on this lead besides the current thread.`;
  }
  const sections = [intro];
  if (whatsapp.length) {
    sections.push(`WHATSAPP (other / earlier, newest first):\n${whatsapp.join('\n')}`);
  }
  if (emails.length) {
    sections.push(`EMAIL (newest first):\n${emails.join('\n')}`);
  }
  if (calls.length) {
    sections.push(`CALLS (newest first):\n${calls.join('\n')}`);
  }
  if (manuals.length) {
    sections.push(`LOGGED INTERACTIONS (newest first):\n${manuals.join('\n')}`);
  }
  return sections.join('\n\n');
}

function formatWhatsAppInteractionLine(row) {
  const text = clipText(row?.transcript || row?.caption || row?.message, 600);
  if (!text) return '';
  const who = String(row?.sender_name || '').trim();
  return [
    directionLabel(row?.direction),
    whenStamp(row?.sent_at),
    who,
    text,
  ].filter(Boolean).join(' ');
}

function formatEmailInteractionLine(row) {
  const text = clipText(row?.body, 700);
  const subject = clipText(row?.subject, 160);
  if (!text && !subject) return '';
  return [
    directionLabel(row?.direction),
    whenStamp(row?.sent_at),
    subject ? `subject=${subject}` : '',
    String(row?.sender_email || '').trim(),
    text || '(no body)',
  ].filter(Boolean).join(' ');
}

function formatCallInteractionLine(row) {
  const status = String(row?.status || '').trim();
  const duration = row?.duration != null && String(row.duration).trim() !== '' ? `${row.duration}s` : '';
  return [
    directionLabel(row?.direction),
    whenStamp(row?.cdate || row?.sent_at),
    String(row?.time || '').slice(0, 5),
    status,
    duration,
    clipText(`${row?.source || ''} → ${row?.destination || ''}`, 80),
  ].filter(Boolean).join(' ');
}

function formatManualInteractionLine(row) {
  const text = clipText(row?.content || row?.observation, 700);
  if (!text && !row?.kind) return '';
  return [
    directionLabel(row?.direction),
    whenStamp(row?.raw_date || row?.date || row?.interaction_date),
    `[${row?.kind || 'note'}]`,
    text || String(row?.kind || 'note'),
  ].filter(Boolean).join(' ');
}

module.exports = {
  clipText,
  emptyLeadInteractions,
  hasLeadInteractions,
  formatLeadInteractionsPrompt,
  formatWhatsAppInteractionLine,
  formatEmailInteractionLine,
  formatCallInteractionLine,
  formatManualInteractionLine,
};
