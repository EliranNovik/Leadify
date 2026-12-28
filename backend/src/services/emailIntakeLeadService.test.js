const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { ensureSmallWithoutMeetingLead, ensurePartnerReferralLead } = require('./emailIntakeLeadService');

describe('email intake small without meeting lead', () => {
  it('simulates immediate lead creation without writing to CRM', async () => {
    const lead = await ensureSmallWithoutMeetingLead({
      persist: false,
      session: {},
    });
    assert.equal(lead.created, true);
    assert.equal(lead.leadId, 'playground');
    assert.equal(lead.simulated, true);
  });

  it('keeps an existing playground lead id', async () => {
    const lead = await ensureSmallWithoutMeetingLead({
      persist: false,
      session: { intake_created_lead_id: 'playground' },
    });
    assert.equal(lead.created, false);
    assert.equal(lead.leadId, 'playground');
  });
});

describe('email intake partner referral lead', () => {
  it('simulates lead creation when a partner template is connected', async () => {
    const lead = await ensurePartnerReferralLead({
      persist: false,
      session: {},
    });
    assert.equal(lead.created, true);
    assert.equal(lead.leadId, 'playground');
    assert.equal(lead.simulated, true);
  });
});
