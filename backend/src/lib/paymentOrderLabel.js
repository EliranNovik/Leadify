/** Map payment plan order id / text to display label (matches PaymentPage / FinancesTab). */

const HEBREW_ORDER_LABELS = {
  'first payment': 'תשלום ראשון',
  'intermediate payment': 'תשלום ביניים',
  'final payment': 'תשלום אחרון',
  'single payment': 'תשלום חד פעמי',
  'one-time payment': 'תשלום חד פעמי',
  'expense (no vat)': 'הוצאה ללא מע"מ',
  'expense': 'הוצאה',
  'legal services': 'שירותים משפטיים',
  payment: 'תשלום',
};

function paymentOrderLabelEnglish(order) {
  if (order == null || order === '') return 'Payment';
  if (typeof order === 'string') {
    const lower = order.toLowerCase();
    if (
      lower.includes('first') ||
      lower.includes('intermediate') ||
      lower.includes('final') ||
      lower.includes('single') ||
      lower.includes('one-time') ||
      lower.includes('expense')
    ) {
      return order;
    }
    const num = parseInt(order, 10);
    if (!Number.isNaN(num)) order = num;
    else return order;
  }
  if (typeof order === 'number') {
    switch (order) {
      case 1:
        return 'First Payment';
      case 5:
        return 'Intermediate Payment';
      case 9:
        return 'Final Payment';
      case 90:
        return 'Single Payment';
      case 99:
        return 'Expense (no VAT)';
      default:
        return 'Payment';
    }
  }
  return 'Payment';
}

function paymentOrderLabel(order, language = 'en') {
  const english = paymentOrderLabelEnglish(order);
  if (!String(language || '').toLowerCase().startsWith('he')) return english;
  return HEBREW_ORDER_LABELS[english.toLowerCase()] || english;
}

module.exports = { paymentOrderLabel, paymentOrderLabelEnglish };
