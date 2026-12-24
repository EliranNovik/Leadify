const sameDayMeetingAlertService = require('../services/sameDayMeetingAlertService');

function requireAlertEmployee(req, res) {
  const employeeId = Number(req.staffUserRow?.employee_id);
  if (!sameDayMeetingAlertService.isAlertEmployee(employeeId)) {
    res.status(403).json({ success: false, error: 'This alert is only for employees 1 and 3' });
    return false;
  }
  return true;
}

async function listPending(req, res) {
  try {
    if (!requireAlertEmployee(req, res)) return;
    const alerts = await sameDayMeetingAlertService.listPendingAlerts(req.staffUserRow.employee_id);
    res.json({ success: true, alerts });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message || 'Could not load same-day meeting alerts' });
  }
}

async function confirm(req, res) {
  try {
    if (!requireAlertEmployee(req, res)) return;
    const alertId = Number(req.params.id);
    if (!Number.isFinite(alertId)) {
      return res.status(400).json({ success: false, error: 'Alert id is required' });
    }
    const alert = await sameDayMeetingAlertService.confirmAlert(alertId, req.staffUserRow.employee_id);
    res.json({ success: true, alert });
  } catch (error) {
    res.status(error.status || 500).json({ success: false, error: error.message || 'Could not confirm the alert' });
  }
}

module.exports = {
  listPending,
  confirm,
};
