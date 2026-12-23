const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const {
  permittedActionsFor,
  canSendAutomatedReply,
  nextLifecycleAfterModel,
} = require('./whatsappIntakeLifecycle');
const { validateStructuredOutput, validateFactRefs, messageLooksLikeOptOut, completenessScore } = require('./whatsappIntakeValidate');
const { isAuthorizedTestPhone, datasetForPhone, automationModeForPhone } = require('./whatsappIntakeTestMode');
const { evaluateIntakeEligibility, shouldShowOnWhatsAppLeads } = require('./whatsappIntakeEligibility');
const { replyHash } = require('../services/whatsappIntakeSend');
const { conversationAlreadyIntroduced, conversationAlreadyMentionedLegalReview, formatIntakeWhatsAppReply, countIntakeQuestionsAsked, intakeQuestionState } = require('./whatsappIntakeFormat');
const { selectCurrentIntakeMessages } = require('./whatsappIntakeHistory');
const {
  shouldSendPartnerReferral,
  shouldDeclineOfficeCategory,
  categoryConfirmedForReferral,
  pickPartnerReferralTemplate,
  officeDeclineReply,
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
      'Our office hours are Sunday to Thursday.\n\nWould you like me to ask anything else?',
      { alreadyIntroduced: true, phase: 'answering', language: 'en' },
    );
    assert.match(formatted, /Sunday to Thursday/);
    assert.equal(/\?/.test(formatted), false);
    assert.equal(/move this inquiry/i.test(formatted), false);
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
    assert.match(officeDeclineReply('he'), /עורך דין/);
    assert.match(officeDeclineReply('en'), /need a lawyer/);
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
    assert.equal(conversationLanguage([
      { direction: 'in', message_type: 'audio', voice_note: true, message: 'Voice message', detectedLanguage: 'he' },
    ], {}), 'he');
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
