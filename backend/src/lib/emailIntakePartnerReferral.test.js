const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const {
  shouldSendEmailPartnerReferral,
  shouldDeclineEmailOfficeCategory,
  shouldSendPartnerReferral,
  shouldCreatePartnerReferralLead,
  partnerReferralEmailTemplateIds,
} = require('./whatsappIntakePartnerReferral');
const { fillPartnerReferralEmailTemplate } = require('../services/emailIntakePartnerReferralService');
const {
  emailTemplateFamilyKey,
  sameLanguageEmailTemplateIds,
  expandAddedEmailTemplateFamilies,
} = require('./emailTemplateFamilies');

describe('email intake partner referral', () => {
  const categoryConfig = [{
    category_id: 12,
    partner_referral: true,
    partner_referral_template_ids: [88],
    partner_referral_email_template_ids: [201, 202],
  }];

  it('uses email templates instead of WhatsApp templates', () => {
    assert.deepEqual(partnerReferralEmailTemplateIds(categoryConfig[0]), [201, 202]);
    assert.deepEqual(shouldSendEmailPartnerReferral({
      session: { inquiry_summary: 'Needs a partner service' },
      classification: { status: 'matched', categoryId: 12, confidence: 0.9 },
      categoryId: 12,
      categoryConfig,
    }), { categoryId: 12, templateIds: [201, 202], templateId: 201 });
    assert.deepEqual(shouldSendPartnerReferral({
      session: { inquiry_summary: 'Needs a partner service' },
      classification: { status: 'matched', categoryId: 12, confidence: 0.9 },
      categoryId: 12,
      categoryConfig,
    }), { categoryId: 12, templateIds: [88], templateId: 88 });
    assert.equal(shouldCreatePartnerReferralLead({
      session: { inquiry_summary: 'Needs a partner service' },
      classification: { status: 'matched', categoryId: 12, confidence: 0.9 },
      categoryId: 12,
      categoryConfig,
      channel: 'email',
    }), true);
  });

  it('declines the email category when the toggle is on and no email template is connected', () => {
    const declinedConfig = [{
      category_id: 12,
      partner_referral: true,
      partner_referral_template_ids: [88],
      partner_referral_email_template_ids: [],
    }];
    assert.equal(shouldDeclineEmailOfficeCategory({
      session: { inquiry_summary: 'Needs this service' },
      classification: { status: 'matched', categoryId: 12, confidence: 0.9 },
      categoryId: 12,
      categoryConfig: declinedConfig,
    }), true);
    assert.equal(shouldSendEmailPartnerReferral({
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
      channel: 'email',
    }), false);
  });

  it('adds the other language versions of the same email template', () => {
    const templates = [
      { id: 164, name: 'refferal_poland' },
      { id: 176, name: 'referral_poland' },
      { id: 165, name: 'referral_romania' },
      { id: 166, name: 'referral_romania HE' },
      { id: 170, name: 'referral_bulgaria' },
    ];
    assert.equal(emailTemplateFamilyKey('refferal_poland'), emailTemplateFamilyKey('referral_poland'));
    assert.deepEqual(sameLanguageEmailTemplateIds(templates, 164), [164, 176]);
    assert.deepEqual(sameLanguageEmailTemplateIds(templates, 166), [165, 166]);
    assert.deepEqual(
      expandAddedEmailTemplateFamilies([164], [], templates),
      [164, 176],
    );
    assert.deepEqual(
      expandAddedEmailTemplateFamilies([164], [164, 176], templates),
      [164],
    );
  });

  it('fills the client name in the email template', () => {
    assert.equal(
      fillPartnerReferralEmailTemplate(
        { content: 'Hello {{client_name}}, please contact our colleagues.' },
        { clientName: 'Jane Cohen' },
      ),
      'Hello Jane Cohen, please contact our colleagues.',
    );
  });
});
