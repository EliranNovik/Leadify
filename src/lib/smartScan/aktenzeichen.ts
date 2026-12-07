/**
 * German BVA Ermittlungsschreiben file numbers.
 *
 * Classic: TSIITF-202406140192-E15
 * Spaced (BVA letterhead): TSI19 - 2025 0724 0145-E15
 * Art. 116 letterhead: TSII2 - 2024 0607 0163-A
 *
 * Prefix is always TSI… — generated names like
 * GUYROSENERMITTLUNGSSCHREIBEN-20260817-P are not file numbers.
 */
const AKTE_RE =
  /(?<![A-Z0-9])(TSI[A-ZÄÖÜ]{0,6}[0-9]{0,4})\s*[-–_]?\s*((?:19|20)(?:[\s-]*\d){6,})\s*[-–_]?\s*(?:E\s*[-–_]?\s*(15|116)|([A-ZÄÖÜ]))(?![A-Z0-9])/gi;

const AKTE_COMPACT_RE =
  /(TSI[A-ZÄÖÜ]{0,6}[0-9]{0,4})((?:19|20)\d{6,12})(?:E(15|116)|([A-ZÄÖÜ]))/g;

const BVA_PREFIX_RE = /^TSI[A-ZÄÖÜ]{0,6}[0-9]{0,4}$/;

const GERMAN_APPLICATION_FORM_PATTERNS = [
  /antragsformular/i,
  /\beinwilligungserkl[äa]rung\b/i,
  /durchf[üu]hrung\s+von\s+staatsangeh[öo]rigkeitsverfahren/i,
  /e-?mail[- ]kommunikation\s+mit\s+dem\s+(bundesverwaltungsamt|\bbva\b)/i,
  /\bantrag\b[\s\S]{0,80}(einb[üu]rgerung|staatsangeh[öo]rigkeit)/i,
  /(einb[üu]rgerungsantrag|einb[üu]rgerungsbegehren)/i,
  /fragebogen[\s\S]{0,80}staatsangeh[öo]rigkeit/i,
  /an\s+das\s+bundesverwaltungsamt[\s\S]{0,500}(einwilligung|antragsformular|\bantrag\b|formular|dsgvo)/i,
];

const AUSTRIAN_APPLICATION_FORM_PATTERNS = [
  /\bantrag\b[\s\S]{0,80}staatsb[üu]rgerschaft/i,
  /(anzeige|stbg)[\s\S]{0,40}\b58c\b|\b58c\b[\s\S]{0,60}(anzeige|stbg|staatsb[üu]rgerschaft)/i,
];

const ENGLISH_APPLICATION_FORM_PATTERNS = [
  /application\s+(form\s+)?for[\s\S]{0,60}(citizenship|naturalisation|naturalization|nationality)/i,
  /(citizenship|naturalisation|naturalization|nationality)\s+application(\s+form)?/i,
];

export type ErmittlungEligibilitySection = 'E15' | 'E116';

export function compactAktenzeichen(value: string): string {
  return String(value || '')
    .toUpperCase()
    .replace(/[^A-ZÄÖÜ0-9]/g, '');
}

function collapseDigitSpaces(value: string): string {
  return String(value || '').replace(/(\d)[\s-]+(?=\d)/g, '$1');
}

function ocrFixPrefix(head: string): string {
  // Vision often reads the 1 in TSI19 as I → TSII9. Do not rewrite TSII2.
  return String(head || '').replace(/I9$/, '19');
}

function suffixFromMatch(section: string | undefined, letter: string | undefined): string {
  return String(section || letter || '');
}

export function normalizeAktenzeichen(prefix: string, digits: string, section: string): string | null {
  const head = ocrFixPrefix(
    String(prefix || '')
      .toUpperCase()
      .replace(/[^A-ZÄÖÜ0-9]/g, ''),
  );
  const nums = String(digits || '').replace(/\D/g, '');
  if (!BVA_PREFIX_RE.test(head) || nums.length < 8) return null;
  const rawSec = String(section || '')
    .toUpperCase()
    .replace(/[^A-ZÄÖÜ0-9]/g, '');
  if (rawSec === '15' || rawSec === 'E15') return `${head}-${nums}-E15`;
  if (rawSec === '116' || rawSec === 'E116') return `${head}-${nums}-E116`;
  if (/^[A-ZÄÖÜ]$/.test(rawSec)) return `${head}-${nums}-${rawSec}`;
  return null;
}

function collectSpaced(blob: string, counts: Map<string, number>) {
  if (!blob) return;
  const spaced = new RegExp(AKTE_RE.source, 'gi');
  let match: RegExpExecArray | null;
  while ((match = spaced.exec(blob))) {
    const normalized = normalizeAktenzeichen(match[1], match[2], suffixFromMatch(match[3], match[4]));
    if (!normalized) continue;
    counts.set(normalized, (counts.get(normalized) || 0) + 1);
  }
}

function collectCompact(blob: string, counts: Map<string, number>) {
  if (!blob) return;
  const compact = compactAktenzeichen(blob);
  const compactRe = new RegExp(AKTE_COMPACT_RE.source, 'g');
  let match: RegExpExecArray | null;
  while ((match = compactRe.exec(compact))) {
    const normalized = normalizeAktenzeichen(match[1], match[2], suffixFromMatch(match[3], match[4]));
    if (!normalized) continue;
    counts.set(normalized, (counts.get(normalized) || 0) + 1);
  }
}

function winningAkte(counts: Map<string, number>): string | null {
  if (!counts.size) return null;
  return [...counts.entries()].sort((a, b) => b[1] - a[1])[0][0];
}

export function extractAktenzeichen(...texts: Array<string | null | undefined>): string | null {
  const parts = texts.map((text) => String(text || '')).filter((text) => text.trim());
  const blob = parts.join('\n');
  if (!blob.trim()) return null;
  const counts = new Map<string, number>();
  collectSpaced(blob, counts);
  collectSpaced(collapseDigitSpaces(blob), counts);
  const spacedHit = winningAkte(counts);
  if (spacedHit) return spacedHit;
  for (const part of parts) {
    collectCompact(part, counts);
    collectCompact(collapseDigitSpaces(part), counts);
  }
  return winningAkte(counts);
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

function somePattern(patterns: RegExp[], blob: string): boolean {
  return patterns.some((pattern) => pattern.test(blob));
}

export function looksLikeGermanCitizenshipApplication(
  ...texts: Array<string | null | undefined>
): boolean {
  const blob = texts.filter(Boolean).join('\n');
  if (!blob.trim()) return false;
  return somePattern(GERMAN_APPLICATION_FORM_PATTERNS, blob);
}

export function looksLikeCitizenshipApplication(
  ...texts: Array<string | null | undefined>
): boolean {
  const blob = texts.filter(Boolean).join('\n');
  if (!blob.trim()) return false;
  return (
    looksLikeGermanCitizenshipApplication(blob) ||
    somePattern(AUSTRIAN_APPLICATION_FORM_PATTERNS, blob) ||
    somePattern(ENGLISH_APPLICATION_FORM_PATTERNS, blob)
  );
}

export function looksLikeErmittlungsschreiben(
  ...texts: Array<string | null | undefined>
): boolean {
  const blob = texts.filter(Boolean).join('\n');
  const hasAkte = Boolean(extractAktenzeichen(blob));
  if (looksLikeGermanCitizenshipApplication(blob) && !hasAkte) return false;
  if (/\bermittlungsschreiben\b/i.test(blob)) return true;
  if (/bundesverwaltungsamt|bva\.bund\.de/i.test(blob) && hasAkte) return true;
  if (
    /bundesverwaltungsamt|bva\.bund\.de/i.test(blob) &&
    /\b(ihr zeichen|mein zeichen|aktenzeichen)\b/i.test(blob) &&
    /\bhier\s*:/i.test(blob)
  ) {
    return true;
  }
  return false;
}
