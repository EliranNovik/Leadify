/**
 * German BVA Ermittlungsschreiben file numbers.
 * Classic: TSIITF-202406140192-E15
 * Spaced letterhead: TSI19 - 2025 0724 0145-E15
 * Art. 116 letterhead: TSII2 - 2024 0607 0163-A
 *
 * Prefix is always TSI… — do not treat generated names like
 * GUYROSENERMITTLUNGSSCHREIBEN-20260817-P as an Aktenzeichen.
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

function compactAktenzeichen(value) {
  return String(value || '')
    .toUpperCase()
    .replace(/[^A-ZÄÖÜ0-9]/g, '');
}

function collapseDigitSpaces(value) {
  return String(value || '').replace(/(\d)[\s-]+(?=\d)/g, '$1');
}

function ocrFixPrefix(head) {
  // Vision often reads the 1 in TSI19 as I → TSII9. Do not rewrite TSII2.
  return String(head || '').replace(/I9$/, '19');
}

function suffixFromMatch(section, letter) {
  return String(section || letter || '');
}

function normalizeAktenzeichen(prefix, digits, section) {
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

function collectSpaced(blob, counts) {
  if (!blob) return;
  const spaced = new RegExp(AKTE_RE.source, 'gi');
  let match;
  while ((match = spaced.exec(blob))) {
    const normalized = normalizeAktenzeichen(match[1], match[2], suffixFromMatch(match[3], match[4]));
    if (!normalized) continue;
    counts.set(normalized, (counts.get(normalized) || 0) + 1);
  }
}

function collectCompact(blob, counts) {
  if (!blob) return;
  const compact = compactAktenzeichen(blob);
  const compactRe = new RegExp(AKTE_COMPACT_RE.source, 'g');
  let match;
  while ((match = compactRe.exec(compact))) {
    const normalized = normalizeAktenzeichen(match[1], match[2], suffixFromMatch(match[3], match[4]));
    if (!normalized) continue;
    counts.set(normalized, (counts.get(normalized) || 0) + 1);
  }
}

function winningAkte(counts) {
  if (!counts.size) return null;
  return [...counts.entries()].sort((a, b) => b[1] - a[1])[0][0];
}

function extractAktenzeichen(...texts) {
  const parts = texts.map((text) => String(text || '')).filter((text) => text.trim());
  const blob = parts.join('\n');
  if (!blob.trim()) return null;
  const counts = new Map();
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

function eligibilityFromAktenzeichen(value) {
  const compact = compactAktenzeichen(value || '');
  if (compact.endsWith('E116')) return 'E116';
  if (compact.endsWith('E15')) return 'E15';
  return null;
}

function normalizeEligibilitySection(value, aktenzeichen) {
  const raw = String(value || '').toUpperCase();
  if (/E?\s*116|\b116\b|§\s*116/.test(raw)) return 'E116';
  if (/E?\s*15|\b15\b|§\s*15/.test(raw)) return 'E15';
  return eligibilityFromAktenzeichen(aktenzeichen);
}

function eligibilitySectionLabel(section) {
  if (section === 'E116') return 'German Citizenship § 116';
  if (section === 'E15') return 'German Citizenship § 15';
  return '';
}

function somePattern(patterns, blob) {
  return patterns.some((pattern) => pattern.test(blob));
}

function looksLikeGermanCitizenshipApplication(...texts) {
  const blob = texts.filter(Boolean).join('\n');
  if (!String(blob).trim()) return false;
  return somePattern(GERMAN_APPLICATION_FORM_PATTERNS, blob);
}

function looksLikeCitizenshipApplication(...texts) {
  const blob = texts.filter(Boolean).join('\n');
  if (!String(blob).trim()) return false;
  return (
    looksLikeGermanCitizenshipApplication(blob) ||
    somePattern(AUSTRIAN_APPLICATION_FORM_PATTERNS, blob) ||
    somePattern(ENGLISH_APPLICATION_FORM_PATTERNS, blob)
  );
}

function looksLikeErmittlungsschreiben(...texts) {
  const blob = texts.filter(Boolean).join('\n');
  const hasAkte = Boolean(extractAktenzeichen(blob));
  // Forms the applicant sends TO the BVA (Einwilligungserklärung, Antragsformular, …)
  // mention Bundesverwaltungsamt and Staatsangehörigkeit but are not letters FROM the BVA.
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

function parsePersonNames(value) {
  const parts = [];
  const push = (raw) => {
    const text = String(raw || '')
      .replace(/\s+/g, ' ')
      .trim();
    if (text.length >= 2) parts.push(text);
  };
  if (Array.isArray(value)) value.forEach(push);
  else if (typeof value === 'string' && value.trim()) {
    String(value)
      .split(/\n|;|(?:\s*,\s*)|(?:\s+und\s+)|(?:\s+and\s+)|(?:\s+&\s+)/i)
      .forEach(push);
  }
  const seen = new Set();
  const unique = [];
  for (const name of parts) {
    const key = name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(name);
  }
  return unique;
}

function firstApplicantName(names) {
  return parsePersonNames(names)[0] || null;
}

function parseApplicantStatuses(value, fallbackNames) {
  const rows = [];
  const seen = new Set();
  const push = (name, status, referenceNumber) => {
    const n = String(name || '')
      .replace(/\s+/g, ' ')
      .trim();
    if (n.length < 2) return;
    const key = n.toLowerCase();
    const nextStatus = String(status || '')
      .replace(/\s+/g, ' ')
      .trim();
    const nextRef = extractAktenzeichen(referenceNumber) || null;
    if (seen.has(key)) {
      const existing = rows.find((row) => row.name.toLowerCase() === key);
      if (existing && !existing.status && nextStatus) existing.status = nextStatus;
      if (existing && !existing.referenceNumber && nextRef) existing.referenceNumber = nextRef;
      return;
    }
    seen.add(key);
    const row = { name: n, status: nextStatus };
    if (nextRef) row.referenceNumber = nextRef;
    rows.push(row);
  };
  if (Array.isArray(value)) {
    for (const item of value) {
      if (typeof item === 'string') push(item, '');
      else if (item && typeof item === 'object') {
        push(
          item.name || item.applicantName || item.fullName,
          item.status || item.role || item.applicationStatus || item.note,
          item.referenceNumber || item.aktenzeichen || item.reference || item.ref,
        );
      }
    }
  } else if (value && typeof value === 'object') {
    for (const [name, status] of Object.entries(value)) {
      if (typeof status === 'string') push(name, status);
      else if (status && typeof status === 'object') {
        push(
          status.name || name,
          status.status || status.role,
          status.referenceNumber || status.aktenzeichen,
        );
      }
    }
  }
  for (const name of parsePersonNames(fallbackNames)) {
    if (!seen.has(name.toLowerCase())) push(name, '');
  }
  return rows;
}

/**
 * Per-person file numbers only when at least two different Aktenzeichen exist.
 * A single shared number must not be copied onto every applicant row.
 */
function distinctApplicantReferences(statuses) {
  const rows = [];
  for (const status of Array.isArray(statuses) ? statuses : []) {
    const name = String(status?.name || '').replace(/\s+/g, ' ').trim();
    const referenceNumber = extractAktenzeichen(
      status?.referenceNumber,
      status?.aktenzeichen,
      status?.reference,
    );
    if (!name || !referenceNumber) continue;
    rows.push({ name, referenceNumber });
  }
  const unique = new Set(rows.map((row) => compactAktenzeichen(row.referenceNumber)));
  if (unique.size < 2) return [];
  return rows;
}

function formatApplicantStatusSummary(statuses, names) {
  const rows = parseApplicantStatuses(statuses, names);
  if (!rows.length) return '';
  return [
    'Applicants:',
    ...rows.map((row) => {
      const bits = [row.name];
      if (row.referenceNumber) bits.push(row.referenceNumber);
      if (row.status) bits.push(row.status);
      return `- ${bits.join(' — ')}`;
    }),
  ].join('\n');
}

function looksLikeAddresseeSummary(summary) {
  const text = String(summary || '').trim();
  if (!text) return false;
  if (/\b(applicant|hier:|antragsteller|aktenzeichen)\b/i.test(text)) return false;
  return /bundesverwaltungsamt|law office|kanzlei|rechtsanwalt|rechtsanwältin|law firm/i.test(text);
}

function withAktenzeichenSummary(
  summary,
  referenceNumber,
  eligibilitySection,
  applicantNames,
  applicantStatuses,
) {
  const current = looksLikeAddresseeSummary(summary) ? '' : String(summary || '').trim();
  const lines = [];
  if (referenceNumber && !/aktenzeichen/i.test(current)) {
    lines.push(`Aktenzeichen: ${referenceNumber}`);
  }
  const applicantBlock = formatApplicantStatusSummary(applicantStatuses, applicantNames);
  if (applicantBlock && !/\bapplicants?\b|hier:/i.test(current)) {
    lines.push(applicantBlock);
  }
  const label = eligibilitySectionLabel(eligibilitySection);
  if (label && !/E15|E116|§\s*15|§\s*116/.test(current)) {
    lines.push(`Eligibility: ${label} (${eligibilitySection})`);
  }
  if (!lines.length) return current;
  return [lines.join('\n'), current].filter(Boolean).join('\n\n');
}

function enrichAktenzeichen(doc, extraTexts = []) {
  const item = doc && typeof doc === 'object' ? doc : {};
  const texts = [
    item.referenceNumber,
    item.aktenzeichen,
    item.title,
    item.summary,
    item.suggestedFilename,
    item.detectedPersonName,
    ...extraTexts,
  ];
  const referenceNumber =
    extractAktenzeichen(...texts) || extractAktenzeichen(item.referenceNumber, item.aktenzeichen);
  const eligibilitySection = normalizeEligibilitySection(
    item.eligibilitySection || item.legalSection || item.eligibility,
    referenceNumber,
  );
  const applicantNames = parsePersonNames(item.applicantNames);
  const applicantStatuses = parseApplicantStatuses(item.applicantStatuses, applicantNames);
  const isApplication = looksLikeCitizenshipApplication(
    item.documentType,
    item.title,
    item.summary,
    item.suggestedFilename,
  );
  const isErmittlung =
    (!isApplication || Boolean(referenceNumber)) &&
    (looksLikeErmittlungsschreiben(
      item.documentType,
      item.title,
      item.summary,
      item.suggestedFilename,
      referenceNumber,
    ) ||
      Boolean(referenceNumber));
  return {
    ...item,
    detectedPersonName: isErmittlung
      ? firstApplicantName(applicantNames.length ? applicantNames : item.detectedPersonName)
      : item.detectedPersonName,
    referenceNumber: referenceNumber || null,
    eligibilitySection: eligibilitySection || null,
    applicantNames: applicantNames.length ? applicantNames : null,
    applicantStatuses: applicantStatuses.length ? applicantStatuses : null,
    summary: withAktenzeichenSummary(
      item.summary,
      referenceNumber,
      eligibilitySection,
      applicantNames,
      applicantStatuses,
    ),
  };
}

module.exports = {
  compactAktenzeichen,
  extractAktenzeichen,
  eligibilityFromAktenzeichen,
  normalizeEligibilitySection,
  eligibilitySectionLabel,
  looksLikeErmittlungsschreiben,
  looksLikeGermanCitizenshipApplication,
  looksLikeCitizenshipApplication,
  parsePersonNames,
  firstApplicantName,
  parseApplicantStatuses,
  distinctApplicantReferences,
  formatApplicantStatusSummary,
  withAktenzeichenSummary,
  enrichAktenzeichen,
};
