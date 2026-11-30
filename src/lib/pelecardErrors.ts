/** Normalize Pelecard numeric codes (`0311` / `311` / `0` → padded digits). */
export function normalizePelecardStatusCode(statusCode?: string | null): string {
  const raw = String(statusCode || '').trim();
  if (!raw) return '';
  if (/^\d+$/.test(raw)) {
    const trimmed = raw.replace(/^0+(?=\d)/, '') || '0';
    if (trimmed === '0') return '000';
    return trimmed.length <= 3 ? trimmed.padStart(3, '0') : trimmed;
  }
  return raw;
}

/** Pelecard codes that mean the hosted checkout iframe session timed out (not terminal permission errors). */
export function isPelecardSessionExpiredCode(statusCode?: string | null): boolean {
  const code = normalizePelecardStatusCode(statusCode);
  return code === '301' || code === '302';
}

/** Pelecard 000 (and 0 / 00) means the charge was approved — not a failure. */
export function isPelecardApprovedCode(statusCode?: string | null): boolean {
  const code = normalizePelecardStatusCode(statusCode);
  return code === '000';
}

/** Duplicate / in-flight request — not a card decline; charge may still complete. */
export function isPelecardInFlightDuplicateCode(statusCode?: string | null): boolean {
  const code = normalizePelecardStatusCode(statusCode);
  return code === '311' || code === '0311';
}

/** Terminal / acquirer permission — transaction type or CNP settings on the Pelecard terminal. */
export function isPelecardTerminalConfigCode(statusCode?: string | null): boolean {
  const code = normalizePelecardStatusCode(statusCode);
  return code === '113' || code === '303';
}

export interface PelecardFailureCopy {
  title: string;
  explanation: string;
  actions: string[];
}

type FailureCopyInput = {
  statusCode?: string | null;
  statusDescription?: string | null;
  urlReason?: string | null;
  variant?: 'success' | 'failed' | 'cancelled';
  /** Staff / history only — never enable on public payment pages. */
  allowRawDescription?: boolean;
};

function getPelecardInFlightCopy(): PelecardFailureCopy {
  return {
    title: 'Payment still processing',
    explanation:
      'A payment request is already in progress for this link. No second charge should be started yet.',
    actions: [
      'Wait a minute, then refresh this page in the same browser tab.',
      'Do not open the payment link in multiple tabs or press Pay again.',
      'Contact our office only if the status does not update after a few minutes.',
    ],
  };
}

/** User-facing title + explanation + next steps for a failed or incomplete payment. */
export function getPelecardFailureCopy(input: FailureCopyInput): PelecardFailureCopy {
  const code = normalizePelecardStatusCode(input.statusCode);
  const reason = (input.urlReason || '').trim();

  if (reason === 'server_error') {
    return {
      title: 'Could not confirm payment',
      explanation:
        'Your card may have been charged, but we could not save the confirmation in our system. Do not pay again until we verify the status.',
      actions: [
        'Wait a few minutes and refresh this page.',
        'If the problem continues, contact our office with your case number.',
        'Do not start a new payment until we confirm whether the charge went through.',
      ],
    };
  }

  if (reason === 'in_progress' || isPelecardInFlightDuplicateCode(code)) {
    return getPelecardInFlightCopy();
  }

  if (
    (reason === 'missing_payment_id' || reason === 'payment_not_found') &&
    !isPelecardSessionExpiredCode(code) &&
    code !== '655' &&
    code !== '666' &&
    code !== '133' &&
    code !== '141'
  ) {
    return {
      title: 'Payment link problem',
      explanation: 'We could not match this page to a payment request.',
      actions: [
        'Open the payment link from the original email or message we sent you.',
        'If the link still does not work, contact our office for a new link.',
      ],
    };
  }

  if (code === '000') {
    return {
      title: 'Payment approved',
      explanation: 'Your payment was approved.',
      actions: [],
    };
  }

  if (isPelecardSessionExpiredCode(code)) {
    return {
      title: 'Session expired',
      explanation: 'This checkout expired for security reasons.',
      actions: [],
    };
  }

  if (code === '113') {
    return {
      title: 'Payment could not be completed',
      explanation:
        'Pelecard or the card network rejected this charge before approval. This often means the terminal is missing acquirer configuration for internet checkout (Shva vector 41 / CNP), not a problem with the card details you entered.',
      actions: [
        'Check that card number, expiry, and CVV are entered correctly, then try again in one browser tab.',
        'Contact our office if the problem continues — Pelecard may need to enable internet/CNP on the terminal.',
      ],
    };
  }

  if (code === '303') {
    return {
      title: 'Payment was not confirmed',
      explanation:
        'Pelecard says this payment was not completed because our site did not answer. This is not an approved charge.',
      actions: [
        'Open the same payment link and try again.',
        'Do not treat this as money received.',
      ],
    };
  }

  if (code === '598') {
    return {
      title: 'Payment details were rejected',
      explanation:
        'Pelecard rejected this request because a required value was missing or wrong. The card company did not approve a charge.',
      actions: [
        'Open the same payment link and try again.',
        'If it keeps failing, the checkout request needs to be checked with Pelecard.',
      ],
    };
  }

  if (code === '665') {
    return {
      title: 'Bank transfer in progress',
      explanation:
        'Your bank received the payment request and is still confirming it. This is not a declined card payment.',
      actions: [
        'Keep this page open, or wait a few minutes and refresh.',
        'Do not start a second payment until this one is confirmed or rejected.',
        'If your bank app is still open, complete the approval there.',
      ],
    };
  }

  if (code === '655' || code === '666') {
    return {
      title: 'Bank transfer was not completed',
      explanation:
        code === '655'
          ? 'The bank transfer was cancelled before it finished. No money was taken.'
          : 'The bank rejected or timed out this transfer (insufficient funds, expired bank approval, or the bank declined it). No money was taken.',
      actions: [
        'Click “Try again” below — you can use the same payment link.',
        'Complete the approval in your bank app within a few minutes, or pay by card instead.',
        'Contact our office only if the problem continues. You do not need a new link.',
      ],
    };
  }

  if (code === '133' || code === '141') {
    return {
      title: 'This card could not be charged',
      explanation:
        'The card network (Isracard) rejected this card for internet payment. The charge was not completed and no money was taken.',
      actions: [
        'Try a different credit or debit card on the same payment link.',
        'If this is a business or prepaid card, try a standard personal card instead.',
        'Contact your bank if the problem continues. You do not need a new link from our office.',
      ],
    };
  }

  if (code === '002') {
    return {
      title: 'Card declined',
      explanation:
        'Your bank or card issuer declined this transaction. The charge was not completed and no money was taken.',
      actions: [
        'Try a different credit or debit card.',
        'Contact your bank to approve online or international payments.',
        'Contact our office if you need help completing the payment.',
      ],
    };
  }

  if (code === '004') {
    return {
      title: 'Card declined',
      explanation:
        'The card issuer (Isracard / the bank) refused this charge. The payment was not completed and no money was taken.',
      actions: [
        'Try a different card on the same payment link.',
        'Call the number on the back of the card — the bank can explain why it was refused (security block, internet payments, or limit).',
        'You do not need a new link from our office.',
      ],
    };
  }

  if (code === '001' || code === '003') {
    return {
      title: 'Payment not approved',
      explanation:
        'The transaction was not approved. No payment was completed.',
      actions: [
        'Try again with another card.',
        'Make sure online payments are enabled for your card.',
        'Contact our office if you need assistance.',
      ],
    };
  }

  if (code === '005') {
    return {
      title: 'Insufficient funds',
      explanation: 'The card does not have enough available balance for this payment.',
      actions: [
        'Try another card or payment method.',
        'Contact your bank if you believe this message is incorrect.',
      ],
    };
  }

  if (code === '006') {
    return {
      title: 'Card expired',
      explanation: 'The card you used has expired.',
      actions: ['Use a valid, non-expired card and try again.'],
    };
  }

  if (code === '555' || input.variant === 'cancelled') {
    return getPelecardCancelledCopy();
  }

  // Public pages never show raw Pelecard text (codes, "Request already in process", etc.).
  if (input.allowRawDescription) {
    const description = (input.statusDescription || '').trim();
    if (description) {
      return {
        title: 'Payment not completed',
        explanation: description,
        actions: [
          'Try again with another card or contact your bank.',
          'Contact our office if you need help.',
        ],
      };
    }
  }

  return {
    title: 'Payment not completed',
    explanation: 'The payment was not completed. No charge was made.',
    actions: [
      'Click “Try again” below and complete the form in a single browser window.',
      'Try another card if the problem continues.',
      'Contact our office for assistance.',
    ],
  };
}

export function getPelecardCancelledCopy(): PelecardFailureCopy {
  return {
    title: 'Payment cancelled',
    explanation: 'You left the payment form before completing the transaction. No charge was made.',
    actions: [
      'Click “Back to payment” when you are ready to try again.',
      'Complete the form in one browser window — avoid opening the link in multiple tabs.',
    ],
  };
}

/** Pull a Pelecard status code from stored text such as `[004] declined` or `StatusCode: 0311`. */
export function extractPelecardCodeFromText(text?: string | null): string | null {
  const value = String(text || '').trim();
  if (!value) return null;
  const labeled =
    value.match(/\[(\d{3,4})\]/) ||
    value.match(/status\s*code[:\s]+(\d{3,4})/i) ||
    value.match(/error\s*code[:\s]+(\d{3,4})/i) ||
    value.match(/^(\d{3,4})\b/);
  return labeled ? normalizePelecardStatusCode(labeled[1]) : null;
}

export type PelecardHistoryStatusView = {
  label: string;
  code: string | null;
  title: string | null;
  explanation: string | null;
};

export function formatPelecardHistoryStatus(input: {
  status?: string | null;
  statusCode?: string | null;
  errorMessage?: string | null;
}): PelecardHistoryStatusView {
  const status = String(input.status || '').trim().toLowerCase();
  const code =
    normalizePelecardStatusCode(input.statusCode) ||
    extractPelecardCodeFromText(input.errorMessage);

  if (status === 'success' || status === 'paid') {
    return { label: status || 'success', code: code || '000', title: null, explanation: null };
  }

  if (status === 'processing' || status === 'pending') {
    if (isPelecardInFlightDuplicateCode(code)) {
      const copy = getPelecardFailureCopy({ statusCode: code, urlReason: 'in_progress' });
      return {
        label: status,
        code: code || null,
        title: copy.title,
        explanation: copy.explanation,
      };
    }
    return {
      label: status,
      code: code || null,
      title: 'Checkout started',
      explanation: 'No charge was made. The same payment link can be used again.',
    };
  }

  const copy = getPelecardFailureCopy({
    statusCode: code,
    statusDescription: input.errorMessage,
    variant: status === 'cancelled' || status === 'canceled' ? 'cancelled' : 'failed',
    allowRawDescription: true,
  });

  return {
    label: status || 'failed',
    code: code || null,
    title: copy.title,
    explanation: copy.explanation,
  };
}

/** @deprecated Use getPelecardFailureCopy().explanation */
export function describePelecardFailure(
  statusCode?: string | null,
  statusDescription?: string | null,
): string {
  return getPelecardFailureCopy({ statusCode, statusDescription }).explanation;
}

export function logPelecardResult(
  context: string,
  payload: Record<string, unknown>,
): void {
  if (import.meta.env.DEV) {
    console.info(`[Pelecard] ${context}`, payload);
  } else {
    console.warn(`[Pelecard] ${context}`, payload);
  }
}
