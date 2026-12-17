-- WizCloud tax invoice-receipt columns on payment links.
-- Run once in the Supabase SQL editor. Existing Payper receipt columns stay so old links still open.

ALTER TABLE public.payment_links
  ADD COLUMN IF NOT EXISTS wizcloud_invoice_status text,
  ADD COLUMN IF NOT EXISTS wizcloud_invoice_number text,
  ADD COLUMN IF NOT EXISTS wizcloud_invoice_link text,
  ADD COLUMN IF NOT EXISTS wizcloud_stock_id text;

COMMENT ON COLUMN public.payment_links.wizcloud_invoice_status IS
  'skipped, failed, or success for the WizCloud tax invoice-receipt.';
COMMENT ON COLUMN public.payment_links.wizcloud_invoice_number IS
  'WizCloud document number (data.main_info.docnumber).';
COMMENT ON COLUMN public.payment_links.wizcloud_invoice_link IS
  'WizCloud docUrl when the API returns a real link.';
COMMENT ON COLUMN public.payment_links.wizcloud_stock_id IS
  'WizCloud stockid for the created document.';
