-- Remember which WizCloud customer account a lead was sent to.
-- Run once in the Supabase SQL editor. The send button still works before this runs;
-- the CRM just cannot show the saved account key until these columns exist.

ALTER TABLE public.leads
  ADD COLUMN IF NOT EXISTS wizcloud_account_key text,
  ADD COLUMN IF NOT EXISTS wizcloud_account_synced_at timestamptz;

ALTER TABLE public.leads_lead
  ADD COLUMN IF NOT EXISTS wizcloud_account_key text,
  ADD COLUMN IF NOT EXISTS wizcloud_account_synced_at timestamptz;

COMMENT ON COLUMN public.leads.wizcloud_account_key IS
  'WizCloud AccountKey for this lead (max 15). Passport/ID when present, otherwise lead_number.';
COMMENT ON COLUMN public.leads.wizcloud_account_synced_at IS
  'When the lead contacts were last sent to WizCloud.';
COMMENT ON COLUMN public.leads_lead.wizcloud_account_key IS
  'WizCloud AccountKey for this lead (max 15). Passport/ID when present, otherwise lead_number or G{legacy id}.';
COMMENT ON COLUMN public.leads_lead.wizcloud_account_synced_at IS
  'When the lead contacts were last sent to WizCloud.';
