import type { LeadIntelligenceStep } from './types';

const LEADING_VERB =
  /^(?:and\s+)?(?:confirm|clarify|document|verify|send|call|review|assign|follow|check|ask|schedule|prepare|respond|update|request|complete|contact|write|draft|collect|obtain|pay|chase|identify|track|record|book|reschedule|reply|answer)\b/i;

function tidy(text: string): string {
  const clean = text.trim().replace(/^and\s+/i, '').replace(/\.\s*$/, '');
  if (!clean) return '';
  return clean.charAt(0).toUpperCase() + clean.slice(1);
}

function splitClauses(text: string): string[] {
  const parts = text.split(/,\s+/);
  const clauses: string[] = [];
  let current = '';
  for (const part of parts) {
    if (current && LEADING_VERB.test(part)) {
      clauses.push(current);
      current = part;
    } else {
      current = current ? `${current}, ${part}` : part;
    }
  }
  if (current) clauses.push(current);
  return clauses.filter((clause) => clause.trim().length > 2);
}

function stepFromText(text: string): LeadIntelligenceStep {
  const clean = tidy(text);
  const split = clean.split(/\s+[—–]\s+|\s+-\s+(?=[A-Z])/);
  if (split.length > 1 && split[0].length <= 72) {
    return { title: split[0], detail: split.slice(1).join(' ') };
  }
  return { title: clean, detail: '' };
}

export function nextStepsFromText(text: string, steps?: LeadIntelligenceStep[]): LeadIntelligenceStep[] {
  const given = (steps || [])
    .map((step) => ({ title: tidy(step.title), detail: String(step.detail || '').trim() }))
    .filter((step) => step.title);
  if (given.length) return given.slice(0, 6);

  const raw = text.trim();
  if (!raw) return [];
  const lines = raw
    .split(/\n+/)
    .map((line) => line.replace(/^\d+[\).\]]\s*/, '').trim())
    .filter(Boolean);
  const clauses = lines.length > 1 ? lines : splitClauses(raw);
  return clauses.slice(0, 6).map(stepFromText).filter((step) => step.title);
}
