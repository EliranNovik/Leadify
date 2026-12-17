import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { useParams, useNavigate, useSearchParams } from 'react-router-dom';
import { supabase } from '../lib/supabase';
import { createPelecardPaymentSession, fetchBillingContact, fetchPaymentStatus } from '../lib/pelecardPaymentApi';
import PelecardCheckoutFrame from '../components/PelecardCheckoutFrame';
import PaymentSummaryCard, {
  type PaymentSummaryData,
} from '../components/payment/PaymentSummaryCard';
import PaymentSummaryGradientDecor from '../components/payment/PaymentSummaryGradientDecor';
import PortalFooter from './portal/components/PortalFooter';
import PublicPageContactButtons from '../components/public/PublicPageContactButtons';
import {
  currencyInputFromLegacyProforma,
  currencyInputFromNewPayment,
  fetchProformaExchangeRateInfo,
  lockedBoiChargeFromPaymentLinkRow,
  type ProformaExchangeRateInfo,
} from '../lib/proformaExchangeRate';
import { isLegacyPaymentLinkRow } from '../lib/paymentLinkLeadRef';
import { ensurePelecardClientSecureScript } from '../lib/pelecardWalletSetup';
import { runPelecardWalletDiagnostics } from '../lib/pelecardWalletDiagnostics';
import PaymentWalletDebugPanel from '../components/payment/PaymentWalletDebugPanel';
import { resolvePaymentPlanContact } from '../lib/resolvePaymentPlanContact';
import toast from 'react-hot-toast';
import { FaApple, FaGoogle } from 'react-icons/fa';
import {
  CheckCircleIcon,
  CreditCardIcon,
  ExclamationCircleIcon,
  ShieldCheckIcon,
} from '@heroicons/react/24/outline';
import { normalizePaymentLinkAmounts } from '../lib/paymentPageUtils';
import { isPelecardInFlightDuplicateCode } from '../lib/pelecardErrors';
import { paymentOrderLabel } from '../lib/paymentPlanOrderLabel';
import {
  applyCheckoutSnapshotToPaymentLink,
  checkoutSnapshotFromLegacyPlanRow,
  checkoutSnapshotFromNewPlanRow,
} from '../lib/paymentLinkPlanSnapshot';

const PAGE_BG_STYLE: React.CSSProperties = {
  background: '#f3f4f6',
};

const SUMMARY_GRADIENT_STYLE: React.CSSProperties = {
  background: 'linear-gradient(165deg, #7e22ce 0%, #a21caf 45%, #db2777 72%, #e11d48 100%)',
};

const CHECKOUT_FIRM_LOGO = '/DPLOGO1.png';

/** Gradient panel — credit card illustration from /public */
const CHECKOUT_DESKTOP_FOOTER_IMAGE = '/ChatGPT Image May 26, 2026, 09_41_00 AM.png';

const CHECKOUT_CARD_IMAGE_CLASS =
  'mt-12 w-full max-w-[520px] sm:max-w-[560px] xl:max-w-[600px] h-auto object-contain pointer-events-none select-none lg:mt-auto lg:pt-10';

function CheckoutCardImage() {
  return (
    <img
      src={encodeURI(CHECKOUT_DESKTOP_FOOTER_IMAGE)}
      alt=""
      className={CHECKOUT_CARD_IMAGE_CLASS}
      draggable={false}
    />
  );
}

function CheckoutSummaryLogo({ className = '' }: { className?: string }) {
  return (
    <img
      src={CHECKOUT_FIRM_LOGO}
      alt="Decker Pex & Co. Law Offices"
      className={`h-10 w-auto object-contain sm:h-11 xl:h-12 ${className}`.trim()}
      draggable={false}
    />
  );
}

function CheckoutSummaryHeading({ summary }: { summary?: PaymentSummaryData | null }) {
  if (!summary) return null;
  return (
    <p className="text-base text-white/90 mb-4 lg:mb-6 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-left">
      <span className="text-[17px] font-semibold text-white/80">Case #{summary.caseNumber}</span>
      <span className="text-white/60" aria-hidden>
        ·
      </span>
      <span className="text-[17px] font-semibold text-white/80">{summary.clientName}</span>
    </p>
  );
}

function CheckoutSecureNote({ className = '' }: { className?: string }) {
  return (
    <p
      className={`flex w-full items-start gap-2 text-left text-[11px] leading-relaxed text-white/75 ${className}`.trim()}
    >
      <ShieldCheckIcon
        className="mt-0.5 h-4 w-4 shrink-0 text-emerald-300/90"
        strokeWidth={2}
        aria-hidden
      />
      <span>Processed securely by Pelecard. Card details are not stored on our servers.</span>
    </p>
  );
}

function CheckoutPaymentMethodIcons({ className = '' }: { className?: string }) {
  const badgeClass =
    'inline-flex items-center gap-1.5 rounded-full bg-white/15 px-2.5 py-1 text-[11px] font-semibold text-white/90 backdrop-blur-sm';
  return (
    <div
      className={`flex w-full flex-wrap items-center gap-2 ${className}`.trim()}
      aria-label="Accepted payment methods"
    >
      <span className={badgeClass}>
        <FaApple className="h-3.5 w-3.5 shrink-0" aria-hidden />
        Apple Pay
      </span>
      <span className={badgeClass}>
        <FaGoogle className="h-3.5 w-3.5 shrink-0" aria-hidden />
        Google Pay
      </span>
      <span className={badgeClass}>
        <CreditCardIcon className="h-3.5 w-3.5 shrink-0" aria-hidden />
        Pelecard
      </span>
    </div>
  );
}

interface PaymentLink {
  id: string;
  secure_token?: string;
  amount: number;
  vat_amount: number;
  total_amount: number;
  currency: string;
  description: string;
  status: string;
  expires_at: string;
  payment_plan_id: number;
  plan_contact_id?: number | null;
  client_id: string | null;
  legacy_id?: number | null;
  is_legacy_payment_plan?: boolean;
  leads?: {
    lead_number?: string;
    topic?: string;
    name?: string;
    email?: string;
    phone?: string;
  };
  paid_at?: string | null;
  rate?: number | string | null;
  pelecard_raw_response?: {
    pelecardCharge?: {
      rateToIls?: number;
      rateDate?: string | null;
      chargeTotalNis?: number;
      lockedAt?: string | null;
      rateCreatedAt?: string | null;
    };
  } | null;
  payment_plans?: {
    payment_order?: string | number | null;
    currency?: string | null;
    currency_id?: number | string | null;
    client_id?: number | string | null;
    paid?: boolean | null;
    paid_at?: string | null;
    value?: number | string | null;
    value_vat?: number | string | null;
    due_date?: string | null;
  };
  legacy_payment_plan?: {
    order?: number | string | null;
    currency_id?: number | string | null;
    client_id?: number | string | null;
    actual_date?: string | null;
    value?: number | string | null;
    vat_value?: number | string | null;
    date?: string | null;
    accounting_currencies?: { name?: string | null; iso_code?: string | null } | null;
  } | null;
}

function isLegacyPaymentLink(link: PaymentLink): boolean {
  return isLegacyPaymentLinkRow(link);
}

function isLegacyPlanPaid(plan: PaymentLink['legacy_payment_plan']): boolean {
  return Boolean(plan?.actual_date);
}

function overlayCheckoutFromPlanRow(link: PaymentLink): PaymentLink {
  if (isPaymentComplete(link)) return link;
  const snapshot = isLegacyPaymentLink(link)
    ? checkoutSnapshotFromLegacyPlanRow(link.legacy_payment_plan)
    : checkoutSnapshotFromNewPlanRow(link.payment_plans);
  if (!snapshot || snapshot.paid) return link;
  if (snapshot.totalAmount <= 0 && (Number(link.total_amount) || 0) > 0) return link;
  return applyCheckoutSnapshotToPaymentLink(link, snapshot);
}

function getCurrencySymbol(currency: string | undefined) {
  if (!currency) return '₪';
  if (currency === 'USD' || currency === '$') return '$';
  if (currency === '₪' || currency === 'ILS' || currency === 'NIS' || currency === '?') return '₪';
  if (currency === 'EUR' || currency === '€') return '€';
  if (currency === 'GBP' || currency === '£') return '£';
  return currency;
}

function isPaymentComplete(paymentLink: PaymentLink): boolean {
  if (paymentLink.status === 'paid') return true;
  if (isLegacyPaymentLink(paymentLink)) {
    return isLegacyPlanPaid(paymentLink.legacy_payment_plan);
  }
  return paymentLink.payment_plans?.paid === true;
}

function getPaymentPaidAt(paymentLink: PaymentLink): string | null {
  if (paymentLink.paid_at) return paymentLink.paid_at;
  if (isLegacyPaymentLink(paymentLink)) {
    return paymentLink.legacy_payment_plan?.actual_date ?? null;
  }
  return paymentLink.payment_plans?.paid_at ?? null;
}

function formatPaidDate(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return d.toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  });
}

function PaymentDoneStamp({ paidAt }: { paidAt: string | null }) {
  const dateLabel = formatPaidDate(paidAt);

  return (
    <div
      className="mt-5 inline-flex max-w-[280px] -rotate-6 origin-left"
      role="status"
      aria-label={dateLabel ? `Payment done on ${dateLabel}` : 'Payment done'}
    >
      <div className="relative rounded-xl border-[3px] border-dashed border-emerald-200/90 bg-emerald-500/15 px-5 py-3.5 shadow-[0_10px_30px_-12px_rgba(16,185,129,0.55)] backdrop-blur-[2px]">
        <div className="absolute inset-1 rounded-lg border border-emerald-100/30 pointer-events-none" />
        <div className="relative flex items-center gap-3">
          <CheckCircleIcon className="h-8 w-8 shrink-0 text-emerald-100" strokeWidth={1.75} />
          <div className="text-left">
            <p className="text-[13px] font-extrabold uppercase tracking-[0.28em] text-emerald-50 leading-none">
              Payment done
            </p>
            {dateLabel ? (
              <p className="mt-1.5 text-[11px] font-semibold uppercase tracking-[0.14em] text-emerald-100/90">
                {dateLabel}
              </p>
            ) : (
              <p className="mt-1.5 text-[11px] font-medium text-emerald-100/80">Completed</p>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

const PaymentPage: React.FC<{
  kioskMode?: boolean;
  tokenOverride?: string;
  onKioskComplete?: () => void;
}> = ({ kioskMode = false, tokenOverride, onKioskComplete }) => {
  const debugPaymentRenderStart = performance.now();
  // #region agent log
  const debugPaymentSlowLogs = useRef(0);
  useEffect(() => {
    const ms = Math.round(performance.now() - debugPaymentRenderStart);
    const first = debugPaymentSlowLogs.current === 0;
    if ((first || ms > 80) && debugPaymentSlowLogs.current < 8) {
      debugPaymentSlowLogs.current += 1;
      fetch('http://127.0.0.1:7749/ingest/9c9678ba-e2f1-4674-912c-04bfd28cdf03',{method:'POST',headers:{'Content-Type':'application/json','X-Debug-Session-Id':'c66c1d'},body:JSON.stringify({sessionId:'c66c1d',hypothesisId:'H17',location:'PaymentPage.tsx:render',message:'payment page render',data:{ms,path:window.location.pathname},timestamp:Date.now()})}).catch(()=>{});
    }
  });
  // #endregion
  const { token: routeToken } = useParams<{ token: string }>();
  const token = tokenOverride ?? routeToken;
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const walletDebug = searchParams.get('walletDebug') === '1';
  const forceFreshSession = searchParams.get('fresh') === '1';

  const [paymentLink, setPaymentLink] = useState<PaymentLink | null>(null);
  const [loading, setLoading] = useState(true);
  const [paymentUrl, setPaymentUrl] = useState<string | null>(null);
  const [sessionLoading, setSessionLoading] = useState(false);
  const [sessionError, setSessionError] = useState<string | null>(null);
  const [pageError, setPageError] = useState<string | null>(null);
  const [checkoutSessionExpired, setCheckoutSessionExpired] = useState(false);
  const [checkoutGeneration, setCheckoutGeneration] = useState(0);
  const sessionStartedAtRef = useRef(0);
  const expiredRenewalsRef = useRef(0);
  const lastAutoRenewAtRef = useRef(0);
  /** Share one in-flight create-session call (StrictMode double-mount / rapid retries). */
  const sessionLoadPromiseRef = useRef<Promise<void> | null>(null);
  const [openFinancePending, setOpenFinancePending] = useState(false);
  const [exchangeInfo, setExchangeInfo] = useState<ProformaExchangeRateInfo | null>(null);
  const [exchangeLoading, setExchangeLoading] = useState(false);

  useEffect(() => {
    const fetchPaymentLink = async () => {
      if (!token) {
        toast.error('Invalid payment link');
        return;
      }

      try {
        const { data, error } = await supabase
          .from('payment_links')
          .select('*')
          .eq('secure_token', token)
          .maybeSingle();

        if (error || !data) {
          console.error('Error fetching payment link:', error);
          setPageError('Payment link not found or invalid');
          return;
        }

        let enriched: PaymentLink = data as PaymentLink;

        if (enriched.client_id) {
          const { data: leadRow } = await supabase
            .from('leads')
            .select('lead_number, topic, name, email, phone, currency_id, proposal_currency, balance_currency')
            .eq('id', enriched.client_id)
            .maybeSingle();
          if (leadRow) {
            enriched = { ...enriched, leads: leadRow };
          }
        } else if (enriched.legacy_id) {
          const { data: legacyLead } = await supabase
            .from('leads_lead')
            .select('id, name, email, phone, topic')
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
              },
            };
          }
        }

        if (isLegacyPaymentLink(enriched) && enriched.payment_plan_id) {
          const { data: legacyPlan, error: legacyPlanError } = await supabase
            .from('finances_paymentplanrow')
            .select(`
              id,
              order,
              client_id,
              currency_id,
              actual_date,
              value,
              vat_value,
              date,
              accounting_currencies!finances_paymentplanrow_currency_id_fkey (
                name,
                iso_code
              )
            `)
            .eq('id', enriched.payment_plan_id)
            .maybeSingle();

          if (legacyPlanError) {
            console.error('Error fetching legacy payment plan:', legacyPlanError);
          } else if (legacyPlan) {
            const currencies = legacyPlan.accounting_currencies;
            const currencyRow = Array.isArray(currencies) ? currencies[0] : currencies;
            enriched = {
              ...enriched,
              legacy_payment_plan: {
                ...legacyPlan,
                accounting_currencies: currencyRow ?? null,
              },
            };
          }
        } else if (enriched.payment_plan_id) {
          const { data: planRow, error: planError } = await supabase
            .from('payment_plans')
            .select('payment_order, currency, currency_id, client_id, paid, paid_at, value, value_vat, due_date')
            .eq('id', enriched.payment_plan_id)
            .maybeSingle();

          if (planError) {
            console.error('Error fetching payment plan:', planError);
          } else if (planRow) {
            enriched = { ...enriched, payment_plans: planRow };
          }
        }

        // Billing contact from backend (service role) — anon cannot read leads_contact via Supabase RLS.
        try {
          const billing = await fetchBillingContact(token);
          if (billing.success && (billing.name || billing.email || billing.phone)) {
            enriched = {
              ...enriched,
              leads: {
                ...(enriched.leads || {}),
                name: billing.name || enriched.leads?.name || '',
                email: billing.email || enriched.leads?.email || '',
                phone: billing.phone || enriched.leads?.phone || '',
              },
            };
          } else {
            const leadId = isLegacyPaymentLink(enriched)
              ? enriched.legacy_id ?? null
              : enriched.client_id ?? null;
            const clientId =
              enriched.plan_contact_id != null
                ? Number(enriched.plan_contact_id)
                : isLegacyPaymentLink(enriched)
                  ? enriched.legacy_payment_plan?.client_id ?? null
                  : enriched.payment_plans?.client_id ?? null;

            const resolved = await resolvePaymentPlanContact({
              leadId,
              clientId,
              clientNameFallback:
                enriched.description?.split(' - ')[1]?.split(' (#')[0]?.trim() ||
                enriched.leads?.name ||
                null,
              leadNameFallback: enriched.leads?.name || null,
            });

            enriched = {
              ...enriched,
              leads: {
                ...(enriched.leads || {}),
                name: resolved.name,
                email: resolved.email,
                phone: resolved.phone,
              },
            };
          }
        } catch (err) {
          console.warn('[PaymentPage] billing contact resolution failed:', err);
        }

        const paymentComplete = isPaymentComplete(enriched);
        const checkoutLink = overlayCheckoutFromPlanRow(enriched);

        if (paymentComplete) {
          setPaymentLink(enriched);
          return;
        }

        setPaymentLink(checkoutLink);
      } catch (error) {
        console.error('Error:', error);
        toast.error('Failed to load payment information');
      } finally {
        setLoading(false);
      }
    };

    fetchPaymentLink();
  }, [token, kioskMode, navigate]);

  const loadCheckoutExchange = useCallback(
    async (options?: { forceBoiRefresh?: boolean }) => {
      if (!paymentLink) {
        setExchangeInfo(null);
        return;
      }

      const paid = isPaymentComplete(paymentLink);
      setExchangeLoading(true);
      try {
        const amounts = normalizePaymentLinkAmounts({
          subtotal: Number(paymentLink.amount) || 0,
          vat: Number(paymentLink.vat_amount) || 0,
          total: Number(paymentLink.total_amount) || 0,
        });
        const info = await fetchProformaExchangeRateInfo({
          currency: isLegacyPaymentLink(paymentLink)
            ? currencyInputFromLegacyProforma({
                currency_id: paymentLink.legacy_payment_plan?.currency_id ?? null,
                currency_code:
                  paymentLink.legacy_payment_plan?.accounting_currencies?.name ||
                  paymentLink.currency,
              })
            : currencyInputFromNewPayment(
                {
                  currency: paymentLink.currency,
                  currency_id: paymentLink.payment_plans?.currency_id ?? null,
                },
                paymentLink.payment_plans?.currency,
              ),
          paid,
          paidAt: getPaymentPaidAt(paymentLink),
          subtotal: amounts.subtotal,
          vat: amounts.vat,
          total: amounts.total,
          paymentPlanId: paid ? paymentLink.payment_plan_id : null,
          lockedBoiCharge: paid ? lockedBoiChargeFromPaymentLinkRow(paymentLink) : null,
          useLatestBoiForUnpaid: !paid,
          forceLatestBoiRefresh: options?.forceBoiRefresh ?? !paid,
        });
        setExchangeInfo(info);
      } catch (err) {
        console.error('[PaymentPage] exchange rate:', err);
        setExchangeInfo(null);
      } finally {
        setExchangeLoading(false);
      }
    },
    [paymentLink],
  );

  useEffect(() => {
    void loadCheckoutExchange();
  }, [loadCheckoutExchange]);

  /** Pelecard Apple Pay / Google Pay: parent page must load ClientSecureV2 + host Apple domain file. */
  useEffect(() => {
    ensurePelecardClientSecureScript();
  }, []);

  useEffect(() => {
    if (!walletDebug) return;
    const timer = window.setTimeout(() => {
      void runPelecardWalletDiagnostics();
    }, 800);
    return () => window.clearTimeout(timer);
  }, [walletDebug]);

  const isAlreadyPaid = paymentLink ? isPaymentComplete(paymentLink) : false;
  const paidAt = paymentLink ? getPaymentPaidAt(paymentLink) : null;
  const checkoutPaymentRef = useRef<HTMLDivElement | null>(null);

  const scrollToCheckoutPayment = useCallback(() => {
    checkoutPaymentRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, []);

  const canPay = Boolean(paymentLink && !isAlreadyPaid);

  useEffect(() => {
    setPaymentUrl(null);
    setSessionError(null);
    setCheckoutSessionExpired(false);
    setOpenFinancePending(false);
  }, [token, kioskMode]);

  const loadPelecardSession = useCallback(
    async (options?: { forceNew?: boolean }) => {
      if (!token || !paymentLink || !canPay) return;
      if (sessionLoadPromiseRef.current) {
        await sessionLoadPromiseRef.current;
        return;
      }

      const run = async () => {
        setSessionLoading(true);
        setSessionError(null);
        setCheckoutSessionExpired(false);
        sessionStartedAtRef.current = Date.now();

        try {
          // Backend ignores aggressive forceNew within a short cooldown to avoid 0311 races.
          const forceNew = Boolean(options?.forceNew ?? forceFreshSession);
          const result = await createPelecardPaymentSession(token, { forceNew });
          if (result.alreadyPaid || result.status === 'paid') {
            if (kioskMode) {
              onKioskComplete?.();
              return;
            }
            navigate(`/payment/success?paymentId=${encodeURIComponent(token)}`);
            return;
          }
          if (result.openFinancePending) {
            if (!kioskMode) {
              navigate(`/payment/success?paymentId=${encodeURIComponent(token)}&confirming=1`);
              return;
            }
          }
          if (!result.success || !result.paymentUrl) {
            throw new Error(result.error || 'Failed to create payment session');
          }
          await ensurePelecardClientSecureScript();
          sessionStartedAtRef.current = Date.now();
          setCheckoutSessionExpired(false);
          setCheckoutGeneration((n) => n + 1);
          setPaymentUrl(result.paymentUrl);
          setOpenFinancePending(Boolean(result.openFinancePending));
          await loadCheckoutExchange({ forceBoiRefresh: !result.reusedSession });
          if (forceFreshSession) {
            setSearchParams(
              (prev) => {
                const next = new URLSearchParams(prev);
                next.delete('fresh');
                return next;
              },
              { replace: true },
            );
          }
        } catch (error) {
          console.error('[Pelecard] Session error:', error);
          const raw = error instanceof Error ? error.message : 'Could not start payment';
          setSessionError(raw);
        } finally {
          setSessionLoading(false);
        }
      };

      const promise = run().finally(() => {
        if (sessionLoadPromiseRef.current === promise) {
          sessionLoadPromiseRef.current = null;
        }
      });
      sessionLoadPromiseRef.current = promise;
      await promise;
    },
    [
      token,
      paymentLink,
      canPay,
      forceFreshSession,
      navigate,
      loadCheckoutExchange,
      setSearchParams,
      kioskMode,
      onKioskComplete,
    ],
  );

  const startCheckout = useCallback(() => {
    scrollToCheckoutPayment();
  }, [scrollToCheckoutPayment]);

  const renewExpiredCheckout = useCallback(() => {
    const now = Date.now();
    if (now - lastAutoRenewAtRef.current < 8000) return false;
    // Cap is for this visit. Do not clear it when a new iframe stays up for a minute:
    // Pelecard sessions last ~10 minutes, so that reset minted a new session forever.
    if (expiredRenewalsRef.current >= 4) return false;
    // Do not force a brand-new init while the current iframe is still young.
    if (now - sessionStartedAtRef.current < 60_000) return false;
    expiredRenewalsRef.current += 1;
    lastAutoRenewAtRef.current = now;
    void loadPelecardSession({ forceNew: true });
    return true;
  }, [loadPelecardSession]);

  useEffect(() => {
    if (!canPay) {
      setPaymentUrl(null);
      return;
    }
    loadPelecardSession();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token, canPay]);

  useEffect(() => {
    if (!token || !paymentUrl || sessionLoading || !canPay || checkoutSessionExpired) return;

    let cancelled = false;
    let failedStreak = 0;
    const poll = async () => {
      const data = await fetchPaymentStatus(token);
      if (cancelled || !data.success) return;
      const sessionCreatedMs = data.sessionCreatedAt ? Date.parse(data.sessionCreatedAt) : NaN;
      const expiryBelongsToThisIframe =
        Number.isFinite(sessionCreatedMs) &&
        sessionCreatedMs >= sessionStartedAtRef.current - 2000;
      // Trust the backend hosted-session flag only. A leftover Pelecard 301 from the
      // previous iframe must not hide a checkout that was just minted via Try again.
      if (expiryBelongsToThisIframe && data.sessionExpired) {
        failedStreak = 0;
        setCheckoutSessionExpired(true);
        return;
      }
      if (data.openFinancePending) {
        setOpenFinancePending(true);
      }
      if (data.status === 'paid') {
        failedStreak = 0;
        if (kioskMode) {
          onKioskComplete?.();
          return;
        }
        navigate(`/payment/success?paymentId=${encodeURIComponent(token)}`);
      } else if (data.status === 'failed') {
        // 0311 = request already in process — keep confirming, never dump raw Pelecard text.
        if (isPelecardInFlightDuplicateCode(data.pelecard_status_code)) {
          failedStreak = 0;
          if (!kioskMode) {
            navigate(
              `/payment/success?paymentId=${encodeURIComponent(token)}&confirming=1&reason=in_progress`,
            );
          }
          return;
        }
        // Avoid racing a soft Pelecard ErrorURL — require two consecutive failed polls.
        failedStreak += 1;
        if (failedStreak < 2) return;
        if (kioskMode) return;
        const qs = new URLSearchParams({
          paymentId: token,
          ...(data.pelecard_status_code
            ? { pelecardStatus: data.pelecard_status_code }
            : {}),
        });
        navigate(`/payment/failed?${qs.toString()}`);
      } else if (data.status === 'cancelled') {
        failedStreak = 0;
        if (kioskMode) return;
        navigate(`/payment/cancelled?paymentId=${encodeURIComponent(token)}`);
      } else {
        failedStreak = 0;
      }
    };

    const interval = window.setInterval(poll, 2500);
    poll();
    return () => {
      cancelled = true;
      window.clearInterval(interval);
    };
  }, [token, paymentUrl, sessionLoading, canPay, checkoutSessionExpired, navigate, kioskMode, onKioskComplete]);

  /** Mobile: start at summary; avoid restored scroll hiding it. */
  useEffect(() => {
    if (!paymentLink) return;
    window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
  }, [paymentLink, paymentUrl]);

  const summaryData = useMemo(() => {
    if (!paymentLink) return null;
    const serviceLabel =
      paymentOrderLabel(paymentLink.payment_plans?.payment_order) ||
      paymentOrderLabel(paymentLink.legacy_payment_plan?.order) ||
      paymentLink.description?.split(' - ')[0]?.trim() ||
      'Payment';
    const amounts = normalizePaymentLinkAmounts({
      subtotal: Number(paymentLink.amount) || 0,
      vat: Number(paymentLink.vat_amount) || 0,
      total: Number(paymentLink.total_amount) || 0,
    });
    return {
      service: serviceLabel,
      clientName:
        paymentLink.leads?.name ||
        paymentLink.description?.split(' - ')[1]?.split(' (#')[0]?.trim() ||
        'Client',
      caseNumber: paymentLink.leads?.lead_number || '—',
      topic: paymentLink.leads?.topic?.trim() ? paymentLink.leads.topic : '--',
      currencySymbol: getCurrencySymbol(paymentLink.currency),
      subtotal: amounts.subtotal,
      vat: amounts.vat,
      total: amounts.total,
    };
  }, [paymentLink]);

  if (loading) {
    return (
      <div
        className={`flex flex-col overflow-hidden ${kioskMode ? 'h-full min-h-full' : 'h-screen'}`}
        style={PAGE_BG_STYLE}
      >
        <div className="flex-1 flex items-center justify-center px-6">
          <div className="bg-white rounded-2xl shadow-lg border border-gray-200 px-8 py-10 text-center">
            <span className="loading loading-spinner loading-lg text-primary" />
            <p className="mt-4 text-gray-600">Loading payment details…</p>
          </div>
        </div>
      </div>
    );
  }

  if (!paymentLink && pageError) {
    return (
      <div className="payment-page min-h-screen flex flex-col" style={PAGE_BG_STYLE}>
        <div className="flex-1 flex items-center justify-center px-6">
          <div className="bg-white rounded-2xl shadow-lg border border-gray-200 p-8 max-w-md w-full text-center">
            <ExclamationCircleIcon className="w-14 h-14 text-amber-500 mx-auto mb-4" />
            <h2 className="text-xl font-bold text-gray-900 mb-2">Unable to load payment</h2>
            <p className="text-gray-600 mb-6">{pageError}</p>
          </div>
        </div>
        <PortalFooter tone="gray" logoSrc="/DPL-LOGO1.png" mobileNeedHelp />
      </div>
    );
  }

  if (!paymentLink) {
    return (
      <div className="payment-page min-h-screen flex flex-col" style={PAGE_BG_STYLE}>
        <div className="flex-1 flex items-center justify-center px-6">
          <div className="bg-white rounded-2xl shadow-lg border border-gray-200 p-8 max-w-md w-full text-center">
            <ExclamationCircleIcon className="w-14 h-14 text-amber-500 mx-auto mb-4" />
            <h2 className="text-xl font-bold text-gray-900 mb-2">Payment link not found</h2>
            <p className="text-gray-600">
              This link is invalid, expired, or has already been used.
            </p>
          </div>
        </div>
        <PortalFooter tone="gray" logoSrc="/DPL-LOGO1.png" mobileNeedHelp />
      </div>
    );
  }

  return (
    <div className={kioskMode ? 'kiosk-payment-root bg-white' : 'payment-page bg-white lg:bg-gray-100'}>
      {/* Desktop: summary + payment fill the viewport; footer sits below. */}
      <div
        className={`flex flex-col lg:flex-row overflow-x-hidden ${
          kioskMode
            ? 'lg:items-start'
            : 'max-lg:min-h-0 lg:h-[100dvh] lg:min-h-[100dvh] lg:overflow-hidden lg:gap-1.5 lg:p-1.5'
        }`}
      >
      <div
        className={`hidden lg:flex lg:w-[38%] xl:w-[36%] lg:shrink-0 ${
          kioskMode ? 'lg:p-1.5' : 'lg:self-stretch lg:min-h-0 lg:h-full'
        }`}
      >
        <aside
          className={`relative flex flex-col w-full text-white overflow-hidden rounded-2xl shadow-sm ${
            kioskMode ? '' : 'flex-1 h-full min-h-0 overflow-y-auto'
          }`}
          style={SUMMARY_GRADIENT_STYLE}
        >
          <PaymentSummaryGradientDecor />
          <CheckoutSummaryLogo className="absolute top-4 left-6 xl:top-5 xl:left-8 z-10" />
          <div
            className={`relative flex flex-col items-center px-10 xl:px-12 py-10 xl:py-12 z-[1] ${
              kioskMode ? '' : 'flex-1 min-h-full'
            }`}
          >
          <div className={`flex w-full max-w-md flex-col text-left pt-14 xl:pt-16 ${kioskMode ? '' : 'flex-1'}`}>
          <div className={kioskMode ? 'flex flex-col' : 'flex flex-1 flex-col'}>
            <CheckoutSummaryHeading summary={summaryData} />
            {summaryData && (
              <PaymentSummaryCard
                summary={summaryData}
                exchangeInfo={exchangeInfo}
                exchangeLoading={exchangeLoading}
                variant="gradient"
              />
            )}
            <CheckoutCardImage />
            {isAlreadyPaid && <PaymentDoneStamp paidAt={paidAt} />}
          </div>
          <CheckoutSecureNote className="shrink-0 mt-6" />
          <CheckoutPaymentMethodIcons className="shrink-0 mt-3" />
          </div>
          </div>
        </aside>
      </div>

      <main
        className={`relative flex flex-col w-full bg-white ${
          kioskMode
            ? 'flex-1'
            : 'flex-1 max-lg:overflow-visible lg:min-h-0 lg:h-full lg:overflow-hidden lg:rounded-2xl lg:border lg:border-gray-100/80'
        }`}
      >
        <div
          className="lg:hidden shrink-0 relative mx-1.5 mt-1.5 mb-1.5 overflow-hidden rounded-3xl text-white px-4 pt-5 pb-4"
          style={SUMMARY_GRADIENT_STYLE}
        >
          <PaymentSummaryGradientDecor />
          <CheckoutSummaryLogo className="absolute top-3.5 left-5 z-10" />
          {!isAlreadyPaid ? (
            <button
              type="button"
              onClick={startCheckout}
              className="absolute top-3.5 right-3.5 z-20 inline-flex items-center gap-1.5 rounded-full bg-white px-3.5 py-1.5 text-sm font-semibold text-violet-800 shadow-sm transition hover:bg-white/90 active:scale-[0.98]"
            >
              <CreditCardIcon className="h-5 w-5 shrink-0" aria-hidden />
              Pay now
            </button>
          ) : null}
          <div className="relative z-[1] flex flex-col items-center px-1 pt-1 pb-1">
            <div className="w-full max-w-md text-left pt-14">
            <CheckoutSummaryHeading summary={summaryData} />
            {summaryData && (
              <PaymentSummaryCard
                summary={summaryData}
                exchangeInfo={exchangeInfo}
                exchangeLoading={exchangeLoading}
                variant="gradient"
              />
            )}
            {isAlreadyPaid ? <PaymentDoneStamp paidAt={paidAt} /> : null}
            <CheckoutSecureNote className="mt-4" />
            <CheckoutPaymentMethodIcons className="mt-3.5" />
            </div>
          </div>
        </div>

        <div
          ref={checkoutPaymentRef}
          className={`checkout-payment relative flex flex-col w-full max-w-4xl mx-auto px-4 sm:px-6 lg:max-w-none lg:mx-0 lg:px-5 xl:px-6 py-4 sm:py-6 lg:pt-3 lg:pb-2 max-lg:pb-8 ${
            kioskMode
              ? 'max-lg:shrink-0 lg:pb-6'
              : 'max-lg:shrink-0 max-lg:flex-none lg:flex-1 lg:min-h-0 lg:h-full'
          }`}
        >
          {isAlreadyPaid ? (
            <div className="flex flex-1 items-center justify-center rounded-2xl border border-gray-100 bg-gray-50/60 px-6 py-16 text-center">
              <div>
                <CheckCircleIcon className="mx-auto mb-3 h-10 w-10 text-emerald-500" />
                <p className="text-base font-semibold text-gray-900">Payment already completed</p>
                <p className="mt-2 text-sm text-gray-500">No further action is required.</p>
              </div>
            </div>
          ) : (
            <PelecardCheckoutFrame
              key={checkoutGeneration}
              paymentUrl={paymentUrl}
              loading={sessionLoading}
              error={sessionError}
              onRetry={() => {
                expiredRenewalsRef.current = 0;
                void loadPelecardSession({ forceNew: true });
              }}
              onAutoRenew={renewExpiredCheckout}
              sessionExpired={checkoutSessionExpired}
              disableAutoExpire={openFinancePending}
              onCheckoutNavigate={(path) => navigate(path)}
              title="Secure payment"
              fillColumn={!kioskMode}
              shellClassName={
                kioskMode
                  ? 'h-auto max-lg:h-auto lg:h-auto lg:min-h-0'
                  : 'max-lg:h-auto max-lg:flex-none lg:flex-1 lg:min-h-0 lg:h-full'
              }
            />
          )}
        </div>
      </main>
      </div>

      <PortalFooter
        tone="gray"
        logoSrc="/DPL-LOGO1.png"
        compact={kioskMode}
        mobileNeedHelp={!kioskMode}
        className={kioskMode ? 'shrink-0 !mt-10' : 'max-lg:!mt-10 lg:!mt-0'}
      />

      {!kioskMode ? (
        <div className="hidden md:block">
          <PublicPageContactButtons />
        </div>
      ) : null}
      {walletDebug && <PaymentWalletDebugPanel paymentUrl={paymentUrl} />}
    </div>
  );
};

export default PaymentPage;
