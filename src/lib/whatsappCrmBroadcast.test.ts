import test from 'node:test';
import assert from 'node:assert/strict';

import {
  broadcastRecipientFromThread,
  buildWhatsAppCrmBroadcastPayload,
  eligibleBroadcastRecipients,
  filterBroadcastRecipients,
  sendWhatsAppCrmBroadcast,
  uniqueBroadcastRecipients,
  validateWhatsAppCrmBroadcast,
  type WhatsAppCrmBroadcastRecipient,
} from './whatsappCrmBroadcast';
import type { WhatsAppTemplate } from './whatsappTemplates';

const now = Date.parse('2026-12-30T10:00:00.000Z');
const lineId = 'crm-line-1';

function recipient(
  overrides: Partial<WhatsAppCrmBroadcastRecipient> & Pick<WhatsAppCrmBroadcastRecipient, 'key' | 'phone'>,
): WhatsAppCrmBroadcastRecipient {
  return {
    title: overrides.title || overrides.key,
    detail: '',
    leadId: null,
    leadNumber: null,
    contactId: null,
    windowOpen: true,
    windowLabel: '2h 0m',
    ...overrides,
  };
}

const template: WhatsAppTemplate = {
  id: 44,
  title: 'Hello',
  name360: 'hello_en',
  params: '0',
  active: 't',
  category_id: '',
  firm_id: 1,
  number_id: 99,
  content: 'Hello from the CRM',
  language: 'en_US',
};

test('marks a contact open only when they replied to this CRM number in the last 24 hours', () => {
  const open = broadcastRecipientFromThread({
    key: 'open',
    title: 'Open',
    phone: '972501111111',
    lineId,
    messages: [{ direction: 'in', business_phone_number_id: lineId, sent_at: '2026-12-30T09:00:00.000Z' }],
  }, now);
  const locked = broadcastRecipientFromThread({
    key: 'locked',
    title: 'Locked',
    phone: '972502222222',
    lineId,
    messages: [{ direction: 'in', business_phone_number_id: lineId, sent_at: '2026-12-28T09:00:00.000Z' }],
  }, now);
  assert.equal(open.windowOpen, true);
  assert.equal(locked.windowOpen, false);
});

test('template automations include locked contacts; free-text only includes the open window', () => {
  const contacts = [
    recipient({ key: 'open', phone: '972501111111', windowOpen: true }),
    recipient({ key: 'locked', phone: '972502222222', windowOpen: false }),
  ];
  assert.deepEqual(eligibleBroadcastRecipients(contacts, 'template').map((item) => item.key), ['open', 'locked']);
  assert.deepEqual(eligibleBroadcastRecipients(contacts, 'message').map((item) => item.key), ['open']);
});

test('does not send the same phone twice', () => {
  const unique = uniqueBroadcastRecipients([
    recipient({ key: 'a', phone: '+972 50-111-1111' }),
    recipient({ key: 'b', phone: '972501111111', title: 'Duplicate' }),
  ]);
  assert.equal(unique.length, 1);
  assert.equal(unique[0].key, 'a');
});

test('search matches name or phone digits', () => {
  const contacts = [
    recipient({ key: 'maya', title: 'Maya Cohen', phone: '972501111111' }),
    recipient({ key: 'dan', title: 'Dan', phone: '972507777777' }),
  ];
  assert.equal(filterBroadcastRecipients(contacts, 'maya').length, 1);
  assert.equal(filterBroadcastRecipients(contacts, '50777').length, 1);
});

test('validates template choice, message body, and 24-hour recipients', () => {
  const open = recipient({ key: 'open', phone: '972501111111' });
  const locked = recipient({ key: 'locked', phone: '972502222222', windowOpen: false });
  assert.equal(validateWhatsAppCrmBroadcast({ mode: 'template', selected: [], template }).ok, false);
  assert.equal(validateWhatsAppCrmBroadcast({ mode: 'template', selected: [open] }).ok, false);
  assert.equal(validateWhatsAppCrmBroadcast({ mode: 'template', selected: [open], template }).ok, true);
  assert.equal(validateWhatsAppCrmBroadcast({ mode: 'message', selected: [open], message: '' }).ok, false);
  assert.equal(validateWhatsAppCrmBroadcast({ mode: 'message', selected: [locked], message: 'Hi' }).ok, false);
  assert.equal(validateWhatsAppCrmBroadcast({ mode: 'message', selected: [open], message: 'Hi' }).ok, true);
});

test('fills per-contact template parameters when the template has variables', async () => {
  const payload = await buildWhatsAppCrmBroadcastPayload({
    recipient: recipient({ key: 'open', phone: '972501111111', title: 'Maya', leadId: 'lead-1' }),
    mode: 'template',
    template: { ...template, params: '1', content: 'Hi {{1}}' },
    businessPhoneNumberId: lineId,
    senderName: 'Dana',
    generateParams: async () => [{ type: 'text', text: 'Maya' }],
  });
  assert.equal(payload.message, 'Hi Maya');
  assert.deepEqual(payload.templateParameters, [{ type: 'text', text: 'Maya' }]);
});

test('builds a template payload and a free-text payload for the employee CRM line', async () => {
  const person = recipient({ key: 'open', phone: '972501111111', leadId: 'lead-1', contactId: 9 });
  const templatePayload = await buildWhatsAppCrmBroadcastPayload({
    recipient: person,
    mode: 'template',
    template,
    businessPhoneNumberId: lineId,
    senderName: 'Dana',
  });
  assert.equal(templatePayload.isTemplate, true);
  assert.equal(templatePayload.templateId, 44);
  assert.equal(templatePayload.businessPhoneNumberId, lineId);
  assert.equal(templatePayload.phoneNumber, '972501111111');

  const textPayload = await buildWhatsAppCrmBroadcastPayload({
    recipient: person,
    mode: 'message',
    message: '  Hello group  ',
    businessPhoneNumberId: lineId,
    senderName: 'Dana',
  });
  assert.equal(textPayload.message, 'Hello group');
  assert.equal(textPayload.isTemplate, undefined);
});

test('sends free text only to open-window contacts and reports locked ones', async () => {
  const calls: Array<Record<string, unknown>> = [];
  const result = await sendWhatsAppCrmBroadcast({
    mode: 'message',
    message: 'Reminder',
    selected: [
      recipient({ key: 'open', phone: '972501111111', title: 'Open' }),
      recipient({ key: 'locked', phone: '972502222222', title: 'Locked', windowOpen: false }),
    ],
    businessPhoneNumberId: lineId,
    senderName: 'Dana',
    delayMs: 0,
    send: async (payload) => {
      calls.push(payload);
      return { ok: true, result: {} };
    },
  });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].phoneNumber, '972501111111');
  assert.equal(result.sent.length, 1);
  assert.equal(result.failed.length, 1);
  assert.equal(result.failed[0].error, '24-hour window is closed');
});
