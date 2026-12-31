const supabase = require('../config/supabase');
const { syncLeadToWizcloud } = require('../services/wizcloudAccountService');
const { WIZCLOUD_DOCUMENT_TYPES } = require('../lib/wizcloudDocumentTypes');
const { listChartAccounts, chartAccountsAsPickerTypes } = require('../services/wizcloudChartAccountService');
const {
  getWizcloudSessionToken,
  resolveWizcloudDocumentUrlForPayment,
} = require('../services/wizcloudInvoiceService');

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

async function listDocumentTypes(req, res) {
  const user = await signedInUser(req);
  if (!user) {
    return res.status(401).json({ success: false, error: 'Sign in required' });
  }
  return res.json({ success: true, types: WIZCLOUD_DOCUMENT_TYPES });
}

async function listAccountTypes(req, res) {
  const user = await signedInUser(req);
  if (!user) {
    return res.status(401).json({ success: false, error: 'Sign in required' });
  }
  try {
    const listed = await listChartAccounts();
    return res.json({
      success: true,
      types: chartAccountsAsPickerTypes(listed.accounts),
      accounts: listed.accounts,
      defaultKey: listed.defaultKey || undefined,
      dbName: listed.dbName || undefined,
      seeded: listed.seeded || undefined,
    });
  } catch (error) {
    console.error('[WizCloud] list account types', error?.message || error);
    return res.status(500).json({ success: false, error: 'Could not load WizCloud accounts' });
  }
}

async function getDocumentUrl(req, res) {
  try {
    const user = await signedInUser(req);
    if (!user) {
      return res.status(401).json({ success: false, error: 'Sign in required' });
    }
    const paymentId = String(req.query?.paymentId || req.body?.paymentId || '').trim();
    if (!paymentId) {
      return res.status(400).json({ success: false, error: 'Missing paymentId' });
    }
    console.info('[WizCloud] document-url', { paymentId });
    const result = await resolveWizcloudDocumentUrlForPayment(paymentId);
    if (!result.success) {
      const status = result.error === 'payment_not_found' ? 404 : 502;
      return res.status(status).json(result);
    }
    return res.json(result);
  } catch (error) {
    console.error('[WizCloud] document url', error?.message || error);
    return res.status(500).json({ success: false, error: 'Could not open WizCloud document' });
  }
}

async function fetchWizcloudFile(url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  try {
    const direct = await fetch(url, { signal: controller.signal, redirect: 'follow' });
    if (direct.ok) return direct;
    if (direct.status !== 401 && direct.status !== 403) return direct;
    const session = await getWizcloudSessionToken();
    return await fetch(url, {
      headers: { Authorization: session.token },
      signal: controller.signal,
      redirect: 'follow',
    });
  } finally {
    clearTimeout(timer);
  }
}

async function getDocumentFile(req, res) {
  try {
    const user = await signedInUser(req);
    if (!user) {
      return res.status(401).json({ success: false, error: 'Sign in required' });
    }
    const paymentId = String(req.query?.paymentId || req.body?.paymentId || '').trim();
    if (!paymentId) {
      return res.status(400).json({ success: false, error: 'Missing paymentId' });
    }
    console.info('[WizCloud] document-file', { paymentId });
    const result = await resolveWizcloudDocumentUrlForPayment(paymentId);
    if (!result.success || !result.url) {
      const status = result.error === 'payment_not_found' ? 404 : 502;
      return res.status(status).json(result);
    }
    const fileRes = await fetchWizcloudFile(result.url);
    const contentType = fileRes.headers.get('content-type') || '';
    if (!fileRes.ok || contentType.includes('json')) {
      return res.json({ success: true, url: result.url, invoiceNumber: result.invoiceNumber || null });
    }
    res.setHeader('Content-Type', contentType || 'application/pdf');
    res.setHeader('Content-Disposition', 'inline; filename="tax-receipt.pdf"');
    const buffer = Buffer.from(await fileRes.arrayBuffer());
    return res.send(buffer);
  } catch (error) {
    console.error('[WizCloud] document file', error?.message || error);
    return res.status(500).json({ success: false, error: 'Could not open WizCloud document' });
  }
}

module.exports = { syncLeadAccount, listDocumentTypes, listAccountTypes, getDocumentUrl, getDocumentFile };
