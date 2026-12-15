let PDFDocument = null;
try {
  ({ PDFDocument } = require('pdf-lib'));
} catch {
  PDFDocument = null;
}
const supabase = require('../config/supabase');
const {
  enrichAktenzeichen,
  extractAktenzeichen,
  looksLikeErmittlungsschreiben,
  looksLikeGermanCitizenshipApplication,
  looksLikeCitizenshipApplication,
  parsePersonNames,
  parseApplicantStatuses,
  distinctApplicantReferences,
} = require('./smartScanAktenzeichen');
const { tryParseJsonObject } = require('./smartScanModelJson');

const TABLE = 'smart_scan_documents';
const BUCKET = process.env.EMAIL_ATTACHMENTS_BUCKET || 'email-attachments';
const RESPONSES_URL = 'https://api.openai.com/v1/responses';
const CHAT_URL = 'https://api.openai.com/v1/chat/completions';
const FILES_URL = 'https://api.openai.com/v1/files';

const ALLOWED_TYPES = [
  'Passport',
  'Passport Copy',
  'ID Card Copy',
  'Birth Certificate',
  'Marriage Certificate',
  'Death Certificate',
  'Divorce Certificate',
  'Population Registry Extract',
  'Apostille',
  'Police Certificate',
  'Proof of Address',
  'Power of Attorney',
  'Contract',
  'Translation',
  'Naturalization Certificate',
  'Military Records',
  'Dissolution Hearing Summons',
  'Application',
  'Ermittlungsschreiben',
  'Other',
  'Unknown',
];

function isApplicationFormText(raw) {
  return looksLikeCitizenshipApplication(raw);
}

function getOpenAiKey() {
  return (process.env.OPENAI_API_KEY || process.env.OPENAI_KEY || '').trim();
}

function resolveModel() {
  const dedicated = (process.env.SMART_SCAN_OPENAI_MODEL || process.env.OPENAI_VISION_MODEL || '').trim();
  if (dedicated) return dedicated;
  return 'gpt-6-luna';
}

function isReasoningModel(model) {
  return /^gpt-(5\.6|6)([\.-]|$)/i.test(String(model || ''));
}

function chatPayload(model, body) {
  const next = { ...body, model };
  if (!isReasoningModel(model)) return next;
  delete next.temperature;
  if (!next.reasoning_effort) next.reasoning_effort = 'low';
  return next;
}

function responsesPayload(model, body) {
  const next = { ...body, model };
  if (isReasoningModel(model) && !next.reasoning) next.reasoning = { effort: 'low' };
  return next;
}

function nowIso() {
  return new Date().toISOString();
}

function asActivity(value) {
  return Array.isArray(value) ? value.filter((entry) => entry && typeof entry === 'object') : [];
}

function pushActivity(existing, label) {
  return [...asActivity(existing), { at: nowIso(), label }];
}

function inferMime(fileName, fallback) {
  const given = String(fallback || '').toLowerCase().trim();
  if (given && given !== 'application/octet-stream') return given;
  const ext = fileName.split('.').pop()?.toLowerCase() || '';
  if (ext === 'pdf') return 'application/pdf';
  if (ext === 'png') return 'image/png';
  if (ext === 'jpg' || ext === 'jpeg') return 'image/jpeg';
  if (ext === 'gif') return 'image/gif';
  if (ext === 'webp') return 'image/webp';
  if (ext === 'tif' || ext === 'tiff') return 'image/tiff';
  if (ext === 'heic') return 'image/heic';
  return given || 'application/octet-stream';
}

function isImageMime(mime) {
  return mime.startsWith('image/');
}

function isPdfMime(mime, fileName) {
  return mime.includes('pdf') || /\.pdf$/i.test(fileName);
}

function safeFileName(name, fallback = 'Document.pdf') {
  const raw = String(name || '').trim();
  const extMatch = raw.match(/(\.[A-Za-z0-9]{2,8})$/);
  const ext = extMatch ? extMatch[1].toLowerCase() : '.pdf';
  const stem = (extMatch ? raw.slice(0, -extMatch[1].length) : raw)
    .replace(/[^\w.\-() ]+/g, '_')
    .replace(/\s+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 80);
  // Hebrew/Cyrillic names sanitize to empty, which previously left ".pdf"
  // and OpenAI then rejected the upload as an unknown context-stuffing type.
  const base = stem || 'scan';
  const allowedExt = /\.(pdf|png|jpe?g|gif|webp|tif{1,2}|heic)$/i.test(ext) ? ext : '.pdf';
  if (/^\.pdf$/i.test(base)) return fallback;
  return /\.[A-Za-z0-9]{2,8}$/.test(base) ? base : `${base}${allowedExt}`;
}

function matchHebrewDocumentType(raw) {
  const text = String(raw || '');
  if (/תמצית\s*רישום|מרשם\s*האוכלוסין/.test(text)) return 'Population Registry Extract';
  if (/תעודת\s*זהות/.test(text)) return 'ID Card Copy';
  if (/תעודת\s*לידה/.test(text)) return 'Birth Certificate';
  if (/תעודת\s*נישואין/.test(text)) return 'Marriage Certificate';
  if (/תעודת\s*פטירה/.test(text)) return 'Death Certificate';
  if (/תעודת\s*גירושין/.test(text)) return 'Divorce Certificate';
  if (/ייפוי\s*כוח/.test(text)) return 'Power of Attorney';
  if (/דרכון/.test(text)) return 'Passport';
  if (/זימון\s*לדיון|בקשת\s*פירוק|פירוק\s*העמותה|רשות\s*התאגידים/.test(text)) {
    return 'Dissolution Hearing Summons';
  }
  return null;
}

function matchApplicationDocumentType(raw) {
  return isApplicationFormText(raw) ? 'Application' : null;
}

function matchErmittlungsschreibenDocumentType(raw) {
  return looksLikeErmittlungsschreiben(raw) ? 'Ermittlungsschreiben' : null;
}

function normalizeType(value) {
  const raw = String(value || '').trim();
  if (!raw) return 'Unknown';
  if (looksLikeGermanCitizenshipApplication(raw) && !extractAktenzeichen(raw)) return 'Application';
  const ermittlung = matchErmittlungsschreibenDocumentType(raw);
  if (ermittlung) return ermittlung;
  const application = matchApplicationDocumentType(raw);
  if (application) return application;
  const hebrew = matchHebrewDocumentType(raw);
  if (hebrew) return hebrew;
  const exact = ALLOWED_TYPES.find((type) => type.toLowerCase() === raw.toLowerCase());
  if (exact) return exact;
  const compact = raw.toLowerCase().replace(/[^a-z]/g, '');
  const aliases = {
    passport: 'Passport',
    passportcopy: 'Passport Copy',
    id: 'ID Card Copy',
    idcard: 'ID Card Copy',
    identitycard: 'ID Card Copy',
    teudatzehut: 'ID Card Copy',
    birthcertificate: 'Birth Certificate',
    marriagecertificate: 'Marriage Certificate',
    deathcertificate: 'Death Certificate',
    divorcecertificate: 'Divorce Certificate',
    populationregistryextract: 'Population Registry Extract',
    populationregistry: 'Population Registry Extract',
    civilregistryextract: 'Population Registry Extract',
    registryextract: 'Population Registry Extract',
    extractofregistration: 'Population Registry Extract',
    tamzitrishum: 'Population Registry Extract',
    tamtzitrishum: 'Population Registry Extract',
    tatzritrishum: 'Population Registry Extract',
    apostille: 'Apostille',
    police: 'Police Certificate',
    policecertificate: 'Police Certificate',
    proofofaddress: 'Proof of Address',
    utilitybill: 'Proof of Address',
    poa: 'Power of Attorney',
    powerofattorney: 'Power of Attorney',
    contract: 'Contract',
    agreement: 'Contract',
    translation: 'Translation',
    naturalization: 'Naturalization Certificate',
    military: 'Military Records',
    application: 'Application',
    applicationform: 'Application',
    citizenshipapplication: 'Application',
    naturalizationapplication: 'Application',
    naturalisationapplication: 'Application',
    antrag: 'Application',
    antragsformular: 'Application',
    einburgerungsantrag: 'Application',
    ermittlungsschreiben: 'Ermittlungsschreiben',
    ermittlung: 'Ermittlungsschreiben',
    dissolutionhearingsummons: 'Dissolution Hearing Summons',
    dissolutionsummons: 'Dissolution Hearing Summons',
    windingupsummons: 'Dissolution Hearing Summons',
    corporationsauthoritysummons: 'Dissolution Hearing Summons',
    other: 'Other',
  };
  return aliases[compact] || 'Other';
}

/**
 * A filled-in application form is easy to read as a plain letter, so the model sometimes returns
 * Other, Unknown, Contract, or even Ermittlungsschreiben for one. When the page is clearly a BVA
 * Einwilligungserklärung / Antragsformular (no Aktenzeichen), Application wins.
 */
function applicationFormOverride(documentType, ...texts) {
  const blob = [documentType, ...texts].filter(Boolean).join('\n');
  if (looksLikeCitizenshipApplication(blob) && !extractAktenzeichen(blob)) return 'Application';
  const current = normalizeType(documentType);
  if (current !== 'Other' && current !== 'Unknown' && current !== 'Contract') return documentType;
  return texts.some(isApplicationFormText) ? 'Application' : documentType;
}

/**
 * BVA Ermittlungsschreiben is a German receipt/investigation letter FROM the authority, not the
 * application form the client sends to BVA. Do not steal Application for Einwilligungserklärung.
 */
function ermittlungsschreibenOverride(documentType, ...texts) {
  const current = normalizeType(documentType);
  if (current === 'Application') return 'Application';
  if (looksLikeGermanCitizenshipApplication(documentType, ...texts) && !extractAktenzeichen(documentType, ...texts)) {
    return 'Application';
  }
  if (current === 'Ermittlungsschreiben') return 'Ermittlungsschreiben';
  if (current !== 'Other' && current !== 'Unknown' && current !== 'Contract') {
    return documentType;
  }
  return looksLikeErmittlungsschreiben(documentType, ...texts) ? 'Ermittlungsschreiben' : documentType;
}

function forceGermanApplicationIfNeeded(doc, extraTexts = []) {
  const texts = [
    ...extraTexts,
    doc?.documentType,
    doc?.title,
    doc?.summary,
    doc?.suggestedFilename,
    doc?.referenceNumber,
  ];
  if (!looksLikeGermanCitizenshipApplication(...texts)) return doc;
  if (
    extractAktenzeichen(...texts) &&
    /\b(ihr zeichen|mein zeichen|hier\s*:)/i.test(texts.filter(Boolean).join('\n'))
  ) {
    return doc;
  }
  const suggested = String(doc.suggestedFilename || '');
  const dirtyName = /ermittlungsschreiben/i.test(suggested);
  return {
    ...doc,
    documentType: 'Application',
    suggestedFilename: dirtyName ? '' : suggested,
    referenceNumber: extractAktenzeichen(doc.referenceNumber) || null,
    detectedCountry: doc.detectedCountry || 'Germany',
  };
}

function packetIsGermanApplication(documents, fileName) {
  const blob = [
    fileName,
    ...documents.flatMap((doc) => [doc.documentType, doc.title, doc.summary, doc.suggestedFilename]),
  ].join('\n');
  return looksLikeGermanCitizenshipApplication(blob) && !extractAktenzeichen(blob);
}

function isoDate(value) {
  const text = String(value || '').trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(text) ? text : null;
}

function clampConfidence(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return 0;
  if (n > 1 && n <= 100) return Math.round(n) / 100;
  return Math.max(0, Math.min(1, n));
}

function extractResponsesOutputText(data) {
  if (typeof data?.output_text === 'string' && data.output_text.trim()) return data.output_text.trim();
  const out = data?.output;
  if (!Array.isArray(out)) return '';
  const texts = [];
  for (const block of out) {
    if (!block || typeof block !== 'object') continue;
    const content = block.content;
    if (!Array.isArray(content)) continue;
    for (const part of content) {
      if (part?.type === 'output_text' && typeof part.text === 'string') texts.push(part.text);
    }
  }
  return texts.join('\n').trim();
}

function parseModelJson(text) {
  const parsed = tryParseJsonObject(text);
  if (!parsed || typeof parsed !== 'object') throw new Error('Model did not return JSON');
  const docs = Array.isArray(parsed.documents) ? parsed.documents : [];
  return {
    documents: docs.map((row) => {
      const item = row && typeof row === 'object' ? row : {};
      const title = String(item.title || item.documentType || 'Document');
      const suggestedFilename = String(item.suggestedFilename || '');
      const summary = String(item.summary || '').trim();
      const documentType = ermittlungsschreibenOverride(
        applicationFormOverride(
          String(item.documentType || 'Unknown'),
          title,
          summary,
          suggestedFilename,
        ),
        title,
        summary,
        suggestedFilename,
        item.referenceNumber,
        item.aktenzeichen,
      );
      const applicantNames = parsePersonNames(item.applicantNames);
      const applicantStatuses = parseApplicantStatuses(item.applicantStatuses, applicantNames);
      const addresseeName = item.addresseeName ? String(item.addresseeName).trim() : null;
      let detectedPersonName = item.detectedPersonName ? String(item.detectedPersonName).trim() : null;
      if (normalizeType(documentType) === 'Ermittlungsschreiben') {
        if (applicantNames.length) {
          detectedPersonName = applicantNames[0];
        } else if (
          detectedPersonName &&
          addresseeName &&
          detectedPersonName.toLowerCase() === addresseeName.toLowerCase()
        ) {
          detectedPersonName = null;
        }
      }
      return forceGermanApplicationIfNeeded(
        enrichAktenzeichen({
          pageStart: Number(item.pageStart) || 1,
          pageEnd: Number(item.pageEnd) || Number(item.pageStart) || 1,
          documentType,
          title,
          suggestedFilename,
          detectedPersonName: detectedPersonName || null,
          detectedCountry: item.detectedCountry ? String(item.detectedCountry) : null,
          documentDate: isoDate(item.documentDate),
          expiryDate: isoDate(item.expiryDate),
          summary,
          confidence: clampConfidence(item.confidence),
          referenceNumber: item.referenceNumber ? String(item.referenceNumber) : null,
          eligibilitySection: item.eligibilitySection ? String(item.eligibilitySection) : null,
          aktenzeichen: item.aktenzeichen ? String(item.aktenzeichen) : null,
          applicantNames,
          applicantStatuses,
          addresseeName,
        }),
      );
    }),
    splitUncertain: parsed.splitUncertain === true,
    notes: String(parsed.notes || '').trim(),
  };
}

function documentNeedsPerApplicantAktenzeichen(doc) {
  if (!doc) return false;
  const isErm =
    normalizeType(doc.documentType) === 'Ermittlungsschreiben' ||
    looksLikeErmittlungsschreiben(doc.documentType, doc.title, doc.summary, doc.suggestedFilename);
  if (!isErm) return false;
  const names = parsePersonNames(doc.applicantNames);
  if (names.length < 2) return false;
  return distinctApplicantReferences(doc.applicantStatuses).length === 0;
}

function perApplicantAktenzeichenFollowUpPrompt(names) {
  const listed = (names || []).filter(Boolean).join('; ');
  return [
    'This German BVA Ermittlungsschreiben lists more than one applicant under hier:.',
    listed ? `Applicants already found: ${listed}. Use those same names.` : '',
    'If EACH applicant has a DIFFERENT printed Aktenzeichen / Ihr Zeichen, return JSON:',
    '{"applicantStatuses":[{"name":"Last, First","referenceNumber":"TSI19 - 2025 0724 0145-E15"}]}',
    'Only include people whose number is different from the others. Ignore handwriting.',
    'If the letter has ONE file number for everyone, return {"applicantStatuses":[]}.',
    'JSON only.',
  ]
    .filter(Boolean)
    .join('\n');
}

function applicantNamesFromParsed(parsed) {
  const names = [];
  for (const doc of parsed?.documents || []) {
    names.push(...parsePersonNames(doc.applicantNames));
  }
  return [...new Set(names)];
}

function applyPerApplicantAktenzeichen(parsed, statuses) {
  const incoming = parseApplicantStatuses(statuses, []);
  const distinct = distinctApplicantReferences(incoming);
  if (!distinct.length || !parsed?.documents?.length) return parsed;
  return {
    ...parsed,
    documents: parsed.documents.map((doc) => {
      const isErm =
        normalizeType(doc.documentType) === 'Ermittlungsschreiben' ||
        looksLikeErmittlungsschreiben(doc.documentType, doc.title, doc.summary, doc.suggestedFilename);
      if (!isErm) return doc;
      return enrichAktenzeichen({
        ...doc,
        applicantStatuses: parseApplicantStatuses(
          [...(doc.applicantStatuses || []), ...incoming],
          doc.applicantNames,
        ),
      });
    }),
  };
}

function documentNeedsAktenzeichen(doc) {
  if (!doc) return false;
  const isErm =
    normalizeType(doc.documentType) === 'Ermittlungsschreiben' ||
    looksLikeErmittlungsschreiben(doc.documentType, doc.title, doc.summary, doc.suggestedFilename);
  if (!isErm) return false;
  return !extractAktenzeichen(doc.referenceNumber, doc.aktenzeichen, doc.summary, doc.title, doc.suggestedFilename);
}

function applyAktenzeichenHint(parsed, ...texts) {
  const found = extractAktenzeichen(
    ...texts,
    parsed?.notes,
    ...((parsed?.documents || []).flatMap((doc) => [
      doc?.referenceNumber,
      doc?.aktenzeichen,
      doc?.summary,
      doc?.title,
    ])),
  );
  if (!found || !parsed?.documents?.length) return parsed;
  return {
    ...parsed,
    documents: parsed.documents.map((doc) =>
      documentNeedsAktenzeichen(doc) ? enrichAktenzeichen({ ...doc, referenceNumber: found }) : doc,
    ),
  };
}

function aktenzeichenFollowUpPrompt() {
  return [
    'This scan is a German Bundesverwaltungsamt Ermittlungsschreiben.',
    'Read the printed letterhead. Copy the file number from "Ihr Zeichen, Ihre Nachricht vom" and/or "Mein Zeichen" / "Aktenzeichen".',
    'That printed number is the Aktenzeichen even when it is under Ihr Zeichen.',
    'Examples: TSI19 - 2025 0724 0145-E15, TSIITF-202406140192-E15, TSII2 - 2024 0607 0163-A. Spaces are allowed.',
    'Ignore handwritten notes. Return JSON only: {"referenceNumber":"TSI19 - 2025 0724 0145-E15"}',
    'If you cannot find it, {"referenceNumber":null}',
  ].join('\n');
}

function referenceFromFollowUpText(text) {
  const trimmed = String(text || '').trim();
  let raw = trimmed;
  try {
    const start = trimmed.indexOf('{');
    const end = trimmed.lastIndexOf('}');
    if (start >= 0 && end > start) {
      const parsed = JSON.parse(trimmed.slice(start, end + 1));
      raw = [parsed?.referenceNumber, parsed?.aktenzeichen, trimmed].filter(Boolean).join('\n');
    }
  } catch {
    raw = trimmed;
  }
  return extractAktenzeichen(raw);
}

function buildFilename(doc) {
  if (doc.suggestedFilename) return safeFileName(doc.suggestedFilename);
  const person = (doc.detectedPersonName || 'Unknown').trim().replace(/\s+/g, '_');
  const type = normalizeType(doc.documentType).replace(/\s+/g, '_');
  const date = doc.documentDate || 'undated';
  return safeFileName(`${person}_${type}_${date}.pdf`);
}

function normalizeRanges(docs, pageCount) {
  if (!docs.length) {
    return [{
      pageStart: 1,
      pageEnd: pageCount,
      documentType: 'Unknown',
      title: 'Scanned document',
      suggestedFilename: '',
      detectedPersonName: null,
      detectedCountry: null,
      documentDate: null,
      expiryDate: null,
      summary: '',
      confidence: 0,
      referenceNumber: null,
      eligibilitySection: null,
    }];
  }
  return docs
    .map((doc) => {
      const start = Math.min(pageCount, Math.max(1, Math.round(doc.pageStart) || 1));
      const end = Math.min(pageCount, Math.max(start, Math.round(doc.pageEnd) || start));
      return { ...doc, pageStart: start, pageEnd: end };
    })
    .sort((a, b) => a.pageStart - b.pageStart || a.pageEnd - b.pageEnd);
}

const CLASSIFY_PREVIEW_PAGES = 6;

function classifyPrompt(fileName, pageCount, previewPages = pageCount) {
  const previewNote =
    pageCount > previewPages
      ? `You are seeing only the first ${previewPages} of ${pageCount} pages. Classify the WHOLE scan from those pages. If it is one application packet, return a SINGLE document with pageStart 1 and pageEnd ${pageCount}. Do not emit one JSON object per page.`
      : '';
  return [
    'You classify citizenship and immigration scans for a law-office CRM.',
    'The attached file is a scanner output. It may contain ONE legal document or SEVERAL stacked in the same scan.',
    `Original filename: "${fileName}". ${pageCount > 0 ? `Page count: ${pageCount}.` : 'Count the pages from the attached file.'} Pages are 1-indexed.`,
    previewNote,
    'Split only when a new document clearly starts (new certificate, passport, ID, contract, apostille, translation).',
    'Do not split a German BVA application packet (Einwilligungserklärung, Antragsformular, Fragebogen, and annexes) — that is ONE Application.',
    'Do not split pages that belong to the same document (passport data page + visa page, multi-page certificate).',
    'Skip blank separator pages. Cover every non-blank page without overlapping ranges.',
    `documentType MUST be one of: ${ALLOWED_TYPES.join(', ')}.`,
    'Read Hebrew, Arabic, and English titles. Common Israeli documents:',
    'תמצית רישום / תמצית רישום ממרשם האוכלוסין / Ministry of Interior population extract = Population Registry Extract (not Unknown, not Other).',
    'תעודת זהות = ID Card Copy. תעודת לידה = Birth Certificate. תעודת נישואין = Marriage Certificate. תעודת פטירה = Death Certificate. תעודת גירושין = Divorce Certificate. דרכון = Passport. ייפוי כוח = Power of Attorney.',
    'רשות התאגידים / Israeli Corporations Authority / יחידת אכיפה ובקרה letter titled זימון לדיון or בקשת פירוק (association or company winding-up hearing summons) = Dissolution Hearing Summons (not Other, not Contract, not Unknown). Use the letter date as documentDate. Put hearing date, court, case number, and association/company name in summary.',
    'A citizenship application form = Application (not Ermittlungsschreiben, not Contract, not Other, not Unknown), whether blank, filled in, or signed.',
    'German BVA packets the applicant sends TO the Bundesverwaltungsamt ("An das Bundesverwaltungsamt") are Application: Einwilligungserklärung für die E-Mail-Kommunikation mit dem BVA, Durchführung von Staatsangehörigkeitsverfahren, Antragsformular, Antrag auf Einbürgerung / Feststellung der deutschen Staatsangehörigkeit (StAG), Einbürgerungsantrag, Fragebogen, and their annexes. Keep the whole packet as ONE Application. Set detectedCountry to Germany. Leave referenceNumber null — these forms have no Aktenzeichen. Never put Ermittlungsschreiben in suggestedFilename for them.',
    'Austrian: Antrag auf Verleihung/Erstreckung der Staatsbürgerschaft and the §58c StbG Anzeige form. English: Application for citizenship / naturalization. Put the applicant name and the authority it is addressed to in summary; use Naturalization Certificate only for an already-granted certificate, never for the form that requests it.',
    'A German authority Ermittlungsschreiben is a letter FROM the Bundesverwaltungsamt confirming receipt of a citizenship request = Ermittlungsschreiben (not Application). It already has a printed Aktenzeichen (TSI19 / TSIITF / TSII2 … E15/E116/A next to Ihr Zeichen / Mein Zeichen / Aktenzeichen) and lists applicants after hier:. Never classify an Einwilligungserklärung, Antragsformular, or other form the applicant fills in as Ermittlungsschreiben.',
    'Ermittlungsschreiben referenceNumber is REQUIRED, never null. Copy the file number from the letterhead row labeled "Ihr Zeichen, Ihre Nachricht vom" and/or "Mein Zeichen" / "Aktenzeichen". That printed number IS the Aktenzeichen even when it sits under Ihr Zeichen. Format: letters plus optional short digits, then a long date-like digit block, then E15, E116, or a single letter such as A. Spaces and hyphens are normal: TSI19 - 2025 0724 0145-E15, TSIITF-202406140192-E15, TSII2 - 2024 0607 0163-A. Ignore handwritten office notes (e.g. 3816, Odl. 6704). Put the printed file number in referenceNumber exactly as read. Set eligibilitySection to "E15" for § 15 / StAG and "E116" for Artikel 116 GG. Use the letter date as documentDate.',
    'If the letter lists more than one hier: applicant and EACH has a DIFFERENT printed Aktenzeichen (the long digit block is not the same), put that person\'s own number in applicantStatuses[].referenceNumber. Never copy one shared file number onto every applicant. If the whole letter has a single file number, leave applicantStatuses[].referenceNumber null.',
    'Ermittlungsschreiben names: the address block at the TOP is who the letter is written TO (lawyer, law firm, or office staff). NEVER use that addressee as detectedPersonName, never put them in applicantNames, and never put them in summary. The applicants are listed after the German heading "hier:" (sometimes "Betrifft:" or "in Sachen:"). Those are the clients. Put every applicant full name in applicantNames, in letter order. Set detectedPersonName to ONLY the first applicant under hier:. If hier: is missing, leave detectedPersonName null rather than using the addressee. Put addresseeName for the top recipient so it is not used for matching.',
    'Ermittlungsschreiben applicantStatuses: for each hier: person, {name, status, referenceNumber} with short English status from the letter — role (main applicant / spouse / child / included family member), birth date if given, whether the application was received, documents requested for them, or any other status the letter states. referenceNumber is only for that person\'s own different Aktenzeichen; otherwise null.',
    'Ermittlungsschreiben summary MUST list every hier: applicant and that status, one person per line, in English. Example:\nApplicants:\n- First Last — Main applicant; application received; missing documents requested\n- Other Name — Included as spouse\nDo not put the law firm, addressee, or Bundesverwaltungsamt in summary.',
    'suggestedFilename: PersonName_DocumentType_YYYY-MM-DD.pdf using underscores. Use the first hier: applicant, never the addressee. Use undated if no date.',
    'confidence is 0 to 1. Set splitUncertain true if boundaries are unclear.',
    'Return JSON only, no markdown:',
    '{"documents":[{"pageStart":1,"pageEnd":1,"documentType":"Passport","title":"","suggestedFilename":"","detectedPersonName":null,"detectedCountry":null,"documentDate":null,"expiryDate":null,"summary":"","confidence":0.0,"referenceNumber":null,"eligibilitySection":null,"applicantNames":[],"applicantStatuses":[{"name":"","status":"","referenceNumber":null}],"addresseeName":null}],"splitUncertain":false,"notes":""}',
  ].filter(Boolean).join('\n');
}

function classifyCompactPrompt(fileName, pageCount, previewPages = pageCount) {
  return [
    'Classify this citizenship scan. Return JSON only, no markdown.',
    `Filename: "${fileName}". Full scan: ${pageCount} pages. You are seeing the first ${Math.min(previewPages, pageCount)} page(s).`,
    'If this is a German BVA application packet (Einwilligungserklärung, Durchführung von Staatsangehörigkeitsverfahren, Antragsformular, Fragebogen, "An das Bundesverwaltungsamt") return ONE document: documentType Application, detectedCountry Germany, pageStart 1, pageEnd ' + pageCount + ', referenceNumber null. It is not an Ermittlungsschreiben.',
    'Do not split application packets. Do not emit one entry per page.',
    'JSON shape: {"documents":[{"pageStart":1,"pageEnd":' + pageCount + ',"documentType":"Application","title":"","suggestedFilename":"","detectedPersonName":null,"detectedCountry":"Germany","documentDate":null,"expiryDate":null,"summary":"","confidence":0.9,"referenceNumber":null,"eligibilitySection":null,"applicantNames":[],"applicantStatuses":[],"addresseeName":null}],"splitUncertain":false,"notes":""}',
  ].join('\n');
}

function issueFor(doc, splitUncertain, splitCount) {
  if (splitUncertain && splitCount > 1) return 'document_split_uncertain';
  if (normalizeType(doc.documentType) === 'Unknown' || doc.confidence < 0.7) return 'document_type_uncertain';
  return 'lead_not_found';
}

function statusFor(issue) {
  if (issue === 'document_split_uncertain' || issue === 'document_type_uncertain') {
    return { status: 'needs_review', classificationStatus: 'needs_review' };
  }
  return { status: 'unmatched', classificationStatus: 'classified' };
}

async function openaiJson(url, apiKey, body) {
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(180000),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = data?.error?.message || res.statusText || `OpenAI HTTP ${res.status}`;
    throw new Error(msg);
  }
  return data;
}

function isContextStuffingError(error) {
  return /context stuffing file type/i.test(String(error?.message || error || ''));
}

async function uploadOpenAiFile(apiKey, buffer, fileName, mime) {
  const purposes = ['assistants', 'user_data'];
  let lastError = 'OpenAI file upload failed';
  const uploadName = safeFileName(fileName);
  for (const purpose of purposes) {
    const form = new FormData();
    form.append('purpose', purpose);
    form.append('file', new Blob([buffer], { type: mime || 'application/pdf' }), uploadName);
    const res = await fetch(FILES_URL, {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}` },
      body: form,
      signal: AbortSignal.timeout(120000),
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok && data?.id) return data.id;
    lastError = data?.error?.message || res.statusText || lastError;
  }
  throw new Error(lastError);
}

async function deleteOpenAiFile(apiKey, fileId) {
  if (!fileId) return;
  await fetch(`${FILES_URL}/${fileId}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${apiKey}` },
  }).catch(() => undefined);
}

async function fillPerApplicantAktenzeichenFromPdf(apiKey, model, fileId, parsed) {
  if (!(parsed?.documents || []).some(documentNeedsPerApplicantAktenzeichen)) return parsed;
  const data = await openaiJson(RESPONSES_URL, apiKey, responsesPayload(model, {
    input: [
      {
        role: 'user',
        content: [
          { type: 'input_text', text: perApplicantAktenzeichenFollowUpPrompt(applicantNamesFromParsed(parsed)) },
          { type: 'input_file', file_id: fileId },
        ],
      },
    ],
  }));
  const text = extractResponsesOutputText(data);
  let statuses = [];
  try {
    const start = String(text || '').indexOf('{');
    const end = String(text || '').lastIndexOf('}');
    if (start >= 0 && end > start) {
      const parsedJson = JSON.parse(String(text).slice(start, end + 1));
      statuses = parsedJson?.applicantStatuses || [];
    }
  } catch {
    statuses = [];
  }
  const next = applyPerApplicantAktenzeichen(parsed, statuses);
  if (distinctApplicantReferences(next.documents.flatMap((doc) => doc.applicantStatuses || [])).length) {
    console.log('🧠 Smart Scan per-applicant Aktenzeichen follow-up found distinct numbers');
  }
  return next;
}

async function fillPerApplicantAktenzeichenFromImage(apiKey, model, dataUrl, parsed) {
  if (!(parsed?.documents || []).some(documentNeedsPerApplicantAktenzeichen)) return parsed;
  const data = await openaiJson(CHAT_URL, apiKey, chatPayload(model, {
    temperature: 0,
    max_completion_tokens: 600,
    response_format: { type: 'json_object' },
    messages: [
      { role: 'system', content: perApplicantAktenzeichenFollowUpPrompt(applicantNamesFromParsed(parsed)) },
      {
        role: 'user',
        content: [
          { type: 'text', text: 'If each applicant has a different Aktenzeichen, list them.' },
          { type: 'image_url', image_url: { url: dataUrl } },
        ],
      },
    ],
  }));
  const text = data?.choices?.[0]?.message?.content;
  let statuses = [];
  try {
    const parsedJson = JSON.parse(String(text || '{}'));
    statuses = parsedJson?.applicantStatuses || [];
  } catch {
    statuses = [];
  }
  return applyPerApplicantAktenzeichen(parsed, statuses);
}

async function fillMissingAktenzeichenFromPdf(apiKey, model, fileId, parsed) {
  if (!(parsed?.documents || []).some(documentNeedsAktenzeichen)) return parsed;
  const data = await openaiJson(RESPONSES_URL, apiKey, responsesPayload(model, {
    input: [
      {
        role: 'user',
        content: [
          { type: 'input_text', text: aktenzeichenFollowUpPrompt() },
          { type: 'input_file', file_id: fileId },
        ],
      },
    ],
  }));
  const found = referenceFromFollowUpText(extractResponsesOutputText(data));
  if (!found) {
    console.warn('⚠️  Smart Scan Aktenzeichen follow-up found nothing');
    return parsed;
  }
  console.log(`🧠 Smart Scan Aktenzeichen follow-up ${found}`);
  return applyAktenzeichenHint(parsed, found);
}

async function fillMissingAktenzeichenFromImage(apiKey, model, dataUrl, parsed) {
  if (!(parsed?.documents || []).some(documentNeedsAktenzeichen)) return parsed;
  const data = await openaiJson(CHAT_URL, apiKey, chatPayload(model, {
    temperature: 0,
    max_completion_tokens: 400,
    response_format: { type: 'json_object' },
    messages: [
      { role: 'system', content: aktenzeichenFollowUpPrompt() },
      {
        role: 'user',
        content: [
          { type: 'text', text: 'Copy the printed Aktenzeichen from this page.' },
          { type: 'image_url', image_url: { url: dataUrl } },
        ],
      },
    ],
  }));
  const found = referenceFromFollowUpText(data?.choices?.[0]?.message?.content);
  if (!found) {
    console.warn('⚠️  Smart Scan Aktenzeichen follow-up found nothing');
    return parsed;
  }
  console.log(`🧠 Smart Scan Aktenzeichen follow-up ${found}`);
  return applyAktenzeichenHint(parsed, found);
}

async function pdfPreviewBuffer(buffer, pageCount, maxPages = CLASSIFY_PREVIEW_PAGES) {
  const previewPages = Math.min(maxPages, Math.max(1, pageCount));
  if (pageCount <= maxPages || !PDFDocument) return { buffer, previewPages: pageCount };
  try {
    const sliced = await splitPdf(buffer, 1, previewPages);
    return { buffer: sliced, previewPages };
  } catch (error) {
    console.warn('⚠️  Smart Scan PDF preview slice failed:', error.message || error);
    return { buffer, previewPages: pageCount };
  }
}

function stretchSingleDocumentToFullScan(parsed, pageCount, usedPreview) {
  if (!usedPreview || pageCount < 2) return parsed;
  const docs = parsed?.documents || [];
  if (docs.length !== 1) return parsed;
  return {
    ...parsed,
    documents: [{ ...docs[0], pageStart: 1, pageEnd: pageCount }],
  };
}

async function classifyPdfResponse(apiKey, model, fileId, prompt) {
  return openaiJson(RESPONSES_URL, apiKey, responsesPayload(model, {
    max_output_tokens: 2500,
    input: [
      {
        role: 'user',
        content: [
          { type: 'input_text', text: prompt },
          { type: 'input_file', file_id: fileId },
        ],
      },
    ],
  }));
}

async function classifyPdfWithFile(apiKey, model, buffer, uploadName, promptName, pageCount) {
  const preview = await pdfPreviewBuffer(buffer, pageCount);
  const usedPreview = preview.previewPages < pageCount;
  const fileId = await uploadOpenAiFile(apiKey, preview.buffer, uploadName, 'application/pdf');
  try {
    const readParsed = (data) => {
      const text = extractResponsesOutputText(data);
      if (!text) throw new Error('Empty classification from model');
      return applyAktenzeichenHint(parseModelJson(text), text);
    };
    let parsed;
    try {
      const data = await classifyPdfResponse(
        apiKey,
        model,
        fileId,
        classifyPrompt(promptName, pageCount, preview.previewPages),
      );
      parsed = readParsed(data);
    } catch (error) {
      console.warn('⚠️  Smart Scan PDF classify JSON failed, retrying compact prompt:', error.message || error);
      const data = await classifyPdfResponse(
        apiKey,
        model,
        fileId,
        classifyCompactPrompt(promptName, pageCount, preview.previewPages),
      );
      parsed = readParsed(data);
    }
    parsed = stretchSingleDocumentToFullScan(parsed, pageCount, usedPreview);
    try {
      parsed = await fillMissingAktenzeichenFromPdf(apiKey, model, fileId, parsed);
    } catch (error) {
      console.warn('⚠️  Smart Scan Aktenzeichen follow-up failed:', error.message || error);
    }
    try {
      parsed = await fillPerApplicantAktenzeichenFromPdf(apiKey, model, fileId, parsed);
    } catch (error) {
      console.warn('⚠️  Smart Scan per-applicant Aktenzeichen follow-up failed:', error.message || error);
    }
    return parsed;
  } finally {
    await deleteOpenAiFile(apiKey, fileId);
  }
}

async function classifyPdf(apiKey, model, buffer, fileName, pageCount) {
  const uploadName = safeFileName(fileName);
  try {
    return await classifyPdfWithFile(apiKey, model, buffer, uploadName, fileName, pageCount);
  } catch (error) {
    if (!isContextStuffingError(error) || uploadName === 'scan.pdf') throw error;
    console.warn(`⚠️  Smart Scan PDF filename rejected (${uploadName}), retrying as scan.pdf`);
    return classifyPdfWithFile(apiKey, model, buffer, 'scan.pdf', fileName, pageCount);
  }
}

async function classifyImage(apiKey, model, buffer, mime, fileName) {
  const dataUrl = `data:${mime};base64,${buffer.toString('base64')}`;
  const data = await openaiJson(CHAT_URL, apiKey, chatPayload(model, {
    temperature: 0.1,
    max_completion_tokens: 2500,
    response_format: { type: 'json_object' },
    messages: [
      { role: 'system', content: classifyPrompt(fileName, 1) },
      {
        role: 'user',
        content: [
          { type: 'text', text: 'Classify this scanned page.' },
          { type: 'image_url', image_url: { url: dataUrl } },
        ],
      },
    ],
  }));
  const text = data?.choices?.[0]?.message?.content;
  if (typeof text !== 'string' || !text.trim()) throw new Error('Empty classification from model');
  let parsed = applyAktenzeichenHint(parseModelJson(text), text);
  try {
    parsed = await fillMissingAktenzeichenFromImage(apiKey, model, dataUrl, parsed);
  } catch (error) {
    console.warn('⚠️  Smart Scan Aktenzeichen follow-up failed:', error.message || error);
  }
  try {
    parsed = await fillPerApplicantAktenzeichenFromImage(apiKey, model, dataUrl, parsed);
  } catch (error) {
    console.warn('⚠️  Smart Scan per-applicant Aktenzeichen follow-up failed:', error.message || error);
  }
  return parsed;
}

async function splitPdf(buffer, start, end) {
  if (!PDFDocument) throw new Error('pdf-lib is not installed');
  const src = await PDFDocument.load(buffer, { ignoreEncryption: true });
  const out = await PDFDocument.create();
  const indexes = [];
  for (let page = start; page <= end; page += 1) indexes.push(page - 1);
  const copied = await out.copyPages(src, indexes);
  copied.forEach((page) => out.addPage(page));
  return Buffer.from(await out.save());
}

async function uploadPdf(path, bytes) {
  const { error } = await supabase.storage.from(BUCKET).upload(path, bytes, {
    contentType: 'application/pdf',
    upsert: true,
  });
  if (error) throw new Error(error.message || 'Failed to upload split PDF');
}

async function deleteChildren(parentId) {
  const { data, error } = await supabase.from(TABLE).select('id, storage_path').eq('parent_id', parentId);
  if (error) throw new Error(error.message || 'Failed to list split documents');
  const paths = (data || []).map((row) => row.storage_path).filter(Boolean);
  if (paths.length) await supabase.storage.from(BUCKET).remove(paths);
  if ((data || []).length) {
    const { error: delErr } = await supabase.from(TABLE).delete().eq('parent_id', parentId);
    if (delErr) throw new Error(delErr.message || 'Failed to remove previous splits');
  }
}

async function loadSourceRow(documentId) {
  const { data: rec, error } = await supabase.from(TABLE).select('*').eq('id', documentId).maybeSingle();
  if (error || !rec) throw new Error(error?.message || 'Document not found');
  if (!rec.parent_id) return rec;
  const { data: parent, error: parentErr } = await supabase.from(TABLE).select('*').eq('id', rec.parent_id).maybeSingle();
  if (parentErr || !parent) throw new Error(parentErr?.message || 'Source scan not found');
  return parent;
}

async function classifySmartScanDocument(documentId) {
  const apiKey = getOpenAiKey();
  if (!apiKey) {
    const error = new Error('OPENAI_API_KEY is not set on the backend');
    error.code = 'NO_OPENAI_KEY';
    throw error;
  }

  const src = await loadSourceRow(documentId);
  if (!src.storage_path?.trim()) throw new Error('No stored file for this scan');

  await supabase
    .from(TABLE)
    .update({
      status: 'processing',
      classification_status: 'processing',
      error: null,
      updated_at: nowIso(),
      activity: pushActivity(src.activity, 'AI classification started'),
    })
    .eq('id', src.id);

  const { data: blob, error: dlErr } = await supabase.storage.from(BUCKET).download(src.storage_path.trim());
  if (dlErr || !blob) throw new Error(dlErr?.message || 'Download failed');

  const buffer = Buffer.from(await blob.arrayBuffer());
  const fileName = src.original_filename || 'scan.pdf';
  const mime = inferMime(fileName, src.content_type);
  const model = resolveModel();
  console.log(`🧠 Smart Scan local classify ${src.id} file=${fileName} bytes=${buffer.length} model=${model}`);

  let pageCount = 1;
  let ai;
  if (isPdfMime(mime, fileName)) {
    if (PDFDocument) {
      try {
        const pdf = await PDFDocument.load(buffer, { ignoreEncryption: true });
        pageCount = Math.max(1, pdf.getPageCount());
      } catch (error) {
        console.warn('⚠️  Smart Scan pdf-lib page count failed:', error.message || error);
      }
    }
    ai = await classifyPdf(apiKey, model, buffer, fileName, pageCount);
  } else if (isImageMime(mime)) {
    ai = await classifyImage(apiKey, model, buffer, mime, fileName);
  } else {
    throw new Error(`Unsupported scan type: ${mime}`);
  }

  let documents = normalizeRanges(ai.documents, pageCount).map((doc) => {
    const next = forceGermanApplicationIfNeeded(enrichAktenzeichen(doc, [fileName]), [fileName]);
    return forceGermanApplicationIfNeeded(
      {
        ...next,
        documentType: ermittlungsschreibenOverride(
          applicationFormOverride(
            next.documentType,
            fileName,
            next.title,
            next.summary,
            next.suggestedFilename,
          ),
          fileName,
          next.title,
          next.summary,
          next.suggestedFilename,
          next.referenceNumber,
        ),
      },
      [fileName],
    );
  });
  await deleteChildren(src.id);

  const referenceNumber = documents.map((row) => row.referenceNumber).find(Boolean) || null;
  const eligibilitySection = documents.map((row) => row.eligibilitySection).find(Boolean) || null;
  const applicantNames = documents.map((row) => row.applicantNames).find((names) => Array.isArray(names) && names.length) || null;
  const applicantStatuses =
    documents.map((row) => row.applicantStatuses).find((rows) => Array.isArray(rows) && rows.length) || null;
  const addresseeName = documents.map((row) => row.addresseeName).find(Boolean) || null;
  const shared = {
    source_email_id: src.source_email_id,
    source_graph_attachment_id: src.source_graph_attachment_id,
    original_filename: fileName,
    ai_raw: {
      ...ai,
      documents,
      referenceNumber,
      eligibilitySection,
      applicantNames,
      applicantStatuses,
      addresseeName,
    },
    processed_at: nowIso(),
    updated_at: nowIso(),
    error: null,
    ignored: false,
  };

  const doc = documents[0];
  const germanPacket = packetIsGermanApplication(documents, fileName);
  const documentType = germanPacket
    ? 'Application'
    : documents.length > 1
      ? 'Unknown'
      : normalizeType(doc.documentType);
  const detectedCountry = germanPacket ? doc.detectedCountry || 'Germany' : doc.detectedCountry;
  const issue = issueFor(doc, germanPacket ? false : ai.splitUncertain, germanPacket ? 1 : documents.length);
  const statuses = statusFor(issue);
  const suggestedFilename = fileName;
  const classifiedLabel =
    documents.length > 1 && !germanPacket
      ? `AI found ${documents.length} documents — kept as one scan (${Math.round((doc.confidence || 0) * 100)}%)`
      : `AI classified as ${documentType} (${Math.round((doc.confidence || 0) * 100)}%) — ${buildFilename({ ...doc, documentType })}`;
  await supabase
    .from(TABLE)
    .update({
      ...shared,
      parent_id: null,
      page_count: pageCount,
      page_start: 1,
      page_end: pageCount,
      split_index: null,
      document_type: documentType,
      suggested_document_type: documentType,
      title:
        germanPacket
          ? doc.title || 'German citizenship application'
          : documents.length > 1
            ? `Scan (${documents.length} documents)`
            : doc.title || documentType,
      suggested_filename: suggestedFilename,
      detected_person_name: doc.detectedPersonName,
      detected_country: detectedCountry,
      document_date: doc.documentDate,
      expiry_date: doc.expiryDate,
      summary:
        documents.length > 1
          ? [ai.notes, doc.summary].filter(Boolean).join(' — ') || `${documents.length} documents in this scan`
          : doc.summary || ai.notes || null,
      confidence: doc.confidence,
      issue,
      status: statuses.status,
      classification_status: statuses.classificationStatus,
      activity: pushActivity(
        src.activity,
        referenceNumber
          ? `${classifiedLabel} — Aktenzeichen ${referenceNumber}`
          : classifiedLabel,
      ),
    })
    .eq('id', src.id);

  return {
    success: true,
    documentId: src.id,
    split: false,
    documentCount: documents.length,
    documentType,
    suggestedFilename,
  };
}

module.exports = {
  classifySmartScanDocument,
  splitPdf,
  normalizeRanges,
  buildFilename,
  normalizeType,
  parseModelJson,
};
