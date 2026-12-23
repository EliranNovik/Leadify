const TERMINAL_STATES = new Set(['closed', 'opted_out', 'ineligible']);

const ACTIVE_AI_STATES = new Set(['opened', 'identifying', 'collecting']);

const PERMITTED_ACTIONS = {
  opened: ['classify', 'extract', 'ask', 'escalate'],
  identifying: ['classify', 'extract', 'ask', 'escalate', 'mark_uncategorized', 'mark_unrelated'],
  collecting: ['classify', 'extract', 'ask', 'escalate', 'mark_ready'],
  ready_for_review: ['extract', 'escalate', 'handover_ack'],
  human_owned: ['suggest_if_requested'],
  paused: ['suggest'],
  opted_out: [],
  closed: [],
  ineligible: [],
};

function isTerminalLifecycle(lifecycle) {
  return TERMINAL_STATES.has(String(lifecycle || ''));
}

function permittedActionsFor(lifecycle) {
  return PERMITTED_ACTIONS[lifecycle] ? [...PERMITTED_ACTIONS[lifecycle]] : [];
}

function actionAllowed(lifecycle, action) {
  return permittedActionsFor(lifecycle).includes(action);
}

function canSendAutomatedReply(lifecycle) {
  return ACTIVE_AI_STATES.has(lifecycle) || lifecycle === 'ready_for_review';
}

function shouldPauseIntakeAfterOutbound(body) {
  if (body?.intakeAssisted) return false;
  if (body?.skipIntakeTakeover) return false;
  return true;
}

function canCreateCopilotSuggestion(lifecycle) {
  return canSendAutomatedReply(lifecycle) || lifecycle === 'paused';
}

function nextLifecycleAfterModel(current, output) {
  if (isTerminalLifecycle(current) || current === 'human_owned' || current === 'paused' || current === 'ready_for_review') {
    return current;
  }
  if (output?.classification?.status === 'unrelated') return 'closed';
  if (output?.requiresHuman && output?.intakeStatus !== 'ready_for_review') {
    return current === 'opened' ? 'identifying' : current;
  }
  if (output?.intakeStatus === 'ready_for_review') return 'ready_for_review';
  if (output?.classification?.status === 'identifying' || current === 'opened') return 'identifying';
  return 'collecting';
}

module.exports = {
  TERMINAL_STATES,
  PERMITTED_ACTIONS,
  isTerminalLifecycle,
  permittedActionsFor,
  actionAllowed,
  canSendAutomatedReply,
  canCreateCopilotSuggestion,
  nextLifecycleAfterModel,
  shouldPauseIntakeAfterOutbound,
};
