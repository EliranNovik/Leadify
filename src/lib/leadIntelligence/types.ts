export type LeadIntelligenceStatus = 'attention' | 'on_track' | 'uncertain';

export type LeadPageId =
  | 'info'
  | 'roles'
  | 'contact'
  | 'marketing'
  | 'expert'
  | 'meeting'
  | 'price'
  | 'interactions'
  | 'caseHandling'
  | 'finances';

export type LeadIntelligenceFinding = {
  id: string;
  title: string;
  detail: string;
  when?: string;
  page?: LeadPageId;
};

export type LeadIntelligenceStep = {
  title: string;
  detail: string;
};

export type LeadIntelligenceInsight = {
  status: LeadIntelligenceStatus;
  stageId: string;
  stageName: string;
  summary: string;
  missed: LeadIntelligenceFinding[];
  outstanding: LeadIntelligenceFinding[];
  nextAction: string;
  nextSteps?: LeadIntelligenceStep[];
  analyzedAt: string | null;
  source: 'stage' | 'sol' | 'astra';
  model?: string;
  dismissedIds: string[];
};
