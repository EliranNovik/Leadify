/**
 * When a Smart Scan Ermittlungsschreiben lists a different Aktenzeichen per applicant,
 * copy those numbers onto the lead's existing Case Handling sheet.
 *
 * No sheet → skip. One shared file number for the whole family → skip (do not stamp it
 * onto every row). Only write when at least two different numbers exist.
 */

const {
  compactAktenzeichen,
  distinctApplicantReferences,
  extractAktenzeichen,
} = require('./smartScanAktenzeichen');

const CELL_PAGE = 1000;

function isReferenceColumnTitle(title) {
  const text = String(title || '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!text || /^[A-Z]{1,2}$/.test(text)) return false;
  if (
    /^(ref\.?|refs?|reference|reference no\.?|reference number|aktenzeichen|gesch[aä]ftszahl|geschaeftszahl|\bgz\b)$/i.test(
      text,
    )
  ) {
    return true;
  }
  return /מספר תיק|מס['׳]?\s*תיק|מספר אסמכתא|מספר סימוכין|מספר רשמי|official reference/i.test(text);
}

function compactName(value) {
  return String(value || '')
    .toLowerCase()
    .replace(/[?؟!.,;:!'"()[\]{}]/g, ' ')
    .replace(/[^a-z0-9\u0590-\u05ff]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function nameTokens(value) {
  return compactName(value).split(' ').filter((token) => token.length >= 2);
}

function nameMatchScore(query, values) {
  const q = compactName(query);
  const qTokens = nameTokens(query);
  if (!q || !qTokens.length) return 0;
  let best = 0;
  for (const value of values) {
    const v = compactName(value);
    if (!v) continue;
    if (v === q) return 100;
    const vTokens = nameTokens(value);
    const set = new Set(vTokens);
    const overlap = qTokens.filter((token) => set.has(token));
    const score = overlap.length * 10 + (overlap.some((token) => token.length >= 4) ? 4 : 0);
    if (score > best) best = score;
  }
  return best;
}

function namesLikelyMatch(query, values) {
  return nameMatchScore(query, values) >= 20;
}

function looksLikeHeaderRow(values) {
  const texts = (values || []).map((value) => String(value || '').trim()).filter(Boolean);
  if (texts.length < 2) return false;
  const headerish = texts.filter(
    (text) =>
      isReferenceColumnTitle(text) ||
      /^(שם|name|מצב|status|תאריך|date|הערות|notes?)$/i.test(text) ||
      /בלועזית|latin|passport|תעודת|ייפוי|אפוסטיל|certificate/i.test(text),
  );
  return headerish.length >= Math.max(2, Math.ceil(texts.length * 0.45));
}

function cellsByRow(cells) {
  const rows = new Map();
  let widest = 0;
  for (const cell of cells || []) {
    const rowIndex = Number(cell.row_index);
    const colIndex = Number(cell.col_index);
    if (!Number.isInteger(rowIndex) || !Number.isInteger(colIndex) || colIndex < 0) continue;
    const value = String(cell.value || '').replace(/\s+/g, ' ').trim();
    if (!value) continue;
    const list = rows.get(rowIndex) ?? [];
    list.push({ colIndex, value });
    rows.set(rowIndex, list);
    widest = Math.max(widest, colIndex + 1);
  }
  return { rows, widest };
}

function headerTitles(storedColumns, headerCells, widest) {
  const fromHeader = new Map();
  for (const cell of headerCells || []) fromHeader.set(cell.colIndex, cell.value);
  const width = Math.max(Array.isArray(storedColumns) ? storedColumns.length : 0, widest, fromHeader.size);
  return Array.from({ length: width }, (_, col) => {
    const header = String(fromHeader.get(col) || '').trim();
    if (header && !/^[A-Z]{1,2}$/.test(header)) return header;
    const stored = String(storedColumns?.[col] || '').trim();
    if (stored && !/^[A-Z]{1,2}$/.test(stored)) return stored;
    return header || stored || '';
  });
}

function findHeaderRowIndex(rows) {
  const indexes = [...rows.keys()].sort((a, b) => a - b).slice(0, 8);
  for (const index of indexes) {
    const values = (rows.get(index) || []).map((cell) => cell.value);
    if (looksLikeHeaderRow(values)) return index;
  }
  return indexes[0] ?? 0;
}

function findReferenceCol(titles) {
  for (let col = 0; col < titles.length; col += 1) {
    if (isReferenceColumnTitle(titles[col])) return col;
  }
  return null;
}

function bestApplicantRow(rows, headerRowIndex, name) {
  let best = null;
  let bestScore = 0;
  for (const [rowIndex, cells] of rows) {
    if (rowIndex === headerRowIndex) continue;
    const values = cells.map((cell) => cell.value);
    const score = nameMatchScore(name, values);
    if (score > bestScore) {
      best = { rowIndex, cells };
      bestScore = score;
    }
  }
  return bestScore >= 20 ? best : null;
}

function cellValueAt(cells, colIndex) {
  return String(cells.find((cell) => cell.colIndex === colIndex)?.value || '').trim();
}

/**
 * Pure: decide which cells to write for one sheet.
 * Empty changes when the sheet has no matching applicant rows.
 */
function planSheetReferenceUpdates({ columns, cells, pairs }) {
  const { rows, widest } = cellsByRow(cells);
  if (!rows.size || !pairs?.length) return { changes: [], columns: columns || [], createdColumn: false };

  const headerRowIndex = findHeaderRowIndex(rows);
  const titles = headerTitles(columns, rows.get(headerRowIndex) || [], widest);
  let refCol = findReferenceCol(titles);
  let nextColumns = Array.isArray(columns) ? [...columns] : [];
  let createdColumn = false;
  const changes = [];

  if (refCol == null) {
    refCol = Math.max(nextColumns.length, widest);
    while (nextColumns.length <= refCol) nextColumns.push('');
    nextColumns[refCol] = 'Ref';
    createdColumn = true;
    changes.push({
      row_index: headerRowIndex,
      col_index: refCol,
      value: 'Ref',
    });
  }

  const usedRows = new Set();
  for (const pair of pairs) {
    const match = bestApplicantRow(rows, headerRowIndex, pair.name);
    if (!match || usedRows.has(match.rowIndex)) continue;
    usedRows.add(match.rowIndex);
    const current = extractAktenzeichen(cellValueAt(match.cells, refCol)) || cellValueAt(match.cells, refCol);
    if (current) {
      if (compactAktenzeichen(current) === compactAktenzeichen(pair.referenceNumber)) continue;
      continue;
    }
    changes.push({
      row_index: match.rowIndex,
      col_index: refCol,
      value: pair.referenceNumber,
    });
  }

  const wroteApplicant = changes.some((change) => change.row_index !== headerRowIndex);
  if (!wroteApplicant) return { changes: [], columns: columns || [], createdColumn: false };

  return { changes, columns: nextColumns, createdColumn };
}

async function loadSheetCells(supabase, sheetId) {
  const rows = [];
  for (let page = 0; ; page += 1) {
    const from = page * CELL_PAGE;
    const { data, error } = await supabase
      .from('case_sheet_cells')
      .select('row_index, col_index, value')
      .eq('sheet_id', sheetId)
      .order('row_index', { ascending: true })
      .order('col_index', { ascending: true })
      .range(from, from + CELL_PAGE - 1);
    if (error) throw error;
    rows.push(...(data || []));
    if (!data || data.length < CELL_PAGE) break;
  }
  return rows;
}

async function applyApplicantReferencesToLeadSheets(identity, statuses, actor) {
  const pairs = distinctApplicantReferences(statuses);
  if (!pairs.length) return { wrote: 0, skipped: 'same-or-missing' };
  if (!identity?.newLeadId && identity?.legacyLeadId == null) return { wrote: 0, skipped: 'no-lead' };

  const supabase = require('../config/supabase');
  let query = supabase
    .from('case_sheets')
    .select('id, name, columns, row_count')
    .order('tab_position', { ascending: true });
  query = identity.newLeadId
    ? query.eq('new_lead_id', identity.newLeadId)
    : query.eq('legacy_lead_id', identity.legacyLeadId);
  const { data: sheets, error } = await query;
  if (error) throw error;
  if (!sheets?.length) return { wrote: 0, skipped: 'no-sheet' };

  const updatedBy = String(actor || '').trim() || 'smart-scan';
  let wrote = 0;

  for (const sheet of sheets) {
    const cells = await loadSheetCells(supabase, sheet.id);
    const plan = planSheetReferenceUpdates({
      columns: sheet.columns,
      cells,
      pairs,
    });
    if (!plan.changes.length) continue;

    if (plan.createdColumn) {
      const { error: shapeError } = await supabase
        .from('case_sheets')
        .update({
          columns: plan.columns,
          updated_by: updatedBy,
          updated_at: new Date().toISOString(),
        })
        .eq('id', sheet.id);
      if (shapeError) throw shapeError;
    }

    const payload = plan.changes.map((change) => ({
      sheet_id: sheet.id,
      row_index: change.row_index,
      col_index: change.col_index,
      value: change.value,
      updated_by: updatedBy,
      updated_at: new Date().toISOString(),
    }));
    const { error: cellError } = await supabase
      .from('case_sheet_cells')
      .upsert(payload, { onConflict: 'sheet_id,row_index,col_index' });
    if (cellError) throw cellError;
    wrote += plan.changes.filter((change) => change.value !== 'Ref').length;
  }

  return { wrote, skipped: wrote ? null : 'no-matching-rows' };
}

module.exports = {
  isReferenceColumnTitle,
  namesLikelyMatch,
  nameMatchScore,
  planSheetReferenceUpdates,
  applyApplicantReferencesToLeadSheets,
};
