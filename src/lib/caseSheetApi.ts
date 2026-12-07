/**
 * Reading and writing the Case Handling sheet, plus the Realtime wiring that lets two handlers work
 * on it at the same time.
 *
 * Takes the Supabase client as an argument like `leadSubEfforts` and `leadHelperHandlers` do, rather
 * than importing the singleton, so the pure parts can be tested without standing up a client.
 *
 * See sql/2026-10-14_case_sheets.sql for why cells are rows rather than one document.
 */
import type { RealtimeChannel, SupabaseClient } from '@supabase/supabase-js';

import { leadSubEffortIdentityFromClientId } from './leadSubEfforts';
import {
  type CaseSheetAiCell,
  normalizeCaseHandlingApplicantKey,
  omitHiddenApplicantRowsFromAiSheets,
  renderCaseSheetsForAi,
} from './caseSheetAiText';
import {
  type CaseSheetCellChange,
  type CaseSheetGrid,
  type CaseSheetStoredCell,
  bandMapToRecord,
  columnLabel,
  formatFromStoredCell,
  sizeMapToRecord,
  gridFromStoredCells,
  usedBounds,
} from './caseSheetGrid';

export type CaseSheetIdentity = {
  newLeadId: string | null;
  legacyLeadId: number | null;
};

export type CaseSheetRecord = {
  id: string;
  name: string;
  /** Where it sits in the case's row of tabs. */
  tabPosition: number;
  columns: string[];
  rowCount: number;
  sourceFilename: string | null;
  rtl: boolean;
  rowColors: Record<string, string>;
  columnColors: Record<string, string>;
  rowHeights: Record<string, number>;
  columnWidths: Record<string, number>;
  updatedAt: string | null;
  updatedBy: string | null;
};

/** Who last touched the sheet, for the byline beside the save state. */
export type CaseSheetEditor = {
  email: string;
  name: string;
  initials: string;
  photoUrl: string | null;
};

export type CaseSheetWithGrid = { sheet: CaseSheetRecord; grid: CaseSheetGrid };

/** Someone currently looking at the sheet, for the avatars in the toolbar. */
export type CaseSheetViewer = {
  key: string;
  name: string;
  initials: string;
  /** Which cell they have selected, so the grid can outline it in their colour. */
  activeCell: { rowIndex: number; colIndex: number } | null;
};

const SHEET_COLUMNS =
  'id, name, tab_position, columns, row_count, source_filename, rtl, row_colors, column_colors, row_heights, column_widths, updated_at, updated_by';

/**
 * Split a CRM client id into the key for whichever lead table owns it.
 *
 * Delegated rather than reimplemented so the per-lead features cannot disagree about what a client
 * id means; legacy ids reach the UI prefixed with `legacy_`.
 */
export function caseSheetIdentity(clientId: string | number | null | undefined): CaseSheetIdentity {
  const { legacyLeadId, newLeadId } = leadSubEffortIdentityFromClientId(
    clientId == null ? null : String(clientId),
  );
  return { newLeadId, legacyLeadId };
}

export function hasCaseSheetIdentity(identity: CaseSheetIdentity): boolean {
  return Boolean(identity.newLeadId || identity.legacyLeadId);
}

/** Initials for a presence avatar; two letters at most, so the circle stays legible. */
export function viewerInitials(name: string | null | undefined): string {
  const parts = String(name ?? '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

/**
 * A stable colour per viewer, derived from their name.
 *
 * Deriving rather than assigning on arrival means a handler keeps the same colour across reloads and
 * looks the same to everyone, so "the blue cursor is Tamar" stays true.
 */
const VIEWER_COLORS = [
  '#2563eb',
  '#16a34a',
  '#db2777',
  '#ea580c',
  '#7c3aed',
  '#0891b2',
  '#ca8a04',
];

export function viewerColor(key: string | null | undefined): string {
  const text = String(key ?? '');
  let hash = 0;
  for (let i = 0; i < text.length; i += 1) {
    hash = (hash * 31 + text.charCodeAt(i)) % 100000;
  }
  return VIEWER_COLORS[hash % VIEWER_COLORS.length];
}

function toSheetRecord(row: any): CaseSheetRecord {
  return {
    id: String(row?.id ?? ''),
    name: String(row?.name ?? 'Case Handling'),
    tabPosition: Number(row?.tab_position ?? 0),
    columns: Array.isArray(row?.columns) ? row.columns.map((c: unknown) => String(c ?? '')) : [],
    rowCount: Number(row?.row_count ?? 0),
    sourceFilename: row?.source_filename ?? null,
    rtl: row?.rtl === true,
    rowColors: row?.row_colors && typeof row.row_colors === 'object' ? row.row_colors : {},
    columnColors:
      row?.column_colors && typeof row.column_colors === 'object' ? row.column_colors : {},
    rowHeights: row?.row_heights && typeof row.row_heights === 'object' ? row.row_heights : {},
    columnWidths:
      row?.column_widths && typeof row.column_widths === 'object' ? row.column_widths : {},
    updatedAt: row?.updated_at ?? null,
    updatedBy: row?.updated_by ?? null,
  };
}

/**
 * Resolves the stored editor identity into something worth showing.
 *
 * Cells record an email, because presence and the echo check both need an exact key and two
 * colleagues can share a first name. A byline wants a person, so the email is traded for a name and
 * a photo here rather than storing a display name that would go stale when someone is renamed.
 */
export async function fetchCaseSheetEditor(
  supabase: SupabaseClient,
  email: string | null | undefined,
): Promise<CaseSheetEditor | null> {
  const address = String(email ?? '').trim();
  if (!address) return null;

  const { data, error } = await supabase
    .from('users')
    .select('first_name, last_name, full_name, email, tenants_employee!employee_id (display_name, photo_url, photo)')
    .ilike('email', address)
    .limit(1);

  if (error) {
    // A missing byline is not worth failing the sheet over; the email is shown instead.
    console.warn('[CaseHandling] could not resolve the last editor', error);
    return { email: address, name: address, initials: viewerInitials(address), photoUrl: null };
  }

  const row: any = data?.[0];
  if (!row) return { email: address, name: address, initials: viewerInitials(address), photoUrl: null };

  const employee = Array.isArray(row.tenants_employee) ? row.tenants_employee[0] : row.tenants_employee;

  const name =
    (row.first_name?.trim() && row.last_name?.trim()
      ? `${row.first_name.trim()} ${row.last_name.trim()}`
      : '') ||
    row.full_name?.trim() ||
    employee?.display_name?.trim() ||
    address;

  const photoUrl =
    (typeof employee?.photo_url === 'string' && employee.photo_url.trim()) ||
    (typeof employee?.photo === 'string' && employee.photo.trim()) ||
    null;

  return { email: address, name, initials: viewerInitials(name), photoUrl };
}

/**
 * Builds the rows a save sends.
 *
 * A cleared cell is stored as an empty string rather than deleted: one upsert handles edits and
 * clears together, where deleting would need a separate request per cell because the key is
 * composite. `gridFromStoredCells` already treats an empty value as a blank cell.
 */
export type CaseSheetCellRow = {
  sheet_id: string;
  row_index: number;
  col_index: number;
  value: string;
  bold: boolean;
  italic: boolean;
  underline: boolean;
  highlight: string | null;
  text_color: string | null;
  font_size: number | null;
  align: string | null;
  border_top: boolean;
  border_right: boolean;
  border_bottom: boolean;
  border_left: boolean;
  updated_by: string | null;
  updated_at: string;
};

export function buildCaseSheetCellRows(
  sheetId: string,
  changes: CaseSheetCellChange[],
  actor: string | null,
): CaseSheetCellRow[] {
  const updatedAt = new Date().toISOString();
  return changes.map((change) => ({
    sheet_id: sheetId,
    row_index: change.rowIndex,
    col_index: change.colIndex,
    value: change.value,
    /*
     * The whole row goes every time, including the half that did not change. An upsert replaces the
     * row, so omitting the formatting would reset a bold cell to plain on the next text edit.
     */
    bold: change.format?.bold === true,
    italic: change.format?.italic === true,
    underline: change.format?.underline === true,
    highlight: change.format?.highlight ?? null,
    text_color: change.format?.textColor ?? null,
    font_size: change.format?.fontSize ?? null,
    align: change.format?.align ?? null,
    border_top: change.format?.borderTop === true,
    border_right: change.format?.borderRight === true,
    border_bottom: change.format?.borderBottom === true,
    border_left: change.format?.borderLeft === true,
    updated_by: actor,
    updated_at: updatedAt,
  }));
}

/**
 * When the sheet was last touched, for the byline beside who touched it.
 *
 * Shows a clock time rather than "2 minutes ago" because the byline is not re-rendered on a timer —
 * a relative label would quietly go stale and claim the sheet was edited more recently than it was.
 * The date appears only once it is no longer today, so the common case stays short.
 */
export function formatCaseSheetEditedAt(iso: string | null | undefined, now?: Date): string {
  if (!iso) return '';

  const edited = new Date(iso);
  if (Number.isNaN(edited.getTime())) return '';

  const today = now ?? new Date();
  const time = edited.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });

  const sameDay = (a: Date, b: Date) =>
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate();

  if (sameDay(edited, today)) return time;

  const yesterday = new Date(today);
  yesterday.setDate(yesterday.getDate() - 1);
  if (sameDay(edited, yesterday)) return `yesterday at ${time}`;

  const date = edited.toLocaleDateString(undefined, {
    day: 'numeric',
    month: 'short',
    // A year only earns its space once the edit is not from this one.
    year: edited.getFullYear() === today.getFullYear() ? undefined : 'numeric',
  });
  return `${date} at ${time}`;
}

/**
 * Where a shared snapshot of a sheet is stored.
 *
 * The filename is rebuilt from scratch rather than cleaned up, because it ends up in a storage path:
 * a stray slash would silently move the object into another folder, and a leading dot or an empty
 * name would produce a path the bucket rejects.
 */
export function caseSheetSharePath(sheetId: string, filename: string): string {
  const safeId = String(sheetId ?? '').replace(/[^a-zA-Z0-9-]/g, '') || 'sheet';
  const raw = String(filename ?? '');

  /*
   * The extension is held back and reattached rather than sanitised along with the rest. Cleaning
   * the whole name at once loses it on a name with no ASCII in it — every character becomes a
   * separator, and stripping the leading separators takes the dot with them. The recipient then
   * downloads a file Excel will not open.
   */
  const dot = raw.lastIndexOf('.');
  const extension = dot > 0 ? raw.slice(dot + 1).replace(/[^a-zA-Z0-9]/g, '') : '';
  const stem = (dot > 0 ? raw.slice(0, dot) : raw)
    .replace(/[^a-zA-Z0-9._-]/g, '_')
    .replace(/^[._-]+/, '')
    .replace(/_{2,}/g, '_')
    .slice(0, 100);

  return `case-sheets/${safeId}/${Date.now()}-${stem || 'case-sheet'}.${extension || 'xlsx'}`;
}

/**
 * A tab's name, as it can be stored.
 *
 * Excel caps a sheet name at 31 characters; this is looser, but still capped — the name is drawn in
 * a tab, and a paragraph pasted into the rename box would push every other tab off the strip.
 */
export const CASE_SHEET_NAME_MAX = 60;

export function normalizeCaseSheetName(value: unknown, fallback = 'Sheet 1'): string {
  const name = String(value ?? '')
    // One line, one space between words: a tab is a single line of text.
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, CASE_SHEET_NAME_MAX);
  return name || fallback;
}

/**
 * The name a new tab gets: the first "Sheet n" the case is not already using.
 *
 * Counting the tabs instead would reuse a name as soon as one is deleted, leaving two tabs called
 * the same thing — which is the one way a handler cannot tell them apart.
 */
export function nextCaseSheetName(existing: Iterable<string>): string {
  const taken = new Set<string>();
  for (const name of existing) taken.add(normalizeCaseSheetName(name).toLowerCase());

  for (let n = 1; ; n += 1) {
    const candidate = `Sheet ${n}`;
    if (!taken.has(candidate.toLowerCase())) return candidate;
  }
}

/**
 * Applicants staff hid on these leads — they belong to another file and the AI must skip them.
 */
export async function fetchHiddenCaseHandlingApplicantKeys(
  supabase: SupabaseClient,
  args: { newLeadIds?: string[]; legacyLeadIds?: number[] },
): Promise<{
  byNewLead: Map<string, Set<string>>;
  byLegacyLead: Map<number, Set<string>>;
}> {
  const byNewLead = new Map<string, Set<string>>();
  const byLegacyLead = new Map<number, Set<string>>();
  const newLeadIds = [...new Set((args.newLeadIds ?? []).map((id) => String(id || '').trim()).filter(Boolean))];
  const legacyLeadIds = [
    ...new Set(
      (args.legacyLeadIds ?? []).filter((id): id is number => id != null && Number.isFinite(id)),
    ),
  ];
  if (!newLeadIds.length && !legacyLeadIds.length) return { byNewLead, byLegacyLead };

  try {
    let query = supabase
      .from('portal_hidden_case_handling_applicants')
      .select('new_lead_id, legacy_lead_id, applicant_key');
    if (newLeadIds.length && legacyLeadIds.length) {
      query = query.or(
        `new_lead_id.in.(${newLeadIds.join(',')}),legacy_lead_id.in.(${legacyLeadIds.join(',')})`,
      );
    } else if (newLeadIds.length) {
      query = query.in('new_lead_id', newLeadIds);
    } else {
      query = query.in('legacy_lead_id', legacyLeadIds);
    }
    const { data, error } = await query;
    if (error) throw error;
    for (const row of data ?? []) {
      const key = normalizeCaseHandlingApplicantKey(String((row as any).applicant_key || ''));
      if (!key) continue;
      const newLeadId = (row as any).new_lead_id ? String((row as any).new_lead_id) : '';
      const legacyLeadId =
        (row as any).legacy_lead_id != null ? Number((row as any).legacy_lead_id) : null;
      if (newLeadId) {
        const set = byNewLead.get(newLeadId) ?? new Set<string>();
        set.add(key);
        byNewLead.set(newLeadId, set);
      }
      if (legacyLeadId != null && Number.isFinite(legacyLeadId)) {
        const set = byLegacyLead.get(legacyLeadId) ?? new Set<string>();
        set.add(key);
        byLegacyLead.set(legacyLeadId, set);
      }
    }
  } catch (error) {
    console.warn('[CaseHandling] could not read hidden applicants for AI', error);
  }
  return { byNewLead, byLegacyLead };
}

function hiddenKeysForSheetLead(
  hidden: {
    byNewLead: Map<string, Set<string>>;
    byLegacyLead: Map<number, Set<string>>;
  },
  sheet: { newLeadId?: string | null; legacyLeadId?: number | null },
): Set<string> | undefined {
  if (sheet.newLeadId) return hidden.byNewLead.get(sheet.newLeadId);
  if (sheet.legacyLeadId != null) return hidden.byLegacyLead.get(sheet.legacyLeadId);
  return undefined;
}

function rowHasHiddenApplicant(
  cells: Array<{ value: string }>,
  hiddenKeys: Set<string> | undefined,
): boolean {
  if (!hiddenKeys?.size) return false;
  return cells.some((cell) => hiddenKeys.has(normalizeCaseHandlingApplicantKey(cell.value)));
}

/**
 * Every sheet the case has, in tab order.
 *
 * Records only — the cells of one sheet are fetched separately, when its tab is opened, so a case
 * with a dozen tabs does not pay for all of them to show the first.
 */
export async function fetchCaseSheets(
  supabase: SupabaseClient,
  identity: CaseSheetIdentity,
): Promise<CaseSheetRecord[]> {
  if (!hasCaseSheetIdentity(identity)) return [];

  let query = supabase.from('case_sheets').select(SHEET_COLUMNS);
  query = identity.newLeadId
    ? query.eq('new_lead_id', identity.newLeadId)
    : query.eq('legacy_lead_id', identity.legacyLeadId as number);

  const { data, error } = await query
    .order('tab_position', { ascending: true })
    // Ties go to whoever created theirs first, so the order is the same for everyone.
    .order('created_at', { ascending: true });
  if (error) throw error;

  return (data ?? []).map(toSheetRecord);
}

/**
 * Every tab of a case as text, for the AI.
 *
 * A separate read from the editor's, and a much lighter one: only the cells that have something in
 * them, only their text, and capped — the editor needs every cell and all its formatting, while a
 * prompt needs what the sheet says. One query across all the tabs rather than one per tab, because
 * this runs while someone waits for an answer.
 *
 * Returns an empty string when the case has no sheets, or when the tables are not there yet, so a
 * lead whose database is behind the code still gets its case file.
 */
export async function fetchCaseSheetsTextForAi(
  supabase: SupabaseClient,
  identity: CaseSheetIdentity,
): Promise<string> {
  if (!hasCaseSheetIdentity(identity)) return '';

  try {
    const sheets = await fetchCaseSheets(supabase, identity);
    if (sheets.length === 0) return '';

    const { data, error } = await supabase
      .from('case_sheet_cells')
      .select('sheet_id, row_index, col_index, value')
      .in(
        'sheet_id',
        sheets.map((sheet) => sheet.id),
      )
      // Formatting-only cells are stored with no text, and have nothing to say in a prompt.
      .neq('value', '')
      .order('sheet_id', { ascending: true })
      .order('row_index', { ascending: true })
      .order('col_index', { ascending: true })
      .limit(AI_CELL_LIMIT);

    if (error) throw error;

    const bySheet = new Map<string, CaseSheetAiCell[]>();
    for (const row of data ?? []) {
      const key = String((row as any).sheet_id ?? '');
      const cells = bySheet.get(key) ?? [];
      cells.push({
        rowIndex: Number((row as any).row_index),
        colIndex: Number((row as any).col_index),
        value: String((row as any).value ?? ''),
      });
      bySheet.set(key, cells);
    }

    const hidden = await fetchHiddenCaseHandlingApplicantKeys(supabase, {
      newLeadIds: identity.newLeadId ? [identity.newLeadId] : [],
      legacyLeadIds: identity.legacyLeadId != null ? [identity.legacyLeadId] : [],
    });
    const hiddenKeys =
      (identity.newLeadId && hidden.byNewLead.get(identity.newLeadId))
      || (identity.legacyLeadId != null ? hidden.byLegacyLead.get(identity.legacyLeadId) : undefined);

    return renderCaseSheetsForAi(
      omitHiddenApplicantRowsFromAiSheets(
        sheets.map((sheet) => ({
          name: sheet.name,
          rtl: sheet.rtl,
          columns: sheet.columns,
          updatedAt: sheet.updatedAt,
          cells: bySheet.get(sheet.id) ?? [],
        })),
        hiddenKeys,
      ),
    );
  } catch (error) {
    // Worth a line in the console, not worth failing a summary or an email over.
    console.warn('[CaseHandling] could not read the sheets for the AI case file', error);
    return '';
  }
}

/** Marks handlers type for "received / done" in Case Handling grids. */
export function isCaseSheetReceivedMark(value: unknown): boolean {
  const text = String(value ?? '').trim();
  if (!text) return false;
  if (/^(v|✓|✔|וי)$/i.test(text)) return true;
  // Hebrew handler shorthand: התקבל / התקבלה, alone or with a short source note.
  if (/^התקבל(ה)?(\s|$)/.test(text)) return true;
  if (/received\b/i.test(text) && text.length <= 40) return true;
  return false;
}

export function isCaseSheetNotRelevantMark(value: unknown): boolean {
  const text = String(value ?? '').trim();
  if (!text) return false;
  return /^(לא\s*רלוונטי|לא שייך|n\/?a|n\.a\.?|not\s*relevant|—|-)$/i.test(text);
}

export type CaseHandlingCellStatus = 'received' | 'outstanding' | 'not_relevant' | 'in_progress';

export function classifyCaseSheetCellStatus(value: unknown): CaseHandlingCellStatus {
  const text = String(value ?? '').replace(/\s+/g, ' ').trim();
  if (!text) return 'outstanding';
  if (isCaseSheetNotRelevantMark(text)) return 'not_relevant';
  if (isCaseSheetReceivedMark(text)) return 'received';
  // Long dated notes often end with התקבל / הסתיים — still a status write-up, not "empty".
  if (/הסתיים|סיים\s*טיפול|completed|done\b/i.test(text)) return 'received';
  return 'in_progress';
}

function escapeIlikePattern(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/%/g, '\\%').replace(/_/g, '\\_');
}

function isLetterColumnTitle(title: string, colIndex: number): boolean {
  return String(title || '').trim() === columnLabel(colIndex);
}

/**
 * Uploaded workbooks often keep A/B/C in `case_sheets.columns` and put the real Hebrew/English
 * labels in row 0. Prefer that header row so chat does not report "column P" as a missing document.
 */
export function resolveCaseSheetColumnsForAi(
  storedColumns: string[],
  headerCells: Array<{ colIndex: number; value: string }>,
): string[] {
  const fromHeader = new Map<number, string>();
  let widest = Math.max(0, storedColumns.length);
  for (const cell of headerCells) {
    const col = Number(cell.colIndex);
    if (!Number.isInteger(col) || col < 0) continue;
    const text = String(cell.value ?? '').replace(/\s+/g, ' ').trim();
    if (!text) continue;
    fromHeader.set(col, text);
    widest = Math.max(widest, col + 1);
  }

  return Array.from({ length: widest }, (_, col) => {
    const header = fromHeader.get(col);
    if (header) return header;
    const stored = String(storedColumns[col] ?? '').trim();
    if (stored && stored !== columnLabel(col)) return stored;
    return columnLabel(col);
  });
}

function sheetColumnTitle(columns: string[], colIndex: number): string {
  const named = String(columns[colIndex] ?? '').trim();
  return named || columnLabel(colIndex) || `col ${colIndex + 1}`;
}

export type CaseHandlingDocumentCell = {
  column: string;
  colIndex: number;
  value: string;
  status: CaseHandlingCellStatus;
};

/**
 * One matched Case Handling row for the AI: lead link + that applicant's document cells.
 *
 * Sheets are freeform, so this keeps the matched cell and every other filled (or empty named)
 * column on the same row rather than inventing a rigid applicant schema.
 */
export function summarizeMatchedCaseSheetRow(args: {
  columns: string[];
  cells: Array<{ colIndex: number; value: string }>;
  matchedColIndex: number;
  documentFilter?: string;
}): {
  matchedColumn: string;
  matchedValue: string;
  documents: CaseHandlingDocumentCell[];
  received: string[];
  outstanding: string[];
  notRelevant: string[];
} {
  const byCol = new Map<number, string>();
  let widest = 0;
  for (const cell of args.cells) {
    const col = Number(cell.colIndex);
    if (!Number.isInteger(col) || col < 0) continue;
    byCol.set(col, String(cell.value ?? '').replace(/\s+/g, ' ').trim());
    widest = Math.max(widest, col + 1);
  }
  // Only stretch to stored/header width when those labels are real document names — not A…Z padding.
  for (let col = 0; col < args.columns.length; col += 1) {
    if (!isLetterColumnTitle(sheetColumnTitle(args.columns, col), col)) {
      widest = Math.max(widest, col + 1);
    }
  }

  const matchedValue = byCol.get(args.matchedColIndex) ?? '';
  const matchedColumn = sheetColumnTitle(args.columns, args.matchedColIndex);
  const filter = String(args.documentFilter ?? '')
    .trim()
    .toLowerCase();

  const documents: CaseHandlingDocumentCell[] = [];
  for (let col = 0; col < widest; col += 1) {
    if (col === args.matchedColIndex) continue;
    const column = sheetColumnTitle(args.columns, col);
    const value = byCol.get(col) ?? '';
    const letterOnly = isLetterColumnTitle(column, col);
    // Empty A/B/C… columns are spreadsheet padding, not outstanding documents.
    if (!value && letterOnly) continue;
    // Empty cells only count when the column has a real header (e.g. תעודת לידה).
    if (!value && !letterOnly) {
      // keep — outstanding
    } else if (!value) {
      continue;
    }
    if (filter) {
      const hay = `${column} ${value}`.toLowerCase();
      if (!hay.includes(filter)) continue;
    }
    documents.push({
      column,
      colIndex: col,
      value,
      status: classifyCaseSheetCellStatus(value),
    });
  }

  return {
    matchedColumn,
    matchedValue,
    documents,
    received: documents.filter((d) => d.status === 'received').map((d) => d.column),
    outstanding: documents.filter((d) => d.status === 'outstanding').map((d) => d.column),
    notRelevant: documents.filter((d) => d.status === 'not_relevant').map((d) => d.column),
  };
}

export type CaseHandlingSearchHit = {
  leadId: string;
  leadNumber: string;
  leadName: string;
  isLegacy: boolean;
  stage: string;
  sheetId: string;
  sheetName: string;
  rowNumber: number;
  matchedColumn: string;
  matchedValue: string;
  documents: CaseHandlingDocumentCell[];
  received: string[];
  outstanding: string[];
  notRelevant: string[];
  /** True when the sheet value was a close spelling, not an exact substring. */
  fuzzy?: boolean;
  matchScore?: number;
};

const CASE_HANDLING_SEARCH_CELL_LIMIT = 120;
const CASE_HANDLING_SEARCH_HIT_LIMIT = 12;
const CASE_HANDLING_FUZZY_CANDIDATE_LIMIT = 240;
const CASE_HANDLING_FUZZY_MIN_SCORE = 58;
/** Shared with the full-case AI read — enough cells to rebuild matched rows. */
const AI_CELL_LIMIT = 6000;

export type CaseHandlingCellHit = {
  sheetId: string;
  rowIndex: number;
  colIndex: number;
  value: string;
  fuzzy: boolean;
  score: number;
};

/** Compact applicant→lead hit for Header typeahead (no full document summary). */
export type HeaderCaseHandlingApplicantHit = {
  leadId: string;
  leadNumber: string;
  leadName: string;
  leadType: 'legacy' | 'new';
  matchedApplicant: string;
  matchKind: 'case_handling_applicant';
  fuzzy: boolean;
  stage: string;
  email: string;
  phone: string;
  mobile: string;
  status: string | number | null;
};

function normalizeCaseHandlingName(value: string): string {
  return String(value || '')
    .toLowerCase()
    .replace(/[?؟!.,;:!'"()[\]{}]/g, ' ')
    .replace(/[^a-z0-9\u0590-\u05ff]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function caseHandlingNameTokens(value: string): string[] {
  return normalizeCaseHandlingName(value)
    .split(' ')
    .filter((token) => token.length >= 2);
}

function caseHandlingLevenshtein(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  const row = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i += 1) {
    let prev = i - 1;
    row[0] = i;
    for (let j = 1; j <= b.length; j += 1) {
      const current = row[j];
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      row[j] = Math.min(row[j] + 1, row[j - 1] + 1, prev + cost);
      prev = current;
    }
  }
  return row[b.length];
}

function caseHandlingTokenSimilarity(queryToken: string, nameToken: string): number {
  if (!queryToken || !nameToken) return 0;
  if (queryToken === nameToken) return 1;
  if (nameToken.startsWith(queryToken) || queryToken.startsWith(nameToken)) {
    const shorter = Math.min(queryToken.length, nameToken.length);
    const longer = Math.max(queryToken.length, nameToken.length);
    return shorter / longer >= 0.7 ? 0.92 : 0.78;
  }
  const maxLen = Math.max(queryToken.length, nameToken.length);
  if (maxLen < 3) return 0;
  const distance = caseHandlingLevenshtein(queryToken, nameToken);
  const allowed = maxLen <= 5 ? 1 : maxLen <= 8 ? 2 : 3;
  if (distance > allowed) return 0;
  return Math.max(0, 1 - distance / maxLen);
}

/**
 * Score a sheet cell against a typed applicant name (typos / missing letters allowed).
 *
 * 0–100. Used when an exact `ilike` miss would otherwise say the person is not in Case Handling.
 */
export function scoreCaseHandlingNameMatch(query: string, candidate: string): number {
  const q = normalizeCaseHandlingName(query);
  const name = normalizeCaseHandlingName(candidate);
  if (!q || !name) return 0;
  if (name === q) return 100;
  if (name.includes(q) || q.includes(name)) {
    const shorter = Math.min(q.length, name.length);
    const longer = Math.max(q.length, name.length);
    return Math.round(88 + (12 * shorter) / longer);
  }

  const queryTokens = caseHandlingNameTokens(q);
  const nameTokens = caseHandlingNameTokens(name);
  if (queryTokens.length === 0 || nameTokens.length === 0) return 0;

  let tokenScore = 0;
  let matchedTokens = 0;
  for (const queryToken of queryTokens) {
    let best = 0;
    for (const nameToken of nameTokens) {
      best = Math.max(best, caseHandlingTokenSimilarity(queryToken, nameToken));
    }
    if (best >= 0.78) matchedTokens += 1;
    tokenScore += best;
  }
  tokenScore = (tokenScore / queryTokens.length) * 70;

  const maxLen = Math.max(q.length, name.length);
  const fullDistance = caseHandlingLevenshtein(q, name);
  const fullScore = Math.max(0, 1 - fullDistance / maxLen) * 30;
  const coverageBonus = matchedTokens >= Math.min(2, queryTokens.length) ? 8 : 0;
  const score = Math.min(100, Math.round(tokenScore + fullScore + coverageBonus));
  if (matchedTokens < Math.min(2, queryTokens.length) && score < 85) return 0;
  return score;
}

async function fetchCaseHandlingCellsByIlike(
  supabase: SupabaseClient,
  pattern: string,
  limit: number,
): Promise<Array<{ sheet_id: string; row_index: number; col_index: number; value: string }>> {
  const { data, error } = await supabase
    .from('case_sheet_cells')
    .select('sheet_id, row_index, col_index, value')
    .ilike('value', pattern)
    .neq('value', '')
    .order('updated_at', { ascending: false })
    .limit(limit);
  if (error) throw error;
  return (data ?? []) as Array<{
    sheet_id: string;
    row_index: number;
    col_index: number;
    value: string;
  }>;
}

/**
 * Expand a typed token so PostgREST `ilike` can still pull close spellings
 * (e.g. schatiel → shatiel via single-letter deletion).
 */
function caseHandlingFuzzyIlikeVariants(token: string): string[] {
  const normalized = normalizeCaseHandlingName(token).replace(/\s+/g, '');
  if (normalized.length < 3) return [];

  const variants = new Set<string>([normalized]);

  // Single-character deletions catch extra typed letters (schatiel → shatiel).
  if (normalized.length >= 4) {
    for (let i = 0; i < normalized.length; i += 1) {
      variants.add(normalized.slice(0, i) + normalized.slice(i + 1));
    }
  }

  // Adjacent swaps catch common typos (shtail ↔ shatil).
  if (normalized.length >= 4) {
    for (let i = 0; i < normalized.length - 1; i += 1) {
      const chars = normalized.split('');
      const tmp = chars[i];
      chars[i] = chars[i + 1];
      chars[i + 1] = tmp;
      variants.add(chars.join(''));
    }
  }

  // Solid prefix so a half-typed surname still reaches the sheet cell.
  if (normalized.length >= 5) {
    variants.add(normalized.slice(0, Math.max(4, normalized.length - 2)));
  }

  return [...variants].filter((value) => value.length >= 3).slice(0, 10);
}

/**
 * When the full typed name misses, pull candidates by the strongest tokens and keep close spellings.
 */
async function fetchCaseHandlingFuzzyNameCells(
  supabase: SupabaseClient,
  query: string,
  limit: number,
): Promise<CaseHandlingCellHit[]> {
  const tokens = caseHandlingNameTokens(query)
    .filter((token) => token.length >= 3)
    .sort((a, b) => b.length - a.length)
    .slice(0, 3);
  if (tokens.length === 0) return [];

  const ilikeTerms = new Set<string>();
  for (const token of tokens) {
    for (const variant of caseHandlingFuzzyIlikeVariants(token)) {
      ilikeTerms.add(`value.ilike.%${escapeIlikePattern(variant)}%`);
    }
  }
  // Cap OR clauses — PostgREST URL length / planner cost.
  const orFilter = [...ilikeTerms].slice(0, 24).join(',');
  if (!orFilter) return [];

  const { data, error } = await supabase
    .from('case_sheet_cells')
    .select('sheet_id, row_index, col_index, value')
    .or(orFilter)
    .neq('value', '')
    .order('updated_at', { ascending: false })
    .limit(CASE_HANDLING_FUZZY_CANDIDATE_LIMIT);
  if (error) throw error;

  const bestByRow = new Map<string, CaseHandlingCellHit>();
  for (const row of data ?? []) {
    const sheetId = String((row as any).sheet_id ?? '');
    const rowIndex = Number((row as any).row_index);
    if (!sheetId || !Number.isInteger(rowIndex) || rowIndex <= 0) continue;
    const value = String((row as any).value ?? '');
    const score = scoreCaseHandlingNameMatch(query, value);
    if (score < CASE_HANDLING_FUZZY_MIN_SCORE) continue;
    const key = `${sheetId}:${rowIndex}`;
    const prev = bestByRow.get(key);
    if (prev && prev.score >= score) continue;
    bestByRow.set(key, {
      sheetId,
      rowIndex,
      colIndex: Number((row as any).col_index),
      value,
      // Always a fuzzy path hit — exact substring search already missed.
      fuzzy: true,
      score,
    });
  }

  return [...bestByRow.values()]
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);
}

/**
 * Shared exact → fuzzy cell lookup used by chat (`search_case_handling`) and Header typeahead.
 * Skips row 0 (header / document titles). One hit per sheet+row.
 */
export async function findCaseHandlingNameCellHits(
  supabase: SupabaseClient,
  query: string,
  options: {
    limit?: number;
    cellLimit?: number;
    /** Fuzzy token path — for applicant names, not document-text searches. */
    allowFuzzy?: boolean;
  } = {},
): Promise<{ hits: CaseHandlingCellHit[]; fuzzy: boolean }> {
  const trimmed = String(query || '').replace(/\s+/g, ' ').trim();
  const hitLimit = Math.min(
    CASE_HANDLING_SEARCH_HIT_LIMIT,
    Math.max(1, Number(options.limit) || CASE_HANDLING_SEARCH_HIT_LIMIT),
  );
  const cellLimit = Math.min(
    CASE_HANDLING_SEARCH_CELL_LIMIT,
    Math.max(hitLimit, Number(options.cellLimit) || CASE_HANDLING_SEARCH_CELL_LIMIT),
  );
  const allowFuzzy = options.allowFuzzy !== false;

  if (trimmed.length < 2) return { hits: [], fuzzy: false };

  const hits: CaseHandlingCellHit[] = [];
  const seen = new Set<string>();
  const pushMatch = (hit: CaseHandlingCellHit) => {
    const key = `${hit.sheetId}:${hit.rowIndex}`;
    if (seen.has(key)) return;
    seen.add(key);
    hits.push(hit);
  };

  // Run exact + fuzzy together when fuzzy is allowed — Header soft-timeouts are tight,
  // and misspelled surnames never hit the exact `ilike` path (schatiel vs shatiel).
  if (allowFuzzy) {
    const [matchedCells, fuzzyHits] = await Promise.all([
      fetchCaseHandlingCellsByIlike(
        supabase,
        `%${escapeIlikePattern(trimmed)}%`,
        cellLimit,
      ),
      fetchCaseHandlingFuzzyNameCells(supabase, trimmed, hitLimit),
    ]);

    for (const row of matchedCells) {
      const sheetId = String(row.sheet_id ?? '');
      const rowIndex = Number(row.row_index);
      if (!sheetId || !Number.isInteger(rowIndex) || rowIndex <= 0) continue;
      pushMatch({
        sheetId,
        rowIndex,
        colIndex: Number(row.col_index),
        value: String(row.value ?? ''),
        fuzzy: false,
        score: 100,
      });
      if (hits.length >= hitLimit) break;
    }

    let usedFuzzy = false;
    if (hits.length < hitLimit) {
      for (const hit of fuzzyHits) {
        const before = hits.length;
        pushMatch(hit);
        if (hits.length > before) usedFuzzy = true;
        if (hits.length >= hitLimit) break;
      }
    }

    return { hits, fuzzy: usedFuzzy || (hits.length === 0 && fuzzyHits.length === 0) };
  }

  const matchedCells = await fetchCaseHandlingCellsByIlike(
    supabase,
    `%${escapeIlikePattern(trimmed)}%`,
    cellLimit,
  );
  for (const row of matchedCells) {
    const sheetId = String(row.sheet_id ?? '');
    const rowIndex = Number(row.row_index);
    if (!sheetId || !Number.isInteger(rowIndex) || rowIndex <= 0) continue;
    pushMatch({
      sheetId,
      rowIndex,
      colIndex: Number(row.col_index),
      value: String(row.value ?? ''),
      fuzzy: false,
      score: 100,
    });
    if (hits.length >= hitLimit) break;
  }

  return { hits, fuzzy: false };
}

const HEADER_CASE_HANDLING_HIT_LIMIT = 5;
const HEADER_CASE_HANDLING_CELL_LIMIT = 40;
/** Fuzzy needs exact miss + variant ilike + sheet/lead resolve — 400ms was cutting this off. */
const HEADER_CASE_HANDLING_TIMEOUT_MS = 1200;

function withSoftTimeout<T>(promise: Promise<T>, ms: number, fallback: T): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    promise.finally(() => {
      if (timer) clearTimeout(timer);
    }),
    new Promise<T>((resolve) => {
      timer = setTimeout(() => resolve(fallback), ms);
    }),
  ]);
}

/**
 * Fast Case Handling applicant → lead lookup for Header typeahead.
 * Caps results and soft-times out so typing stays snappy.
 */
export async function searchCaseHandlingApplicantsForHeader(
  supabase: SupabaseClient,
  query: string,
  options: { limit?: number; timeoutMs?: number } = {},
): Promise<HeaderCaseHandlingApplicantHit[]> {
  const trimmed = String(query || '')
    .replace(/[?؟!]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (trimmed.length < 2) return [];

  const hitLimit = Math.min(
    HEADER_CASE_HANDLING_HIT_LIMIT,
    Math.max(1, Number(options.limit) || HEADER_CASE_HANDLING_HIT_LIMIT),
  );
  const timeoutMs = Math.max(
    100,
    Number(options.timeoutMs) || HEADER_CASE_HANDLING_TIMEOUT_MS,
  );

  const run = async (): Promise<HeaderCaseHandlingApplicantHit[]> => {
    const { hits: cellHits } = await findCaseHandlingNameCellHits(supabase, trimmed, {
      limit: hitLimit,
      cellLimit: HEADER_CASE_HANDLING_CELL_LIMIT,
      allowFuzzy: true,
    });
    if (cellHits.length === 0) return [];

    const sheetIds = [...new Set(cellHits.map((hit) => hit.sheetId))];
    const { data: sheets, error: sheetError } = await supabase
      .from('case_sheets')
      .select('id, new_lead_id, legacy_lead_id')
      .in('id', sheetIds);
    if (sheetError) throw sheetError;

    const sheetById = new Map(
      (sheets ?? []).map((sheet: any) => [
        String(sheet.id),
        {
          newLeadId: sheet.new_lead_id ? String(sheet.new_lead_id) : null,
          legacyLeadId: sheet.legacy_lead_id != null ? Number(sheet.legacy_lead_id) : null,
        },
      ]),
    );

    const newLeadIds = [
      ...new Set(
        [...sheetById.values()]
          .map((s) => s.newLeadId)
          .filter((id): id is string => Boolean(id)),
      ),
    ];
    const legacyLeadIds = [
      ...new Set(
        [...sheetById.values()]
          .map((s) => s.legacyLeadId)
          .filter((id): id is number => id != null && Number.isFinite(id)),
      ),
    ];

    const leadByKey = new Map<
      string,
      {
        leadId: string;
        leadNumber: string;
        leadName: string;
        leadType: 'legacy' | 'new';
        stage: string;
        email: string;
        phone: string;
        mobile: string;
        status: string | number | null;
      }
    >();

    if (newLeadIds.length > 0) {
      const { data, error } = await supabase
        .from('leads')
        .select('id, name, lead_number, stage, email, phone, mobile, status')
        .in('id', newLeadIds);
      if (error) throw error;
      for (const row of data ?? []) {
        const id = String((row as any).id);
        leadByKey.set(`new:${id}`, {
          leadId: id,
          leadNumber: String((row as any).lead_number || '').trim() || id,
          leadName: String((row as any).name || '').trim() || '—',
          leadType: 'new',
          stage: String((row as any).stage || '').trim(),
          email: String((row as any).email || '').trim(),
          phone: String((row as any).phone || '').trim(),
          mobile: String((row as any).mobile || '').trim(),
          status: (row as any).status ?? null,
        });
      }
    }

    if (legacyLeadIds.length > 0) {
      const { data, error } = await supabase
        .from('leads_lead')
        .select('id, name, lead_number, stage, email, phone, mobile, status')
        .in('id', legacyLeadIds);
      if (error) throw error;
      for (const row of data ?? []) {
        const id = String((row as any).id);
        leadByKey.set(`legacy:${id}`, {
          leadId: id,
          leadNumber: String((row as any).lead_number || '').trim() || id,
          leadName: String((row as any).name || '').trim() || '—',
          leadType: 'legacy',
          stage: String((row as any).stage || '').trim(),
          email: String((row as any).email || '').trim(),
          phone: String((row as any).phone || '').trim(),
          mobile: String((row as any).mobile || '').trim(),
          status: (row as any).status ?? null,
        });
      }
    }

    const hiddenApplicants = await fetchHiddenCaseHandlingApplicantKeys(supabase, {
      newLeadIds,
      legacyLeadIds,
    });

    const out: HeaderCaseHandlingApplicantHit[] = [];
    const seenLeads = new Set<string>();
    for (const cell of cellHits) {
      const sheet = sheetById.get(cell.sheetId);
      if (!sheet) continue;
      const hiddenKeys = hiddenKeysForSheetLead(hiddenApplicants, sheet);
      if (hiddenKeys?.has(normalizeCaseHandlingApplicantKey(cell.value))) continue;
      const lead =
        (sheet.newLeadId && leadByKey.get(`new:${sheet.newLeadId}`)) ||
        (sheet.legacyLeadId != null && leadByKey.get(`legacy:${sheet.legacyLeadId}`)) ||
        null;
      if (!lead) continue;
      const leadKey = `${lead.leadType}:${lead.leadId}`;
      if (seenLeads.has(leadKey)) continue;
      seenLeads.add(leadKey);
      out.push({
        leadId: lead.leadId,
        leadNumber: lead.leadNumber,
        leadName: lead.leadName,
        leadType: lead.leadType,
        matchedApplicant: cell.value,
        matchKind: 'case_handling_applicant',
        fuzzy: cell.fuzzy,
        stage: lead.stage,
        email: lead.email,
        phone: lead.phone,
        mobile: lead.mobile,
        status: lead.status,
      });
      if (out.length >= hitLimit) break;
    }
    return out;
  };

  try {
    return await withSoftTimeout(run(), timeoutMs, []);
  } catch (error) {
    console.warn('[Header search] case handling applicants failed', error);
    return [];
  }
}

/**
 * Find Case Handling sheet rows that mention a person (or document text) across every lead.
 *
 * Chat needs this when someone names an applicant from an uploaded workbook without knowing the
 * lead number — `get_lead_case_file` only works once the lead is already known.
 */
export async function searchCaseHandlingForAi(
  supabase: SupabaseClient,
  args: { name?: string; document?: string; limit?: number },
): Promise<{ query: string; hits: CaseHandlingSearchHit[]; note?: string; fuzzy?: boolean }> {
  const name = String(args.name ?? '')
    .replace(/[?؟!]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const document = String(args.document ?? '')
    .replace(/\s+/g, ' ')
    .trim();
  const query = name || document;
  if (query.length < 2) {
    return { query, hits: [], note: 'Need at least 2 characters to search Case Handling sheets.' };
  }

  const hitLimit = Math.min(
    CASE_HANDLING_SEARCH_HIT_LIMIT,
    Math.max(1, Number(args.limit) || CASE_HANDLING_SEARCH_HIT_LIMIT),
  );

  const { hits: cellHits, fuzzy: fuzzySearch } = await findCaseHandlingNameCellHits(
    supabase,
    query,
    {
      limit: hitLimit,
      cellLimit: CASE_HANDLING_SEARCH_CELL_LIMIT,
      // Document-text searches stay exact; applicant names may fuzzy-match.
      allowFuzzy: Boolean(name),
    },
  );

  const rowKeys: string[] = [];
  const firstMatchByRow = new Map<string, CaseHandlingCellHit>();
  for (const hit of cellHits) {
    const key = `${hit.sheetId}:${hit.rowIndex}`;
    if (firstMatchByRow.has(key)) continue;
    firstMatchByRow.set(key, hit);
    rowKeys.push(key);
  }

  if (firstMatchByRow.size === 0) {
    return {
      query,
      hits: [],
      fuzzy: fuzzySearch,
      note: fuzzySearch
        ? 'No close Case Handling name matches. Try another spelling or a lead number.'
        : 'No Case Handling cells matched that name.',
    };
  }

  const sheetIds = [...new Set([...firstMatchByRow.values()].map((m) => m.sheetId))];
  const { data: sheets, error: sheetError } = await supabase
    .from('case_sheets')
    .select('id, name, columns, new_lead_id, legacy_lead_id')
    .in('id', sheetIds);
  if (sheetError) throw sheetError;

  const sheetById = new Map(
    (sheets ?? []).map((sheet: any) => [
      String(sheet.id),
      {
        id: String(sheet.id),
        name: String(sheet.name ?? 'Case Handling'),
        columns: Array.isArray(sheet.columns) ? sheet.columns.map((c: unknown) => String(c ?? '')) : [],
        newLeadId: sheet.new_lead_id ? String(sheet.new_lead_id) : null,
        legacyLeadId: sheet.legacy_lead_id != null ? Number(sheet.legacy_lead_id) : null,
      },
    ]),
  );

  const matchedRowIndexes = new Set(
    [...firstMatchByRow.values()].map((m) => `${m.sheetId}:${m.rowIndex}`),
  );
  const rowIndexList = [
    ...new Set([0, ...[...firstMatchByRow.values()].map((m) => m.rowIndex)]),
  ];
  const { data: rowCells, error: rowError } = await supabase
    .from('case_sheet_cells')
    .select('sheet_id, row_index, col_index, value')
    .in('sheet_id', sheetIds)
    .in('row_index', rowIndexList)
    .limit(AI_CELL_LIMIT);
  if (rowError) throw rowError;

  const cellsByRow = new Map<string, Array<{ colIndex: number; value: string }>>();
  const headerCellsBySheet = new Map<string, Array<{ colIndex: number; value: string }>>();
  for (const cell of rowCells ?? []) {
    const sheetId = String((cell as any).sheet_id ?? '');
    const rowIndex = Number((cell as any).row_index);
    const entry = {
      colIndex: Number((cell as any).col_index),
      value: String((cell as any).value ?? ''),
    };
    if (rowIndex === 0) {
      const headers = headerCellsBySheet.get(sheetId) ?? [];
      headers.push(entry);
      headerCellsBySheet.set(sheetId, headers);
      continue;
    }
    const key = `${sheetId}:${rowIndex}`;
    if (!matchedRowIndexes.has(key)) continue;
    const list = cellsByRow.get(key) ?? [];
    list.push(entry);
    cellsByRow.set(key, list);
  }

  for (const [sheetId, sheet] of sheetById) {
    sheet.columns = resolveCaseSheetColumnsForAi(
      sheet.columns,
      headerCellsBySheet.get(sheetId) ?? [],
    );
  }

  const newLeadIds = [
    ...new Set(
      [...sheetById.values()]
        .map((s) => s.newLeadId)
        .filter((id): id is string => Boolean(id)),
    ),
  ];
  const legacyLeadIds = [
    ...new Set(
      [...sheetById.values()]
        .map((s) => s.legacyLeadId)
        .filter((id): id is number => id != null && Number.isFinite(id)),
    ),
  ];

  const leadByKey = new Map<
    string,
    { leadId: string; leadNumber: string; leadName: string; isLegacy: boolean; stage: string }
  >();

  if (newLeadIds.length > 0) {
    const { data, error } = await supabase
      .from('leads')
      .select('id, name, lead_number, stage')
      .in('id', newLeadIds);
    if (error) throw error;
    for (const row of data ?? []) {
      const id = String((row as any).id);
      leadByKey.set(`new:${id}`, {
        leadId: id,
        leadNumber: String((row as any).lead_number || '').trim() || id,
        leadName: String((row as any).name || '').trim() || '—',
        isLegacy: false,
        stage: String((row as any).stage || '').trim(),
      });
    }
  }

  if (legacyLeadIds.length > 0) {
    const { data, error } = await supabase
      .from('leads_lead')
      .select('id, name, lead_number, stage')
      .in('id', legacyLeadIds);
    if (error) throw error;
    for (const row of data ?? []) {
      const id = String((row as any).id);
      leadByKey.set(`legacy:${id}`, {
        leadId: `legacy_${id}`,
        leadNumber: String((row as any).lead_number || '').trim() || id,
        leadName: String((row as any).name || '').trim() || '—',
        isLegacy: true,
        stage: String((row as any).stage || '').trim(),
      });
    }
  }

  const hiddenApplicants = await fetchHiddenCaseHandlingApplicantKeys(supabase, {
    newLeadIds,
    legacyLeadIds,
  });

  const hits: CaseHandlingSearchHit[] = [];
  let skippedHidden = 0;
  for (const key of rowKeys) {
    const match = firstMatchByRow.get(key);
    if (!match) continue;
    const sheet = sheetById.get(match.sheetId);
    if (!sheet) continue;

    const lead =
      (sheet.newLeadId && leadByKey.get(`new:${sheet.newLeadId}`)) ||
      (sheet.legacyLeadId != null && leadByKey.get(`legacy:${sheet.legacyLeadId}`)) ||
      null;
    if (!lead) continue;

    const hiddenKeys = hiddenKeysForSheetLead(hiddenApplicants, sheet);
    const rowCells = cellsByRow.get(key) ?? [{ colIndex: match.colIndex, value: match.value }];
    if (
      rowHasHiddenApplicant(rowCells, hiddenKeys)
      || (hiddenKeys?.has(normalizeCaseHandlingApplicantKey(match.value)) ?? false)
    ) {
      skippedHidden += 1;
      continue;
    }

    const summary = summarizeMatchedCaseSheetRow({
      columns: sheet.columns,
      cells: rowCells,
      matchedColIndex: match.colIndex,
      documentFilter: document && name ? document : undefined,
    });

    hits.push({
      leadId: lead.leadId,
      leadNumber: lead.leadNumber,
      leadName: lead.leadName,
      isLegacy: lead.isLegacy,
      stage: lead.stage,
      sheetId: sheet.id,
      sheetName: sheet.name,
      rowNumber: match.rowIndex + 1,
      matchedColumn: summary.matchedColumn,
      matchedValue: summary.matchedValue || match.value,
      documents: summary.documents,
      received: summary.received,
      outstanding: summary.outstanding,
      notRelevant: summary.notRelevant,
      fuzzy: match.fuzzy,
      matchScore: match.score,
    });
  }

  const fuzzyHits = hits.filter((hit) => hit.fuzzy);
  return {
    query,
    hits,
    fuzzy: fuzzySearch || fuzzyHits.length > 0,
    note:
      hits.length === 0
        ? skippedHidden > 0
          ? 'That applicant is hidden on the matching Case Handling sheet(s) because they belong to another lead. Ignore them for those files. Do not treat them as an applicant there.'
          : 'Matched cells were found but no linked lead could be resolved.'
        : fuzzyHits.length > 0
          ? `Close name match (spelling differed). Sheet has: ${fuzzyHits
              .map((hit) => hit.matchedValue)
              .filter(Boolean)
              .slice(0, 3)
              .join('; ')}. Mention the sheet spelling in one short sentence.`
          : hits.length >= hitLimit
            ? `Showing the first ${hits.length} matches. Narrow the name if needed.`
            : undefined,
  };
}

/**
 * Every cell for a sheet, paged.
 *
 * Supabase caps a response at 1000 rows by default, and a modest 40-column sheet passes that inside
 * 25 rows — without paging a handler would silently lose the bottom of their own spreadsheet.
 */
const CELL_PAGE_SIZE = 1000;

export async function fetchCaseSheetGrid(
  supabase: SupabaseClient,
  sheet: CaseSheetRecord,
): Promise<CaseSheetGrid> {
  const rows: CaseSheetStoredCell[] = [];

  for (let page = 0; ; page += 1) {
    const from = page * CELL_PAGE_SIZE;
    const { data, error } = await supabase
      .from('case_sheet_cells')
      .select(
        'row_index, col_index, value, bold, italic, underline, highlight, text_color, font_size, align, border_top, border_right, border_bottom, border_left',
      )
      .eq('sheet_id', sheet.id)
      .order('row_index', { ascending: true })
      .order('col_index', { ascending: true })
      .range(from, from + CELL_PAGE_SIZE - 1);

    if (error) throw error;
    rows.push(...(data ?? []));
    if (!data || data.length < CELL_PAGE_SIZE) break;
  }

  return gridFromStoredCells(sheet.columns, sheet.rowCount, rows, {
    rtl: sheet.rtl,
    rowColors: sheet.rowColors,
    columnColors: sheet.columnColors,
    rowHeights: sheet.rowHeights,
    columnWidths: sheet.columnWidths,
  });
}

export async function createCaseSheet(
  supabase: SupabaseClient,
  params: {
    identity: CaseSheetIdentity;
    grid: CaseSheetGrid;
    name?: string;
    tabPosition?: number;
    sourceFilename?: string | null;
    actor?: string | null;
  },
): Promise<CaseSheetWithGrid> {
  if (!hasCaseSheetIdentity(params.identity)) {
    throw new Error('Cannot create a case sheet without a lead');
  }

  const actor = params.actor ?? null;
  const { data, error } = await supabase
    .from('case_sheets')
    .insert({
      new_lead_id: params.identity.newLeadId,
      legacy_lead_id: params.identity.legacyLeadId,
      name: normalizeCaseSheetName(params.name),
      tab_position: params.tabPosition ?? 0,
      columns: params.grid.columns,
      row_count: params.grid.rowCount,
      source_filename: params.sourceFilename ?? null,
      rtl: params.grid.rtl,
      row_colors: bandMapToRecord(params.grid.rowColors),
      row_heights: sizeMapToRecord(params.grid.rowHeights),
      column_widths: sizeMapToRecord(params.grid.columnWidths),
      column_colors: bandMapToRecord(params.grid.columnColors),
      created_by: actor,
      updated_by: actor,
    })
    .select(SHEET_COLUMNS)
    .single();

  if (error) throw error;
  const sheet = toSheetRecord(data);

  // An imported workbook arrives with its cells already filled in, so they go down with the sheet.
  const addresses = new Set([...params.grid.cells.keys(), ...params.grid.formats.keys()]);
  const changes: CaseSheetCellChange[] = [...addresses].map((key) => {
    const [row, col] = key.split(':');
    return {
      rowIndex: Number(row),
      colIndex: Number(col),
      value: params.grid.cells.get(key) ?? '',
      format: params.grid.formats.get(key) ?? null,
    };
  });

  if (changes.length > 0) {
    await saveCaseSheetCells(supabase, sheet.id, changes, actor);
  }

  return { sheet, grid: params.grid };
}

/**
 * Writes changed cells.
 *
 * Chunked because an imported workbook can be thousands of cells, and a single request that large
 * is the one most likely to hit a statement timeout.
 */
const CELL_WRITE_CHUNK = 500;

export async function saveCaseSheetCells(
  supabase: SupabaseClient,
  sheetId: string,
  changes: CaseSheetCellChange[],
  actor: string | null,
): Promise<void> {
  const rows = buildCaseSheetCellRows(sheetId, changes, actor);

  for (let i = 0; i < rows.length; i += CELL_WRITE_CHUNK) {
    const { error } = await supabase
      .from('case_sheet_cells')
      .upsert(rows.slice(i, i + CELL_WRITE_CHUNK), {
        onConflict: 'sheet_id,row_index,col_index',
      });
    if (error) throw error;
  }
}

/**
 * Saves the sheet's headers and height.
 *
 * Separate from the cells because this is the one part of the sheet that is genuinely a shared
 * document: renaming a column is a whole-sheet change, not a per-cell one.
 */
export async function saveCaseSheetShape(
  supabase: SupabaseClient,
  sheetId: string,
  grid: CaseSheetGrid,
  actor: string | null,
): Promise<void> {
  const { rows } = usedBounds(grid);
  const { error } = await supabase
    .from('case_sheets')
    .update({
      columns: grid.columns,
      // Never record fewer rows than there are cells, or reloading would hide them.
      row_count: Math.max(grid.rowCount, rows),
      rtl: grid.rtl,
      /*
       * The whole map goes each time, so two handlers painting different rows inside the same save
       * window will leave only the later one's colour. A row colour is cosmetic and trivially
       * reapplied, which is why it is not worth a row per band to avoid.
       */
      row_colors: bandMapToRecord(grid.rowColors),
      column_colors: bandMapToRecord(grid.columnColors),
      /* Same wholesale replacement as the colours, and cosmetic in the same way. */
      row_heights: sizeMapToRecord(grid.rowHeights),
      column_widths: sizeMapToRecord(grid.columnWidths),
      updated_by: actor,
      updated_at: new Date().toISOString(),
    })
    .eq('id', sheetId);

  if (error) throw error;
}

export async function renameCaseSheet(
  supabase: SupabaseClient,
  sheetId: string,
  name: string,
  actor: string | null,
): Promise<void> {
  const { error } = await supabase
    .from('case_sheets')
    .update({ name: normalizeCaseSheetName(name), updated_by: actor })
    .eq('id', sheetId);
  if (error) throw error;
}

export async function deleteCaseSheet(supabase: SupabaseClient, sheetId: string): Promise<void> {
  // Cells go with it through ON DELETE CASCADE.
  const { error } = await supabase.from('case_sheets').delete().eq('id', sheetId);
  if (error) throw error;
}

/**
 * Decides whether an inbound Realtime cell should be applied.
 *
 * Postgres publishes a change to everyone, including whoever made it, so without this a handler's
 * own save would echo back and overwrite whatever they typed in the intervening moment.
 */
export function isForeignCellChange(payloadUpdatedBy: unknown, selfKey: string | null): boolean {
  if (!selfKey) return true;
  return String(payloadUpdatedBy ?? '') !== selfKey;
}

export type CaseSheetSubscription = {
  channel: RealtimeChannel;
  /** Tells the others which cell is selected, so they see where a colleague is working. */
  setActiveCell: (cell: { rowIndex: number; colIndex: number } | null) => void;
  unsubscribe: () => void;
};

/**
 * Subscribes to a sheet: cell changes from Postgres, and who else is in it from Realtime presence.
 *
 * Supabase Realtime is used rather than the socket.io server in `backend/` because presence is built
 * into it and `postgres_changes` already carries the changed row — the socket route would need a new
 * endpoint and its own copy of the cell payload to say the same thing.
 */
export function subscribeToCaseSheet(
  supabase: SupabaseClient,
  params: {
    sheetId: string;
    selfKey: string;
    selfName: string;
    onCell: (change: CaseSheetCellChange & { updatedBy: string | null }) => void;
    onViewers: (viewers: CaseSheetViewer[]) => void;
    onShape?: (sheet: CaseSheetRecord) => void;
  },
): CaseSheetSubscription {
  const channel = supabase.channel(`case-sheet:${params.sheetId}`, {
    config: { presence: { key: params.selfKey } },
  });

  let activeCell: { rowIndex: number; colIndex: number } | null = null;

  channel.on(
    'postgres_changes',
    {
      event: '*',
      schema: 'public',
      table: 'case_sheet_cells',
      filter: `sheet_id=eq.${params.sheetId}`,
    },
    (payload: any) => {
      const row = payload.eventType === 'DELETE' ? payload.old : payload.new;
      if (!row) return;

      const rowIndex = Number(row.row_index);
      const colIndex = Number(row.col_index);
      if (!Number.isInteger(rowIndex) || !Number.isInteger(colIndex)) return;

      const gone = payload.eventType === 'DELETE';
      params.onCell({
        rowIndex,
        colIndex,
        // A delete means the cell is gone, which on screen is the same as blank and unformatted.
        value: gone ? '' : String(row.value ?? ''),
        format: gone ? null : formatFromStoredCell(row),
        updatedBy: row.updated_by ?? null,
      });
    },
  );

  if (params.onShape) {
    channel.on(
      'postgres_changes',
      {
        event: 'UPDATE',
        schema: 'public',
        table: 'case_sheets',
        filter: `id=eq.${params.sheetId}`,
      },
      (payload: any) => {
        if (payload.new) params.onShape?.(toSheetRecord(payload.new));
      },
    );
  }

  const publishViewers = () => {
    const state = channel.presenceState() as Record<string, any[]>;
    const viewers: CaseSheetViewer[] = Object.entries(state).map(([key, entries]) => {
      const latest = entries?.[entries.length - 1] ?? {};
      const name = String(latest.name ?? 'Someone');
      return {
        key,
        name,
        initials: viewerInitials(name),
        activeCell:
          Number.isInteger(latest.activeRow) && Number.isInteger(latest.activeCol)
            ? { rowIndex: latest.activeRow, colIndex: latest.activeCol }
            : null,
      };
    });
    params.onViewers(viewers);
  };

  channel.on('presence', { event: 'sync' }, publishViewers);
  channel.on('presence', { event: 'join' }, publishViewers);
  channel.on('presence', { event: 'leave' }, publishViewers);

  const track = () =>
    channel.track({
      name: params.selfName,
      activeRow: activeCell?.rowIndex ?? null,
      activeCol: activeCell?.colIndex ?? null,
      at: Date.now(),
    });

  channel.subscribe((status) => {
    // Tracking before the channel is joined is dropped, and after a reconnect it has to be redone.
    if (status === 'SUBSCRIBED') void track();
  });

  return {
    channel,
    setActiveCell: (cell) => {
      activeCell = cell;
      void track();
    },
    unsubscribe: () => {
      void supabase.removeChannel(channel);
    },
  };
}
