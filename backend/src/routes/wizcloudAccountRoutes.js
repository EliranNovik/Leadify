const express = require('express');
const {
  syncLeadAccount,
  listDocumentTypes,
  listAccountTypes,
  getDocumentUrl,
  getDocumentFile,
} = require('../controllers/wizcloudAccountController');

const router = express.Router();

router.get('/account-types', listAccountTypes);
router.get('/document-types', listDocumentTypes);
router.get('/document-url', getDocumentUrl);
router.get('/document-file', getDocumentFile);
router.post('/accounts', syncLeadAccount);

module.exports = router;
