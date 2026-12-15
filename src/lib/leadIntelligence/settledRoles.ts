import type { LeadIntelligenceInsight } from './types';

const SETTLED_HANDLER_TASK =
  /confirm case ownership|who is assigned|assign(?:ed|ing)?(?: a)? handler|case handler is not assigned|record who is assigned|verify and record who|handler assignment/i;

export function assignedHandlerName(lead: { handler?: unknown; case_handler_id?: unknown }): string | null {
  const name = String(lead.handler ?? '').trim();
  const id = String(lead.case_handler_id ?? '').trim();
  const hasId = Boolean(id) && id !== '0';
  if (name && !/^(?:---|--|0|not assigned)$/i.test(name) && !/^\d+$/.test(name)) return name;
  if (hasId) return 'assigned';
  return null;
}

export function isSettledHandlerTask(title: string, detail = ''): boolean {
  return SETTLED_HANDLER_TASK.test(`${title} ${detail}`);
}

export function hideSettledHandlerWork(
  insight: LeadIntelligenceInsight,
  lead: { handler?: unknown; case_handler_id?: unknown },
): LeadIntelligenceInsight {
  if (!assignedHandlerName(lead)) return insight;
  const nextSteps = (insight.nextSteps || []).filter((step) => !isSettledHandlerTask(step.title, step.detail));
  const outstanding = insight.outstanding.filter((row) => !isSettledHandlerTask(row.title, row.detail));
  const nextAction = isSettledHandlerTask(insight.nextAction)
    ? nextSteps[0]?.title || outstanding[0]?.title || ''
    : insight.nextAction;
  return { ...insight, nextSteps, outstanding, nextAction };
}
