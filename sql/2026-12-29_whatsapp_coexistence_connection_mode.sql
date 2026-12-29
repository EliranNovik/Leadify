-- How an employee WhatsApp line was connected:
-- coexistence = WhatsApp Business app + CRM (default)
-- cloud_api   = Cloud API only in CRM (no phone app)

ALTER TABLE public.whatsapp_coexistence_numbers
  ADD COLUMN IF NOT EXISTS connection_mode text NOT NULL DEFAULT 'coexistence';

COMMENT ON COLUMN public.whatsapp_coexistence_numbers.connection_mode IS
  'coexistence: Business app + CRM. cloud_api: send/receive in CRM only (no app sync).';