const express = require('express');
const { requireSuperuser } = require('../lib/adminAuth');
const controller = require('../controllers/desktopDriveAdminController');

const router = express.Router();

router.get('/admin/desktop-drive/status', requireSuperuser, controller.status);
router.get('/admin/desktop-drive', requireSuperuser, controller.list);
router.post('/admin/desktop-drive', requireSuperuser, controller.upsert);
router.post('/admin/desktop-drive/password', requireSuperuser, controller.revealPassword);
router.post('/admin/desktop-drive/revoke', requireSuperuser, controller.revoke);
router.get('/admin/desktop-drive/activity', requireSuperuser, controller.activity);
router.get('/admin/desktop-drive/trash', requireSuperuser, controller.trash);
router.post('/admin/desktop-drive/restore', requireSuperuser, controller.restore);

module.exports = router;
