-- Employee WhatsApp Business coexistence.
-- Run this in the Supabase SQL editor. The backend stores the access token.
-- The browser can read the number row, and cannot read the token.

CREATE TABLE IF NOT EXISTS public.whatsapp_coexistence_numbers (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  employee_id bigint NOT NULL,
  phone_number_id text NOT NULL,
  waba_id text NOT NULL,
  display_phone_number text,
  access_token text NOT NULL,
  status text NOT NULL DEFAULT 'connected',
  history_sync_status text NOT NULL DEFAULT 'pending',
  connected_by_user_id uuid,
  connected_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT whatsapp_coexistence_numbers_phone_number_id_key UNIQUE (phone_number_id)
);

CREATE INDEX IF NOT EXISTS whatsapp_coexistence_numbers_employee_idx
  ON public.whatsapp_coexistence_numbers (employee_id);

ALTER TABLE public.whatsapp_messages
  ADD COLUMN IF NOT EXISTS business_phone_number_id text,
  ADD COLUMN IF NOT EXISTS waba_id text,
  ADD COLUMN IF NOT EXISTS ingest_source text;

COMMENT ON COLUMN public.whatsapp_messages.business_phone_number_id IS
  'Meta phone number id that received or sent this message. Null on older company-line rows.';
COMMENT ON COLUMN public.whatsapp_messages.ingest_source IS
  'inbound (customer to CRM), echo (sent from the WhatsApp Business app), or history (synced past chat).';

CREATE INDEX IF NOT EXISTS whatsapp_messages_business_phone_sent_idx
  ON public.whatsapp_messages (business_phone_number_id, sent_at DESC);

-- Same fast insert as 2026-09-16, plus the coexistence columns.
CREATE OR REPLACE FUNCTION public.insert_whatsapp_message(p_row jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
SET statement_timeout = '6s'
AS $$
DECLARE
  v_id bigint;
  v_template_id bigint;
  v_wa_id text;
BEGIN
  BEGIN
    PERFORM set_config('session_replication_role', 'replica', true);
  EXCEPTION WHEN OTHERS THEN
    NULL;
  END;

  INSERT INTO public.whatsapp_messages (
    lead_id,
    legacy_id,
    contact_id,
    phone_number,
    sender_id,
    sender_name,
    direction,
    message,
    template_id,
    sent_at,
    whatsapp_message_id,
    whatsapp_status,
    message_type,
    whatsapp_timestamp,
    media_url,
    media_id,
    media_filename,
    media_mime_type,
    media_size,
    caption,
    voice_note,
    profile_picture_url,
    is_read,
    business_phone_number_id,
    waba_id,
    ingest_source
  ) VALUES (
    NULLIF(p_row->>'lead_id', '')::uuid,
    NULLIF(p_row->>'legacy_id', '')::bigint,
    NULLIF(p_row->>'contact_id', '')::bigint,
    p_row->>'phone_number',
    NULLIF(p_row->>'sender_id', '')::uuid,
    p_row->>'sender_name',
    COALESCE(NULLIF(p_row->>'direction', ''), 'out'),
    COALESCE(p_row->>'message', ''),
    NULLIF(p_row->>'template_id', '')::bigint,
    COALESCE(NULLIF(p_row->>'sent_at', '')::timestamptz, now()),
    p_row->>'whatsapp_message_id',
    COALESCE(NULLIF(p_row->>'whatsapp_status', ''), 'pending'),
    COALESCE(NULLIF(p_row->>'message_type', ''), 'text'),
    COALESCE(NULLIF(p_row->>'whatsapp_timestamp', '')::timestamptz, now()),
    NULLIF(p_row->>'media_url', ''),
    NULLIF(p_row->>'media_id', ''),
    NULLIF(p_row->>'media_filename', ''),
    NULLIF(p_row->>'media_mime_type', ''),
    NULLIF(p_row->>'media_size', '')::integer,
    NULLIF(p_row->>'caption', ''),
    COALESCE(NULLIF(p_row->>'voice_note', '')::boolean, false),
    NULLIF(p_row->>'profile_picture_url', ''),
    COALESCE(NULLIF(p_row->>'is_read', '')::boolean, false),
    NULLIF(p_row->>'business_phone_number_id', ''),
    NULLIF(p_row->>'waba_id', ''),
    NULLIF(p_row->>'ingest_source', '')
  )
  RETURNING id, template_id, whatsapp_message_id
  INTO v_id, v_template_id, v_wa_id;

  RETURN jsonb_build_object(
    'id', v_id,
    'template_id', v_template_id,
    'whatsapp_message_id', v_wa_id
  );
END;
$$;

ALTER TABLE public.whatsapp_coexistence_numbers ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS whatsapp_coexistence_numbers_select_own ON public.whatsapp_coexistence_numbers;
CREATE POLICY whatsapp_coexistence_numbers_select_own
  ON public.whatsapp_coexistence_numbers
  FOR SELECT
  TO authenticated
  USING (
    employee_id IN (
      SELECT u.employee_id
      FROM public.users u
      WHERE u.auth_id::text = auth.uid()::text
        AND u.employee_id IS NOT NULL
    )
  );

REVOKE ALL ON public.whatsapp_coexistence_numbers FROM anon;
GRANT SELECT ON public.whatsapp_coexistence_numbers TO authenticated;
REVOKE SELECT (access_token) ON public.whatsapp_coexistence_numbers FROM authenticated, anon;
