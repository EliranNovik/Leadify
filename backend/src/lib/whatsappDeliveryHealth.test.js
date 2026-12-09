const test = require('node:test');
const assert = require('node:assert/strict');
const {
  shouldOpenWhatsAppDeliveryAlert,
  shouldResolveWhatsAppDeliveryAlert,
  formatWhatsAppDeliveryNote,
  resolveThresholds,
} = require('./whatsappDeliveryHealth');

test('does not alert on a handful of test failures', () => {
  assert.equal(shouldOpenWhatsAppDeliveryAlert({ outbound: 3, failed: 3, stuck: 0 }), false);
});

test('alerts when many messages fail in the window', () => {
  assert.equal(shouldOpenWhatsAppDeliveryAlert({ outbound: 20, failed: 12, stuck: 0 }), true);
});

test('alerts on high failure rate once volume is enough', () => {
  assert.equal(shouldOpenWhatsAppDeliveryAlert({ outbound: 10, failed: 6, stuck: 0 }), true);
});

test('alerts when Meta accepted but nothing is delivered (stuck pending)', () => {
  assert.equal(shouldOpenWhatsAppDeliveryAlert({ outbound: 12, failed: 1, stuck: 7 }), true);
});

test('alerts on an absolute pile of failures even without outbound ratio', () => {
  assert.equal(shouldOpenWhatsAppDeliveryAlert({ outbound: 12, failed: 12, stuck: 0 }), true);
});

test('resolves when the latest window is healthy', () => {
  assert.equal(shouldResolveWhatsAppDeliveryAlert({ outbound: 12, failed: 0, stuck: 0 }), true);
  assert.equal(shouldResolveWhatsAppDeliveryAlert({ outbound: 20, failed: 8, stuck: 0 }), false);
});

test('note text includes counts and Meta error when present', () => {
  const thresholds = resolveThresholds();
  const note = formatWhatsAppDeliveryNote({
    stats: { outbound: 20, failed: 14, stuck: 2, sampleError: '131026 — Message undeliverable' },
    thresholds,
    now: new Date('2026-12-09T16:00:00.000Z'),
  });
  assert.equal(note.kind, 'whatsapp_delivery');
  assert.match(note.title, /WhatsApp/i);
  assert.match(note.body, /14 were marked failed/);
  assert.match(note.body, /131026/);
  assert.equal(note.severity, 'critical');
});
