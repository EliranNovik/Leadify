const express = require('express');
const linkPreviewController = require('../controllers/linkPreviewController');

const router = express.Router();

router.get('/link-preview', linkPreviewController.getLinkPreview);

module.exports = router;
