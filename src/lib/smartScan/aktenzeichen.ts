/**
 * German BVA Ermittlungsschreiben file numbers look like TSIITF-202406140192-E15.
 * Letters, then digits, then E15 or E116 — the suffix is the StAG section.
 */
const AKTE_RE =
  /(?<![A-Z0-9])([A-ZÄÖÜ]{3,})\s*[-–_]?\s*(\d{8,})\s*[-–_]?\s*E\s*[-–_]?\s*(15|116)(?![A-Z0-9])/gi;

export type ErmittlungEligibilitySection = 'E15' | 'E116';

export function compactAktenzeichen(value: string): string {
  return String(value || '')
    .toUpperCase()
    .replace(/[^A-ZÄÖÜ0-9]/g, '');
}

export function normalizeAktenzeichen(prefix: string, digits: string, section: string): string | null {
  const letters = String(prefix || '')
    .toUpperCase()
    .replace(/[^A-ZÄÖÜ]/g, '');
  const nums = String(digits || '').replace(/\D/g, '');
  const sec = String(section || '').replace(/\D/g, '');
  if (letters.length < 3 || nums.length < 8 || (sec !== '15' && sec !== '116')) return null;
  return `${letters}-${nums}-E${sec}`;
}

export function extractAktenzeichen(...texts: Array<string | null | undefined>): string | null {
  const blob = texts.filter(Boolean).join('\n');
  if (!blob.trim()) return null;
  const counts = new Map<string, number>();
  const re = new RegExp(AKTE_RE.source, 'gi');
  let match: RegExpExecArray | null;
  while ((match = re.exec(blob))) {
    const normalized = normalizeAktenzeichen(match[1], match[2], match[3]);
    if (!normalized) continue;
    counts.set(normalized, (counts.get(normalized) || 0) + 1);
  }
  if (!counts.size) return null;
  return [...counts.entries()].sort((a, b) => b[1] - a[1])[0][0];
}

export function eligibilityFromAktenzeichen(
  value?: string | null,
): ErmittlungEligibilitySection | null {
  const compact = compactAktenzeichen(value || '');
  if (compact.endsWith('E116')) return 'E116';
  if (compact.endsWith('E15')) return 'E15';
  return null;
}

export function normalizeEligibilitySection(
  value?: string | null,
  aktenzeichen?: string | null,
): ErmittlungEligibilitySection | null {
  const raw = String(value || '').toUpperCase();
  if (/E?\s*116|\b116\b|§\s*116/.test(raw)) return 'E116';
  if (/E?\s*15|\b15\b|§\s*15/.test(raw)) return 'E15';
  return eligibilityFromAktenzeichen(aktenzeichen);
}

export function eligibilitySectionLabel(section?: string | null): string {
  if (section === 'E116') return 'German Citizenship § 116';
  if (section === 'E15') return 'German Citizenship § 15';
  return '';
}
