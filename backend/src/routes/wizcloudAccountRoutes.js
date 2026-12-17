const express = require('express');
const { syncLeadAccount } = require('../controllers/wizcloudAccountController');

const router = express.Router();

router.post('/accounts', syncLeadAccount);

module.exports = router;
