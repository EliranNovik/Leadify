/**
 * Pelecard Gateway 2.0 — IFrame/Redirect init + transaction validation.
 * Credentials only via environment variables (never expose to frontend).
 */

const PELECARD_INIT_PATH = 'PaymentGW/init';
const PELECARD_GET_TRANSACTION_PATH = 'PaymentGW/GetTransaction';
const PELECARD_CHECK_GOOD_PARAM_X_PATH = 'services/CheckGoodParamX';
const { resolvePelecardChargeAmount } = require('./paymentChargeAmountService');
const { isSuccessfulOpenFinanceStatus } = require('../lib/pelecardCallback');
const {
  getPelecardConfig,
  assertCredentials: assertProfileCredentials,
  normalizeProfile,
} = require('../lib/pelecardProfiles');
const {
  resolvePelecardParamX,
  ensureLeadNumberForParamX,
  resolveLeadNumberForParamX,
  PELECARD_PARAM_X_MAX,
} = require('../lib/pelecardParamX');
const supabase = require('../config/supabase');

function getConfig(profile = 'production') {
  return getPelecardConfig(normalizeProfile(profile));
}

function assertCredentials(config) {
  assertProfileCredentials(config);
}

function isLocalUrl(url) {
  return /localhost|127\.0\.0\.1|::1|(?:^|[/.])local(?:[:/]|$)/i.test(url || '');
}

/** Pelecard fetches CssURL/LogoURL from their servers — localhost and HTTP never work. */
function parsePublicHttpsUrl(raw, label) {
  const parsed = parseHttpsUrl(raw, label);
  if (!parsed) return null;
  if (isLocalUrl(parsed)) {
    console.warn(
      `[Pelecard] ${label} points at localhost; Pelecard cannot fetch it. Ignoring.`,
    );
    return null;
  }
  return parsed;
}

function appendCssVersion(url, version) {
  if (!url) return url;
  const sep = url.includes('?') ? '&' : '?';
  return `${url}${sep}v=${encodeURIComponent(version)}`;
}

const PELECARD_BUILTIN_VARIANTS = {
  en: [1, 4],
  he: [1, 2, 3, 4],
};

function normalizeCheckoutLanguage(raw) {
  const lang = (raw || 'en').trim().toLowerCase();
  if (lang.startsWith('he') || lang === 'iw') return 'he';
  return 'en';
}

function parsePelecardCssVariant(raw) {
  const trimmed = (raw || '').trim();
  if (!trimmed) return null;
  const n = Number(trimmed);
  if (!Number.isInteger(n) || n < 1 || n > 4) {
    console.warn(`[Pelecard] PELECARD_CSS_VARIANT must be 1–4, got: ${JSON.stringify(raw)}`);
    return null;
  }
  return n;
}

/** Pelecard-hosted themes from the merchant portal “Select CSS” list — these work without external whitelist. */
function buildBuiltinPelecardCssUrl(baseUrl, language, variant) {
  const lang = normalizeCheckoutLanguage(language);
  const allowed = PELECARD_BUILTIN_VARIANTS[lang] || PELECARD_BUILTIN_VARIANTS.en;
  const v = allowed.includes(variant) ? variant : allowed[allowed.length - 1];
  if (v !== variant) {
    console.warn(
      `[Pelecard] variant-${lang}-${variant}.css is not available; using variant-${lang}-${v}.css`,
    );
  }
  const root = (baseUrl || 'https://gateway20.pelecard.biz').replace(/\/$/, '');
  return `${root}/Content/Css/variant-${lang}-${v}.css`;
}

function isExternalCustomCssUrl(cssUrl) {
  try {
    return !new URL(cssUrl).hostname.toLowerCase().includes('pelecard.biz');
  } catch {
    return true;
  }
}

/** rainmakerqueen.org does not serve /public static files; Render URL does. */
function cssBaseFromAppPublicUrl(appPublicUrl) {
  const base = (appPublicUrl || '').replace(/\/$/, '');
  if (!base) return base;
  try {
    const host = new URL(base).hostname.toLowerCase();
    if (host === 'rainmakerqueen.org' || host === 'www.rainmakerqueen.org') {
      return 'https://rainmakerqueen.onrender.com';
    }
  } catch {
    /* ignore */
  }
  return base;
}

function parseHttpsUrl(raw, label) {
  const trimmed = (raw || '').trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') {
      console.warn(`[Pelecard] ${label} must be HTTPS, got: ${trimmed}`);
      return null;
    }
    return parsed.toString().replace(/\/$/, '');
  } catch {
    console.warn(`[Pelecard] Invalid ${label}: ${JSON.stringify(raw)}`);
    return null;
  }
}

function isUnusableCheckoutCssHost(url) {
  if (!url || isLocalUrl(url)) return true;
  try {
    const host = new URL(url).hostname.toLowerCase();
    // Custom domain serves the CRM SPA; Pelecard ignores this CssURL and keeps variant-en-1.
    return host === 'rainmakerqueen.org' || host === 'www.rainmakerqueen.org';
  } catch {
    return true;
  }
}

function withCheckoutCssFile(url, cssVersion) {
  if (!url) return null;
  const trimmed = String(url).trim().replace(/\/$/, '');
  if (!trimmed) return null;
  const cssPath = /\.css(\?|$)/i.test(trimmed) ? trimmed : `${trimmed}/pelecard-checkout.css`;
  if (isUnusableCheckoutCssHost(cssPath)) {
    console.warn(`[Pelecard] CssURL host cannot be used for hosted checkout: ${cssPath}`);
    return null;
  }
  const publicUrl = parsePublicHttpsUrl(cssPath, 'Pelecard CssURL');
  return publicUrl ? appendCssVersion(publicUrl, cssVersion) : null;
}

/**
 * Stylesheet Pelecard will actually apply on the hosted iframe.
 *
 * This terminal ignores external CssURL (rainmakerqueen.org / Render) and then
 * falls back to default variant-en-1 (grey "Payment By Credit Card").
 * Built-in gateway CSS on pelecard.biz is the only URL they load.
 * Set PELECARD_USE_CUSTOM_CHECKOUT_CSS=true only if Pelecard has whitelisted that host.
 */
function resolvePelecardCssUrl(config) {
  const language = normalizeCheckoutLanguage(process.env.PELECARD_CHECKOUT_LANGUAGE);
  const cssVariant = parsePelecardCssVariant(process.env.PELECARD_CSS_VARIANT);
  const cssVersion = (process.env.PELECARD_CSS_VERSION || '11').trim();
  const wantCustom = process.env.PELECARD_USE_CUSTOM_CHECKOUT_CSS === 'true';

  if (wantCustom) {
    const explicit = withCheckoutCssFile(process.env.PELECARD_CSS_URL, cssVersion);
    if (explicit) return explicit;

    const backendCss = withCheckoutCssFile(
      `${String(config.backendPublicUrl || '').replace(/\/$/, '')}/pelecard-checkout.css`,
      cssVersion,
    );
    if (backendCss) return backendCss;

    const appCss = withCheckoutCssFile(
      `${cssBaseFromAppPublicUrl(config.appPublicUrl)}/pelecard-checkout.css`,
      cssVersion,
    );
    if (appCss) return appCss;
  }

  return buildBuiltinPelecardCssUrl(config.baseUrl, language, cssVariant ?? 4);
}

function paymentPageUsesRequestedCss(html, cssUrl) {
  if (!html || !cssUrl) return false;
  try {
    const parsed = new URL(cssUrl);
    const fileName = parsed.pathname.split('/').pop();
    if (fileName && html.includes(fileName)) return true;
    return html.includes(parsed.pathname);
  } catch {
    return html.includes('pelecard-checkout.css') || /variant-(en|he)-\d+\.css/i.test(html);
  }
}

async function verifyCssAppliedOnPaymentPage(paymentUrl, cssUrl) {
  if (!paymentUrl || !cssUrl) return false;
  try {
    const html = await fetch(paymentUrl, {
      headers: { Accept: 'text/html,application/xhtml+xml' },
    }).then((r) => r.text());
    return paymentPageUsesRequestedCss(html, cssUrl);
  } catch (err) {
    console.warn('[Pelecard] Could not verify CssURL on payment page:', err.message);
    return false;
  }
}

function analyzeCheckoutHtmlForWallets(html) {
  if (!html || typeof html !== 'string') {
    return {
      applePayMentioned: false,
      googlePayMentioned: false,
      walletScriptUrls: [],
      pelecardPaymentScripts: [],
      pelecardWalletsLikelyEnabled: false,
    };
  }
  const walletScriptUrls = [];
  const pelecardPaymentScripts = [];
  for (const match of html.matchAll(/src=["']([^"']+)["']/gi)) {
    const src = match[1] || '';
    const lower = src.toLowerCase();
    if (/apple|google|wallet|gpay/.test(lower)) walletScriptUrls.push(src);
    if (/payment\/.*\.js/i.test(src)) pelecardPaymentScripts.push(src);
  }
  const applePayMentioned =
    /applepaysession|id=["'][^"']*apple[^"']*pay|class=["'][^"']*apple-pay-button/i.test(html);
  const googlePayMentioned =
    /google[\s-]?pay-button|gpay-button|googlepay/i.test(html);
  const hasWalletScripts = walletScriptUrls.length > 0;
  return {
    applePayMentioned,
    googlePayMentioned,
    walletScriptUrls,
    pelecardPaymentScripts,
    pelecardWalletsLikelyEnabled:
      hasWalletScripts || applePayMentioned || googlePayMentioned,
  };
}

function getCheckoutCssDebugInfo(profile = 'production') {
  const config = getConfig(profile);
  const cssUrl = resolvePelecardCssUrl(config);
  const language = normalizeCheckoutLanguage(process.env.PELECARD_CHECKOUT_LANGUAGE);
  const cssVariant = parsePelecardCssVariant(process.env.PELECARD_CSS_VARIANT);
  const builtin = !isExternalCustomCssUrl(cssUrl);
  return {
    cssUrl,
    cssMode: builtin ? 'pelecard-builtin' : 'external-custom',
    cssVariant: cssVariant ?? (builtin ? 4 : null),
    checkoutLanguage: language,
    availableBuiltinVariants: PELECARD_BUILTIN_VARIANTS,
    sandboxMode: config.sandboxMode,
    profile: config.profile,
    appPublicUrl: config.appPublicUrl,
    backendPublicUrl: config.backendPublicUrl,
    explicitCssUrl: (process.env.PELECARD_CSS_URL || '').trim() || null,
    cssUrlIsLocalhost: isLocalUrl(process.env.PELECARD_CSS_URL || ''),
    cssVersion: (process.env.PELECARD_CSS_VERSION || '11').trim(),
    terminal: config.terminal || null,
    cssUrlSupportNote: builtin
      ? 'Using Pelecard gateway CSS (variant-en-4 unless PELECARD_CSS_VARIANT is set). External CssURL is ignored on this terminal and falls back to default variant-en-1.'
      : 'External CssURL requires Pelecard to whitelist your domain. This terminal currently ignores it.',
    note: 'Create a new payment session after CSS changes. CssURL is baked into the iframe at init time.',
  };
}

async function probeTerminalCssUrlSupport(profile = 'production') {
  const config = getConfig(profile);
  assertCredentials(config);
  const cssUrl = resolvePelecardCssUrl(config);
  const payload = {
    terminal: config.terminal,
    user: config.user,
    password: config.password,
    Total: '100',
    Currency: '1',
    ...buildEcommerceInitFields(),
    ParamX: `css_probe_${Date.now()}`,
    GoodURL: `${config.appPublicUrl}/payment/success`,
    ErrorURL: `${config.appPublicUrl}/payment/failed`,
    CancelURL: `${config.appPublicUrl}/payment/cancelled`,
    Language: process.env.PELECARD_CHECKOUT_LANGUAGE || 'en',
    CssURL: cssUrl,
  };
  Object.assign(payload, buildInstallmentOptions());
  if (config.sandboxMode) payload.QAResultStatus = '000';

  const { ok, data } = await pelecardPost(PELECARD_INIT_PATH, payload, config);
  const paymentUrl = extractPaymentUrl(data);
  if (!ok || !paymentUrl || !pelecardErrorOk(data)) {
    return { cssUrl, cssApplied: false, probeError: 'Could not create probe session' };
  }
  const cssApplied = await verifyCssAppliedOnPaymentPage(paymentUrl, cssUrl);
  let variantStylesheet = null;
  let walletProbe = null;
  try {
    const html = await fetch(paymentUrl).then((r) => r.text());
    const match = html.match(/href=["']([^"']*variant-[^"']+\.css[^"']*)["']/i);
    variantStylesheet = match?.[1] || null;
    const walletSignals = analyzeCheckoutHtmlForWallets(html);
    walletProbe = {
      probePaymentUrlHost: (() => {
        try {
          return new URL(paymentUrl).hostname;
        } catch {
          return null;
        }
      })(),
      ...walletSignals,
      interpretation: walletSignals.pelecardWalletsLikelyEnabled
        ? 'Pelecard checkout HTML references wallet UI — terminal may have wallets enabled; test on Safari with a card in Wallet.'
        : 'Pelecard checkout HTML has no Apple/Google Pay markup — wallets are likely NOT enabled on this terminal (contact Pelecard).',
    };
  } catch {
    /* ignore */
  }
  return { cssUrl, cssApplied, variantStylesheet, walletProbe };
}

/** Internet iframe charge — J4 regular debit (not J5 auth, not telephone/MOTO). */
const PELECARD_ECOMMERCE_ACTION_TYPE = 'J4';

function resolveShopNo() {
  const raw = (process.env.PELECARD_SHOP_NO || '001').trim();
  return raw || '001';
}

function buildInstallmentOptions() {
  // Single payment only unless explicitly enabled. Leaving MaxPayments>1 shows a
  // "number of payments" field that often defaults to 0 and breaks the charge.
  const allowInstallments =
    String(process.env.PELECARD_ALLOW_INSTALLMENTS || '')
      .trim()
      .toLowerCase() === 'true';

  if (!allowInstallments) {
    // Omit MinPayments / MaxPayments / FirstPayment entirely — matches pre-installment
    // init and hides the tashlumim UI so the payer can only complete one installment.
    return {};
  }

  const minRaw = (process.env.PELECARD_MIN_PAYMENTS || '1').trim();
  const maxRaw = (process.env.PELECARD_MAX_PAYMENTS || '1').trim();
  const min = Math.max(1, Number(minRaw) || 1);
  const max = Math.max(min, Number(maxRaw) || min);

  if (max <= 1) return {};

  return {
    MinPayments: String(min),
    MaxPayments: String(max),
    // Pelecard: 'auto' splits total evenly; prevents 0-payment NaN in installment breakdown.
    FirstPayment: (process.env.PELECARD_FIRST_PAYMENT || 'auto').trim() || 'auto',
  };
}

function resolveCustomerIdField() {
  // hide = omit ID/passport from hosted checkout (default).
  // must/show/optional remain available via PELECARD_CUSTOMER_ID_FIELD if a terminal requires TZ.
  const raw = (process.env.PELECARD_CUSTOMER_ID_FIELD || 'hide').trim().toLowerCase();
  if (raw === 'hide' || raw === 'must' || raw === 'show' || raw === 'optional') return raw;
  console.warn(`[Pelecard] Invalid PELECARD_CUSTOMER_ID_FIELD="${raw}", using hide`);
  return 'hide';
}

/** Init fields that classify the session as internet iframe checkout (J4), not telephone/MOTO. */
function buildEcommerceInitFields() {
  return {
    ActionType: PELECARD_ECOMMERCE_ACTION_TYPE,
    ShopNo: resolveShopNo(),
    // Never set AuthNum — that enables telephone/manual authorization-number flows.
    CustomerIdField: resolveCustomerIdField(),
    Cvv2Field: 'must',
    EmailField: 'hide',
    TelField: 'hide',
  };
}

function buildCheckoutDisplayOptions(config, payment) {
  const cssUrl = resolvePelecardCssUrl(config);
  console.info('[Pelecard] Checkout CssURL:', cssUrl);
  const logoUrl = parsePublicHttpsUrl(process.env.PELECARD_LOGO_URL, 'PELECARD_LOGO_URL');

  const topText = (process.env.PELECARD_TOP_TEXT || '').trim().slice(0, 200);

  const options = {
    CssURL: cssUrl,
    HiddenPelecardLogo: 'True',
    BottomText: (
      process.env.PELECARD_BOTTOM_TEXT ||
      '256-bit encrypted payment · Powered by Pelecard'
    ).slice(0, 200),
    UseBuildInFeedbackPage: 'False',
    // Must be False for embedded iframe — True makes Pelecard set Target=_top, which browsers block cross-origin
    FeedbackOnTop: 'False',
    Target: '_self',
    Language: process.env.PELECARD_CHECKOUT_LANGUAGE || 'en',
    ShowSubmitButton: 'True',
    ...buildEcommerceInitFields(),
    ...buildInstallmentOptions(),
  };

  if (topText) {
    options.TopText = topText;
  }

  if (logoUrl) {
    options.LogoURL = logoUrl;
  }

  const clientName =
    payment.description?.split(' - ')[1]?.split(' (#')[0]?.trim() || '';
  if (clientName) {
    options.CardHolderName = clientName.slice(0, 80);
  }

  return options;
}

function totalToAgorot(totalAmount) {
  const n = Number(totalAmount);
  if (!Number.isFinite(n) || n <= 0) {
    const err = new Error('Invalid payment amount');
    err.code = 'INVALID_AMOUNT';
    throw err;
  }
  return Math.round(n * 100);
}

function extractPaymentUrl(pelecardData) {
  if (!pelecardData || typeof pelecardData !== 'object') return null;
  return (
    pelecardData.URL ||
    pelecardData.Url ||
    pelecardData.IframeUrl ||
    pelecardData.RedirectUrl ||
    null
  );
}

function pelecardErrorOk(pelecardData) {
  const err = pelecardData?.Error;
  if (!err) return true;
  const code = err.ErrCode ?? err.Code ?? err.code;
  return code === 0 || code === '0';
}

async function pelecardPost(path, body, configOverride) {
  const config = configOverride || getConfig();
  const url = `${config.baseUrl}/${path.replace(/^\//, '')}`;
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const text = await response.text();
  let data;
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    data = { raw: text };
  }
  return { ok: response.ok, status: response.status, data };
}

/**
 * @param {object} payment - payment_links row
 * @param {string} secureToken - ParamX reference
 * @param {'production'|'sandbox'} [profile='production']
 */
async function createPaymentSession(payment, secureToken, profile = 'production') {
  const config = getConfig(profile);
  assertCredentials(config);

  const paymentWithLead = await ensureLeadNumberForParamX(payment, supabase);
  const charge = await resolvePelecardChargeAmount(paymentWithLead);
  const totalAgorot = totalToAgorot(charge.chargeTotalNis);
  // Pelecard truncates ParamX (~19 chars). Never send the full secure_token.
  const paymentRef = resolvePelecardParamX(paymentWithLead, secureToken);

  const returnBase = `${config.backendPublicUrl}/api/payments/pelecard/return`;
  const payload = {
    terminal: config.terminal,
    user: config.user,
    password: config.password,
    Total: String(totalAgorot),
    Currency: '1',
    ...buildEcommerceInitFields(),
    ParamX: paymentRef,
    GoodURL: `${returnBase}/success`,
    ErrorURL: `${returnBase}/error`,
    CancelURL: `${returnBase}/cancel`,
    ServerSideGoodFeedbackURL: `${returnBase}/success`,
    ServerSideErrorFeedbackURL: `${returnBase}/error`,
    CreateToken: 'False',
    Language: 'en',
    FreeTotal: 'False',
    Details: buildPelecardDetails(paymentWithLead, charge),
  };

  if (config.sandboxMode) {
    payload.QAResultStatus = '000';
  }

  Object.assign(payload, buildCheckoutDisplayOptions(config, paymentWithLead));

  console.info('[Pelecard] Checkout init (internet e-commerce)', {
    profile: config.profile,
    terminal: config.terminal,
    ParamX: paymentRef,
    paymentPlanId: paymentWithLead?.payment_plan_id ?? null,
    planContactId: paymentWithLead?.plan_contact_id ?? null,
    leadNumber: resolveLeadNumberForParamX(paymentWithLead),
    isLegacyLead: Boolean(
      paymentWithLead?.legacy_id != null || paymentWithLead?.is_legacy_payment_plan === true,
    ),
    ActionType: payload.ActionType,
    ShopNo: payload.ShopNo,
    CustomerIdField: payload.CustomerIdField,
    Cvv2Field: payload.Cvv2Field,
    TelField: payload.TelField,
    Currency: payload.Currency,
    installments: payload.MaxPayments
      ? { MinPayments: payload.MinPayments, MaxPayments: payload.MaxPayments }
      : 'single (number-of-payments field omitted)',
    FeedbackOnTop: payload.FeedbackOnTop,
    Target: payload.Target,
  });

  const { ok, data } = await pelecardPost(PELECARD_INIT_PATH, payload, config);

  if (!ok || !pelecardErrorOk(data)) {
    const { extractPelecardErrCode } = require('../lib/pelecardStatusCodes');
    const err = new Error('Pelecard session creation failed');
    err.code = 'PELECARD_INIT_FAILED';
    err.pelecardResponse = data;
    err.pelecardErrCode = extractPelecardErrCode(data);
    throw err;
  }

  const paymentUrl = extractPaymentUrl(data);
  if (!paymentUrl) {
    const err = new Error('Pelecard did not return a payment URL');
    err.code = 'PELECARD_NO_URL';
    err.pelecardResponse = data;
    throw err;
  }

  const cssUrl = resolvePelecardCssUrl(config);
  // Do not GET paymentUrl here. Some terminals treat the first load as consuming
  // the hosted page (error 10003 "Request has expired") before the customer iframe opens.

  return {
    paymentUrl,
    cssUrl,
    cssApplied: null,
    confirmationKey: data.ConfirmationKey || data.confirmationKey || null,
    paramX: paymentRef,
    rawResponse: data,
    charge,
    profile: config.profile,
  };
}

function buildPelecardDetails(payment, charge) {
  const lead = resolveLeadNumberForParamX(payment);
  const contactId = payment?.plan_contact_id != null ? String(payment.plan_contact_id) : null;
  const refParts = [];
  if (lead) refParts.push(`Lead ${lead}`);
  if (contactId) refParts.push(`Contact ${contactId}`);
  const ref = refParts.length ? refParts.join(' · ') : null;

  const base = (payment.description || ref || 'CRM Payment').slice(0, 200);
  const withRef =
    ref && !String(payment.description || '').includes(String(lead || ''))
      ? `${base} (${ref})`
      : base;
  if (!charge?.converted) return withRef.slice(0, 250);
  const note = ` (${charge.originalCurrency} ${charge.originalTotal} @ BOI ${charge.rateToIls})`;
  return `${withRef}${note}`.slice(0, 250);
}

function normalizeTransactionResult(raw) {
  if (!raw || typeof raw !== 'object') return { result: {}, outerStatusCode: '' };
  const outerStatusCode = String(raw.StatusCode || raw.statusCode || '').trim();
  let result = raw.ResultData ?? raw.resultData ?? raw;
  if (Array.isArray(result)) {
    result = result[0] && typeof result[0] === 'object' ? result[0] : {};
  }
  if (!result || typeof result !== 'object') result = {};
  return { result, outerStatusCode };
}

async function getTransaction(transactionId, profile = 'production') {
  const config = getConfig(profile);
  assertCredentials(config);

  const { ok, data } = await pelecardPost(
    PELECARD_GET_TRANSACTION_PATH,
    {
      terminal: config.terminal,
      user: config.user,
      password: config.password,
      TransactionId: transactionId,
    },
    config,
  );

  if (!ok) {
    const err = new Error('Pelecard transaction lookup failed');
    err.code = 'PELECARD_VALIDATE_FAILED';
    err.pelecardResponse = data;
    throw err;
  }

  const { result, outerStatusCode } = normalizeTransactionResult(data);
  return { raw: data, result, outerStatusCode };
}

/**
 * Lookup latest successful (or any) transaction by ParamX — last ~7 days.
 * Used when callbacks arrive without a transaction id.
 */
async function checkGoodParamX(paramX, profile = 'production', { shvaSuccessOnly = true } = {}) {
  const config = getConfig(profile);
  assertCredentials(config);
  const value = String(paramX || '').trim();
  if (!value) return { found: false, result: null, raw: null };

  const { ok, data } = await pelecardPost(
    PELECARD_CHECK_GOOD_PARAM_X_PATH,
    {
      terminalNumber: config.terminal,
      user: config.user,
      password: config.password,
      shopNumber: resolveShopNo(),
      paramX: value.slice(0, PELECARD_PARAM_X_MAX),
      shvaSuccessOnly: shvaSuccessOnly ? 'true' : 'false',
    },
    config,
  );

  if (!ok) {
    console.warn('[Pelecard] CheckGoodParamX HTTP failure', { paramX: value, status: data });
    return { found: false, result: null, raw: data };
  }

  const { result, outerStatusCode } = normalizeTransactionResult(data);
  const txId =
    result?.PelecardTransactionId ||
    result?.pelecardTransactionId ||
    result?.TransactionId ||
    result?.TransactionPelecardId ||
    null;
  const approved = isSuccessfulStatus(
    result?.StatusCode || result?.statusCode || outerStatusCode,
    result,
  );

  return {
    found: Boolean(txId) || approved || outerStatusCode === '000',
    approved,
    transactionId: txId ? String(txId) : null,
    result,
    raw: data,
    outerStatusCode,
  };
}

/**
 * Code we store and judge. A Pelecard StatusCode wins over ShvaResult.
 * ShvaResult 000 must not hide a 598/301/303 sitting on the outer response.
 */
function resolveRecordedStatusCode(resultData, outerStatusCode, fallback) {
  const statusCode = String(resultData?.StatusCode || resultData?.statusCode || '').trim();
  const outer = String(outerStatusCode || '').trim();
  const shva = String(resultData?.ShvaResult || resultData?.shvaResult || '').trim();
  return statusCode || outer || shva || String(fallback || '').trim();
}

function isSuccessfulStatus(statusCode, resultData) {
  const code = String(statusCode ?? resultData?.StatusCode ?? resultData?.statusCode ?? '').trim();
  const shva = String(resultData?.ShvaResult ?? resultData?.shvaResult ?? '').trim();

  // 000 is the only card approval. A different StatusCode is a rejection even when ShvaResult is 000.
  if (code === '000') return true;
  if (code && code !== '665') return false;

  // Open Finance keeps 665 on the card field. The bank status is the approval.
  if (isSuccessfulOpenFinanceStatus(resultData) && (!code || code === '665')) return true;

  // Wallet rows often have ShvaResult and no StatusCode. Shva 000 is an approval only in that case.
  if (!code && shva === '000') return true;

  if (code) return false;

  if (resultData?.Status === 'Success' || resultData?.Result === 'Success') return true;

  // DebitApproveNumber alone is not enough (false positives historically).
  return false;
}

module.exports = {
  getConfig,
  assertCredentials,
  normalizeProfile,
  getCustomerIdFieldMode: resolveCustomerIdField,
  buildEcommerceInitFields,
  totalToAgorot,
  createPaymentSession,
  getTransaction,
  checkGoodParamX,
  isSuccessfulStatus,
  resolveRecordedStatusCode,
  extractPaymentUrl,
  resolvePelecardCssUrl,
  buildBuiltinPelecardCssUrl,
  getCheckoutCssDebugInfo,
  probeTerminalCssUrlSupport,
  verifyCssAppliedOnPaymentPage,
  pelecardPost,
  normalizeTransactionResult,
};
