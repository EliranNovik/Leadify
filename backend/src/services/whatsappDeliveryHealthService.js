const supabase = require('../config/supabase');
const {
  KIND,
  resolveThresholds,
  shouldOpenWhatsAppDeliveryAlert,
  shouldResolveWhatsAppDeliveryAlert,
  formatWhatsAppDeliveryNote,
} = require('../lib/whatsappDeliveryHealth');

function envNumber(name, fallback) {
  const n = Number(process.env[name]);
  return Number.isFinite(n) ? n : fallback;
}

function thresholdsFromEnv() {
  return resolveThresholds({
    windowMinutes: envNumber('WHATSAPP_HEALTH_WINDOW_MINUTES', undefined),
    stuckAfterMinutes: envNumber('WHATSAPP_HEALTH_STUCK_AFTER_MINUTES', undefined),
    minOutbound: envNumber('WHATSAPP_HEALTH_MIN_OUTBOUND', undefined),
    minFailed: envNumber('WHATSAPP_HEALTH_MIN_FAILED', undefined),
    minFailRate: envNumber('WHATSAPP_HEALTH_MIN_FAIL_RATE', undefined),
    minFailedAbsolute: envNumber('WHATSAPP_HEALTH_MIN_FAILED_ABSOLUTE', undefined),
  });
}

function isFailedStatus(status) {
  return String(status || '').toLowerCase() === 'failed';
}

function isDeliveredOrRead(status) {
  const value = String(status || '').toLowerCase();
  return value === 'delivered' || value === 'read';
}

function summarizeWindow(rows, { stuckAfterMinutes, now }) {
  const stuckCutoff = now.getTime() - stuckAfterMinutes * 60 * 1000;
  let failed = 0;
  let stuck = 0;
  let sampleError = null;

  for (const row of rows) {
    const status = row.whatsapp_status;
    if (isFailedStatus(status)) {
      failed += 1;
      if (!sampleError && row.error_message) sampleError = String(row.error_message);
      continue;
    }
    if (isDeliveredOrRead(status)) continue;
    const sentAt = row.sent_at ? new Date(row.sent_at).getTime() : NaN;
    if (Number.isFinite(sentAt) && sentAt <= stuckCutoff) {
      stuck += 1;
    }
  }

  return {
    outbound: rows.length,
    failed,
    stuck,
    sampleError,
  };
}

async function fetchOutboundWindow(sinceIso) {
  const { data, error } = await supabase
    .from('whatsapp_messages')
    .select('id, whatsapp_status, error_message, sent_at')
    .eq('direction', 'out')
    .gte('sent_at', sinceIso)
    .order('sent_at', { ascending: false })
    .limit(500);

  if (error) {
    throw new Error(`WhatsApp health window query failed: ${error.message}`);
  }
  return data || [];
}

async function fetchOpenNote() {
  const { data, error } = await supabase
    .from('admin_system_notes')
    .select('id, status, kind, updated_at')
    .eq('kind', KIND)
    .eq('status', 'open')
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();

  if (error) {
    throw new Error(`WhatsApp health open-note query failed: ${error.message}`);
  }
  return data || null;
}

async function upsertOpenNote(payload) {
  const open = await fetchOpenNote();
  const row = {
    ...payload,
    status: 'open',
    updated_at: new Date().toISOString(),
    acknowledged_at: null,
    acknowledged_by: null,
  };

  if (open?.id) {
    const { error } = await supabase.from('admin_system_notes').update(row).eq('id', open.id);
    if (error) throw new Error(`WhatsApp health note update failed: ${error.message}`);
    return { action: 'updated', id: open.id };
  }

  const { data, error } = await supabase
    .from('admin_system_notes')
    .insert({ ...row, created_at: row.updated_at })
    .select('id')
    .maybeSingle();
  if (error) throw new Error(`WhatsApp health note insert failed: ${error.message}`);
  return { action: 'created', id: data?.id || null };
}

async function resolveOpenNote(stats) {
  const open = await fetchOpenNote();
  if (!open?.id) return { action: 'none' };

  const { error } = await supabase
    .from('admin_system_notes')
    .update({
      status: 'resolved',
      updated_at: new Date().toISOString(),
      metadata: {
        resolvedReason: 'latest_window_healthy',
        failed: stats.failed,
        stuck: stats.stuck,
        outbound: stats.outbound,
      },
    })
    .eq('id', open.id)
    .eq('status', 'open');

  if (error) throw new Error(`WhatsApp health note resolve failed: ${error.message}`);
  return { action: 'resolved', id: open.id };
}

/**
 * Scan recent outgoing WhatsApp rows. Open/refresh an admin note when many
 * are failed or never delivered; clear the open note once the window recovers.
 */
async function evaluateAndMaybeNote(now = new Date()) {
  const thresholds = thresholdsFromEnv();
  const since = new Date(now.getTime() - thresholds.windowMinutes * 60 * 1000).toISOString();
  const rows = await fetchOutboundWindow(since);
  const stats = summarizeWindow(rows, {
    stuckAfterMinutes: thresholds.stuckAfterMinutes,
    now,
  });

  if (shouldOpenWhatsAppDeliveryAlert(stats, thresholds)) {
    const payload = formatWhatsAppDeliveryNote({ stats, thresholds, now });
    const result = await upsertOpenNote(payload);
    console.warn(
      `📣 Admin note ${result.action} (${KIND}) failed=${stats.failed} stuck=${stats.stuck} outbound=${stats.outbound} id=${result.id}`,
    );
    return { ...result, stats, alert: true };
  }

  if (shouldResolveWhatsAppDeliveryAlert(stats, thresholds)) {
    const result = await resolveOpenNote(stats);
    if (result.action === 'resolved') {
      console.log(
        `✅ Admin WhatsApp delivery note resolved failed=${stats.failed} stuck=${stats.stuck} outbound=${stats.outbound} id=${result.id}`,
      );
    }
    return { ...result, stats, alert: false };
  }

  return { action: 'none', stats, alert: false };
}

let debounceTimer = null;

function scheduleCheck() {
  if (debounceTimer) return;
  debounceTimer = setTimeout(() => {
    debounceTimer = null;
    evaluateAndMaybeNote().catch((error) => {
      console.warn('WhatsApp delivery health check failed:', error.message || error);
    });
  }, 15000);
}

module.exports = {
  KIND,
  evaluateAndMaybeNote,
  scheduleCheck,
  summarizeWindow,
};
