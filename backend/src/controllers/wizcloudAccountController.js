const supabase = require('../config/supabase');
const { syncLeadToWizcloud } = require('../services/wizcloudAccountService');

async function signedInUser(req) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
  if (!token) return null;
  const { data, error } = await supabase.auth.getUser(token);
  if (error || !data?.user) return null;
  return data.user;
}

async function syncLeadAccount(req, res) {
  try {
    const user = await signedInUser(req);
    if (!user) {
      return res.status(401).json({ success: false, error: 'Sign in required' });
    }

    const leadId = req.body?.leadId ?? req.body?.lead_id;
    const result = await syncLeadToWizcloud(leadId, {
      contactIds: req.body?.contactIds,
      fields: req.body?.fields,
    });
    return res.status(result.statusCode || (result.success ? 200 : 400)).json(result);
  } catch (error) {
    console.error('[WizCloud] account sync error', error?.message || error);
    return res.status(500).json({ success: false, error: 'Could not send this lead to WizCloud' });
  }
}

module.exports = { syncLeadAccount };
