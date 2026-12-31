const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const {
  permittedActionsFor,
  canSendAutomatedReply,
  nextLifecycleAfterModel,
  shouldPauseIntakeAfterOutbound,
} = require('./whatsappIntakeLifecycle');
const { validateStructuredOutput, validateFactRefs, messageLooksLikeOptOut, completenessScore } = require('./whatsappIntakeValidate');
const { isAuthorizedTestPhone, datasetForPhone, automationModeForPhone } = require('./whatsappIntakeTestMode');
const { evaluateIntakeEligibility, shouldShowOnWhatsAppLeads } = require('./whatsappIntakeEligibility');
const { replyHash } = require('../services/whatsappIntakeSend');
const { conversationAlreadyIntroduced, conversationAlreadyMentionedLegalReview, conversationAlreadyMentionedMeetingCost, formatIntakeWhatsAppReply, countIntakeQuestionsAsked, intakeQuestionState } = require('./whatsappIntakeFormat');
const { selectCurrentIntakeMessages } = require('./whatsappIntakeHistory');
const { shouldRestartTestInquiry } = require('./whatsappIntakeNewInquiry');
const {
  shouldSendPartnerReferral,
  shouldDeclineOfficeCategory,
  shouldCreatePartnerReferralLead,
  categoryConfirmedForReferral,
  pickPartnerReferralTemplate,
  officeDeclineReply,
  partnerReferralExplanationReply,
  ensurePartnerReferralExplanation,
  partnerReferralExplanationAlreadySent,
} = require('./whatsappIntakePartnerReferral');
const {
  inboundWhatsAppMessageId,
  shouldShowIntakeTyping,
  typingIndicatorPayload,
  startIntakeTyping,
} = require('./whatsappIntakeTyping');
const {
  pickDisplayName,
  friendlyIntakeError,
  friendlyAuditAction,
  uniqueByClient,
} = require('./whatsappIntakeActivity');
const {
  linkFromMessageRows,
  phoneDigitsMatch,
} = require('./whatsappIntakeCrmLink');
const {
  detectTextLanguage,
  intakeMessageText,
  extractDocxText,
} = require('./whatsappIntakeMedia');
const { conversationLanguage } = require('./whatsappIntakeFormat');
const {
  handoverAlreadySaid,
  categoryLooksEligible,
  factsLookFarFetched,
  farFetchedMeetingReply,
  clientAskedToCancelMeeting,
  meetingCancelAckReply,
  shouldCreateIntakeLead,
  shouldOfferIntakeMeeting,
  parseMeetingRequest,
  clientAskedForMeeting,
  clientAskedMeetingCost,
  ensureMeetingCostAnswer,
  meetingCostReply,
  meetingCostFollowUpReply,
  stripTimezoneAsk,
  ensureMeetingCountryQuestion,
  meetingCountryQuestion,
  meetingPlaceQuestion,
  meetingCityQuestion,
  ensureMeetingCityQuestion,
  ensureMeetingPlaceQuestion,
  meetingBookedReply,
  parseMeetingLocationChoice,
  meetingLocationQuestion,
  ensureMeetingLocationQuestion,
  meetingUnavailableReply,
  meetingIsraelQuestion,
  meetingLocationStep,
  ensureIsraelPresenceQuestion,
  stripOfficeOffer,
  stripModelBookingConfirm,
  resolveMeetingLocation,
  clientSaidAbroad,
  keepOneMeetingQuestion,
  ensureMeetingDateTimeQuestion,
} = require('./whatsappIntakeActions');
const { interpretClientTurn, classifyLastAssistantAsk } = require('./whatsappIntakeClientTurn');
const { runIntakeCrmActions } = require('../services/whatsappIntakeCrmActions');
const { ensureEmailMeetingLocationOffer } = require('./emailIntakeFormat');
const { countryIsoFromAlias, extractCountryHint } = require('./whatsappIntakeCountry');
const {
  resolveMeetingWhen,
  pickOfferedSlotTimes,
  normalizeMeetingDate,
  normalizeMeetingTime,
  parseMeetingAvailability,
  filterSlotsForAvailability,
  clientSaidAnytime,
  clientAgreedToMeetingProposal,
} = require('./whatsappIntakeMeetingTime');
const {
  countryHasMultipleTimezones,
  findPlaceInText,
  resolveClientPlace,
  looksLikeCurrentLocationAnswer,
} = require('./whatsappIntakePlace');
const { formatWhatsAppIntakeCaseFacts } = require('./whatsappIntakeCaseFacts');
const { languageFields, intakeLeadDisplayName } = require('../services/whatsappIntakeLeadService');
const {
  bookingConfirmationLanguage,
  pickBookingWhatsAppTemplate,
} = require('./bookingConfirmationLanguage');

describe('whatsapp intake lifecycle', () => {
  it('permits only the actions defined for each state', () => {
    assert.deepEqual(permittedActionsFor('opted_out'), []);
    assert.ok(permittedActionsFor('collecting').includes('mark_ready'));
    assert.equal(canSendAutomatedReply('human_owned'), false);
    assert.equal(canSendAutomatedReply('collecting'), true);
  });

  it('moves a completed intake to ready_for_review', () => {
    assert.equal(
      nextLifecycleAfterModel('collecting', { intakeStatus: 'ready_for_review', classification: { status: 'matched' } }),
      'ready_for_review',
    );
    assert.equal(
      nextLifecycleAfterModel('ready_for_review', { intakeStatus: 'collecting', classification: { status: 'matched' } }),
      'ready_for_review',
    );
  });
});

describe('whatsapp intake validation', () => {
  it('rejects invented category ids and foreign fact refs', () => {
    const badCategory = validateStructuredOutput({
      reply: 'Hello',
      classification: { status: 'matched', categoryId: 999 },
      intake: { confirmedFacts: [] },
      urgency: 'normal',
      intakeStatus: 'collecting',
    }, { activeCategoryIds: [12], conversationMessageIds: [1] });
    assert.equal(badCategory.ok, false);

    const badRef = validateFactRefs([{ text: 'lives abroad', messageIds: ['88'] }], [1, 2]);
    assert.equal(badRef.ok, false);
  });

  it('accepts a valid structured payload', () => {
    const result = validateStructuredOutput({
      reply: 'Is your spouse currently living in Israel?',
      classification: { status: 'matched', categoryId: 12, confidence: 0.9 },
      intake: {
        summary: 'Spouse status',
        confirmedFacts: [{ text: 'Spouse is abroad', messageIds: [1] }],
        assumedFacts: [{ text: 'May need a visa' }],
        missingInformation: ['Nationality'],
      },
      urgency: 'normal',
      intakeStatus: 'collecting',
    }, { activeCategoryIds: [12], conversationMessageIds: [1] });
    assert.equal(result.ok, true);
    assert.equal(result.value.classification.categoryId, 12);
  });

  it('detects opt-out phrases and scores completeness', () => {
    assert.equal(messageLooksLikeOptOut('STOP', ['stop']), true);
    assert.equal(completenessScore({ inquiry_summary: 'Help', desired_outcome: '' }, ['inquiry_summary', 'desired_outcome']), 0.5);
  });
});

describe('whatsapp intake test mode', () => {
  const config = { enabled: true, mode: 'disabled', test_mode_enabled: true, test_phone: '0501234567', test_mode: 'autopilot' };

  it('normalizes the test phone before matching', () => {
    assert.equal(isAuthorizedTestPhone('+972 50-123-4567', config), true);
    assert.equal(datasetForPhone('0501234567', config), 'test');
    assert.equal(automationModeForPhone('0501234567', config), 'autopilot');
    assert.equal(automationModeForPhone('0501234567', { ...config, enabled: false }), 'autopilot');
    assert.equal(automationModeForPhone('0509999999', { ...config, enabled: false }), 'disabled');
    const multi = { ...config, test_phone: '0501234567\n0508888888' };
    assert.equal(isAuthorizedTestPhone('0508888888', multi), true);
    assert.equal(datasetForPhone('0508888888', multi), 'test');
    assert.equal(automationModeForPhone('0508888888', multi), 'autopilot');
  });

  it('bypasses CRM eligibility only for the test phone', () => {
    const testResult = evaluateIntakeEligibility({
      phone: '0501234567',
      message: { direction: 'in', business_phone_number_id: null },
      session: { lifecycle: 'collecting' },
      config,
      linkedToExistingCase: true,
      leadStage: 80,
    });
    assert.equal(testResult.eligible, true);

    const other = evaluateIntakeEligibility({
      phone: '0509999999',
      message: { direction: 'in', business_phone_number_id: null },
      session: { lifecycle: 'collecting' },
      config,
      linkedToExistingCase: true,
      leadStage: 80,
    });
    assert.equal(other.eligible, false);

    const ownLead = evaluateIntakeEligibility({
      phone: '0509999999',
      message: { direction: 'in', business_phone_number_id: null },
      session: { lifecycle: 'ready_for_review', intake_created_lead_id: 'lead-1' },
      config,
      linkedToExistingCase: true,
      linkedLeadId: 'lead-1',
      leadStage: 10,
    });
    assert.equal(ownLead.eligible, true);

    const continuedFromEmail = evaluateIntakeEligibility({
      phone: '0509999999',
      message: { direction: 'in', business_phone_number_id: null },
      session: { lifecycle: 'collecting', email_intake_conversation_id: 'email-1' },
      config,
      linkedToExistingCase: true,
      linkedLeadId: 'other-lead',
      leadStage: 10,
    });
    assert.equal(continuedFromEmail.eligible, true);

    const landingWhatsApp = evaluateIntakeEligibility({
      phone: '0509999999',
      message: { direction: 'in', business_phone_number_id: null },
      session: { lifecycle: 'identifying' },
      config,
      linkedToExistingCase: true,
      linkedLeadId: 'landing-lead',
      leadStage: 0,
      landingWhatsAppLead: true,
    });
    assert.equal(landingWhatsApp.eligible, true);
  });

  it('restores normal list filtering when test mode is off', () => {
    assert.equal(shouldShowOnWhatsAppLeads({ phone: '0501234567', config: { ...config, test_mode_enabled: false }, normallyVisible: false }), false);
    assert.equal(shouldShowOnWhatsAppLeads({ phone: '0501234567', config, normallyVisible: false }), true);
  });
});

describe('whatsapp intake send and takeover guards', () => {
  it('blocks automated replies after a human takeover', () => {
    const paused = evaluateIntakeEligibility({
      phone: '0509999999',
      message: { direction: 'in', business_phone_number_id: null },
      session: { lifecycle: 'human_owned' },
      config: { enabled: true, mode: 'autopilot', test_mode_enabled: false },
    });
    assert.equal(paused.automationPaused, true);
    assert.equal(canSendAutomatedReply('human_owned'), false);
    assert.equal(canSendAutomatedReply('ready_for_review'), true);
    assert.equal(shouldPauseIntakeAfterOutbound({}), true);
    assert.equal(shouldPauseIntakeAfterOutbound({ intakeAssisted: true }), false);
    assert.equal(shouldPauseIntakeAfterOutbound({ skipIntakeTakeover: true }), false);
  });

  it('formats intake replies with line breaks and WhatsApp bold', () => {
    const formatted = formatIntakeWhatsAppReply('Hello. Thank you for contacting Decker, Pex, Levi. I am the virtual intake assistant and I will collect the details our legal team needs for an initial review. **Next step**: please confirm the country where the matter is taking place. Which documents do you already have?');
    assert.match(formatted, /\n/);
    assert.match(formatted, /\*Next step\*/);
    assert.equal(formatted.includes('**'), false);
    assert.equal(formatIntakeWhatsAppReply('Hello\\n\\nPlease confirm *the country*.'), 'Hello\n\nPlease confirm *the country*.');
  });

  it('keeps the intake introduction only on the first reply to a number', () => {
    const followUp = 'I am the virtual intake assistant for Decker, Pex, Levi.\n\nThank you for that detail.\n\nWhich *documents* do you already have?';
    assert.equal(conversationAlreadyIntroduced([{ direction: 'out', sender_name: 'Intake Assistant', message: 'Hello' }]), true);
    assert.equal(conversationAlreadyIntroduced([{
      direction: 'out',
      sender_name: 'Intake Assistant',
      message_type: 'template',
      message: 'I am the firm’s virtual intake assistant. Please reply to this message.',
    }]), false);
    assert.equal(conversationAlreadyIntroduced([{
      direction: 'out',
      sender_name: 'Intake Assistant',
      message_type: 'text',
      template_id: 56,
      message: 'Thank you for contacting Decker, Pex & CO. Please reply to this message.',
    }]), false);
    assert.equal(
      formatIntakeWhatsAppReply(followUp, { alreadyIntroduced: true }),
      'Thank you for that detail.\n\nWhich *documents* do you already have?',
    );
    assert.match(formatIntakeWhatsAppReply(followUp, { alreadyIntroduced: false }), /virtual intake assistant/);
  });

  it('mentions legal-team review only once and keeps later replies to short follow-ups', () => {
    const followUp = 'Thank you for that detail.\n\nOur legal team will review the matter.\n\nWhich *country* is this about?\n\nWhen did this start?\n\nDo you already have documents?';
    assert.equal(conversationAlreadyMentionedLegalReview([{ direction: 'out', message: 'Our legal team will review the matter.' }]), true);
    const formatted = formatIntakeWhatsAppReply(followUp, { alreadyIntroduced: true, alreadyMentionedLegalReview: true, remainingQuestions: 4 });
    assert.equal(/legal team will review/i.test(formatted), false);
    assert.equal((formatted.match(/\?/g) || []).length, 1);
    assert.match(formatted, /Which \*country\* is this about\?/);
  });

  it('stops intake questions after five and hands the inquiry to the team', () => {
    const asked = [
      { direction: 'out', sender_name: 'Intake Assistant', message: 'Which country is this about?' },
      { direction: 'out', sender_name: 'Intake Assistant', message: 'When did this start?' },
      { direction: 'out', sender_name: 'Intake Assistant', message: 'Do you already have documents?' },
      { direction: 'out', sender_name: 'Intake Assistant', message: 'Has a process already started?' },
      { direction: 'out', sender_name: 'Intake Assistant', message: 'What result are you hoping for?' },
    ];
    assert.equal(countIntakeQuestionsAsked(asked), 5);
    assert.equal(intakeQuestionState(asked).phase, 'handover');
    const emailRounds = [
      { direction: 'out', sender_name: 'Intake Assistant', message: '1. Which family member?\n2. Did they hold citizenship?\n3. When did they leave?' },
      { direction: 'out', sender_name: 'Intake Assistant', message: 'Which city are you currently in?\n1. Why did he leave in 1934?' },
    ];
    assert.equal(intakeQuestionState(emailRounds, null, { channel: 'email' }).phase, 'handover');
    assert.equal(intakeQuestionState(emailRounds.slice(0, 1), null, { channel: 'email' }).phase, 'collecting');
    const formatted = formatIntakeWhatsAppReply(
      'Thank you.\n\nWhich other documents do you have?',
      { alreadyIntroduced: true, phase: 'handover', language: 'en' },
    );
    assert.equal(/\?/.test(formatted), false);
    assert.match(formatted, /move this inquiry to our \*team\*/i);
    assert.match(formatted, /get back to you/i);
  });

  it('answers later questions after handover without starting a new questionnaire', () => {
    const handedOver = [
      { direction: 'out', sender_name: 'Intake Assistant', message: 'Which country is this about?' },
      { direction: 'out', sender_name: 'Intake Assistant', message: 'When did this start?' },
      { direction: 'out', sender_name: 'Intake Assistant', message: 'Do you already have documents?' },
      { direction: 'out', sender_name: 'Intake Assistant', message: 'Has a process already started?' },
      { direction: 'out', sender_name: 'Intake Assistant', message: 'What result are you hoping for?' },
      { direction: 'out', sender_name: 'Intake Assistant', message: 'Thank you. I will now move this inquiry to our *team*, and they will get back to you.' },
    ];
    assert.equal(intakeQuestionState(handedOver).phase, 'answering');
    const formatted = formatIntakeWhatsAppReply(
      'Our office hours are Sunday to Thursday.\n\nWould you like to book a meeting?\n\nWhich other documents do you have?',
      { alreadyIntroduced: true, phase: 'answering', language: 'en' },
    );
    assert.match(formatted, /Sunday to Thursday/);
    assert.match(formatted, /book a meeting/);
    assert.equal(/other documents/i.test(formatted), false);
    assert.equal(/move this inquiry/i.test(formatted), false);
    assert.match(
      formatIntakeWhatsAppReply('You are welcome. I am here if you need anything else.', {
        alreadyIntroduced: true,
        phase: 'answering',
        language: 'en',
      }),
      /You are welcome/,
    );
  });

  it('keeps intake history on the current inquiry and drops older office threads', () => {
    const selected = selectCurrentIntakeMessages([
      { id: 1, whatsapp_message_id: 'old', direction: 'out', sender_name: 'Staff', message: 'Earlier case update', sent_at: '2026-12-14T15:00:00.000Z' },
      { id: 2, whatsapp_message_id: 'open', direction: 'in', sender_name: 'Client', message: 'New inquiry', sent_at: '2026-12-21T12:41:57.000Z' },
      { id: 3, whatsapp_message_id: 'open', direction: 'in', sender_name: 'Client', message: 'New inquiry', sent_at: '2026-12-21T12:41:57.000Z' },
      { id: 4, whatsapp_message_id: 'notice', direction: 'out', sender_name: 'Clock-in alert', message: 'Clock out soon', sent_at: '2026-12-21T12:42:00.000Z' },
      { id: 5, whatsapp_message_id: 'reply', direction: 'out', sender_name: 'Intake Assistant', message: 'Which year?', sent_at: '2026-12-21T12:46:42.000Z' },
    ], { created_at: '2026-12-21T12:46:27.000Z' });
    assert.deepEqual(selected.map((row) => row.id), [2, 5]);
  });

  it('starts a new test-phone inquiry as a new chat after the previous one was handed over', () => {
    const finished = { lifecycle: 'ready_for_review', intake_created_lead_id: 'lead-1' };
    assert.equal(shouldRestartTestInquiry({
      testPhone: true,
      session: finished,
      inboundText: 'Hi, I want to get the Austrian Citizenship. Can you help me?',
    }), true);
    assert.equal(shouldRestartTestInquiry({
      testPhone: true,
      session: finished,
      inboundText: 'I have a new inquiry',
    }), true);
    assert.equal(shouldRestartTestInquiry({
      testPhone: true,
      session: finished,
      inboundText: 'Can you book a meeting?',
    }), false);
    assert.equal(shouldRestartTestInquiry({
      testPhone: true,
      session: finished,
      inboundText: 'Tomorrow at 15:00',
    }), false);
    assert.equal(shouldRestartTestInquiry({
      testPhone: false,
      session: finished,
      inboundText: 'Hi, I want to get the Austrian Citizenship. Can you help me?',
    }), false);

    const selected = selectCurrentIntakeMessages([
      { id: 1, whatsapp_message_id: 'old', direction: 'in', sender_name: 'Client', message: 'German passport', sent_at: '2026-12-23T08:00:00.000Z' },
      { id: 2, whatsapp_message_id: 'old-reply', direction: 'out', sender_name: 'Intake Assistant', message: 'I will now move this inquiry to our team?', sent_at: '2026-12-23T08:01:00.000Z' },
      { id: 3, whatsapp_message_id: 'new', direction: 'in', sender_name: 'Client', message: 'Hi, I want to get the Austrian Citizenship. Can you help me?', sent_at: '2026-12-23T09:45:24.000Z' },
    ], { created_at: '2026-12-23T09:45:24.000Z', landing_source: 'test_new_inquiry', lifecycle: 'opened' });
    assert.deepEqual(selected.map((row) => row.id), [3]);
    assert.equal(intakeQuestionState(selected, { lifecycle: 'opened' }).phase, 'collecting');
    assert.equal(intakeQuestionState(selected, { lifecycle: 'opened' }).questionsAsked, 0);
  });

  it('treats identical reply text as the same application-level send hash', () => {
    assert.equal(replyHash('Hello'), replyHash('Hello'));
    assert.notEqual(replyHash('Hello'), replyHash('Hello there'));
  });

  it('keeps a newer inbound from remaining eligible for a stale human-owned session send', () => {
    assert.equal(canSendAutomatedReply('paused'), false);
    assert.equal(canSendAutomatedReply('opted_out'), false);
  });
});

describe('whatsapp intake partner referral', () => {
  const categoryConfig = [{ category_id: 12, partner_referral: true, partner_referral_template_ids: [88, 89] }];

  it('waits until the category is confirmed', () => {
    assert.equal(categoryConfirmedForReferral({
      session: {},
      classification: { status: 'identifying', categoryId: 12, confidence: 0.9 },
    }), false);
    assert.equal(shouldSendPartnerReferral({
      session: {},
      classification: { status: 'matched', categoryId: 12, confidence: 0.4 },
      categoryId: 12,
      categoryConfig,
    }), null);
  });

  it('sends only after a confident match or a staff override', () => {
    assert.deepEqual(shouldSendPartnerReferral({
      session: { inquiry_summary: 'Needs a partner service' },
      classification: { status: 'matched', categoryId: 12, confidence: 0.9 },
      categoryId: 12,
      categoryConfig,
    }), { categoryId: 12, templateIds: [88, 89], templateId: 88 });
    assert.deepEqual(shouldSendPartnerReferral({
      session: {},
      classification: { status: 'identifying', categoryId: null, confidence: 0.2 },
      overrideId: 12,
      categoryId: 12,
      categoryConfig,
    }), { categoryId: 12, templateIds: [88, 89], templateId: 88 });
    assert.equal(shouldSendPartnerReferral({
      session: { partner_referral_sent_at: '2026-12-23T00:00:00.000Z' },
      classification: { status: 'matched', categoryId: 12, confidence: 0.95 },
      categoryId: 12,
      categoryConfig,
    }), null);
    assert.equal(shouldCreatePartnerReferralLead({
      session: { inquiry_summary: 'Needs a partner service' },
      classification: { status: 'matched', categoryId: 12, confidence: 0.9 },
      categoryId: 12,
      categoryConfig,
      channel: 'whatsapp',
    }), true);
    assert.equal(shouldCreatePartnerReferralLead({
      session: { intake_created_lead_id: 'lead-1' },
      classification: { status: 'matched', categoryId: 12, confidence: 0.9 },
      categoryId: 12,
      categoryConfig,
      channel: 'whatsapp',
    }), false);
  });

  it('declines the category when partner referral is on and no template is connected', () => {
    const declinedConfig = [{ category_id: 12, partner_referral: true, partner_referral_template_ids: [] }];
    assert.equal(shouldDeclineOfficeCategory({
      session: { inquiry_summary: 'Needs this service' },
      classification: { status: 'matched', categoryId: 12, confidence: 0.9 },
      categoryId: 12,
      categoryConfig: declinedConfig,
    }), true);
    assert.equal(shouldSendPartnerReferral({
      session: { inquiry_summary: 'Needs this service' },
      classification: { status: 'matched', categoryId: 12, confidence: 0.9 },
      categoryId: 12,
      categoryConfig: declinedConfig,
    }), null);
    assert.equal(shouldCreatePartnerReferralLead({
      session: { inquiry_summary: 'Needs this service' },
      classification: { status: 'matched', categoryId: 12, confidence: 0.9 },
      categoryId: 12,
      categoryConfig: declinedConfig,
      channel: 'whatsapp',
    }), false);
    assert.match(officeDeclineReply('he'), /עורך דין/);
    assert.match(officeDeclineReply('en'), /need a lawyer/);
    assert.match(officeDeclineReply('ar'), /محام/);
    assert.equal(
      require('./whatsappIntakePartnerReferral').resolveOfficeDeclineReply(
        'Thank you for reaching out. Our office no longer handles this matter. Do you have another inquiry for which you need a lawyer?',
        'ar',
      ),
      officeDeclineReply('ar'),
    );
  });

  it('explains the office referral before the template step', () => {
    assert.match(partnerReferralExplanationReply('en'), /does not handle this type of case/);
    assert.match(partnerReferralExplanationReply('en'), /colleagues/);
    assert.match(partnerReferralExplanationReply('he'), /עמיתים/);
    assert.equal(
      ensurePartnerReferralExplanation('Our office does not handle this type of case, but we can refer you to our colleagues.', 'en'),
      'Our office does not handle this type of case, but we can refer you to our colleagues.',
    );
    assert.equal(
      ensurePartnerReferralExplanation('Please share your full name.', 'en'),
      partnerReferralExplanationReply('en'),
    );
    assert.equal(partnerReferralExplanationAlreadySent([
      { direction: 'in', message: 'I need this service' },
      { direction: 'out', message: partnerReferralExplanationReply('en'), message_type: 'text' },
    ]), true);
    assert.equal(partnerReferralExplanationAlreadySent([
      { direction: 'in', message: 'I need this service' },
      { direction: 'out', message: partnerReferralExplanationReply('en'), message_type: 'text' },
      { direction: 'out', message: 'Partner template', message_type: 'template' },
    ]), false);
  });

  it('opens a lead and offers a meeting only after handover when the category looks eligible', () => {
    const session = {
      lifecycle: 'ready_for_review',
      classification_status: 'matched',
      category_id: 12,
      confidence: 0.9,
      inquiry_summary: 'Client needs help with a real immigration file.',
      client_name: 'Dana',
      confirmed_facts: [{ text: 'The process has not started.' }],
    };
    const output = {
      reply: 'I will now move this inquiry to our legal team.',
      intakeStatus: 'ready_for_review',
      classification: { status: 'matched', categoryId: 12, confidence: 0.9 },
      eligibilityPlausible: true,
    };
    assert.equal(handoverAlreadySaid(session, output), true);
    assert.equal(categoryLooksEligible({ session, output, categoryConfig: [] }), true);
    assert.equal(shouldCreateIntakeLead({ session, output, categoryConfig: [], handedOver: true }), true);
    assert.equal(shouldOfferIntakeMeeting({ session, output, categoryConfig: [], handedOver: true }), true);
    assert.equal(shouldCreateIntakeLead({
      session,
      output: { ...output, eligibilityPlausible: false },
      categoryConfig: [],
      handedOver: true,
    }), false);
    assert.equal(categoryLooksEligible({
      session,
      output: { ...output, eligibilityPlausible: null },
      categoryConfig: [],
    }), false);
    assert.equal(factsLookFarFetched({
      session: {
        inquiry_summary: 'Client wants to make Aliyah from India and live in Israel forever.',
        confirmed_facts: [
          { text: 'The client just wants to live in Israel.' },
          { text: 'The client has no Israeli family members.' },
        ],
      },
      output: { eligibilityPlausible: true, intake: { summary: 'Wants to move to Israel permanently.' } },
      messages: [
        { direction: 'in', text: 'hi I want to make Aliyah from India' },
        { direction: 'in', text: 'just want to live in Israel' },
        { direction: 'in', text: 'for ever' },
        { direction: 'in', text: 'no' },
      ],
      categoryName: 'Aliyah',
    }), true);
    assert.equal(categoryLooksEligible({
      session: { classification_status: 'matched', category_id: 12, confidence: 0.9 },
      output: {
        classification: { status: 'matched', categoryId: 12, confidence: 0.9 },
        eligibilityPlausible: true,
        intake: { summary: 'Wants to live in Israel forever.' },
      },
      categoryConfig: [],
      categoryName: 'Aliyah',
      messages: [{ direction: 'in', text: 'just want to live in Israel' }],
    }), false);
    assert.equal(factsLookFarFetched({
      session: {
        lifecycle: 'identifying',
        classification_status: 'matched',
        category_id: 94,
        inquiry_summary: 'הפונה מבקש ייעוץ לגבי קבלת גרין קארד לילד.',
        missing_information: ['מעמד ההורים בארצות הברית'],
      },
      output: {
        eligibilityPlausible: false,
        intakeStatus: 'identifying',
        intake: {
          summary: 'הפונה מבקש ייעוץ לגבי קבלת גרין קארד לילד.',
          missingInformation: ['מעמד ההורים בארצות הברית'],
        },
      },
      categoryName: 'Green Cards',
      messages: [{ direction: 'in', message: 'היי מחפש ייעוץ להוציא גרין קארד לילד' }],
    }), false);
    assert.equal(shouldCreateIntakeLead({
      session: { ...session, lifecycle: 'collecting' },
      output: { ...output, intakeStatus: 'collecting' },
      categoryConfig: [],
      handedOver: false,
    }), false);
    assert.equal(shouldCreateIntakeLead({
      session: { ...session, lifecycle: 'collecting' },
      output: { ...output, intakeStatus: 'collecting' },
      categoryConfig: [],
      handedOver: false,
      allowBeforeHandover: true,
    }), true);
    assert.equal(shouldOfferIntakeMeeting({
      session: { ...session, lifecycle: 'collecting' },
      output: { ...output, intakeStatus: 'collecting' },
      categoryConfig: [],
      handedOver: false,
      allowBeforeHandover: true,
    }), true);
    assert.deepEqual(parseMeetingRequest({
      meeting: { requested: true, confirmed: true, date: '2026-12-28', time: '10:00' },
    }, 'Yes, please book it'), {
      requested: true,
      confirmed: true,
      date: '2026-12-28',
      time: '10:00',
      timezone: null,
      country: null,
      city: null,
      location: null,
    });
    assert.equal(
      stripTimezoneAsk('What date and time would work best for your meeting? Please include your time zone.'),
      'What date and time would work best for your meeting?',
    );
    assert.equal(
      ensureMeetingCountryQuestion('What date and time would work best for your meeting? Please include your time zone.', 'en'),
      meetingPlaceQuestion('en'),
    );
    assert.match(meetingPlaceQuestion('en'), /city/);
    assert.equal(/country/i.test(meetingPlaceQuestion('en')), false);
    assert.match(meetingCityQuestion('en', 'US'), /city or state/);
    assert.match(meetingCityQuestion('en', 'RU'), /city/);
    assert.equal(
      ensureMeetingCityQuestion('What date and time would work best for the meeting?', 'en', 'US'),
      meetingCityQuestion('en', 'US'),
    );
    assert.equal(countryHasMultipleTimezones('US'), true);
    assert.equal(countryHasMultipleTimezones('RU'), true);
    assert.equal(countryHasMultipleTimezones('IL'), false);
    assert.equal(findPlaceInText('I live in New York')?.timezone, 'America/New_York');
    assert.equal(findPlaceInText('California')?.timezone, 'America/Los_Angeles');
    assert.equal(findPlaceInText('Moscow')?.timezone, 'Europe/Moscow');
    assert.equal(findPlaceInText('Vladivostok')?.timezone, 'Asia/Vladivostok');
    assert.equal(findPlaceInText('מוסקבה')?.timezone, 'Europe/Moscow');
    assert.equal(countryIsoFromAlias('Israel'), 'IL');
    assert.equal(countryIsoFromAlias('ישראל'), 'IL');
    assert.equal(extractCountryHint('I am from Canada'), 'Canada');
    assert.equal(countryIsoFromAlias('No'), null);
    assert.equal(countryIsoFromAlias('in'), null);
    assert.equal(countryIsoFromAlias('US'), 'US');
    assert.equal(extractCountryHint('No'), null);
    assert.equal(looksLikeCurrentLocationAnswer('No'), false);
    assert.equal(looksLikeCurrentLocationAnswer('Yes'), false);
    assert.equal(looksLikeCurrentLocationAnswer('Miami'), true);
    assert.equal(parseMeetingLocationChoice('Ramat Gan please'), 'Ramat Gan Office');
    assert.equal(parseMeetingLocationChoice('Teams'), 'Teams');
    assert.equal(parseMeetingLocationChoice('In the meantime, would you like to book a meeting with the office to discuss the case?', { allowOfficeAlias: true }), null);
    assert.equal(resolveMeetingLocation({
      session: {},
      output: {},
      inboundText: 'Yes',
      countryIso: null,
      language: 'en',
      messages: [
        { direction: 'out', message: 'In the meantime, would you like to book a meeting with the office to discuss the case?' },
        { direction: 'in', message: 'Yes' },
      ],
    }), null);
    assert.match(meetingLocationQuestion('en'), /Ramat Gan/);
    assert.match(meetingLocationQuestion('en'), /online/);
    assert.match(meetingLocationQuestion('he'), /רמת גן/);
    assert.match(meetingLocationQuestion('he'), /אונליין/);
    assert.match(meetingLocationQuestion('en'), /\*Ramat Gan\*[\s\S]*\n\nOr online\?/);
    assert.equal(/\*online\*/i.test(meetingLocationQuestion('en')), false);
    assert.match(meetingLocationQuestion('he'), /\*רמת גן\*[\s\S]*\n\nאו אונליין\?/);
    assert.equal(/\*אונליין\*/.test(meetingLocationQuestion('he')), false);
    assert.equal(
      ensureMeetingLocationQuestion('Would you prefer the meeting at our office in *Ramat Gan*, or *online*?', 'en'),
      meetingLocationQuestion('en'),
    );
    assert.equal(meetingLocationStep({ language: 'en', countryIso: null, location: null }), null);
    assert.equal(meetingLocationStep({ language: 'he', countryIso: null, location: null }), 'office_or_online');
    assert.equal(meetingLocationStep({ language: 'en', countryIso: 'IL', location: null }), 'office_or_online');
    assert.equal(meetingLocationStep({ language: 'en', countryIso: 'CH', location: null }), null);
    assert.equal(meetingLocationStep({ language: 'he', countryIso: 'DE', location: null }), null);
    assert.equal(meetingLocationStep({ language: 'he', countryIso: null, location: null, saidAbroad: true }), null);
    assert.equal(clientSaidAbroad('אני גר בחו״ל'), true);
    assert.equal(clientSaidAbroad('I live abroad'), true);
    assert.equal(resolveMeetingLocation({
      session: { meeting_location: 'Teams' },
      output: { meeting: { location: 'Teams' } },
      inboundText: 'כן',
      countryIso: null,
      language: 'he',
      messages: [
        { direction: 'out', message: 'אפשר לקבוע פגישה אונליין.' },
        { direction: 'in', message: 'כן' },
      ],
    }), null);
    assert.equal(resolveMeetingLocation({
      session: {},
      output: {},
      inboundText: 'אונליין',
      countryIso: null,
      language: 'he',
      messages: [{ direction: 'in', message: 'אונליין' }],
    }), 'Teams');
    assert.equal(resolveMeetingLocation({
      session: {},
      output: {},
      inboundText: 'אני גר בחו״ל',
      countryIso: null,
      language: 'he',
      messages: [{ direction: 'in', message: 'אני גר בחו״ל' }],
    }), 'Teams');
    assert.equal(
      ensureMeetingLocationQuestion('באיזו *עיר* אתם נמצאים כעת?\n\nאפשר גם לבחור תאריך ושעה.', 'he'),
      meetingLocationQuestion('he'),
    );
    assert.equal(
      keepOneMeetingQuestion('אפשר לקבוע פגישה.\n\nבאיזו *עיר* אתם נמצאים?\n\nהאם תרצו פגישה במשרד ב*רמת גן*?\n\nאו אונליין?'),
      'אפשר לקבוע פגישה.\n\nהאם תרצו פגישה במשרד ב*רמת גן*?\n\nאו אונליין?',
    );
    assert.match(meetingIsraelQuestion('en'), /currently in \*Israel\*/);
    assert.match(ensureIsraelPresenceQuestion('We can meet in Ramat Gan.', 'en'), /currently in \*Israel\*/);
    assert.equal(/Ramat Gan/i.test(stripOfficeOffer('Your consultation would be on Teams.\n\nWe can also meet in Ramat Gan.')), false);
    assert.equal(
      meetingBookedReply('en', { date: '2026-12-24', time: '11:00', location: 'Teams' }),
      '*The meeting is booked.*\n\n*Date:* Thursday, 24/12/2026\n*Time:* 11:00\n*Place:* Microsoft Teams\n\nI am here for any follow-up questions.',
    );
    assert.equal(
      meetingBookedReply('he', { date: '2026-12-24', time: '11:00', location: 'Teams' }),
      '*הפגישה נקבעה.*\n\n*תאריך:* יום חמישי, 24/12/2026\n*שעה:* 11:00\n*מיקום:* Microsoft Teams\n\nאני כאן לכל שאלה נוספת.',
    );
    assert.equal(
      meetingBookedReply('en', { date: '2026-12-27', time: '17:00', location: 'Ramat Gan Office' }),
      '*The meeting is booked.*\n\n*Date:* Sunday, 27/12/2026\n*Time:* 17:00\n*Place:* Ramat Gan office\n\nI am here for any follow-up questions.',
    );
    assert.match(meetingBookedReply('en', { date: '2026-12-24', time: '11:00', location: 'Teams' }), /\*Time:\* 11:00/);
    assert.match(
      meetingBookedReply('en', { date: '2026-12-27', time: '09:00', location: 'Teams', timezone: 'America/New_York' }),
      /\*Time:\* 02:00 New York time \/ 09:00 Israel time/,
    );
    assert.match(
      meetingBookedReply('en', { date: '2026-12-27', time: '15:30', location: 'Teams', timezone: 'America/New_York' }),
      /\*Time:\* 08:30 New York time \/ 15:30 Israel time/,
    );
    assert.match(meetingBookedReply('en', { date: '2026-12-24', time: '11:00', location: 'Teams' }), /Microsoft Teams/);
    assert.match(meetingBookedReply('en', { date: '2026-12-24', time: '11:00', location: 'Ramat Gan Office' }), /Ramat Gan office/);
    assert.match(meetingBookedReply('en', { date: '2026-12-24', time: '11:00', location: 'Ramat Gan Office' }), /follow-up questions/);
    assert.match(meetingBookedReply('he', { date: '2026-12-24', time: '11:00', location: 'Teams' }), /הפגישה נקבעה/);
    assert.match(meetingBookedReply('he', { date: '2026-12-24', time: '11:00', location: 'Teams' }), /Microsoft Teams/);
    assert.equal(resolveMeetingLocation({
      session: { meeting_location: 'Teams' },
      output: { meeting: { location: 'Teams' } },
      inboundText: 'Let’s go for 15:00 tomorrow',
      countryIso: 'IL',
      language: 'en',
      messages: [
        { direction: 'out', message: 'Yes, we can arrange a Teams meeting.' },
        { direction: 'in', message: 'Can I have a meeting at the office ?' },
        { direction: 'in', message: 'I am in tel Aviv' },
        { direction: 'out', message: 'We can request an in-person meeting at our Ramat Gan office, subject to availability.' },
        { direction: 'in', message: 'Let’s go for 15:00 tomorrow' },
      ],
    }), 'Ramat Gan Office');
    assert.equal(
      stripModelBookingConfirm('Unfortunately, 15:00 is unavailable, so no meeting has been booked.\n\nThe meeting is booked. Date: Thursday, 24/12/2026'),
      '',
    );
    assert.equal(
      stripModelBookingConfirm('הפגישה המקוונת ב־Teams נקבעה ליום חמישי, 24/12/2026, בשעה *12:00 לפי שעון ג׳נין*.\n\nבאיזו *עיר* אתם נמצאים כעת?'),
      'באיזו *עיר* אתם נמצאים כעת?',
    );
    assert.equal(
      stripModelBookingConfirm('Your German citizenship consultation is scheduled for Sunday, 27/12/2026 at 16:30 at our Ramat Gan office.\n\nWhich date would work for 16:30?'),
      'Which date would work for 16:30?',
    );
    assert.equal(
      ensureMeetingPlaceQuestion('הפגישה המקוונת ב־Teams נקבעה ליום חמישי, 24/12/2026.\n\nבאיזו *עיר* אתם נמצאים כעת?', 'he'),
      meetingPlaceQuestion('he'),
    );
    assert.equal(intakeLeadDisplayName('Dana', true), 'Dana (test)');
    assert.equal(intakeLeadDisplayName('Dana (test)', true), 'Dana (test)');
    assert.equal(intakeLeadDisplayName('Dana', false), 'Dana');
    assert.deepEqual(languageFields({ language: 'he' }, []), { language: 'HE', language_id: 2 });
    assert.deepEqual(languageFields({ language: 'en' }, []), { language: 'English', language_id: 1 });
    assert.deepEqual(languageFields({ language: 'ru' }, []), { language: 'English', language_id: 1 });
    assert.equal(bookingConfirmationLanguage({ language_id: 2 }), 'he');
    assert.equal(bookingConfirmationLanguage({ language: 'Hebrew' }), 'he');
    assert.equal(bookingConfirmationLanguage({ language_id: 1 }), 'en');
    assert.equal(bookingConfirmationLanguage({ language: 'Russian', language_id: 4 }), 'en');
    assert.equal(pickBookingWhatsAppTemplate([
      { name: 'reminder_of_a_meeting', language: 'en' },
      { name: 'reminder_of_a_meeting', language: 'he' },
    ], 'he')?.language, 'he');
    assert.equal(pickBookingWhatsAppTemplate([
      { name: 'reminder_of_a_meeting', language: 'he' },
      { name: 'reminder_of_a_meeting', language: 'en_US' },
    ], 'en')?.language, 'en_US');
    assert.match(formatWhatsAppIntakeCaseFacts(session), /Confirmed facts/);
  });

  it('keeps asking intake questions when a first consultation request is still missing facts', async () => {
    const inbound = 'היי מחפש ייעוץ להוציא גרין קארד לילד';
    const followUp = 'כדי לבדוק את הפנייה, מה מעמד ההורים ב*ארצות הברית*?';
    const collecting = await runIntakeCrmActions({
      conversation: { id: 'conv-green-card' },
      session: {
        id: 'session-green-card',
        lifecycle: 'identifying',
        classification_status: 'matched',
        category_id: 94,
        confidence: 0.98,
        language: 'he',
        inquiry_summary: 'הפונה מבקש ייעוץ לגבי קבלת גרין קארד לילד.',
        missing_information: ['מעמד ההורים בארצות הברית'],
      },
      output: {
        reply: followUp,
        eligibilityPlausible: false,
        intakeStatus: 'identifying',
        classification: { status: 'matched', categoryId: 94, confidence: 0.98 },
        intake: {
          summary: 'הפונה מבקש ייעוץ לגבי קבלת גרין קארד לילד.',
          missingInformation: ['מעמד ההורים בארצות הברית'],
        },
      },
      phone: '972500000000',
      messages: [{ direction: 'in', message: inbound }],
      inboundText: inbound,
      categoryConfig: [],
      categoryName: 'Green Cards',
      persist: false,
      prepareOnly: true,
    });
    assert.equal(collecting.reply, followUp);
    assert.equal(collecting.reply.includes('מספיק בסיס מקצועי'), false);

    const declined = await runIntakeCrmActions({
      conversation: { id: 'conv-green-card' },
      session: {
        id: 'session-green-card',
        lifecycle: 'ready_for_review',
        classification_status: 'matched',
        category_id: 94,
        confidence: 0.98,
        language: 'he',
      },
      output: {
        reply: 'אפשר לקבוע פגישה.',
        eligibilityPlausible: false,
        intakeStatus: 'ready_for_review',
        classification: { status: 'matched', categoryId: 94, confidence: 0.98 },
      },
      phone: '972500000000',
      messages: [
        { direction: 'in', message: inbound },
        { direction: 'out', message: 'אעביר את הפנייה לצוות.' },
        { direction: 'in', message: 'אפשר לקבוע פגישה?' },
      ],
      inboundText: 'אפשר לקבוע פגישה?',
      categoryConfig: [],
      categoryName: 'Green Cards',
      persist: false,
      prepareOnly: true,
    });
    assert.equal(declined.reply, farFetchedMeetingReply('he'));
  });

  it('asks Hebrew clients for Ramat Gan or online before any city', async () => {
    const session = {
      id: 'session-he',
      lifecycle: 'ready_for_review',
      category_id: 50,
      classification_status: 'matched',
      confidence: 0.92,
      meeting_offer_asked_at: '2026-12-23T10:00:00.000Z',
      language: 'he',
      intake_created_lead_id: 'lead-he',
    };
    const output = {
      reply: 'אפשר לקבוע פגישה.\n\nבאיזו *עיר* אתם נמצאים כעת?',
      eligibilityPlausible: true,
      classification: { status: 'matched', categoryId: 50, confidence: 0.92 },
      meeting: { requested: true, location: 'Teams' },
    };
    const first = await runIntakeCrmActions({
      conversation: { id: 'conv-he' },
      session,
      output,
      phone: '972500000000',
      messages: [
        { direction: 'out', message: 'האם תרצו לקבוע פגישה עם המשרד?' },
        { direction: 'in', message: 'כן' },
      ],
      inboundText: 'כן',
      categoryConfig: [],
      persist: false,
      prepareOnly: true,
    });
    assert.match(first.reply, /רמת גן/);
    assert.match(first.reply, /אונליין/);
    assert.equal(/באיזו \*?עיר\*?/.test(first.reply), false);
    assert.equal((first.reply.match(/\?/g) || []).length, 2);

    const online = await runIntakeCrmActions({
      conversation: { id: 'conv-he' },
      session: { ...session, meeting_location: null },
      output: { ...output, reply: 'מעולה.', meeting: { requested: true } },
      phone: '972500000000',
      messages: [
        { direction: 'out', message: first.reply },
        { direction: 'in', message: 'אונליין' },
      ],
      inboundText: 'אונליין',
      categoryConfig: [],
      persist: false,
      prepareOnly: true,
    });
    assert.match(online.reply, /תאריך ושעה/);
    assert.equal(/באיזו \*?עיר\*?/.test(online.reply), false);
    assert.equal(/רמת גן/.test(online.reply), false);

    const abroad = await runIntakeCrmActions({
      conversation: { id: 'conv-he' },
      session: { ...session, meeting_location: null },
      output: { ...output, reply: 'בסדר.', meeting: { requested: true } },
      phone: '972500000000',
      messages: [
        { direction: 'out', message: first.reply },
        { direction: 'in', message: 'אני גר בחו״ל' },
      ],
      inboundText: 'אני גר בחו״ל',
      categoryConfig: [],
      persist: false,
      prepareOnly: true,
    });
    assert.match(abroad.reply, /באיזו \*?עיר\*?/);
    assert.equal(/רמת גן/.test(abroad.reply), false);
    assert.equal(/תאריך ושעה/.test(abroad.reply), false);

    const formatted = formatIntakeWhatsAppReply(first.reply, {
      alreadyIntroduced: true,
      phase: 'answering',
      remainingQuestions: 1,
      language: 'he',
    });
    assert.match(formatted, /רמת גן/);
    assert.match(formatted, /אונליין/);

    const documents = await runIntakeCrmActions({
      conversation: { id: 'conv-he' },
      session,
      output: { ...output, reply: 'אפשר לשלוח דרכון או תעודת זהות.', meeting: { requested: true } },
      phone: '972500000000',
      messages: [
        { direction: 'out', message: first.reply },
        { direction: 'in', message: 'מה המסמכים שצריך?' },
      ],
      inboundText: 'מה המסמכים שצריך?',
      categoryConfig: [],
      persist: false,
      prepareOnly: true,
    });
    assert.match(documents.reply, /דרכון|תעודת זהות/);
    assert.equal(/רמת גן/.test(documents.reply), false);

    const hof = await runIntakeCrmActions({
      conversation: { id: 'conv-he' },
      session,
      output: { ...output, reply: 'בסדר.', meeting: { requested: true } },
      phone: '972500000000',
      messages: [
        { direction: 'out', message: first.reply },
        { direction: 'in', message: 'אני גר בחוף הכרמל' },
      ],
      inboundText: 'אני גר בחוף הכרמל',
      categoryConfig: [],
      persist: false,
      prepareOnly: true,
    });
    assert.match(hof.reply, /רמת גן/);
    assert.equal(/באיזו \*?עיר\*?/.test(hof.reply), false);
  });

  it('does not treat an English No as Norway when booking a meeting', async () => {
    const session = {
      id: 'session-l236665',
      lifecycle: 'ready_for_review',
      category_id: 3,
      classification_status: 'matched',
      confidence: 0.95,
      language: 'en',
      meeting_offer_asked_at: '2026-12-30T13:21:51.000Z',
      intake_created_lead_id: 'lead-l236665',
    };
    const prior = [
      { direction: 'in', message: 'I recently made Aliyah and would like a consultation.' },
      { direction: 'out', message: 'Have you already submitted a request to the Population and Immigration Authority about renouncing your citizenship or changing your status?' },
      { direction: 'in', message: 'No' },
      { direction: 'out', message: 'In the meantime, would you like to book a *meeting* with the office to discuss the case?' },
    ];
    const yes = await runIntakeCrmActions({
      conversation: { id: 'conv-l236665' },
      session,
      output: {
        reply: 'What *date and time* would work best for the meeting?',
        eligibilityPlausible: true,
        classification: { status: 'matched', categoryId: 3, confidence: 0.95 },
        meeting: { requested: true, location: 'Teams' },
      },
      phone: '972509174344',
      messages: [...prior, { direction: 'in', message: 'Yes' }],
      inboundText: 'Yes',
      categoryConfig: [],
      persist: false,
      prepareOnly: true,
    });
    assert.match(yes.reply, /which \*?city\*?/i);
    assert.equal(/norway/i.test(yes.reply), false);
    assert.equal(yes.session?.client_country || null, null);

    const anytime = await runIntakeCrmActions({
      conversation: { id: 'conv-l236665' },
      session,
      output: {
        reply: 'Is there a daytime hour in Norway that would work for you today if a slot is available?',
        eligibilityPlausible: true,
        classification: { status: 'matched', categoryId: 3, confidence: 0.95 },
        meeting: { requested: true, location: 'Teams', country: 'NO' },
      },
      phone: '972509174344',
      messages: [
        ...prior,
        { direction: 'in', message: 'Yes' },
        { direction: 'out', message: 'What *date and time* would work best for the meeting?' },
        { direction: 'in', message: 'Does anytime today work>' },
      ],
      inboundText: 'Does anytime today work>',
      categoryConfig: [],
      persist: false,
      prepareOnly: true,
    });
    assert.match(anytime.reply, /which \*?city\*?/i);
    assert.equal(/norway/i.test(anytime.reply), false);
  });

  it('reads tomorrow and a clock time from the client message', () => {
    const when = resolveMeetingWhen({
      output: { meeting: { date: 'Thursday, 24 December', time: '15:00', confirmed: true } },
      inboundText: 'Tomorrow at 15:00',
      messages: [{ direction: 'in', message: 'Tomorrow at 15:00' }],
      timezone: 'Europe/Zurich',
      now: '2026-12-23T11:48:00',
    });
    assert.equal(when.date, '2026-12-24');
    assert.equal(when.time, '15:00');
    assert.equal(when.confirmed, true);

    const later = resolveMeetingWhen({
      output: { meeting: { requested: true } },
      inboundText: '20:00',
      messages: [
        { direction: 'in', message: 'Tomorrow at 15:00' },
        { direction: 'in', message: '20:00' },
      ],
      timezone: 'Europe/Zurich',
      now: '2026-12-23T11:48:00',
    });
    assert.equal(later.date, '2026-12-24');
    assert.equal(later.time, '20:00');

    const staleWhen = resolveMeetingWhen({
      output: { meeting: { requested: true } },
      inboundText: 'יש לי מסמכים',
      messages: [
        { direction: 'in', message: 'Tomorrow at 15:00' },
        { direction: 'in', message: 'יש לי מסמכים' },
      ],
      timezone: 'Asia/Jerusalem',
      now: '2026-12-23T11:48:00',
    });
    assert.equal(staleWhen.confirmed, false);
    assert.equal(staleWhen.date, null);
    assert.equal(staleWhen.time, null);

    const timeOnly = resolveMeetingWhen({
      output: { meeting: { date: '2026-12-27', time: '13:00', confirmed: true } },
      inboundText: 'At 1pm',
      messages: [{ direction: 'in', message: 'At 1pm' }],
      timezone: 'Europe/Berlin',
      now: '2026-12-23T13:16:00',
    });
    assert.equal(timeOnly.time, '13:00');
    assert.equal(timeOnly.date, null);
    assert.equal(timeOnly.confirmed, false);

    assert.equal(normalizeMeetingDate('מחר', { timezone: 'Asia/Jerusalem', now: '2026-12-23T13:19:00' }), '2026-12-24');
    assert.equal(normalizeMeetingDate('היום', { timezone: 'Asia/Jerusalem', now: '2026-12-23T13:19:00' }), '2026-12-23');
    assert.equal(normalizeMeetingDate('היום ומחר', { timezone: 'Asia/Jerusalem', now: '2026-12-23T13:19:00' }), null);
    assert.equal(normalizeMeetingDate('יום חמישי', { timezone: 'Asia/Jerusalem', now: '2026-12-23T13:19:00' }), '2026-12-24');
    assert.equal(normalizeMeetingTime('מחר ב-12'), '12:00');
    assert.equal(normalizeMeetingTime('מחר בשעה 12'), '12:00');
    assert.equal(normalizeMeetingTime('tomorrow at 12'), '12:00');
    const hebrewHour = resolveMeetingWhen({
      inboundText: 'מחר ב-12',
      messages: [{ direction: 'in', message: 'מחר ב-12' }],
      timezone: 'Asia/Jerusalem',
      now: '2026-12-23T13:19:00',
    });
    assert.equal(hebrewHour.date, '2026-12-24');
    assert.equal(hebrewHour.time, '12:00');
    assert.equal(hebrewHour.confirmed, true);

    const hebrewWindow = resolveMeetingWhen({
      output: { meeting: { requested: true } },
      inboundText: 'בשעות הערב היום ומחר במידה וצריך את שנינו במידה ורק אותי ניתן גם מחר אחרי השעה 12:00',
      messages: [{ direction: 'in', message: 'בשעות הערב היום ומחר במידה וצריך את שנינו במידה ורק אותי ניתן גם מחר אחרי השעה 12:00' }],
      timezone: 'Asia/Jerusalem',
      now: '2026-12-23T13:19:00',
    });
    assert.equal(hebrewWindow.confirmed, false);
    assert.equal(hebrewWindow.availability.window, true);
    assert.deepEqual(hebrewWindow.availability.dates, ['2026-12-23', '2026-12-24']);
    assert.equal(hebrewWindow.availability.afterTime, '12:00');
    assert.equal(hebrewWindow.availability.evening, true);
    assert.deepEqual(
      filterSlotsForAvailability([
        { date: '2026-12-23', times: ['16:00', '17:00', '18:00'] },
        { date: '2026-12-24', times: ['11:00', '12:00', '17:30'] },
        { date: '2026-12-27', times: ['10:00'] },
      ], hebrewWindow.availability),
      [
        { date: '2026-12-23', times: ['16:00', '17:00', '18:00'] },
        { date: '2026-12-24', times: ['12:00', '17:30'] },
      ],
    );
    assert.equal(parseMeetingAvailability('next week', { timezone: 'Asia/Jerusalem', now: '2026-12-23T13:19:00' }).nextWeek, true);
    assert.equal(normalizeMeetingTime('Sunday afternoon'), null);
    assert.equal(normalizeMeetingTime('at noon'), '12:00');
    const sundayAfternoon = resolveMeetingWhen({
      inboundText: 'I am in Tel Aviv and can we do a meeting Sunday afternoon.',
      messages: [{ direction: 'in', message: 'I am in Tel Aviv and can we do a meeting Sunday afternoon.' }],
      timezone: 'Asia/Jerusalem',
      now: '2026-12-23T17:55:00',
    });
    assert.equal(sundayAfternoon.confirmed, false);
    assert.equal(sundayAfternoon.availability.window, true);
    assert.equal(sundayAfternoon.availability.afternoon, true);
    assert.deepEqual(sundayAfternoon.availability.dates, ['2026-12-27']);
    assert.deepEqual(
      filterSlotsForAvailability([
        { date: '2026-12-27', times: ['09:00', '11:30', '12:00', '13:30', '16:30', '17:00'] },
      ], sundayAfternoon.availability),
      [{ date: '2026-12-27', times: ['12:00', '13:30', '16:30'] }],
    );
    const sundaySlotPick = resolveMeetingWhen({
      inboundText: '16:30 Sent from my iPhone',
      messages: [
        { direction: 'in', message: 'I am in Tel Aviv and can we do a meeting Sunday afternoon.' },
        { direction: 'out', message: 'Available times:\n\nSunday, 27/12/2026\n12:00\n13:00\n14:30\n15:30\n16:30\n\nPlease send one of these times.' },
        { direction: 'in', message: '16:30 Sent from my iPhone' },
      ],
      timezone: 'Asia/Jerusalem',
      now: '2026-12-23T18:08:34',
    });
    assert.equal(sundaySlotPick.date, '2026-12-27');
    assert.equal(sundaySlotPick.time, '16:30');
    assert.equal(sundaySlotPick.confirmed, true);
    assert.equal(normalizeMeetingDate('завтра', { timezone: 'Asia/Jerusalem', now: '2026-12-23T13:19:00' }), '2026-12-24');
    assert.equal(normalizeMeetingDate('demain', { timezone: 'Asia/Jerusalem', now: '2026-12-23T13:19:00' }), '2026-12-24');
    assert.equal(normalizeMeetingDate('mañana', { timezone: 'Asia/Jerusalem', now: '2026-12-23T13:19:00' }), '2026-12-24');
    const russianWhen = resolveMeetingWhen({
      inboundText: 'завтра в 15:00',
      messages: [{ direction: 'in', message: 'завтра в 15:00' }],
      timezone: 'Asia/Jerusalem',
      now: '2026-12-23T13:19:00',
    });
    assert.equal(russianWhen.date, '2026-12-24');
    assert.equal(russianWhen.time, '15:00');
    assert.equal(russianWhen.confirmed, true);
    assert.equal(clientAskedForMeeting('Хочу встречу онлайн'), true);
    assert.equal(parseMeetingLocationChoice('онлайн'), 'Teams');
    assert.deepEqual(pickOfferedSlotTimes(['08:00', '08:01', '08:30', '09:00', '09:15']), ['08:00', '08:30', '09:00']);
    assert.deepEqual(
      pickOfferedSlotTimes(['02:00', '04:00', '06:30', '08:30', '11:00', '13:00', '21:00']),
      ['08:30', '11:00', '13:00'],
    );
  });

  it('can read office slots after the intake worker has loaded', async () => {
    require('../services/whatsappIntakeMeetingService');
    const meeting = require('../services/whatsappIntakeMeetingService');
    assert.equal(typeof meeting.clientSlotAvailable, 'function');
    const booking = require('../services/clientBookingService');
    assert.equal(typeof booking.getOfficeAvailableSlots, 'function');
  });

  it('asks for a city when the country has more than one time zone', async () => {
    const usa = await resolveClientPlace({
      session: {},
      output: {},
      inboundText: 'USA',
      messages: [{ direction: 'in', message: 'USA' }],
    });
    assert.equal(usa?.iso, 'US');
    assert.equal(usa?.needsCity, true);
    assert.equal(usa?.timezone, null);

    const russia = await resolveClientPlace({
      session: {},
      output: {},
      inboundText: 'Russia',
      messages: [{ direction: 'in', message: 'Russia' }],
    });
    assert.equal(russia?.iso, 'RU');
    assert.equal(russia?.needsCity, true);
    assert.equal(russia?.timezone, null);

    const newYork = await resolveClientPlace({
      session: {},
      output: {},
      inboundText: 'New York',
      messages: [{ direction: 'in', message: 'New York' }],
    });
    assert.equal(newYork?.iso, 'US');
    assert.equal(newYork?.timezone, 'America/New_York');
    assert.equal(newYork?.needsCity, false);

    const israel = await resolveClientPlace({
      session: {},
      output: {},
      inboundText: 'Israel',
      messages: [{ direction: 'in', message: 'Israel' }],
    });
    assert.equal(israel?.iso, 'IL');
    assert.equal(israel?.timezone, 'Asia/Jerusalem');
    assert.equal(israel?.needsCity, false);

    const familyOrigin = await resolveClientPlace({
      session: {},
      output: {},
      inboundText: 'Hi I want to get a German passport as my grandmother is from Berlin',
      messages: [{ direction: 'in', message: 'Hi I want to get a German passport as my grandmother is from Berlin' }],
    });
    assert.equal(familyOrigin, null);

    const noIsNotNorway = await resolveClientPlace({
      session: {},
      output: {},
      inboundText: 'Yes',
      messages: [
        { direction: 'in', message: 'Would you be available for a consultation?' },
        { direction: 'in', message: 'No' },
        { direction: 'in', message: 'Yes' },
      ],
    });
    assert.equal(noIsNotNorway, null);

    const germanyAfterJerusalem = await resolveClientPlace({
      session: { client_country: 'IL', client_city: 'Jerusalem', client_timezone: 'Asia/Jerusalem' },
      output: { meeting: { city: 'Jerusalem', country: 'IL' } },
      inboundText: 'At 1pm',
      messages: [
        { direction: 'in', message: "I'm in germany" },
        { direction: 'in', message: 'At 1pm' },
      ],
    });
    assert.equal(germanyAfterJerusalem?.iso, 'DE');
    assert.equal(germanyAfterJerusalem?.timezone, 'Europe/Berlin');
    assert.equal(germanyAfterJerusalem?.city, null);

    const movedToTelAviv = await resolveClientPlace({
      session: { client_country: 'DE', client_city: 'Berlin', client_timezone: 'Europe/Berlin' },
      output: { meeting: { city: 'Berlin', country: 'DE' } },
      inboundText: '15:00 tomorrow',
      messages: [
        { direction: 'in', message: 'Hi I want to get a German passport as my grandmother is from Berlin' },
        { direction: 'in', message: 'I am in tel Aviv' },
        { direction: 'in', message: '15:00 tomorrow' },
      ],
    });
    assert.equal(movedToTelAviv?.iso, 'IL');
    assert.equal(movedToTelAviv?.city, 'Tel Aviv');
    assert.equal(movedToTelAviv?.timezone, 'Asia/Jerusalem');

    const conversionCity = await resolveClientPlace({
      session: {},
      output: { meeting: { country: 'USA' } },
      inboundText: 'I did conversion in New York',
      messages: [{ direction: 'in', message: 'I did conversion in New York' }],
    });
    assert.equal(conversionCity, null);

    const namedNewYork = await resolveClientPlace({
      session: {},
      output: { meeting: { country: 'USA' } },
      inboundText: 'New York',
      messages: [{ direction: 'in', message: 'New York' }],
    });
    assert.equal(namedNewYork?.iso, 'US');
    assert.equal(namedNewYork?.city, 'New York');
    assert.equal(namedNewYork?.timezone, 'America/New_York');
    assert.equal(namedNewYork?.needsCity, false);

    const jenin = await resolveClientPlace({
      session: {},
      output: {},
      inboundText: "ג'נין",
      messages: [{ direction: 'in', message: "ג'נין" }],
    });
    assert.equal(jenin?.iso, 'PS');
    assert.equal(jenin?.city, 'Jenin');
    assert.equal(jenin?.timezone, 'Asia/Hebron');
    assert.equal(jenin?.needsCity, false);

    const jeninGeresh = await resolveClientPlace({
      session: {},
      output: {},
      inboundText: 'ג׳נין',
      messages: [
        { direction: 'in', message: "ג'נין" },
        { direction: 'in', message: 'אפשר מחר בשעה 12:00 בצהריים' },
        { direction: 'in', message: 'ג׳נין' },
      ],
    });
    assert.equal(jeninGeresh?.city, 'Jenin');
    assert.equal(jeninGeresh?.timezone, 'Asia/Hebron');

    const haifa = await resolveClientPlace({
      session: {},
      output: {},
      inboundText: 'חיפה',
      messages: [{ direction: 'in', message: 'חיפה' }],
    });
    assert.equal(haifa?.iso, 'IL');
    assert.equal(haifa?.city, 'Haifa');
    const berlinHe = await resolveClientPlace({
      session: {},
      output: {},
      inboundText: 'ברלין',
      messages: [{ direction: 'in', message: 'ברלין' }],
    });
    assert.equal(berlinHe?.iso, 'DE');
    assert.equal(berlinHe?.city, 'Berlin');
    assert.equal(looksLikeCurrentLocationAnswer('המשפחה מג׳נין'), false);
    assert.equal(clientSaidAbroad('אני גר בחוף הכרמל'), false);
    assert.equal(clientSaidAbroad('אני גר בחו״ל'), true);
  });

  it('acknowledges a meeting cancellation instead of declining eligibility', async () => {
    const inbound = 'בסוף הסתדרתי מבקשת לבטל את הפגישה';
    assert.equal(clientAskedToCancelMeeting(inbound), true);
    assert.equal(clientAskedForMeeting(inbound), false);
    const crm = await runIntakeCrmActions({
      conversation: { id: 'conv-cancel' },
      session: { language: 'he', lifecycle: 'ready_for_review', category_id: 94 },
      output: {
        reply: 'תודה.',
        eligibilityPlausible: false,
        intakeStatus: 'ready_for_review',
      },
      phone: '972500000000',
      messages: [{ direction: 'in', message: inbound }],
      inboundText: inbound,
      categoryConfig: [],
      categoryName: 'Green Cards',
      persist: false,
      prepareOnly: true,
    });
    assert.equal(crm.reply, meetingCancelAckReply('he'));
  });

  it('lets the client pick tomorrow and next working-day slots instead of guessing', async () => {
    const offers = [
      { date: '2027-01-03', times: ['10:00', '12:00', '15:00'], timezone: 'Asia/Jerusalem' },
      { date: '2027-01-04', times: ['11:00', '14:00', '16:00'], timezone: 'Asia/Jerusalem' },
    ];
    const withSlots = ensureMeetingDateTimeQuestion('מעולה.', 'he', offers);
    assert.match(withSlots, /שעות פנויות בימי העבודה הקרובים/);
    assert.match(withSlots, /03\/01\/2027/);
    assert.match(withSlots, /04\/01\/2027/);
    assert.match(withSlots, /10:00/);
    assert.match(withSlots, /אנא שלחו אחת מהשעות האלה/);
    assert.equal(/איזה \*?תאריך ושעה\*?/.test(withSlots), false);

    const emailSlots = ensureEmailMeetingLocationOffer(
      'We can arrange a meeting.',
      'en',
      { askDateTime: true, slotOffers: offers },
    );
    assert.match(emailSlots, /Ramat Gan/);
    assert.match(emailSlots, /Open times on the next working days/);
    assert.match(emailSlots, /03\/01\/2027/);

    assert.equal(clientSaidAnytime('לא משנה'), true);
    assert.equal(clientSaidAnytime('לו משני'), true);
    assert.equal(clientAgreedToMeetingProposal('בסדר גמור'), true);

    const anytime = resolveMeetingWhen({
      inboundText: 'לו משני',
      messages: [{ direction: 'in', message: 'לו משני' }],
      timezone: 'Asia/Jerusalem',
      now: '2026-12-31T10:00:00',
    });
    assert.equal(anytime.confirmed, false);
    assert.equal(anytime.availability.anytime, true);

    const agreed = resolveMeetingWhen({
      inboundText: 'בסדר גמור',
      messages: [
        { direction: 'out', message: 'האם יום ראשון, 03/01/2027, בשעה 10:00 מתאים לך?' },
        { direction: 'in', message: 'בסדר גמור' },
      ],
      timezone: 'Asia/Jerusalem',
      now: '2026-12-31T10:00:00',
    });
    assert.equal(agreed.date, '2027-01-03');
    assert.equal(agreed.time, '10:00');
    assert.equal(agreed.confirmed, true);

    assert.equal(resolveMeetingLocation({
      session: {},
      output: {},
      inboundText: 'בסדר גמור',
      countryIso: null,
      language: 'he',
      messages: [
        { direction: 'out', message: 'אפשר לקיים את הפגישה *אונליין* ב־Microsoft Teams. האם זה מתאים לך?' },
        { direction: 'in', message: 'בסדר גמור' },
      ],
    }), 'Teams');

    const leaked = await runIntakeCrmActions({
      conversation: { id: 'conv-l236695' },
      session: {
        id: 'session-l236695',
        lifecycle: 'ready_for_review',
        category_id: 50,
        classification_status: 'matched',
        confidence: 0.95,
        language: 'he',
        meeting_offer_asked_at: '2026-12-31T06:48:31.000Z',
        meeting_location: 'Teams',
        intake_created_lead_id: 'lead-l236695',
      },
      output: {
        reply: 'הפגישה *אונליין* נקבעה ליום ראשון, 03/01/2027, בשעה 10:00.',
        eligibilityPlausible: true,
        classification: { status: 'matched', categoryId: 50, confidence: 0.95 },
        meeting: { requested: true, location: 'Teams', confirmed: true, date: '2027-01-03', time: '10:00' },
      },
      phone: '972533316666',
      messages: [
        { direction: 'out', message: 'איזה *תאריך ושעה* יתאימו לכם לפגישה?' },
        { direction: 'in', message: 'לו משני' },
      ],
      inboundText: 'לו משני',
      categoryConfig: [],
      persist: false,
      prepareOnly: true,
    });
    assert.equal(/נקבעה/.test(leaked.reply), false);
    assert.equal(leaked.meeting?.booked, undefined);
    assert.match(leaked.reply, /שעות פנויות|תאריך ושעה/);
  });

  it('does not treat an online-only reply as a confirmed date and time', () => {
    const onlineOnly = resolveMeetingWhen({
      inboundText: 'אונליין בבקשה',
      messages: [
        { direction: 'out', message: 'הפגישה ב-08/01/2027 בשעה 08:01' },
        { direction: 'in', message: 'אונליין בבקשה' },
      ],
      timezone: 'Asia/Jerusalem',
      now: '2026-12-28T14:00:00',
    });
    assert.equal(onlineOnly.confirmed, false);
    assert.equal(onlineOnly.date, null);
    assert.equal(onlineOnly.time, null);
  });

  it('tells the client which other meeting times are available', () => {
    const withOffers = meetingUnavailableReply('en', {
      date: '2026-12-24',
      time: '18:00',
      offers: [{ date: '2026-12-24', times: ['15:00', '16:30'] }],
    });
    assert.match(withOffers, /\*18:00\* on \*Thursday, 24\/12\/2026\* is not available\./);
    assert.match(withOffers, /Available times:\n\n\*Thursday, 24\/12\/2026\*\n15:00\n16:30/);
    assert.equal(/Other available times include/.test(withOffers), false);
    const otherDays = meetingUnavailableReply('he', {
      date: '2027-01-08',
      time: '08:01',
      offers: [{ date: '2026-12-29', times: ['09:00', '12:00'] }],
    });
    assert.match(otherDays, /אינה פנויה/);
    assert.match(otherDays, /אלה שעות פנויות בימים אחרים/);
    const manyOffers = meetingUnavailableReply('en', {
      date: '2026-12-23',
      time: '17:00',
      offers: [
        { date: '2026-12-24', times: ['09:00', '11:00', '13:30', '15:30', '18:00', '20:00'] },
        { date: '2026-12-27', times: ['09:00', '11:00', '13:30'] },
      ],
    });
    assert.equal((manyOffers.match(/\n\d{2}:\d{2}/g) || []).length, 5);
    assert.equal(/Sunday, 27\/12\/2026/.test(manyOffers), false);
    const newYorkOffers = meetingUnavailableReply('en', {
      date: '2026-12-27',
      time: '20:00',
      timezone: 'America/New_York',
      offers: [{ date: '2026-12-27', times: ['08:30', '11:00'], timezone: 'America/New_York' }],
    });
    assert.match(newYorkOffers, /\*20:00 New York time\*/);
    assert.match(newYorkOffers, /Available times, New York time:/);
    assert.match(newYorkOffers, /\n08:30\n11:00/);
    assert.equal(/02:00|04:00|06:30/.test(newYorkOffers), false);
    const withoutOffers = meetingUnavailableReply('en', {
      date: '2026-12-24',
      time: '18:00',
      offers: [],
    });
    assert.match(withoutOffers, /could not find another open time/);
  });

  it('answers that a meeting is mostly free and that the office will confirm beforehand', () => {
    assert.equal(clientAskedMeetingCost('Is the meeting free or paid?'), true);
    assert.equal(clientAskedMeetingCost('האם הפגישה בחינם או בתשלום?'), true);
    assert.equal(clientAskedMeetingCost('הפגישה הזאת לא. תעלה לי כסף נכון?'), true);
    assert.equal(clientAskedForMeeting('הפגישה הזאת לא. תעלה לי כסף נכון?'), false);
    assert.equal(clientAskedForMeeting('Is the meeting free or paid?'), false);
    assert.equal(clientAskedForMeeting('I would like to book a meeting'), true);
    assert.equal(clientAskedForMeeting('Can we book a meeting?'), true);
    assert.equal(clientAskedForMeeting('Could you please let me know your availability for an initial consultation, as well as your fee structure?'), true);
    assert.equal(clientAskedMeetingCost('Could you please let me know your availability for an initial consultation, as well as your fee structure?'), true);
    assert.equal(clientAskedMeetingCost('Is it free?', { meeting_offer_asked_at: '2026-12-23T09:00:00.000Z' }), true);
    assert.match(meetingCostReply('en'), /mostly free/);
    assert.match(meetingCostReply('en'), /before the meeting/);
    assert.match(meetingCostReply('he'), /לרוב ללא עלות/);
    assert.match(meetingCostReply('he'), /לפני הפגישה/);
    assert.equal(
      ensureMeetingCostAnswer('Thank you.', 'en'),
      `Thank you.\n\n${meetingCostReply('en')}`,
    );
    assert.equal(ensureMeetingCostAnswer(meetingCostReply('en'), 'en'), meetingCostReply('en'));
  });

  it('says the meeting is mostly free only once, then that the team will follow up', () => {
    const history = [{
      direction: 'out',
      sender_name: 'Intake Assistant',
      message: meetingCostReply('en'),
    }];
    assert.equal(conversationAlreadyMentionedMeetingCost(history), true);
    assert.equal(conversationAlreadyMentionedMeetingCost([]), false);
    const repeated = 'Would you like to book a meeting?\n\nThe meeting is *mostly free*. The office will contact you before the meeting and let you know.';
    const formatted = formatIntakeWhatsAppReply(repeated, {
      alreadyIntroduced: true,
      alreadyMentionedMeetingCost: true,
    });
    assert.equal(/mostly free/i.test(formatted), false);
    assert.match(formatted, /Would you like to book a meeting\?/);
    assert.equal(
      ensureMeetingCostAnswer('Is it still free?', 'en', { alreadyMentioned: true }),
      `Is it still free?\n\n${meetingCostFollowUpReply('en')}`,
    );
    assert.equal(
      ensureMeetingCostAnswer(meetingCostReply('en'), 'he', { alreadyMentioned: true }),
      meetingCostFollowUpReply('he'),
    );
    assert.match(meetingCostFollowUpReply('en'), /before the meeting/i);
    assert.match(meetingCostFollowUpReply('he'), /לפני הפגישה/);
  });

  it('reads the latest client message against the previous assistant question', () => {
    const costAfterBooking = interpretClientTurn({
      inboundText: 'הפגישה הזאת לא. תעלה לי כסף נכון?',
      session: { intake_meeting_id: 'meeting-1' },
      messages: [
        { direction: 'out', message: meetingBookedReply('he', { date: '2027-01-03', time: '17:00', location: 'Ramat Gan Office' }) },
        { direction: 'in', message: 'הפגישה הזאת לא. תעלה לי כסף נכון?' },
      ],
      output: {},
    });
    assert.equal(classifyLastAssistantAsk([
      { direction: 'out', message: meetingBookedReply('he', { date: '2027-01-03', time: '17:00', location: 'Ramat Gan Office' }) },
    ]), 'booked');
    assert.equal(costAfterBooking.askedToBook, false);
    assert.equal(costAfterBooking.followUpBeforeMeeting, true);
    assert.equal(costAfterBooking.intent, 'cost');

    const thanksAfterBooking = interpretClientTurn({
      inboundText: 'תודה',
      session: { intake_meeting_id: 'meeting-1' },
      messages: [
        { direction: 'out', message: meetingBookedReply('he', { date: '2027-01-03', time: '17:00', location: 'Ramat Gan Office' }) },
        { direction: 'in', message: 'תודה' },
      ],
      output: {},
    });
    assert.equal(thanksAfterBooking.followUpBeforeMeeting, false);
    assert.equal(thanksAfterBooking.askedToBook, false);

    const yesToOnline = interpretClientTurn({
      inboundText: 'בסדר גמור',
      session: { meeting_offer_asked_at: '2026-12-31T08:00:00.000Z' },
      messages: [
        { direction: 'out', message: 'אפשר לקיים את הפגישה *אונליין* ב־Microsoft Teams. האם זה מתאים לך?' },
        { direction: 'in', message: 'בסדר גמור' },
      ],
      output: {},
    });
    assert.equal(yesToOnline.lastAsk, 'online_confirm');
    assert.equal(yesToOnline.location, 'Teams');
    assert.equal(yesToOnline.intent, 'location');

    const anytime = interpretClientTurn({
      inboundText: 'לו משני',
      session: { meeting_offer_asked_at: '2026-12-31T08:00:00.000Z', meeting_location: 'Teams' },
      messages: [
        { direction: 'out', message: 'איזה *תאריך ושעה* יתאימו לכם לפגישה?' },
        { direction: 'in', message: 'לו משני' },
      ],
      output: { clientTurn: { intent: 'anytime', anytime: true } },
    });
    assert.equal(anytime.anytime, true);
    assert.equal(anytime.intent, 'anytime');
    assert.equal(anytime.askedToBook, false);

    const docsAfterSlots = interpretClientTurn({
      inboundText: 'יש לי מסמכים',
      session: { meeting_offer_asked_at: '2026-12-31T08:00:00.000Z', meeting_location: 'Teams' },
      messages: [
        { direction: 'out', message: 'Open times on the next working days:\nThursday, 01/01/2026\n10:00\n16:30' },
        { direction: 'in', message: 'יש לי מסמכים' },
      ],
      output: {},
    });
    assert.equal(docsAfterSlots.lastAsk, 'slots');
    assert.equal(docsAfterSlots.askedToBook, false);
    assert.equal(docsAfterSlots.intent, 'other');

    const pickAfterSlots = interpretClientTurn({
      inboundText: 'Can I do 16:30?',
      session: { meeting_offer_asked_at: '2026-12-31T08:00:00.000Z', meeting_location: 'Teams' },
      messages: [
        { direction: 'out', message: 'Open times on the next working days:\nThursday, 01/01/2026\n10:00\n16:30' },
        { direction: 'in', message: 'Can I do 16:30?' },
      ],
      output: {},
    });
    assert.equal(pickAfterSlots.askedToBook, true);
    assert.equal(pickAfterSlots.intent, 'datetime');
  });

  it('does not decline eligibility when the client asks about meeting cost after a booking', async () => {
    const inbound = 'הפגישה הזאת לא. תעלה לי כסף נכון?';
    const afterBooking = await runIntakeCrmActions({
      conversation: { id: 'conv-l236698' },
      session: {
        id: 'session-l236698',
        lifecycle: 'ready_for_review',
        category_id: 50,
        classification_status: 'matched',
        confidence: 0.95,
        language: 'he',
        meeting_offer_asked_at: '2026-12-31T08:00:00.000Z',
        meeting_location: 'Ramat Gan Office',
        intake_created_lead_id: 'lead-l236698',
        intake_meeting_id: 'meeting-l236698',
      },
      output: {
        reply: farFetchedMeetingReply('he'),
        eligibilityPlausible: false,
        classification: { status: 'matched', categoryId: 50, confidence: 0.95 },
      },
      phone: '972500000000',
      messages: [
        { direction: 'out', sender_name: 'Intake Assistant', message: meetingCostReply('he') },
        { direction: 'out', sender_name: 'Intake Assistant', message: meetingBookedReply('he', { date: '2027-01-03', time: '17:00', location: 'Ramat Gan Office' }) },
        { direction: 'in', message: inbound },
      ],
      inboundText: inbound,
      categoryConfig: [],
      persist: false,
      prepareOnly: true,
    });
    assert.equal(afterBooking.reply, meetingCostFollowUpReply('he'));
    assert.equal(/מספיק בסיס מקצועי/.test(afterBooking.reply), false);
    assert.match(afterBooking.reply, /לפני הפגישה/);
  });

  it('picks the client language and falls back to English', () => {
    const templates = [
      { id: 1, name: 'referral_bulgaria', language: 'he', active: true },
      { id: 2, name: 'referral_bulgaria', language: 'en', active: true },
    ];
    assert.equal(pickPartnerReferralTemplate(templates, 'he')?.id, 1);
    assert.equal(pickPartnerReferralTemplate(templates, 'en_US')?.id, 2);
    assert.equal(pickPartnerReferralTemplate(templates, 'fr')?.id, 2);
  });
});

describe('whatsapp intake typing indicator', () => {
  it('shows typing only for autopilot replies that can actually be sent', () => {
    const messageId = 'wamid.HBgLMTY1MDM4Nzk0MzkVAgARGBI1';
    assert.equal(shouldShowIntakeTyping({
      mode: 'autopilot',
      lifecycle: 'collecting',
      messageId,
    }), true);
    assert.equal(shouldShowIntakeTyping({
      mode: 'copilot',
      lifecycle: 'collecting',
      messageId,
    }), false);
    assert.equal(shouldShowIntakeTyping({
      mode: 'autopilot',
      lifecycle: 'human_owned',
      messageId,
    }), false);
    assert.equal(shouldShowIntakeTyping({
      mode: 'autopilot',
      lifecycle: 'collecting',
      automationPaused: true,
      messageId,
    }), false);
    assert.equal(shouldShowIntakeTyping({
      mode: 'autopilot',
      lifecycle: 'collecting',
      messageId: 'local-id',
    }), false);
  });

  it('builds the official read-plus-typing payload from the inbound WhatsApp id', () => {
    assert.equal(inboundWhatsAppMessageId(' wamid.ABC123 '), 'wamid.ABC123');
    assert.deepEqual(typingIndicatorPayload('wamid.ABC123'), {
      messaging_product: 'whatsapp',
      status: 'read',
      message_id: 'wamid.ABC123',
      typing_indicator: { type: 'text' },
    });
    assert.equal(typingIndicatorPayload(''), null);
  });

  it('waits for the typing request to finish before the reply is sent', async () => {
    let released = false;
    const typing = startIntakeTyping(() => new Promise((resolve) => {
      setTimeout(() => {
        released = true;
        resolve({ ok: true });
      }, 20);
    }));
    await typing.stop();
    assert.equal(released, true);
    await typing.stop();
  });
});

describe('whatsapp intake media', () => {
  it('reads a voice transcript and its language instead of the placeholder label', () => {
    const hebrew = intakeMessageText({
      direction: 'in',
      message_type: 'audio',
      voice_note: true,
      message: 'Voice message',
      transcript: 'שלום, אני צריך עזרה באזרחות',
      detectedLanguage: 'he',
    });
    assert.match(hebrew, /Voice message transcript \(Hebrew\)/);
    assert.match(hebrew, /אזרחות/);
    assert.equal(/Voice message$/.test(hebrew), false);
    assert.equal(detectTextLanguage('I need help with citizenship'), 'en');
    assert.equal(detectTextLanguage('Хочу встречу завтра'), 'ru');
    assert.equal(detectTextLanguage('أريد موعدا غدا'), 'ar');
    assert.equal(conversationLanguage([
      { direction: 'in', message_type: 'audio', voice_note: true, message: 'Voice message', detectedLanguage: 'he' },
    ], {}), 'he');
    assert.equal(conversationLanguage([
      { direction: 'in', message: 'مرحبا، أرغب بالعودة إلى إسرائيل' },
    ], { language: 'en' }), 'ar');
  });

  it('includes an image or document reading in the intake text', () => {
    const image = intakeMessageText({
      direction: 'in',
      message_type: 'image',
      caption: 'My passport',
      mediaAnalysis: 'Passport page. Name: Example. Issued 2020.',
    });
    assert.match(image, /Image reading/);
    assert.match(image, /My passport/);
    const document = intakeMessageText({
      direction: 'in',
      message_type: 'document',
      media_filename: 'contract.pdf',
      mediaAnalysis: 'Contract dated 1 March.',
    });
    assert.match(document, /Document reading \(contract.pdf\)/);
  });

  it('reads text from a docx attachment', async () => {
    const JSZip = require('jszip');
    const zip = new JSZip();
    zip.file('word/document.xml', '<w:document><w:body><w:p><w:r><w:t>Citizenship request</w:t></w:r></w:p></w:body></w:document>');
    const buffer = await zip.generateAsync({ type: 'nodebuffer' });
    assert.equal(await extractDocxText(buffer), 'Citizenship request');
  });
});

describe('whatsapp intake activity', () => {
  it('prefers the client name, then the WhatsApp profile name, then the phone', () => {
    assert.equal(pickDisplayName({
      clientName: 'Dana Levi',
      senderName: 'Dana',
      phone: '972501112233',
    }), 'Dana Levi');
    assert.equal(pickDisplayName({
      clientName: '',
      senderName: 'Dana',
      phone: '972501112233',
    }), 'Dana');
    assert.equal(pickDisplayName({
      clientName: '',
      senderName: '972501112233',
      phone: '972501112233',
    }), '+972501112233');
  });

  it('turns raw job errors and audit actions into admin-readable text', () => {
    assert.equal(friendlyIntakeError('reply is required'), 'The AI answer had no WhatsApp text to send. The worker retried, then stopped.');
    assert.equal(friendlyIntakeError('Model did not return JSON'), 'The AI did not return a usable structured reply. The worker retried, then stopped.');
    assert.equal(
      friendlyAuditAction('model_turn', { classification: 'matched', lifecycle: 'collecting' }),
      'Assistant processed the inquiry · matched · collecting',
    );
  });

  it('treats a linked WhatsApp row as an existing CRM case even when insert returns no lead id', () => {
    const insertReturn = { id: 26457, template_id: null, whatsapp_message_id: 'wamid.ABC' };
    assert.equal(linkFromMessageRows([insertReturn]).linked, false);
    const savedRow = { ...insertReturn, lead_id: 'lead-1', contact_id: 88 };
    assert.equal(linkFromMessageRows([savedRow]).linked, true);
    assert.equal(linkFromMessageRows([savedRow]).leadId, 'lead-1');
  });

  it('matches stored CRM phones to the canonical WhatsApp number', () => {
    assert.equal(phoneDigitsMatch('050-111-2233', '972501112233'), true);
    assert.equal(phoneDigitsMatch('+972 50 111 2233', '972501112233'), true);
    assert.equal(phoneDigitsMatch('0509998888', '972501112233'), false);
  });

  it('keeps one latest row per client phone', () => {
    const rows = uniqueByClient([
      { id: 'new', phone: '972501112233', displayName: 'Dana' },
      { id: 'old', phone: '+97250-111-2233', displayName: 'Dana' },
      { id: 'other', phone: '972509998887', displayName: 'Noa' },
    ], 'turnCount');
    assert.equal(rows.length, 2);
    assert.equal(rows[0].id, 'new');
    assert.equal(rows[0].turnCount, 2);
    assert.equal(rows[1].id, 'other');
    assert.equal(rows[1].turnCount, 1);
  });
});
