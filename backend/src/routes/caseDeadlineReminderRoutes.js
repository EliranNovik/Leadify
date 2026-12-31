const express = require('express');
const caseDeadlineReminderService = require('../services/caseDeadlineReminderService');
const { runReminders } = require('../services/caseDeadlineReminderScheduler');

const router = express.Router();

function cronAuthorized(req) {
  const secret =
    process.env.CASE_DEADLINE_REMINDER_CRON_SECRET ||
    process.env.HANDLER_NEW_CASES_DIGEST_CRON_SECRET ||
    process.env.PAYMENT_PLAN_INVOICE_AUTOMATION_CRON_SECRET;
  if (!secret) return false;
  return req.headers['x-cron-secret'] === secret;
}

router.get('/status', async (req, res) => {
  res.json({
    success: true,
    dateJerusalem: caseDeadlineReminderService.jerusalemDateKey(),
    schedulerEnabled: (process.env.ENABLE_CASE_DEADLINE_REMINDER_SCHEDULER || 'true').toLowerCase() !== 'false',
    runHourJerusalem: Number(process.env.CASE_DEADLINE_REMINDER_HOUR_JERUSALEM || '8'),
    senderConfigured: Boolean(process.env.CASE_DEADLINE_RMQ_SENDER_USER_ID),
  });
});

router.post('/run', async (req, res) => {
  if (!cronAuthorized(req)) {
    return res.status(401).json({ success: false, error: 'Unauthorized' });
  }
  try {
    const result = await runReminders('manual');
    res.json({ success: true, ...result });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message || 'Run failed' });
  }
});

module.exports = router;
