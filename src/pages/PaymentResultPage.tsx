import React, { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import {
  ArrowTopRightOnSquareIcon,
  CheckCircleIcon,
  DocumentTextIcon,
  EnvelopeIcon,
  ExclamationCircleIcon,
  ShieldCheckIcon,
  XCircleIcon,
} from '@heroicons/react/24/outline';
import { fetchPaymentStatus, getPelecardPaymentsApiBase, type PaymentStatusResponse } from '../lib/pelecardPaymentApi';
import CheckoutSessionExpiredCard from '../components/payment/CheckoutSessionExpiredCard';
import PortalFooter from './portal/components/PortalFooter';
import { formatMoneyAmount } from '../lib/paymentPageUtils';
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

const PAGE_BG_STYLE: React.CSSProperties = { background: '#f3f4f6' };
const PRIMARY_BTN =
  'inline-flex w-full items-center justify-center gap-2 rounded-full bg-[#3b28c7] px-6 py-3.5 text-[15px] font-semibold text-white shadow-sm transition hover:bg-[#3222b0] active:scale-[0.99]';
const SECONDARY_BTN =
  'inline-flex w-full items-center justify-center rounded-full border border-gray-200 bg-white px-6 py-3.5 text-[15px] font-semibold text-gray-700 transition hover:bg-gray-50';

function ResultCard({ children }: { children: React.ReactNode }) {
  return (
    <div className="relative w-full max-w-[440px] overflow-hidden rounded-[28px] border border-gray-200/80 bg-white px-6 py-8 shadow-[0_24px_60px_-28px_rgba(15,23,42,0.28)] sm:px-8 sm:py-9">
      <div
        className="pointer-events-none absolute inset-x-0 top-0 h-24 opacity-90"
        style={{
          background:
            'radial-gradient(120% 80% at 50% -20%, rgba(59,40,199,0.10), transparent 70%)',
        }}
      />
      <div className="relative">{children}</div>
    </div>
  );
}

function StatusBadge({
  tone,
  children,
}: {
  tone: 'success' | 'wait' | 'warn' | 'cancel';
  children: React.ReactNode;
}) {
  const ring =
    tone === 'success'
      ? 'bg-emerald-50 text-emerald-600 ring-emerald-100'
      : tone === 'wait'
        ? 'bg-violet-50 text-[#3b28c7] ring-violet-100'
        : tone === 'cancel'
          ? 'bg-amber-50 text-amber-600 ring-amber-100'
          : 'bg-amber-50 text-amber-600 ring-amber-100';
  return (
    <div className={`mx-auto mb-5 flex h-16 w-16 items-center justify-center rounded-full ring-8 ${ring}`}>
      {children}
    </div>
  );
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
  const amountLabel =
    total != null ? formatMoneyAmount(Number(total), getCurrencySymbol(currency)) : null;
  const paidAtLabel = statusData?.paid_at
    ? new Intl.DateTimeFormat('en-GB', {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
      }).format(new Date(statusData.paid_at))
    : null;

  const showExpiredScreen = sessionExpired && !backendPaid && !showConfirming;
  const storedInvoiceLink = String(invoiceLink || '').trim();
  const taxReceiptHref = /^https?:\/\//i.test(storedInvoiceLink)
    ? storedInvoiceLink
    : showSuccess &&
        paymentId &&
        (statusData?.wizcloud_invoice_status === 'success' ||
          statusData?.payper_invoice_status === 'success' ||
          Boolean(invoiceNumber))
      ? `${getPelecardPaymentsApiBase()}/tax-receipt/${encodeURIComponent(paymentId)}`
      : '';
  const invoicePreparing =
    !taxReceiptHref &&
    (statusData?.wizcloud_invoice_status === 'pending' ||
      statusData?.payper_invoice_status === 'pending');

  return (
    <div className="payment-page flex min-h-screen flex-col" style={PAGE_BG_STYLE}>
      <header className="flex justify-center px-6 pt-6 sm:pt-8">
        <img
          src="/DPL-LOGO1.png"
          alt="Decker Pex & Co. Law Offices"
          className="h-9 w-auto object-contain sm:h-10"
          draggable={false}
        />
      </header>

      <main className="flex flex-1 flex-col items-center justify-center px-4 py-8 sm:py-12">
        <ResultCard>
          {showConfirming ? (
            <div className="text-center">
              <StatusBadge tone="wait">
                <span
                  className="h-7 w-7 animate-spin rounded-full border-[3px] border-violet-200 border-t-[#3b28c7]"
                  aria-hidden
                />
              </StatusBadge>
              <h1 className="text-[1.65rem] font-semibold tracking-tight text-gray-900">
                {openFinancePending ? 'Waiting for your bank' : 'Confirming payment'}
              </h1>
              <p className="mx-auto mt-2 max-w-sm text-[15px] leading-relaxed text-gray-500">
                {openFinancePending
                  ? 'Approve the transfer in your bank app. This can take a few minutes.'
                  : 'We are verifying the charge with the payment provider.'}
              </p>
              <p className="mt-6 text-xs leading-relaxed text-gray-400">
                {openFinancePending
                  ? 'Keep this page open. Do not start a second payment.'
                  : 'Keep this window open until you see a confirmation.'}
              </p>
            </div>
          ) : showWaitingTimeout ? (
            <div className="text-center">
              <StatusBadge tone="warn">
                <ExclamationCircleIcon className="h-8 w-8" aria-hidden />
              </StatusBadge>
              <h1 className="text-[1.65rem] font-semibold tracking-tight text-gray-900">
                {openFinancePending ? 'Still waiting for your bank' : 'Still confirming'}
              </h1>
              <p className="mx-auto mt-2 mb-7 max-w-sm text-[15px] leading-relaxed text-gray-500">
                {openFinancePending
                  ? 'The bank has not finished this transfer yet. If you already approved it, wait a bit longer. Otherwise try again on the same link.'
                  : 'We have not received a final confirmation yet. You can wait a bit longer or try again.'}
              </p>
              <div className="flex flex-col gap-2.5">
                {paymentId ? (
                  <Link to={`/payment/${paymentId}?fresh=1`} className={PRIMARY_BTN}>
                    Try again
                  </Link>
                ) : null}
                <button
                  type="button"
                  className={SECONDARY_BTN}
                  onClick={() => setKeepWaitingKey((n) => n + 1)}
                >
                  Keep waiting
                </button>
              </div>
            </div>
          ) : showSuccess ? (
            <div className="text-center">
              <StatusBadge tone="success">
                <CheckCircleIcon className="h-8 w-8" strokeWidth={1.8} aria-hidden />
              </StatusBadge>
              <p className="text-xs font-semibold uppercase tracking-[0.18em] text-emerald-600">
                Payment received
              </p>
              <h1 className="mt-1.5 text-[1.85rem] font-semibold tracking-tight text-gray-900">
                Thank you
              </h1>
              <p className="mt-2 text-[15px] leading-relaxed text-gray-500">
                Your payment has been received successfully.
              </p>

              {amountLabel ? (
                <div className="mt-6 rounded-2xl border border-gray-100 bg-gray-50/80 px-5 py-4 text-left">
                  <div className="flex items-baseline justify-between gap-4">
                    <span className="text-sm text-gray-500">Amount paid</span>
                    <span className="text-[1.65rem] font-semibold tracking-tight text-gray-900">
                      {amountLabel}
                    </span>
                  </div>
                  {statusData?.description ? (
                    <p className="mt-2 truncate text-sm text-gray-600">{statusData.description}</p>
                  ) : null}
                  <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 border-t border-gray-200/80 pt-3 text-xs text-gray-500">
                    {paidAtLabel ? <span>{paidAtLabel}</span> : null}
                    {invoiceNumber ? <span>Invoice #{invoiceNumber}</span> : null}
                  </div>
                </div>
              ) : null}

              <div className="mt-6 space-y-2.5">
                {taxReceiptHref ? (
                  <a
                    href={taxReceiptHref}
                    target="_blank"
                    rel="noopener noreferrer"
                    className={PRIMARY_BTN}
                  >
                    <DocumentTextIcon className="h-5 w-5" aria-hidden />
                    {invoiceNumber ? `View invoice #${invoiceNumber}` : 'View tax invoice'}
                    <ArrowTopRightOnSquareIcon className="h-4 w-4 opacity-80" aria-hidden />
                  </a>
                ) : invoicePreparing ? (
                  <div className="inline-flex w-full items-center justify-center gap-2 rounded-full border border-gray-200 bg-white px-4 py-3 text-sm text-gray-500">
                    <span
                      className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-gray-200 border-t-[#3b28c7]"
                      aria-hidden
                    />
                    Preparing your tax invoice…
                  </div>
                ) : null}
              </div>

              {confirmationEmailSent ? (
                <p className="mt-5 inline-flex items-center gap-2 text-sm text-gray-600">
                  <EnvelopeIcon className="h-4 w-4 text-[#3b28c7]" aria-hidden />
                  A confirmation was sent to your email
                </p>
              ) : null}

              <p className="mt-6 flex items-center justify-center gap-1.5 text-xs text-gray-400">
                <ShieldCheckIcon className="h-3.5 w-3.5" aria-hidden />
                You can safely close this window
              </p>
            </div>
          ) : showCancelled ? (
            <div className="text-center">
              <StatusBadge tone="cancel">
                <XCircleIcon className="h-8 w-8" aria-hidden />
              </StatusBadge>
              <h1 className="text-[1.65rem] font-semibold tracking-tight text-gray-900">
                {cancelledCopy.title}
              </h1>
              <p className="mx-auto mt-2 mb-6 max-w-sm text-[15px] leading-relaxed text-gray-500">
                {cancelledCopy.explanation}
              </p>
              {cancelledCopy.actions.length > 0 ? (
                <ul className="mb-7 space-y-2 text-left text-sm text-gray-600">
                  {cancelledCopy.actions.map((action) => (
                    <li key={action} className="flex gap-2">
                      <span className="mt-2 h-1 w-1 shrink-0 rounded-full bg-gray-400" />
                      <span>{action}</span>
                    </li>
                  ))}
                </ul>
              ) : null}
              {paymentId ? (
                <Link to={`/payment/${paymentId}?fresh=1`} className={PRIMARY_BTN}>
                  Back to payment
                </Link>
              ) : null}
            </div>
          ) : urlSessionExpired ? (
            <div className="py-6 text-center">
              <StatusBadge tone="wait">
                <span
                  className="h-7 w-7 animate-spin rounded-full border-[3px] border-violet-200 border-t-[#3b28c7]"
                  aria-hidden
                />
              </StatusBadge>
              <p className="text-sm text-gray-500">Refreshing checkout…</p>
            </div>
          ) : sessionExpired ? (
            <CheckoutSessionExpiredCard
              retryHref={paymentId ? `/payment/${paymentId}?fresh=1` : undefined}
            />
          ) : showFailed ? (
            <div className="text-center">
              <StatusBadge tone="warn">
                <ExclamationCircleIcon className="h-8 w-8" aria-hidden />
              </StatusBadge>
              <h1 className="text-[1.65rem] font-semibold tracking-tight text-gray-900">
                {failureCopy.title}
              </h1>
              <p className="mx-auto mt-2 mb-6 max-w-sm text-[15px] leading-relaxed text-gray-500">
                {failureCopy.explanation}
              </p>
              {failureCopy.actions.length > 0 ? (
                <ul className="mb-7 space-y-2 text-left text-sm text-gray-600">
                  {failureCopy.actions.map((action) => (
                    <li key={action} className="flex gap-2">
                      <span className="mt-2 h-1 w-1 shrink-0 rounded-full bg-gray-400" />
                      <span>{action}</span>
                    </li>
                  ))}
                </ul>
              ) : null}
              {paymentId && statusData?.status !== 'paid' ? (
                <Link to={`/payment/${paymentId}?fresh=1`} className={PRIMARY_BTN}>
                  Try again
                </Link>
              ) : null}
            </div>
          ) : null}
        </ResultCard>
      </main>
      <PortalFooter tone="gray" logoSrc="/DPL-LOGO1.png" className="max-lg:!mt-10 lg:!mt-0" />
    </div>
  );
};

export default PaymentResultPage;

export const PaymentSuccessPage = () => <PaymentResultPage variant="success" />;
export const PaymentFailedPage = () => <PaymentResultPage variant="failed" />;
export const PaymentCancelledPage = () => <PaymentResultPage variant="cancelled" />;
