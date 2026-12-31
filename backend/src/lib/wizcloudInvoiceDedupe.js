function existingWizcloudDocument(paymentLink) {
  const number = String(paymentLink?.wizcloud_invoice_number || '').trim();
  const stock = String(paymentLink?.wizcloud_stock_id || '').trim();
  return Boolean(number || stock);
}

/**
 * One payment link may create at most one WizCloud document.
 * Status polls, return handlers, and retry all hit create; duplicates must skip
 * even when forceRetry is set if a document number/stock already exists.
 */
function duplicateWizcloudInvoiceReason(paymentLink, options = {}) {
  if (!paymentLink?.id) return 'missing_payment';
  if (paymentLink.status && paymentLink.status !== 'paid') return 'not_paid';
  if (existingWizcloudDocument(paymentLink)) return 'already_created';
  if (paymentLink.wizcloud_invoice_status === 'success') return 'already_created';
  if (!options.forceRetry && paymentLink.wizcloud_invoice_status === 'pending') return 'in_progress';
  return null;
}

module.exports = {
  existingWizcloudDocument,
  duplicateWizcloudInvoiceReason,
};
