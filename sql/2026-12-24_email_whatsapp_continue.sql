-- Email intake: continue the same inquiry on WhatsApp after the client clicks the email button.
-- Run in the Supabase SQL editor. Safe to run more than once.
-- Does not change existing leads, contacts, or message rows.

ALTER TABLE public.email_intake_conversations
  ADD COLUMN IF NOT EXISTS whatsapp_continue_code text,
  ADD COLUMN IF NOT EXISTS whatsapp_continue_token text,
  ADD COLUMN IF NOT EXISTS whatsapp_clicked_at timestamptz,
  ADD COLUMN IF NOT EXISTS whatsapp_linked_phone text,
  ADD COLUMN IF NOT EXISTS whatsapp_linked_at timestamptz,
  ADD COLUMN IF NOT EXISTS continued_on_whatsapp boolean NOT NULL DEFAULT false;

CREATE UNIQUE INDEX IF NOT EXISTS email_intake_conversations_whatsapp_code_idx
  ON public.email_intake_conversations (whatsapp_continue_code)
  WHERE whatsapp_continue_code IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS email_intake_conversations_whatsapp_token_idx
  ON public.email_intake_conversations (whatsapp_continue_token)
  WHERE whatsapp_continue_token IS NOT NULL;

CREATE INDEX IF NOT EXISTS email_intake_conversations_whatsapp_click_idx
  ON public.email_intake_conversations (whatsapp_clicked_at DESC)
  WHERE continued_on_whatsapp = false;

COMMENT ON COLUMN public.email_intake_conversations.whatsapp_continue_code IS
  'Short client-facing code printed in the email and prefilled in WhatsApp.';

COMMENT ON COLUMN public.email_intake_conversations.whatsapp_continue_token IS
  'Unguessable token used by the email Continue on WhatsApp redirect.';

CREATE TABLE IF NOT EXISTS public.email_intake_whatsapp_clicks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id uuid NOT NULL REFERENCES public.email_intake_conversations(id) ON DELETE CASCADE,
  continue_token text NOT NULL,
  clicked_at timestamptz NOT NULL DEFAULT now(),
  user_agent text,
  linked_phone text,
  linked_at timestamptz
);

CREATE INDEX IF NOT EXISTS email_intake_whatsapp_clicks_conversation_idx
  ON public.email_intake_whatsapp_clicks (conversation_id, clicked_at DESC);

CREATE INDEX IF NOT EXISTS email_intake_whatsapp_clicks_open_idx
  ON public.email_intake_whatsapp_clicks (clicked_at DESC)
  WHERE linked_phone IS NULL;

ALTER TABLE public.whatsapp_intake_sessions
  ADD COLUMN IF NOT EXISTS email_intake_conversation_id uuid,
  ADD COLUMN IF NOT EXISTS email_continue_pending_id uuid,
  ADD COLUMN IF NOT EXISTS email_continue_asked_at timestamptz,
  ADD COLUMN IF NOT EXISTS email_continue_ask_kind text;

COMMENT ON COLUMN public.whatsapp_intake_sessions.email_intake_conversation_id IS
  'Email intake conversation that this WhatsApp chat continued.';

COMMENT ON COLUMN public.whatsapp_intake_sessions.email_continue_pending_id IS
  'Email conversation waiting for the client to confirm a WhatsApp switch.';

ALTER TABLE public.email_intake_whatsapp_clicks ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS email_intake_whatsapp_clicks_select ON public.email_intake_whatsapp_clicks;
CREATE POLICY email_intake_whatsapp_clicks_select
ON public.email_intake_whatsapp_clicks FOR SELECT TO authenticated
USING (public.is_app_superuser());

GRANT SELECT ON public.email_intake_whatsapp_clicks TO authenticated;
