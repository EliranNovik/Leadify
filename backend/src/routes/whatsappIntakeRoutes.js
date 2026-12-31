const express = require('express');
const controller = require('../controllers/whatsappIntakeController');
const { requireStaff, requireSuperuser } = require('../lib/adminAuth');

const router = express.Router();

router.use((req, res, next) => {
  delete req.headers['if-none-match'];
  delete req.headers['if-modified-since'];
  res.set('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  res.set('Pragma', 'no-cache');
  next();
});

router.get('/runtime', requireStaff, controller.getRuntime);
router.get('/test-conversation', requireStaff, controller.getTestConversation);
router.get('/session', requireStaff, controller.getSession);
router.post('/takeover', requireStaff, controller.takeover);
router.post('/stop-for-lead', requireStaff, controller.stopForLead);
router.post('/pause', requireStaff, controller.pause);
router.post('/resume', requireStaff, controller.resume);
router.post('/override-category', requireStaff, controller.overrideCategory);
router.post('/release-override', requireStaff, controller.releaseOverride);
router.post('/approve-suggestion', requireStaff, controller.approveSuggestion);

router.get('/admin/config', requireSuperuser, controller.getAdminConfig);
router.post('/admin/config', requireSuperuser, controller.saveAdminConfig);
router.post('/admin/category-config', requireSuperuser, controller.saveCategoryConfig);
router.post('/admin/source-config', requireSuperuser, controller.saveSourceConfig);
router.post('/admin/playground', requireSuperuser, controller.playground);

module.exports = router;
