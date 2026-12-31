const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const {
  formatLeadInteractionsPrompt,
  formatWhatsAppInteractionLine,
  formatEmailInteractionLine,
  formatCallInteractionLine,
  formatManualInteractionLine,
} = require('./whatsappIntakeLeadInteractions');

describe('whatsapp intake lead interactions', () => {
  it('does not invent an interactions block when nothing was loaded', () => {
    assert.equal(formatLeadInteractionsPrompt(null), '');
    assert.equal(formatLeadInteractionsPrompt(undefined), '');
  });

  it('tells the model when other channels were checked and empty', () => {
    const prompt = formatLeadInteractionsPrompt({
      whatsapp: [],
      emails: [],
      calls: [],
      manuals: [],
    });
    assert.match(prompt, /OTHER CRM INTERACTIONS/);
    assert.match(prompt, /No other emails, calls, WhatsApp/);
  });

  it('includes emails, calls, extra WhatsApp, and logged notes', () => {
    const prompt = formatLeadInteractionsPrompt({
      whatsapp: [formatWhatsAppInteractionLine({
        direction: 'in',
        sent_at: '2026-12-31T08:10:00.000Z',
        sender_name: 'Noa',
        message: 'I already sent the marriage certificate by email',
      })],
      emails: [formatEmailInteractionLine({
        direction: 'incoming',
        sent_at: '2026-12-31T08:00:00.000Z',
        sender_email: 'noa@example.com',
        subject: 'Apostille',
        body: 'Please apostille our marriage certificate',
      })],
      calls: [formatCallInteractionLine({
        direction: 'in',
        cdate: '2026-12-31',
        time: '09:15:00',
        status: 'missed',
        source: '0501112233',
        destination: '036111111',
        duration: 0,
      })],
      manuals: [formatManualInteractionLine({
        direction: 'in',
        kind: 'email',
        raw_date: '2026-12-31T08:00:00.000Z',
        content: 'Client forwarded scans of the certificate',
      })],
    });
    assert.match(prompt, /OTHER CRM INTERACTIONS/);
    assert.match(prompt, /WHATSAPP/);
    assert.match(prompt, /marriage certificate by email/);
    assert.match(prompt, /EMAIL/);
    assert.match(prompt, /Please apostille our marriage certificate/);
    assert.match(prompt, /CALLS/);
    assert.match(prompt, /missed/);
    assert.match(prompt, /LOGGED INTERACTIONS/);
    assert.match(prompt, /Client forwarded scans/);
    assert.match(prompt, /Do not ask them to repeat/);
  });
});
