export const CASE_FACTS_SECTION_LABELS = [
  'Summary',
  'Desired outcome',
  'Client name',
  'Language',
  'Jurisdiction',
  'Confirmed facts',
  'Assumed facts',
  'Missing information',
  'Important dates',
  'Handover',
] as const;

export type CaseFactsSection = {
  label: string | null;
  body: string;
};

const SECTION_LABEL_RE = new RegExp(
  `^(${CASE_FACTS_SECTION_LABELS.map((label) => label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')}):\\s*(.*)$`,
  'i',
);

export function caseFactsHasHebrew(value: string | null | undefined): boolean {
  return /[\u0590-\u05FF]/.test(String(value || ''));
}

export function caseFactsTextDirection(value: string | null | undefined): 'rtl' | 'ltr' {
  return caseFactsHasHebrew(value) ? 'rtl' : 'ltr';
}

export function parseCaseFactsSections(text: string | null | undefined): CaseFactsSection[] {
  const raw = String(text || '').replace(/\r\n/g, '\n').trim();
  if (!raw) return [];

  const sections: CaseFactsSection[] = [];
  let current: CaseFactsSection | null = null;
  let sawLabel = false;

  for (const line of raw.split('\n')) {
    const match = line.match(SECTION_LABEL_RE);
    if (match) {
      sawLabel = true;
      if (current) sections.push(current);
      current = { label: match[1], body: match[2] || '' };
      continue;
    }
    if (!current) {
      current = { label: null, body: line };
      continue;
    }
    current.body = current.body ? `${current.body}\n${line}` : line;
  }
  if (current) sections.push(current);

  const cleaned = sections
    .map((section) => ({
      label: section.label,
      body: section.body.replace(/^\n+|\n+$/g, '').replace(/\n{3,}/g, '\n\n').trim(),
    }))
    .filter((section) => section.label || section.body);

  if (!sawLabel) {
    return [{ label: null, body: raw.replace(/\n{3,}/g, '\n\n') }];
  }
  return cleaned;
}

export function caseFactsListItems(body: string): string[] {
  return body
    .split('\n')
    .map((line) => line.replace(/^\s*[-•]\s*/, '').trim())
    .filter(Boolean);
}

export function caseFactsBodyIsList(label: string | null, body: string): boolean {
  if (!label) return false;
  if (!/^(Confirmed facts|Assumed facts|Missing information|Important dates)$/i.test(label)) {
    return false;
  }
  return body.split('\n').some((line) => /^\s*[-•]\s+/.test(line) || line.trim().length > 0);
}
