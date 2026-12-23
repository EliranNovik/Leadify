-- WhatsApp Intake: remember the lead and meeting created by the intake assistant.
-- Run in the Supabase SQL editor. Safe to run more than once.

ALTER TABLE public.whatsapp_intake_sessions
  ADD COLUMN IF NOT EXISTS intake_created_lead_id uuid,
  ADD COLUMN IF NOT EXISTS intake_meeting_id bigint,
  ADD COLUMN IF NOT EXISTS meeting_offer_asked_at timestamptz,
  ADD COLUMN IF NOT EXISTS client_country text,
  ADD COLUMN IF NOT EXISTS meeting_location text;

COMMENT ON COLUMN public.whatsapp_intake_sessions.intake_created_lead_id IS
  'Lead created by the intake assistant after handover. Intake may keep chatting on this lead.';

COMMENT ON COLUMN public.whatsapp_intake_sessions.intake_meeting_id IS
  'Meeting booked by the intake assistant for the intake-created lead.';

COMMENT ON COLUMN public.whatsapp_intake_sessions.meeting_offer_asked_at IS
  'When the assistant asked whether the client wants a meeting in the meantime.';

COMMENT ON COLUMN public.whatsapp_intake_sessions.client_country IS
  'Country the client is from, used to book the meeting at the correct local time.';

COMMENT ON COLUMN public.whatsapp_intake_sessions.meeting_location IS
  'Teams or Ramat Gan Office, chosen for an Israel client or set to Teams for a client abroad.';
