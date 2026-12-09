const KIND = 'whatsapp_delivery';

const DEFAULTS = {
  windowMinutes: 30,
  stuckAfterMinutes: 15,
  minOutbound: 8,
  minFailed: 6,
  minFailRate: 0.35,
  minFailedAbsolute: 12,
};

function toFiniteNumber(value, fallback) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function resolveThresholds(overrides = {}) {
  return {
    windowMinutes: Math.max(5, toFiniteNumber(overrides.windowMinutes, DEFAULTS.windowMinutes)),
    stuckAfterMinutes: Math.max(5, toFiniteNumber(overrides.stuckAfterMinutes, DEFAULTS.stuckAfterMinutes)),
    minOutbound: Math.max(1, toFiniteNumber(overrides.minOutbound, DEFAULTS.minOutbound)),
    minFailed: Math.max(1, toFiniteNumber(overrides.minFailed, DEFAULTS.minFailed)),
    minFailRate: Math.min(1, Math.max(0, toFiniteNumber(overrides.minFailRate, DEFAULTS.minFailRate))),
    minFailedAbsolute: Math.max(1, toFiniteNumber(overrides.minFailedAbsolute, DEFAULTS.minFailedAbsolute)),
  };
}

/**
 * True when Meta is accepting sends but clients are not getting them
 * (failed webhooks and/or messages stuck without delivered/read).
 */
function shouldOpenWhatsAppDeliveryAlert(stats = {}, overrides = {}) {
  const thresholds = resolveThresholds(overrides);
  const outbound = Math.max(0, toFiniteNumber(stats.outbound, 0));
  const failed = Math.max(0, toFiniteNumber(stats.failed, 0));
  const stuck = Math.max(0, toFiniteNumber(stats.stuck, 0));
  const bad = failed + stuck;

  if (failed >= thresholds.minFailedAbsolute || bad >= thresholds.minFailedAbsolute) {
    return true;
  }
  if (outbound < thresholds.minOutbound) {
    return false;
  }
  const failRate = outbound > 0 ? failed / outbound : 0;
  const badRate = outbound > 0 ? bad / outbound : 0;
  if (failed >= thresholds.minFailed && failRate >= thresholds.minFailRate) {
    return true;
  }
  if (bad >= thresholds.minFailed && badRate >= thresholds.minFailRate) {
    return true;
  }
  return false;
}

function shouldResolveWhatsAppDeliveryAlert(stats = {}, overrides = {}) {
  const thresholds = resolveThresholds(overrides);
  const outbound = Math.max(0, toFiniteNumber(stats.outbound, 0));
  const failed = Math.max(0, toFiniteNumber(stats.failed, 0));
  const stuck = Math.max(0, toFiniteNumber(stats.stuck, 0));
  const bad = failed + stuck;
  if (bad >= thresholds.minFailed) return false;
  if (outbound >= thresholds.minOutbound && bad / outbound >= thresholds.minFailRate / 2) {
    return false;
  }
  return true;
}

function formatWhatsAppDeliveryNote({ stats, thresholds, now = new Date() }) {
  const outbound = Math.max(0, toFiniteNumber(stats.outbound, 0));
  const failed = Math.max(0, toFiniteNumber(stats.failed, 0));
  const stuck = Math.max(0, toFiniteNumber(stats.stuck, 0));
  const sampleError = stats.sampleError ? String(stats.sampleError).trim() : '';
  const failPct = outbound > 0 ? Math.round((failed / outbound) * 100) : 0;
  const windowMinutes = thresholds.windowMinutes;
  const title = 'WhatsApp is not reaching clients';
  const lines = [
    `In the last ${windowMinutes} minutes CRM recorded ${outbound} outgoing WhatsApp message(s).`,
    `${failed} were marked failed by Meta and ${stuck} stayed pending without delivery.`,
    outbound > 0 ? `Failure rate: ${failPct}%.` : null,
    'Messages can look sent in CRM while the client never receives them (Meta accepted the send, then failed delivery, or billing/verification blocked business-initiated templates).',
    'Check Meta WhatsApp Manager: payment method on the sending number, and that you are not verifying/migrating +972 55-278-0162 onto another WhatsApp account.',
    sampleError ? `Latest Meta error: ${sampleError}` : 'Meta did not attach an error text on these rows.',
  ].filter(Boolean);

  return {
    kind: KIND,
    title,
    body: lines.join('\n\n'),
    severity: failed >= thresholds.minFailedAbsolute || failPct >= 60 ? 'critical' : 'warning',
    window_minutes: windowMinutes,
    failed_count: failed,
    outbound_count: outbound,
    sample_error: sampleError || null,
    metadata: {
      stuck,
      failPct,
      generatedAt: now.toISOString(),
    },
  };
}

module.exports = {
  KIND,
  DEFAULTS,
  resolveThresholds,
  shouldOpenWhatsAppDeliveryAlert,
  shouldResolveWhatsAppDeliveryAlert,
  formatWhatsAppDeliveryNote,
};
