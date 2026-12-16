import { summaryLines } from './summaryLines';

export type SummaryTone = 'fact' | 'done' | 'attention' | 'conflict';

export type TextRun = { text: string; strong: boolean };

const CONFLICT = /\b(while|whereas|mismatch|conflict|contradict\w*|discrepan\w*|instead of)\b/i;
const ATTENTION =
  /\b(not explicitly|unconfirmed|not confirmed|missing|not sent|no reply|unanswered|overdue|outstanding|unclear|unknown|not available|has not|hasn't|haven't|without|still need|needs? to|pending|failed|unpaid|not paid|is not|are not|was not|were not|no one|nobody)\b/i;
const DONE =
  /\b(were sent|was sent|is scheduled|are scheduled|are available|is available|was confirmed|were confirmed|completed|was paid|were paid|received)\b/i;

const DATE =
  /\b\d{1,2}\s+(?:January|February|March|April|May|June|July|August|September|October|November|December)\s+\d{4}\b|\b\d{4}-\d{2}-\d{2}\b|\b\d{1,2}[./]\d{1,2}[./]\d{2,4}\b/gi;
const TIME = /\b\d{1,2}:\d{2}\b|\bIsrael time\b/gi;
const CHANNEL = /\b(?:Teams|Zoom|WhatsApp|Google Meet)\b/g;
const GAP = /\b(?:not explicitly confirmed|not confirmed|unconfirmed|missing|not sent|no reply|unpaid)\b/gi;

export function summaryTone(line: string): SummaryTone {
  if (CONFLICT.test(line)) return 'conflict';
  if (ATTENTION.test(line)) return 'attention';
  if (DONE.test(line)) return 'done';
  return 'fact';
}

function collectRanges(line: string, pattern: RegExp): Array<[number, number]> {
  const ranges: Array<[number, number]> = [];
  pattern.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(line))) {
    ranges.push([match.index, match.index + match[0].length]);
    if (match.index === pattern.lastIndex) pattern.lastIndex += 1;
  }
  return ranges;
}

export function emphasizeLine(line: string, tone: SummaryTone = 'fact'): TextRun[] {
  const ranges = [
    ...collectRanges(line, DATE),
    ...collectRanges(line, TIME),
    ...collectRanges(line, CHANNEL),
    ...(tone === 'attention' || tone === 'conflict' ? collectRanges(line, GAP) : []),
  ].sort((a, b) => a[0] - b[0] || b[1] - a[1]);

  const merged: Array<[number, number]> = [];
  for (const range of ranges) {
    const last = merged[merged.length - 1];
    if (!last || range[0] > last[1]) merged.push([range[0], range[1]]);
    else last[1] = Math.max(last[1], range[1]);
  }

  const runs: TextRun[] = [];
  let cursor = 0;
  for (const [start, end] of merged) {
    if (start > cursor) runs.push({ text: line.slice(cursor, start), strong: false });
    runs.push({ text: line.slice(start, end), strong: true });
    cursor = end;
  }
  if (cursor < line.length) runs.push({ text: line.slice(cursor), strong: false });
  return runs.filter((run) => run.text);
}

export type SummaryBlock =
  | { kind: 'facts'; lines: Array<{ text: string; tone: 'fact' | 'done'; runs: TextRun[] }> }
  | { kind: 'callout'; tone: 'attention' | 'conflict'; text: string; runs: TextRun[] };

/** Calm facts stay together. Gaps and mismatches become their own callouts, listed first. */
export function summaryBlocks(summary: string): SummaryBlock[] {
  const facts: Extract<SummaryBlock, { kind: 'facts' }> = { kind: 'facts', lines: [] };
  const callouts: Array<Extract<SummaryBlock, { kind: 'callout' }>> = [];

  for (const text of summaryLines(summary)) {
    const tone = summaryTone(text);
    if (tone === 'attention' || tone === 'conflict') {
      callouts.push({ kind: 'callout', tone, text, runs: emphasizeLine(text, tone) });
    } else {
      facts.lines.push({ text, tone, runs: emphasizeLine(text, tone) });
    }
  }

  const conflicts = callouts.filter((row) => row.tone === 'conflict');
  const attention = callouts.filter((row) => row.tone === 'attention');
  return [...conflicts, ...attention, ...(facts.lines.length ? [facts] : [])];
}
