const os = require('os');
const store = require('./whatsappIntakeStore');
const { processClaimedJob, enqueueLatestTestInbound } = require('./whatsappIntakeWorker');

const TICK_MS = Number(process.env.WHATSAPP_INTAKE_TICK_MS || 1000);
let soonTimer = null;
const WORKER_ID = `${os.hostname()}:${process.pid}`;

let intervalHandle = null;
let running = false;

async function tick() {
  if (running) {
    requestTickSoon(200);
    return;
  }
  running = true;
  try {
    const config = await store.loadConfig();
    const queued = await enqueueLatestTestInbound(config);
    if (queued) requestTickSoon(Math.min(Math.max(Number(config.debounce_ms || 1200), 400), 1200));
    const job = await store.claimNextJob(WORKER_ID, Math.max(Number(config.job_lease_seconds || 60), 180));
    if (job) await processClaimedJob(job);
  } catch (error) {
    const message = error.message || String(error);
    if (!/does not exist|schema cache/i.test(message)) {
      console.error('WhatsApp intake scheduler tick failed:', message);
    }
  } finally {
    running = false;
  }
}

function startWhatsAppIntakeScheduler() {
  if (intervalHandle) return;
  intervalHandle = setInterval(() => {
    void tick();
  }, Math.max(750, TICK_MS));
  console.log('✅ WhatsApp intake scheduler started');
}

function requestTickSoon(delayMs = 0) {
  if (soonTimer) clearTimeout(soonTimer);
  soonTimer = setTimeout(() => {
    soonTimer = null;
    void tick();
  }, Math.max(0, Number(delayMs) || 0) + 40);
}

module.exports = {
  startWhatsAppIntakeScheduler,
  requestTickSoon,
  tick,
};
