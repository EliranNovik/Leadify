const caseDeadlineReminderService = require('./caseDeadlineReminderService');

const SCHEDULER_ENABLED =
  (process.env.ENABLE_CASE_DEADLINE_REMINDER_SCHEDULER || 'true').toLowerCase() !== 'false';
const RUN_HOUR = Number(process.env.CASE_DEADLINE_REMINDER_HOUR_JERUSALEM || '8');
const RUN_END_HOUR = Number(process.env.CASE_DEADLINE_REMINDER_END_HOUR_JERUSALEM || '10');
const TICK_MS = 60 * 1000;
const STARTUP_DELAY_MS = 30 * 1000;

let intervalHandle = null;
let isRunning = false;
let lastSuccessDateKey = null;

function getJerusalemParts(date = new Date()) {
  const fmt = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jerusalem',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    hour12: false,
  });
  const parts = Object.fromEntries(
    fmt.formatToParts(date).filter((part) => part.type !== 'literal').map((part) => [part.type, part.value]),
  );
  return {
    dateKey: `${parts.year}-${parts.month}-${parts.day}`,
    hour: parseInt(parts.hour, 10),
  };
}

function shouldRun() {
  const { dateKey, hour } = getJerusalemParts();
  if (lastSuccessDateKey === dateKey) return false;
  if (hour < RUN_HOUR || hour > RUN_END_HOUR) return false;
  return true;
}

async function runReminders(trigger = 'scheduled') {
  if (isRunning) return null;
  isRunning = true;
  try {
    const result = await caseDeadlineReminderService.processCaseDeadlineReminders();
    const { dateKey } = getJerusalemParts();
    if (result.errors.length === 0) lastSuccessDateKey = dateKey;
    console.log(
      `📅 Case deadline reminders (${trigger}) date=${result.todayKey} sent=${result.sent} skipped=${result.skipped} errors=${result.errors.length}`,
    );
    return result;
  } catch (error) {
    console.error('❌ Case deadline reminders failed:', error.message || error);
    throw error;
  } finally {
    isRunning = false;
  }
}

function startCaseDeadlineReminderScheduler() {
  if (!SCHEDULER_ENABLED) {
    console.log('⏸️  Case deadline reminder scheduler disabled');
    return;
  }
  console.log(
    `⏰ Case deadline reminders: daily between ${RUN_HOUR}:00–${RUN_END_HOUR}:59 Asia/Jerusalem`,
  );
  setTimeout(() => {
    const { dateKey, hour } = getJerusalemParts();
    if (hour >= RUN_HOUR && hour <= RUN_END_HOUR && lastSuccessDateKey !== dateKey) {
      void runReminders('startup');
    }
  }, STARTUP_DELAY_MS);
  intervalHandle = setInterval(() => {
    if (!shouldRun()) return;
    void runReminders('daily');
  }, TICK_MS);
}

function stopCaseDeadlineReminderScheduler() {
  if (intervalHandle) clearInterval(intervalHandle);
  intervalHandle = null;
}

module.exports = {
  startCaseDeadlineReminderScheduler,
  stopCaseDeadlineReminderScheduler,
  runReminders,
};
