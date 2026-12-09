const { evaluateAndMaybeNote } = require('./whatsappDeliveryHealthService');

const SCHEDULER_ENABLED =
  (process.env.ENABLE_WHATSAPP_DELIVERY_HEALTH_SCHEDULER || 'true').toLowerCase() !== 'false';
const TICK_MS = Number(process.env.WHATSAPP_HEALTH_TICK_MS || 5 * 60 * 1000);
const STARTUP_DELAY_MS = 40 * 1000;

let intervalHandle = null;
let isRunning = false;

const runCheck = async (trigger = 'scheduled') => {
  if (isRunning) return null;
  isRunning = true;
  try {
    const result = await evaluateAndMaybeNote();
    if (result?.alert) {
      console.warn(`📣 WhatsApp delivery health (${trigger}) action=${result.action}`);
    }
    return result;
  } catch (error) {
    console.error('❌ WhatsApp delivery health check failed:', error.message || error);
    return null;
  } finally {
    isRunning = false;
  }
};

const startWhatsAppDeliveryHealthScheduler = () => {
  if (!SCHEDULER_ENABLED) {
    console.log('⏸️  WhatsApp delivery health scheduler disabled (ENABLE_WHATSAPP_DELIVERY_HEALTH_SCHEDULER=false)');
    return;
  }
  if (intervalHandle) return;

  setTimeout(() => {
    void runCheck('startup');
  }, STARTUP_DELAY_MS);

  intervalHandle = setInterval(() => {
    void runCheck('interval');
  }, Math.max(60 * 1000, TICK_MS));

  console.log(
    `✅ WhatsApp delivery health scheduler started (every ${Math.round(Math.max(60 * 1000, TICK_MS) / 60000)} min)`,
  );
};

module.exports = {
  startWhatsAppDeliveryHealthScheduler,
  runCheck,
};
