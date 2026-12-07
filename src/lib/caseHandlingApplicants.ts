/**
 * Turn Case Handling spreadsheet tabs into one applicant list with document statuses.
 *
 * Sheets are freeform, but the usual citizenship workbook is applicants down the side and
 * documents across the top — Hebrew name, Latin/passport name, then ticks / notes per document.
 * Same received/outstanding rules the AI chat uses when it summarises a row.
 */

import {
  classifyCaseSheetCellStatus,
  isCaseSheetNotRelevantMark,
  isCaseSheetReceivedMark,
  resolveCaseSheetColumnsForAi,
  type CaseHandlingCellStatus,
} from './caseSheetApi';
import { normalizeCaseHandlingApplicantKey } from './caseSheetAiText';
import {
  isCaseHandlingReferenceColumn,
  parseApplicantReferenceValue,
} from './caseSheetReference';
import { extractAktenzeichen } from './smartScan/aktenzeichen';
import { columnLabel } from './caseSheetGrid';
import {
  type CaseHandlingChatLocale,
  localizeCaseHandlingDocument,
} from './caseHandlingChatLocale';

export type CaseHandlingSheetSnapshot = {
  name?: string;
  columns?: string[] | null;
  cells?: Array<{ rowIndex?: number; colIndex?: number; value?: string | null }>;
};

export type CaseHandlingApplicantDocument = {
  column: string;
  status: CaseHandlingCellStatus;
  detail: string;
};

export type CaseHandlingApplicant = {
  nameHe: string;
  nameEn: string;
  birthDate?: string;
  referenceNumber?: string;
  documents: CaseHandlingApplicantDocument[];
};

function cellText(value: unknown): string {
  return String(value ?? '')
    .replace(/\s+/g, ' ')
    .trim();
}

function hasHebrew(text: string): boolean {
  return /[\u0590-\u05FF]/.test(text);
}

function hasLatin(text: string): boolean {
  return /[A-Za-z]/.test(text);
}

function looksLikeDocumentColumn(title: string): boolean {
  const text = String(title || '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!text) return false;
  return /תעודת|ייפוי|דרכון|פספורט|טופס|אפוסטיל|תמצית|צילום|certificate|\bcerts?\b|passport|apostille|application|\bpoa\b|power of attorney|registry|id card|\bforms?\b/i.test(
    text,
  );
}

export function isCaseHandlingMetaColumn(column: string): boolean {
  const text = String(column || '').trim();
  if (!text) return true;
  if (/^[A-Z]{1,2}$/.test(text)) return true;
  if (isCaseHandlingReferenceColumn(text)) return true;
  if (isBirthdateColumn(text)) return true;
  // Birth Certificate / ID card / POA are documents. A naive /^birth/ match used to hide them.
  if (looksLikeDocumentColumn(text)) return false;
  return (
    /^(שם|name|מצב|status|סטטוס|תאריך|date|dob|id\b|ת\.?\s*ז|קשר|relation|הערות|notes?|age|גיל)/i.test(
      text,
    ) || /בלועזית|latin|english name|full name|passport name/i.test(text)
  );
}

function isLatinNameColumn(title: string): boolean {
  const text = String(title || '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!text) return false;
  return /בלועזית|latin|english name|full name|passport name|שם לועזי|לועזי/i.test(text)
    || /^(name|english name|latin name|first name|applicant)$/i.test(text);
}

function isBirthdateColumn(title: string): boolean {
  const text = String(title || '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!text) return false;
  return /^(birth\s*date|birthdate|date of birth|d\.?o\.?b\.?|תאריך לידה)$/i.test(text)
    || /birth\s*date|date of birth|תאריך\s*לידה/i.test(text);
}

function isHebrewNameColumn(title: string): boolean {
  const text = String(title || '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!text || isLatinNameColumn(text)) return false;
  return /^(שם|שם מלא|שם בעברית|hebrew name)$/i.test(text) || /^שם(?!\s*בלועזית)/.test(text);
}

function isDocumentColumnTitle(title: string): boolean {
  const text = String(title || '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!text || isCaseHandlingMetaColumn(text)) return false;
  if (/^[A-Z]{1,2}$/.test(text)) return false;
  return looksLikeDocumentColumn(text);
}

function looksLikePersonName(value: string): boolean {
  const text = cellText(value);
  if (text.length < 2 || text.length > 48) return false;
  if (isCaseSheetReceivedMark(text) || isCaseSheetNotRelevantMark(text)) return false;
  if (/^\d{1,2}[./-]\d{1,2}([./-]\d{2,4})?/.test(text)) return false;
  if (/^\d+$/.test(text)) return false;
  if (/^(רווקה?|נשוי|נשואה|גרושה?|אלמנה?)$/i.test(text)) return false;
  if (/סוג מסמך|פרטי המקשר|מוכן להגשה|להשלמת|^הוגש$|^לא רלוונטי|הנרדפ/.test(text)) return false;
  if (isDocumentColumnTitle(text) || isHebrewNameColumn(text) || isLatinNameColumn(text)) return false;
  if (isCaseHandlingMetaColumn(text)) return false;
  if (extractAktenzeichen(text) || /^ref\s*[:：]/i.test(text)) return false;
  return /[A-Za-z\u0590-\u05FF]{2,}/.test(text);
}

function rowHasDocumentActivity(documents: CaseHandlingApplicantDocument[]): boolean {
  return documents.some(
    (doc) =>
      doc.status === 'received'
      || doc.status === 'in_progress'
      || doc.status === 'not_relevant'
      || Boolean(doc.detail),
  );
}

function rowLooksLikeHeader(
  cells: Array<{ colIndex: number; value: string }>,
): boolean {
  const values = cells.map((cell) => cellText(cell.value)).filter(Boolean);
  if (values.length < 2) return false;
  const headerish = values.filter(
    (value) =>
      isHebrewNameColumn(value)
      || isLatinNameColumn(value)
      || isDocumentColumnTitle(value)
      || isCaseHandlingMetaColumn(value),
  );
  return headerish.length >= Math.max(2, Math.ceil(values.length * 0.5));
}

function storedColumns(raw: string[] | null | undefined): string[] {
  return Array.isArray(raw) ? raw.map((column) => String(column ?? '')) : [];
}

function cellsByRow(
  cells: CaseHandlingSheetSnapshot['cells'],
): Map<number, Array<{ colIndex: number; value: string }>> {
  const rows = new Map<number, Array<{ colIndex: number; value: string }>>();
  for (const cell of cells || []) {
    const rowIndex = Number(cell?.rowIndex);
    const colIndex = Number(cell?.colIndex);
    const value = cellText(cell?.value);
    if (!Number.isInteger(rowIndex) || !Number.isInteger(colIndex) || colIndex < 0) continue;
    if (!value) continue;
    const list = rows.get(rowIndex) ?? [];
    list.push({ colIndex, value });
    rows.set(rowIndex, list);
  }
  return rows;
}

function findHeaderRow(
  rows: Map<number, Array<{ colIndex: number; value: string }>>,
): number | null {
  const indexes = [...rows.keys()].sort((a, b) => a - b).slice(0, 8);
  for (const index of indexes) {
    if (rowLooksLikeHeader(rows.get(index) ?? [])) return index;
  }
  return null;
}

function resolveSheetColumns(
  stored: string[],
  rows: Map<number, Array<{ colIndex: number; value: string }>>,
): { columns: string[]; headerRowIndex: number | null } {
  const headerRowIndex = findHeaderRow(rows);
  const headerCells = headerRowIndex != null ? rows.get(headerRowIndex) ?? [] : [];
  if (headerRowIndex != null) {
    return { columns: resolveCaseSheetColumnsForAi(stored, headerCells), headerRowIndex };
  }
  return {
    columns: stored.map((column, index) => {
      const text = String(column || '').trim();
      return text && text !== columnLabel(index) ? text : columnLabel(index);
    }),
    headerRowIndex: null,
  };
}

function nameColumnIndexes(columns: string[]): { he: number | null; en: number | null; any: number | null } {
  let he: number | null = null;
  let en: number | null = null;
  let any: number | null = null;
  for (let col = 0; col < columns.length; col += 1) {
    const title = columns[col] || '';
    if (isLatinNameColumn(title)) {
      if (en == null) en = col;
      continue;
    }
    if (isHebrewNameColumn(title)) {
      if (he == null) he = col;
      continue;
    }
  }
  if (he == null && en == null) {
    for (let col = 0; col < columns.length; col += 1) {
      const title = columns[col] || '';
      if (isCaseHandlingReferenceColumn(title)) continue;
      if (isCaseHandlingMetaColumn(title) && /name|שם/i.test(title)) {
        any = col;
        break;
      }
    }
  }
  return { he, en, any };
}

function referenceColumnIndex(columns: string[]): number | null {
  for (let col = 0; col < columns.length; col += 1) {
    if (isCaseHandlingReferenceColumn(columns[col] || '')) return col;
  }
  return null;
}

function birthdateColumnIndex(columns: string[]): number | null {
  for (let col = 0; col < columns.length; col += 1) {
    if (isBirthdateColumn(columns[col] || '')) return col;
  }
  return null;
}

function birthdateFromRow(
  cells: Array<{ colIndex: number; value: string }>,
  colIndex: number | null,
): string {
  const text = valueAt(cells, colIndex);
  if (!text) return '';
  if (/^\d{1,2}[./-]\d{1,2}([./-]\d{2,4})?$/.test(text)) return text;
  if (/^\d{4}[./-]\d{1,2}[./-]\d{1,2}$/.test(text)) return text;
  if (text.length <= 32 && /\d/.test(text) && /[./-]/.test(text)) return text;
  return text.length <= 24 ? text : '';
}

function referenceFromRow(
  cells: Array<{ colIndex: number; value: string }>,
  colIndex: number | null,
): string {
  if (colIndex == null) return '';
  return parseApplicantReferenceValue(valueAt(cells, colIndex));
}

function valueAt(
  cells: Array<{ colIndex: number; value: string }>,
  colIndex: number | null,
): string {
  if (colIndex == null) return '';
  return cells.find((cell) => cell.colIndex === colIndex)?.value ?? '';
}

function namesFromRow(
  cells: Array<{ colIndex: number; value: string }>,
  nameCols: { he: number | null; en: number | null; any: number | null },
): { nameHe: string; nameEn: string } | null {
  let nameHe = valueAt(cells, nameCols.he);
  let nameEn = valueAt(cells, nameCols.en);
  const fallback = valueAt(cells, nameCols.any);

  if (!nameHe && !nameEn && fallback) {
    if (hasHebrew(fallback) && !hasLatin(fallback)) nameHe = fallback;
    else nameEn = fallback;
  }

  if (!nameHe && !nameEn) {
    const first = cells.find((cell) => looksLikePersonName(cell.value));
    if (!first) return null;
    if (hasHebrew(first.value) && !hasLatin(first.value)) nameHe = first.value;
    else nameEn = first.value;
  }

  if (nameHe && !looksLikePersonName(nameHe)) nameHe = '';
  if (nameEn && !looksLikePersonName(nameEn)) nameEn = '';
  if (!nameHe && !nameEn) return null;
  if (nameHe && !nameEn && hasLatin(nameHe) && !hasHebrew(nameHe)) {
    nameEn = nameHe;
    nameHe = '';
  }
  if (nameEn && !nameHe && hasHebrew(nameEn) && !hasLatin(nameEn)) {
    nameHe = nameEn;
    nameEn = '';
  }
  return { nameHe, nameEn };
}

function documentsFromRow(
  columns: string[],
  cells: Array<{ colIndex: number; value: string }>,
  skipCols: Set<number>,
): CaseHandlingApplicantDocument[] {
  const byCol = new Map(cells.map((cell) => [cell.colIndex, cell.value]));
  let widest = columns.length;
  for (const cell of cells) widest = Math.max(widest, cell.colIndex + 1);

  const documents: CaseHandlingApplicantDocument[] = [];
  for (let col = 0; col < widest; col += 1) {
    if (skipCols.has(col)) continue;
    const column = String(columns[col] || '').trim() || columnLabel(col);
    if (isCaseHandlingMetaColumn(column)) continue;
    const letterOnly = column === columnLabel(col);
    const value = byCol.get(col) ?? '';
    if (!value && letterOnly) continue;
    documents.push({
      column,
      status: classifyCaseSheetCellStatus(value),
      detail: value,
    });
  }
  return documents;
}

export function applicantKey(applicant: Pick<CaseHandlingApplicant, 'nameHe' | 'nameEn'>): string {
  return (
    normalizeCaseHandlingApplicantKey(applicant.nameEn)
    || normalizeCaseHandlingApplicantKey(applicant.nameHe)
  );
}

/** Applicant key for one Case Handling row, using the same name columns as the portal Hide button. */
export function applicantKeyFromRow(
  columns: string[],
  cells: Array<{ colIndex: number; value: string }>,
): string {
  const names = namesFromRow(cells, nameColumnIndexes(columns));
  return names ? applicantKey(names) : '';
}

/**
 * True when this row is hidden on the lead — staff marked the person as belonging to another file.
 */
export function rowMatchesHiddenApplicant(
  columns: string[],
  cells: Array<{ colIndex: number; value: string }>,
  hiddenKeys: Set<string> | undefined,
  extraValues: string[] = [],
): boolean {
  if (!hiddenKeys?.size) return false;
  const key = applicantKeyFromRow(columns, cells);
  if (key && hiddenKeys.has(key)) return true;
  for (const value of extraValues) {
    const extra = normalizeCaseHandlingApplicantKey(value);
    if (extra && hiddenKeys.has(extra)) return true;
  }
  return false;
}

const STATUS_RANK: Record<CaseHandlingCellStatus, number> = {
  received: 4,
  in_progress: 3,
  outstanding: 2,
  not_relevant: 1,
};

function mergeDocuments(
  current: CaseHandlingApplicantDocument[],
  incoming: CaseHandlingApplicantDocument[],
): CaseHandlingApplicantDocument[] {
  const byColumn = new Map<string, CaseHandlingApplicantDocument>();
  for (const doc of [...current, ...incoming]) {
    const key = doc.column.replace(/\s+/g, ' ').trim().toLowerCase();
    const existing = byColumn.get(key);
    if (!existing || STATUS_RANK[doc.status] >= STATUS_RANK[existing.status]) {
      byColumn.set(key, doc);
    }
  }
  return [...byColumn.values()];
}

export function extractCaseHandlingApplicants(
  sheets: CaseHandlingSheetSnapshot[] | null | undefined,
): CaseHandlingApplicant[] {
  const merged = new Map<string, CaseHandlingApplicant>();

  for (const sheet of sheets || []) {
    const rows = cellsByRow(sheet.cells);
    const { columns, headerRowIndex } = resolveSheetColumns(storedColumns(sheet.columns), rows);
    const nameCols = nameColumnIndexes(columns);
    const refCol = referenceColumnIndex(columns);
    const birthCol = birthdateColumnIndex(columns);
    const skipCols = new Set(
      [nameCols.he, nameCols.en, nameCols.any, refCol, birthCol].filter(
        (col): col is number => col != null,
      ),
    );

    const rowIndexes = [...rows.keys()].sort((a, b) => a - b);
    for (const rowIndex of rowIndexes) {
      if (headerRowIndex != null && rowIndex <= headerRowIndex) continue;
      const rowCells = rows.get(rowIndex) ?? [];
      const names = namesFromRow(rowCells, nameCols);
      if (!names) continue;
      const documents = documentsFromRow(columns, rowCells, skipCols);
      const referenceNumber = referenceFromRow(rowCells, refCol);
      const birthDate = birthdateFromRow(rowCells, birthCol);
      // New in-app sheets are often Name + Birthdate with no document ticks yet.
      // Keep Latin name-column rows and bilingual rows; skip Hebrew-only labels
      // such as a partial name sitting above the filled English row.
      if (!rowHasDocumentActivity(documents) && !referenceNumber && !birthDate) {
        const fromLatinNameColumn =
          Boolean(names.nameEn) && (nameCols.en != null || nameCols.any != null);
        const bilingual = Boolean(names.nameHe && names.nameEn);
        if (!fromLatinNameColumn && !bilingual) continue;
      }
      const applicant: CaseHandlingApplicant = {
        nameHe: names.nameHe,
        nameEn: names.nameEn,
        birthDate: birthDate || undefined,
        referenceNumber: referenceNumber || undefined,
        documents,
      };
      const key = applicantKey(applicant);
      if (!key) continue;
      const existing = merged.get(key);
      if (!existing) {
        merged.set(key, applicant);
        continue;
      }
      merged.set(key, {
        nameHe: existing.nameHe || applicant.nameHe,
        nameEn: existing.nameEn || applicant.nameEn,
        birthDate: existing.birthDate || applicant.birthDate,
        referenceNumber: existing.referenceNumber || applicant.referenceNumber,
        documents: mergeDocuments(existing.documents, applicant.documents),
      });
    }
  }

  return [...merged.values()];
}

export function applicantDisplayName(
  applicant: Pick<CaseHandlingApplicant, 'nameHe' | 'nameEn'>,
  locale: CaseHandlingChatLocale,
): string {
  const he = applicant.nameHe.trim();
  const en = applicant.nameEn.trim();
  if (locale === 'he') {
    if (he && hasHebrew(he)) return he;
    if (en && hasHebrew(en)) return en;
    return he || en;
  }
  if (en && hasLatin(en) && !hasHebrew(en)) return en;
  if (he && hasLatin(he) && !hasHebrew(he)) return he;
  return en || he;
}

export function applicantDocumentLabel(
  document: Pick<CaseHandlingApplicantDocument, 'column'>,
  locale: CaseHandlingChatLocale,
): string {
  return localizeCaseHandlingDocument(document.column, locale);
}

export function applicantDocumentColumnKey(column: string): string {
  return column.replace(/\s+/g, ' ').trim().toLowerCase();
}

export function collectApplicantDocumentColumns(
  applicants: CaseHandlingApplicant[],
  locale: CaseHandlingChatLocale,
): Array<{ key: string; label: string }> {
  const seen = new Map<string, string>();
  for (const applicant of applicants) {
    for (const doc of applicant.documents) {
      if (doc.status === 'not_relevant') continue;
      const key = applicantDocumentColumnKey(doc.column);
      if (!key || seen.has(key)) continue;
      seen.set(key, applicantDocumentLabel(doc, locale) || doc.column);
    }
  }
  return [...seen.entries()].map(([key, label]) => ({ key, label }));
}

export function applicantDocumentByColumn(
  applicant: CaseHandlingApplicant,
  columnKey: string,
): CaseHandlingApplicantDocument | undefined {
  return applicant.documents.find(
    (doc) => applicantDocumentColumnKey(doc.column) === columnKey,
  );
}
