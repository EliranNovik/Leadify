-- WhatsApp Intake: remember the city and timezone used to book a meeting.
-- Run in the Supabase SQL editor. Safe to run more than once.

ALTER TABLE public.whatsapp_intake_sessions
  ADD COLUMN IF NOT EXISTS client_city text,
  ADD COLUMN IF NOT EXISTS client_timezone text;

COMMENT ON COLUMN public.whatsapp_intake_sessions.client_city IS
  'City or state the client is currently in, used when a country has more than one time zone.';

COMMENT ON COLUMN public.whatsapp_intake_sessions.client_timezone IS
  'IANA timezone resolved from the client city or from a single-timezone country.';
