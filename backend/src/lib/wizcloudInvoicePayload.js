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

function isHebrewLanguage(language) {
  return String(language || '').toLowerCase().startsWith('he');
}

function paymentPageLanguage(language) {
  return isHebrewLanguage(language) ? 'heb' : 'eng';
}

function printStyleForLanguage(config, language, options = {}) {
  const he = Number(config?.printStyleHe);
  const en = Number(config?.printStyleEn);
  const enFx = Number(config?.printStyleEnFx);
  const fallback = Number(config?.printStyle);
  const fx = options.fx === true || Number(options.documentId) === 62;
  if (isHebrewLanguage(language)) {
    if (Number.isFinite(he) && he > 0) return he;
  } else if (fx && Number.isFinite(enFx) && enFx > 0) {
    return enFx;
  } else if (Number.isFinite(en) && en > 0) {
    return en;
  }
  if (Number.isFinite(fallback) && fallback > 0) return fallback;
  return null;
}

function buildCreateInvReceiptBody({
  config,
  accountKey,
  incomeAccountKey,
  name,
  email,
  phone,
  description,
  paidTotal,
  lineAmount,
  cancelVat,
  last4,
  language,
  englishDescription,
}) {
  const issueDate = todayIsoDate();
  const hebrew = isHebrewLanguage(language);
  const itemName = clip(description, 100) || (hebrew ? 'שירותים משפטיים' : 'Legal services');
  const foreignName = clip(englishDescription, 100) || clip(itemName, 100) || 'Legal services';
  const details = clip(description, 250) || itemName;
  const paymentTotal = roundMoney(paidTotal);
  const price = roundMoney(lineAmount);
  const salesAcc = compactAccountKey(incomeAccountKey);
  const printStyle = printStyleForLanguage(config, language, { documentId: config.documentId });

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
        ...(printStyle != null ? { PrintStyle: printStyle } : {}),
      },
      moves: [
        {
          ItemKey: config.itemKey,
          ItemName: itemName,
          ForignName: foreignName,
          Quantity: 1,
          Price: price,
          Tftal: price,
          ...(salesAcc ? { Acc: salesAcc, SalesAcc: salesAcc } : {}),
        },
      ],
      Payment: {
        credit: {
          maunualcreditflag: 1,
          suF: paymentTotal,
          last4dig: last4 || '0000',
          payments: 1,
          type: 'רגיל',
          language: paymentPageLanguage(language),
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
  isHebrewLanguage,
  paymentPageLanguage,
  printStyleForLanguage,
  buildCreateInvReceiptBody,
};
