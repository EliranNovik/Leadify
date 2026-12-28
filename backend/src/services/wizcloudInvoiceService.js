/**
 * WizCloud tax invoice-receipt (חשבונית מס/קבלה) after a successful card payment.
 * Never throws — a failed invoice must not undo a paid payment.
 * No HTTP call unless AUTOMATED_INVOICE=true and server, key, database, and item are set.
 * Each receipt bills the lead's own WizCloud account key.
 */
const supabase = require('../config/supabase');
const { chargeAmountFromPayment } = require('./paymentChargeAmountService');
const {
  isLegacyPaymentLink,
  resolveClientName,
  resolvePaymentDescription,
  resolveRecipientEmail,
  resolveRecipientPhone,
  resolveContactIdNumber,
  resolveLeadIdFromPaymentLink,
} = require('../lib/paymentLinkContact');
const { extractCardLastFour } = require('../lib/pelecardTransactionFields');
const {
  roundMoney,
  compactAccountKey,
  resolveReceiptAmounts,
  buildCreateInvReceiptBody,
} = require('../lib/wizcloudInvoicePayload');

const SESSION_TTL_MS = 23 * 60 * 60 * 1000;
const ALLOWED_DOCUMENT_IDS = new Set([2, 62, 87]);

let cachedSession = { token: null, expiresAt: 0 };

function parseEnvFlag(value, defaultValue = false) {
  if (value == null || String(value).trim() === '') return defaultValue;
  const normalized = String(value).trim().toLowerCase();
  if (['1', 'true', 'yes', 'on'].includes(normalized)) return true;
  if (['0', 'false', 'no', 'off'].includes(normalized)) return false;
  return defaultValue;
}

function isAutomatedInvoiceEnabled() {
  return parseEnvFlag(process.env.AUTOMATED_INVOICE, false);
}

function envTrim(name) {
  return String(process.env[name] || '').trim();
}

function wizcloudConfig() {
  const server = envTrim('WIZCLOUD_API_SERVER').replace(/\/+$/, '').replace(/^https?:\/\//i, '');
  const privateKey = envTrim('WIZCLOUD_API_PRIVATE_KEY');
  const dbName = envTrim('WIZCLOUD_API_DB_NAME');
  const itemKey = envTrim('WIZCLOUD_ITEM_KEY');
  const documentIdRaw = Number(envTrim('WIZCLOUD_DOCUMENT_ID') || '2');
  const documentId = ALLOWED_DOCUMENT_IDS.has(documentIdRaw) ? documentIdRaw : 2;
  const issueStock = parseEnvFlag(process.env.WIZCLOUD_ISSUE_STOCK, false);
  return { server, privateKey, dbName, itemKey, documentId, issueStock };
}

function missingCredentialReason(config) {
  if (!isAutomatedInvoiceEnabled()) return 'automated_invoice_disabled';
  if (!config.server || !config.privateKey || !config.dbName) return 'missing_credentials';
  if (!config.itemKey) return 'missing_item';
  return null;
}

function isWizcloudReadyToCall() {
  return missingCredentialReason(wizcloudConfig()) == null;
}

function isHttpUrl(value) {
  return typeof value === 'string' && /^https?:\/\//i.test(value.trim());
}

async function persistWizcloudResult(paymentLinkId, fields) {
  if (!paymentLinkId) return;
  const { error } = await supabase.from('payment_links').update(fields).eq('id', paymentLinkId);
  if (error) {
    console.error('[WizCloud] Could not save invoice result', error.message || error);
  }
}

async function getSessionToken(config) {
  if (cachedSession.token && Date.now() < cachedSession.expiresAt) {
    return cachedSession.token;
  }

  const url = `https://${config.server}/createSession/${encodeURIComponent(config.privateKey)}/${encodeURIComponent(config.dbName)}`;
  const response = await fetch(url, { method: 'GET' });
  const text = await response.text();
  if (!response.ok) {
    throw new Error(`WizCloud session failed (${response.status})`);
  }

  let token = text.trim();
  if (token.startsWith('{') || token.startsWith('"')) {
    try {
      const parsed = JSON.parse(token);
      token =
        (typeof parsed === 'string' ? parsed : null) ||
        parsed?.wizAuthToken ||
        parsed?.token ||
        parsed?.data?.wizAuthToken ||
        '';
    } catch {
      token = text.trim().replace(/^"|"$/g, '');
    }
  }
  token = String(token || '').trim();
  if (!token) throw new Error('WizCloud session returned an empty token');

  cachedSession = { token, expiresAt: Date.now() + SESSION_TTL_MS };
  return token;
}

async function resolveLeadWizcloudAccountKey(paymentLink) {
  const leadId = resolveLeadIdFromPaymentLink(paymentLink);
  if (leadId != null && leadId !== '') {
    const table = isLegacyPaymentLink(paymentLink) ? 'leads_lead' : 'leads';
    const { data, error } = await supabase
      .from(table)
      .select('wizcloud_account_key')
      .eq('id', leadId)
      .maybeSingle();
    if (error) {
      console.error('[WizCloud] Could not read lead account key', error.message || error);
    } else {
      const saved = compactAccountKey(data?.wizcloud_account_key);
      if (saved) return saved;
    }
  }

  return compactAccountKey(await resolveContactIdNumber(paymentLink));
}

function parseCreateResponse(payload) {
  const statusCode = Number(payload?.statusCode ?? payload?.status ?? 0);
  const docNumber =
    payload?.data?.main_info?.docnumber ??
    payload?.data?.main_info?.DocNumber ??
    payload?.docnumber ??
    null;
  const stockId = payload?.stockid ?? payload?.stockId ?? null;
  const docUrl = payload?.docUrl ?? payload?.docurl ?? null;
  const ok = statusCode === 200 && (docNumber != null || stockId != null);
  return {
    ok,
    docNumber: docNumber != null ? String(docNumber) : null,
    stockId: stockId != null ? String(stockId) : null,
    docUrl: isHttpUrl(docUrl) ? docUrl.trim() : null,
  };
}

/**
 * @returns {Promise<{skipped?: boolean, success?: boolean, failed?: boolean, reason?: string, invoiceLink?: string|null, invoiceNumber?: string|null}>}
 */
async function createWizcloudInvoiceForPayment(paymentLink, options = {}) {
  const skipped = (reason) => ({ skipped: true, success: false, reason, invoiceLink: null, invoiceNumber: null });

  try {
    if (!paymentLink?.id) return skipped('missing_payment');
    if (paymentLink.status && paymentLink.status !== 'paid') return skipped('not_paid');

    const already =
      paymentLink.wizcloud_invoice_status === 'success' &&
      (paymentLink.wizcloud_invoice_link || paymentLink.wizcloud_invoice_number);
    if (already && !options.forceRetry) {
      return {
        skipped: true,
        success: true,
        reason: 'already_created',
        invoiceLink: paymentLink.wizcloud_invoice_link || null,
        invoiceNumber: paymentLink.wizcloud_invoice_number || null,
      };
    }

    const config = wizcloudConfig();
    const blockReason = missingCredentialReason(config);
    if (blockReason) {
      if (paymentLink.wizcloud_invoice_status !== 'success' && paymentLink.wizcloud_invoice_status !== blockReason) {
        await persistWizcloudResult(paymentLink.id, { wizcloud_invoice_status: 'skipped' });
      }
      return skipped(blockReason);
    }

    const callbackData = options.callbackData || paymentLink.pelecard_raw_response?.callback || {};
    const verifyPayload = options.verifyPayload || paymentLink.pelecard_raw_response?.pelecard || {};
    const [name, email, phone, description, accountKey] = await Promise.all([
      resolveClientName(paymentLink),
      resolveRecipientEmail(paymentLink),
      resolveRecipientPhone(paymentLink),
      Promise.resolve(resolvePaymentDescription(paymentLink)),
      resolveLeadWizcloudAccountKey(paymentLink),
    ]);
    if (!accountKey) return skipped('missing_wizcloud_account');

    const paidTotal = roundMoney(chargeAmountFromPayment(paymentLink));
    if (!(paidTotal > 0)) return skipped('missing_amount');
    const amounts = resolveReceiptAmounts(paymentLink, paidTotal);

    const last4 = extractCardLastFour(callbackData, verifyPayload);
    const body = buildCreateInvReceiptBody({
      config,
      accountKey,
      name,
      email,
      phone,
      description,
      paidTotal: amounts.paidTotal,
      lineAmount: amounts.lineAmount,
      cancelVat: amounts.cancelVat,
      last4,
    });

    const token = await getSessionToken(config);
    const response = await fetch(`https://${config.server}/docsApi/v2/createInvReceipt`, {
      method: 'POST',
      headers: {
        Authorization: token,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
    });
    const rawText = await response.text();
    let payload = null;
    try {
      payload = rawText ? JSON.parse(rawText) : null;
    } catch {
      payload = { raw: rawText.slice(0, 500) };
    }

    const parsed = parseCreateResponse(payload);
    if (!response.ok || !parsed.ok) {
      console.error('[WizCloud] createInvReceipt failed', response.status, parsed.docNumber, parsed.stockId);
      await persistWizcloudResult(paymentLink.id, { wizcloud_invoice_status: 'failed' });
      return { failed: true, success: false, reason: 'wizcloud_rejected', invoiceLink: null, invoiceNumber: null };
    }

    await persistWizcloudResult(paymentLink.id, {
      wizcloud_invoice_status: 'success',
      wizcloud_invoice_number: parsed.docNumber,
      wizcloud_invoice_link: parsed.docUrl,
      wizcloud_stock_id: parsed.stockId,
    });

    return {
      success: true,
      invoiceLink: parsed.docUrl,
      invoiceNumber: parsed.docNumber,
      stockId: parsed.stockId,
    };
  } catch (error) {
    console.error('[WizCloud] invoice error', error?.message || error);
    if (paymentLink?.id) {
      await persistWizcloudResult(paymentLink.id, { wizcloud_invoice_status: 'failed' }).catch(() => {});
    }
    cachedSession = { token: null, expiresAt: 0 };
    return { failed: true, success: false, reason: 'wizcloud_error', invoiceLink: null, invoiceNumber: null };
  }
}

function clearWizcloudSession() {
  cachedSession = { token: null, expiresAt: 0 };
}

async function getWizcloudSessionToken() {
  const config = wizcloudConfig();
  if (!config.server || !config.privateKey || !config.dbName) {
    const error = new Error('missing_credentials');
    error.code = 'missing_credentials';
    throw error;
  }
  return { token: await getSessionToken(config), server: config.server };
}

module.exports = {
  createWizcloudInvoiceForPayment,
  isAutomatedInvoiceEnabled,
  isWizcloudReadyToCall,
  getWizcloudSessionToken,
  clearWizcloudSession,
};
