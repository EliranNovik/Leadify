export type AiPatchEdit = {
  editKind?: 'append' | 'prepend' | 'insert_after' | 'replace' | 'full';
  text?: string;
  find?: string;
};

export type AiBodyHighlight = {
  text: string;
  kind: 'added' | 'changed';
};

const MAX_SNIPPET_CHARS = 160;
const MAX_SUMMARY_CHARS = 220;

function normalize(text: string): string {
  return text.replace(/\r\n/g, '\n');
}

/** Plain text for diff/search — strips inline POA markers, keeps {{field}} tokens as text. */
export function poaBodyToPlainText(body: string): string {
  return normalize(body)
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/__([^_]+)__/g, '$1')
    .replace(/\+\+([^+]+)\+\+/g, '$1')
    .replace(/==([^=]+)==/g, '$1');
}

/** Strip contract formatting markers for lawyer-facing snippets. */
function plainForDisplay(text: string): string {
  return normalize(text)
    .replace(/\[\[\/?(?:B|I|U|S)\]\]/gi, '')
    .replace(/\[\[(?:FS|FF):[^\]]+\]\]/gi, '')
    .replace(/\[\[\/(?:FS|FF)\]\]/gi, '')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}

function snippet(text: string, max = MAX_SNIPPET_CHARS): string {
  const trimmed = plainForDisplay(text);
  if (!trimmed) return '';
  if (trimmed.length <= max) return trimmed;
  return `${trimmed.slice(0, max).trimEnd()}…`;
}

/** Keep only a short lawyer-facing note from the model summary. */
export function simplifyChangeSummary(summary: string | null | undefined): string {
  const raw = String(summary || '').trim();
  if (!raw) return '';

  const bullets = raw
    .split(/\n+/)
    .map((line) => line.replace(/^[-•*]\s+/, '').trim())
    .filter(Boolean);

  // Prefer the first concrete "what we did" line; skip long policy audits.
  const preferred =
    bullets.find((line) => /^(added|updated|changed|inserted|rewrote|expanded|fixed)\b/i.test(line)) ||
    bullets[0] ||
    raw.replace(/\s+/g, ' ').trim();

  const cleaned = preferred.replace(/\*\*/g, '').replace(/\s+/g, ' ').trim();
  if (cleaned.length <= MAX_SUMMARY_CHARS) return cleaned;
  return `${cleaned.slice(0, MAX_SUMMARY_CHARS).trimEnd()}…`;
}

function classifyDiff(before: string, after: string): {
  kind: 'added' | 'changed' | 'removed' | null;
  text: string;
} {
  const b = normalize(before);
  const a = normalize(after);
  if (b === a) return { kind: null, text: '' };

  if (!b.trim() && a.trim()) return { kind: 'added', text: a };
  if (b.trim() && !a.trim()) return { kind: 'removed', text: b };

  let start = 0;
  const minLen = Math.min(b.length, a.length);
  while (start < minLen && b[start] === a[start]) start += 1;

  let endB = b.length;
  let endA = a.length;
  while (endB > start && endA > start && b[endB - 1] === a[endA - 1]) {
    endB -= 1;
    endA -= 1;
  }

  const removed = b.slice(start, endB).trim();
  const added = a.slice(start, endA).trim();
  if (added && removed) return { kind: 'changed', text: added };
  if (added) return { kind: 'added', text: added };
  if (removed) return { kind: 'removed', text: removed };
  return { kind: null, text: '' };
}

/** Build a short AI review note: one Added/Changed snippet + one simple line. */
export function formatAiChangeReviewContent(
  before: string,
  after: string,
  options?: { summary?: string; patch?: AiPatchEdit },
): string {
  const parts: string[] = [];
  const diff = classifyDiff(before, after);

  if (diff.kind === 'added' && diff.text) {
    parts.push(`Added:\n${snippet(diff.text)}`);
  } else if (diff.kind === 'changed' && diff.text) {
    parts.push(`Changed:\n${snippet(diff.text)}`);
  } else if (diff.kind === 'removed' && diff.text) {
    parts.push(`Removed:\n${snippet(diff.text)}`);
  } else if (options?.patch?.text?.trim() && options.patch.editKind !== 'full') {
    const label = options.patch.editKind === 'replace' ? 'Changed' : 'Added';
    parts.push(`${label}:\n${snippet(options.patch.text)}`);
  }

  const note = simplifyChangeSummary(options?.summary);
  if (note) {
    if (parts.length) parts.push('');
    parts.push(note);
  }

  return parts.join('\n') || note || 'Updated the contract.';
}

function highlightSnippets(plainText: string): string[] {
  const trimmed = plainText.trim();
  if (!trimmed) return [];

  const chunks =
    trimmed.length > 320
      ? trimmed.split(/\n\n+/).map((part) => part.trim()).filter(Boolean)
      : [trimmed];

  if (chunks.length > 1) return chunks;
  return [trimmed];
}

/** Plain-text regions to highlight in the staff editor after an AI edit. */
export function extractAiBodyHighlights(
  before: string,
  after: string,
  patch?: AiPatchEdit,
): AiBodyHighlight[] {
  const highlights: AiBodyHighlight[] = [];
  const b = poaBodyToPlainText(before);
  const a = poaBodyToPlainText(after);
  if (a === b) return highlights;

  if (!b.trim()) {
    for (const text of highlightSnippets(a)) {
      highlights.push({ text, kind: 'added' });
    }
    return highlights;
  }

  if (patch?.text?.trim() && patch.editKind && patch.editKind !== 'full') {
    const plain = poaBodyToPlainText(patch.text);
    for (const text of highlightSnippets(plain)) {
      highlights.push({
        text,
        kind: patch.editKind === 'replace' ? 'changed' : 'added',
      });
    }
    return highlights;
  }

  let start = 0;
  const minLen = Math.min(b.length, a.length);
  while (start < minLen && b[start] === a[start]) start += 1;

  let endB = b.length;
  let endA = a.length;
  while (endB > start && endA > start && b[endB - 1] === a[endA - 1]) {
    endB -= 1;
    endA -= 1;
  }

  const removed = b.slice(start, endB).trim();
  const added = a.slice(start, endA).trim();
  if (!added) return highlights;

  const kind: AiBodyHighlight['kind'] = removed ? 'changed' : 'added';
  for (const text of highlightSnippets(added)) {
    highlights.push({ text, kind });
  }
  return highlights;
}
