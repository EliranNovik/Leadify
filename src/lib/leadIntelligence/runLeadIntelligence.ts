import { fetchLeadCaseFileForAi } from '../leadFollowupAiApi';
import { supabase } from '../supabase';
import { expectationForStage, stageSignalsForLead, type LeadStageSnapshot } from './stageExpectations';
import { readSavedInsight, writeSavedInsight } from './storage';
import { nextStepsFromText } from './nextSteps';
import { clipCaseFileForIntelligence } from './clipCaseFile';
import { attachScheduledMeeting, hideFalseMissingMeeting, scheduledMeetingLabel } from './leadMeetings';
import { assignedHandlerName, hideSettledHandlerWork } from './settledRoles';
import type { LeadIntelligenceFinding, LeadIntelligenceInsight, LeadIntelligenceStep, LeadPageId } from './types';

export function leadIntelligenceKey(lead: LeadStageSnapshot): string {
  const id = String(lead.id ?? '').trim();
  const legacy = lead.lead_type === 'legacy' || id.startsWith('legacy_');
  return legacy ? `legacy:${id.replace(/^legacy_/, '')}` : `lead:${id}`;
}

const PAGE_IDS = new Set<LeadPageId>(['info', 'roles', 'contact', 'marketing', 'expert', 'meeting', 'price', 'interactions', 'caseHandling', 'finances']);

function finding(id: string, title: string, detail: string, when?: string, page?: LeadPageId): LeadIntelligenceFinding {
  return { id, title, detail, when, page };
}

export function stageInsight(lead: LeadStageSnapshot, stageName: string): LeadIntelligenceInsight {
  const expectation = expectationForStage(lead.stage, stageName);
  const signals = stageSignalsForLead(lead, stageName);
  const onTrack = signals.length === 0;
  return {
    status: onTrack ? 'on_track' : 'attention',
    stageId: String(lead.stage ?? ''),
    stageName,
    summary: onTrack
      ? 'On track from the stage record. Refresh to read conversations, promises, and documents.'
      : expectation.investigate,
    missed: [],
    outstanding: signals.map((row) => finding(row.id, row.title, row.detail)),
    nextAction: signals[0]
      ? signals[0].title
      : expectation.expected[0] || 'Review the lead and confirm the next step.',
    analyzedAt: null,
    source: 'stage',
    dismissedIds: [],
  };
}

function clipCaseFile(text: string): string {
  return clipCaseFileForIntelligence(text);
}

function asFindings(value: unknown, prefix: string): LeadIntelligenceFinding[] {
  if (!Array.isArray(value)) return [];
  return value
    .map((row, index) => {
      if (!row || typeof row !== 'object') return null;
      const item = row as { id?: unknown; title?: unknown; detail?: unknown; when?: unknown; page?: unknown };
      const title = String(item.title || '').trim();
      if (!title) return null;
      const page = typeof item.page === 'string' && PAGE_IDS.has(item.page as LeadPageId) ? (item.page as LeadPageId) : undefined;
      return finding(
        String(item.id || `${prefix}-${index + 1}`),
        title,
        String(item.detail || '').trim(),
        typeof item.when === 'string' ? item.when : undefined,
        page,
      );
    })
    .filter((row): row is LeadIntelligenceFinding => Boolean(row))
    .slice(0, 8);
}

function asSteps(value: unknown): LeadIntelligenceStep[] {
  return nextStepsFromText('', Array.isArray(value) ? (value as LeadIntelligenceStep[]) : []);
}

function summaryText(value: unknown): string {
  if (Array.isArray(value)) {
    return value.map((item) => String(item || '').trim()).filter(Boolean).join('\n');
  }
  return String(value || '').trim();
}

export async function loadLeadIntelligence(lead: LeadStageSnapshot, stageName: string): Promise<LeadIntelligenceInsight> {
  const linked = await attachScheduledMeeting(lead);
  const key = leadIntelligenceKey(linked);
  const saved = await readSavedInsight(key);
  if (saved && saved.stageId === String(linked.stage ?? '') && saved.source !== 'stage') {
    return hideFalseMissingMeeting(hideSettledHandlerWork(saved, linked), linked);
  }
  return stageInsight(linked, stageName);
}

export async function analyzeLeadIntelligence(params: {
  lead: LeadStageSnapshot;
  stageName: string;
  deep?: boolean;
  dismissedIds?: string[];
}): Promise<LeadIntelligenceInsight> {
  const lead = await attachScheduledMeeting(params.lead);
  const { stageName } = params;
  const key = leadIntelligenceKey(lead);
  const isLegacy = lead.lead_type === 'legacy' || String(lead.id ?? '').startsWith('legacy_');
  const leadId = String(lead.id ?? '').replace(/^legacy_/, '');
  const expectation = expectationForStage(lead.stage, stageName);
  const stageChecks = stageSignalsForLead(lead, stageName);
  const caseFile = clipCaseFile(
    await fetchLeadCaseFileForAi({ leadId, isLegacy }).catch(() => ''),
  );
  const { data, error } = await supabase.functions.invoke('lead-intelligence', {
    body: {
      leadKey: key,
      leadId,
      leadNumber: lead.lead_number || null,
      isLegacy,
      category: lead.category || lead.topic || null,
      stageId: lead.stage ?? null,
      stageName,
      assignedHandler: assignedHandlerName(lead),
      scheduledMeeting: scheduledMeetingLabel(lead),
      deep: params.deep === true,
      expectation,
      stageChecks,
      dismissedIds: params.dismissedIds || [],
      caseFile,
    },
  });
  if (error) throw new Error(error.message || 'Lead intelligence failed');
  const payload = (data || {}) as {
    error?: string;
    status?: LeadIntelligenceInsight['status'];
    summary?: string;
    missed?: unknown;
    outstanding?: unknown;
    nextAction?: string;
    nextSteps?: unknown;
    model?: string;
  };
  if (payload.error) throw new Error(payload.error);
  const nextSteps = asSteps(payload.nextSteps);
  const missed = asFindings(payload.missed, 'missed');
  const outstanding = asFindings(payload.outstanding, 'outstanding');
  const status = payload.status === 'on_track' || payload.status === 'uncertain' || payload.status === 'attention'
    ? payload.status
    : missed.length || outstanding.length
      ? 'attention'
      : 'uncertain';
  const insight: LeadIntelligenceInsight = {
    status,
    stageId: String(lead.stage ?? ''),
    stageName,
    summary: summaryText(payload.summary) || 'The analysis did not return a summary.',
    missed,
    outstanding,
    nextAction: nextSteps[0]?.title || String(payload.nextAction || '').trim() || outstanding[0]?.title || missed[0]?.title || 'No next action was recommended.',
    nextSteps,
    analyzedAt: new Date().toISOString(),
    source: params.deep ? 'astra' : 'sol',
    model: typeof payload.model === 'string' ? payload.model : undefined,
    dismissedIds: params.dismissedIds || [],
  };
  const settled = hideFalseMissingMeeting(hideSettledHandlerWork(insight, lead), lead);
  await writeSavedInsight(key, settled);
  return settled;
}
