/**
 * WizCloud tax invoice-receipt (חשבונית מס/קבלה) after a successful card payment.
 * Never throws — a failed invoice must not undo a paid payment.
 * No HTTP call unless AUTOMATED_INVOICE=true and server, key, database, and item are set.
 * Each receipt bills the lead's own WizCloud account key.
 */
const supabase = require('../config/supabase');
const { chargeAmountFromPayment, resolvePaymentIsoCode } = require('./paymentChargeAmountService');
const { bookingConfirmationLanguage } = require('../lib/bookingConfirmationLanguage');
const {
  isLegacyPaymentLink,
  resolveClientName,
  resolvePaymentDescription,
  resolveRecipientEmail,
  resolveRecipientPhone,
  resolveLeadIdFromPaymentLink,
} = require('../lib/paymentLinkContact');
const { extractCardLastFour } = require('../lib/pelecardTransactionFields');
const {
  roundMoney,
  compactAccountKey,
  resolveReceiptAmounts,
  buildCreateInvReceiptBody,
} = require('../lib/wizcloudInvoicePayload');
const { documentIdFromIsoCode, normalizeWizcloudDocumentId } = require('../lib/wizcloudDocumentTypes');
const { normalizeWizcloudMainAccount } = require('../lib/wizcloudAccountTypes');
const { normalizeWizcloudIncomeAccountKey } = require('../lib/wizcloudChartAccounts');
const { extractWizcloudHttpUrl, resolveWizcloudFileUrl } = require('../lib/wizcloudDocumentUrl');
const { duplicateWizcloudInvoiceReason } = require('../lib/wizcloudInvoiceDedupe');

const SESSION_TTL_MS = 23 * 60 * 60 * 1000;

const cachedSessions = new Map();
const inflightCreates = new Map();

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
  const documentId = normalizeWizcloudDocumentId(envTrim('WIZCLOUD_DOCUMENT_ID') || '2');
  const issueStock = parseEnvFlag(process.env.WIZCLOUD_ISSUE_STOCK, true);
  const printStyle = Number(envTrim('WIZCLOUD_PRINT_STYLE'));
  const printStyleHe = Number(envTrim('WIZCLOUD_PRINT_STYLE_HE'));
  const printStyleEn = Number(envTrim('WIZCLOUD_PRINT_STYLE_EN'));
  const printStyleEnFx = Number(envTrim('WIZCLOUD_PRINT_STYLE_EN_FX'));
  return {
    server,
    privateKey,
    dbName,
    itemKey,
    documentId,
    issueStock,
    printStyle: Number.isFinite(printStyle) && printStyle > 0 ? printStyle : null,
    printStyleHe: Number.isFinite(printStyleHe) && printStyleHe > 0 ? printStyleHe : null,
    printStyleEn: Number.isFinite(printStyleEn) && printStyleEn > 0 ? printStyleEn : null,
    printStyleEnFx: Number.isFinite(printStyleEnFx) && printStyleEnFx > 0 ? printStyleEnFx : null,
  };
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

async function persistWizcloudResult(paymentLinkId, fields) {
  if (!paymentLinkId) return;
  const { error } = await supabase.from('payment_links').update(fields).eq('id', paymentLinkId);
  if (error) {
    console.error('[WizCloud] Could not save invoice result', error.message || error);
  }
}

async function getSessionToken(config) {
  const cacheKey = config.dbName || '_default';
  const cached = cachedSessions.get(cacheKey);
  if (cached?.token && Date.now() < cached.expiresAt) {
    return cached.token;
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

  cachedSessions.set(cacheKey, { token, expiresAt: Date.now() + SESSION_TTL_MS });
  return token;
}

async function readSavedLeadAccountKey(paymentLink) {
  const leadId = resolveLeadIdFromPaymentLink(paymentLink);
  if (leadId == null || leadId === '') return '';
  const table = isLegacyPaymentLink(paymentLink) ? 'leads_lead' : 'leads';
  const { data, error } = await supabase
    .from(table)
    .select('wizcloud_account_key')
    .eq('id', leadId)
    .maybeSingle();
  if (error) {
    console.error('[WizCloud] Could not read lead account key', error.message || error);
    return '';
  }
  return compactAccountKey(data?.wizcloud_account_key);
}

async function resolvePlanMainAccount(paymentLink) {
  const planId = paymentLink?.payment_plan_id;
  if (planId == null || planId === '') return normalizeWizcloudMainAccount(null);
  const table = isLegacyPaymentLink(paymentLink) ? 'finances_paymentplanrow' : 'payment_plans';
  const { data, error } = await supabase
    .from(table)
    .select('wizcloud_main_account')
    .eq('id', planId)
    .maybeSingle();
  if (error) return normalizeWizcloudMainAccount(null);
  return normalizeWizcloudMainAccount(data?.wizcloud_main_account);
}

async function resolvePlanIncomeAccountKey(paymentLink) {
  const fromLink = normalizeWizcloudIncomeAccountKey(paymentLink?.wizcloud_income_account_key, {
    allowDefault: false,
  });
  if (fromLink) return fromLink;

  const planId = paymentLink?.payment_plan_id;
  if (planId == null || planId === '') return normalizeWizcloudIncomeAccountKey(null);
  const table = isLegacyPaymentLink(paymentLink) ? 'finances_paymentplanrow' : 'payment_plans';
  const { data, error } = await supabase
    .from(table)
    .select('wizcloud_income_account_key')
    .eq('id', planId)
    .maybeSingle();
  if (error) {
    if (error.message && !/wizcloud_income_account_key/i.test(error.message)) {
      console.warn('[WizCloud] income account read', error.message);
    }
    return normalizeWizcloudIncomeAccountKey(null);
  }
  return normalizeWizcloudIncomeAccountKey(data?.wizcloud_income_account_key);
}

async function resolveLeadWizcloudAccountKeyOrCreate(paymentLink) {
  const saved = await readSavedLeadAccountKey(paymentLink);
  if (saved) return { accountKey: saved, created: false };

  // Lazy require: this service is already loaded by wizcloudAccountService.
  const { ensureLeadWizcloudAccount } = require('./wizcloudAccountService');
  const ensured = await ensureLeadWizcloudAccount({
    leadId: resolveLeadIdFromPaymentLink(paymentLink),
    isLegacy: isLegacyPaymentLink(paymentLink),
    preferredContactId: paymentLink.plan_contact_id,
    mainAccount: await resolvePlanMainAccount(paymentLink),
  });
  return {
    accountKey: compactAccountKey(ensured.accountKey),
    created: Boolean(ensured.created),
    reason: ensured.reason || null,
  };
}

function resolveDocumentId(paymentLink, config) {
  return documentIdFromIsoCode(resolvePaymentIsoCode(paymentLink)) || config.documentId;
}

function leadHasLanguage(lead) {
  return lead?.language_id != null || String(lead?.language || '').trim() !== '';
}

async function fetchLeadLanguage(paymentLink) {
  const leadId = resolveLeadIdFromPaymentLink(paymentLink);
  if (!leadId) return null;
  const isLegacy = isLegacyPaymentLink(paymentLink);
  const table = isLegacy ? 'leads_lead' : 'leads';
  const { data, error } = await supabase
    .from(table)
    .select(isLegacy ? 'language_id' : 'language, language_id')
    .eq('id', leadId)
    .maybeSingle();
  if (error) {
    console.warn('[WizCloud] lead language', error.message || error);
    return null;
  }
  return data;
}

async function resolveInvoiceDocumentLanguage(paymentLink) {
  let lead = paymentLink?.leads || {};
  if (!leadHasLanguage(lead)) {
    const fetched = await fetchLeadLanguage(paymentLink);
    if (fetched) lead = { ...lead, ...fetched };
  }
  if (leadHasLanguage(lead)) return bookingConfirmationLanguage(lead);
  return resolvePaymentIsoCode(paymentLink) === 'ILS' ? 'he' : 'en';
}

function parseCreateResponse(payload) {
  const statusCode = Number(payload?.statusCode ?? payload?.status ?? 0);
  const docNumber =
    payload?.data?.main_info?.docnumber ??
    payload?.data?.main_info?.DocNumber ??
    payload?.docnumber ??
    null;
  const stockId = payload?.stockid ?? payload?.stockId ?? payload?.data?.main_info?.stockid ?? null;
  const docUrl = extractWizcloudHttpUrl(payload);
  const ok = statusCode === 200 && (docNumber != null || stockId != null);
  return {
    ok,
    docNumber: docNumber != null ? String(docNumber) : null,
    stockId: stockId != null ? String(stockId) : null,
    docUrl,
  };
}

async function wizcloudJsonPost(session, path, body, timeoutMs = 20000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(`https://${session.server}${path}`, {
      method: 'POST',
      headers: {
        Authorization: session.token,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    const rawText = await response.text();
    let payload = null;
    try {
      payload = rawText ? JSON.parse(rawText) : null;
    } catch {
      payload = { raw: rawText.slice(0, 400) };
    }
    return { ok: response.ok, status: response.status, payload, rawText };
  } finally {
    clearTimeout(timer);
  }
}

function restoreDocFailedBecauseMissing(payload, rawText) {
  const blob = `${JSON.stringify(payload || {})} ${rawText || ''}`.toLowerCase();
  return /does not exist|stock not found|stockid is required/.test(blob);
}

async function restoreWizcloudDocumentUrl(session, stockId, documentId) {
  const numericStock = Number(stockId);
  const numericDoc = Number(documentId) || 2;
  try {
    const result = await wizcloudJsonPost(
      session,
      '/inv_issue/restoreDoc',
      { stockId: numericStock, docType: numericDoc },
      8000,
    );
    console.info('[WizCloud] restoreDoc', result.status, String(result.rawText || '').slice(0, 400));
    const url = resolveWizcloudFileUrl(session.server, result.payload);
    if (url) return { url, missing: false };
    return {
      url: null,
      missing: restoreDocFailedBecauseMissing(result.payload, result.rawText),
    };
  } catch (error) {
    console.warn('[WizCloud] restoreDoc', error?.message || error);
    return { url: null, missing: false };
  }
}

async function issueWizcloudDocument(session, stockId) {
  const numericStock = Number(stockId);
  const result = await wizcloudJsonPost(session, '/invApi/issueDocument', { stockID: numericStock }, 12000);
  console.info('[WizCloud] issueDocument', result.status, String(result.rawText || '').slice(0, 400));
  const url = resolveWizcloudFileUrl(session.server, result.payload);
  return { ok: result.ok || Boolean(url), url };
}

async function ensureWizcloudDocumentFileUrl(stockId, documentId) {
  if (stockId == null || String(stockId).trim() === '') return null;
  const session = await getWizcloudSessionToken();
  let restored = await restoreWizcloudDocumentUrl(session, stockId, documentId);
  if (restored.url) return restored.url;
  try {
    const issued = await issueWizcloudDocument(session, stockId);
    if (issued.url) return issued.url;
  } catch (error) {
    console.warn('[WizCloud] issueDocument', error?.message || error);
  }
  restored = await restoreWizcloudDocumentUrl(session, stockId, documentId);
  return restored.url;
}

async function resolveWizcloudDocumentUrlForPayment(secureToken) {
  const token = String(secureToken || '').trim();
  if (!token) return { success: false, error: 'missing_payment' };

  const { data: payment, error } = await supabase
    .from('payment_links')
    .select(
      'id, payment_plan_id, wizcloud_invoice_link, wizcloud_invoice_number, wizcloud_invoice_status, wizcloud_stock_id',
    )
    .eq('secure_token', token)
    .maybeSingle();
  if (error) return { success: false, error: error.message };
  if (!payment) return { success: false, error: 'payment_not_found' };

  const existing = extractWizcloudHttpUrl(payment.wizcloud_invoice_link);
  if (existing) {
    return { success: true, url: existing, invoiceNumber: payment.wizcloud_invoice_number || null };
  }

  let documentId = 2;
  if (payment.payment_plan_id != null) {
    const { data: plan } = await supabase
      .from('payment_plans')
      .select('wizcloud_document_id')
      .eq('id', payment.payment_plan_id)
      .maybeSingle();
    documentId = Number(plan?.wizcloud_document_id) || 2;
  }

  const url = await ensureWizcloudDocumentFileUrl(payment.wizcloud_stock_id, documentId);
  if (!url) {
    return {
      success: false,
      error: 'document_url_unavailable',
      invoiceNumber: payment.wizcloud_invoice_number || null,
    };
  }

  await persistWizcloudResult(payment.id, { wizcloud_invoice_link: url });
  return { success: true, url, invoiceNumber: payment.wizcloud_invoice_number || null };
}

async function sendWizcloudDocumentForPayment(secureToken, res) {
  const { data: payment } = await supabase
    .from('payment_links')
    .select('status, payper_invoice_link')
    .eq('secure_token', String(secureToken || '').trim())
    .maybeSingle();
  if (!payment || payment.status !== 'paid') {
    return { success: false, error: 'payment_not_found' };
  }
  const payper = extractWizcloudHttpUrl(payment.payper_invoice_link);
  if (payper) {
    res.redirect(302, payper);
    return { success: true, url: payper };
  }
  const result = await resolveWizcloudDocumentUrlForPayment(secureToken);
  if (!result.success || !result.url) return result;
  try {
    const fileRes = await fetch(result.url, {
      redirect: 'follow',
      signal: AbortSignal.timeout(15000),
    });
    const contentType = fileRes.headers.get('content-type') || '';
    if (fileRes.ok && !contentType.includes('json') && !contentType.includes('text/html')) {
      res.setHeader('Content-Type', contentType || 'application/pdf');
      res.setHeader('Content-Disposition', 'inline; filename="tax-receipt.pdf"');
      res.send(Buffer.from(await fileRes.arrayBuffer()));
      return { success: true, url: result.url };
    }
  } catch (error) {
    console.warn('[WizCloud] document fetch', error?.message || error);
  }
  res.redirect(302, result.url);
  return { success: true, url: result.url };
}

async function claimWizcloudInvoiceSlot(paymentLinkId, { forceRetry } = {}) {
  const { data: current, error } = await supabase
    .from('payment_links')
    .select('wizcloud_invoice_status, wizcloud_invoice_number, wizcloud_stock_id, wizcloud_invoice_link')
    .eq('id', paymentLinkId)
    .maybeSingle();
  if (error) {
    console.warn('[WizCloud] claim read', error.message || error);
    return { claimed: false, reason: 'claim_error' };
  }
  if (!current) return { claimed: false, reason: 'missing_payment' };

  const duplicate = duplicateWizcloudInvoiceReason({ id: paymentLinkId, status: 'paid', ...current }, { forceRetry });
  if (duplicate) {
    return {
      claimed: false,
      reason: duplicate,
      invoiceLink: current.wizcloud_invoice_link || null,
      invoiceNumber: current.wizcloud_invoice_number || null,
    };
  }

  let query = supabase
    .from('payment_links')
    .update({ wizcloud_invoice_status: 'pending' })
    .eq('id', paymentLinkId);
  if (forceRetry) {
    query = query.in('wizcloud_invoice_status', ['failed', 'skipped', 'pending']);
  } else if (current.wizcloud_invoice_status == null) {
    query = query.is('wizcloud_invoice_status', null);
  } else if (current.wizcloud_invoice_status === '') {
    query = query.eq('wizcloud_invoice_status', '');
  } else {
    return { claimed: false, reason: 'in_progress' };
  }

  const { data: claimed, error: claimError } = await query.select('id').maybeSingle();
  if (claimError) {
    console.warn('[WizCloud] claim pending', claimError.message || claimError);
    return { claimed: false, reason: 'claim_error' };
  }
  if (!claimed) return { claimed: false, reason: 'in_progress' };
  return { claimed: true };
}

/**
 * @returns {Promise<{skipped?: boolean, success?: boolean, failed?: boolean, reason?: string, invoiceLink?: string|null, invoiceNumber?: string|null}>}
 */
async function createWizcloudInvoiceForPayment(paymentLink, options = {}) {
  const key = String(paymentLink?.id || '');
  if (key && inflightCreates.has(key)) {
    return inflightCreates.get(key);
  }
  const promise = createWizcloudInvoiceForPaymentOnce(paymentLink, options).finally(() => {
    if (inflightCreates.get(key) === promise) inflightCreates.delete(key);
  });
  if (key) inflightCreates.set(key, promise);
  return promise;
}

async function createWizcloudInvoiceForPaymentOnce(paymentLink, options = {}) {
  const skipped = (reason, extra = {}) => ({
    skipped: true,
    success: reason === 'already_created',
    reason,
    invoiceLink: extra.invoiceLink || paymentLink?.wizcloud_invoice_link || null,
    invoiceNumber: extra.invoiceNumber || paymentLink?.wizcloud_invoice_number || null,
  });

  try {
    const duplicate = duplicateWizcloudInvoiceReason(paymentLink, options);
    if (duplicate) {
      if (duplicate === 'already_created' || duplicate === 'in_progress') {
        console.info('[WizCloud] skip duplicate create', { paymentLinkId: paymentLink?.id, reason: duplicate });
      }
      return skipped(duplicate);
    }

    const claimed = await claimWizcloudInvoiceSlot(paymentLink.id, options);
    if (!claimed.claimed) {
      console.info('[WizCloud] skip duplicate create', { paymentLinkId: paymentLink.id, reason: claimed.reason });
      return skipped(claimed.reason, claimed);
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
    const language = await resolveInvoiceDocumentLanguage(paymentLink);
    const [name, email, phone, accountResult, documentId] = await Promise.all([
      resolveClientName(paymentLink),
      resolveRecipientEmail(paymentLink),
      resolveRecipientPhone(paymentLink),
      resolveLeadWizcloudAccountKeyOrCreate(paymentLink),
      resolveDocumentId(paymentLink, config),
    ]);
    const description = resolvePaymentDescription(paymentLink, language);
    const englishDescription = resolvePaymentDescription(paymentLink, 'en');
    const accountKey = accountResult?.accountKey;
    if (!accountKey) {
      const reason = accountResult?.reason || 'missing_wizcloud_account';
      console.warn('[WizCloud] Skipping invoice — no customer account', {
        paymentLinkId: paymentLink.id,
        reason,
        error: accountResult?.error || null,
      });
      if (paymentLink.wizcloud_invoice_status !== 'success') {
        await persistWizcloudResult(paymentLink.id, { wizcloud_invoice_status: 'skipped' });
      }
      return skipped(reason);
    }

    const paidTotal = roundMoney(chargeAmountFromPayment(paymentLink));
    if (!(paidTotal > 0)) return skipped('missing_amount');
    const amounts = resolveReceiptAmounts(paymentLink, paidTotal);

    const last4 = extractCardLastFour(callbackData, verifyPayload);
    const incomeAccountKey = await resolvePlanIncomeAccountKey(paymentLink);
    const body = buildCreateInvReceiptBody({
      config: { ...config, documentId, issueStock: true },
      accountKey,
      incomeAccountKey,
      name,
      email,
      phone,
      description,
      paidTotal: amounts.paidTotal,
      lineAmount: amounts.lineAmount,
      cancelVat: amounts.cancelVat,
      last4,
      language,
      englishDescription,
    });
    console.info('[WizCloud] createInvReceipt', {
      paymentLinkId: paymentLink.id,
      paymentPlanId: paymentLink.payment_plan_id,
      documentId,
      customerAccountKey: accountKey,
      incomeAccountKey,
      language,
      printStyle: body.data.main_info.PrintStyle || null,
      itemName: body.data.moves[0].ItemName,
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

    let docUrl = parsed.docUrl;
    if (!docUrl && parsed.stockId) {
      try {
        docUrl = await ensureWizcloudDocumentFileUrl(parsed.stockId, documentId);
      } catch (error) {
        console.warn('[WizCloud] document URL after create', error?.message || error);
      }
    }

    await persistWizcloudResult(paymentLink.id, {
      wizcloud_invoice_status: 'success',
      wizcloud_invoice_number: parsed.docNumber,
      wizcloud_invoice_link: docUrl,
      wizcloud_stock_id: parsed.stockId,
    });

    return {
      success: true,
      invoiceLink: docUrl,
      invoiceNumber: parsed.docNumber,
      stockId: parsed.stockId,
    };
  } catch (error) {
    console.error('[WizCloud] invoice error', error?.message || error);
    if (paymentLink?.id) {
      await persistWizcloudResult(paymentLink.id, { wizcloud_invoice_status: 'failed' }).catch(() => {});
    }
    clearWizcloudSession();
    return { failed: true, success: false, reason: 'wizcloud_error', invoiceLink: null, invoiceNumber: null };
  }
}

function clearWizcloudSession() {
  cachedSessions.clear();
}

async function getWizcloudSessionToken(options = {}) {
  const config = { ...wizcloudConfig(), ...options };
  if (options?.dbName) config.dbName = String(options.dbName).trim();
  if (!config.server || !config.privateKey || !config.dbName) {
    const error = new Error('missing_credentials');
    error.code = 'missing_credentials';
    throw error;
  }
  return {
    token: await getSessionToken(config),
    server: config.server,
    dbName: config.dbName,
  };
}

async function listWizcloudCompanies() {
  const session = await getWizcloudSessionToken();
  const response = await fetch(`https://${session.server}/CompanyListToTokenApi/TokenCompanies`, {
    method: 'POST',
    headers: {
      Authorization: session.token,
      'Content-Type': 'application/json',
    },
    body: '{}',
  });
  const rawText = await response.text();
  let payload = null;
  try {
    payload = rawText ? JSON.parse(rawText) : null;
  } catch {
    payload = null;
  }
  const rows = payload?.status?.repdata;
  return Array.isArray(rows) ? rows : [];
}

module.exports = {
  createWizcloudInvoiceForPayment,
  isAutomatedInvoiceEnabled,
  isWizcloudReadyToCall,
  getWizcloudSessionToken,
  listWizcloudCompanies,
  clearWizcloudSession,
  resolveWizcloudDocumentUrlForPayment,
  sendWizcloudDocumentForPayment,
};
