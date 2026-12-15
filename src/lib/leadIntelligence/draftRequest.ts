import { nextStepsFromText } from './nextSteps';
import type { LeadIntelligenceInsight } from './types';

const DRAFT_EVENT = 'lead-intelligence:draft-email';
const DRAFT_KEY = 'leadIntelligenceDraftEmail';

export function draftRequestFromInsight(insight: LeadIntelligenceInsight): string {
  const steps = nextStepsFromText(insight.nextAction, insight.nextSteps);
  const outstanding = insight.outstanding.filter((row) => !insight.dismissedIds.includes(row.id));
  return [
    'Draft a client email that is ready to send. Write only what the client should read. Leave out internal checks, staff names, and CRM notes.',
    insight.summary ? `Situation:\n${insight.summary}` : '',
    steps.length
      ? `Move these forward when they belong in a client email:\n${steps
          .map((step, index) => `${index + 1}. ${step.title}${step.detail ? ` — ${step.detail}` : ''}`)
          .join('\n')}`
      : '',
    outstanding.length
      ? `Open items:\n${outstanding.map((row) => `- ${row.title}: ${row.detail}`).join('\n')}`
      : '',
  ]
    .filter(Boolean)
    .join('\n\n');
}

export function queueLeadIntelligenceDraft(remarks: string): void {
  const text = remarks.trim();
  if (!text) return;
  try {
    sessionStorage.setItem(DRAFT_KEY, text);
  } catch {
    // The event still carries the request for a tab that is already open.
  }
  window.dispatchEvent(new CustomEvent(DRAFT_EVENT, { detail: { remarks: text } }));
}

export function takeLeadIntelligenceDraft(): string | null {
  try {
    const stored = sessionStorage.getItem(DRAFT_KEY);
    if (stored) sessionStorage.removeItem(DRAFT_KEY);
    return stored?.trim() || null;
  } catch {
    return null;
  }
}

export const LEAD_INTELLIGENCE_DRAFT_EVENT = DRAFT_EVENT;
