/**
 * Lead Intelligence reads one packet. A head-and-tail cut drops the middle, and the newest
 * emails and WhatsApp messages live in that middle, so the model is left with an older message
 * and an "omitted" note. Conversations are pulled out, newest line first, and placed at the
 * front so they survive the size limit.
 */

const MAX_CHARS = 15000;
const CONVERSATION_BUDGET = 10500;

const HEADINGS = [
  'EXPERT ELIGIBILITY:',
  'EXPERT OPINION',
  'HANDLER NOTES:',
  'CASE FILE —',
  'CASE BRIEF',
  'MEETING SUMMARIES',
  'WHATSAPP (newest first):',
  'EMAIL (newest first):',
  'CALLS:',
  'MANUAL NOTES:',
  'Recent interactions (newest first):',
  'CRM fields:',
  'CONTRACTS ',
  'POWER OF ATTORNEY',
  'PROFORMA INVOICES',
  'Payments:',
  'CASE HANDLING SHEETS',
];

const CONVERSATION = new Set([
  'WHATSAPP (newest first):',
  'EMAIL (newest first):',
  'CALLS:',
  'MANUAL NOTES:',
  'Recent interactions (newest first):',
]);

const CONVERSATION_CAP: Record<string, number> = {
  'EMAIL (newest first):': 8000,
  'WHATSAPP (newest first):': 7000,
  'CALLS:': 800,
  'MANUAL NOTES:': 1200,
  'Recent interactions (newest first):': 2000,
};

const CONTEXT_ORDER = [
  'CRM fields:',
  'MEETING SUMMARIES',
  'HANDLER NOTES:',
  'CASE FILE —',
  'CASE BRIEF',
  'CONTRACTS ',
  'POWER OF ATTORNEY',
  'PROFORMA INVOICES',
  'Payments:',
  'EXPERT ELIGIBILITY:',
  'CASE HANDLING SHEETS',
  'EXPERT OPINION',
];

const CONTEXT_CAP: Record<string, number> = {
  'CRM fields:': 900,
  'MEETING SUMMARIES': 1600,
  'HANDLER NOTES:': 700,
  'CASE FILE —': 700,
  'CASE BRIEF': 500,
  'CONTRACTS ': 500,
  'POWER OF ATTORNEY': 400,
  'PROFORMA INVOICES': 400,
  'Payments:': 300,
  'EXPERT ELIGIBILITY:': 500,
  'CASE HANDLING SHEETS': 900,
  'EXPERT OPINION': 700,
};

type Section = { heading: string; body: string };

function sectionsOf(text: string): Section[] {
  const clean = text.replace(/\s+\n/g, '\n').trim();
  const starts: Array<{ index: number; heading: string }> = [];
  for (const heading of HEADINGS) {
    let from = 0;
    while (from < clean.length) {
      const index = clean.indexOf(heading, from);
      if (index < 0) break;
      if (index === 0 || clean[index - 1] === '\n') starts.push({ index, heading });
      from = index + heading.length;
    }
  }
  starts.sort((a, b) => a.index - b.index || b.heading.length - a.heading.length);
  const unique: typeof starts = [];
  for (const start of starts) {
    const prev = unique[unique.length - 1];
    if (prev && start.index < prev.index + prev.heading.length) continue;
    unique.push(start);
  }
  if (!unique.length) return [{ heading: '', body: clean }];

  const sections: Section[] = [];
  if (unique[0].index > 0) {
    const lead = clean.slice(0, unique[0].index).trim();
    if (lead) sections.push({ heading: '', body: lead });
  }
  for (let i = 0; i < unique.length; i += 1) {
    const start = unique[i].index + unique[i].heading.length;
    const end = i + 1 < unique.length ? unique[i + 1].index : clean.length;
    sections.push({ heading: unique[i].heading, body: clean.slice(start, end).trim() });
  }
  return sections;
}

function timeValue(line: string): number {
  const match = line.match(/\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2})?/);
  if (!match) return 0;
  const parsed = Date.parse(match[0].replace(' ', 'T'));
  return Number.isFinite(parsed) ? parsed : 0;
}

function newestFirst(body: string): string {
  const lines = body.split('\n').filter((line) => line.trim());
  if (lines.filter((line) => timeValue(line) > 0).length < 2) return lines.join('\n');
  return [...lines].sort((a, b) => timeValue(b) - timeValue(a)).join('\n');
}

function takeNewest(body: string, budget: number): string {
  const lines = newestFirst(body).split('\n').filter((line) => line.trim());
  if (!lines.length || budget < 40) return '';
  const kept: string[] = [];
  let used = 0;
  for (const line of lines) {
    const next = line.length + (kept.length ? 1 : 0);
    if (used + next > budget) break;
    kept.push(line);
    used += next;
  }
  if (!kept.length) return `${lines[0].slice(0, Math.max(40, budget - 1))}…`;
  const dropped = lines.length - kept.length;
  if (!dropped) return kept.join('\n');
  const note = `[${dropped} older message${dropped === 1 ? '' : 's'} left out. The lines above are newer.]`;
  return `${kept.join('\n')}\n${note}`;
}

function trimEnd(body: string, budget: number): string {
  const text = body.trim();
  if (text.length <= budget) return text;
  return `${text.slice(0, Math.max(0, budget - 1)).trim()}…`;
}

export function clipCaseFileForIntelligence(text: string): string {
  const clean = text.replace(/\s+\n/g, '\n').trim();
  if (!clean) return '';
  if (clean.length <= MAX_CHARS && !clean.includes('middle of the case file omitted')) return clean;

  const sections = sectionsOf(clean);
  const conversation = sections.filter((section) => CONVERSATION.has(section.heading));
  const context = sections.filter((section) => !CONVERSATION.has(section.heading));

  let conversationLeft = CONVERSATION_BUDGET;
  const conversationBlocks: string[] = [];
  for (const section of conversation) {
    const cap = Math.min(CONVERSATION_CAP[section.heading] ?? 800, Math.max(0, conversationLeft));
    if (cap < 40) continue;
    const body = takeNewest(section.body, cap);
    if (!body) continue;
    conversationBlocks.push(`${section.heading}\n${body}`);
    conversationLeft -= body.length;
  }

  const preface =
    'CONVERSATIONS (newest first). The first line under Email and WhatsApp is the latest message on this lead. An older line does not replace it.';
  let contextLeft = MAX_CHARS - preface.length - conversationBlocks.join('\n\n').length - 4;
  const byHeading = new Map(context.map((section) => [section.heading, section]));
  const contextBlocks: string[] = [];
  for (const heading of CONTEXT_ORDER) {
    const section = byHeading.get(heading);
    if (!section || contextLeft < 80) continue;
    const body = trimEnd(section.body, Math.min(CONTEXT_CAP[heading] ?? 400, contextLeft - heading.length - 2));
    if (!body) continue;
    const block = section.heading ? `${section.heading}\n${body}` : body;
    contextBlocks.push(block);
    contextLeft -= block.length;
  }

  const packed = [preface, ...conversationBlocks, ...contextBlocks].filter(Boolean).join('\n\n').trim();
  if (packed.length <= MAX_CHARS) return packed;
  return packed.slice(0, MAX_CHARS);
}
