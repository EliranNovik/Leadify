-- Speech-to-text for WhatsApp voice and audio messages.
-- The chat and Lead Intelligence read this column. Run once in the Supabase SQL editor.

ALTER TABLE public.whatsapp_messages
  ADD COLUMN IF NOT EXISTS transcript text;

COMMENT ON COLUMN public.whatsapp_messages.transcript IS
  'Speech-to-text of a WhatsApp voice or audio message. Empty until transcription finishes.';
