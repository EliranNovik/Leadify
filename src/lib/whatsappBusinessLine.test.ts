import test from 'node:test';
import assert from 'node:assert/strict';

import {
  COMPANY_WHATSAPP_LINE,
  businessLineWindowLocked,
  isWhatsAppTestLine,
  isWabaWhatsAppLine,
  latestIncomingOnBusinessLine,
  mergeWhatsAppBusinessLines,
  receivedWhatsAppLineBadgeText,
  resolveWhatsAppLineIdForMessage,
  threadWhatsAppWabaId,
  whatsAppCustomerWindowState,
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

test('recognizes the company Meta test numbers', () => {
  assert.equal(isWhatsAppTestLine({ phone_number_id: '601141436409556' }), true);
  assert.equal(isWhatsAppTestLine({ display_phone_number: '+1 555-606-1500' }), true);
  assert.equal(isWhatsAppTestLine({ status: 'test', phone_number_id: '999' }), true);
  assert.equal(isWhatsAppTestLine({ phone_number_id: '109876543210987', display_phone_number: '+972 50-111-2233' }), false);
});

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

test('locks CRM-only My WhatsApp until that number gets a customer reply', () => {
  const employeeId = '109876543210987';
  const now = Date.parse('2026-12-29T10:00:00.000Z');
  assert.equal(businessLineWindowLocked([], employeeId, now), true);
  assert.equal(
    businessLineWindowLocked(
      [{ direction: 'out', business_phone_number_id: employeeId, sent_at: '2026-12-29T09:00:00.000Z' }],
      employeeId,
      now,
    ),
    true,
  );
  assert.equal(
    businessLineWindowLocked(
      [{ direction: 'in', business_phone_number_id: employeeId, sent_at: '2026-12-29T09:00:00.000Z' }],
      employeeId,
      now,
    ),
    false,
  );
  assert.equal(
    businessLineWindowLocked(
      [{ direction: 'in', business_phone_number_id: employeeId, sent_at: '2026-12-28T09:00:00.000Z' }],
      employeeId,
      now,
    ),
    true,
  );
});

test('opens the 24-hour window from a reply on that employee line only', () => {
  const employeeId = '109876543210987';
  const inbound = latestIncomingOnBusinessLine(
    [
      { direction: 'in', business_phone_number_id: COMPANY_WHATSAPP_LINE.phoneNumberId, sent_at: '2026-12-29T08:00:00.000Z' },
      { direction: 'in', business_phone_number_id: employeeId, sent_at: '2026-12-29T09:00:00.000Z' },
    ],
    employeeId,
  );
  assert.equal(inbound?.sent_at, '2026-12-29T09:00:00.000Z');
  const now = Date.parse('2026-12-29T10:00:00.000Z');
  assert.equal(whatsAppCustomerWindowState(inbound?.sent_at, now).locked, false);
  assert.equal(whatsAppCustomerWindowState('2026-12-28T08:00:00.000Z', now).locked, true);
});
