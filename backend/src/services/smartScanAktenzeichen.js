/**
 * German BVA Ermittlungsschreiben file numbers look like TSIITF-202406140192-E15.
 * Letters, then digits, then E15 or E116 — the suffix is the StAG section.
 */
const AKTE_RE =
  /(?<![A-Z0-9])([A-ZÄÖÜ]{3,})\s*[-–_]?\s*(\d{8,})\s*[-–_]?\s*E\s*[-–_]?\s*(15|116)(?![A-Z0-9])/gi;

function compactAktenzeichen(value) {
  return String(value || '')
    .toUpperCase()
    .replace(/[^A-ZÄÖÜ0-9]/g, '');
}

function normalizeAktenzeichen(prefix, digits, section) {
  const letters = String(prefix || '')
    .toUpperCase()
    .replace(/[^A-ZÄÖÜ]/g, '');
  const nums = String(digits || '').replace(/\D/g, '');
  const sec = String(section || '').replace(/\D/g, '');
  if (letters.length < 3 || nums.length < 8 || (sec !== '15' && sec !== '116')) return null;
  return `${letters}-${nums}-E${sec}`;
}

function extractAktenzeichen(...texts) {
  const blob = texts.filter(Boolean).join('\n');
  if (!blob.trim()) return null;
  const counts = new Map();
  const re = new RegExp(AKTE_RE.source, 'gi');
  let match;
  while ((match = re.exec(blob))) {
    const normalized = normalizeAktenzeichen(match[1], match[2], match[3]);
    if (!normalized) continue;
    counts.set(normalized, (counts.get(normalized) || 0) + 1);
  }
  if (!counts.size) return null;
  return [...counts.entries()].sort((a, b) => b[1] - a[1])[0][0];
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

function looksLikeErmittlungsschreiben(...texts) {
  const blob = texts.filter(Boolean).join('\n');
  if (/ermittlungsschreiben/i.test(blob)) return true;
  if (/bundesverwaltungsamt|bva\.bund\.de/i.test(blob) && extractAktenzeichen(blob)) return true;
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
  const push = (name, status) => {
    const n = String(name || '')
      .replace(/\s+/g, ' ')
      .trim();
    if (n.length < 2) return;
    const key = n.toLowerCase();
    const nextStatus = String(status || '')
      .replace(/\s+/g, ' ')
      .trim();
    if (seen.has(key)) {
      const existing = rows.find((row) => row.name.toLowerCase() === key);
      if (existing && !existing.status && nextStatus) existing.status = nextStatus;
      return;
    }
    seen.add(key);
    rows.push({ name: n, status: nextStatus });
  };
  if (Array.isArray(value)) {
    for (const item of value) {
      if (typeof item === 'string') push(item, '');
      else if (item && typeof item === 'object') {
        push(
          item.name || item.applicantName || item.fullName,
          item.status || item.role || item.applicationStatus || item.note,
        );
      }
    }
  } else if (value && typeof value === 'object') {
    for (const [name, status] of Object.entries(value)) {
      if (typeof status === 'string') push(name, status);
      else if (status && typeof status === 'object') {
        push(status.name || name, status.status || status.role);
      }
    }
  }
  for (const name of parsePersonNames(fallbackNames)) {
    if (!seen.has(name.toLowerCase())) push(name, '');
  }
  return rows;
}

function formatApplicantStatusSummary(statuses, names) {
  const rows = parseApplicantStatuses(statuses, names);
  if (!rows.length) return '';
  return [
    'Applicants:',
    ...rows.map((row) => (row.status ? `- ${row.name} — ${row.status}` : `- ${row.name}`)),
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
  const isErmittlung =
    looksLikeErmittlungsschreiben(
      item.documentType,
      item.title,
      item.summary,
      item.suggestedFilename,
      referenceNumber,
    ) || Boolean(referenceNumber);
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
  parsePersonNames,
  firstApplicantName,
  parseApplicantStatuses,
  formatApplicantStatusSummary,
  withAktenzeichenSummary,
  enrichAktenzeichen,
};
