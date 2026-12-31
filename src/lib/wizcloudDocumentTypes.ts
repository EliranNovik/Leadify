/** WizCloud createInvReceipt DocumentIDs (DocumentsDef). Not account keys. */
export const WIZCLOUD_DOCUMENT_TYPES = [
  { id: 2, nameHe: 'חשבונית מס/קבלה', nameEn: 'Tax invoice / receipt' },
  { id: 62, nameHe: 'חשבונית מס/קבלה מטח', nameEn: 'Tax invoice / receipt (FX)' },
  { id: 87, nameHe: 'חשבונית מס/קבלה סוכן', nameEn: 'Tax invoice / receipt (agent)' },
] as const;

export const DEFAULT_WIZCLOUD_DOCUMENT_ID = 2;

const ALLOWED = new Set<number>(WIZCLOUD_DOCUMENT_TYPES.map((row) => row.id));

export function normalizeWizcloudDocumentId(raw: unknown, allowDefault = true): number {
  const id = Number(raw);
  if (ALLOWED.has(id)) return id;
  return allowDefault ? DEFAULT_WIZCLOUD_DOCUMENT_ID : NaN;
}

export function wizcloudDocumentLabel(id: number | null | undefined) {
  const normalized = normalizeWizcloudDocumentId(id);
  const row = WIZCLOUD_DOCUMENT_TYPES.find((item) => item.id === normalized);
  return row ? `${row.id} · ${row.nameHe}` : String(id ?? '');
}
