-- Per WABA number: when on, My WhatsApp creates a CRM lead for a chat phone
-- that has no lead in the CRM yet.

ALTER TABLE public.whatsapp_coexistence_numbers
  ADD COLUMN IF NOT EXISTS auto_create_leads boolean NOT NULL DEFAULT false;

COMMENT ON COLUMN public.whatsapp_coexistence_numbers.auto_create_leads IS
  'When true, chats on this WABA number create a CRM lead only if the phone has no existing new or legacy lead.';
