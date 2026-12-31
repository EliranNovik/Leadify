const { formatIntakeWhatsAppReply } = require('./whatsappIntakeFormat');

const CLASSIFICATION = new Set(['identifying', 'matched', 'uncategorized', 'unrelated']);
const URGENCY = new Set(['normal', 'high', 'urgent']);
const INTAKE_STATUS = new Set(['identifying', 'collecting', 'ready_for_review']);

const FORBIDDEN_REPLY =
  /\b(we accept(ed)? (your|the) case|you (will|are guaranteed to) win|i advise you to|as your lawyer)\b/i;

function asArray(value) {
  return Array.isArray(value) ? value : [];
}

function validateFactRefs(facts, conversationMessageIds) {
  const allowed = new Set((conversationMessageIds || []).map((id) => String(id)));
  for (const fact of asArray(facts)) {
    const refs = asArray(fact?.messageIds || fact?.message_ids);
    for (const ref of refs) {
      if (!allowed.has(String(ref))) {
        return { ok: false, error: `Fact reference ${ref} is not in the current conversation` };
      }
    }
  }
  return { ok: true };
}

function validateStructuredOutput(raw, {
  activeCategoryIds = [],
  conversationMessageIds = [],
  alreadyIntroduced = false,
  alreadyMentionedLegalReview = false,
  alreadyMentionedMeetingCost = false,
  phase = 'collecting',
  remainingQuestions = 2,
  language = 'en',
  channel = 'whatsapp',
} = {}) {
  if (!raw || typeof raw !== 'object') {
    return { ok: false, error: 'Structured output must be an object' };
  }
  const shouldReply = raw.shouldReply ?? raw.should_reply;
  const classificationStatus = String(raw.classification?.status || '');
  const skipReply = channel === 'email' && (shouldReply === false || classificationStatus === 'unrelated');
  const reply = typeof raw.reply === 'string'
    ? (channel === 'email'
      ? String(raw.reply || '').trim()
      : formatIntakeWhatsAppReply(raw.reply, {
        alreadyIntroduced,
        alreadyMentionedLegalReview,
        alreadyMentionedMeetingCost,
        phase,
        remainingQuestions,
        language,
      }))
    : '';
  if (!reply && !skipReply) return { ok: false, error: 'reply is required' };
  if (FORBIDDEN_REPLY.test(reply)) {
    return { ok: false, error: 'reply violates legal intake limits' };
  }

  const classification = raw.classification && typeof raw.classification === 'object' ? raw.classification : {};
  const status = String(classification.status || '');
  if (!CLASSIFICATION.has(status)) {
    return { ok: false, error: 'classification.status is invalid' };
  }

  let categoryId = classification.categoryId ?? classification.category_id ?? null;
  if (categoryId != null && categoryId !== '') {
    const numeric = Number(categoryId);
    if (!Number.isFinite(numeric) || !activeCategoryIds.map(Number).includes(numeric)) {
      return { ok: false, error: 'categoryId is not an active category' };
    }
    categoryId = numeric;
  } else {
    categoryId = null;
  }
  if (status === 'matched' && categoryId == null) {
    return { ok: false, error: 'matched classification requires a valid categoryId' };
  }
  if (status !== 'matched') categoryId = status === 'matched' ? categoryId : null;

  const urgency = String(raw.urgency || 'normal');
  if (!URGENCY.has(urgency)) return { ok: false, error: 'urgency is invalid' };

  const intakeStatus = String(raw.intakeStatus || raw.intake_status || 'identifying');
  if (!INTAKE_STATUS.has(intakeStatus)) return { ok: false, error: 'intakeStatus is invalid' };

  const intake = raw.intake && typeof raw.intake === 'object' ? raw.intake : {};
  const confirmedFacts = asArray(intake.confirmedFacts || intake.confirmed_facts).map((fact) => ({
    text: String(fact?.text || '').trim(),
    messageIds: asArray(fact?.messageIds || fact?.message_ids).map(String).filter(Boolean),
  })).filter((fact) => fact.text);

  const assumedFacts = asArray(intake.assumedFacts || intake.assumed_facts).map((fact) => ({
    text: String(typeof fact === 'string' ? fact : fact?.text || '').trim(),
  })).filter((fact) => fact.text);

  const refCheck = validateFactRefs(confirmedFacts, conversationMessageIds);
  if (!refCheck.ok) return refCheck;

  return {
    ok: true,
    value: {
      reply,
      classification: {
        status,
        categoryId,
        confidence: Number.isFinite(Number(classification.confidence)) ? Number(classification.confidence) : null,
      },
      intake: {
        summary: String(intake.summary || '').trim(),
        clientName: intake.clientName || intake.client_name || null,
        language: intake.language || null,
        desiredOutcome: intake.desiredOutcome || intake.desired_outcome || null,
        jurisdiction: intake.jurisdiction || null,
        confirmedFacts,
        assumedFacts,
        missingInformation: asArray(intake.missingInformation || intake.missing_information).map(String),
        importantDates: asArray(intake.importantDates || intake.important_dates),
      },
      urgency,
      intakeStatus: phase === 'handover' || phase === 'answering' ? 'ready_for_review' : intakeStatus,
      requiresHuman: phase === 'handover' || phase === 'answering' ? true : Boolean(raw.requiresHuman ?? raw.requires_human),
      handoverReason: raw.handoverReason || raw.handover_reason || (phase === 'handover' || phase === 'answering' ? 'intake_question_limit' : null),
      eligibilityPlausible: raw.eligibilityPlausible ?? raw.eligibility_plausible ?? null,
      enoughInformation: raw.enoughInformation ?? raw.enough_information ?? null,
      meeting: raw.meeting && typeof raw.meeting === 'object' ? raw.meeting : null,
      clientTurn: raw.clientTurn && typeof raw.clientTurn === 'object'
        ? raw.clientTurn
        : (raw.client_turn && typeof raw.client_turn === 'object' ? raw.client_turn : null),
      clientEmail: raw.clientEmail || raw.client_email || raw.intake?.clientEmail || null,
      shouldReply: skipReply ? false : (shouldReply !== false),
      skipReason: raw.skipReason || raw.skip_reason || (skipReply ? 'unrelated' : null),
    },
  };
}

function messageLooksLikeOptOut(text, phrases) {
  const value = String(text || '').trim().toLowerCase();
  if (!value) return false;
  return (phrases || []).some((phrase) => value === String(phrase || '').trim().toLowerCase());
}

function completenessScore(session, requiredFields) {
  const fields = requiredFields && requiredFields.length ? requiredFields : ['inquiry_summary', 'desired_outcome'];
  const values = {
    inquiry_summary: session?.inquiry_summary,
    desired_outcome: session?.desired_outcome,
    jurisdiction: session?.jurisdiction,
    client_name: session?.client_name,
  };
  let filled = 0;
  for (const field of fields) {
    const key = String(field);
    const value = values[key] != null ? values[key] : session?.[key];
    if (value != null && String(value).trim()) filled += 1;
  }
  return fields.length ? filled / fields.length : 0;
}

module.exports = {
  validateStructuredOutput,
  validateFactRefs,
  messageLooksLikeOptOut,
  completenessScore,
};
