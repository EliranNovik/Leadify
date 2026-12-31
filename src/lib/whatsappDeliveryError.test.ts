import test from 'node:test';
import assert from 'node:assert/strict';
import {
  formatWhatsAppDeliveryErrorDisplay,
  whatsappObservationIsDeliveryError,
} from './whatsappDeliveryError';

test('maps 131026 instead of repeating Meta’s undeliverable line', () => {
  const raw = '131026 — Message undeliverable — Message undeliverable — Message Undeliverable.';
  assert.match(formatWhatsAppDeliveryErrorDisplay(raw), /could not deliver/i);
  assert.match(formatWhatsAppDeliveryErrorDisplay(raw), /131026/);
  assert.equal(formatWhatsAppDeliveryErrorDisplay(raw).includes('undeliverable — Message'), false);
});

test('treats the stuffed observation as the delivery error', () => {
  const raw = '131026 — Message undeliverable — Message undeliverable — Message Undeliverable.';
  assert.equal(whatsappObservationIsDeliveryError(raw, raw), true);
  assert.equal(whatsappObservationIsDeliveryError('Client prefers email', raw), false);
});
