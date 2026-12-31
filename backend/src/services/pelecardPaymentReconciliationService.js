/**
 * Pelecard payment persistence + reconciliation.
 * Ensures charges confirmed by Pelecard are eventually reflected in payment_links / payment_plans
 * even when callbacks, redirects, or partial DB failures occur.
 */
const supabase = require('../config/supabase');
const pelecardService = require('./pelecardService');
const { profileFromPayment } = require('../lib/pelecardProfiles');
const { rateFromPelecardRawResponse } = require('../lib/paymentLinkExchangeRate');
const { chargeAmountFromPayment } = require('./paymentChargeAmountService');
const { syncUnpaidPaymentLinkToPlan } = require('../lib/paymentLinkPlanSnapshot');
const { sendPaymentConfirmationEmail } = require('./paymentConfirmationEmailService');
const { extractPelecardCustomerId, extractTransactionClassification } = require('../lib/pelecardTransactionFields');
// Payper tax invoices are parked. WizCloud uses the same AUTOMATED_INVOICE switch.
const {
  createWizcloudInvoiceForPayment,
  isAutomatedInvoiceEnabled,
} = require('./wizcloudInvoiceService');
const {
  clipParamX,
  readStoredParamX,
  parseLeadContactParamX,
  parseLeadPlanInstallmentParamX,
} = require('../lib/pelecardParamX');
const { pelecardChargeBelongsToPayment } = require('../lib/pelecardChargeMatch');

const DB_RETRY_ATTEMPTS = Number(process.env.PELECARD_DB_RETRY_ATTEMPTS || '3');
const DB_RETRY_DELAY_MS = Number(process.env.PELECARD_DB_RETRY_DELAY_MS || '300');

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function logSupabaseError(context, error) {
  if (error) {
    console.error(`[Pelecard] ${context}:`, error.message || error);
  }
}

function isSessionExpiredCode(statusCode) {
  const code = String(statusCode || '').trim();
  return code === '301' || code === '302';
}

function extractPelecardMeta(data = {}) {
  const statusCode = String(
    data.PelecardStatusCode || data.StatusCode || data.statusCode || data.ShvaResult || '',
  ).trim();
  const statusDescription = String(
    data.StatusDescription ||
      data.statusDescription ||
      data.ErrorMessage ||
      data.errorMessage ||
      '',
  ).trim();
  const transactionId =
    data.PelecardTransactionId ||
    data.pelecardTransactionId ||
    data.TransactionId ||
    data.TransactionPelecardId ||
    data.UserKey ||
    data.userKey ||
    null;
  return { statusCode, statusDescription, transactionId };
}

function pelecardDescriptionFromRaw(raw) {
  if (!raw || typeof raw !== 'object') return null;
  return (
    raw.StatusDescription ||
    raw.statusDescription ||
    raw.callback?.StatusDescription ||
    raw.callback?.ErrorMessage ||
    null
  );
}

function getStoredTransactionId(payment) {
  if (!payment) return null;
  return (
    payment.pelecard_transaction_id ||
    payment.pelecard_raw_response?.callback?.PelecardTransactionId ||
    payment.pelecard_raw_response?.callback?.TransactionId ||
    null
  );
}

async function withDbRetry(label, fn) {
  let lastError = null;
  for (let attempt = 1; attempt <= DB_RETRY_ATTEMPTS; attempt += 1) {
    const result = await fn();
    if (result?.ok !== false) {
      return result;
    }
    lastError = result.error;
    if (attempt < DB_RETRY_ATTEMPTS) {
      console.warn(`[Pelecard] ${label} failed (attempt ${attempt}/${DB_RETRY_ATTEMPTS}), retrying…`);
      await sleep(DB_RETRY_DELAY_MS * attempt);
    }
  }
  logSupabaseError(`${label} failed after ${DB_RETRY_ATTEMPTS} attempts`, lastError);
  return { ok: false, error: lastError };
}

async function fetchPaymentByToken(secureToken) {
  const { data, error } = await supabase
    .from('payment_links')
    .select(`
      *,
      leads:client_id(lead_number, topic, name, email, phone)
    `)
    .eq('secure_token', secureToken)
    .maybeSingle();

  if (error) throw error;
  if (!data) return null;
  const enriched = await enrichPaymentRow(data);
  return syncUnpaidPaymentLinkToPlan(supabase, enriched);
}

/**
 * Resolve payment from Pelecard ParamX / paymentId (exact, stored ParamX,
 * installment-unique lead-n/l-planId, legacy shared lead-contact, or truncated token).
 *
 * Never guesses among sibling installments: if more than one unpaid link could match,
 * return null so the charge is not credited to the wrong payment_plans row.
 */
async function fetchPaymentByCallbackRef(ref) {
  const value = String(ref || '').trim();
  if (!value) return null;

  const exact = await fetchPaymentByToken(value);
  if (exact) return exact;

  const clipped = clipParamX(value);
  if (clipped && clipped !== value) {
    const exactClipped = await fetchPaymentByToken(clipped);
    if (exactClipped) return exactClipped;
  }

  // Stored ParamX on pelecard_raw_response (installment-unique or older shared codes)
  if (clipped) {
    const { data: byParamRows, error: byParamError } = await supabase
      .from('payment_links')
      .select('secure_token')
      .filter('pelecard_raw_response->>paramX', 'eq', clipped)
      .order('created_at', { ascending: false })
      .limit(2);
    if (byParamError) {
      logSupabaseError('fetchPaymentByCallbackRef paramX lookup failed', byParamError);
    } else if (byParamRows?.length === 1) {
      return fetchPaymentByToken(byParamRows[0].secure_token);
    } else if (byParamRows?.length > 1) {
      console.error('[Pelecard] Ambiguous paramX match — refusing to guess sibling installment', {
        paramX: clipped,
        count: byParamRows.length,
      });
      return null;
    }
  }

  // Installment-unique ParamX: {lead}-n{planId} / {lead}-l{planId}
  const installment = parseLeadPlanInstallmentParamX(clipped || value);
  if (installment) {
    let query = supabase
      .from('payment_links')
      .select('secure_token, status, created_at, is_legacy_payment_plan')
      .eq('payment_plan_id', installment.paymentPlanId)
      .order('created_at', { ascending: false })
      .limit(5);
    if (installment.isLegacyPaymentPlan) {
      query = query.eq('is_legacy_payment_plan', true);
    } else {
      query = query.or('is_legacy_payment_plan.is.null,is_legacy_payment_plan.eq.false');
    }
    const { data: byPlanRows, error: byPlanError } = await query;
    if (byPlanError) {
      logSupabaseError('fetchPaymentByCallbackRef payment_plan_id lookup failed', byPlanError);
    } else if (byPlanRows?.length) {
      const live = byPlanRows.filter((r) =>
        ['processing', 'pending', 'failed'].includes(String(r.status)),
      );
      const preferred = live.length === 1 ? live[0] : byPlanRows.length === 1 ? byPlanRows[0] : null;
      if (!preferred) {
        console.error('[Pelecard] Ambiguous payment_plan_id match — refusing to guess', {
          paramX: clipped,
          paymentPlanId: installment.paymentPlanId,
          isLegacy: installment.isLegacyPaymentPlan,
          candidates: byPlanRows.length,
        });
        return null;
      }
      return fetchPaymentByToken(preferred.secure_token);
    }
  }

  // Older shared ParamX: {leadNumber}-{plan_contact_id} — only safe when exactly one live link.
  const leadContact = parseLeadContactParamX(clipped || value);
  if (leadContact) {
    const { data: byContactRows, error: byContactError } = await supabase
      .from('payment_links')
      .select('secure_token, status, created_at')
      .eq('plan_contact_id', leadContact.planContactId)
      .order('created_at', { ascending: false })
      .limit(10);
    if (byContactError) {
      logSupabaseError('fetchPaymentByCallbackRef plan_contact_id lookup failed', byContactError);
    } else if (byContactRows?.length) {
      const live = byContactRows.filter((r) =>
        ['processing', 'pending', 'failed'].includes(String(r.status)),
      );
      if (live.length === 1) {
        console.info('[Pelecard] Resolved legacy shared ParamX via unique live plan_contact_id link', {
          paramX: clipped,
          planContactId: leadContact.planContactId,
          leadNumber: leadContact.leadNumber,
        });
        return fetchPaymentByToken(live[0].secure_token);
      }
      console.error(
        '[Pelecard] Refusing legacy shared ParamX — multiple installment links share this contact',
        {
          paramX: clipped,
          planContactId: leadContact.planContactId,
          leadNumber: leadContact.leadNumber,
          liveCandidates: live.length,
          totalCandidates: byContactRows.length,
        },
      );
      return null;
    }
  }

  // Legacy: Pelecard truncated long secure_token to ≤19 chars
  if (clipped && clipped.length >= 12) {
    const { data: prefixRows, error: prefixError } = await supabase
      .from('payment_links')
      .select('secure_token')
      .like('secure_token', `${clipped}%`)
      .order('created_at', { ascending: false })
      .limit(2);
    if (prefixError) {
      logSupabaseError('fetchPaymentByCallbackRef prefix lookup failed', prefixError);
    } else if (prefixRows?.length === 1) {
      return fetchPaymentByToken(prefixRows[0].secure_token);
    } else if (prefixRows?.length > 1) {
      console.error('[Pelecard] Ambiguous secure_token prefix match — refusing to guess', {
        prefix: clipped,
        count: prefixRows.length,
      });
      return null;
    }
  }

  return null;
}

async function fetchPaymentByTransactionId(transactionId) {
  const value = String(transactionId || '').trim();
  if (!value) return null;

  const { data: rows, error } = await supabase
    .from('payment_links')
    .select('secure_token')
    .eq('pelecard_transaction_id', value)
    .order('created_at', { ascending: false })
    .limit(2);

  if (error) {
    logSupabaseError('fetchPaymentByTransactionId failed', error);
    return null;
  }
  if (!rows?.length) return null;
  if (rows.length > 1) {
    console.warn('[Pelecard] Ambiguous pelecard_transaction_id match', {
      transactionId: value,
      count: rows.length,
    });
  }
  return fetchPaymentByToken(rows[0].secure_token);
}

async function enrichPaymentRow(data) {
  let enriched = data;

  const isLegacy =
    enriched.legacy_id != null ||
    enriched.is_legacy_payment_plan === true ||
    String(enriched.client_id || '').startsWith('legacy_');

  if (isLegacy) {
    // Legacy lead number = leads_lead.id on payment_links.legacy_id
    if (!enriched.leads?.lead_number && enriched.legacy_id != null) {
      const { data: legacyLead } = await supabase
        .from('leads_lead')
        .select('id, name, email, phone, topic, language_id')
        .eq('id', enriched.legacy_id)
        .maybeSingle();

      if (legacyLead) {
        enriched = {
          ...enriched,
          leads: {
            lead_number: String(legacyLead.id),
            name: legacyLead.name,
            email: legacyLead.email,
            phone: legacyLead.phone,
            topic: legacyLead.topic,
            language_id: legacyLead.language_id,
          },
        };
      } else {
        enriched = {
          ...enriched,
          leads: {
            ...(enriched.leads || {}),
            lead_number: String(enriched.legacy_id),
          },
        };
      }
    }
  } else if (
    enriched.client_id &&
    !String(enriched.client_id).startsWith('legacy_') &&
    !(enriched.leads?.lead_number && String(enriched.leads.lead_number).trim())
  ) {
    // New lead: lead_number lives on leads (payment_links.client_id → leads.id)
    const { data: newLead } = await supabase
      .from('leads')
      .select('lead_number, topic, name, email, phone, language, language_id')
      .eq('id', enriched.client_id)
      .maybeSingle();
    if (newLead?.lead_number) {
      enriched = {
        ...enriched,
        leads: {
          lead_number: String(newLead.lead_number).trim(),
          topic: newLead.topic,
          name: newLead.name,
          email: newLead.email,
          phone: newLead.phone,
          language: newLead.language,
          language_id: newLead.language_id,
        },
      };
    }
  }

  if (isLegacy && enriched.payment_plan_id) {
    const { data: legacyPlan } = await supabase
      .from('finances_paymentplanrow')
      .select(`
        id, order, currency_id, actual_date, client_id, value, vat_value, date,
        accounting_currencies!finances_paymentplanrow_currency_id_fkey (name, iso_code)
      `)
      .eq('id', enriched.payment_plan_id)
      .maybeSingle();
    if (legacyPlan) enriched = { ...enriched, legacy_payment_plan: legacyPlan };
  } else if (enriched.payment_plan_id) {
    const { data: planRow } = await supabase
      .from('payment_plans')
      .select('payment_order, currency, currency_id, client_id, paid, paid_at, value, value_vat, due_date')
      .eq('id', enriched.payment_plan_id)
      .maybeSingle();
    if (planRow) enriched = { ...enriched, payment_plans: planRow };
  }

  return enriched;
}

function isPlanMarkedPaid(payment) {
  if (!payment?.payment_plan_id) return true;
  const isLegacy =
    payment.legacy_id != null ||
    payment.is_legacy_payment_plan === true ||
    String(payment.client_id || '').startsWith('legacy_');
  if (isLegacy) {
    return Boolean(payment.legacy_payment_plan?.actual_date);
  }
  return payment.payment_plans?.paid === true;
}

async function markPaymentPlanPaid(paymentLink) {
  if (!paymentLink?.payment_plan_id) return { ok: true };

  const isLegacy =
    paymentLink.legacy_id != null ||
    paymentLink.is_legacy_payment_plan === true ||
    String(paymentLink.client_id || '').startsWith('legacy_');

  if (isLegacy) {
    const paidDate = new Date().toISOString().split('T')[0];
    const { data, error } = await supabase
      .from('finances_paymentplanrow')
      .update({ actual_date: paidDate })
      .eq('id', paymentLink.payment_plan_id)
      .select('lead_id')
      .maybeSingle();
    if (error) return { ok: false, error };
    if (data?.lead_id != null) {
      try {
        await supabase.rpc('try_advance_handler_set_to_started', {
          p_is_legacy: true,
          p_lead_id: String(data.lead_id),
        });
      } catch (e) {
        console.warn('try_advance_handler_set_to_started (legacy) failed:', e);
      }
    }
    return { ok: true };
  }

  const email = paymentLink.leads?.email || null;
  const { data, error } = await supabase
    .from('payment_plans')
    .update({
      paid: true,
      paid_at: new Date().toISOString(),
      ...(email ? { paid_by: email } : {}),
    })
    .eq('id', paymentLink.payment_plan_id)
    .select('lead_id')
    .maybeSingle();

  if (error) return { ok: false, error };
  if (data?.lead_id) {
    try {
      await supabase.rpc('try_advance_handler_set_to_started', {
        p_is_legacy: false,
        p_lead_id: String(data.lead_id),
      });
    } catch (e) {
      console.warn('try_advance_handler_set_to_started (new) failed:', e);
    }
  }
  return { ok: true };
}

async function recordTransaction(paymentLinkId, status, amount, method, extra = {}) {
  const { error } = await supabase.from('payment_transactions').insert({
    payment_link_id: paymentLinkId,
    status,
    payment_method: method,
    amount,
    completed_at: status === 'success' ? new Date().toISOString() : null,
    transaction_reference: extra.transactionReference || null,
    error_message: extra.errorMessage || null,
  });
  if (error) logSupabaseError('Failed to insert payment_transactions row', error);
  return { ok: !error, error };
}

/**
 * Always persist callback payload + transaction id immediately (audit + reconciliation input).
 */
async function persistCallbackSnapshot(payment, callbackData, extraRaw = {}) {
  if (!payment?.id) return { ok: false };

  const previousRaw =
    payment.pelecard_raw_response && typeof payment.pelecard_raw_response === 'object'
      ? payment.pelecard_raw_response
      : {};

  const { transactionId, statusCode } = extractPelecardMeta(callbackData);
  const customerId = extractPelecardCustomerId(callbackData, previousRaw?.pelecard);

  const update = {
    pelecard_raw_response: {
      ...previousRaw,
      ...extraRaw,
      callback: callbackData,
      callbackReceivedAt: new Date().toISOString(),
    },
    ...(transactionId ? { pelecard_transaction_id: String(transactionId) } : {}),
    ...(statusCode ? { pelecard_status_code: statusCode } : {}),
    ...(customerId ? { pelecard_customer_id: customerId } : {}),
  };

  const { error } = await supabase.from('payment_links').update(update).eq('id', payment.id);
  if (error) {
    logSupabaseError('Failed to persist callback snapshot', error);
    return { ok: false, error };
  }
  return { ok: true };
}

async function verifyPelecardTransaction(transactionId, callbackData, profile = 'production') {
  const verifyAttempts = Number(process.env.PELECARD_VERIFY_ATTEMPTS || '4');
  const verifyRetryDelayMs = Number(process.env.PELECARD_VERIFY_RETRY_DELAY_MS || '400');

  let resolvedStatusCode = extractPelecardMeta(callbackData).statusCode;
  let verifyPayload = { callback: callbackData };
  let resultData = callbackData;
  let getTransactionAttempted = false;

  const pullTransaction = async () => {
    if (!transactionId) return;
    getTransactionAttempted = true;
    try {
      const tx = await pelecardService.getTransaction(String(transactionId), profile);
      verifyPayload.pelecard = tx.raw;
      resultData = tx.result || {};
      resolvedStatusCode = pelecardService.resolveRecordedStatusCode(
        resultData,
        tx.outerStatusCode,
        resolvedStatusCode,
      );
    } catch (verifyErr) {
      console.error('[Pelecard] GetTransaction failed:', verifyErr.message || verifyErr);
    }
  };

  await pullTransaction();

  let verified = pelecardService.isSuccessfulStatus(resolvedStatusCode, resultData);
  for (let attempt = 1; attempt < verifyAttempts && !verified && transactionId; attempt += 1) {
    await sleep(verifyRetryDelayMs * attempt);
    await pullTransaction();
    verified = pelecardService.isSuccessfulStatus(resolvedStatusCode, resultData);
  }

  return {
    verified,
    resolvedStatusCode,
    verifyPayload,
    resultData,
    getTransactionAttempted,
  };
}

/**
 * Park a link whose charge turned out to belong to a different row, and leave it for a human.
 *
 * Deliberately not 'failed': nothing failed. Some other installment on this case was charged, and
 * this row simply has no charge of its own yet.
 */
async function persistChargeAttributionMismatch(payment, callbackData, verifyResult, match) {
  const previousRaw =
    payment.pelecard_raw_response && typeof payment.pelecard_raw_response === 'object'
      ? payment.pelecard_raw_response
      : {};
  const { transactionId } = extractPelecardMeta(callbackData);

  console.error('[Pelecard] REFUSED to mark paid — charge amount belongs to another payment', {
    paymentId: payment.secure_token,
    paymentLinkId: payment.id,
    planId: payment.payment_plan_id,
    transactionId: transactionId || null,
    chargedNis: match.chargedNis,
    expectedNis: match.expectedNis,
  });

  const { error } = await supabase
    .from('payment_links')
    .update({
      pelecard_raw_response: {
        ...previousRaw,
        callback: callbackData,
        pelecard: verifyResult.verifyPayload?.pelecard ?? verifyResult.verifyPayload,
        lastReconcileAt: new Date().toISOString(),
        lastReconcileVerified: false,
        chargeAttributionMismatch: {
          at: new Date().toISOString(),
          chargedNis: match.chargedNis,
          expectedNis: match.expectedNis,
          transactionId: transactionId ? String(transactionId) : null,
        },
      },
    })
    .eq('id', payment.id);

  if (error) logSupabaseError('charge attribution mismatch update failed', error);
  return { ok: false, error: 'charge_attribution_mismatch', match };
}

async function persistPaymentSuccess(payment, secureToken, callbackData, verifyResult, options = {}) {
  const { resolvedStatusCode, verifyPayload, resultData } = verifyResult;
  const approvalData = resultData || callbackData;
  if (
    !options.allowUnapprovedCode &&
    !pelecardService.isSuccessfulStatus(resolvedStatusCode, approvalData)
  ) {
    console.error('[Pelecard] REFUSED to mark paid — Pelecard code is not an approval', {
      paymentId: secureToken,
      statusCode: resolvedStatusCode || null,
      shvaResult: approvalData?.ShvaResult ?? approvalData?.shvaResult ?? null,
    });
    return { ok: false, error: 'not_approved' };
  }
  const transactionId =
    extractPelecardMeta(callbackData).transactionId || getStoredTransactionId(payment);
  const previousRaw =
    payment.pelecard_raw_response && typeof payment.pelecard_raw_response === 'object'
      ? payment.pelecard_raw_response
      : {};

  /*
   * Amount gate before anything is recorded as collected. The approval-code gate above already ran.
   * Both cover callbacks, status polls, the scheduler and manual reconciles.
   */
  const match = pelecardChargeBelongsToPayment(
    callbackData,
    verifyPayload,
    chargeAmountFromPayment(payment),
  );
  if (!match.ok) {
    // An operator who has the Pelecard terminal in front of them can still overrule this.
    if (!options.allowAmountMismatch) {
      return persistChargeAttributionMismatch(payment, callbackData, verifyResult, match);
    }
    console.warn('[Pelecard] Marking paid despite an amount mismatch, by explicit override', {
      paymentId: secureToken,
      chargedNis: match.chargedNis,
      expectedNis: match.expectedNis,
    });
  }

  const wasAlreadyPaid = payment.status === 'paid';
  const paidAt = new Date().toISOString();
  const txRef = transactionId ? String(transactionId) : `PELE_${Date.now()}`;
  const paidRate =
    rateFromPelecardRawResponse(previousRaw) ??
    (payment.rate != null && Number.isFinite(Number(payment.rate)) && Number(payment.rate) > 0
      ? Number(payment.rate)
      : null);

  const customerId = extractPelecardCustomerId(callbackData, verifyPayload);

  const linkResult = await withDbRetry('payment_links paid update', async () => {
    const { error: linkError } = await supabase
      .from('payment_links')
      .update({
        status: 'paid',
        paid_at: paidAt,
        payment_method: 'pelecard',
        transaction_reference: txRef,
        ...(paidRate != null ? { rate: paidRate } : {}),
        pelecard_transaction_id: transactionId ? String(transactionId) : null,
        ...(customerId ? { pelecard_customer_id: customerId } : {}),
        payper_invoice_status:
          payment.payper_invoice_status === 'success' ||
          payment.payper_invoice_status === 'failed' ||
          payment.payper_invoice_status === 'skipped_no_email' ||
          payment.payper_invoice_status === 'skipped'
            ? payment.payper_invoice_status
            : 'skipped',
        pelecard_confirmation_key:
          callbackData.ConfirmationKey ||
          callbackData.confirmationKey ||
          payment.pelecard_confirmation_key,
        pelecard_voucher_id: callbackData.VoucherId || callbackData.voucherId || null,
        pelecard_auth_number:
          callbackData.AuthorizationNumber ||
          callbackData.DebitApproveNumber ||
          callbackData.ApprovalNo ||
          null,
        pelecard_status_code: resolvedStatusCode,
        pelecard_raw_response: {
          ...previousRaw,
          callback: callbackData,
          pelecard: verifyPayload?.pelecard ?? verifyPayload,
          reconciledAt: new Date().toISOString(),
          reconcilePlanPending: false,
          openFinancePending: false,
        },
      })
      .eq('id', payment.id);

    if (linkError) return { ok: false, error: linkError };
    return { ok: true };
  });

  if (!linkResult.ok) {
    return linkResult;
  }

  const planResult = await withDbRetry('payment plan paid update', () =>
    markPaymentPlanPaid(payment),
  );

  if (!planResult.ok) {
    await supabase
      .from('payment_links')
      .update({
        pelecard_raw_response: {
          ...previousRaw,
          callback: callbackData,
          pelecard: verifyPayload?.pelecard ?? verifyPayload,
          reconciledAt: new Date().toISOString(),
          reconcilePlanPending: true,
        },
      })
      .eq('id', payment.id);
    console.error('[Pelecard] CRITICAL: link marked paid but payment plan update failed — scheduler will retry');
  }

  await recordTransaction(payment.id, 'success', chargeAmountFromPayment(payment), 'pelecard', {
    transactionReference: txRef,
  });

  console.info('[Pelecard] Payment recorded as paid', {
    paymentId: secureToken,
    statusCode: resolvedStatusCode || '(empty)',
    transactionId: transactionId || null,
    planSynced: planResult.ok,
    pelecardStatus: verifyResult.resultData?.Status ?? verifyResult.resultData?.Result ?? null,
  });

  if (!wasAlreadyPaid && planResult.ok) {
    setImmediate(async () => {
      try {
        const paidPayment = {
          ...payment,
          status: 'paid',
          paid_at: paidAt,
          pelecard_transaction_id: transactionId ? String(transactionId) : payment.pelecard_transaction_id,
          pelecard_customer_id: customerId || payment.pelecard_customer_id,
          pelecard_raw_response: {
            ...previousRaw,
            callback: callbackData,
            pelecard: verifyPayload?.pelecard ?? verifyPayload,
          },
        };

        let invoiceResult = { skipped: true, reason: 'automated_invoice_disabled' };
        if (isAutomatedInvoiceEnabled()) {
          // createPayperInvoiceForPayment(paidPayment, { callbackData, verifyPayload, automatic: true });
          invoiceResult = await createWizcloudInvoiceForPayment(paidPayment, {
            callbackData,
            verifyPayload,
            automatic: true,
          });
        }

        const fresh = await fetchPaymentByToken(secureToken);
        await sendPaymentConfirmationEmail(fresh || paidPayment, {
          paidAt,
          invoiceLink:
            fresh?.wizcloud_invoice_link ||
            fresh?.payper_invoice_link ||
            invoiceResult.invoiceLink ||
            null,
          invoiceNumber:
            fresh?.wizcloud_invoice_number ||
            fresh?.payper_invoice_number ||
            invoiceResult.invoiceNumber ||
            null,
        });
      } catch (postPaidErr) {
        console.error('[Pelecard] Post-payment Payper/email step failed:', postPaidErr.message || postPaidErr);
        try {
          await sendPaymentConfirmationEmail(payment, { paidAt });
        } catch (emailErr) {
          console.error('[PaymentConfirmationEmail] Fallback send failed:', emailErr.message || emailErr);
        }
      }
    });
  }

  return { ok: true, planSynced: planResult.ok };
}

async function persistInFlightDuplicate(payment, callbackData, verifyResult = {}) {
  if (!payment?.id) return { ok: false };

  const previousRaw =
    payment.pelecard_raw_response && typeof payment.pelecard_raw_response === 'object'
      ? payment.pelecard_raw_response
      : {};
  const { statusCode: callbackStatusCode, transactionId } = extractPelecardMeta(callbackData);
  const resolvedStatusCode = verifyResult.resolvedStatusCode || callbackStatusCode || '311';
  const verifyPayload = verifyResult.verifyPayload;

  return withDbRetry('payment_links in-flight duplicate update', async () => {
    const { error } = await supabase
      .from('payment_links')
      .update({
        status: 'processing',
        pelecard_status_code: resolvedStatusCode,
        ...(transactionId ? { pelecard_transaction_id: String(transactionId) } : {}),
        pelecard_raw_response: {
          ...previousRaw,
          callback: callbackData,
          ...(verifyPayload
            ? { pelecard: verifyPayload?.pelecard ?? verifyPayload }
            : {}),
          inFlightDuplicate: true,
          lastReconcileAt: new Date().toISOString(),
        },
      })
      .eq('id', payment.id);

    if (error) return { ok: false, error };
    return { ok: true };
  });
}

async function persistPaymentFailure(payment, secureToken, callbackData, verifyResult, failMessage) {
  const { resolvedStatusCode, verifyPayload } = verifyResult;
  const { isPelecardInFlightDuplicateCode } = require('../lib/pelecardStatusCodes');
  const statusForRow = resolvedStatusCode || extractPelecardMeta(callbackData).statusCode;

  // 0311 = request already in process — keep processing; do not terminal-fail the link.
  if (isPelecardInFlightDuplicateCode(statusForRow)) {
    console.warn('[Pelecard] Skipping hard failure for in-flight duplicate code', {
      paymentId: secureToken,
      statusCode: statusForRow,
      message: String(failMessage || '').slice(0, 200),
    });
    return persistInFlightDuplicate(payment, callbackData, verifyResult);
  }

  const transactionId = extractPelecardMeta(callbackData).transactionId;
  const previousRaw =
    payment.pelecard_raw_response && typeof payment.pelecard_raw_response === 'object'
      ? payment.pelecard_raw_response
      : {};

  await withDbRetry('payment_links failed update', async () => {
    const { error: linkError } = await supabase
      .from('payment_links')
      .update({
        status: 'failed',
        pelecard_status_code: statusForRow,
        pelecard_raw_response: {
          ...previousRaw,
          callback: callbackData,
          pelecard: verifyPayload?.pelecard ?? verifyPayload,
          openFinancePending: false,
        },
        ...(transactionId ? { pelecard_transaction_id: String(transactionId) } : {}),
      })
      .eq('id', payment.id);

    if (linkError) return { ok: false, error: linkError };
    return { ok: true };
  });

  await recordTransaction(payment.id, 'failed', chargeAmountFromPayment(payment), 'pelecard', {
    transactionReference: transactionId ? String(transactionId) : null,
    errorMessage: resolvedStatusCode
      ? `[${String(resolvedStatusCode).trim()}] ${String(failMessage).slice(0, 480)}`
      : String(failMessage).slice(0, 500),
  });

  const txClass = extractTransactionClassification(callbackData, verifyPayload);

  console.warn('[Pelecard] Payment recorded as failed', {
    paymentId: secureToken,
    statusCode: resolvedStatusCode,
    message: failMessage,
    transactionClassification: txClass,
  });
}

/**
 * Preserve an asynchronous Open Finance transfer while the receiving bank is
 * processing it. A later GetTransaction/reconciliation pass will mark it paid.
 */
async function persistPaymentPending(payment, callbackData, verifyResult = {}) {
  if (!payment?.id) return { ok: false };

  const previousRaw =
    payment.pelecard_raw_response && typeof payment.pelecard_raw_response === 'object'
      ? payment.pelecard_raw_response
      : {};
  const { statusCode: callbackStatusCode, transactionId } = extractPelecardMeta(callbackData);
  const resolvedStatusCode = verifyResult.resolvedStatusCode || callbackStatusCode || null;
  const verifyPayload = verifyResult.verifyPayload;

  return withDbRetry('payment_links pending Open Finance update', async () => {
    const { error } = await supabase
      .from('payment_links')
      .update({
        status: 'processing',
        pelecard_status_code: resolvedStatusCode,
        ...(transactionId ? { pelecard_transaction_id: String(transactionId) } : {}),
        pelecard_raw_response: {
          ...previousRaw,
          callback: callbackData,
          ...(verifyPayload
            ? { pelecard: verifyPayload?.pelecard ?? verifyPayload }
            : {}),
          openFinancePending: true,
          lastReconcileAt: new Date().toISOString(),
          lastReconcileVerified: false,
        },
      })
      .eq('id', payment.id);

    return error ? { ok: false, error } : { ok: true };
  });
}

async function handleSessionExpired(payment, callbackData) {
  const previousRaw =
    payment.pelecard_raw_response && typeof payment.pelecard_raw_response === 'object'
      ? payment.pelecard_raw_response
      : {};
  const createdMs = Date.parse(previousRaw.sessionCreatedAt || '') || 0;
  const sessionAgeMs = createdMs ? Date.now() - createdMs : Number.POSITIVE_INFINITY;
  // Unmounting the old iframe (or a delayed ErrorURL) often posts 301 after Try again
  // already minted a new hosted page. Do not kill that new checkout.
  if (previousRaw.sessionExpired === false && createdMs && sessionAgeMs < 2 * 60 * 1000) {
    console.info('[Pelecard] Ignoring stale 301/302 for freshly minted checkout', {
      paymentId: payment.secure_token,
      sessionAgeMs,
    });
    return { ignored: true };
  }

  const { statusCode, transactionId } = extractPelecardMeta(callbackData);

  const { error } = await supabase
    .from('payment_links')
    .update({
      status: 'pending',
      pelecard_status_code: statusCode,
      pelecard_raw_response: {
        ...previousRaw,
        callback: callbackData,
        callbackReceivedAt: new Date().toISOString(),
        sessionExpired: true,
        openFinancePending: false,
      },
      ...(transactionId ? { pelecard_transaction_id: String(transactionId) } : {}),
    })
    .eq('id', payment.id);

  if (error) logSupabaseError('session expired reset to pending failed', error);
  return { ignored: false };
}

/** Retry payment_plans / legacy row when link is paid but plan was not updated. */
async function reconcilePaidLinkPlan(payment) {
  if (!payment || payment.status !== 'paid') return { ok: true, changed: false };
  if (isPlanMarkedPaid(payment)) {
    if (payment.pelecard_raw_response?.reconcilePlanPending) {
      const previousRaw = payment.pelecard_raw_response;
      await supabase
        .from('payment_links')
        .update({
          pelecard_raw_response: { ...previousRaw, reconcilePlanPending: false },
        })
        .eq('id', payment.id);
    }
    return { ok: true, changed: false };
  }

  const fresh = await fetchPaymentByToken(payment.secure_token);
  const planResult = await withDbRetry('payment plan reconcile', () => markPaymentPlanPaid(fresh || payment));
  return { ok: planResult.ok, changed: planResult.ok, error: planResult.error };
}

/**
 * Whether a ParamX identifies exactly one payment link, so a charge found under it can be credited.
 *
 * Checks both the stored ParamX and the secure_token, since a link can be matched either way.
 * Returns false when the lookup itself fails: not knowing whether a reference is shared is not a
 * reason to credit money against it.
 */
async function isParamXUniqueToPayment(paramX, paymentLinkId) {
  const value = String(paramX || '').trim();
  if (!value) return false;

  // Two plain queries rather than one `.or()`: a JSON path inside `or` is parsed as part of the
  // filter string, so a ParamX containing a comma or a dot would change what is being asked.
  const [byParam, byToken] = await Promise.all([
    supabase
      .from('payment_links')
      .select('id')
      .filter('pelecard_raw_response->>paramX', 'eq', value)
      .limit(5),
    supabase.from('payment_links').select('id').eq('secure_token', value).limit(5),
  ]);

  if (byParam.error || byToken.error) {
    logSupabaseError('paramX uniqueness check failed', byParam.error || byToken.error);
    return false;
  }

  const others = [...(byParam.data || []), ...(byToken.data || [])].filter(
    (row) => row.id !== paymentLinkId,
  );
  return others.length === 0;
}

/**
 * Reconcile one link via GetTransaction (status poll, callbacks, scheduler).
 */
async function tryReconcilePaymentLink(payment, options = {}) {
  if (!payment?.secure_token) return payment;

  const full = await fetchPaymentByToken(payment.secure_token);
  if (!full) return payment;

  if (full.status === 'paid') {
    await reconcilePaidLinkPlan(full);
    if (isAutomatedInvoiceEnabled()) {
      const withInvoice = await tryCreatePayperInvoiceForPaidLink(full);
      return fetchPaymentByToken(withInvoice?.secure_token || full.secure_token);
    }
    return full;
  }

  let transactionId = options.transactionId || getStoredTransactionId(full);

  // No tx id yet — ask Pelecard for the latest approved charge by ParamX (covers broken callbacks).
  if (!transactionId) {
    const paramCandidates = [
      readStoredParamX(full),
      clipParamX(full.secure_token),
      full.secure_token,
    ].filter(Boolean);
    const uniqueParams = [...new Set(paramCandidates.map((p) => String(p)))];

    for (const paramX of uniqueParams) {
      /*
       * Older ParamX values of `{leadNumber}-{plan_contact_id}` are shared by every installment on
       * the case, so asking Pelecard about them answers for whichever installment was charged most
       * recently — not necessarily this one. New sessions use installment-unique ParamX
       * (`{lead}-n|l{planId}`). Only recover through a reference that points at a single link.
       */
      if (!(await isParamXUniqueToPayment(paramX, full.id))) {
        console.warn('[Pelecard] Skipping ParamX recovery — reference is shared by several links', {
          paymentId: full.secure_token,
          paramX,
        });
        continue;
      }
      try {
        const found = await pelecardService.checkGoodParamX(paramX, profileFromPayment(full), {
          shvaSuccessOnly: true,
        });
        if (found?.approved && found.transactionId) {
          transactionId = found.transactionId;
          await persistCallbackSnapshot(full, {
            ParamX: paramX,
            PelecardTransactionId: transactionId,
            StatusCode: found.result?.StatusCode || found.outerStatusCode || '000',
            ShvaResult: found.result?.ShvaResult || '000',
            checkGoodParamX: true,
          }, { pelecard: found.raw });
          console.info('[Pelecard] Recovered transaction via CheckGoodParamX', {
            paymentId: full.secure_token,
            paramX,
            transactionId,
          });
          break;
        }
      } catch (err) {
        console.warn('[Pelecard] CheckGoodParamX failed:', err.message || err);
      }
    }
  }

  if (!transactionId) return full;

  let callbackData = full.pelecard_raw_response?.callback;
  if (!callbackData || typeof callbackData !== 'object') {
    callbackData = {
      ParamX: readStoredParamX(full) || full.secure_token,
      PelecardTransactionId: transactionId,
    };
  }

  const verifyResult = await verifyPelecardTransaction(transactionId, {
    ...callbackData,
    PelecardTransactionId: transactionId,
  }, profileFromPayment(full));

  const forcePaid = options.forcePaid === true;
  if (verifyResult.verified || forcePaid) {
    if (forcePaid && !verifyResult.verified) {
      console.warn('[Pelecard] Force-marking paid after GetTransaction did not verify', {
        paymentId: full.secure_token,
        transactionId,
        statusCode: verifyResult.resolvedStatusCode || null,
        pelecardStatus: verifyResult.resultData?.Status ?? verifyResult.resultData?.Result ?? null,
        shvaResult: verifyResult.resultData?.ShvaResult ?? null,
      });
    }
    await persistPaymentSuccess(
      full,
      full.secure_token,
      {
        ...callbackData,
        PelecardTransactionId: transactionId,
        ...(forcePaid && !verifyResult.verified ? { forcePaid: true } : {}),
      },
      {
        ...verifyResult,
        verified: true,
        resolvedStatusCode: verifyResult.resolvedStatusCode || (forcePaid ? '000' : verifyResult.resolvedStatusCode),
      },
      // forcePaid is an operator looking at the terminal, so it also overrules the amount and code checks.
      { allowAmountMismatch: forcePaid, allowUnapprovedCode: forcePaid },
    );
    return fetchPaymentByToken(full.secure_token);
  }

  const resolvedCode = String(verifyResult.resolvedStatusCode || '').trim();
  if (isSessionExpiredCode(resolvedCode) && full.pelecard_raw_response?.sessionExpired === false) {
    return full;
  }

  // Keep last GetTransaction payload for ops debugging
  const previousRaw =
    full.pelecard_raw_response && typeof full.pelecard_raw_response === 'object'
      ? full.pelecard_raw_response
      : {};
  await supabase
    .from('payment_links')
    .update({
      pelecard_transaction_id: String(transactionId),
      pelecard_status_code: verifyResult.resolvedStatusCode || full.pelecard_status_code || null,
      pelecard_raw_response: {
        ...previousRaw,
        callback: { ...callbackData, PelecardTransactionId: transactionId },
        pelecard: verifyResult.verifyPayload?.pelecard ?? verifyResult.verifyPayload,
        lastReconcileAt: new Date().toISOString(),
        lastReconcileVerified: false,
      },
    })
    .eq('id', full.id);

  return {
    ...(await fetchPaymentByToken(full.secure_token)),
    _reconcileMeta: {
      verified: false,
      statusCode: verifyResult.resolvedStatusCode || null,
      getTransactionAttempted: verifyResult.getTransactionAttempted,
      resultStatus: verifyResult.resultData?.Status ?? verifyResult.resultData?.Result ?? null,
      shvaResult: verifyResult.resultData?.ShvaResult ?? null,
    },
  };
}

async function reconcilePaymentBySecureToken(secureToken, options = {}) {
  let payment = await fetchPaymentByToken(secureToken);
  if (!payment && secureToken) {
    const { data: partialRows } = await supabase
      .from('payment_links')
      .select('secure_token')
      .like('secure_token', `${secureToken}%`)
      .order('created_at', { ascending: false })
      .limit(2);
    if (partialRows?.length === 1) {
      payment = await fetchPaymentByToken(partialRows[0].secure_token);
    }
  }
  if (!payment) return { ok: false, error: 'not_found' };

  const transactionId = options.transactionId || getStoredTransactionId(payment);
  if (options.transactionId) {
    await persistCallbackSnapshot(payment, {
      ParamX: payment.secure_token,
      PelecardTransactionId: String(options.transactionId),
      ...(options.authNumber ? { AuthorizationNumber: String(options.authNumber) } : {}),
      manualReconcile: true,
    });
    payment = (await fetchPaymentByToken(payment.secure_token)) || payment;
  }

  const updated = await tryReconcilePaymentLink(payment, {
    transactionId: transactionId ? String(transactionId) : null,
    forcePaid: options.forcePaid === true,
  });
  const meta = updated?._reconcileMeta || null;
  return {
    ok: true,
    paymentId: updated?.secure_token || payment.secure_token,
    status: updated?.status,
    paid: updated?.status === 'paid',
    pelecard_transaction_id: updated?.pelecard_transaction_id || null,
    planSynced: updated?.status === 'paid' ? isPlanMarkedPaid(updated) : undefined,
    ...(meta && updated?.status !== 'paid'
      ? {
          verified: false,
          reason: 'get_transaction_not_approved',
          pelecardStatusCode: meta.statusCode,
          pelecardResultStatus: meta.resultStatus,
          shvaResult: meta.shvaResult,
          hint:
            'Pelecard GetTransaction did not return approval (000). Re-check the transaction id, or retry with {"forcePaid":true} only if Pelecard terminal shows a successful charge.',
        }
      : {}),
  };
}

/**
 * Batch reconcile stuck links (processing / failed with or without tx id, or paid without plan sync).
 */
async function reconcileStalePaymentLinks(options = {}) {
  const lookbackHours = Number(options.lookbackHours || process.env.PELECARD_RECONCILE_LOOKBACK_HOURS || '168');
  const limit = Number(options.limit || process.env.PELECARD_RECONCILE_BATCH_SIZE || '40');
  const since = new Date(Date.now() - lookbackHours * 60 * 60 * 1000).toISOString();

  const { data: rows, error } = await supabase
    .from('payment_links')
    .select('id, secure_token, status, pelecard_transaction_id, pelecard_raw_response, updated_at')
    .in('status', ['processing', 'failed', 'paid'])
    .gte('updated_at', since)
    .order('updated_at', { ascending: false })
    .limit(limit);

  if (error) {
    logSupabaseError('reconcileStalePaymentLinks query failed', error);
    return { ok: false, error, reconciled: 0, checked: 0 };
  }

  let reconciled = 0;
  let checked = 0;

  for (const row of rows || []) {
    const hasTx = Boolean(getStoredTransactionId(row));
    const planPending =
      row.status === 'paid' &&
      (row.pelecard_raw_response?.reconcilePlanPending || !isPlanMarkedPaid(row));
    const needsParamXRecovery =
      (row.status === 'processing' || row.status === 'failed') && !hasTx;

    if (!hasTx && !planPending && !needsParamXRecovery) continue;

    checked += 1;
    const before = row.status;
    const updated = await tryReconcilePaymentLink(row);
    if (updated?.status === 'paid' && before !== 'paid') {
      reconciled += 1;
    } else if (before === 'paid' && planPending && isPlanMarkedPaid(updated)) {
      reconciled += 1;
    }
  }

  if (checked > 0) {
    console.info('[Pelecard] Reconciliation batch complete', { checked, reconciled });
  }

  return { ok: true, checked, reconciled };
}

/**
 * After a broken/empty Pelecard callback, try recovering recent processing links via ParamX.
 */
async function recoverRecentProcessingPayments(options = {}) {
  const lookbackMinutes = Number(options.lookbackMinutes || 30);
  const limit = Number(options.limit || 15);
  const since = new Date(Date.now() - lookbackMinutes * 60 * 1000).toISOString();

  const { data: rows, error } = await supabase
    .from('payment_links')
    .select('id, secure_token, status, pelecard_transaction_id, pelecard_raw_response, updated_at')
    .eq('status', 'processing')
    .gte('updated_at', since)
    .order('updated_at', { ascending: false })
    .limit(limit);

  if (error) {
    logSupabaseError('recoverRecentProcessingPayments query failed', error);
    return { ok: false, recovered: 0 };
  }

  let recovered = 0;
  for (const row of rows || []) {
    const updated = await tryReconcilePaymentLink(row);
    if (updated?.status === 'paid') recovered += 1;
  }

  if (recovered > 0) {
    console.info('[Pelecard] Recovered payments after incomplete callback', { recovered });
  }
  return { ok: true, recovered, checked: (rows || []).length };
}

async function tryCreatePayperInvoiceForPaidLink(payment) {
  if (!payment || payment.status !== 'paid') return payment;
  if (!isAutomatedInvoiceEnabled()) return payment;
  if (payment.wizcloud_invoice_status === 'success' || payment.payper_invoice_link) return payment;
  if (
    payment.wizcloud_invoice_status === 'failed' ||
    payment.wizcloud_invoice_status === 'skipped' ||
    payment.wizcloud_invoice_status === 'pending'
  ) {
    return payment;
  }

  const { ensurePaymentLinkPlanContact } = require('../lib/ensurePaymentLinkPlanContact');
  payment = await ensurePaymentLinkPlanContact(payment);

  const callbackData = payment.pelecard_raw_response?.callback || {};
  const verifyPayload = payment.pelecard_raw_response?.pelecard || {};
  // await createPayperInvoiceForPayment(payment, { callbackData, verifyPayload, automatic: true });
  await createWizcloudInvoiceForPayment(payment, {
    callbackData,
    verifyPayload,
    automatic: true,
  });
  return fetchPaymentByToken(payment.secure_token);
}

module.exports = {
  extractPelecardMeta,
  isSessionExpiredCode,
  pelecardDescriptionFromRaw,
  fetchPaymentByToken,
  fetchPaymentByCallbackRef,
  fetchPaymentByTransactionId,
  persistCallbackSnapshot,
  verifyPelecardTransaction,
  persistPaymentSuccess,
  persistPaymentFailure,
  persistPaymentPending,
  persistInFlightDuplicate,
  handleSessionExpired,
  tryReconcilePaymentLink,
  reconcilePaymentBySecureToken,
  reconcileStalePaymentLinks,
  recoverRecentProcessingPayments,
  reconcilePaidLinkPlan,
  getStoredTransactionId,
  tryCreatePayperInvoiceForPaidLink,
};
