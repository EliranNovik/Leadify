const os = require('os');
const store = require('./emailIntakeStore');
const { processClaimedJob, enqueueRecentOfficeInbound } = require('./emailIntakeWorker');
const { syncOfficeSharedMailbox } = require('./officeSharedMailboxSync');

const TICK_MS = Number(process.env.EMAIL_INTAKE_TICK_MS || 4000);
const OFFICE_SYNC_MS = Number(process.env.OFFICE_SHARED_MAILBOX_SYNC_MS || 30000);
let soonTimer = null;
const WORKER_ID = `${os.hostname()}:${process.pid}:email`;

let intervalHandle = null;
let running = false;
let lastOfficeSyncAt = 0;

async function tick() {
  if (running) {
    requestTickSoon(400);
    return;
  }
  running = true;
  try {
    const config = await store.loadConfig();
    try {
      if (Date.now() - lastOfficeSyncAt >= Math.max(10000, OFFICE_SYNC_MS)) {
        await syncOfficeSharedMailbox();
        lastOfficeSyncAt = Date.now();
      }
    } catch (syncError) {
      const syncMessage = syncError.message || String(syncError);
      if (!/does not exist|schema cache/i.test(syncMessage)) {
        console.error('Office shared mailbox sync failed:', syncMessage);
      }
    }
    await enqueueRecentOfficeInbound();
    const job = await store.claimNextJob(WORKER_ID, Math.max(Number(config.job_lease_seconds || 60), 180));
    if (job) await processClaimedJob(job);
  } catch (error) {
    const message = error.message || String(error);
    if (!/does not exist|schema cache/i.test(message)) {
      console.error('Email intake scheduler tick failed:', message);
    }
  } finally {
    running = false;
  }
}

function startEmailIntakeScheduler() {
  if (intervalHandle) return;
  intervalHandle = setInterval(() => {
    void tick();
  }, Math.max(1500, TICK_MS));
  console.log('✅ Email intake scheduler started');
}

function requestTickSoon(delayMs = 0) {
  if (soonTimer) clearTimeout(soonTimer);
  soonTimer = setTimeout(() => {
    soonTimer = null;
    void tick();
  }, Math.max(0, Number(delayMs) || 0) + 40);
}

module.exports = {
  startEmailIntakeScheduler,
  requestTickSoon,
  tick,
};
