/**
 * WizCloud tax invoice/receipt types that createInvReceipt accepts (DocumentID).
 * Names match https://docs.wizcloud.co.il/docs/documentsdef/
 */
const WIZCLOUD_DOCUMENT_TYPES = [
  { id: 2, nameHe: 'חשבונית מס/קבלה', nameEn: 'Tax invoice / receipt' },
  { id: 62, nameHe: 'חשבונית מס/קבלה מטח', nameEn: 'Tax invoice / receipt (FX)' },
  { id: 87, nameHe: 'חשבונית מס/קבלה סוכן', nameEn: 'Tax invoice / receipt (agent)' },
];

const ALLOWED_DOCUMENT_IDS = new Set(WIZCLOUD_DOCUMENT_TYPES.map((row) => row.id));
const DEFAULT_WIZCLOUD_DOCUMENT_ID = 2;

function normalizeWizcloudDocumentId(raw, options = {}) {
  const id = Number(raw);
  if (ALLOWED_DOCUMENT_IDS.has(id)) return id;
  if (options.allowDefault === false) return null;
  return DEFAULT_WIZCLOUD_DOCUMENT_ID;
}

/** ₪ / ILS → 2 (חשבונית מס/קבלה). Any other currency → 62 (מטח). */
function documentIdFromIsoCode(iso) {
  const code = String(iso || '').trim().toUpperCase();
  if (code === 'ILS' || code === 'NIS' || code === '₪') return 2;
  return 62;
}

module.exports = {
  ALLOWED_DOCUMENT_IDS,
  DEFAULT_WIZCLOUD_DOCUMENT_ID,
  WIZCLOUD_DOCUMENT_TYPES,
  normalizeWizcloudDocumentId,
  documentIdFromIsoCode,
};
