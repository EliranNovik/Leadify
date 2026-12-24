const { translateInteractionText } = require('../services/interactionTranslateService');

exports.translate = async (req, res) => {
  try {
    const result = await translateInteractionText(req.body?.text, req.body?.target || 'en');
    res.json({ success: true, ...result });
  } catch (error) {
    const status = Number(error.status) || 500;
    res.status(status).json({
      success: false,
      error: error.message || 'Translation failed',
    });
  }
};
