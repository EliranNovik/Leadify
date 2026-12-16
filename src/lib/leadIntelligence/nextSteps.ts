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

const DO_WORK =
  /\b(write|draft|send|reply|answer|update|change|amend|edit|book|schedule|reschedule|cancel|issue|prepare|collect|request|call|tell|offer|correct|sign)\b/i;
const READ_TITLE = /^(review|check|read|look|see|confirm|verify|establish|search|scan)\b/i;
const THREAD = /\b(e-?mail|thread|conversation|whatsapp|inbox|messages|correspondence)\b/i;
const LOOKUP = /\b(whether|if)\b[\s\S]{0,80}\b(replied|reply|sent|answered|unanswered|remain open|was sent)\b/i;

/** Reading the thread is the check's job. A next step has to be work: write, change, or do. */
export function isResearchStep(step: LeadIntelligenceStep): boolean {
  const text = `${step.title} ${step.detail}`;
  const reading = THREAD.test(text) || LOOKUP.test(text) || /\b(full email|agreement thread|email thread)\b/i.test(text);
  if (!reading) return false;
  if (DO_WORK.test(step.title)) return false;
  return READ_TITLE.test(step.title) || !DO_WORK.test(text);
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
    .filter((step) => step.title && !isResearchStep(step));
  if ((steps || []).some((step) => tidy(step.title))) return given.slice(0, 6);

  const raw = text.trim();
  if (!raw) return [];
  const lines = raw
    .split(/\n+/)
    .map((line) => line.replace(/^\d+[\).\]]\s*/, '').trim())
    .filter(Boolean);
  const clauses = lines.length > 1 ? lines : splitClauses(raw);
  return clauses
    .slice(0, 6)
    .map(stepFromText)
    .filter((step) => step.title && !isResearchStep(step));
}
