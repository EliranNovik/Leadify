-- Fix RMQ AI Control "Learning / Remembered" empty for other employees.
-- Same root cause as sql/2026-11-30_rmq_ai_control_superuser_write.sql:
--   the Nov 25 superuser SELECT policy used an inline users lookup that can
--   fail under users-table RLS, so admins only saw their own ai_user_memory rows
--   (often none) while still seeing everyone's chats → "Broken / 0 prefs".
-- Also adds SECURITY DEFINER RPCs so the Control page can list (and backfill)
-- memories without depending on fragile table policies alone.
-- Run in the Supabase SQL editor. Safe to run more than once.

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

GRANT SELECT, INSERT, UPDATE, DELETE ON public.ai_user_memory TO authenticated;

DROP POLICY IF EXISTS ai_user_memory_superuser_select ON public.ai_user_memory;
CREATE POLICY ai_user_memory_superuser_select
ON public.ai_user_memory
FOR SELECT
TO authenticated
USING (public.is_app_superuser());

-- Keep chat history readable for the same Learning-by-employee panel.
DROP POLICY IF EXISTS ai_chat_history_superuser_select ON public.ai_chat_history;
CREATE POLICY ai_chat_history_superuser_select
ON public.ai_chat_history
FOR SELECT
TO authenticated
USING (public.is_app_superuser());

-- Bypass table RLS for admin reads (policy alone can still look empty if grants/policies drift).
CREATE OR REPLACE FUNCTION public.list_ai_user_memory_admin(p_limit integer DEFAULT 400)
RETURNS TABLE (
  id uuid,
  user_id uuid,
  fact text,
  category text,
  source_type text,
  evidence_count integer,
  durability text,
  expires_at timestamptz,
  updated_at timestamptz,
  created_at timestamptz,
  active boolean
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT public.is_app_superuser() THEN
    RETURN;
  END IF;
  RETURN QUERY
  SELECT
    m.id,
    m.user_id,
    m.fact,
    m.category,
    m.source_type,
    m.evidence_count,
    m.durability,
    m.expires_at,
    m.updated_at,
    m.created_at,
    m.active
  FROM public.ai_user_memory m
  WHERE m.active IS TRUE
  ORDER BY m.updated_at DESC NULLS LAST
  LIMIT GREATEST(1, LEAST(COALESCE(p_limit, 400), 1000));
END;
$$;

GRANT EXECUTE ON FUNCTION public.list_ai_user_memory_admin(integer) TO authenticated;

-- Insert a preference for another employee (admin backfill from chat history).
CREATE OR REPLACE FUNCTION public.admin_insert_ai_user_memory(
  p_user_id uuid,
  p_fact text,
  p_category text DEFAULT 'preference',
  p_source_type text DEFAULT 'admin_chat_backfill'
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_id uuid;
  v_fact text := left(btrim(COALESCE(p_fact, '')), 220);
  v_category text := lower(btrim(COALESCE(p_category, 'preference')));
BEGIN
  IF NOT public.is_app_superuser() THEN
    RAISE EXCEPTION 'not authorized';
  END IF;
  IF p_user_id IS NULL OR length(v_fact) < 8 THEN
    RETURN NULL;
  END IF;
  IF v_category NOT IN ('tone', 'language', 'format', 'workflow', 'preference') THEN
    v_category := 'preference';
  END IF;

  SELECT m.id INTO v_id
  FROM public.ai_user_memory m
  WHERE m.user_id = p_user_id
    AND m.active IS TRUE
    AND lower(regexp_replace(m.fact, '[^[:alnum:]]+', ' ', 'g'))
      = lower(regexp_replace(v_fact, '[^[:alnum:]]+', ' ', 'g'))
  LIMIT 1;

  IF v_id IS NOT NULL THEN
    UPDATE public.ai_user_memory
    SET
      evidence_count = GREATEST(COALESCE(evidence_count, 1), 1) + 1,
      confidence = LEAST(1, COALESCE(confidence, 0.5) + 0.05),
      updated_at = NOW()
    WHERE id = v_id;
    RETURN v_id;
  END IF;

  INSERT INTO public.ai_user_memory (
    user_id,
    fact,
    category,
    source_type,
    confidence,
    evidence_count,
    durability,
    active
  )
  VALUES (
    p_user_id,
    v_fact,
    v_category,
    COALESCE(NULLIF(btrim(p_source_type), ''), 'admin_chat_backfill'),
    0.7,
    1,
    'long_term',
    TRUE
  )
  RETURNING id INTO v_id;

  RETURN v_id;
END;
$$;

GRANT EXECUTE ON FUNCTION public.admin_insert_ai_user_memory(uuid, text, text, text) TO authenticated;
