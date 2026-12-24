const express = require('express');
const { requireStaff } = require('../lib/adminAuth');
const controller = require('../controllers/interactionTranslateController');

const router = express.Router();

router.post('/translate', requireStaff, controller.translate);

module.exports = router;
