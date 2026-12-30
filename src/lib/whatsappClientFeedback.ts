export type WhatsAppClientFeedbackKind = 'button' | 'list' | 'reaction' | 'form';

export type WhatsAppClientFeedback = {
  kind: WhatsAppClientFeedbackKind;
  label: string;
};

function cleanLabel(value: unknown): string {
  const text = String(value ?? '').trim();
  if (!text || text === 'undefined' || text === 'null') return '';
  return text;
}

function stripKnownPrefix(raw: string): string {
  const text = cleanLabel(raw);
  const prefixed = text.match(
    /^(whatsapp button|button clicked|whatsapp list|list option selected|whatsapp form):\s*(.*)$/i,
  );
  if (prefixed) return cleanLabel(prefixed[2]);
  const reschedule = text.match(/^📅\s*client clicked\s*"?(.+?)"?\s*button$/i);
  if (reschedule) return cleanLabel(reschedule[1]) || 'Reschedule';
  return text;
}

export function parseWhatsAppClientFeedback(row: {
  message_type?: string | null;
  content?: string | null;
  message?: string | null;
}): WhatsAppClientFeedback | null {
  const type = String(row.message_type || '').toLowerCase();
  const raw = cleanLabel(row.content ?? row.message);

  if (type === 'button_response') {
    return { kind: 'button', label: stripKnownPrefix(raw) || 'Button reply' };
  }
  if (type === 'list_response') {
    return { kind: 'list', label: stripKnownPrefix(raw) || 'List option' };
  }

  const reacted = raw.match(/^reacted\s+(.+)$/i);
  if (reacted) return { kind: 'reaction', label: cleanLabel(reacted[1]) || 'Reaction' };

  if (/^whatsapp reaction removed$/i.test(raw)) {
    return { kind: 'reaction', label: 'Reaction removed' };
  }

  const button = raw.match(/^(whatsapp button|button clicked):\s*(.+)$/i);
  if (button) return { kind: 'button', label: cleanLabel(button[2]) || 'Button reply' };

  const reschedule = raw.match(/^📅\s*client clicked\s*"?(.+?)"?\s*button$/i);
  if (reschedule) return { kind: 'button', label: cleanLabel(reschedule[1]) || 'Reschedule' };

  const list = raw.match(/^(whatsapp list|list option selected):\s*(.+)$/i);
  if (list) return { kind: 'list', label: cleanLabel(list[2]) || 'List option' };

  const form = raw.match(/^whatsapp form:\s*(.+)$/i);
  if (form) return { kind: 'form', label: cleanLabel(form[1]) || 'Form reply' };

  return null;
}

export function whatsAppClientFeedbackHeading(kind: WhatsAppClientFeedbackKind): string {
  if (kind === 'reaction') return 'WhatsApp reaction';
  if (kind === 'list') return 'WhatsApp list';
  if (kind === 'form') return 'WhatsApp form';
  return 'WhatsApp button';
}

function timelineMs(row: Record<string, any>): number {
  const ts = Date.parse(String(row.raw_date || row.sent_at || ''));
  return Number.isFinite(ts) ? ts : 0;
}

/**
 * Pin WhatsApp 👍/👎 reactions onto the original reminder card.
 * Folded reactions are not kept as their own timeline rows.
 */
export function attachWhatsAppReactionBadges<T extends Record<string, any>>(rows: T[]): T[] {
  if (!Array.isArray(rows) || rows.length === 0) return rows || [];

  const reactions: T[] = [];
  const rest: T[] = [];
  for (const row of rows) {
    const kind = String(row.kind || '');
    if ((kind === 'whatsapp' || kind === 'whatsapp_manual') && parseWhatsAppClientFeedback(row)?.kind === 'reaction') {
      reactions.push(row);
    } else {
      rest.push(row);
    }
  }
  if (!reactions.length) return rows;

  const byWamid = new Map<string, T>();
  for (const row of rest) {
    const wamid = String(row.whatsapp_message_id || '').trim();
    if (wamid) byWamid.set(wamid, row);
  }

  const out: T[] = [...rest];
  for (const row of reactions) {
    const feedback = parseWhatsAppClientFeedback(row);
    if (!feedback) {
      out.push(row);
      continue;
    }
    const parentWamid = String(row.caption || '').trim();
    let parent = parentWamid ? byWamid.get(parentWamid) : undefined;
    if (!parent) {
      const rowMs = timelineMs(row);
      parent = rest
        .filter((candidate) => {
          const kind = String(candidate.kind || '');
          return (kind === 'whatsapp' || kind === 'whatsapp_manual') && timelineMs(candidate) <= rowMs;
        })
        .sort((a, b) => timelineMs(b) - timelineMs(a))[0];
    }
    if (parent) {
      const existing = Array.isArray(parent.whatsapp_reactions) ? parent.whatsapp_reactions : [];
      if (!existing.some((item: WhatsAppClientFeedback) => item.kind === feedback.kind && item.label === feedback.label)) {
        parent.whatsapp_reactions = [...existing, feedback];
      }
      continue;
    }
    out.push(row);
  }
  return out;
}
