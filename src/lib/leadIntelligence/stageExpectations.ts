import { areStagesEquivalent, getStageName, hasLeadSchedulerAssigned } from '../stageUtils';

export type StageExpectation = {
  stageIds: number[];
  investigate: string;
  expected: string[];
  monitorCommunications: boolean;
  monitorCommitments: boolean;
};

const EXPECTATIONS: StageExpectation[] = [
  {
    stageIds: [0],
    investigate: 'Has anyone contacted the lead, and is an employee assigned?',
    expected: ['An employee is assigned', 'A first contact attempt is recorded'],
    monitorCommunications: true,
    monitorCommitments: false,
  },
  {
    stageIds: [10],
    investigate: 'Has the scheduler attempted contact?',
    expected: ['A scheduler is assigned', 'A contact attempt is recorded'],
    monitorCommunications: true,
    monitorCommitments: false,
  },
  {
    stageIds: [11],
    investigate: 'Are contact attempts unsuccessful, and is a follow-up missing?',
    expected: ['A scheduler is assigned', 'The next contact attempt is planned'],
    monitorCommunications: true,
    monitorCommitments: true,
  },
  {
    stageIds: [15],
    investigate: 'What does the client need, and have their questions been answered?',
    expected: ['Open client questions are answered', 'The next step is clear'],
    monitorCommunications: true,
    monitorCommitments: true,
  },
  {
    stageIds: [20],
    investigate: 'Is the meeting confirmed, and is preparation complete?',
    expected: ['A meeting date is on the lead', 'The meeting is confirmed', 'Preparation is complete'],
    monitorCommunications: true,
    monitorCommitments: true,
  },
  {
    stageIds: [21],
    investigate: 'Has a replacement appointment been scheduled?',
    expected: ['A new meeting date replaces the cancelled one'],
    monitorCommunications: true,
    monitorCommitments: true,
  },
  {
    stageIds: [30, 35],
    investigate: 'Was a summary recorded, and were promises fulfilled?',
    expected: ['A meeting summary is recorded', 'Promises from the meeting are done or still open'],
    monitorCommunications: true,
    monitorCommitments: true,
  },
  {
    stageIds: [40],
    investigate: 'Is the meeting summary still missing, and was a price offer promised?',
    expected: ['The meeting summary is written', 'Any promised offer is sent or still outstanding'],
    monitorCommunications: true,
    monitorCommitments: true,
  },
  {
    stageIds: [50, 55],
    investigate: 'Has the agreement been sent, and are signature questions still open?',
    expected: ['The agreement was sent', 'Client questions about it are answered'],
    monitorCommunications: true,
    monitorCommitments: true,
  },
  {
    stageIds: [51],
    investigate: 'The client declined the price. Is a revised offer or a clear close recorded?',
    expected: ['The decline is recorded', 'A next step is chosen'],
    monitorCommunications: true,
    monitorCommitments: true,
  },
  {
    stageIds: [60],
    investigate: 'Are payment and onboarding requirements fulfilled after the signature?',
    expected: ['A case handler is assigned', 'Payment setup has started'],
    monitorCommunications: true,
    monitorCommitments: true,
  },
  {
    stageIds: [70],
    investigate: 'Is the payment request still unanswered?',
    expected: ['The payment request was sent', 'An unpaid balance is being followed'],
    monitorCommunications: true,
    monitorCommitments: true,
  },
  {
    stageIds: [100, 105, 110, 150],
    investigate: 'What documents, approvals, or legal actions are still missing in the case?',
    expected: ['A handler is assigned', 'Outstanding documents and approvals are tracked'],
    monitorCommunications: true,
    monitorCommitments: true,
  },
  {
    stageIds: [91],
    investigate: 'This lead is dropped. Are any last commitments still open?',
    expected: ['No forgotten promise is left with the client'],
    monitorCommunications: false,
    monitorCommitments: true,
  },
];

const DEFAULT_EXPECTATION: StageExpectation = {
  stageIds: [],
  investigate: 'What is blocking the next step for this stage?',
  expected: ['The current stage requirement is met or explicitly waiting'],
  monitorCommunications: true,
  monitorCommitments: true,
};

export function expectationForStage(stageId: unknown, stageName: string): StageExpectation {
  const numeric = Number(stageId);
  if (Number.isFinite(numeric)) {
    const match = EXPECTATIONS.find((row) => row.stageIds.includes(numeric));
    if (match) return match;
  }
  const name = stageName || getStageName(String(stageId ?? ''));
  const byName = EXPECTATIONS.find((row) =>
    row.stageIds.some((id) => areStagesEquivalent(name, getStageName(String(id)))),
  );
  return byName || DEFAULT_EXPECTATION;
}

export type LeadStageSnapshot = {
  id?: string | number | null;
  lead_number?: string | null;
  lead_type?: string | null;
  stage?: unknown;
  stage_name?: string | null;
  category?: string | null;
  topic?: string | null;
  scheduler?: string | number | null;
  meeting_scheduler_id?: number | null;
  closer?: string | number | null;
  handler?: string | number | null;
  case_handler_id?: string | number | null;
  expert?: string | number | null;
  meeting_date?: string | null;
  meeting_time?: string | null;
  meeting_brief?: string | null;
  follow_up_date?: string | null;
  next_followup?: string | null;
  status?: string | number | null;
};

function filled(value: unknown): boolean {
  if (value == null) return false;
  const text = String(value).trim();
  return Boolean(text) && text !== '---' && text !== '--' && text !== '0';
}

export type StageSignal = {
  id: string;
  title: string;
  detail: string;
};

/** Checks the lead row against the stage rules. Does not invent missing conversations. */
export function stageSignalsForLead(lead: LeadStageSnapshot, stageName: string): StageSignal[] {
  const expectation = expectationForStage(lead.stage, stageName);
  const stageId = Number(lead.stage);
  const signals: StageSignal[] = [];
  const needsScheduler = expectation.stageIds.some((id) => id === 0 || id === 10 || id === 11) || stageId === 0 || stageId === 10 || stageId === 11;
  if (needsScheduler && !hasLeadSchedulerAssigned(lead)) {
    signals.push({
      id: 'stage-scheduler',
      title: 'Assign a scheduler',
      detail: 'This stage expects a scheduler before contact can move on.',
    });
  }
  if ((stageId === 20 || areStagesEquivalent(stageName, 'Meeting scheduled')) && !filled(lead.meeting_date)) {
    signals.push({
      id: 'stage-meeting-date',
      title: 'Meeting date is missing',
      detail: 'The stage says a meeting is scheduled, and the lead has no meeting date.',
    });
  }
  if ((stageId === 40 || areStagesEquivalent(stageName, 'Waiting for Mtng sum')) && !filled(lead.meeting_brief)) {
    signals.push({
      id: 'stage-meeting-brief',
      title: 'Meeting summary is not on the lead',
      detail: 'This stage is waiting for the meeting summary.',
    });
  }
  const signedOrLater = Number.isFinite(stageId) && stageId >= 60 && stageId !== 91;
  if (signedOrLater && !filled(lead.handler) && !filled(lead.case_handler_id)) {
    signals.push({
      id: 'stage-handler',
      title: 'Case handler is not assigned',
      detail: 'After the agreement is signed, the case needs a handler.',
    });
  }
  const followUp = lead.next_followup || lead.follow_up_date;
  if (filled(followUp)) {
    const due = Date.parse(String(followUp));
    if (Number.isFinite(due) && due < Date.now() - 12 * 60 * 60 * 1000) {
      signals.push({
        id: 'stage-follow-up',
        title: 'Follow-up date has passed',
        detail: 'The lead still has a follow-up date in the past.',
      });
    }
  }
  return signals;
}
