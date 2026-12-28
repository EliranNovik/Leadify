import test from 'node:test';
import assert from 'node:assert/strict';

import {
  COMPANY_WHATSAPP_LINE,
  isWabaWhatsAppLine,
  mergeWhatsAppBusinessLines,
  receivedWhatsAppLineBadgeText,
  resolveWhatsAppLineIdForMessage,
  threadWhatsAppWabaId,
  whatsAppLineEmployeeName,
  whatsAppLineForMessage,
} from './whatsappBusinessLine';

const lines = mergeWhatsAppBusinessLines([
  {
    phone_number_id: '109876543210987',
    display_phone_number: '+972 50-111-2233',
    status: 'connected',
    employee_id: 42,
    employee_name: 'Dana Levi',
  },
]);

test('maps a coexistence echo to the employee connected to that WABA number', () => {
  const line = whatsAppLineForMessage('109876543210987', lines);
  assert.equal(whatsAppLineEmployeeName(line), 'Dana Levi');
  assert.equal(isWabaWhatsAppLine(line), true);
  assert.equal(isWabaWhatsAppLine(COMPANY_WHATSAPP_LINE), false);
});

test('labels a received WABA bubble with the employee name and no phone number', () => {
  const line = whatsAppLineForMessage('109876543210987', lines);
  assert.equal(receivedWhatsAppLineBadgeText(line), 'Dana Levi');
  assert.equal(`Sent to ${receivedWhatsAppLineBadgeText(line)}`, 'Sent to Dana Levi');
  assert.equal(receivedWhatsAppLineBadgeText(line).includes('972'), false);
});

test('fills a missing employee name from the employee list', () => {
  const unnamed = mergeWhatsAppBusinessLines([
    {
      phone_number_id: '109876543210987',
      display_phone_number: '+972 50-111-2233',
      status: 'connected',
      employee_id: 42,
    },
  ]);
  const line = whatsAppLineForMessage('109876543210987', unnamed);
  assert.equal(whatsAppLineEmployeeName(line, [{ id: 42, display_name: 'Dana Levi' }]), 'Dana Levi');
});

test('uses the thread WABA id when a generic WhatsApp Business row has no number id', () => {
  const threadId = threadWhatsAppWabaId([
    { business_phone_number_id: COMPANY_WHATSAPP_LINE.phoneNumberId },
    { business_phone_number_id: '109876543210987' },
  ]);
  assert.equal(threadId, '109876543210987');
  assert.equal(
    resolveWhatsAppLineIdForMessage(
      { sender_name: 'WhatsApp Business', business_phone_number_id: null },
      threadId,
    ),
    '109876543210987',
  );
  assert.equal(
    resolveWhatsAppLineIdForMessage(
      { employee: 'WhatsApp Business', business_phone_number_id: null },
      threadId,
    ),
    '109876543210987',
  );
});
