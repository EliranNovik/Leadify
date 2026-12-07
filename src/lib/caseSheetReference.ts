/**
 * Official reference numbers on Case Handling sheets.
 *
 * Handlers often write `Ref: TSI19-…` in a title cell, or keep a Reference / Aktenzeichen column
 * on each applicant row. Recognition matches Smart Scan (extractAktenzeichen) plus an explicit
 * `Ref:` label, and never treats short handwritten office notes as a file number.
 */

import type { SupabaseClient } from '@supabase/supabase-js';
import { extractAktenzeichen } from './smartScan/aktenzeichen';
import type { CaseSheetIdentity } from './caseSheetApi';

const LABELED_REF_RE =
  /(?:ref(?:erence)?(?:\s*(?:no\.?|number|#))?|aktenzeichen|gesch[aä]ftszahl|\bgz\b|מספר\s*תיק|מס['׳]?\s*תיק|אסמכתא|סימוכין)\s*[:：]\s*([A-Za-zÄÖÜäöü0-9][A-Za-zÄÖÜäöü0-9./\-–_\s]{3,80})/gi;

const HANDWRITTEN_OFFICE_NOTE = /^(odl\.?\s*)?\d{1,6}$/i;

export function isCaseHandlingReferenceColumn(title: string): boolean {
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

export function looksLikeHandwrittenOfficeNote(value: string): boolean {
  const text = String(value || '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!text) return true;
  return HANDWRITTEN_OFFICE_NOTE.test(text);
}

function stripRefLabel(value: string): string {
  return String(value || '')
    .replace(
      /^(?:ref(?:erence)?(?:\s*(?:no\.?|number|#))?|aktenzeichen|gesch[aä]ftszahl|\bgz\b)\s*[:：]\s*/i,
      '',
    )
    .replace(/^(?:מספר\s*תיק|מס['׳]?\s*תיק|אסמכתא|סימוכין)\s*[:：]\s*/u, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** One applicant-row cell: Smart Scan Aktenzeichen if present, otherwise the cleaned Ref value. */
export function parseApplicantReferenceValue(value: string): string {
  const text = stripRefLabel(value);
  if (!text || looksLikeHandwrittenOfficeNote(text)) return '';
  if (/^(v|✓|✔|וי|n\/?a|—|-)$/i.test(text)) return '';
  return extractAktenzeichen(text) || extractAktenzeichen(`Ref: ${text}`) || text;
}

function labeledReferenceCandidates(blob: string): string[] {
  const out: string[] = [];
  const re = new RegExp(LABELED_REF_RE.source, 'gi');
  let match: RegExpExecArray | null;
  while ((match = re.exec(blob))) {
    const raw = String(match[1] || '')
      .replace(/\s+/g, ' ')
      .trim()
      .replace(/[,;|].*$/, '')
      .trim();
    if (raw) out.push(raw);
  }
  return out;
}

/**
 * Best case-level official reference from sheet text.
 * Prefers a labeled `Ref:` / Aktenzeichen value that Smart Scan accepts, then any Aktenzeichen
 * found in the grid. Short office notes such as `3816` are ignored.
 */
export function extractCaseSheetLeadReference(...texts: Array<string | null | undefined>): string | null {
  const parts = texts.map((text) => String(text || '').trim()).filter(Boolean);
  if (!parts.length) return null;
  const blob = parts.join('\n');

  for (const labeled of labeledReferenceCandidates(blob)) {
    const fromSmartScan = extractAktenzeichen(labeled) || extractAktenzeichen(`Ref: ${labeled}`);
    if (fromSmartScan) return fromSmartScan;
  }

  const fromSheet = extractAktenzeichen(blob);
  if (fromSheet) return fromSheet;

  for (const labeled of labeledReferenceCandidates(blob)) {
    const cleaned = parseApplicantReferenceValue(labeled);
    if (cleaned && !looksLikeHandwrittenOfficeNote(cleaned) && cleaned.replace(/\s/g, '').length >= 8) {
      return cleaned;
    }
  }
  return null;
}

export function caseSheetGridTexts(grid: { cells?: Map<string, string> | Iterable<string> | null }): string[] {
  const cells = grid.cells;
  if (!cells) return [];
  const values = cells instanceof Map ? [...cells.values()] : [...cells];
  return values.map((value) => String(value || '').replace(/\s+/g, ' ').trim()).filter(Boolean);
}

export async function saveRecognizedLeadReferenceFromCaseSheets(args: {
  supabase: SupabaseClient;
  identity: CaseSheetIdentity;
  grids: Array<{ cells?: Map<string, string> | null }>;
  existingReference?: string | null;
}): Promise<string | null> {
  const already = String(args.existingReference || '').trim();
  if (already) return null;

  const recognized = extractCaseSheetLeadReference(
    ...args.grids.flatMap((grid) => caseSheetGridTexts(grid)),
  );
  if (!recognized) return null;
  if (!args.identity?.newLeadId && args.identity?.legacyLeadId == null) return null;

  try {
    if (args.identity.newLeadId) {
      const { data, error } = await args.supabase
        .from('leads')
        .select('reference_number')
        .eq('id', args.identity.newLeadId)
        .maybeSingle();
      if (error) throw error;
      if (String(data?.reference_number || '').trim()) return null;
      const { error: updateError } = await args.supabase
        .from('leads')
        .update({ reference_number: recognized })
        .eq('id', args.identity.newLeadId);
      if (updateError) throw updateError;
      return recognized;
    }

    const { data, error } = await args.supabase
      .from('leads_lead')
      .select('reference_number')
      .eq('id', args.identity.legacyLeadId as number)
      .maybeSingle();
    if (error) throw error;
    if (String(data?.reference_number || '').trim()) return null;
    const { error: updateError } = await args.supabase
      .from('leads_lead')
      .update({ reference_number: recognized })
      .eq('id', args.identity.legacyLeadId as number);
    if (updateError) throw updateError;
    return recognized;
  } catch (error) {
    console.warn('[CaseHandling] could not save recognized reference number', error);
    return null;
  }
}
