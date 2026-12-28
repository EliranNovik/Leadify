/**
 * Build the WizCloud tax invoice-receipt payload for one paid CRM payment.
 * The card charge is VAT-inclusive. WizCloud adds VAT on the item line, so the
 * line price is the amount before VAT and the payment is the charged total.
 */
const { resolvePaymentIsoCode } = require('../services/paymentChargeAmountService');
const { isExpenseNoVatPaymentLink } = require('./paymentPlanOrder');

function roundMoney(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return 0;
  return Math.round(n * 100) / 100;
}

function clip(value, max) {
  const text = String(value || '').trim();
  if (!text) return '';
  return text.slice(0, max);
}

function compactAccountKey(raw) {
  const compact = String(raw || '').replace(/[\s-]/g, '');
  if (!compact || compact === '---') return '';
  return compact.slice(0, 15);
}

function paymentHasIsraeliVat(paymentLink) {
  if (isExpenseNoVatPaymentLink(paymentLink)) return false;
  if (resolvePaymentIsoCode(paymentLink) !== 'ILS') return false;
  return (Number(paymentLink?.vat_amount) || 0) > 0;
}

function resolveReceiptAmounts(paymentLink, paidTotal) {
  const total = roundMoney(paidTotal);
  if (!(total > 0)) {
    return { paidTotal: 0, lineAmount: 0, cancelVat: true };
  }

  if (!paymentHasIsraeliVat(paymentLink)) {
    return { paidTotal: total, lineAmount: total, cancelVat: true };
  }

  const planNet = roundMoney(paymentLink?.amount);
  const planVat = roundMoney(paymentLink?.vat_amount);
  const planTotal = roundMoney(paymentLink?.total_amount) || roundMoney(planNet + planVat);

  let lineAmount = planNet;
  if (planTotal > 0 && Math.abs(planTotal - total) > 0.009) {
    lineAmount = roundMoney(total * (planNet / planTotal));
  }
  if (!(lineAmount > 0) || lineAmount > total) {
    const vatRate = planNet > 0 ? planVat / planNet : 0.18;
    lineAmount = roundMoney(total / (1 + vatRate));
  }

  return {
    paidTotal: total,
    lineAmount,
    cancelVat: false,
  };
}

function todayIsoDate() {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jerusalem',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

function buildCreateInvReceiptBody({
  config,
  accountKey,
  name,
  email,
  phone,
  description,
  paidTotal,
  lineAmount,
  cancelVat,
  last4,
}) {
  const issueDate = todayIsoDate();
  const itemName = clip(description, 100) || 'Legal services';
  const details = clip(description, 250) || itemName;
  const paymentTotal = roundMoney(paidTotal);
  const price = roundMoney(lineAmount);

  return {
    data: {
      flagwarnings: false,
      main_info: {
        issueStock: config.issueStock === true,
        deleteTemp: false,
        DocumentID: config.documentId,
        AccountKey: accountKey,
        AccountName: clip(name, 50) || undefined,
        Email: email || undefined,
        Phone: phone || undefined,
        IssueDate: issueDate,
        ValueDate: issueDate,
        Tftal: paymentTotal,
        Details: details,
        cancelvat: cancelVat === true,
      },
      moves: [
        {
          ItemKey: config.itemKey,
          ItemName: itemName,
          Quantity: 1,
          Price: price,
          Tftal: price,
        },
      ],
      Payment: {
        credit: {
          maunualcreditflag: 1,
          suF: paymentTotal,
          last4dig: last4 || '0000',
          payments: 1,
          type: 'רגיל',
        },
      },
    },
  };
}

module.exports = {
  roundMoney,
  compactAccountKey,
  paymentHasIsraeliVat,
  resolveReceiptAmounts,
  buildCreateInvReceiptBody,
};
