const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { evaluateIntakeEligibility } = require('./whatsappIntakeEligibility');
const { countIntakeQuestionsAsked } = require('./whatsappIntakeFormat');
const {
  shouldStartWhatsAppIntakeForLead,
  isWebhookCreatedLead,
  isManualCreatedLead,
  leadArrivedViaEmail,
  categoryMatchedFromLead,
  landingSourceFromLead,
  isWebhookIntakeSession,
  webhookLeadAsInbound,
  withWebhookSyntheticInbound,
  webhookOutreachPrompt,
  webhookLeadFilePrompt,
  shouldSendWebhookAutomation,
  phoneFromLead,
  isWhatsAppWindowClosedError,
  crmLinkIsDifferentCase,
  webhookSessionOwnsCase,
  outreachTemplateIds,
  outreachSendLanguage,
  sessionLanguageFromLead,
  collectTemplateIds,
  mergeIntakeFacts,
  keepWebhookLeadState,
  inquirySummaryFromLead,
  confirmedFactsFromLead,
} = require('./whatsappWebhookLeadIntake');

const webhookLead = {
  id: 'lead-webhook',
  name: 'Dana Levi',
  email: 'dana@example.com',
  phone: '0501112233',
  topic: 'German citizenship',
  facts: 'Grandfather born in Berlin in 1920',
  category_id: 12,
  language: 'English',
  created_by: 'webhook@system',
  source: 'Website Form',
  created_at: '2026-12-31T09:00:00.000Z',
};

describe('whatsapp webhook lead intake gates', () => {
  it('starts only for backend webhook and Facebook leads that have a phone', () => {
    assert.equal(shouldStartWhatsAppIntakeForLead(webhookLead).ok, true);
    assert.equal(shouldStartWhatsAppIntakeForLead({
      ...webhookLead,
      created_by: 'facebook@webhook',
      source: 'Facebook Ads',
    }).ok, true);
    assert.equal(isWebhookCreatedLead(webhookLead), true);
    assert.equal(landingSourceFromLead({ created_by: 'facebook@webhook' }), 'facebook');
  });

  it('does not start for manually added leads', () => {
    const manual = { ...webhookLead, created_by: 'advisor@deckerpex.com' };
    assert.equal(isManualCreatedLead(manual), true);
    assert.equal(shouldStartWhatsAppIntakeForLead(manual).reason, 'manual_lead');
  });

  it('does not start for email-created leads even if a phone is present', () => {
    const emailLead = {
      ...webhookLead,
      created_by: 'whatsapp-intake@system',
      source: 'Email',
      utm_params: { arrived_via_email: true, created_by_intake: true },
    };
    assert.equal(leadArrivedViaEmail(emailLead), true);
    assert.equal(shouldStartWhatsAppIntakeForLead(emailLead).ok, false);
    assert.equal(
      shouldStartWhatsAppIntakeForLead({
        ...webhookLead,
        utm_params: { arrived_via_email: true },
      }).reason,
      'email_lead',
    );
  });

  it('does not start for WhatsApp intake-created leads or leads without a phone', () => {
    assert.equal(shouldStartWhatsAppIntakeForLead({
      ...webhookLead,
      created_by: 'whatsapp-intake@system',
      utm_params: { created_by_intake: true },
    }).ok, false);
    assert.equal(shouldStartWhatsAppIntakeForLead({ ...webhookLead, phone: null }).reason, 'missing_phone');
    assert.equal(shouldStartWhatsAppIntakeForLead({ ...webhookLead, phone: '---' }).reason, 'missing_phone');
    assert.equal(shouldStartWhatsAppIntakeForLead({ ...webhookLead, phone: '' }).reason, 'missing_phone');
    assert.equal(shouldStartWhatsAppIntakeForLead({ ...webhookLead, phone: 'n/a' }).reason, 'missing_phone');
    assert.equal(shouldStartWhatsAppIntakeForLead({
      ...webhookLead,
      phone: null,
      mobile: '0509998877',
    }).ok, true);
    assert.equal(phoneFromLead({ phone: '---', mobile: '0521112233' }), '0521112233');
  });
});

describe('whatsapp webhook lead intake first message', () => {
  it('seeds a synthetic inbound from the lead details and treats a category as already matched', () => {
    assert.equal(categoryMatchedFromLead(webhookLead), true);
    assert.equal(categoryMatchedFromLead({ ...webhookLead, category_id: null }), false);
    const inbound = webhookLeadAsInbound(webhookLead);
    assert.equal(inbound.direction, 'in');
    assert.match(inbound.message, /Submitted inquiry on file/i);
    assert.match(inbound.message, /German citizenship/);
    assert.match(inbound.message, /Berlin/);
    assert.equal(inbound.detectedLanguage, 'en');
    const injected = withWebhookSyntheticInbound([], {
      payload: { outreach: true, syntheticInbound: inbound },
    }, { landing_source: 'webhook' });
    assert.equal(injected[0].id, inbound.id);
    assert.equal(withWebhookSyntheticInbound([{ direction: 'in', message: 'Hi' }], {
      payload: { outreach: true, syntheticInbound: inbound },
    }, { landing_source: 'webhook' }).length, 2);
    const fromSession = withWebhookSyntheticInbound([{ direction: 'in', message: 'Hi' }], {
      payload: {},
    }, {
      landing_source: 'webhook',
      client_name: 'Dana Levi',
      inquiry_summary: 'German citizenship',
      confirmed_facts: [{ text: 'Grandfather born in Berlin in 1920' }],
    });
    assert.equal(fromSession.length, 2);
    assert.match(fromSession[0].message, /German citizenship/);
    assert.match(fromSession[1].message, /^Hi$/);
    const leadFile = webhookLeadFilePrompt({
      landing_source: 'webhook',
      client_name: 'Dana Levi',
      inquiry_summary: 'German citizenship',
      category_id: 12,
      confirmed_facts: [{ text: 'Grandfather born in Berlin' }],
    }, webhookLead);
    assert.match(leadFile, /LEAD FILE ALREADY OPEN/);
    assert.match(leadFile, /German citizenship/);
    assert.match(leadFile, /greeting-only/i);
  });

  it('asks follow-up questions after a welcome when a category matched, and thanks them when it did not', () => {
    const matched = webhookOutreachPrompt({ categoryMatched: true });
    assert.match(matched, /virtual intake assistant/i);
    assert.match(matched, /greeting/i);
    assert.match(matched, /not the inquiry/i);
    assert.match(matched, /LEAD FILE|submitted details/i);
    assert.match(matched, /welcoming/i);
    assert.match(matched, /acknowledging/i);
    assert.match(matched, /follow-up/i);
    assert.match(matched, /emailed, called, or written WhatsApp/i);
    const unmatched = webhookOutreachPrompt({ categoryMatched: false });
    assert.match(unmatched, /thank them for the inquiry/i);
    assert.match(unmatched, /understand the need/i);
    assert.equal(unmatched.includes('welcoming'), false);
    const small = webhookOutreachPrompt({ categoryMatched: true, smallWithoutMeeting: true });
    assert.match(small, /Small without meeting/i);
    assert.match(small, /colleague/i);
    assert.equal(small.includes('welcoming'), false);
    assert.equal(shouldSendWebhookAutomation('copilot', { landing_source: 'webhook' }, false), true);
    assert.equal(shouldSendWebhookAutomation('copilot', { landing_source: null }, false), false);
    assert.equal(shouldSendWebhookAutomation('disabled', { landing_source: 'webhook' }, true), false);
    assert.equal(countIntakeQuestionsAsked([
      { direction: 'out', sender_name: 'Intake Assistant', message_type: 'template', message: 'Hello, can we help?' },
      { direction: 'out', sender_name: 'Intake Assistant', message_type: 'text', template_id: 56, message: 'Please reply to continue. Can we help?' },
      { direction: 'out', sender_name: 'Intake Assistant', message: 'Which country is this about?' },
    ]), 1);
  });

  it('lets outreach run without a WhatsApp inbound when the session owns the webhook lead', () => {
    assert.equal(isWebhookIntakeSession({ landing_source: 'webhook' }), true);
    const result = evaluateIntakeEligibility({
      phone: '0501112233',
      message: undefined,
      session: { lifecycle: 'opened', intake_created_lead_id: 'lead-webhook' },
      config: { enabled: true, mode: 'autopilot', test_mode_enabled: false },
      linkedToExistingCase: true,
      linkedLeadId: 'lead-webhook',
      leadStage: 0,
    });
    assert.equal(result.eligible, true);
    assert.equal(isWhatsAppWindowClosedError('WhatsApp 24-hour window is closed'), true);
    assert.equal(isWhatsAppWindowClosedError('(#131047) Message failed'), true);
  });

  it('does not treat the just-created webhook lead as an older CRM case', () => {
    assert.equal(crmLinkIsDifferentCase({ linked: true, leadId: 'lead-webhook' }, 'lead-webhook'), false);
    assert.equal(crmLinkIsDifferentCase({ linked: true, leadId: null, contactId: 9 }, 'lead-webhook'), false);
    assert.equal(crmLinkIsDifferentCase({ linked: true, leadId: 'older-lead' }, 'lead-webhook'), true);
    assert.equal(webhookSessionOwnsCase(
      { landing_source: 'webhook', intake_created_lead_id: 'lead-webhook' },
      { linked: true, leadId: 'lead-webhook' },
    ), true);
    assert.equal(webhookSessionOwnsCase(
      { landing_source: 'webhook', intake_created_lead_id: 'lead-webhook' },
      { linked: true, leadId: null, contactId: 9 },
    ), true);
    const prompt = webhookOutreachPrompt({ categoryMatched: true });
    assert.match(prompt, /already open/i);
    assert.match(prompt, /LEAD FILE ALREADY OPEN|submitted details/i);
  });
});

describe('whatsapp webhook lead memory', () => {
  it('keeps form facts and the matched category when the model sees only a greeting', () => {
    const session = {
      landing_source: 'webhook',
      client_name: 'Dana Levi',
      inquiry_summary: 'German citizenship',
      category_id: 12,
      classification_status: 'matched',
      confidence: 1,
      confirmed_facts: [{ text: 'Grandfather born in Berlin in 1920' }],
    };
    const kept = keepWebhookLeadState(session, {
      classification: { status: 'unrelated', categoryId: null, confidence: null },
      intake: { summary: '', clientName: '', confirmedFacts: [] },
    });
    assert.equal(kept.classification.status, 'matched');
    assert.equal(kept.classification.categoryId, 12);
    assert.equal(kept.intake.summary, 'German citizenship');
    assert.equal(kept.intake.clientName, 'Dana Levi');
    assert.deepEqual(mergeIntakeFacts(session.confirmed_facts, []), [
      { text: 'Grandfather born in Berlin in 1920', messageIds: [] },
    ]);
    assert.equal(kept.intake.confirmedFacts[0].text, 'Grandfather born in Berlin in 1920');
    const fromBody = inquirySummaryFromLead({
      inbound_request_body: { desc: 'Need apostille for a German birth certificate' },
    });
    assert.match(fromBody, /apostille/);
    const checker = inquirySummaryFromLead({
      topic: 'German Citizenship',
      facts: JSON.stringify({
        country: 'Austria',
        utm_source: 'fb',
        utm_campaign: '120253131199810096',
        comments: 'No comments provided',
        persecuted_name: 'I am not sure right now.',
        answers: '- Which country?: Austria\n- Ancestor in Austria before 1955?: yes',
      }),
    });
    assert.match(checker, /German Citizenship/);
    assert.match(checker, /Austria/);
    assert.equal(checker.includes('utm_source'), false);
    assert.equal(checker.includes('120253131199810096'), false);
  });

  it('uses saved category, source, topic, and notes even when facts are empty', () => {
    const lead = {
      id: 'lead-notes',
      name: 'Noa Cohen',
      email: 'noa@example.com',
      topic: 'Apostille for marriage certificate',
      facts: '',
      category_id: 88,
      category_name: 'Apostille',
      parent_category_name: 'Small without meeting',
      source: 'fb-form',
      source_name: 'Facebook landing',
      source_code: 'FB',
      special_notes: 'Client asked not to call after 18:00',
      general_notes: 'Already sent scans of the marriage certificate',
      language: 'Hebrew',
      created_by: 'webhook@system',
    };
    const inbound = webhookLeadAsInbound(lead);
    assert.match(inbound.message, /Apostille for marriage certificate/);
    assert.match(inbound.message, /Small without meeting · Apostille/);
    assert.match(inbound.message, /Facebook landing/);
    assert.match(inbound.message, /Already sent scans/);
    assert.match(inbound.message, /not to call after 18:00/);
    assert.match(inbound.message, /internal/i);
    const facts = confirmedFactsFromLead(lead);
    assert.equal(facts.some((row) => /Topic: Apostille for marriage certificate/.test(row.text)), true);
    assert.equal(facts.some((row) => /Saved category: Small without meeting · Apostille/.test(row.text)), true);
    assert.equal(facts.some((row) => /Source: Facebook landing/.test(row.text)), true);
    const leadFile = webhookLeadFilePrompt({
      landing_source: 'webhook',
      client_name: 'Noa Cohen',
      inquiry_summary: 'Apostille for marriage certificate',
      category_id: 88,
      confirmed_facts: facts,
    }, lead);
    assert.match(leadFile, /Topic: Apostille for marriage certificate/);
    assert.match(leadFile, /Saved category: Small without meeting · Apostille/);
    assert.match(leadFile, /Source: Facebook landing/);
    assert.match(leadFile, /General notes: Already sent scans of the marriage certificate/);
    assert.match(leadFile, /Special notes: Client asked not to call after 18:00/);
    assert.match(leadFile, /Do not read general notes or special notes aloud/);
  });
});

describe('whatsapp webhook outreach template language', () => {
  it('uses Hebrew for Hebrew leads and English for every other language', () => {
    assert.equal(outreachSendLanguage('he'), 'he');
    assert.equal(outreachSendLanguage('Hebrew'), 'he');
    assert.equal(outreachSendLanguage('עברית'), 'he');
    assert.equal(outreachSendLanguage('en'), 'en');
    assert.equal(outreachSendLanguage('English'), 'en');
    assert.equal(outreachSendLanguage('Russian'), 'en');
    assert.equal(outreachSendLanguage('fr'), 'en');
    assert.equal(outreachSendLanguage(null, { language_id: 2 }), 'he');
    assert.equal(sessionLanguageFromLead({ language_id: 2 }), 'he');
    assert.equal(sessionLanguageFromLead({ language: 'Hebrew' }), 'he');
    assert.equal(sessionLanguageFromLead({ language: 'English' }), 'en');
  });

  it('stores Hebrew and English template ids together', () => {
    assert.deepEqual(
      outreachTemplateIds({ outreach_template_id: 5, outreach_template_ids: [5, 9] }),
      [5, 9],
    );
    assert.deepEqual(collectTemplateIds([9, 5], 5), [9, 5]);
    assert.deepEqual(outreachTemplateIds({ outreach_template_id: 5 }), [5]);
  });
});
