import React, { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import {
  CheckCircleIcon,
  DocumentTextIcon,
  ExclamationCircleIcon,
  XCircleIcon,
} from '@heroicons/react/24/outline';
import { fetchPaymentStatus, type PaymentStatusResponse } from '../lib/pelecardPaymentApi';
import CheckoutSessionExpiredCard from '../components/payment/CheckoutSessionExpiredCard';
import PortalFooter from './portal/components/PortalFooter';
import {
  getPelecardFailureCopy,
  getPelecardCancelledCopy,
  isPelecardInFlightDuplicateCode,
  isPelecardSessionExpiredCode,
  logPelecardResult,
  normalizePelecardStatusCode,
} from '../lib/pelecardErrors';

type ResultVariant = 'success' | 'failed' | 'cancelled';

interface PaymentResultPageProps {
  variant: ResultVariant;
}

const PaymentResultPage: React.FC<PaymentResultPageProps> = ({ variant }) => {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const paymentId = searchParams.get('paymentId') || '';
  const urlPelecardStatus = searchParams.get('pelecardStatus') || '';
  const urlPelecardMessage = searchParams.get('pelecardMessage') || '';
  const urlReason = searchParams.get('reason') || '';
  const confirming = searchParams.get('confirming') === '1' || urlReason === 'pending_confirmation';
  const urlSessionExpired = isPelecardSessionExpiredCode(urlPelecardStatus);

  const [statusData, setStatusData] = useState<PaymentStatusResponse | null>(null);
  /** True while polling the backend for a final status (paid / failed / cancelled). */
  const [verifying, setVerifying] = useState(() => !!paymentId && !urlSessionExpired);
  const [confirmationEmailSent, setConfirmationEmailSent] = useState(false);
  const [invoiceLink, setInvoiceLink] = useState<string | null>(null);
  const [invoiceNumber, setInvoiceNumber] = useState<string | null>(null);
  const [waitTimedOut, setWaitTimedOut] = useState(false);
  const [keepWaitingKey, setKeepWaitingKey] = useState(0);

  const redirectMeta = useMemo(
    () => ({
      paymentId: paymentId || null,
      pelecardStatus: urlPelecardStatus || null,
      pelecardMessage: urlPelecardMessage || null,
      reason: urlReason || null,
      confirming,
    }),
    [paymentId, urlPelecardStatus, urlPelecardMessage, urlReason, confirming]
  );

  // After iframe checkout, Pelecard redirects inside the frame — break out to full page
  useEffect(() => {
    if (paymentId && urlSessionExpired) {
      const target = `/payment/${encodeURIComponent(paymentId)}?fresh=1`;
      try {
        if (window.top && window.top !== window.self) {
          window.top.location.replace(target);
          return;
        }
      } catch {
        /* ignore */
      }
      window.location.replace(target);
      return;
    }
    try {
      if (window.self !== window.top) {
        window.top!.location.replace(window.location.href);
      }
    } catch {
      /* cross-origin — ignore */
    }
  }, [paymentId, urlSessionExpired]);

  useEffect(() => {
    if (variant === 'failed' || variant === 'cancelled') {
      logPelecardResult('Result page opened (redirect)', {
        variant,
        ...redirectMeta,
        url: typeof window !== 'undefined' ? window.location.href : null,
      });
    }
  }, [variant, redirectMeta]);

  useEffect(() => {
    if (!paymentId) {
      setVerifying(false);
      return;
    }

    let cancelled = false;
    let attempts = 0;
    let timer: ReturnType<typeof setInterval> | null = null;
    let maxAttempts = urlSessionExpired
      ? 1
      : confirming || variant === 'success'
        ? 45
        : variant === 'failed'
          ? 30
          : 12;
    const intervalMs = 2000;

    const applyStatus = (data: PaymentStatusResponse) => {
      setStatusData(data);
      if (data.confirmation_email_sent) {
        setConfirmationEmailSent(true);
      }
      const receiptLink = data.wizcloud_invoice_link || data.payper_invoice_link;
      const receiptNumber = data.wizcloud_invoice_number || data.payper_invoice_number;
      if (receiptLink) {
        setInvoiceLink(receiptLink);
      }
      if (receiptNumber) {
        setInvoiceNumber(receiptNumber);
      }
    };

    const isFinalStatus = (data: PaymentStatusResponse) => {
      if (data.status === 'paid') return true;
      if (data.sessionExpired || isPelecardSessionExpiredCode(data.pelecard_status_code)) {
        return true;
      }
      // 0311 = request already in process — keep polling; not a terminal decline.
      if (
        urlReason === 'in_progress' ||
        isPelecardInFlightDuplicateCode(data.pelecard_status_code)
      ) {
        return false;
      }
      if (confirming || variant === 'success') {
        // Keep waiting while still processing — do not flip to failure early.
        return data.status === 'failed' || data.status === 'cancelled' || data.status === 'expired';
      }
      if (variant === 'failed') {
        return data.status === 'failed' || data.status === 'cancelled' || data.status === 'expired';
      }
      return data.status === 'cancelled' || data.status === 'expired';
    };

    const poll = async () => {
      const data = await fetchPaymentStatus(paymentId);
      if (cancelled) return;

      applyStatus(data);
      attempts += 1;
      if (data.openFinancePending || data.pelecard_status_code === '665') {
        maxAttempts = Math.max(maxAttempts, 150);
      }
      if (isPelecardInFlightDuplicateCode(data.pelecard_status_code) || urlReason === 'in_progress') {
        maxAttempts = Math.max(maxAttempts, 90);
      }

      // Landed on failed/cancelled but charge actually succeeded — move to thank-you URL.
      if (data.status === 'paid' && (variant === 'failed' || variant === 'cancelled')) {
        navigate(`/payment/success?paymentId=${encodeURIComponent(paymentId)}`, { replace: true });
        setVerifying(false);
        if (timer) {
          window.clearInterval(timer);
          timer = null;
        }
        return;
      }

      // Soft 0311 on a failed URL — switch to confirming thank-you flow.
      if (
        (variant === 'failed' || data.status === 'failed') &&
        isPelecardInFlightDuplicateCode(data.pelecard_status_code)
      ) {
        navigate(
          `/payment/success?paymentId=${encodeURIComponent(paymentId)}&confirming=1&reason=in_progress`,
          { replace: true },
        );
        return;
      }

      if (attempts === 1) {
        logPelecardResult('Payment status from API', {
          variant,
          paymentId,
          success: data.success,
          status: data.status,
          pelecard_status_code: data.pelecard_status_code,
          pelecard_status_description: data.pelecard_status_description,
          pelecard_transaction_id: data.pelecard_transaction_id,
          confirmation_email_sent: data.confirmation_email_sent,
          error: data.error,
          redirect: redirectMeta,
        });

        if (variant === 'failed' && data.status === 'failed') {
          console.warn('[Pelecard] Payment failed', {
            paymentId,
            code:
              data.pelecard_status_code ||
              redirectMeta.pelecardStatus ||
              null,
            description:
              data.pelecard_status_description ||
              redirectMeta.pelecardMessage ||
              null,
          });
        }
      }

      if (isFinalStatus(data)) {
        setWaitTimedOut(false);
        setVerifying(false);
        if (timer) {
          window.clearInterval(timer);
          timer = null;
        }
        return;
      }

      if (attempts >= maxAttempts) {
        const expiredSession =
          urlSessionExpired ||
          data.sessionExpired ||
          isPelecardSessionExpiredCode(data.pelecard_status_code);
        const stillWaiting =
          !expiredSession &&
          (data.status === 'processing' || data.status === 'pending' || !data.status);
        setWaitTimedOut(stillWaiting);
        setVerifying(false);
        if (timer) {
          window.clearInterval(timer);
          timer = null;
        }
      }
    };

    setVerifying(true);
    setWaitTimedOut(false);
    void poll();
    timer = window.setInterval(() => {
      if (cancelled || attempts >= maxAttempts) {
        if (timer) window.clearInterval(timer);
        return;
      }
      void poll();
    }, intervalMs);

    return () => {
      cancelled = true;
      if (timer) window.clearInterval(timer);
    };
  }, [paymentId, variant, redirectMeta, confirming, navigate, keepWaitingKey, urlSessionExpired]);

  // Email + tax invoice are created asynchronously after redirect — poll briefly
  useEffect(() => {
    if (variant !== 'success' || !paymentId || verifying || statusData?.status !== 'paid') {
      return;
    }

    let cancelled = false;
    let attempts = 0;
    const maxAttempts = 15;
    const intervalMs = 2000;

    const timer = window.setInterval(async () => {
      if (cancelled) return;
      attempts += 1;
      const data = await fetchPaymentStatus(paymentId);
      if (cancelled) return;
      if (data.confirmation_email_sent) {
        setConfirmationEmailSent(true);
      }
      const receiptLink = data.wizcloud_invoice_link || data.payper_invoice_link;
      const receiptNumber = data.wizcloud_invoice_number || data.payper_invoice_number;
      const receiptStatus = data.wizcloud_invoice_status || data.payper_invoice_status;
      if (receiptLink) {
        setInvoiceLink(receiptLink);
      }
      if (receiptNumber) {
        setInvoiceNumber(receiptNumber);
      }
      const invoiceDone =
        Boolean(receiptLink) ||
        receiptStatus === 'failed' ||
        receiptStatus === 'skipped' ||
        receiptStatus === 'skipped_no_email';
      if ((data.confirmation_email_sent && invoiceDone) || attempts >= maxAttempts) {
        window.clearInterval(timer);
      }
    }, intervalMs);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [variant, paymentId, verifying, statusData?.status]);

  useEffect(() => {
    if (!waitTimedOut || !paymentId || statusData?.status === 'paid') return;
    let cancelled = false;
    const timer = window.setInterval(async () => {
      const data = await fetchPaymentStatus(paymentId);
      if (cancelled) return;
      setStatusData(data);
      if (data.status === 'paid') {
        setWaitTimedOut(false);
        navigate(`/payment/success?paymentId=${encodeURIComponent(paymentId)}`, { replace: true });
      } else if (data.status === 'failed' || data.status === 'cancelled' || data.status === 'expired') {
        setWaitTimedOut(false);
      }
    }, 10000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [waitTimedOut, paymentId, statusData?.status, navigate]);

  const pelecardStatusCode =
    normalizePelecardStatusCode(
      statusData?.pelecard_status_code || urlPelecardStatus || null,
    ) || null;

  const failureCopy = useMemo(
    () =>
      getPelecardFailureCopy({
        statusCode: pelecardStatusCode,
        // Never feed raw Pelecard gateway text into the public result page.
        urlReason,
        variant,
      }),
    [pelecardStatusCode, urlReason, variant],
  );

  const cancelledCopy = useMemo(() => getPelecardCancelledCopy(), []);

  const backendPaid = statusData?.status === 'paid';
  const sessionExpired =
    !backendPaid &&
    (urlSessionExpired ||
      Boolean(statusData?.sessionExpired) ||
      isPelecardSessionExpiredCode(statusData?.pelecard_status_code));
  const inFlightDuplicate =
    urlReason === 'in_progress' || isPelecardInFlightDuplicateCode(pelecardStatusCode);
  const stillProcessing =
    !sessionExpired &&
    (inFlightDuplicate ||
      !statusData?.status ||
      statusData.status === 'processing' ||
      statusData.status === 'pending');
  const openFinancePending = Boolean(
    statusData?.openFinancePending ||
      statusData?.pelecard_status_code === '665' ||
      statusData?.bank_transfer_status === 'RCVD',
  );
  const resolvedCancelled = statusData?.status === 'cancelled';
  const showSuccess = backendPaid;
  const showWaitingTimeout = !backendPaid && !sessionExpired && waitTimedOut && stillProcessing;
  // Prefer thank-you/verifying over a hard error while confirmation is in flight.
  // 301/302 is an expired hosted form, not a charge waiting to confirm.
  // 0311 is a duplicate in-flight request — keep the client on confirming, not failed.
  const showConfirming =
    !backendPaid &&
    !sessionExpired &&
    !showWaitingTimeout &&
    (verifying ||
      inFlightDuplicate ||
      ((confirming || variant === 'success') && stillProcessing));
  const showCancelled =
    !showConfirming && !backendPaid && !sessionExpired && (variant === 'cancelled' || resolvedCancelled);
  const showFailed =
    !showConfirming &&
    !showWaitingTimeout &&
    !backendPaid &&
    !showCancelled &&
    !sessionExpired &&
    !inFlightDuplicate &&
    (variant === 'failed' || variant === 'success');

  const getCurrencySymbol = (currency: string | undefined) => {
    if (!currency) return '₪';
    if (currency === 'USD' || currency === '$') return '$';
    return currency;
  };

  const total = statusData?.total_amount;
  const currency = statusData?.currency;

  const showExpiredScreen = sessionExpired && !backendPaid && !showConfirming;

  return (
    <div
      className={`min-h-screen flex flex-col ${
        showExpiredScreen ? 'bg-gray-100' : 'bg-gradient-to-br from-slate-50 to-violet-50'
      }`}
    >
      <div className="w-full py-6 flex justify-center items-center">
        <span
          className="text-3xl font-extrabold tracking-tight"
          style={{ color: '#3b28c7', letterSpacing: '-0.03em' }}
        >
          RMQ 2.0
        </span>
      </div>

      <div className="flex flex-1 flex-col items-center justify-center px-4 pb-12">
        <div className="bg-white rounded-2xl shadow-2xl p-8 max-w-md w-full">
          {showConfirming ? (
            <div className="flex flex-col items-center gap-4 py-8">
              <span className="loading loading-spinner loading-lg text-primary" />
              <h2 className="text-xl font-bold text-gray-900">
                {openFinancePending ? 'Waiting for your bank…' : 'Confirming your payment…'}
              </h2>
              <p className="text-sm text-gray-600 text-center">
                {openFinancePending
                  ? 'Your bank received the transfer request. Open your bank app and approve it — this can take a few minutes.'
                  : 'Please wait — we are verifying the charge with the payment provider.'}
              </p>
              <p className="text-xs text-gray-400 text-center">
                {openFinancePending
                  ? 'Do not start a second payment. Keep this page open until you see a thank-you screen or a clear result.'
                  : 'Do not close this window. You will see a thank-you screen when it is confirmed.'}
              </p>
            </div>
          ) : showWaitingTimeout ? (
            <div className="text-center">
              <ExclamationCircleIcon className="w-16 h-16 text-amber-500 mx-auto mb-4" />
              <h2 className="text-2xl font-bold text-gray-900 mb-2">
                {openFinancePending ? 'Still waiting for your bank' : 'Still confirming your payment'}
              </h2>
              <p className="text-gray-600 mb-4 leading-relaxed">
                {openFinancePending
                  ? 'The bank has not finished this transfer yet. If you already approved it, you can wait a bit longer. If you left the bank app or it timed out, try again on the same link — by card or bank transfer.'
                  : 'We have not received a final confirmation yet. You can wait a bit longer or try again on the same payment link.'}
              </p>
              <div className="flex flex-col gap-2">
                {paymentId ? (
                  <Link to={`/payment/${paymentId}?fresh=1`} className="btn btn-primary h-14 min-h-14 w-full rounded-xl text-base font-semibold">
                    Try again
                  </Link>
                ) : null}
                <button
                  type="button"
                  className="btn btn-ghost w-full rounded-xl"
                  onClick={() => setKeepWaitingKey((n) => n + 1)}
                >
                  Keep waiting
                </button>
              </div>
            </div>
          ) : showSuccess ? (
            <div className="text-center">
              <CheckCircleIcon
                className="w-20 h-20 mx-auto mb-6 text-primary"
                style={{ color: '#3b28c7' }}
              />
              <h2 className="text-2xl font-bold text-gray-900 mb-2">Payment successful</h2>
              <p className="text-gray-600 mb-4">
                Thank you. Your payment has been received.
              </p>
              {total != null && (
                <p className="text-2xl font-bold text-green-600 mb-6">
                  {getCurrencySymbol(currency)}
                  {Number(total).toLocaleString()}
                </p>
              )}
              {confirmationEmailSent && (
                <p className="text-sm text-gray-600 mb-4 rounded-lg bg-violet-50 px-4 py-3 border border-violet-100">
                  A confirmation email has been sent to your email address.
                </p>
              )}
              {invoiceLink && (
                <a
                  href={invoiceLink}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="btn btn-outline btn-primary w-full mb-4 gap-2"
                >
                  <DocumentTextIcon className="w-5 h-5" />
                  {invoiceNumber ? `View tax invoice #${invoiceNumber}` : 'View tax invoice-receipt'}
                </a>
              )}
              {!invoiceLink &&
                (statusData?.wizcloud_invoice_status || statusData?.payper_invoice_status) === 'pending' && (
                <p className="text-sm text-gray-500 mb-4">Preparing your tax invoice…</p>
              )}
              <p className="text-xs text-gray-500">You can safely close this window.</p>
            </div>
          ) : showCancelled ? (
            <div className="text-center">
              <XCircleIcon className="w-16 h-16 text-amber-500 mx-auto mb-4" />
              <h2 className="text-2xl font-bold text-gray-900 mb-2">{cancelledCopy.title}</h2>
              <p className="text-gray-600 mb-4 leading-relaxed">{cancelledCopy.explanation}</p>
              {cancelledCopy.actions.length > 0 && (
                <ul className="text-sm text-gray-600 text-left mb-6 space-y-2 list-disc pl-5">
                  {cancelledCopy.actions.map((action) => (
                    <li key={action}>{action}</li>
                  ))}
                </ul>
              )}
              {paymentId && (
                <Link to={`/payment/${paymentId}?fresh=1`} className="btn btn-primary h-14 min-h-14 w-full rounded-xl text-base font-semibold">
                  Back to payment
                </Link>
              )}
            </div>
          ) : urlSessionExpired ? (
            <div className="flex flex-col items-center gap-4 py-8 text-center">
              <span className="loading loading-spinner loading-lg text-primary" />
              <p className="text-sm text-gray-600">Refreshing checkout…</p>
            </div>
          ) : sessionExpired ? (
            <CheckoutSessionExpiredCard
              retryHref={paymentId ? `/payment/${paymentId}?fresh=1` : undefined}
            />
          ) : showFailed ? (
            <div className="text-center">
              <ExclamationCircleIcon className="w-16 h-16 text-amber-500 mx-auto mb-4" />
              <h2 className="text-2xl font-bold text-gray-900 mb-2">{failureCopy.title}</h2>
              <p className="text-gray-600 mb-4 leading-relaxed">{failureCopy.explanation}</p>
              {failureCopy.actions.length > 0 && (
                <ul className="text-sm text-gray-600 text-left mb-6 space-y-2 list-disc pl-5">
                  {failureCopy.actions.map((action) => (
                    <li key={action}>{action}</li>
                  ))}
                </ul>
              )}
              {paymentId && statusData?.status !== 'paid' && (
                <Link
                  to={`/payment/${paymentId}?fresh=1`}
                  className="btn btn-primary h-14 min-h-14 w-full rounded-xl text-base font-semibold"
                >
                  Try again
                </Link>
              )}
            </div>
          ) : null}
        </div>
      </div>
      {showExpiredScreen ? (
        <PortalFooter tone="gray" logoSrc="/DPL-LOGO1.png" className="max-lg:!mt-10 lg:!mt-0" />
      ) : null}
    </div>
  );
};

export default PaymentResultPage;

export const PaymentSuccessPage = () => <PaymentResultPage variant="success" />;
export const PaymentFailedPage = () => <PaymentResultPage variant="failed" />;
export const PaymentCancelledPage = () => <PaymentResultPage variant="cancelled" />;
