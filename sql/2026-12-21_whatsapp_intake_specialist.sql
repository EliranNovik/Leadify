-- WhatsApp Intake Specialist: conversation identity, intake sessions, jobs, and audit.
-- Run in the Supabase SQL editor. Safe to run more than once.
-- Does not change existing leads, contacts, or WhatsApp message links.

CREATE OR REPLACE FUNCTION public.is_app_superuser()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.users u
    WHERE u.auth_id = auth.uid()
      AND (
        u.is_superuser IS TRUE
        OR u.is_superuser::text IN ('true', 't', '1')
      )
  );
$$;

GRANT EXECUTE ON FUNCTION public.is_app_superuser() TO authenticated;

CREATE TABLE IF NOT EXISTS public.whatsapp_intake_config (
  id text PRIMARY KEY DEFAULT 'default',
  enabled boolean NOT NULL DEFAULT false,
  mode text NOT NULL DEFAULT 'copilot' CHECK (mode IN ('disabled', 'copilot', 'autopilot')),
  model text NOT NULL DEFAULT 'gpt-6.2-sol',
  prompt_version text NOT NULL DEFAULT 'whatsapp-intake-v1',
  config_version integer NOT NULL DEFAULT 1,
  system_prompt text NOT NULL DEFAULT '',
  office_knowledge text NOT NULL DEFAULT '',
  conversation_rules text NOT NULL DEFAULT '',
  restricted_topics text NOT NULL DEFAULT '',
  escalation_rules text NOT NULL DEFAULT '',
  category_instructions text NOT NULL DEFAULT '',
  max_ai_replies integer NOT NULL DEFAULT 20,
  max_questions_per_message integer NOT NULL DEFAULT 2,
  debounce_ms integer NOT NULL DEFAULT 4000,
  job_retry_limit integer NOT NULL DEFAULT 5,
  job_lease_seconds integer NOT NULL DEFAULT 60,
  web_search_copilot boolean NOT NULL DEFAULT false,
  web_search_autopilot boolean NOT NULL DEFAULT false,
  opt_out_phrases text[] NOT NULL DEFAULT ARRAY['stop', 'unsubscribe', 'הסר', 'תפסיק'],
  completion_required_fields text[] NOT NULL DEFAULT ARRAY['inquiry_summary', 'desired_outcome'],
  responsible_user_ids uuid[] NOT NULL DEFAULT ARRAY[]::uuid[],
  test_mode_enabled boolean NOT NULL DEFAULT false,
  test_phone text,
  test_mode text NOT NULL DEFAULT 'copilot' CHECK (test_mode IN ('disabled', 'copilot', 'autopilot')),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid
);

COMMENT ON TABLE public.whatsapp_intake_config IS
  'Singleton settings for the WhatsApp Intake Specialist. Production automation stays off until an admin enables it.';

INSERT INTO public.whatsapp_intake_config (id)
VALUES ('default')
ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.whatsapp_intake_conversations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  canonical_phone text NOT NULL,
  company_line_id text NOT NULL DEFAULT '601524413037232',
  dataset text NOT NULL DEFAULT 'production' CHECK (dataset IN ('production', 'test')),
  lead_id uuid,
  legacy_id bigint,
  contact_id bigint,
  send_lock_owner text,
  send_lock_until timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (canonical_phone, company_line_id, dataset)
);

COMMENT ON TABLE public.whatsapp_intake_conversations IS
  'Stable WhatsApp intake identity: canonical phone + company line. Test conversations use dataset=test.';

CREATE INDEX IF NOT EXISTS whatsapp_intake_conversations_phone_idx
  ON public.whatsapp_intake_conversations (canonical_phone, dataset);

CREATE TABLE IF NOT EXISTS public.whatsapp_intake_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id uuid NOT NULL REFERENCES public.whatsapp_intake_conversations(id) ON DELETE CASCADE,
  dataset text NOT NULL DEFAULT 'production' CHECK (dataset IN ('production', 'test')),
  lifecycle text NOT NULL DEFAULT 'opened' CHECK (lifecycle IN (
    'opened', 'identifying', 'collecting', 'ready_for_review',
    'human_owned', 'paused', 'opted_out', 'closed', 'ineligible'
  )),
  classification_status text NOT NULL DEFAULT 'identifying' CHECK (classification_status IN (
    'identifying', 'matched', 'uncategorized', 'unrelated'
  )),
  category_id bigint,
  category_override_id bigint,
  category_override_by uuid,
  category_override_at timestamptz,
  confidence numeric,
  client_name text,
  language text,
  landing_source text,
  inquiry_summary text,
  desired_outcome text,
  jurisdiction text,
  confirmed_facts jsonb NOT NULL DEFAULT '[]'::jsonb,
  assumed_facts jsonb NOT NULL DEFAULT '[]'::jsonb,
  missing_information jsonb NOT NULL DEFAULT '[]'::jsonb,
  important_dates jsonb NOT NULL DEFAULT '[]'::jsonb,
  completeness numeric NOT NULL DEFAULT 0,
  urgency text NOT NULL DEFAULT 'normal' CHECK (urgency IN ('normal', 'high', 'urgent')),
  handover_reason text,
  requires_human boolean NOT NULL DEFAULT false,
  ai_reply_count integer NOT NULL DEFAULT 0,
  generation integer NOT NULL DEFAULT 1,
  last_inbound_at timestamptz,
  last_processed_wamid text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE public.whatsapp_intake_sessions IS
  'One intake session. Only one non-terminal session may be active per conversation.';

CREATE UNIQUE INDEX IF NOT EXISTS whatsapp_intake_sessions_one_active_idx
  ON public.whatsapp_intake_sessions (conversation_id)
  WHERE lifecycle NOT IN ('closed', 'opted_out', 'ineligible');

CREATE INDEX IF NOT EXISTS whatsapp_intake_sessions_lifecycle_idx
  ON public.whatsapp_intake_sessions (lifecycle, dataset);

CREATE TABLE IF NOT EXISTS public.whatsapp_intake_category_config (
  category_id bigint PRIMARY KEY,
  description text,
  relevant_questions jsonb NOT NULL DEFAULT '[]'::jsonb,
  required_information jsonb NOT NULL DEFAULT '[]'::jsonb,
  exclusions jsonb NOT NULL DEFAULT '[]'::jsonb,
  escalation_conditions jsonb NOT NULL DEFAULT '[]'::jsonb,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid
);

COMMENT ON TABLE public.whatsapp_intake_category_config IS
  'Optional AI intake fields for an existing misc_category row. Does not create categories.';

CREATE TABLE IF NOT EXISTS public.whatsapp_intake_jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id uuid REFERENCES public.whatsapp_intake_conversations(id) ON DELETE CASCADE,
  session_id uuid REFERENCES public.whatsapp_intake_sessions(id) ON DELETE SET NULL,
  dataset text NOT NULL DEFAULT 'production' CHECK (dataset IN ('production', 'test')),
  job_type text NOT NULL DEFAULT 'process_inbound' CHECK (job_type IN ('process_inbound', 'playground')),
  idempotency_key text NOT NULL,
  status text NOT NULL DEFAULT 'queued' CHECK (status IN (
    'queued', 'claimed', 'succeeded', 'failed', 'cancelled'
  )),
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  attempt_count integer NOT NULL DEFAULT 0,
  retry_limit integer NOT NULL DEFAULT 5,
  claimed_by text,
  lease_until timestamptz,
  available_at timestamptz NOT NULL DEFAULT now(),
  last_error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (idempotency_key)
);

CREATE INDEX IF NOT EXISTS whatsapp_intake_jobs_claim_idx
  ON public.whatsapp_intake_jobs (status, available_at, lease_until);

CREATE TABLE IF NOT EXISTS public.whatsapp_intake_suggestions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id uuid NOT NULL REFERENCES public.whatsapp_intake_sessions(id) ON DELETE CASCADE,
  conversation_id uuid NOT NULL REFERENCES public.whatsapp_intake_conversations(id) ON DELETE CASCADE,
  dataset text NOT NULL DEFAULT 'production' CHECK (dataset IN ('production', 'test')),
  generation integer NOT NULL,
  reply_text text NOT NULL,
  structured_output jsonb NOT NULL DEFAULT '{}'::jsonb,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN (
    'pending', 'approved', 'edited', 'invalidated', 'sent'
  )),
  invalidation_reason text,
  source_message_ids jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS whatsapp_intake_suggestions_session_idx
  ON public.whatsapp_intake_suggestions (session_id, status);

CREATE TABLE IF NOT EXISTS public.whatsapp_intake_send_attempts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id uuid NOT NULL REFERENCES public.whatsapp_intake_conversations(id) ON DELETE CASCADE,
  session_id uuid REFERENCES public.whatsapp_intake_sessions(id) ON DELETE SET NULL,
  suggestion_id uuid REFERENCES public.whatsapp_intake_suggestions(id) ON DELETE SET NULL,
  dataset text NOT NULL DEFAULT 'production' CHECK (dataset IN ('production', 'test')),
  send_kind text NOT NULL CHECK (send_kind IN ('autopilot', 'copilot_approve', 'copilot_edit')),
  local_idempotency_key text NOT NULL,
  reply_hash text NOT NULL,
  delivery_state text NOT NULL DEFAULT 'pending' CHECK (delivery_state IN (
    'pending', 'sent', 'failed', 'uncertain'
  )),
  whatsapp_message_id text,
  error_text text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (local_idempotency_key)
);

CREATE INDEX IF NOT EXISTS whatsapp_intake_send_attempts_dedupe_idx
  ON public.whatsapp_intake_send_attempts (conversation_id, reply_hash, delivery_state);

CREATE TABLE IF NOT EXISTS public.whatsapp_intake_audit (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id uuid REFERENCES public.whatsapp_intake_conversations(id) ON DELETE SET NULL,
  session_id uuid REFERENCES public.whatsapp_intake_sessions(id) ON DELETE SET NULL,
  dataset text NOT NULL DEFAULT 'production' CHECK (dataset IN ('production', 'test')),
  action text NOT NULL,
  actor_user_id uuid,
  detail jsonb NOT NULL DEFAULT '{}'::jsonb,
  model_version text,
  prompt_version text,
  config_version integer,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS whatsapp_intake_audit_created_idx
  ON public.whatsapp_intake_audit (created_at DESC);

ALTER TABLE public.whatsapp_intake_config ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.whatsapp_intake_conversations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.whatsapp_intake_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.whatsapp_intake_category_config ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.whatsapp_intake_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.whatsapp_intake_suggestions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.whatsapp_intake_send_attempts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.whatsapp_intake_audit ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS whatsapp_intake_config_select ON public.whatsapp_intake_config;
CREATE POLICY whatsapp_intake_config_select
ON public.whatsapp_intake_config FOR SELECT TO authenticated
USING (true);

DROP POLICY IF EXISTS whatsapp_intake_config_write ON public.whatsapp_intake_config;
CREATE POLICY whatsapp_intake_config_write
ON public.whatsapp_intake_config FOR ALL TO authenticated
USING (public.is_app_superuser())
WITH CHECK (public.is_app_superuser());

DROP POLICY IF EXISTS whatsapp_intake_conversations_select ON public.whatsapp_intake_conversations;
CREATE POLICY whatsapp_intake_conversations_select
ON public.whatsapp_intake_conversations FOR SELECT TO authenticated
USING (true);

DROP POLICY IF EXISTS whatsapp_intake_sessions_select ON public.whatsapp_intake_sessions;
CREATE POLICY whatsapp_intake_sessions_select
ON public.whatsapp_intake_sessions FOR SELECT TO authenticated
USING (true);

DROP POLICY IF EXISTS whatsapp_intake_category_config_select ON public.whatsapp_intake_category_config;
CREATE POLICY whatsapp_intake_category_config_select
ON public.whatsapp_intake_category_config FOR SELECT TO authenticated
USING (true);

DROP POLICY IF EXISTS whatsapp_intake_category_config_write ON public.whatsapp_intake_category_config;
CREATE POLICY whatsapp_intake_category_config_write
ON public.whatsapp_intake_category_config FOR ALL TO authenticated
USING (public.is_app_superuser())
WITH CHECK (public.is_app_superuser());

DROP POLICY IF EXISTS whatsapp_intake_jobs_select ON public.whatsapp_intake_jobs;
CREATE POLICY whatsapp_intake_jobs_select
ON public.whatsapp_intake_jobs FOR SELECT TO authenticated
USING (public.is_app_superuser());

DROP POLICY IF EXISTS whatsapp_intake_suggestions_select ON public.whatsapp_intake_suggestions;
CREATE POLICY whatsapp_intake_suggestions_select
ON public.whatsapp_intake_suggestions FOR SELECT TO authenticated
USING (true);

DROP POLICY IF EXISTS whatsapp_intake_send_attempts_select ON public.whatsapp_intake_send_attempts;
CREATE POLICY whatsapp_intake_send_attempts_select
ON public.whatsapp_intake_send_attempts FOR SELECT TO authenticated
USING (public.is_app_superuser());

DROP POLICY IF EXISTS whatsapp_intake_audit_select ON public.whatsapp_intake_audit;
CREATE POLICY whatsapp_intake_audit_select
ON public.whatsapp_intake_audit FOR SELECT TO authenticated
USING (public.is_app_superuser());

GRANT SELECT ON public.whatsapp_intake_config TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.whatsapp_intake_config TO authenticated;
GRANT SELECT ON public.whatsapp_intake_conversations TO authenticated;
GRANT SELECT ON public.whatsapp_intake_sessions TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.whatsapp_intake_category_config TO authenticated;
GRANT SELECT ON public.whatsapp_intake_jobs TO authenticated;
GRANT SELECT ON public.whatsapp_intake_suggestions TO authenticated;
GRANT SELECT ON public.whatsapp_intake_send_attempts TO authenticated;
GRANT SELECT ON public.whatsapp_intake_audit TO authenticated;
