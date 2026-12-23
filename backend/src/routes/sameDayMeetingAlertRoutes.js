const express = require('express');
const { requireStaff } = require('../lib/adminAuth');
const controller = require('../controllers/sameDayMeetingAlertController');

const router = express.Router();

router.get('/pending', requireStaff, controller.listPending);
router.post('/:id/confirm', requireStaff, controller.confirm);

module.exports = router;
